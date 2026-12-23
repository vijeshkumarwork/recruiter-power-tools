/**
 * Shared contract keeping the Strong Fit gate and the future
 * Powertools Android App notification integration 100% in sync.
 *
 * Pure TypeScript (zero Node/DOM deps) — safe to import on both client and server.
 */

import type { MasterDisposition } from './brainTypes';
import type { RecruiterStatus, TrackerSheetRow } from './trackerMapper';

export const POWERTOOLS_CONTRACT_VERSION = '1.0' as const;

export type PowertoolsActionKey = 'shortlist' | 'call' | 'hold' | 'reject';

export const POWERTOOLS_ACTION_TO_STATUS: Record<PowertoolsActionKey, RecruiterStatus> = {
  shortlist: 'Shortlisted',
  call: 'Called',
  hold: 'Pending Review',
  reject: 'Rejected',
};

export interface StrongFitRules {
  enabled: boolean;
  appNotifyEnabled: boolean;
  minScore: number;
  requireMustHaves: boolean;
  requireRoleFit: boolean;
  requireQaPass: boolean;
  groupMultiJd: boolean;
  keepInSheetDigest: boolean;
  digestMode: 'instant' | 'daily_digest';
  includeSheetLink: boolean;
  sheetTab: string;
}

export interface PowertoolsMatchedRole {
  rowKey: string;
  jdId: string;
  jdRef: string;
  jdTitle: string;
  clientProject: string;
  score: number;
  stageScores: string;
  tier: TrackerSheetRow['tier'];
  masterQa: MasterDisposition;
  whyMatched: string;
  whatToCheck: string;
}

export interface PowertoolsPushEvent {
  eventId: string;
  dedupeKey: string;
  contractVersion: typeof POWERTOOLS_CONTRACT_VERSION;
  channel: 'powertools_android_app';
  priority: 'high' | 'digest';
  deliveryMode: 'instant' | 'daily_digest';
  createdAt: string;
  /** Lock-screen safe headline — intentionally uses anonymous code, never email/phone. */
  title: string;
  /** Lock-screen safe summary line. */
  body: string;
  anonCode: string;
  bestScore: number;
  matchCount: number;
  roles: PowertoolsMatchedRole[];
  sheetRef: {
    tab: string;
    primaryRowKey: string;
    includeLink: boolean;
  };
  actions: PowertoolsActionKey[];
  gateChecks: {
    mustHavesChecked: boolean;
    roleFitChecked: boolean;
    qaPassChecked: boolean;
    groupedMultiJd: boolean;
  };
}

export interface StrongFitGateDecision {
  rowKey: string;
  anonCode: string;
  jdRef: string;
  passed: boolean;
  reasons: string[];
}

export interface StrongFitGateResult {
  notifyRows: TrackerSheetRow[];
  keepInSheetRows: TrackerSheetRow[];
  events: PowertoolsPushEvent[];
  digestSummaryCount: number;
  decisions: StrongFitGateDecision[];
}

/**
 * Zero-token check determining whether a Sheet Tracker row passes Strong Fit.
 * Uses only structured fields already returned by the AI Brain + Master QA.
 */
function checkSingleRow(
  row: TrackerSheetRow,
  rules: StrongFitRules
): { passed: boolean; reasons: string[] } {
  if (!rules.enabled) {
    return { passed: true, reasons: ['Strong Fit gate OFF — passing all Sheet rows'] };
  }

  const reasons: string[] = [];
  let passed = true;

  if (row.finalScore < rules.minScore) {
    passed = false;
    reasons.push(`Below score floor (${row.finalScore} < ${rules.minScore})`);
  }

  if (rules.requireQaPass && row.masterQa !== 'pass') {
    passed = false;
    reasons.push(`Master QA is ${row.masterQa}`);
  }

  if (rules.requireMustHaves) {
    const hasHardGap = /knockout|missing mandatory|must-have gap|missing required/i.test(
      row.whatToCheck || ''
    );
    if (hasHardGap) {
      passed = false;
      reasons.push('Must-have gap flagged');
    }
  }

  if (rules.requireRoleFit) {
    const stage1Part = Number((row.stageScores || '').split('/')[0]?.trim());
    if (Number.isFinite(stage1Part) && stage1Part > 0 && stage1Part < 50) {
      passed = false;
      reasons.push('Low initial role relevance');
    }
  }

  if (passed) {
    reasons.push('Passed Strong Fit');
  }

  return { passed, reasons };
}

