import type { JdPriority, JdSelfLog } from './brainTypes';

export const JD_STORAGE_KEY = 'talentflow_jd_library_v1';
export const JD_INIT_KEY = 'talentflow_jd_library_init_v1';

export const MAX_TOTAL_JDS = 30;
export const MAX_ACTIVE_JDS = 10;
export const JD_ACTIVE_TTL_DAYS = 15;
export const JD_AUTO_DELETE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface JdRecord {
  id: string;
  jobRef: string; // e.g. JOB-1001
  clientProject: string;
  title: string;
  location: string;
  requiredSkills: string;
  minExperience: number;
  knockoutRule: string;
  jobBrief?: string; // Subset of JD: pre-set AI expectations required before activating
  jdText: string;
  sourceFileName?: string;
  active: boolean;
  needsRefresh: boolean; // true once 15 days pass without refresh
  createdAt: string;
  refreshedAt: string; // reset to now when user clicks Refresh
  priority?: JdPriority;
  selfLog?: JdSelfLog;
}

export interface LifecycleSweepResult {
  jds: JdRecord[];
  autoDeletedCount: number;
  expiredToOffCount: number;
}

export function getJdAgeDays(iso: string, nowMs = Date.now()): number {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, (nowMs - ts) / DAY_MS);
}

export function getDaysUntilExpire(jd: JdRecord, nowMs = Date.now()): number {
  const age = getJdAgeDays(jd.refreshedAt || jd.createdAt, nowMs);
  return Math.max(0, Math.ceil(JD_ACTIVE_TTL_DAYS - age));
}

export function getDaysUntilAutoDelete(jd: JdRecord, nowMs = Date.now()): number {
  const age = getJdAgeDays(jd.refreshedAt || jd.createdAt, nowMs);
  return Math.max(0, Math.ceil(JD_AUTO_DELETE_DAYS - age));
}

export function enforceJdLifecycle(rawJds: JdRecord[], nowMs = Date.now()): LifecycleSweepResult {
  let autoDeletedCount = 0;
  let expiredToOffCount = 0;
  const kept: JdRecord[] = [];

  for (const jd of rawJds) {
    const baseIso = jd.refreshedAt || jd.createdAt;
    const ageDays = getJdAgeDays(baseIso, nowMs);

    // Auto-delete any JD older than 30 days since creation/last refresh
    if (ageDays >= JD_AUTO_DELETE_DAYS) {
      autoDeletedCount += 1;
      continue;
    }

    // Active rule: max 15 days from create/refresh — auto turn OFF & ask to refresh
    if (ageDays >= JD_ACTIVE_TTL_DAYS) {
      if (jd.active || !jd.needsRefresh) {
        if (jd.active) expiredToOffCount += 1;
        kept.push({ ...jd, active: false, needsRefresh: true });
      } else {
        kept.push(jd);
      }
      continue;
    }

    kept.push(jd.needsRefresh ? { ...jd, needsRefresh: false } : jd);
  }

  // Defensive cap: never leave more than MAX_ACTIVE_JDS active
  let activeSeen = 0;
  const capped = kept.map((jd) => {
    if (!jd.active) return jd;
    activeSeen += 1;
    if (activeSeen <= MAX_ACTIVE_JDS) return jd;
    return { ...jd, active: false };
  });

  return {
    jds: sortJds(capped),
    autoDeletedCount,
    expiredToOffCount,
  };
}

export function sortJds(jds: JdRecord[]): JdRecord[] {
  return [...jds].sort((a, b) => {
    // Active JDs always appear at the top of the list
    if (a.active !== b.active) return a.active ? -1 : 1;
    // Next: JDs needing refresh sit above manually paused? Actually newest first within status
    const aTs = Date.parse(a.refreshedAt || a.createdAt) || 0;
    const bTs = Date.parse(b.refreshedAt || b.createdAt) || 0;
    return bTs - aTs;
  });
}

export function generateNextJobRef(jds: JdRecord[]): string {
  let maxNum = 1000;
  for (const jd of jds) {
    const m = jd.jobRef.match(/JOB-(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return `JOB-${maxNum + 1}`;
}

export function loadJds(defaultSpecificTitle?: string, defaultSkills?: string, defaultMinExp?: number, defaultKnockout?: string): LifecycleSweepResult {
  try {
    const initialized = localStorage.getItem(JD_INIT_KEY) === '1';
    const raw = localStorage.getItem(JD_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as JdRecord[];
      if (Array.isArray(parsed)) {
        const result = enforceJdLifecycle(parsed);
        saveJds(result.jds);
        return result;
      }
    }
    // One-time seed from the pipeline's existing configured Specific JD name
    if (!initialized && defaultSpecificTitle && defaultSpecificTitle.trim()) {
      const nowIso = new Date().toISOString();
      const seed: JdRecord = {
        id: `jd_${Date.now()}`,
        jobRef: 'JOB-1001',
        clientProject: 'Internal',
        title: defaultSpecificTitle.trim(),
        location: 'Remote / Hybrid',
        requiredSkills: defaultSkills || '',
        minExperience: defaultMinExp ?? 0,
        knockoutRule: defaultKnockout || '',
        jdText: '',
        active: true,
        needsRefresh: false,
        createdAt: nowIso,
        refreshedAt: nowIso,
      };
      localStorage.setItem(JD_INIT_KEY, '1');
      saveJds([seed]);
      return { jds: [seed], autoDeletedCount: 0, expiredToOffCount: 0 };
    }
    localStorage.setItem(JD_INIT_KEY, '1');
  } catch {
    // Ignore storage errors
  }
  return { jds: [], autoDeletedCount: 0, expiredToOffCount: 0 };
}

export function saveJds(jds: JdRecord[]): void {
  try {
    localStorage.setItem(JD_STORAGE_KEY, JSON.stringify(jds));
  } catch {
    // Ignore quota errors
  }
}

export function getActiveJds(jds: JdRecord[]): JdRecord[] {
  return jds.filter((j) => j.active && !j.needsRefresh);
}
