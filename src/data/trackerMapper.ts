import type { BrainRunSummary, MasterDisposition, MatrixMatchRow } from './brainTypes';
import { evaluateStrongFitGate, type StrongFitRules } from './androidNotifyContract';

export const TRACKER_MIN_SCORE = 50;
export const TRACKER_STATUS_KEY = 'talentflow_tracker_statuses_v1';
export const TRACKER_NOTES_KEY = 'talentflow_tracker_notes_v1';

export type RecruiterStatus =
  | 'New'
  | 'Pending Review'
  | 'Called'
  | 'Shortlisted'
  | 'Rejected'
  | 'Joined';

export const RECRUITER_STATUS_OPTIONS: RecruiterStatus[] = [
  'New',
  'Pending Review',
  'Called',
  'Shortlisted',
  'Rejected',
  'Joined',
];

export type PriorityTier = 'Strong Fit' | 'Good Match' | 'Average Fit';
export type RequirementScope = 'Mapped' | 'Universal';
export type SyncTarget = 'Email + App' | 'Email only' | 'ATS only';

export interface TrackerRequirementOption {
  jdId: string;
  jdRef: string;
  jdTitle: string;
  clientProject: string;
  scope: RequirementScope;
  count: number;
}

export interface TrackerSheetRow {
  rowKey: string; // anonymousCode + jdId (dedupe key)
  date: string;
  anonCode: string;
  candidateName: string;
  fileName?: string;
  jdId: string;
  jdRef: string;
  jdTitle: string;
  clientProject: string;
  scope: RequirementScope;
  finalScore: number;
  stageScores: string; // e.g. "100 / 95 / 96"
  tier: PriorityTier;
  masterQa: MasterDisposition;
  syncTarget: SyncTarget;
  whyMatched: string;
  whatToCheck: string;
  recruiterStatus: RecruiterStatus;
  recruiterFeedback: string;
}

export interface TrackerLogRow {
  id: string;
  rowKey: string;
  date: string;
  anonCode: string;
  candidateName: string;
  jdId: string;
  jdRef: string;
  jdTitle: string;
  clientProject: string;
  scope: RequirementScope;
  stoppedAtStage: 1 | 2 | 3;
  finalScore: number;
  bucket: MatrixMatchRow['bucket'];
  masterQa: MasterDisposition;
  reason: string;
  whatToCheck: string;
  recruiterStatus: RecruiterStatus;
  recruiterFeedback: string;
}

export interface AllResultRow {
  id: string;
  rowKey: string;
  date: string;
  anonCode: string;
  candidateName: string;
  fileName?: string;
  jdId: string;
  jdRef: string;
  jdTitle: string;
  clientProject: string;
  scope: RequirementScope;
  stoppedAtStage: 1 | 2 | 3;
  finalScore: number;
  stageScores: string;
  tier: PriorityTier;
  bucket: MatrixMatchRow['bucket'];
  masterQa: MasterDisposition;
  syncTarget: SyncTarget;
  whyMatched: string;
  whatToCheck: string;
  recruiterStatus: RecruiterStatus;
  recruiterFeedback: string;
}

export interface TrackerSplitResult {
  allRows: AllResultRow[];
  sheetRows: TrackerSheetRow[];
  logRows: TrackerLogRow[];
  requirements: TrackerRequirementOption[];
  strongFitCount: number;
  goodMatchCount: number;
  averageFitCount: number;
  mappedCount: number;
  universalCount: number;
}

export interface BuildTrackerOptions {
  savedNotes?: Record<string, string>;
  specificJdId?: string;
  strongFitRules?: StrongFitRules;
}

function formatWhyMatched(row: MatrixMatchRow): string {
  if (row.stage3?.recruiterComment) {
    const highlights = row.stage3.matchHighlights?.slice(0, 3) || [];
    const suffix = highlights.length ? ` Highlights: ${highlights.join('; ')}.` : '';
    return `${row.stage3.recruiterComment.trim()}${suffix}`.slice(0, 480);
  }
  if (row.stage2) {
    return `${row.stage2.contextSummary} ${row.stage2.employerExposure}`.trim().slice(0, 480);
  }
  return row.stage1.summary.slice(0, 300);
}

