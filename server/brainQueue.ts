import crypto from 'crypto';
import type {
  BrainAlert,
  BrainCandidateInput,
  BrainEngineKind,
  BrainQueueProgress,
  BrainRunSummary,
  JdPriority,
  JdSelfLog,
  MatrixMatchRow,
} from '../src/data/brainTypes.ts';
import {
  buildLocalJdSelfLog,
  evaluateOneCandidateAgainstJds,
  getBrainEfficiencyMode,
  getBrainStatus,
  type BrainEvaluateOptions,
  type BrainJdInput,
} from './brainEngine.ts';

interface InternalQueueJob {
  progress: BrainQueueProgress;
  candidates: BrainCandidateInput[];
  jds: BrainJdInput[];
  options: BrainEvaluateOptions;
  startedAtMs: number;
  paused: boolean;
  cancelled: boolean;
  rows: MatrixMatchRow[];
  enginesUsed: Set<BrainEngineKind>;
  notices: Set<string>;
  stage1Passed: number;
  stage2Passed: number;
  strongCount: number;
  borderlineCount: number;
  lowCount: number;
  filteredCount: number;
}

const MAX_JOBS_RETAINED = 10;
const jobs = new Map<string, InternalQueueJob>();

function pruneOldJobs() {
  if (jobs.size <= MAX_JOBS_RETAINED) return;
  const entries = Array.from(jobs.entries()).sort((a, b) =>
    a[1].progress.createdAt.localeCompare(b[1].progress.createdAt)
  );
  for (let i = 0; i < entries.length - MAX_JOBS_RETAINED; i++) {
    if (entries[i][1].progress.status !== 'running') {
      jobs.delete(entries[i][0]);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runJobLoop(job: InternalQueueJob): Promise<void> {
  const { candidates, jds, options } = job;
  const p = job.progress;
  p.status = 'running';
  p.updatedAt = new Date().toISOString();

  const jdLogs = new Map<string, JdSelfLog>();
  for (const jd of jds) {
    jdLogs.set(jd.id, jd.selfLog || buildLocalJdSelfLog(jd));
  }

  const nowIso = new Date().toISOString();
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(p.concurrency, candidates.length));

  const worker = async () => {
    while (nextIndex < candidates.length) {
      if (job.cancelled) return;
      while (job.paused && !job.cancelled) {
        await sleep(250);
      }
      if (job.cancelled) return;

      const idx = nextIndex;
      nextIndex += 1;
      const cand = candidates[idx];

      let cloudCallsMade = 1;
      try {
        const out = await evaluateOneCandidateAgainstJds(cand, jds, jdLogs, options, nowIso);
        cloudCallsMade = typeof out.cloudCallsMade === 'number' ? out.cloudCallsMade : 1;
        job.rows.push(...out.rows);
        p.alerts.push(...out.alerts);
        if (p.alerts.length > 120) p.alerts.length = 120;
        out.enginesUsed.forEach((e) => job.enginesUsed.add(e));
        out.notices.forEach((n) => job.notices.add(n));

        p.piiStrippedTotal += out.piiStripped;
        job.stage1Passed += out.stage1Passed;
        job.stage2Passed += out.stage2Passed;
        p.stage1Dropped += out.filteredCount;
        p.stage2Dropped += Math.max(0, out.stage1Passed - out.stage2Passed);
        p.stage3Judged += out.stage3Evaluated;
        job.strongCount += out.strongCount;
        job.borderlineCount += out.borderlineCount;
        job.lowCount += out.lowCount;
        job.filteredCount += out.filteredCount;
        p.masterPassed += out.masterPassedCount;
        p.masterWarned += out.masterWarnedCount;
        p.masterHeld += out.heldCount;
        p.masterQuarantined += out.quarantinedCount;

        p.processedCandidates += 1;
        p.processedPairs += jds.length;
      } catch (err) {
        p.processedCandidates += 1;
        p.processedPairs += jds.length;
        job.notices.add(err instanceof Error ? err.message : 'Candidate batch item skipped due to error.');
      }

      const elapsed = Date.now() - job.startedAtMs;
      p.elapsedMs = elapsed;
      const rate = p.processedCandidates / Math.max(1, elapsed);
      const remaining = Math.max(0, p.totalCandidates - p.processedCandidates);
      p.etaMs = remaining > 0 ? Math.round(remaining / Math.max(0.0001, rate)) : 0;
      p.updatedAt = new Date().toISOString();

      // Gentle pacing when cloud LLMs are actually called so Groq free tier (~10 RPM) doesn't burst 429s.
      // In optimized mode, cached or Stage-1 local-dropped candidates skip the 350ms wait.
      const cloudStatus = getBrainStatus();
      const useCloud = cloudStatus.groqConfigured || cloudStatus.openrouterConfigured;
      const isClassic = getBrainEfficiencyMode() === 'classic';
      if (useCloud && (isClassic || cloudCallsMade > 0)) {
        await sleep(350);
      } else {
        await sleep(isClassic ? 5 : 10);
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (job.cancelled) {
      p.status = 'cancelled';
      p.updatedAt = new Date().toISOString();
      return;
    }

    const prioRank: Record<JdPriority, number> = { high: 0, normal: 1, low: 2 };
    const sortedRows = [...job.rows].sort((a, b) => {
      if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
      return prioRank[a.priority] - prioRank[b.priority];
    });

    const summary: BrainRunSummary = {
      runId: p.jobId,
      evaluatedAt: nowIso,
      jdCount: jds.length,
      candidateCount: candidates.length,
      pairCount: sortedRows.length,
      stage1Passed: job.stage1Passed,
      stage2Passed: job.stage2Passed,
      stage3Evaluated: p.stage3Judged,
      strongCount: job.strongCount,
      borderlineCount: job.borderlineCount,
      lowCount: job.lowCount,
      filteredCount: job.filteredCount,
      heldCount: p.masterHeld,
      quarantinedCount: p.masterQuarantined,
      masterPassedCount: p.masterPassed,
      masterWarnedCount: p.masterWarned,
      piiStrippedTotal: p.piiStrippedTotal,
      alerts: [...p.alerts] as BrainAlert[],
      enginesUsed: Array.from(job.enginesUsed),
      notices: Array.from(job.notices),
      rows: sortedRows,
    };

    p.status = 'completed';
    p.etaMs = 0;
    p.elapsedMs = Date.now() - job.startedAtMs;
    p.updatedAt = new Date().toISOString();
    p.result = summary;
  } catch (err) {
    p.status = 'failed';
    p.error = err instanceof Error ? err.message : 'Queue execution failed.';
    p.updatedAt = new Date().toISOString();
  }
}

export function enqueueBrainJob(
  rawCandidates: BrainCandidateInput[],
  rawJds: BrainJdInput[],
  options: BrainEvaluateOptions
): BrainQueueProgress {
  pruneOldJobs();

  const seenHashes = new Set<string>();
  const candidates: BrainCandidateInput[] = [];
  for (const c of rawCandidates) {
    if (!c || typeof c.text !== 'string' || c.text.trim().length < 15) continue;
    // Content-hash dedupe inside queue so duplicate resumes never burn LLM quota
    const hashInput =
      getBrainEfficiencyMode() === 'classic' ? c.text.trim().slice(0, 4000) : c.text.trim();
    const hash = crypto.createHash('sha256').update(hashInput).digest('hex');
    if (seenHashes.has(hash)) continue;
    seenHashes.add(hash);
    candidates.push(c);
    if (candidates.length >= 100) break;
  }

  const jds = rawJds.slice(0, 10);
  const cloudStatus = getBrainStatus();
  const useCloud = cloudStatus.groqConfigured || cloudStatus.openrouterConfigured;
  // Bounded concurrency: 2 concurrent workers for cloud free tier, 8 for local rule engine
  const concurrency = useCloud ? 2 : 8;

  const jobId = `job_${crypto.randomBytes(4).toString('hex')}`;
  const nowIso = new Date().toISOString();

  const progress: BrainQueueProgress = {
    jobId,
    status: 'queued',
    createdAt: nowIso,
    updatedAt: nowIso,
    totalCandidates: candidates.length,
    processedCandidates: 0,
    totalPairs: candidates.length * jds.length,
    processedPairs: 0,
    concurrency,
    elapsedMs: 0,
    etaMs: 0,
    stage1Dropped: 0,
    stage2Dropped: 0,
    stage3Judged: 0,
    masterPassed: 0,
    masterWarned: 0,
    masterHeld: 0,
    masterQuarantined: 0,
    piiStrippedTotal: 0,
    alerts: [],
  };

  const job: InternalQueueJob = {
    progress,
    candidates,
    jds,
    options,
    startedAtMs: Date.now(),
    paused: false,
    cancelled: false,
    rows: [],
    enginesUsed: new Set(),
    notices: new Set(),
    stage1Passed: 0,
    stage2Passed: 0,
    strongCount: 0,
    borderlineCount: 0,
    lowCount: 0,
    filteredCount: 0,
  };

  jobs.set(jobId, job);

  // Start asynchronously without blocking the HTTP response
  setImmediate(() => {
    void runJobLoop(job);
  });

  return { ...progress };
}

export function getBrainJob(jobId: string): BrainQueueProgress | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  return { ...job.progress };
}

export function controlBrainJob(
  jobId: string,
  action: 'pause' | 'resume' | 'cancel'
): BrainQueueProgress | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  if (action === 'pause' && job.progress.status === 'running') {
    job.paused = true;
    job.progress.status = 'paused';
  } else if (action === 'resume' && job.progress.status === 'paused') {
    job.paused = false;
    job.progress.status = 'running';
  } else if (
    action === 'cancel' &&
    (job.progress.status === 'queued' ||
      job.progress.status === 'running' ||
      job.progress.status === 'paused')
  ) {
    job.cancelled = true;
    job.progress.status = 'cancelled';
  }
  job.progress.updatedAt = new Date().toISOString();
  return { ...job.progress };
}
