import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, CloudUpload, Download, RefreshCw, Search, Sheet, X } from 'lucide-react';
import {
  buildAllResultsCsv,
  buildLogReportCsv,
  buildTrackerCsv,
  buildTrackerSplit,
  RECRUITER_STATUS_OPTIONS,
  type PriorityTier,
  type RecruiterStatus,
  type RequirementScope,
  type SyncTarget,
  type TrackerSheetRow,
  TRACKER_MIN_SCORE,
} from '../../data/trackerMapper';
import type { BrainRunSummary } from '../../data/brainTypes';
import type { StrongFitRules } from '../../data/androidNotifyContract';

interface TrackerModalProps {
  open: boolean;
  onClose: () => void;
  lastRun: BrainRunSummary | null;
  strongThreshold: number;
  specificJdId?: string;
  strongFitRules?: StrongFitRules;
  statuses: Record<string, RecruiterStatus>;
  notes: Record<string, string>;
  onChangeStatus: (rowKey: string, status: RecruiterStatus) => void;
  onChangeNote: (rowKey: string, note: string) => void;
  sheetConfigured?: boolean;
  syncing?: boolean;
  refreshing?: boolean;
  syncMessage?: { tone: 'ok' | 'info' | 'error'; text: string } | null;
  liveSheetRows?: TrackerSheetRow[];
  onSyncToSheet?: (rows: TrackerSheetRow[]) => void;
  onRefreshFromSheet?: () => void;
}

