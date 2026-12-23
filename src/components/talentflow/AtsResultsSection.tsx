import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, CloudUpload, Cpu, Download, RefreshCw, Search } from 'lucide-react';
import {
  buildAllResultsCsv,
  buildTrackerCsv,
  RECRUITER_STATUS_OPTIONS,
  type PriorityTier,
  type RecruiterStatus,
  type SyncTarget,
  type TrackerSheetRow,
  type TrackerSplitResult,
} from '../../data/trackerMapper';

interface AtsResultsSectionProps {
  hasRun: boolean;
  split: TrackerSplitResult;
  onChangeStatus: (rowKey: string, status: RecruiterStatus) => void;
  onChangeNote: (rowKey: string, note: string) => void;
  onOpenBrain: () => void;
  sheetConfigured?: boolean;
  syncing?: boolean;
  refreshing?: boolean;
  syncMessage?: { tone: 'ok' | 'info' | 'error'; text: string } | null;
  onSyncToSheet?: (rows: TrackerSheetRow[]) => void;
  onRefreshFromSheet?: () => void;
}

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AtsResultsSection({
  hasRun,
  split,
  onChangeStatus,
  onChangeNote,
  onOpenBrain,
  sheetConfigured = false,
  syncing = false,
  refreshing = false,
  syncMessage = null,
  onSyncToSheet,
  onRefreshFromSheet,
}: AtsResultsSectionProps) {
  const [query, setQuery] = useState('');
  const [idFilter, setIdFilter] = useState<string>('all');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [titleFilter, setTitleFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filterOptions = useMemo(() => {
    const ids = Array.from(new Set(split.allRows.map((r) => r.jdRef).filter(Boolean))).sort();
    const clients = Array.from(
      new Set(split.allRows.map((r) => r.clientProject).filter(Boolean))
    ).sort();
    const titles = Array.from(new Set(split.allRows.map((r) => r.jdTitle).filter(Boolean))).sort();
    return { ids, clients, titles };
  }, [split.allRows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return split.allRows.filter((r) => {
      if (idFilter !== 'all' && r.jdRef !== idFilter) return false;
      if (clientFilter !== 'all' && r.clientProject !== clientFilter) return false;
      if (titleFilter !== 'all' && r.jdTitle !== titleFilter) return false;
      if (!q) return true;
      return (
        r.candidateName.toLowerCase().includes(q) ||
        r.anonCode.toLowerCase().includes(q) ||
        r.jdTitle.toLowerCase().includes(q) ||
        r.jdRef.toLowerCase().includes(q) ||
        r.clientProject.toLowerCase().includes(q)
      );
    });
  }, [split.allRows, query, idFilter, clientFilter, titleFilter]);

  const hasActiveFilter =
    Boolean(query.trim()) || idFilter !== 'all' || clientFilter !== 'all' || titleFilter !== 'all';
  const today = new Date().toISOString().slice(0, 10);
  const reqSuffix =
    idFilter === 'all' ? '' : `_${idFilter.replace(/[^a-zA-Z0-9_-]/g, '')}`;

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
    <section
      onClick={(e) => e.stopPropagation()}
      aria-label="ATS Candidate Results"
      className="mt-4 w-full max-w-[1378px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_6px_20px_rgba(15,23,42,0.04)]"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            ATS Results
          </h2>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onRefreshFromSheet && (
            <button
              type="button"
              disabled={!sheetConfigured || refreshing || syncing}
              onClick={onRefreshFromSheet}
              title={sheetConfigured ? 'Pull live updates from AutoMatch_Candidates' : 'Google Sheet sync is not configured yet'}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh Sheet'}</span>
            </button>
          )}
          {onSyncToSheet && (
            <button
              type="button"
              disabled={!sheetConfigured || split.sheetRows.length === 0 || syncing}
              onClick={() => onSyncToSheet(split.sheetRows)}
              title={
                sheetConfigured
                  ? 'Push Strong Fit & Good Match rows to AutoMatch_Candidates (preserves existing Status & Feedback)'
                  : 'Google Sheet sync is not configured yet'
              }
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              <span>{syncing ? 'Syncing...' : `Sync Sheet (${split.sheetRows.length})`}</span>
            </button>
          )}
          <button
            type="button"
            disabled={split.sheetRows.length === 0}
            onClick={() =>
              downloadCsv(`AutoMatch_Candidates_${today}.csv`, buildTrackerCsv(split.sheetRows))
            }
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Sheet CSV</span>
          </button>
          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={() =>
              downloadCsv(
                `ATS_Results${reqSuffix}_${today}.csv`,
                buildAllResultsCsv(filteredRows)
              )
            }
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export ({filteredRows.length})</span>
          </button>
        </div>
      </div>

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

      {/* Filter Bar: Search · ID · Client / Project · Title */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-2.5">
        <div className="relative w-72 max-w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search candidate, title, ID, or client..."
            aria-label="Search candidate name, position title, ID, or client"
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-emerald-500"
          />
        </div>

        <select
          aria-label="Filter by ID"
          value={idFilter}
          onChange={(e) => setIdFilter(e.target.value)}
          className="min-w-[140px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-emerald-500"
        >
          <option value="all">ID: All</option>
          {filterOptions.ids.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Client / Project"
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="min-w-[180px] max-w-[260px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-emerald-500"
        >
          <option value="all">Client / Project: All</option>
          {filterOptions.clients.map((client) => (
            <option key={client} value={client}>
              {client}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Title"
          value={titleFilter}
          onChange={(e) => setTitleFilter(e.target.value)}
          className="min-w-[180px] max-w-[280px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-emerald-500"
        >
          <option value="all">Title: All</option>
          {filterOptions.titles.map((title) => (
            <option key={title} value={title}>
              {title}
            </option>
          ))}
        </select>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setIdFilter('all');
              setClientFilter('all');
              setTitleFilter('all');
            }}
            className="whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
          >
            Clear
          </button>
        )}
      </div>

      {/* Table Body */}
      {!hasRun ? (
        <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
          <p className="text-sm font-medium text-slate-800">No candidate results yet</p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Run the AI Brain on your resumes and active JDs — every mapped and universal match, feedback note, and Sheet report row will appear right here with live filters and export.
          </p>
          <button
            type="button"
            onClick={onOpenBrain}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-indigo-600 bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>Open AI Brain</span>
          </button>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="px-5 py-10 text-center text-xs text-slate-500">
          No candidate results match this requirement, scope, or search filter.
        </div>
      ) : (
        <div className="max-h-[460px] overflow-auto">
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
              {filteredRows.map((row) => {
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
                        <div className="text-[11px] tabular-nums text-slate-400">{row.date}</div>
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
                                Why Matched (AI Feedback)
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
                                htmlFor={`inline-note-${row.id}`}
                                className="text-[10px] font-semibold uppercase tracking-wide text-slate-400"
                              >
                                Recruiter Feedback (Synced &amp; Exported)
                              </label>
                              <textarea
                                id={`inline-note-${row.id}`}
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
        </div>
      )}
    </section>
  );
}
