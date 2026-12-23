import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  EyeOff,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  BRAIN_LAST_RUN_KEY,
  BRAIN_LEARNING_KEY,
  BrainCandidateInput,
  BrainQueueProgress,
  BrainRunSummary,
  BrainStatus,
  DEFAULT_STAGE3_PROMPT,
  JdPriority,
  JdSelfLog,
  LearningFeedbackEntry,
  MatrixMatchRow,
  RedactionSummary,
} from '../../data/brainTypes';
import { getActiveJds, JdRecord, MAX_ACTIVE_JDS } from '../../data/jdLibrary';
import {
  getStoredResumeBlob,
  listStoredResumes,
  StoredResumeMeta,
} from '../../data/internalStorage';
import { PipelineConfig } from '../../data/pipelineConfig';

interface AiBrainModalProps {
  open: boolean;
  onClose: () => void;
  jds: JdRecord[];
  config: PipelineConfig;
  lastRun: BrainRunSummary | null;
  onChangeLastRun: (run: BrainRunSummary | null) => void;
  onUpdateJds: (next: JdRecord[]) => void;
  onUpdateSettings: (patch: Partial<PipelineConfig['settings']>) => void;
}

type BrainTab = 'matrix' | 'selflog' | 'master' | 'config';
type RowFilter = 'all' | 'strong' | 'borderline' | 'held' | 'quarantined' | 'low' | 'filtered';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read stored file.'));
    reader.readAsDataURL(blob);
  });
}