type TrackerTab = 'all' | 'sheet' | 'logs';
type ScopeFilter = 'all' | RequirementScope;
type LogFilter = 'all' | 'filtered' | 'low' | 'held' | 'quarantined';

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function TrackerModal({
  open,
  onClose,
  lastRun,
  strongThreshold,
  specificJdId,
  strongFitRules,
  statuses,
  notes,
  onChangeStatus,
  onChangeNote,
  sheetConfigured = false,
  syncing = false,
  refreshing = false,
  syncMessage = null,
  liveSheetRows = [],
  onSyncToSheet,
  onRefreshFromSheet,
}: TrackerModalProps) {
  const [tab, setTab] = useState<TrackerTab>('all');
  const [query, setQuery] = useState('');
  const [selectedReqId, setSelectedReqId] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const split = useMemo(
    () =>
      buildTrackerSplit(lastRun, strongThreshold, statuses, {
        savedNotes: notes,
        specificJdId,
        strongFitRules,
      }),
    [lastRun, strongThreshold, statuses, notes, specificJdId, strongFitRules]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const matchSearch = (fields: string[], rawQuery: string) => {
    if (!rawQuery) return true;
    return fields.some((f) => f.toLowerCase().includes(rawQuery));
  };

  const filteredAllRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return split.allRows.filter((r) => {
      if (selectedReqId !== 'all' && r.jdId !== selectedReqId) return false;
      if (scopeFilter !== 'all' && r.scope !== scopeFilter) return false;
      return matchSearch(
        [
          r.anonCode,
          r.candidateName,
          r.jdRef,
          r.jdTitle,
          r.clientProject,
          r.whyMatched,
          r.whatToCheck,
          r.recruiterFeedback,
        ],
        q
      );
    });
  }, [split.allRows, selectedReqId, scopeFilter, query]);

  const mergedSheetRows = useMemo(() => {
    const byKey = new Map<string, TrackerSheetRow>();
    // Start with live rows pulled from Google Sheet (works even on a fresh browser with no local run).
    for (const lr of liveSheetRows) {
      byKey.set(lr.rowKey, {
        ...lr,
        recruiterStatus: statuses[lr.rowKey] ?? lr.recruiterStatus,
        recruiterFeedback: notes[lr.rowKey] ?? lr.recruiterFeedback,
      });
    }
    // Overlay fresh local AI Brain matches (Strong Fit & Good Match only).
    for (const r of split.sheetRows) {
      byKey.set(r.rowKey, r);
    }
    return Array.from(byKey.values());
  }, [liveSheetRows, split.sheetRows, statuses, notes]);

  const filteredSheetRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mergedSheetRows.filter((r) => {
      if (selectedReqId !== 'all' && r.jdId !== selectedReqId && r.jdRef !== selectedReqId) return false;
      if (scopeFilter !== 'all' && r.scope !== scopeFilter) return false;
      return matchSearch(
        [
          r.anonCode,
          r.candidateName,
          r.jdRef,
          r.jdTitle,
          r.clientProject,
          r.whyMatched,
          r.whatToCheck,
          r.recruiterFeedback,
        ],
        q
      );
    });
  }, [mergedSheetRows, selectedReqId, scopeFilter, query]);

  const filteredLogRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return split.logRows.filter((r) => {
      if (selectedReqId !== 'all' && r.jdId !== selectedReqId) return false;
      if (scopeFilter !== 'all' && r.scope !== scopeFilter) return false;
      if (logFilter === 'held' && r.masterQa !== 'hold') return false;
      if (logFilter !== 'all' && logFilter !== 'held' && r.bucket !== logFilter) return false;
      return matchSearch(
        [r.anonCode, r.candidateName, r.jdRef, r.jdTitle, r.reason, r.recruiterFeedback],
        q
      );
    });
  }, [split.logRows, selectedReqId, scopeFilter, logFilter, query]);

  if (!open) return null;

  const today = new Date().toISOString().slice(0, 10);
  const reqSuffix =
    selectedReqId === 'all'
      ? ''
      : `_${(split.requirements.find((r) => r.jdId === selectedReqId)?.jdRef || 'REQ').replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const activeCount =
    tab === 'all'
      ? filteredAllRows.length
      : tab === 'sheet'
      ? filteredSheetRows.length
      : filteredLogRows.length;

  const handleExportActive = () => {
    if (tab === 'all') {
      downloadCsv(`AllResults${reqSuffix}_${today}.csv`, buildAllResultsCsv(filteredAllRows));
    } else if (tab === 'sheet') {
      downloadCsv(
        `AutoMatch_Candidates${reqSuffix}_${today}.csv`,
        buildTrackerCsv(filteredSheetRows)
      );
    } else {
      downloadCsv(`UserLog_Reports${reqSuffix}_${today}.csv`, buildLogReportCsv(filteredLogRows));
    }
  };

  const renderTierAndChannel = (tier: PriorityTier, syncTarget: SyncTarget) => {
    const tierClass =
      tier === 'Strong Fit'
        ? 'font-semibold text-emerald-700'
        : tier === 'Good Match'
        ? 'font-semibold text-blue-700'
        : 'font-medium text-amber-700';
    const channelClass =
      syncTarget === 'Email + App'
        ? 'text-emerald-700/80'
        : syncTarget === 'Email only'
        ? 'text-slate-600'
        : 'text-slate-400';
    return (
      <>
        <div className={tierClass}>{tier}</div>
        <div className={channelClass}>{syncTarget}</div>
      </>
    );
  };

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
        aria-label="Results, Sheet Tracker, and Reports"
        className="flex max-h-[90vh] w-full max-w-[1240px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Sheet className="h-4 w-4 shrink-0 text-emerald-600" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Results &amp; Sheet Tracker
              </h2>
              <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-slate-500">
                <span>All {split.allRows.length}</span>
                <span aria-hidden="true">·</span>
                <span>Strong Fit {split.strongFitCount}</span>
                <span aria-hidden="true">·</span>
                <span>Good Match {split.goodMatchCount}</span>
                <span aria-hidden="true">·</span>
                <span>Average Fit {split.averageFitCount}</span>
                <span aria-hidden="true">·</span>
                <span>Sheet {split.sheetRows.length}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
              {(
                [
                  ['all', `All Results (${split.allRows.length})`],
                  ['sheet', `Sheet Report (${mergedSheetRows.length})`],
                  ['logs', `User Log (${split.logRows.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setTab(key);
                    setExpandedId(null);
                  }}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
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
              aria-label="Close Tracker"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter & Export Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56 max-w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, ID, candidate..."
                aria-label="Search results"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-emerald-500 focus:bg-white"
              />
            </div>

            <select
              aria-label="Filter by requirement title or ID"
              value={selectedReqId}
              onChange={(e) => setSelectedReqId(e.target.value)}
              className="max-w-[260px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-emerald-500"
            >
              <option value="all">All requirements ({split.requirements.length})</option>
              {split.requirements.map((req) => (
                <option key={req.jdId} value={req.jdId}>
                  {req.jdRef} · {req.jdTitle} ({req.count})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(['all', 'Mapped', 'Universal'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setScopeFilter(sc)}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    scopeFilter === sc
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sc === 'all' ? 'All' : sc}
                </button>
              ))}
            </div>

            {tab === 'logs' && (
              <select
                aria-label="Filter log outcome"
                value={logFilter}
                onChange={(e) => setLogFilter(e.target.value as LogFilter)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-emerald-500"
              >
                <option value="all">All outcomes</option>
                <option value="filtered">Filtered S1</option>
                <option value="low">Low &lt;50%</option>
                <option value="held">Held QA</option>
                <option value="quarantined">Quarantined</option>
              </select>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onRefreshFromSheet && (
              <button
                type="button"
                disabled={!sheetConfigured || refreshing || syncing}
                onClick={onRefreshFromSheet}
                title={sheetConfigured ? 'Pull live updates from AutoMatch_Candidates' : 'Google Sheet sync is not configured yet'}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            )}
            {onSyncToSheet && (
              <button
                type="button"
                disabled={!sheetConfigured || split.sheetRows.length === 0 || syncing}
                onClick={() => onSyncToSheet(split.sheetRows)}
                title={
                  sheetConfigured
                    ? 'Push Strong Fit & Good Match rows to Google Sheet (preserves existing Status & Feedback)'
                    : 'Google Sheet sync is not configured yet'
                }
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>{syncing ? 'Syncing...' : `Sync (${split.sheetRows.length})`}</span>
              </button>
            )}
            {tab === 'all' && mergedSheetRows.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    `AutoMatch_Candidates_${today}.csv`,
                    buildTrackerCsv(mergedSheetRows)
                  )
                }
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Sheet CSV</span>
              </button>
            )}
            <button
              type="button"
              disabled={activeCount === 0}
              onClick={handleExportActive}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ({activeCount})</span>
            </button>
          </div>
        </div>

        {/* Live Sync Feedback Line */}
        {syncMessage && (
          <div
            className={`border-b px-5 py-2 text-xs font-medium ${
              syncMessage.tone === 'ok'
                ? 'border-emerald-100 bg-emerald-50/70 text-emerald-800'
                : syncMessage.tone === 'error'
                ? 'border-rose-100 bg-rose-50/70 text-rose-700'
                : 'border-amber-100 bg-amber-50/70 text-amber-800'
            }`}
          >
            {syncMessage.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto">
          {!lastRun && !(tab === 'sheet' && mergedSheetRows.length > 0) ? (
            <div className="px-5 py-16 text-center">
              <p className="text-sm font-medium text-slate-700">No AI Brain run yet</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                Run the AI Brain once to see every candidate across Mapped and Universal requirements, add recruiter feedback, and export the Sheet report.
              </p>
            </div>
          ) : tab === 'all' ? (
            filteredAllRows.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                No results match the current requirement, scope, or search filter.
              </div>
            ) : (
              <table className="w-full min-w-[980px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
                  <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                    <th className="w-8 py-2.5 pl-4 pr-1" />
                    <th className="px-2 py-2.5">Candidate</th>
                    <th className="px-2 py-2.5">Requirement (ID · Title)</th>
                    <th className="px-2 py-2.5 text-right">Score</th>
                    <th className="px-2 py-2.5">Priority / Notify</th>
                    <th className="px-2 py-2.5">AI Feedback &amp; Note</th>
                    <th className="py-2.5 pl-2 pr-5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {filteredAllRows.map((row) => {
                    const isOpen = expandedId === row.id;
                    return (
                      <Fragment key={row.id}>
                        <tr
                          onClick={() => setExpandedId(isOpen ? null : row.id)}
                          className="cursor-pointer transition-colors hover:bg-slate-50/80"
                        >
                          <td className="py-3 pl-4 pr-1 text-slate-400">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3">
                            <div className="font-mono text-[11px] font-semibold text-indigo-700">
                              {row.anonCode}
                            </div>
                            <div className="font-medium text-slate-900">{row.candidateName}</div>
                            <div className="text-[11px] tabular-nums text-slate-400">
                              {row.date}
                            </div>
                          </td>
                          <td className="max-w-[230px] px-2 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-slate-800">
                                {row.jdRef}
                              </span>
                              <span
                                className={`text-[10px] font-medium ${
                                  row.scope === 'Mapped' ? 'text-blue-700' : 'text-slate-400'
                                }`}
                              >
                                {row.scope}
                              </span>
                            </div>
                            <div className="truncate text-slate-700">{row.jdTitle}</div>
                            <div className="truncate text-[11px] text-slate-500">
                              {row.clientProject}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-right">
                            <div className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                              {row.finalScore}%
                            </div>
                            <div className="font-mono text-[10px] tabular-nums text-slate-400">
                              {row.stageScores}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-[11px]">
                            {renderTierAndChannel(row.tier, row.syncTarget)}
                            <div className="capitalize text-slate-400">QA: {row.masterQa}</div>
                          </td>
                          <td className="max-w-[300px] px-2 py-3">
                            <p className="line-clamp-2 leading-relaxed text-slate-700">
                              {row.whyMatched}
                            </p>
                            {row.recruiterFeedback && (
                              <p className="mt-1 truncate text-[11px] font-medium text-indigo-700">
                                Note: {row.recruiterFeedback}
                              </p>
                            )}
                          </td>
                          <td
                            className="whitespace-nowrap py-3 pl-2 pr-5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              aria-label={`Status for ${row.anonCode} ${row.jdRef}`}
                              value={row.recruiterStatus}
                              onChange={(e) =>
                                onChangeStatus(row.rowKey, e.target.value as RecruiterStatus)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                            >
                              {RECRUITER_STATUS_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-slate-50/70">
                            <td />
                            <td colSpan={6} className="pb-4 pl-2 pr-5 pt-2">
                              <div className="grid gap-3 md:grid-cols-3">
                                <div className="rounded-xl border border-slate-200 bg-white p-3">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                    Why Matched (AI Justification)
                                  </div>
                                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                                    {row.whyMatched}
                                  </p>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-white p-3">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                    What to Check with Candidate
                                  </div>
                                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                                    {row.whatToCheck}
                                  </p>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-white p-3">
                                  <label
                                    htmlFor={`note-${row.id}`}
                                    className="text-[10px] font-semibold uppercase tracking-wide text-slate-400"
                                  >
                                    Recruiter Feedback (Saved &amp; Exported)
                                  </label>
                                  <textarea
                                    id={`note-${row.id}`}
                                    rows={3}
                                    value={row.recruiterFeedback}
                                    onChange={(e) => onChangeNote(row.rowKey, e.target.value)}
                                    placeholder="Add call notes, salary fit, or next step..."
                                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-emerald-500 focus:bg-white"
                                  />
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
            )
          ) : tab === 'sheet' ? (
            filteredSheetRows.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                No Sheet Tracker rows (≥{TRACKER_MIN_SCORE}%) match this filter.
              </div>
            ) : (
              <table className="w-full min-w-[1040px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
                  <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 pl-5 pr-2">Code / Candidate</th>
                    <th className="px-2 py-2.5">Requirement</th>
                    <th className="px-2 py-2.5 text-right">Score</th>
                    <th className="px-2 py-2.5">Priority / Notify</th>
                    <th className="px-2 py-2.5">Why Matched</th>
                    <th className="px-2 py-2.5">What to Check</th>
                    <th className="px-2 py-2.5">Recruiter Feedback</th>
                    <th className="py-2.5 pl-2 pr-5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {filteredSheetRows.map((row) => (
                    <tr key={row.rowKey} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap py-3 pl-5 pr-2">
                        <div className="font-mono text-[11px] font-semibold text-indigo-700">
                          {row.anonCode}
                        </div>
                        <div className="font-medium text-slate-900">{row.candidateName}</div>
                        <div className="text-[11px] tabular-nums text-slate-400">{row.date}</div>
                      </td>
                      <td className="max-w-[180px] px-2 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-slate-800">
                            {row.jdRef}
                          </span>
                          <span
                            className={`text-[10px] font-medium ${
                              row.scope === 'Mapped' ? 'text-blue-700' : 'text-slate-400'
                            }`}
                          >
                            {row.scope}
                          </span>
                        </div>
                        <div className="truncate text-slate-700">{row.jdTitle}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {row.clientProject}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-right">
                        <div className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                          {row.finalScore}%
                        </div>
                        <div className="font-mono text-[10px] tabular-nums text-slate-400">
                          {row.stageScores}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-[11px]">
                        {renderTierAndChannel(row.tier, row.syncTarget)}
                        <div className="capitalize text-slate-400">QA: {row.masterQa}</div>
                      </td>
                      <td className="max-w-[230px] px-2 py-3 leading-relaxed text-slate-700">
                        {row.whyMatched}
                      </td>
                      <td className="max-w-[230px] px-2 py-3 leading-relaxed text-slate-700">
                        {row.whatToCheck}
                      </td>
                      <td className="w-[180px] px-2 py-3">
                        <input
                          type="text"
                          aria-label={`Feedback for ${row.anonCode} ${row.jdRef}`}
                          value={row.recruiterFeedback}
                          onChange={(e) => onChangeNote(row.rowKey, e.target.value)}
                          placeholder="Add feedback..."
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="whitespace-nowrap py-3 pl-2 pr-5">
                        <select
                          aria-label={`Status for ${row.anonCode} ${row.jdRef}`}
                          value={row.recruiterStatus}
                          onChange={(e) =>
                            onChangeStatus(row.rowKey, e.target.value as RecruiterStatus)
                          }
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                        >
                          {RECRUITER_STATUS_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : filteredLogRows.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-slate-500">
              No log entries match this filter.
            </div>
          ) : (
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                  <th className="py-2.5 pl-5 pr-2">Date</th>
                  <th className="px-2 py-2.5">Code / Candidate</th>
                  <th className="px-2 py-2.5">Requirement</th>
                  <th className="px-2 py-2.5">Stopped</th>
                  <th className="px-2 py-2.5 text-right">Score</th>
                  <th className="px-2 py-2.5">Outcome</th>
                  <th className="px-2 py-2.5">Reason</th>
                  <th className="py-2.5 pl-2 pr-5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap py-2.5 pl-5 pr-2 text-[11px] tabular-nums text-slate-500">
                      {row.date}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5">
                      <span className="font-mono text-[11px] font-semibold text-slate-700">
                        {row.anonCode}
                      </span>
                      <span className="ml-1.5 text-slate-700">{row.candidateName}</span>
                    </td>
                    <td className="max-w-[200px] truncate px-2 py-2.5 text-slate-700">
                      <span className="font-mono text-[11px] font-semibold">{row.jdRef}</span> ·{' '}
                      {row.jdTitle}{' '}
                      <span className="text-[10px] text-slate-400">({row.scope})</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-[11px] tabular-nums text-slate-600">
                      Stage {row.stoppedAtStage}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.finalScore}%
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-[11px] capitalize text-slate-600">
                      {row.bucket}
                    </td>
                    <td className="max-w-[260px] truncate px-2 py-2.5 text-slate-600">
                      {row.reason}
                    </td>
                    <td className="w-[160px] py-2.5 pl-2 pr-5">
                      <input
                        type="text"
                        aria-label={`Note for ${row.anonCode} ${row.jdRef}`}
                        value={row.recruiterFeedback}
                        onChange={(e) => onChangeNote(row.rowKey, e.target.value)}
                        placeholder="Add note..."
                        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-emerald-500"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer note */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-5 py-2 text-[11px] text-slate-500">
          <span>
            Click any row in All Results to expand full AI feedback &amp; edit recruiter notes (0 extra AI tokens).
          </span>
          <span>
            Export downloads your exact filtered view · Full Sheet CSV mirrors AutoMatch_Candidates.
          </span>
        </div>
      </div>
    </div>
  );
}