function formatWhatToCheck(row: MatrixMatchRow): string {
  const parts: string[] = [];
  if (row.stage3?.gapsToVerify?.length) {
    parts.push(`Verify gaps: ${row.stage3.gapsToVerify.slice(0, 3).join('; ')}`);
  }
  if (row.stage3?.interviewQuestions?.length) {
    parts.push(
      `Ask: ${row.stage3.interviewQuestions
        .slice(0, 3)
        .map((q, i) => `${i + 1}) ${q}`)
        .join(' ')}`
    );
  }
  if (parts.length === 0 && row.stage1.primaryMissing.length > 0) {
    parts.push(`Verify missing skills: ${row.stage1.primaryMissing.slice(0, 3).join(', ')}`);
  }
  if (row.masterQa?.flags?.length) {
    parts.push(`Master QA note: ${row.masterQa.flags.map((f) => f.message).join('; ')}`);
  }
  return (parts.join(' | ') || 'Confirm availability, notice period, and location fit.').slice(0, 520);
}

export function loadTrackerStatuses(): Record<string, RecruiterStatus> {
  try {
    const raw = localStorage.getItem(TRACKER_STATUS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, RecruiterStatus>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTrackerStatuses(map: Record<string, RecruiterStatus>): void {
  try {
    localStorage.setItem(TRACKER_STATUS_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

export function loadTrackerNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(TRACKER_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTrackerNotes(map: Record<string, string>): void {
  try {
    localStorage.setItem(TRACKER_NOTES_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Pure zero-token mapper using the 3 locked priority tiers:
 * - Strong Fit  → Sheet updated + Instant Email + Powertools Android App
 * - Good Match  → Sheet updated + Instant Email to recruiter
 * - Average Fit → ATS only (kept for manual review, does not clutter Sheet)
 */
export function buildTrackerSplit(
  run: BrainRunSummary | null,
  strongThreshold = 75,
  savedStatuses: Record<string, RecruiterStatus> = {},
  options: BuildTrackerOptions = {}
): TrackerSplitResult {
  if (!run || !Array.isArray(run.rows)) {
    return {
      allRows: [],
      sheetRows: [],
      logRows: [],
      requirements: [],
      strongFitCount: 0,
      goodMatchCount: 0,
      averageFitCount: 0,
      mappedCount: 0,
      universalCount: 0,
    };
  }

  const savedNotes = options.savedNotes || {};
  const specificJdId = options.specificJdId || '';

  const seenSheetKeys = new Set<string>();
  const sheetRows: TrackerSheetRow[] = [];
  const logRows: TrackerLogRow[] = [];
  const allRows: AllResultRow[] = [];
  const reqMap = new Map<string, TrackerRequirementOption>();

  for (const row of run.rows) {
    const qa = row.masterQa?.disposition || 'pass';
    const rowKey = `${row.anonymousCode}__${row.jdId}`;
    const shortDate = row.evaluatedAt ? row.evaluatedAt.slice(0, 10) : '';
    const scope: RequirementScope =
      specificJdId && row.jdId === specificJdId ? 'Mapped' : 'Universal';
    const stageScores = `${row.stage1.score} / ${row.stage2 ? row.stage2.score : '—'} / ${
      row.stage3 ? row.stage3.score : '—'
    }`;
    const whyMatched = formatWhyMatched(row);
    const whatToCheck = formatWhatToCheck(row);
    const defaultStatus: RecruiterStatus = qa === 'hold' ? 'Pending Review' : 'New';
    const recruiterStatus = savedStatuses[rowKey] || defaultStatus;
    const recruiterFeedback = savedNotes[rowKey] || '';

    const existingReq = reqMap.get(row.jdId);
    if (existingReq) {
      existingReq.count += 1;
    } else {
      reqMap.set(row.jdId, {
        jdId: row.jdId,
        jdRef: row.jobRef,
        jdTitle: row.jdTitle,
        clientProject: row.clientProject,
        scope,
        count: 1,
      });
    }

    const isAverageFit =
      row.finalScore < TRACKER_MIN_SCORE ||
      row.bucket === 'filtered' ||
      row.bucket === 'quarantined';

    if (isAverageFit) {
      const reason =
        row.masterQa?.flags?.[0]?.message ||
        row.stage3?.recruiterComment ||
        row.stage2?.summary ||
        row.stage1.summary;
      logRows.push({
        id: row.id,
        rowKey,
        date: shortDate,
        anonCode: row.anonymousCode,
        candidateName: row.candidateName,
        jdId: row.jdId,
        jdRef: row.jobRef,
        jdTitle: row.jdTitle,
        clientProject: row.clientProject,
        scope,
        stoppedAtStage: row.stoppedAtStage,
        finalScore: row.finalScore,
        bucket: row.bucket,
        masterQa: qa,
        reason,
        whatToCheck,
        recruiterStatus,
        recruiterFeedback,
      });
      allRows.push({
        id: row.id,
        rowKey,
        date: shortDate,
        anonCode: row.anonymousCode,
        candidateName: row.candidateName,
        fileName: row.fileName,
        jdId: row.jdId,
        jdRef: row.jobRef,
        jdTitle: row.jdTitle,
        clientProject: row.clientProject,
        scope,
        stoppedAtStage: row.stoppedAtStage,
        finalScore: row.finalScore,
        stageScores,
        tier: 'Average Fit',
        bucket: row.bucket,
        masterQa: qa,
        syncTarget: 'ATS only',
        whyMatched: reason,
        whatToCheck,
        recruiterStatus,
        recruiterFeedback,
      });
      continue;
    }

    const defaultIsStrong = row.finalScore >= strongThreshold && qa === 'pass';
    const sheetRow: TrackerSheetRow = {
      rowKey,
      date: shortDate,
      anonCode: row.anonymousCode,
      candidateName: row.candidateName,
      fileName: row.fileName,
      jdId: row.jdId,
      jdRef: row.jobRef,
      jdTitle: row.jdTitle,
      clientProject: row.clientProject,
      scope,
      finalScore: row.finalScore,
      stageScores,
      tier: defaultIsStrong ? 'Strong Fit' : 'Good Match',
      masterQa: qa,
      syncTarget: defaultIsStrong ? 'Email + App' : 'Email only',
      whyMatched,
      whatToCheck,
      recruiterStatus,
      recruiterFeedback,
    };

    if (!seenSheetKeys.has(rowKey)) {
      seenSheetKeys.add(rowKey);
      sheetRows.push(sheetRow);
    }

    allRows.push({
      id: row.id,
      rowKey,
      date: shortDate,
      anonCode: row.anonymousCode,
      candidateName: row.candidateName,
      fileName: row.fileName,
      jdId: row.jdId,
      jdRef: row.jobRef,
      jdTitle: row.jdTitle,
      clientProject: row.clientProject,
      scope,
      stoppedAtStage: row.stoppedAtStage,
      finalScore: row.finalScore,
      stageScores,
      tier: sheetRow.tier,
      bucket: row.bucket,
      masterQa: qa,
      syncTarget: sheetRow.syncTarget,
      whyMatched,
      whatToCheck,
      recruiterStatus,
      recruiterFeedback,
    });
  }

  // Keep Strong Fit tier and Email + App channel strictly synced with Strong Fit gate rules.
  if (options.strongFitRules) {
    const gate = evaluateStrongFitGate(sheetRows, options.strongFitRules);
    const passKeys = new Set(gate.notifyRows.map((r) => r.rowKey));
    for (const r of sheetRows) {
      if (passKeys.has(r.rowKey)) {
        r.tier = 'Strong Fit';
        r.syncTarget = 'Email + App';
      } else {
        r.tier = 'Good Match';
        r.syncTarget = 'Email only';
      }
    }
    for (const r of allRows) {
      if (r.tier === 'Average Fit') continue;
      if (passKeys.has(r.rowKey)) {
        r.tier = 'Strong Fit';
        r.syncTarget = 'Email + App';
      } else {
        r.tier = 'Good Match';
        r.syncTarget = 'Email only';
      }
    }
  }

  const requirements = Array.from(reqMap.values()).sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === 'Mapped' ? -1 : 1;
    return a.jdRef.localeCompare(b.jdRef);
  });

  return {
    allRows,
    sheetRows,
    logRows,
    requirements,
    strongFitCount: allRows.filter((r) => r.tier === 'Strong Fit').length,
    goodMatchCount: allRows.filter((r) => r.tier === 'Good Match').length,
    averageFitCount: allRows.filter((r) => r.tier === 'Average Fit').length,
    mappedCount: allRows.filter((r) => r.scope === 'Mapped').length,
    universalCount: allRows.filter((r) => r.scope === 'Universal').length,
  };
}

function csvCell(val: unknown): string {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildAllResultsCsv(rows: AllResultRow[]): string {
  const header = [
    'Date',
    'Anon Code',
    'Candidate',
    'JD ID',
    'Requirement Title',
    'Client / Project',
    'Scope',
    'Priority Tier',
    'Notify Channel',
    'Stopped Stage',
    'S1 / S2 / S3',
    'Final %',
    'Master QA',
    'Why Matched (AI Feedback)',
    'What to Check with Candidate',
    'Recruiter Status',
    'Recruiter Feedback',
  ].join(',');
  const body = rows.map((r) =>
    [
      r.date,
      r.anonCode,
      r.candidateName,
      r.jdRef,
      r.jdTitle,
      r.clientProject,
      r.scope,
      r.tier,
      r.syncTarget,
      `Stage ${r.stoppedAtStage}`,
      r.stageScores,
      r.finalScore,
      r.masterQa,
      r.whyMatched,
      r.whatToCheck,
      r.recruiterStatus,
      r.recruiterFeedback,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header, ...body].join('\n');
}

export function buildTrackerCsv(rows: TrackerSheetRow[]): string {
  const header = [
    'Date',
    'Anon Code',
    'Candidate',
    'JD ID',
    'Role Title',
    'Client / Project',
    'Scope',
    'Priority Tier',
    'Notify Channel',
    'S1 / S2 / S3',
    'Final %',
    'Master QA',
    'Why Matched (Justification)',
    'What to Check with Candidate',
    'Recruiter Status',
    'Recruiter Feedback',
  ].join(',');
  const body = rows.map((r) =>
    [
      r.date,
      r.anonCode,
      r.candidateName,
      r.jdRef,
      r.jdTitle,
      r.clientProject,
      r.scope,
      r.tier,
      r.syncTarget,
      r.stageScores,
      r.finalScore,
      r.masterQa,
      r.whyMatched,
      r.whatToCheck,
      r.recruiterStatus,
      r.recruiterFeedback,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header, ...body].join('\n');
}

export function buildLogReportCsv(rows: TrackerLogRow[]): string {
  const header = [
    'Date',
    'Anon Code',
    'Candidate',
    'JD ID',
    'Role Title',
    'Scope',
    'Stopped Stage',
    'Final %',
    'Outcome',
    'Master QA',
    'Reason',
    'Recruiter Feedback',
  ].join(',');
  const body = rows.map((r) =>
    [
      r.date,
      r.anonCode,
      r.candidateName,
      r.jdRef,
      r.jdTitle,
      r.scope,
      `Stage ${r.stoppedAtStage}`,
      r.finalScore,
      r.bucket,
      r.masterQa,
      r.reason,
      r.recruiterFeedback,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header, ...body].join('\n');
}