function csvCell(val: unknown): string {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function loadLearningLog(): LearningFeedbackEntry[] {
  try {
    const raw = localStorage.getItem(BRAIN_LEARNING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LearningFeedbackEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLearningLog(entries: LearningFeedbackEntry[]) {
  try {
    localStorage.setItem(BRAIN_LEARNING_KEY, JSON.stringify(entries.slice(0, 80)));
  } catch {
    // Ignore storage quota errors
  }
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function AiBrainModal({
  open,
  onClose,
  jds,
  config,
  lastRun,
  onChangeLastRun,
  onUpdateJds,
  onUpdateSettings,
}: AiBrainModalProps) {
  const [tab, setTab] = useState<BrainTab>('matrix');
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [storedFiles, setStoredFiles] = useState<StoredResumeMeta[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<Record<string, boolean>>({});
  const [pastedCandidates, setPastedCandidates] = useState<BrainCandidateInput[]>([]);
  const [draftName, setDraftName] = useState('');
  const [draftText, setDraftText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [privacyPreview, setPrivacyPreview] = useState<{
    code: string;
    blindedText: string;
    redaction: RedactionSummary;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [queueJob, setQueueJob] = useState<BrainQueueProgress | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [learningLog, setLearningLog] = useState<LearningFeedbackEntry[]>(() => loadLearningLog());
  const [newRuleText, setNewRuleText] = useState('');
  const [newRuleRole, setNewRuleRole] = useState('All Roles');

  const [indexing, setIndexing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [filter, setFilter] = useState<RowFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const activeJds = useMemo(() => getActiveJds(jds), [jds]);
  const s = config.settings;

  const stage1Threshold = s.brainStage1Threshold ?? 35;
  const stage2Threshold = s.brainStage2Threshold ?? 50;
  const stage1UseLlm = Boolean(s.brainStage1UseLlm);
  const stage3Prompt = s.brainStage3Prompt ?? DEFAULT_STAGE3_PROMPT;
  const sampleRatePct = s.brainMasterSampleRatePct ?? 20;

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopPolling();
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const loadMeta = async () => {
      try {
        const res = await fetch('/api/brain/status');
        if (res.ok && !cancelled) {
          setStatus((await res.json()) as BrainStatus);
        }
      } catch {
        // Keep status null cleanly
      }
      try {
        const files = await listStoredResumes();
        if (!cancelled) {
          setStoredFiles(files);
          setSelectedFileIds((prev) => {
            const next: Record<string, boolean> = {};
            for (const f of files) {
              next[f.id] = prev[f.id] ?? true;
            }
            return next;
          });
        }
      } catch {
        if (!cancelled) setStoredFiles([]);
      }
    };
    void loadMeta();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  const filteredRows = useMemo(() => {
    if (!lastRun) return [];
    const q = query.trim().toLowerCase();
    return lastRun.rows.filter((r) => {
      if (filter !== 'all' && r.bucket !== filter) return false;
      if (!q) return true;
      return (
        r.candidateName.toLowerCase().includes(q) ||
        (r.anonymousCode || '').toLowerCase().includes(q) ||
        r.jobRef.toLowerCase().includes(q) ||
        r.jdTitle.toLowerCase().includes(q) ||
        r.clientProject.toLowerCase().includes(q)
      );
    });
  }, [lastRun, filter, query]);

  if (!open) return null;

  const selectedStoredCount = storedFiles.filter((f) => selectedFileIds[f.id]).length;
  const totalCandidatesSelected = selectedStoredCount + pastedCandidates.length;
  const queueBusy =
    queueJob !== null &&
    (queueJob.status === 'queued' || queueJob.status === 'running' || queueJob.status === 'paused');

  const updateLearning = (next: LearningFeedbackEntry[]) => {
    setLearningLog(next);
    saveLearningLog(next);
  };

  const handleAddPastedCandidate = () => {
    const cleanText = draftText.trim();
    if (cleanText.length < 20) {
      setNotice({ tone: 'error', text: 'Paste at least a short resume summary (20+ characters).' });
      return;
    }
    const cleanName = draftName.trim() || `Candidate ${pastedCandidates.length + 1}`;
    setPastedCandidates((prev) => [
      {
        id: `paste_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        text: cleanText,
      },
      ...prev,
    ]);
    setDraftName('');
    setDraftText('');
    setShowPasteBox(false);
    setNotice({ tone: 'info', text: `Added ${cleanName} to the queue batch.` });
  };

  const handlePreviewPrivacy = async () => {
    const candidate = pastedCandidates[0];
    if (!candidate && !draftText.trim()) {
      setNotice({
        tone: 'error',
        text: 'Paste a resume or add a candidate first to preview PII blinding.',
      });
      setShowPasteBox(true);
      return;
    }
    setPreviewLoading(true);
    setNotice(null);
    try {
      const target = candidate || { name: draftName.trim() || 'Candidate', text: draftText.trim() };
      const res = await fetch('/api/brain/privacy-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: target.name, text: target.text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Preview failed.');
      setPrivacyPreview(data);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Preview failed.' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleIndexJds = async () => {
    if (activeJds.length === 0) {
      setNotice({ tone: 'error', text: 'Activate at least one JD before building the self-log.' });
      return;
    }
    setIndexing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/brain/index-jds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jds: activeJds }),
      });
      const data = (await res.json()) as {
        logs?: Record<string, JdSelfLog>;
        engineUsed?: string;
        notice?: string;
        error?: string;
      };
      if (!res.ok || !data.logs) {
        throw new Error(data.error || 'Could not index active JDs.');
      }
      const updated = jds.map((jd) =>
        data.logs && data.logs[jd.id] ? { ...jd, selfLog: data.logs[jd.id] } : jd
      );
      onUpdateJds(updated);
      setNotice({
        tone: 'info',
        text: data.notice
          ? data.notice
          : `Self-log rebuilt for ${activeJds.length} active JD${activeJds.length === 1 ? '' : 's'} using ${data.engineUsed}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'JD indexing failed.',
      });
    } finally {
      setIndexing(false);
    }
  };

  const handleChangePriority = (jdId: string, priority: JdPriority) => {
    onUpdateJds(
      jds.map((jd) =>
        jd.id === jdId
          ? {
              ...jd,
              priority,
              selfLog: jd.selfLog ? { ...jd.selfLog, priority } : undefined,
            }
          : jd
      )
    );
  };

  const startPollingJob = (jobId: string, skippedWarnings: string[]) => {
    stopPolling();
    const poll = async () => {
      try {
        const res = await fetch(`/api/brain/queue/${jobId}`);
        if (!res.ok) return;
        const job = (await res.json()) as BrainQueueProgress;
        setQueueJob(job);

        if (job.status === 'completed' && job.result) {
          stopPolling();
          const finalRun: BrainRunSummary = {
            ...job.result,
            notices: [...(job.result.notices || []), ...skippedWarnings],
          };
          onChangeLastRun(finalRun);
          try {
            localStorage.setItem(BRAIN_LAST_RUN_KEY, JSON.stringify(finalRun));
          } catch {
            // Ignore quota errors
          }
          setFilter('all');
          setNotice({
            tone: 'info',
            text: `Done: ${finalRun.pairCount} pairs (${finalRun.candidateCount} CVs × ${finalRun.jdCount} JDs) · ${finalRun.piiStrippedTotal || 0} PII items stripped · ${finalRun.strongCount} pushed, ${finalRun.heldCount || 0} held by Master.`,
          });
        } else if (job.status === 'cancelled' || job.status === 'failed') {
          stopPolling();
          setNotice({
            tone: job.status === 'failed' ? 'error' : 'info',
            text: job.error || `Queue job ${job.status}.`,
          });
        }
      } catch {
        // Retry next tick cleanly
      }
    };
    void poll();
    pollTimerRef.current = window.setInterval(() => {
      void poll();
    }, 650);
  };

  const handleRunQueue = async () => {
    if (activeJds.length === 0) {
      setNotice({ tone: 'error', text: 'No active JDs found. Turn on at least one JD in the JDs box.' });
      return;
    }
    if (totalCandidatesSelected === 0) {
      setNotice({
        tone: 'error',
        text: 'Select a file from Storage or paste a candidate resume first.',
      });
      return;
    }

    setNotice(null);
    setExpandedRowId(null);

    try {
      const prepared: BrainCandidateInput[] = [...pastedCandidates];
      const skippedWarnings: string[] = [];

      for (const fileMeta of storedFiles) {
        if (!selectedFileIds[fileMeta.id]) continue;
        const record = await getStoredResumeBlob(fileMeta.id);
        if (!record) continue;
        const base64 = await blobToBase64(record.blob);
        const exRes = await fetch('/api/brain/extract-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64: base64,
            mimeType: record.mimeType,
            fileName: record.name,
          }),
        });
        const exData = (await exRes.json()) as { text?: string; warning?: string; error?: string };
        if (!exRes.ok || !exData.text || exData.text.trim().length < 20) {
          skippedWarnings.push(
            `${record.name}: ${exData.warning || exData.error || 'could not extract readable text'}`
          );
          continue;
        }
        prepared.push({
          id: record.id,
          name:
            record.name
              .replace(/\.(pdf|docx|txt|md)$/i, '')
              .replace(/[_-]+/g, ' ')
              .trim() || record.name,
          fileName: record.name,
          text: exData.text,
        });
      }

      if (prepared.length === 0) {
        setNotice({
          tone: 'error',
          text:
            skippedWarnings[0] ||
            'No readable resume text could be extracted. Try pasting resume text directly.',
        });
        return;
      }

      const startRes = await fetch('/api/brain/queue/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidates: prepared,
          jds: activeJds,
          options: {
            stage1UseLlm,
            stage1Threshold,
            stage2Threshold,
            strongThreshold: s.strongThreshold,
            borderlineThreshold: s.borderlineThreshold,
            stage3Prompt,
            masterSampleRatePct: sampleRatePct,
            learningRules: learningLog.filter((l) => l.ruleActive && l.approvedRule),
          },
        }),
      });
      const started = (await startRes.json()) as BrainQueueProgress & { error?: string };
      if (!startRes.ok || !started.jobId) {
        throw new Error(started.error || 'Could not queue evaluation batch.');
      }
      setQueueJob(started);
      startPollingJob(started.jobId, skippedWarnings);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Queue start failed.',
      });
    }
  };

  const handleControlQueue = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!queueJob) return;
    try {
      const res = await fetch(`/api/brain/queue/${queueJob.jobId}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const updated = (await res.json()) as BrainQueueProgress;
        setQueueJob(updated);
      }
    } catch {
      // Ignore transient control error
    }
  };

  const handleMasterOverride = (
    row: MatrixMatchRow,
    decision: 'approved_push' | 'confirmed_hold' | 'override_reject'
  ) => {
    if (!lastRun) return;
    const updatedRows = lastRun.rows.map((r) => {
      if (r.id !== row.id) return r;
      if (decision === 'approved_push') {
        return { ...r, bucket: 'strong' as const, pushedNext: true };
      }
      if (decision === 'override_reject') {
        return { ...r, bucket: 'low' as const, pushedNext: false };
      }
      return { ...r, bucket: 'held' as const, pushedNext: false };
    });
    const nextRun: BrainRunSummary = {
      ...lastRun,
      rows: updatedRows,
      strongCount: updatedRows.filter((r) => r.bucket === 'strong').length,
      heldCount: updatedRows.filter((r) => r.bucket === 'held').length,
      lowCount: updatedRows.filter((r) => r.bucket === 'low').length,
    };
    onChangeLastRun(nextRun);
    try {
      localStorage.setItem(BRAIN_LAST_RUN_KEY, JSON.stringify(nextRun));
    } catch {
      // Ignore quota errors
    }

    // Save strictly anonymized calibration feedback (zero PII!)
    const entry: LearningFeedbackEntry = {
      id: `fb_${Date.now()}`,
      anonymousCode: row.anonymousCode || 'TF-C-ANON',
      jobRef: row.jobRef,
      roleFamily: row.stage1.roleDetected,
      modelScore: row.finalScore,
      masterDisposition: row.masterQa?.disposition || 'pass',
      humanDecision: decision,
      note:
        decision === 'approved_push'
          ? `Master approved push for ${row.jobRef} after review`
          : decision === 'override_reject'
          ? `Master overrode model score (${row.finalScore}%) to Reject`
          : `Master confirmed Hold on ${row.jobRef}`,
      ruleActive: false,
      createdAt: new Date().toISOString(),
    };
    updateLearning([entry, ...learningLog]);
    setNotice({
      tone: 'info',
      text: `Recorded anonymized calibration log for ${row.anonymousCode} (${row.jobRef}).`,
    });
  };

  const handleAddLearningRule = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newRuleText.trim();
    if (text.length < 8) return;
    const entry: LearningFeedbackEntry = {
      id: `rule_${Date.now()}`,
      anonymousCode: 'MASTER-POLICY',
      jobRef: 'ALL',
      roleFamily: newRuleRole,
      modelScore: 0,
      masterDisposition: 'pass',
      humanDecision: 'rule_added',
      note: 'Approved recruiter tuning rule',
      approvedRule: text,
      ruleActive: true,
      createdAt: new Date().toISOString(),
    };
    updateLearning([entry, ...learningLog]);
    setNewRuleText('');
    setNotice({
      tone: 'info',
      text: 'Added active calibration rule — Stage 3 will apply it on the next queue run.',
    });
  };

  const handleExportCsv = () => {
    if (!lastRun || lastRun.rows.length === 0) return;
    const headers = [
      'Anonymous Code',
      'Candidate',
      'PII Stripped',
      'JD Ref',
      'JD Title',
      'Client / Project',
      'Priority',
      'Stage 1 Score',
      'Stage 2 Score',
      'Stage 3 Score',
      'Final Score',
      'Master QA',
      'Outcome',
      'Pushed Next',
      'Employer Exposure',
      'Recruiter Comment',
      'Interview Questions',
    ];
    const lines = [headers.join(',')];
    for (const r of lastRun.rows) {
      lines.push(
        [
          r.anonymousCode,
          r.candidateName,
          r.redactionSummary?.totalRemoved ?? 0,
          r.jobRef,
          r.jdTitle,
          r.clientProject,
          r.priority,
          r.stage1.score,
          r.stage2 ? r.stage2.score : '',
          r.stage3 ? r.stage3.score : '',
          r.finalScore,
          r.masterQa?.disposition || 'pass',
          r.bucket,
          r.pushedNext ? 'Yes' : 'No',
          r.stage2?.employerExposure || '',
          r.stage3?.recruiterComment || r.stage1.summary,
          (r.stage3?.interviewQuestions || []).join(' | '),
        ]
          .map(csvCell)
          .join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-brain-matrix-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const outcomeLabel = (row: MatrixMatchRow) => {
    if (row.bucket === 'quarantined') return { text: 'Quarantined', cls: 'text-rose-700 font-semibold' };
    if (row.bucket === 'held') return { text: 'Master Hold', cls: 'text-amber-700 font-semibold' };
    if (row.bucket === 'strong') return { text: 'Strong · Push', cls: 'text-emerald-700 font-medium' };
    if (row.bucket === 'borderline') return { text: 'Review', cls: 'text-amber-700 font-medium' };
    if (row.bucket === 'low') return { text: 'Low fit', cls: 'text-rose-700' };
    return { text: 'Filtered S1', cls: 'text-slate-500' };
  };

  const indexedCount = activeJds.filter((j) => Boolean(j.selfLog)).length;
  const activeRuleCount = learningLog.filter((l) => l.ruleActive && l.approvedRule).length;
  const alertCount = lastRun?.alerts?.length || 0;
  const progressPct = queueJob && queueJob.totalCandidates > 0
    ? Math.round((queueJob.processedCandidates / queueJob.totalCandidates) * 100)
    : 0;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="AI Brain Matrix"
        className="flex max-h-[89vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Cpu className="h-4 w-4 shrink-0 text-indigo-600" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                AI Brain
              </h2>
              <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-slate-500">
                <span>PII Blinded</span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeJds.length}/{MAX_ACTIVE_JDS} active JDs
                </span>
                <span aria-hidden="true">·</span>
                <span>{indexedCount} indexed</span>
                <span aria-hidden="true">·</span>
                <span>
                  Groq: {status ? (status.groqConfigured ? 'Connected' : 'Not set') : 'Checking'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  OpenRouter:{' '}
                  {status ? (status.openrouterConfigured ? 'Connected' : 'Not set') : 'Checking'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
              {(
                [
                  ['matrix', 'Matrix Run'],
                  ['selflog', 'JD Self-Log'],
                  ['master', alertCount > 0 ? `Master QA (${alertCount})` : 'Master QA'],
                  ['config', 'Stages & Prompt'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setTab(key);
                  }}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Brain"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Notice bar */}
        {notice && (
          <div
            className={`flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-2 text-xs ${
              notice.tone === 'error'
                ? 'bg-rose-50/70 text-rose-700'
                : 'bg-indigo-50/70 text-indigo-800'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-0.5 hover:bg-white/70"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Live Async Burst Queue Bar */}
        {queueJob && queueBusy && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-100 bg-indigo-50/50 px-5 py-2.5 text-xs">
            <div className="min-w-[240px] flex-1">
              <div className="flex flex-wrap items-center gap-x-2 text-indigo-900 tabular-nums">
                <span className="font-semibold capitalize">{queueJob.status} queue</span>
                <span>
                  {queueJob.processedCandidates}/{queueJob.totalCandidates} CVs ({progressPct}%)
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {queueJob.processedPairs}/{queueJob.totalPairs} pairs
                </span>
                <span aria-hidden="true">·</span>
                <span>{queueJob.piiStrippedTotal} PII stripped</span>
                <span aria-hidden="true">·</span>
                <span>ETA {formatDuration(queueJob.etaMs)}</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
                <div
                  className="h-full bg-indigo-600 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {queueJob.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => void handleControlQueue('pause')}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Pause className="h-3 w-3" />
                  <span>Pause</span>
                </button>
              ) : queueJob.status === 'paused' ? (
                <button
                  type="button"
                  onClick={() => void handleControlQueue('resume')}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                >
                  <Play className="h-3 w-3" />
                  <span>Resume</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleControlQueue('cancel')}
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
              >
                <Square className="h-3 w-3" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: MATRIX RUN (ALL ACTIVE JDs × ALL CANDIDATES) */}
        {tab === 'matrix' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="space-y-3 border-b border-slate-100 px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">All JDs × All CVs (Blinded)</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{activeJds.length} active JDs</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{totalCandidatesSelected} CVs</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-slate-500">
                    {activeJds.length * totalCandidatesSelected} pairs
                  </span>
                  {activeRuleCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-indigo-700 tabular-nums">
                        {activeRuleCount} tuned rule{activeRuleCount === 1 ? '' : 's'}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePreviewPrivacy()}
                    disabled={previewLoading}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>{previewLoading ? 'Checking...' : 'Privacy Check'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((v) => !v)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Paste CV</span>
                  </button>
                  {lastRun && lastRun.rows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={queueBusy || activeJds.length === 0 || totalCandidatesSelected === 0}
                    onClick={() => void handleRunQueue()}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {queueBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Queued</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        <span>Run Queue</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {(storedFiles.length > 0 || pastedCandidates.length > 0) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  {storedFiles.map((f) => (
                    <label
                      key={f.id}
                      className="flex cursor-pointer items-center gap-1.5 text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedFileIds[f.id])}
                        onChange={(e) =>
                          setSelectedFileIds((prev) => ({
                            ...prev,
                            [f.id]: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 accent-indigo-600"
                      />
                      <span className="max-w-[200px] truncate">{f.name}</span>
                    </label>
                  ))}
                  {pastedCandidates.map((pc) => (
                    <span key={pc.id} className="inline-flex items-center gap-1 text-slate-700">
                      <span className="font-medium">{pc.name}</span>
                      <span className="text-[11px] text-slate-400">(pasted)</span>
                      <button
                        type="button"
                        aria-label={`Remove ${pc.name}`}
                        onClick={() =>
                          setPastedCandidates((prev) => prev.filter((item) => item.id !== pc.id))
                        }
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Privacy Redaction Preview */}
              {privacyPreview && (
                <div className="space-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] tabular-nums text-slate-700">
                      <span className="font-semibold text-emerald-700">
                        Code sent to AI: {privacyPreview.code}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{privacyPreview.redaction.totalRemoved} private items stripped</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Emails {privacyPreview.redaction.emailsRemoved} / Phones{' '}
                        {privacyPreview.redaction.phonesRemoved} / Links{' '}
                        {privacyPreview.redaction.urlsRemoved} / Name{' '}
                        {privacyPreview.redaction.nameHitsRemoved}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPrivacyPreview(null)}
                      className="text-[11px] text-slate-500 hover:text-slate-800"
                    >
                      Close preview
                    </button>
                  </div>
                  <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] leading-relaxed text-slate-700">
                    {privacyPreview.blindedText}
                  </pre>
                </div>
              )}

              {showPasteBox && (
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="Candidate name (stripped before AI)"
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
                    />
                    <div className="flex justify-end gap-2 sm:col-span-2">
                      <button
                        type="button"
                        onClick={() => setShowPasteBox(false)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddPastedCandidate}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        Add Candidate
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={4}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="Paste resume text (include name, email, phone, LinkedIn to test PII stripping)..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed outline-none focus:border-indigo-500"
                  />
                </div>
              )}
            </div>

            {lastRun && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ['all', `All (${lastRun.pairCount})`],
                      ['strong', `Strong (${lastRun.strongCount})`],
                      ['held', `Held (${lastRun.heldCount || 0})`],
                      ['quarantined', `Quarantined (${lastRun.quarantinedCount || 0})`],
                      ['borderline', `Review (${lastRun.borderlineCount})`],
                      ['low', `Low (${lastRun.lowCount})`],
                      ['filtered', `Filtered (${lastRun.filteredCount})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                        filter === key
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative w-52 max-w-full">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search code, name, JD..."
                    aria-label="Filter matrix rows"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2.5 text-xs outline-none focus:border-indigo-500 focus:bg-white"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto">
              {!lastRun ? (
                <div className="px-5 py-14 text-center">
                  <p className="text-sm font-medium text-slate-700">No queue run yet</p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                    Every resume is automatically stripped of name, email, phone, LinkedIn, and IDs before AI Brain sees it — replaced by a unique code and re-linked after Master QA approval.
                  </p>
                </div>
              ) : filteredRows.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  No matrix pairs match the current filter.
                </div>
              ) : (
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50/95 backdrop-blur">
                    <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                      <th className="w-7 py-2.5 pl-4 pr-1" />
                      <th className="px-2 py-2.5">Code / Candidate</th>
                      <th className="px-2 py-2.5">Job Description</th>
                      <th className="px-2 py-2.5 text-right">S1</th>
                      <th className="px-2 py-2.5 text-right">S2</th>
                      <th className="px-2 py-2.5 text-right">S3</th>
                      <th className="px-2 py-2.5 text-right">Final</th>
                      <th className="px-2 py-2.5">Master QA</th>
                      <th className="py-2.5 pl-2 pr-5">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.map((row) => {
                      const isExpanded = expandedRowId === row.id;
                      const out = outcomeLabel(row);
                      const qaDisp = row.masterQa?.disposition || 'pass';
                      const qaCls =
                        qaDisp === 'quarantine'
                          ? 'text-rose-700 font-semibold'
                          : qaDisp === 'hold'
                          ? 'text-amber-700 font-semibold'
                          : qaDisp === 'warn'
                          ? 'text-amber-700'
                          : 'text-emerald-700';
                      return (
                        <Fragment key={row.id}>
                          <tr
                            onClick={() => setExpandedRowId(isExpanded ? null : row.id)}
                            className="cursor-pointer transition-colors hover:bg-slate-50"
                          >
                            <td className="py-2.5 pl-4 pr-1 text-slate-400">
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </td>
                            <td className="max-w-[200px] truncate px-2 py-2.5">
                              <span className="font-mono text-[11px] font-semibold text-indigo-700">
                                {row.anonymousCode || 'TF-C'}
                              </span>
                              <span className="ml-1.5 text-slate-700">{row.candidateName}</span>
                            </td>
                            <td className="max-w-[220px] truncate px-2 py-2.5 text-slate-700">
                              <span className="font-mono text-[11px] font-semibold text-slate-800">
                                {row.jobRef}
                              </span>{' '}
                              · {row.jdTitle}
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {row.stage1.score}%
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {row.stage2 ? `${row.stage2.score}%` : '—'}
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {row.stage3 ? `${row.stage3.score}%` : '—'}
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {row.finalScore}%
                            </td>
                            <td className={`whitespace-nowrap px-2 py-2.5 text-[11px] capitalize ${qaCls}`}>
                              {qaDisp}
                            </td>
                            <td className={`whitespace-nowrap py-2.5 pl-2 pr-5 text-[11px] ${out.cls}`}>
                              {out.text}
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={9} className="px-6 py-4">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2 text-[11px] text-slate-600">
                                  <span className="tabular-nums">
                                    Privacy Shield: code{' '}
                                    <span className="font-mono font-semibold text-slate-800">
                                      {row.anonymousCode}
                                    </span>{' '}
                                    · {row.redactionSummary?.totalRemoved ?? 0} PII items removed before AI ·{' '}
                                    {row.redactionSummary?.preSendLeakFree ? 'Leak-free' : 'Local-only fallback'}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleMasterOverride(row, 'approved_push')}
                                      className="rounded border border-emerald-200 bg-white px-2 py-0.5 font-medium text-emerald-700 hover:bg-emerald-50"
                                    >
                                      Approve Push
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMasterOverride(row, 'confirmed_hold')}
                                      className="rounded border border-amber-200 bg-white px-2 py-0.5 font-medium text-amber-700 hover:bg-amber-50"
                                    >
                                      Keep Held
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMasterOverride(row, 'override_reject')}
                                      className="rounded border border-rose-200 bg-white px-2 py-0.5 font-medium text-rose-700 hover:bg-rose-50"
                                    >
                                      Reject
                                    </button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                                  <div>
                                    <div className="text-[11px] font-semibold text-slate-800">
                                      Stage 1 · Basic Gate ({row.stage1.engine})
                                    </div>
                                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                      {row.stage1.summary}
                                    </p>
                                    {row.stage1.primaryHits.length > 0 && (
                                      <p className="mt-1 text-[11px] text-emerald-700">
                                        Matched: {row.stage1.primaryHits.join(', ')}
                                      </p>
                                    )}
                                  </div>

                                  <div>
                                    <div className="text-[11px] font-semibold text-slate-800">
                                      Stage 2 · Context &amp; Employers{' '}
                                      {row.stage2 ? `(${row.stage2.engine})` : ''}
                                    </div>
                                    {row.stage2 ? (
                                      <>
                                        <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                          {row.stage2.contextSummary}
                                        </p>
                                        <p className="mt-1 text-[11px] text-slate-700">
                                          {row.stage2.employerExposure}
                                        </p>
                                      </>
                                    ) : (
                                      <p className="mt-1 text-xs text-slate-500">
                                        Stopped at Stage 1 (saved tokens).
                                      </p>
                                    )}
                                  </div>

                                  <div>
                                    <div className="text-[11px] font-semibold text-slate-800">
                                      Stage 3 · Judge &amp; Master QA{' '}
                                      {row.stage3 ? `(${row.stage3.engine})` : ''}
                                    </div>
                                    {row.stage3 ? (
                                      <div className="mt-1 space-y-1.5 text-xs text-slate-700">
                                        <p className="leading-relaxed">{row.stage3.recruiterComment}</p>
                                        {row.stage3.interviewQuestions.length > 0 && (
                                          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600">
                                            {row.stage3.interviewQuestions.map((q, idx) => (
                                              <li key={idx}>{q}</li>
                                            ))}
                                          </ul>
                                        )}
                                      </div>
                                    ) : (
                                      <p className="mt-1 text-xs text-slate-500">
                                        Stopped before Stage 3.
                                      </p>
                                    )}
                                    {row.masterQa && row.masterQa.flags.length > 0 && (
                                      <p className="mt-1.5 text-[11px] text-amber-800">
                                        Master flag: {row.masterQa.flags.map((f) => f.message).join(' · ')}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {lastRun && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-5 py-2 text-[11px] tabular-nums text-slate-500">
                <span>
                  {lastRun.pairCount} pairs → {lastRun.stage1Passed} passed S1 →{' '}
                  {lastRun.stage2Passed} passed S2 → {lastRun.stage3Evaluated} judged S3 ·{' '}
                  {lastRun.piiStrippedTotal || 0} PII stripped
                </span>
                <span>
                  Master: {lastRun.masterPassedCount ?? 0} pass · {lastRun.masterWarnedCount ?? 0} warn ·{' '}
                  {lastRun.heldCount ?? 0} hold · {lastRun.quarantinedCount ?? 0} quarantine
                </span>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: JOB 1 — JD SELF-LOG */}
        {tab === 'selflog' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
              <div className="text-xs text-slate-600">
                Caches role family, primary/secondary skills, knockouts, and priority once per JD so 100-resume bursts run fast without re-reading JDs.
              </div>
              <button
                type="button"
                disabled={indexing || activeJds.length === 0}
                onClick={() => void handleIndexJds()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${indexing ? 'animate-spin' : ''}`} />
                <span>{indexing ? 'Indexing...' : 'Rebuild Self-Log'}</span>
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              {activeJds.length === 0 ? (
                <div className="px-5 py-12 text-center text-xs text-slate-500">
                  No active JDs. Add or turn ON a JD in the JDs library first.
                </div>
              ) : (
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50/95">
                    <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 pl-5 pr-2">JD</th>
                      <th className="px-2 py-2.5">Role Family</th>
                      <th className="px-2 py-2.5">Primary Skills</th>
                      <th className="px-2 py-2.5">Priority</th>
                      <th className="py-2.5 pl-2 pr-5">Indexed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeJds.map((jd) => {
                      const prio: JdPriority = jd.priority || jd.selfLog?.priority || 'normal';
                      return (
                        <tr key={jd.id}>
                          <td className="py-2.5 pl-5 pr-2">
                            <div className="font-mono text-[11px] font-semibold text-slate-800">
                              {jd.jobRef}
                            </div>
                            <div className="max-w-[200px] truncate text-xs text-slate-700">
                              {jd.title}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-700">
                            {jd.selfLog?.roleFamily || 'Not indexed'}
                          </td>
                          <td className="max-w-[260px] truncate px-2 py-2.5 text-slate-600">
                            {jd.selfLog?.primarySkills.join(', ') || jd.requiredSkills || '—'}
                          </td>
                          <td className="px-2 py-2.5">
                            <select
                              aria-label={`Priority for ${jd.jobRef}`}
                              value={prio}
                              onChange={(e) =>
                                handleChangePriority(jd.id, e.target.value as JdPriority)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs capitalize text-slate-700 outline-none focus:border-indigo-500"
                            >
                              <option value="high">High</option>
                              <option value="normal">Normal</option>
                              <option value="low">Low</option>
                            </select>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pl-2 pr-5 text-[11px] tabular-nums text-slate-500">
                            {jd.selfLog
                              ? `${jd.selfLog.indexedBy} · ${new Date(
                                  jd.selfLog.indexedAt
                                ).toLocaleDateString()}`
                              : 'Pending'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: MASTER QA GOVERNANCE & ANONYMIZED SELF-LEARNING */}
        {tab === 'master' && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="max-w-2xl">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>Strict Master QA Policy (Checks 100% of Outputs)</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                  Every output from Stages 1–3 passes 6 deterministic policy gates: PII leak check, protected-attribute bias check, cross-model drift (&gt;30 pt Hold / &gt;20 pt Warn), score-vs-comment contradiction, evidence hallucination check, and recruiter-assist completeness.
                </p>
              </div>
              <div className="w-48 shrink-0">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-700">Deep sample audit</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {sampleRatePct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={sampleRatePct}
                  onChange={(e) =>
                    onUpdateSettings({ brainMasterSampleRatePct: Number(e.target.value) })
                  }
                  className="mt-1 w-full accent-indigo-600"
                />
              </div>
            </div>

            {/* Communication Policy Table */}
            <div>
              <h3 className="text-xs font-semibold text-slate-900">Escalation &amp; communication policy</h3>
              <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-[11px]">
                <div className="flex flex-wrap justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-emerald-700">Pass</span>
                  <span className="text-slate-600">Auto-approved to push to Sheet / Recruiter Notify</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-amber-700">Warn</span>
                  <span className="text-slate-600">Allowed with Master warning note attached for recruiter check</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-amber-800">Hold</span>
                  <span className="text-slate-600">Blocked from auto-push · Sent to Manual Review + Admin alert</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-rose-700">Quarantine</span>
                  <span className="text-slate-600">PII/bias leak stopped immediately · Output scrubbed · Strict alert logged</span>
                </div>
              </div>
            </div>

            {/* Live Policy Alerts */}
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                Active Master alerts ({alertCount})
              </h3>
              {alertCount === 0 ? (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  No policy alerts in the latest run.
                </p>
              ) : (
                <div className="mt-2 max-h-44 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-[11px]">
                    <tbody className="divide-y divide-slate-100">
                      {(lastRun?.alerts || []).map((a) => (
                        <tr key={a.id}>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-800">
                            {a.anonymousCode}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-600">
                            {a.jobRef}
                          </td>
                          <td
                            className={`whitespace-nowrap px-2 py-2 font-semibold capitalize ${
                              a.severity === 'quarantine' ? 'text-rose-700' : 'text-amber-700'
                            }`}
                          >
                            {a.severity}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{a.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Anonymized Self-Learning / Fine-Tuning Loop */}
            <div className="border-t border-slate-100 pt-4">
              <h3 className="text-xs font-semibold text-slate-900">
                Anonymized self-learning &amp; tuning rules ({activeRuleCount} active)
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Approved rules feed directly into Stage 3 on every future run — using zero PII and requiring human/Master approval so the AI never drifts blindly.
              </p>

              <form onSubmit={handleAddLearningRule} className="mt-2.5 flex flex-wrap gap-2">
                <select
                  aria-label="Rule role family"
                  value={newRuleRole}
                  onChange={(e) => setNewRuleRole(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-indigo-500"
                >
                  <option>All Roles</option>
                  <option>Java / Backend</option>
                  <option>Frontend / Full-Stack JS</option>
                  <option>Sales / Business Development</option>
                  <option>Data / Analytics / AI</option>
                  <option>DevOps / Cloud</option>
                </select>
                <input
                  type="text"
                  value={newRuleText}
                  onChange={(e) => setNewRuleText(e.target.value)}
                  placeholder="e.g. Penalize keyword-only Spring Boot mentions without production API ownership"
                  className="min-w-[240px] flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  className="whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Add Rule
                </button>
              </form>

              {learningLog.length > 0 && (
                <div className="mt-3 max-h-48 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-[11px]">
                    <tbody className="divide-y divide-slate-100">
                      {learningLog.map((entry) => (
                        <tr key={entry.id}>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-600">
                            {entry.anonymousCode}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-slate-700">
                            {entry.roleFamily}
                          </td>
                          <td className="px-2 py-2 text-slate-700">
                            {entry.approvedRule || entry.note}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right">
                            {entry.approvedRule && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateLearning(
                                    learningLog.map((l) =>
                                      l.id === entry.id ? { ...l, ruleActive: !l.ruleActive } : l
                                    )
                                  )
                                }
                                className={`mr-2 font-medium ${
                                  entry.ruleActive ? 'text-emerald-700' : 'text-slate-400'
                                }`}
                              >
                                {entry.ruleActive ? 'Active' : 'Paused'}
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Delete calibration entry"
                              onClick={() =>
                                updateLearning(learningLog.filter((l) => l.id !== entry.id))
                              }
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="inline h-3 w-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: STAGES, MODELS & CUSTOM STAGE 3 PROMPT */}
        {tab === 'config' && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                3-stage open-source model routing + Master QA
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Uses separate free-tier models per stage with Privacy Shield before Stage 1 and Master QA after Stage 3.
              </p>
              <div className="mt-2.5 divide-y divide-slate-100 rounded-xl border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-slate-800">Pre-Brain Privacy Shield</span>
                  <span className="font-mono text-[11px] text-emerald-700">
                    Strip PII → Assign TF-C-XXXXXX code
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-slate-800">Stage 1 · Basic Gate</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    Local Rules{stage1UseLlm ? ` + ${status?.models.stage1 || 'openai/gpt-oss-20b'}` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-slate-800">Stage 2 · Moderate Fit</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {status?.models.stage2 || 'qwen/qwen3.8-27b'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="font-semibold text-slate-800">Stage 3 · Deep Judge</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {status?.models.stage3 || 'openai/gpt-oss-120b'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 px-3.5 py-2">
                  <span className="text-slate-600">Fallback &amp; Post-Brain</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {status?.models.fallback || 'openrouter/free'} → Local → Master QA → Re-link code
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between">
                  <label className="font-medium text-slate-700">Stage 1 pass score</label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {stage1Threshold}%
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={70}
                  value={stage1Threshold}
                  onChange={(e) =>
                    onUpdateSettings({ brainStage1Threshold: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-indigo-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="font-medium text-slate-700">Stage 2 pass score</label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {stage2Threshold}%
                  </span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={85}
                  value={stage2Threshold}
                  onChange={(e) =>
                    onUpdateSettings({ brainStage2Threshold: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-indigo-600"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2">
                <div>
                  <div className="font-medium text-slate-800">Use LLM in Stage 1</div>
                  <div className="text-[11px] text-slate-500">Off saves daily free quota</div>
                </div>
                <input
                  type="checkbox"
                  checked={stage1UseLlm}
                  onChange={(e) => onUpdateSettings({ brainStage1UseLlm: e.target.checked })}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-slate-900">
                  Stage 3 deep-review prompt (saved automatically)
                </label>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ brainStage3Prompt: DEFAULT_STAGE3_PROMPT })}
                  className="text-[11px] font-medium text-indigo-600 hover:underline"
                >
                  Reset default
                </button>
              </div>
              <textarea
                rows={7}
                value={stage3Prompt}
                onChange={(e) => onUpdateSettings({ brainStage3Prompt: e.target.value })}
                className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-slate-800 outline-none focus:border-indigo-500"
              />
            </div>

            <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-600">
              <div className="font-semibold text-slate-800">
                100-resume burst &amp; Vercel note
              </div>
              <p className="mt-0.5 text-slate-500">
                This app runs a non-blocking queue (2 concurrent cloud workers / 8 local workers, content-hash dedupe, pause/resume/cancel). For production Vercel deployments, trigger the queue via chunked batches or a background worker (e.g., Upstash QStash / Inngest) so serverless function timeouts never interrupt large bursts.
              </p>
              <div className="mt-2 space-y-0.5 font-mono text-slate-700">
                <div>GROQ_API_KEY — primary free open-source engine</div>
                <div>OPENROUTER_API_KEY — optional backup (openrouter/free)</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