function toMatchedRole(row: TrackerSheetRow): PowertoolsMatchedRole {
  return {
    rowKey: row.rowKey,
    jdId: row.jdId,
    jdRef: row.jdRef,
    jdTitle: row.jdTitle,
    clientProject: row.clientProject,
    score: row.finalScore,
    stageScores: row.stageScores,
    tier: row.tier,
    masterQa: row.masterQa,
    whyMatched: row.whyMatched,
    whatToCheck: row.whatToCheck,
  };
}

function makeEventId(prefix: string, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `${prefix}_${hash.toString(16).padStart(8, '0')}`;
}

/**
 * Evaluates all Sheet Tracker rows against the Strong Fit gate and builds
 * lock-screen-safe, deduplicated Powertools Android App notification payloads.
 */
export function evaluateStrongFitGate(
  sheetRows: TrackerSheetRow[],
  rules: StrongFitRules
): StrongFitGateResult {
  const notifyRows: TrackerSheetRow[] = [];
  const keepInSheetRows: TrackerSheetRow[] = [];
  const decisions: StrongFitGateDecision[] = [];

  for (const row of sheetRows) {
    const check = checkSingleRow(row, rules);
    decisions.push({
      rowKey: row.rowKey,
      anonCode: row.anonCode,
      jdRef: row.jdRef,
      passed: check.passed,
      reasons: check.reasons,
    });
    if (check.passed) {
      notifyRows.push(row);
    } else {
      keepInSheetRows.push(row);
    }
  }

  const events: PowertoolsPushEvent[] = [];
  const nowIso = new Date().toISOString();

  if (rules.appNotifyEnabled && notifyRows.length > 0) {
    const groups = new Map<string, TrackerSheetRow[]>();
    if (rules.groupMultiJd) {
      for (const row of notifyRows) {
        const list = groups.get(row.anonCode) || [];
        list.push(row);
        groups.set(row.anonCode, list);
      }
    } else {
      for (const row of notifyRows) {
        groups.set(row.rowKey, [row]);
      }
    }

    for (const [groupKey, groupRows] of groups.entries()) {
      const sorted = [...groupRows].sort((a, b) => b.finalScore - a.finalScore);
      const top = sorted[0];
      const matchCount = sorted.length;
      const dedupeKey = `sf_${groupKey}_${top.date || nowIso.slice(0, 10)}`;

      events.push({
        eventId: makeEventId('ptn', dedupeKey),
        dedupeKey,
        contractVersion: POWERTOOLS_CONTRACT_VERSION,
        channel: 'powertools_android_app',
        priority: rules.digestMode === 'instant' ? 'high' : 'digest',
        deliveryMode: rules.digestMode,
        createdAt: nowIso,
        title:
          matchCount > 1
            ? `Strong Fit: ${top.anonCode} (${matchCount} roles)`
            : `Strong Fit: ${top.anonCode} · ${top.jdTitle}`,
        body:
          matchCount > 1
            ? `Top role: ${top.jdTitle} (${top.jdRef}) + ${matchCount - 1} more. Open to act or view Sheet.`
            : `${top.clientProject ? `${top.clientProject} · ` : ''}Tap to Shortlist, Call, Hold, or view Sheet.`,
        anonCode: top.anonCode,
        bestScore: top.finalScore,
        matchCount,
        roles: sorted.map(toMatchedRole),
        sheetRef: {
          tab: rules.sheetTab || 'AutoMatch_Candidates',
          primaryRowKey: top.rowKey,
          includeLink: rules.includeSheetLink,
        },
        actions: ['shortlist', 'call', 'hold', 'reject'],
        gateChecks: {
          mustHavesChecked: rules.requireMustHaves,
          roleFitChecked: rules.requireRoleFit,
          qaPassChecked: rules.requireQaPass,
          groupedMultiJd: rules.groupMultiJd,
        },
      });
    }
  }

  return {
    notifyRows,
    keepInSheetRows,
    events,
    digestSummaryCount: rules.keepInSheetDigest ? keepInSheetRows.length : 0,
    decisions,
  };
}
