import { useEffect, useMemo, useState } from 'react';
import { Download, ScrollText, X } from 'lucide-react';
import {
  buildActivityLogCsv,
  type BranchLogCounts,
  type BranchLogEntry,
  type BranchLogType,
} from '../../data/activityLog';

interface ActivityLogModalProps {
  open: boolean;
  onClose: () => void;
  entries: BranchLogEntry[];
  counts: BranchLogCounts;
  logEnabled: boolean;
  retentionDays: 30 | 60 | 90;
}

const BRANCH_COLOR: Record<BranchLogType, string> = {
  matched: 'text-emerald-700',
  keep_in_sheet: 'text-slate-700',
  review: 'text-amber-700',
  low: 'text-rose-600',
  invalid: 'text-rose-700',
};

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ActivityLogModal({
  open,
  onClose,
  entries,
  counts,
  logEnabled,
  retentionDays,
}: ActivityLogModalProps) {
  const [branchFilter, setBranchFilter] = useState<'all' | BranchLogType>('all');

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

  const filtered = useMemo(() => {
    if (branchFilter === 'all') return entries;
    return entries.filter((e) => e.branch === branchFilter);
  }, [entries, branchFilter]);

  if (!open) return null;

  const today = new Date().toISOString().slice(0, 10);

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
        aria-label="Branch Activity Log"
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ScrollText className="h-4 w-4 shrink-0 text-slate-700" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Activity Log
              </h2>
              <p className="text-[11px] tabular-nums text-slate-500">
                Last {retentionDays} days · Genuine branch outcomes only (0 AI tokens)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() =>
                downloadCsv(`ActivityLog_${today}.csv`, buildActivityLogCsv(filtered))
              }
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ({filtered.length})</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Activity Log"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Clean single-row branch filter */}
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 bg-slate-50/60 px-5 py-2">
          {(
            [
              ['all', `All (${counts.total})`],
              ['matched', `Strong Fit (${counts.matched})`],
              ['keep_in_sheet', `Good Match (${counts.keep_in_sheet})`],
              ['review', `Review (QA) (${counts.review})`],
              ['low', `Average Fit (${counts.low})`],
              ['invalid', `Invalid (${counts.invalid})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setBranchFilter(key)}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                branchFilter === key
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Clean readable entries */}
        <div className="flex-1 overflow-auto">
          {!logEnabled ? (
            <div className="px-5 py-14 text-center">
              <p className="text-sm font-medium text-slate-800">Activity logging is turned OFF</p>
              <p className="mt-1 text-xs text-slate-500">
                Toggle Create Log ON in the bottom rail to capture genuine outcomes for each branch.
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <p className="text-sm font-medium text-slate-800">No log entries yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
                Real outcomes appear automatically after resumes pass through the AI Brain. Test simulations never clutter this log.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filtered.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3 text-xs transition-colors hover:bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={`font-semibold ${BRANCH_COLOR[entry.branch]}`}>
                        {entry.branchLabel}
                      </span>
                      <span className="font-mono text-[11px] text-indigo-700">
                        {entry.anonCode}
                      </span>
                      <span className="font-medium text-slate-800">{entry.candidateName}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-[11px] text-slate-600">{entry.jdRef}</span>
                      <span className="truncate text-slate-600">{entry.jdTitle}</span>
                    </div>
                    <p className="mt-0.5 leading-relaxed text-slate-600">{entry.summary}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                    {entry.date}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
