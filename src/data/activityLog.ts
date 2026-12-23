import type { PipelineConfig } from './pipelineConfig';
import type { TrackerSplitResult } from './trackerMapper';

export type BranchLogType = 'invalid' | 'review' | 'low' | 'keep_in_sheet' | 'matched';

export interface BranchLogEntry {
  id: string;
  date: string;
  branch: BranchLogType;
  branchLabel: string;
  anonCode: string;
  candidateName: string;
  jdRef: string;
  jdTitle: string;
  score: number;
  summary: string;
}

export interface BranchLogCounts {
  total: number;
  invalid: number;
  review: number;
  low: number;
  keep_in_sheet: number;
  matched: number;
}

const BRANCH_LABELS: Record<BranchLogType, string> = {
  invalid: 'Invalid / Quarantined',
  review: 'Review',
  low: 'Low',
  keep_in_sheet: 'Keep in Sheet',
  matched: 'Strong Fit',
};

function isWithinRetention(isoDate: string, retentionDays: number): boolean {
  if (!isoDate) return true;
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return true;
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  return ms >= cutoff;
}

function truncateClean(text: string, max = 140): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trim()}…`;
}

/**
 * Derives genuine, human-readable branch activity entries directly from the
 * real AI Brain run and live Strong Fit / Sheet split — zero fake rows,
 * zero duplicate clutter, zero extra AI tokens.
 */
export function buildBranchActivityLog(
  split: TrackerSplitResult,
  settings: PipelineConfig['settings'],
  logEnabled: boolean
): { entries: BranchLogEntry[]; counts: BranchLogCounts } {
  const emptyCounts: BranchLogCounts = {
    total: 0,
    invalid: 0,
    review: 0,
    low: 0,
    keep_in_sheet: 0,
    matched: 0,
  };

  if (!logEnabled) {
    return { entries: [], counts: emptyCounts };
  }

  const retentionDays = settings.logRetentionDays || 90;
  const raw: BranchLogEntry[] = [];

  for (const row of split.allRows) {
    if (!isWithinRetention(row.date, retentionDays)) continue;

    let branch: BranchLogType;
    let summary: string;

    if (row.bucket === 'quarantined') {
      branch = 'invalid';
      summary = `Held out before Sheet by safety check — ${truncateClean(row.whyMatched, 110)}`;
    } else if (row.bucket === 'filtered') {
      branch = 'invalid';
      summary = `Filtered early at Stage ${row.stoppedAtStage} — ${truncateClean(row.whyMatched, 110)}`;
    } else if (row.masterQa === 'hold' || row.bucket === 'held') {
      branch = 'review';
      summary = `Average Fit (QA hold) kept in ATS for manual review — ${truncateClean(row.whatToCheck, 100)}`;
    } else if (row.tier === 'Average Fit') {
      branch = 'low';
      summary = `Average Fit kept in ATS for manual review (not sent to Sheet) — ${truncateClean(row.whyMatched, 100)}`;
    } else if (row.tier === 'Strong Fit') {
      branch = 'matched';
      summary = `Strong Fit — Sheet updated; queued for instant Email + Powertools Android App.`;
    } else {
      branch = 'keep_in_sheet';
      summary = `Good Match — Sheet updated; queued for instant Email update to recruiter.`;
    }

    const enabledBySwitch =
      (branch === 'invalid' && settings.logInvalid) ||
      (branch === 'review' && settings.logBorderline) ||
      (branch === 'low' && settings.logLow) ||
      (branch === 'keep_in_sheet' && (settings.logKeepInSheet ?? true)) ||
      (branch === 'matched' && settings.logMatched);

    if (!enabledBySwitch) continue;

    raw.push({
      id: `log_${row.id}`,
      date: row.date,
      branch,
      branchLabel: BRANCH_LABELS[branch],
      anonCode: row.anonCode,
      candidateName: row.candidateName,
      jdRef: row.jdRef,
      jdTitle: row.jdTitle,
      score: row.finalScore,
      summary,
    });
  }

  const counts: BranchLogCounts = {
    total: raw.length,
    invalid: raw.filter((e) => e.branch === 'invalid').length,
    review: raw.filter((e) => e.branch === 'review').length,
    low: raw.filter((e) => e.branch === 'low').length,
    keep_in_sheet: raw.filter((e) => e.branch === 'keep_in_sheet').length,
    matched: raw.filter((e) => e.branch === 'matched').length,
  };

  return { entries: raw, counts };
}

function csvCell(val: unknown): string {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildActivityLogCsv(entries: BranchLogEntry[]): string {
  const header = ['Date', 'Branch', 'Anon Code', 'Candidate', 'JD ID', 'Role Title', 'Summary'].join(
    ','
  );
  const body = entries.map((e) =>
    [e.date, e.branchLabel, e.anonCode, e.candidateName, e.jdRef, e.jdTitle, e.summary]
      .map(csvCell)
      .join(',')
  );
  return [header, ...body].join('\n');
}
