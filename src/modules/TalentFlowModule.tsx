import type { ModuleViewProps } from "./types";
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  CornerDownRight,
  Cpu,
  Download,
  FileText,
  Layers,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  Sheet,
  Upload,
  X,
} from 'lucide-react';
import {
  buildStrongFitRules,
  DEFAULT_PIPELINE,
  loadPipeline,
  PipelineConfig,
  PipelineStep,
  SCENARIO_OPTIONS,
  ScenarioKey,
  simulatePipeline,
  SimulationResult,
  StepId,
  STORAGE_KEY,
} from '../data/pipelineConfig';
import { evaluateStrongFitGate } from '../data/androidNotifyContract';
import { FlowNodeCard } from '../components/talentflow/FlowNodeCard';
import { ToolGraphic } from '../components/talentflow/ToolIcons';
import { StepInspector } from '../components/talentflow/StepInspector';
import { EmailIntakeAdmin } from '../components/talentflow/EmailIntakeAdmin';
import { InternalStoragePanel } from '../components/talentflow/InternalStoragePanel';
import { JdLibraryModal } from '../components/talentflow/JdLibraryModal';
import { AiBrainModal } from '../components/talentflow/AiBrainModal';
import { TrackerModal } from '../components/talentflow/TrackerModal';
import { AtsResultsSection } from '../components/talentflow/AtsResultsSection';
import { ActivityLogModal } from '../components/talentflow/ActivityLogModal';
import { buildBranchActivityLog } from '../data/activityLog';
import { BRAIN_LAST_RUN_KEY, BrainRunSummary } from '../data/brainTypes';
import {
  buildTrackerSplit,
  loadTrackerNotes,
  loadTrackerStatuses,
  RecruiterStatus,
  saveTrackerNotes,
  saveTrackerStatuses,
  type TrackerSheetRow,
} from '../data/trackerMapper';
import {
  enforceJdLifecycle,
  getActiveJds,
  JdRecord,
  loadJds,
  MAX_ACTIVE_JDS,
  saveJds,
} from '../data/jdLibrary';

interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CANVAS_W = 1416;
const CANVAS_H = 528;

const LAYOUT: Record<StepId, LayoutBox> = {
  // Top main spine (centerY = 108)
  incoming: { x: 8, y: 48, w: 160, h: 116 },
  validate: { x: 196, y: 56, w: 148, h: 92 },
  jd_rules: { x: 380, y: 56, w: 144, h: 104 },
  brain: { x: 560, y: 56, w: 128, h: 104 },
  condition: { x: 724, y: 52, w: 138, h: 112 },
  strong_fit: { x: 954, y: 54, w: 118, h: 108 },
  recruiter_notify: { x: 1226, y: 44, w: 172, h: 128 },

  // Shared mapped Tracker / Sheet node moved aside from the 3 decision branches
  sheet: { x: 1044, y: 242, w: 130, h: 96 },

  // Exit branches & follow-up actions
  end_invalid: { x: 194, y: 326, w: 152, h: 50 },
  end_review: { x: 640, y: 266, w: 142, h: 48 },
  end_low: { x: 640, y: 266, w: 142, h: 48 },
  auto_reply: { x: 1226, y: 202, w: 172, h: 128 },
  end_complete: { x: 1246, y: 358, w: 132, h: 42 },

  // Global bottom audit log rail
  audit_log: { x: 20, y: 450, w: 1378, h: 58 },
};

interface ConnectorDef {
  id: string;
  d: string;
  dashed?: boolean;
  bidirectional?: boolean;
  label?: string;
  lx?: number;
  ly?: number;
  tone?: 'neutral' | 'green' | 'blue' | 'amber' | 'rose' | 'log';
}

export function TalentFlowModule(_props: ModuleViewProps) {
  const initial = useMemo(() => loadPipeline(), []);
  const [config, setConfig] = useState<PipelineConfig>(initial);
  const [selectedId, setSelectedId] = useState<StepId | null>(null);
  const [presentMode, setPresentMode] = useState(false);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [canvasScale, setCanvasScale] = useState(1);

  useEffect(() => {
    const el = canvasHostRef.current;
    if (!el) return;
    const updateScale = () => {
      const available = el.clientWidth;
      if (available <= 0) return;
      const next = available >= CANVAS_W ? 1 : Math.max(0.55, available / CANVAS_W);
      setCanvasScale(next);
    };
    updateScale();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateScale);
      return () => window.removeEventListener('resize', updateScale);
    }
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Live simulator
  const [simOpen, setSimOpen] = useState(false);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [runHistory, setRunHistory] = useState<SimulationResult[]>([]);
  const [showJdPrompt, setShowJdPrompt] = useState(false);

  // JD Library (max 30 total, max 10 active, 15d active TTL, 30d auto-delete)
  const initialJdSweep = useMemo(
    () =>
      loadJds(
        initial.settings.specificJdName,
        initial.settings.requiredSkills,
        initial.settings.minExperience,
        initial.settings.knockoutRule
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [jds, setJds] = useState<JdRecord[]>(initialJdSweep.jds);
  const [jdModalOpen, setJdModalOpen] = useState(false);
  const [brainModalOpen, setBrainModalOpen] = useState(false);
  const [trackerModalOpen, setTrackerModalOpen] = useState(false);
  const [activityLogOpen, setActivityLogOpen] = useState(false);
  const [trackerStatuses, setTrackerStatuses] = useState<Record<string, RecruiterStatus>>(() =>
    loadTrackerStatuses()
  );
  const [trackerNotes, setTrackerNotes] = useState<Record<string, string>>(() =>
    loadTrackerNotes()
  );
  const [brainLastRun, setBrainLastRun] = useState<BrainRunSummary | null>(() => {
    try {
      const raw = localStorage.getItem(BRAIN_LAST_RUN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as BrainRunSummary;
      return Array.isArray(parsed?.rows) ? parsed : null;
    } catch {
      return null;
    }
  });
  const [jdLifecycleNotice, setJdLifecycleNotice] = useState(() => {
    const parts: string[] = [];
    if (initialJdSweep.expiredToOffCount > 0) {
      parts.push(
        `${initialJdSweep.expiredToOffCount} JD${initialJdSweep.expiredToOffCount === 1 ? '' : 's'} reached 15 days — refresh to reactivate`
      );
    }
    if (initialJdSweep.autoDeletedCount > 0) {
      parts.push(
        `${initialJdSweep.autoDeletedCount} JD${initialJdSweep.autoDeletedCount === 1 ? '' : 's'} older than 30 days auto-deleted`
      );
    }
    return parts.join(' · ');
  });

  const activeJds = useMemo(() => getActiveJds(jds), [jds]);
  const activeBriefCount = useMemo(
    () => activeJds.filter((j) => Boolean(j.jobBrief?.trim())).length,
    [activeJds]
  );
  const selectedSpecificJd = useMemo(
    () => activeJds.find((j) => j.id === config.settings.specificJdId) ?? null,
    [activeJds, config.settings.specificJdId]
  );
  const strongFitRules = useMemo(() => buildStrongFitRules(config), [config]);

  const trackerSplit = useMemo(
    () =>
      buildTrackerSplit(brainLastRun, config.settings.strongThreshold, trackerStatuses, {
        savedNotes: trackerNotes,
        specificJdId: config.settings.specificJdId,
        strongFitRules,
      }),
    [
      brainLastRun,
      config.settings.strongThreshold,
      config.settings.specificJdId,
      trackerStatuses,
      trackerNotes,
      strongFitRules,
    ]
  );
  const trackerCount = trackerSplit.allRows.length;

  const activityLog = useMemo(
    () => buildBranchActivityLog(trackerSplit, config.settings, config.steps.audit_log.enabled),
    [trackerSplit, config.settings, config.steps.audit_log.enabled]
  );

  const [androidNotifyMode, setAndroidNotifyMode] = useState<'staged' | 'live'>('staged');
  useEffect(() => {
    fetch('/api/notify/android/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { mode?: 'staged' | 'live' } | null) => {
        if (d?.mode === 'live' || d?.mode === 'staged') setAndroidNotifyMode(d.mode);
      })
      .catch(() => {
        // Leave staged mode silently on network failure.
      });
  }, []);

  const strongFitSync = useMemo(() => {
    const gate = evaluateStrongFitGate(trackerSplit.sheetRows, strongFitRules);
    return {
      notifyCount: gate.notifyRows.length,
      eventCount: gate.events.length,
      keepInSheetCount: gate.keepInSheetRows.length,
      mode: androidNotifyMode,
    };
  }, [trackerSplit.sheetRows, strongFitRules, androidNotifyMode]);

  const [trackerSheetConfigured, setTrackerSheetConfigured] = useState(false);
  const [queueStatus, setQueueStatus] = useState<{
    enabled: boolean;
    maxInFlight: number;
    inFlight: number;
    waiting: number;
    dispatched: number;
  }>({
    enabled: initial.settings.queueEnabled !== false,
    maxInFlight: 2,
    inFlight: 0,
    waiting: 0,
    dispatched: 0,
  });
  const [queueVersion, setQueueVersion] = useState(0);

  const refreshQueueStatus = async () => {
    try {
      const r = await fetch('/api/queue/status');
      if (!r.ok) return;
      const d = (await r.json()) as {
        enabled?: boolean;
        maxInFlight?: number;
        inFlight?: number;
        waiting?: number;
        dispatched?: number;
      };
      if (typeof d.enabled === 'boolean') {
        const nextEnabled = d.enabled;
        setQueueStatus({
          enabled: nextEnabled,
          maxInFlight: Number(d.maxInFlight) || 2,
          inFlight: Number(d.inFlight) || 0,
          waiting: Number(d.waiting) || 0,
          dispatched: Number(d.dispatched) || 0,
        });
        setConfig((prev) =>
          prev.settings.queueEnabled === nextEnabled
            ? prev
            : { ...prev, settings: { ...prev.settings, queueEnabled: nextEnabled } }
        );
      }
    } catch {
      // Leave local mirror silently if server is restarting.
    }
  };

  useEffect(() => {
    void refreshQueueStatus();
  }, []);

  useEffect(() => {
    if (queueStatus.waiting === 0 && queueStatus.inFlight === 0) return;
    const id = window.setInterval(() => {
      void refreshQueueStatus();
    }, 1500);
    return () => window.clearInterval(id);
  }, [queueStatus.waiting, queueStatus.inFlight]);

  const handleToggleQueue = async (nextEnabled: boolean) => {
    setQueueStatus((prev) => ({ ...prev, enabled: nextEnabled }));
    setConfig((prev) => ({ ...prev, settings: { ...prev.settings, queueEnabled: nextEnabled } }));
    try {
      const res = await fetch('/api/queue/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const d = (await res.json()) as {
          enabled?: boolean;
          maxInFlight?: number;
          inFlight?: number;
          waiting?: number;
          dispatched?: number;
        };
        setQueueStatus({
          enabled: Boolean(d.enabled),
          maxInFlight: Number(d.maxInFlight) || 2,
          inFlight: Number(d.inFlight) || 0,
          waiting: Number(d.waiting) || 0,
          dispatched: Number(d.dispatched) || 0,
        });
        setQueueVersion((v) => v + 1);
      }
    } catch {
      // Keep optimistic switch; next poll reconciles.
    }
  };

  const handleChangeQueueConcurrency = async (maxInFlight: number) => {
    setQueueStatus((prev) => ({ ...prev, maxInFlight }));
    try {
      const res = await fetch('/api/queue/concurrency', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxInFlight }),
      });
      if (res.ok) {
        const d = (await res.json()) as {
          enabled?: boolean;
          maxInFlight?: number;
          inFlight?: number;
          waiting?: number;
          dispatched?: number;
        };
        setQueueStatus({
          enabled: Boolean(d.enabled),
          maxInFlight: Number(d.maxInFlight) || maxInFlight,
          inFlight: Number(d.inFlight) || 0,
          waiting: Number(d.waiting) || 0,
          dispatched: Number(d.dispatched) || 0,
        });
        setQueueVersion((v) => v + 1);
      }
    } catch {
      // Ignore transient errors.
    }
  };
  const [trackerSyncing, setTrackerSyncing] = useState(false);
  const [trackerRefreshing, setTrackerRefreshing] = useState(false);
  const [trackerSyncMsg, setTrackerSyncMsg] = useState<{
    tone: 'ok' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [liveSheetRows, setLiveSheetRows] = useState<TrackerSheetRow[]>([]);
  const noteSyncTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    fetch('/api/tracker/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean } | null) => {
        if (typeof d?.configured === 'boolean') setTrackerSheetConfigured(d.configured);
      })
      .catch(() => {
        // Leave false silently if offline.
      });
  }, []);

  const handleSyncTrackerToSheet = async (rows: TrackerSheetRow[]) => {
    setTrackerSyncing(true);
    setTrackerSyncMsg(null);
    try {
      const res = await fetch('/api/tracker/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        written?: number;
        updated?: number;
        skippedToAts?: number;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setTrackerSyncMsg({ tone: 'error', text: data.error || 'Could not sync to Google Sheet.' });
      } else {
        setTrackerSyncMsg({
          tone: 'ok',
          text: `Synced to AutoMatch_Candidates: ${data.written ?? 0} added, ${data.updated ?? 0} updated (existing Status & Feedback preserved).`,
        });
      }
    } catch {
      setTrackerSyncMsg({ tone: 'error', text: 'Network error while syncing to Google Sheet.' });
    } finally {
      setTrackerSyncing(false);
    }
  };

  const handleRefreshTrackerFromSheet = async () => {
    setTrackerRefreshing(true);
    setTrackerSyncMsg(null);
    try {
      const res = await fetch('/api/tracker/rows');
      const data = (await res.json()) as {
        ok?: boolean;
        needsRedeploy?: boolean;
        rows?: TrackerSheetRow[];
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setTrackerSyncMsg({
          tone: data.needsRedeploy ? 'info' : 'error',
          text: data.error || 'Could not read Tracker rows from Google Sheet.',
        });
        return;
      }
      const rows = Array.isArray(data.rows) ? data.rows : [];
      setLiveSheetRows(rows);
      // Merge recruiter-owned Status & Feedback from Google Sheet back into ATS state.
      setTrackerStatuses((prev) => {
        const next = { ...prev };
        for (const r of rows) {
          if (r.rowKey && r.recruiterStatus) next[r.rowKey] = r.recruiterStatus;
        }
        saveTrackerStatuses(next);
        return next;
      });
      setTrackerNotes((prev) => {
        const next = { ...prev };
        for (const r of rows) {
          if (r.rowKey && r.recruiterFeedback) next[r.rowKey] = r.recruiterFeedback;
        }
        saveTrackerNotes(next);
        return next;
      });
      setTrackerSyncMsg({
        tone: 'ok',
        text: `Loaded ${rows.length} live row${rows.length === 1 ? '' : 's'} from AutoMatch_Candidates.`,
      });
    } catch {
      setTrackerSyncMsg({ tone: 'error', text: 'Network error while reading from Google Sheet.' });
    } finally {
      setTrackerRefreshing(false);
    }
  };

  const persistRowFieldToSheet = (rowKey: string, patch: { recruiterStatus?: RecruiterStatus; recruiterFeedback?: string }) => {
    if (!trackerSheetConfigured) return;
    fetch('/api/tracker/row', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rowKey, ...patch }),
    }).catch(() => {
      // Keep local edit safely even if Sheet write is temporarily unavailable.
    });
  };

  const handleChangeTrackerStatus = (rowKey: string, status: RecruiterStatus) => {
    setTrackerStatuses((prev) => {
      const next = { ...prev, [rowKey]: status };
      saveTrackerStatuses(next);
      return next;
    });
    persistRowFieldToSheet(rowKey, { recruiterStatus: status });
  };

  const handleChangeTrackerNote = (rowKey: string, note: string) => {
    setTrackerNotes((prev) => {
      const next = { ...prev, [rowKey]: note };
      saveTrackerNotes(next);
      return next;
    });
    if (noteSyncTimersRef.current[rowKey]) {
      window.clearTimeout(noteSyncTimersRef.current[rowKey]);
    }
    noteSyncTimersRef.current[rowKey] = window.setTimeout(() => {
      persistRowFieldToSheet(rowKey, { recruiterFeedback: note });
      delete noteSyncTimersRef.current[rowKey];
    }, 900);
  };

  const handleChangeJds = (next: JdRecord[]) => {
    const swept = enforceJdLifecycle(next);
    setJds(swept.jds);
    saveJds(swept.jds);
    // If the currently bound Specific JD was paused/deleted/expired, clear specificJdId
    setConfig((prev) => {
      if (!prev.settings.specificJdId) return prev;
      const stillActive = swept.jds.find(
        (j) => j.id === prev.settings.specificJdId && j.active && !j.needsRefresh
      );
      if (stillActive) {
        const label = `${stillActive.jobRef} · ${stillActive.title}`;
        if (prev.settings.specificJdName === label) return prev;
        return {
          ...prev,
          settings: { ...prev.settings, specificJdName: label },
        };
      }
      return {
        ...prev,
        settings: {
          ...prev.settings,
          specificJdId: undefined,
          specificJdName: '',
        },
      };
    });
  };

  const handleSelectSpecificJd = (jd: JdRecord) => {
    setConfig((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        specificJdId: jd.id,
        specificJdName: `${jd.jobRef} · ${jd.title}`,
        requiredSkills: jd.requiredSkills || prev.settings.requiredSkills,
        minExperience: jd.minExperience ?? prev.settings.minExperience,
        knockoutRule: jd.knockoutRule || prev.settings.knockoutRule,
      },
    }));
  };

  const openJdModalWithSweep = () => {
    const swept = enforceJdLifecycle(jds);
    if (swept.expiredToOffCount > 0 || swept.autoDeletedCount > 0) {
      setJds(swept.jds);
      saveJds(swept.jds);
      const parts: string[] = [];
      if (swept.expiredToOffCount > 0) {
        parts.push(
          `${swept.expiredToOffCount} JD${swept.expiredToOffCount === 1 ? '' : 's'} reached 15 days — refresh to reactivate`
        );
      }
      if (swept.autoDeletedCount > 0) {
        parts.push(
          `${swept.autoDeletedCount} JD${swept.autoDeletedCount === 1 ? '' : 's'} older than 30 days auto-deleted`
        );
      }
      setJdLifecycleNotice(parts.join(' · '));
    }
    setJdModalOpen(true);
  };
  const isAdminPath = () => {
    const p = window.location.pathname.replace(/\/+$/, '');
    return (
      p === '/admin' ||
      p === '/admin/email-intake' ||
      p === '/admin/intake' ||
      window.location.hash === '#admin'
    );
  };
  const [showIntakeAdmin, setShowIntakeAdmin] = useState(isAdminPath);

  useEffect(() => {
    const onPopState = () => setShowIntakeAdmin(isAdminPath());
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  const importRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore quota errors.
    }
  }, [config]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        // kept inside workspace shell without altering host URL
        setShowIntakeAdmin(true);
        return;
      }
      if (e.key === 'Escape') {
        if (presentMode) setPresentMode(false);
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentMode]);

  const updateStep = (id: StepId, patch: Partial<PipelineStep>) => {
    setConfig((prev) => ({
      ...prev,
      steps: {
        ...prev.steps,
        [id]: { ...prev.steps[id], ...patch },
      },
    }));
  };

  const updateSettings = (patch: Partial<PipelineConfig['settings']>) => {
    setConfig((prev) => {
      const nextSettings = { ...prev.settings, ...patch };
      // If Flow is ON, prevent turning off the last active JD target
      if (
        prev.masterEnabled &&
        !nextSettings.jdSpecificEnabled &&
        !nextSettings.jdAllOpenEnabled &&
        ('jdSpecificEnabled' in patch || 'jdAllOpenEnabled' in patch)
      ) {
        setShowJdPrompt(true);
        return prev;
      }
      return {
        ...prev,
        settings: nextSettings,
      };
    });
  };

  const handleToggleMasterFlow = () => {
    if (!config.masterEnabled && !s.jdSpecificEnabled && !s.jdAllOpenEnabled) {
      setShowJdPrompt(true);
      return;
    }
    setConfig((prev) => ({ ...prev, masterEnabled: !prev.masterEnabled }));
  };

  const runSimulation = (scenario: ScenarioKey) => {
    const result = simulatePipeline(config, scenario);
    setSimResult(result);
    setRunHistory((prev) => [result, ...prev].slice(0, 6));
  };

  // Re-evaluate active scenario live when user flips any ON/OFF switch or threshold
  useEffect(() => {
    if (!simResult) return;
    setSimResult(simulatePipeline(config, simResult.scenario));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  const controllableIds: StepId[] = [
    'sheet',
    'strong_fit',
    'recruiter_notify',
    'auto_reply',
    'audit_log',
  ];
  const activeCount = controllableIds.filter((id) => config.steps[id].enabled).length;

  const s = config.settings;
  const connectors: ConnectorDef[] = useMemo(
    () => [
      // Top horizontal spine
      {
        id: 'incoming->validate',
        d: 'M 168 106 L 196 106',
        tone: 'neutral',
      },
      {
        id: 'validate->jd_rules',
        d: 'M 344 108 L 380 108',
        label: 'Valid',
        lx: 362,
        ly: 88,
        tone: 'green',
      },
      {
        id: 'jd_rules->brain',
        d: 'M 524 108 L 560 108',
        tone: 'neutral',
      },
      {
        id: 'brain->condition',
        d: 'M 688 108 L 724 108',
        tone: 'neutral',
      },
      // Branch 1 from Priority Call: Strong Fit -> Notify (Email + App)
      {
        id: 'condition->strong_fit',
        d: 'M 862 108 L 954 108',
        label: 'Strong Fit',
        lx: 908,
        ly: 86,
        tone: 'green',
      },
      {
        id: 'strong_fit->recruiter_notify',
        d: 'M 1072 108 L 1226 108',
        label: 'Email + App',
        lx: 1149,
        ly: 86,
        tone: 'green',
      },
      // Branch 2 below Priority Call (right): Good Match -> Email Recruiter -> Log (+ Tracker Sync)
      {
        id: 'condition->good_match',
        d: 'M 793 164 L 793 178 Q 793 186 801 186 L 890 186 Q 898 186 898 194 L 898 258',
        label: 'Good Match',
        lx: 898,
        ly: 222,
        tone: 'blue',
      },
      // Mapped side-sync connectors into Update Sheet (Tracker) — Strong Fit + Good Match only
      {
        id: 'strong_fit->sheet',
        d: 'M 1013 162 L 1013 186 Q 1013 194 1021 194 L 1101 194 Q 1109 194 1109 202 L 1109 242',
        dashed: true,
        label: 'Sync',
        lx: 1061,
        ly: 194,
        tone: 'green',
      },
      {
        id: 'good_match->sheet',
        d: 'M 974 290 L 1044 290',
        dashed: true,
        label: 'Sync',
        lx: 1009,
        ly: 290,
        tone: 'blue',
      },
      {
        id: 'jd_rules->specific_jd',
        d: 'M 452 160 L 452 180 L 372 180 Q 364 180 364 188 L 364 236 Q 364 244 372 244 L 378 244',
        tone: s.jdSpecificEnabled ? 'green' : 'neutral',
      },
      {
        id: 'jd_rules->all_open_jd',
        d: 'M 452 160 L 452 180 L 372 180 Q 364 180 364 188 L 364 336 Q 364 344 372 344 L 378 344',
        tone: s.jdAllOpenEnabled ? 'green' : 'neutral',
      },
      // Queue branch directly below Resume Incoming (two-way: CV in & back out for processing)
      {
        id: 'incoming->queue',
        d: 'M 88 165 L 88 201',
        bidirectional: true,
        dashed: !queueStatus.enabled,
        tone: queueStatus.enabled ? 'blue' : 'amber',
      },
      // Separate optional Store branch directly below Validate Resume
      {
        id: 'validate->store',
        d: 'M 270 148 L 270 182',
        tone: s.storageEnabled ? 'green' : 'neutral',
      },
      // Vertical exits
      {
        id: 'validate->end_invalid',
        d: 'M 196 128 L 190 128 Q 182 128 182 136 L 182 343 Q 182 351 190 351 L 194 351',
        label: 'Invalid / Dup',
        lx: 182,
        ly: 304,
        tone: 'rose',
      },
      // Branch 3 below Priority Call (left): Average Fit (ATS only -> Log, never Tracker/Sheet)
      {
        id: 'condition->end_review',
        d: 'M 793 164 L 793 178 Q 793 186 785 186 L 719 186 Q 711 186 711 194 L 711 266',
        label: 'Average Fit',
        lx: 711,
        ly: 222,
        tone: 'amber',
      },
      // Happy path completion stack
      {
        id: 'recruiter_notify->auto_reply',
        d: 'M 1312 172 L 1312 202',
        tone: 'green',
      },
      {
        id: 'auto_reply->end_complete',
        d: 'M 1312 330 L 1312 358',
        tone: 'green',
      },
      // Every branch feeds the global Audit Log rail directly
      {
        id: 'end_invalid->log',
        d: 'M 270 376 L 270 450',
        dashed: true,
        tone: 'log',
      },
      {
        id: 'end_review->log',
        d: 'M 711 314 L 711 450',
        dashed: true,
        tone: 'log',
      },
      {
        id: 'good_match->log',
        d: 'M 898 322 L 898 450',
        dashed: true,
        tone: 'log',
      },
      {
        id: 'end_complete->log',
        d: 'M 1312 400 L 1312 450',
        dashed: true,
        tone: 'log',
      },
    ],
    [s.jdSpecificEnabled, s.jdAllOpenEnabled, s.storageEnabled, queueStatus.enabled]
  );

  const edgeColor = (tone: ConnectorDef['tone'], active: boolean) => {
    if (active) {
      if (tone === 'rose') return '#e11d48';
      if (tone === 'amber') return '#d97706';
      if (tone === 'blue') return '#2563eb';
      return '#059669';
    }
    if (tone === 'log') return '#94a3b8';
    if (tone === 'blue') return '#60a5fa';
    return '#64748b';
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'resume-auto-match-pipeline.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<PipelineConfig>;
      if (parsed.steps && parsed.settings) {
        setConfig({
          title: parsed.title || DEFAULT_PIPELINE.title,
          masterEnabled: parsed.masterEnabled ?? true,
          steps: { ...DEFAULT_PIPELINE.steps, ...parsed.steps },
          settings: { ...DEFAULT_PIPELINE.settings, ...parsed.settings },
        });
        setSelectedId(null);
        setSimResult(null);
      }
    } catch {
      // Ignore invalid JSON files.
    }
  };

  const handleReset = () => {
    setConfig(DEFAULT_PIPELINE);
    setSelectedId(null);
    setSimResult(null);
  };

  const selectedStep = selectedId ? config.steps[selectedId] : null;
  const simRunning = Boolean(simResult);

  if (showIntakeAdmin) {
    return (
      <EmailIntakeAdmin
        onBack={() => {
          // kept inside workspace shell without altering host URL
          setShowIntakeAdmin(false);
        }}
      />
    );
  }

  return (
    <div
      className="relative flex min-h-[calc(100vh-110px)] w-full flex-col overflow-hidden rounded-[14px] border border-slate-200/80 bg-[#fcfcfd] text-slate-800 shadow-xs"
      onClick={() => setSelectedId(null)}
    >
      {/* Clean Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-6 py-4 backdrop-blur">
        <div className="flex min-w-0 items-center gap-4">
          {presentMode ? (
            <h1 className="truncate font-display text-2xl font-semibold tracking-tight text-[#1e2d3b]">
              {config.title}
            </h1>
          ) : (
            <input
              type="text"
              aria-label="Workflow title"
              value={config.title}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setConfig((prev) => ({ ...prev, title: e.target.value }))}
              className="w-60 min-w-0 flex-1 max-w-[380px] rounded-lg bg-transparent px-1.5 py-0.5 font-display text-xl font-semibold tracking-tight text-[#1e2d3b] outline-none transition-colors hover:bg-slate-100 focus:bg-slate-100 sm:text-2xl"
            />
          )}

          {/* Master ON/OFF Switch */}
          {!presentMode && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1"
            >
              <button
                type="button"
                role="switch"
                aria-checked={config.masterEnabled}
                onClick={handleToggleMasterFlow}
                className={`relative inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                  config.masterEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                    config.masterEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
              <span className="text-xs font-semibold text-slate-700">
                {config.masterEnabled ? 'Flow ON' : 'Flow OFF'}
              </span>
              <span className="hidden text-[11px] font-medium tabular-nums text-slate-400 sm:inline">
                ({activeCount}/{controllableIds.length} active)
              </span>
            </div>
          )}
        </div>

        {/* Clean Action Controls */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1.5"
        >
          {!presentMode && (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = !simOpen;
                  setSimOpen(next);
                  if (next && !simResult) runSimulation('strong');
                  if (!next) setSimResult(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  simOpen
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                }`}
              >
                <Play className="h-3.5 w-3.5" />
                <span>Test Flow</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                title="Reset to default improved pipeline"
                className="inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition-colors hover:bg-slate-100"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleExport}
                title="Export JSON"
                className="inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition-colors hover:bg-slate-100"
              >
                <Download className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                title="Import JSON"
                className="inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition-colors hover:bg-slate-100"
              >
                <Upload className="h-4 w-4" />
              </button>
              <input
                ref={importRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImport(file);
                  e.target.value = '';
                }}
              />
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setPresentMode((p) => !p);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            {presentMode ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Edit</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Present</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Compact Interactive Test Flow Strip */}
      {!presentMode && simOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="border-b border-blue-100 bg-blue-50/50 px-6 py-2.5"
        >
          <div className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold text-blue-900">Simulate resume:</span>
              {SCENARIO_OPTIONS.map((sc) => {
                const active = simResult?.scenario === sc.key;
                return (
                  <button
                    key={sc.key}
                    type="button"
                    onClick={() => runSimulation(sc.key)}
                    className={`rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
                    }`}
                  >
                    {sc.label}
                    {sc.score ? ` (${sc.score}%)` : ''}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setSimOpen(false);
                setSimResult(null);
              }}
              aria-label="Close simulator"
              className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Flowchart Canvas */}
      <main className="dot-grid flex w-full flex-1 flex-col items-stretch justify-start overflow-x-auto px-4 py-6">
        <div ref={canvasHostRef} className="w-full overflow-x-auto">
          <div
            style={{
              width: Math.round(CANVAS_W * canvasScale),
              height: Math.round(CANVAS_H * canvasScale),
            }}
            className="relative mx-auto shrink-0"
          >
            <div
              style={{
                width: CANVAS_W,
                height: CANVAS_H,
                transform: canvasScale < 1 ? `scale(${canvasScale})` : undefined,
                transformOrigin: 'top left',
              }}
              className="relative"
            >
          {/* Subtle Hero Backdrop highlighting AI Brain + Checkpoint Gatekeeper */}
          <div
            style={{ left: 548, top: 28, width: 326, height: 148 }}
            className="pointer-events-none absolute rounded-2xl border border-indigo-200/90 bg-indigo-50/40 shadow-[0_8px_24px_rgba(79,70,229,0.06)]"
          >
            <span className="absolute left-3 top-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-indigo-700/85">
              Core Engine · Match &amp; Priority
            </span>
          </div>

          {/* Subtle Mapped Side-Sync Frame around Update Sheet (abstracted off the 3 branches) */}
          <div
            style={{ left: 1026, top: 214, width: 170, height: 138 }}
            className="pointer-events-none absolute rounded-2xl border border-dashed border-emerald-300/90 bg-emerald-50/30"
          >
            <span className="absolute left-2.5 top-1 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-emerald-700/85">
              Tracker Sync
            </span>
          </div>

          {/* SVG Connectors */}
          <svg
            width={CANVAS_W}
            height={CANVAS_H}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <marker id="arr-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#64748b" />
              </marker>
              <marker id="arr-log" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#94a3b8" />
              </marker>
              <marker id="arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#059669" />
              </marker>
              <marker id="arr-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#2563eb" />
              </marker>
              <marker id="arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#d97706" />
              </marker>
              <marker id="arr-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
                <path d="M 1 1.5 L 9 5 L 1 8.5 L 2.5 5 Z" fill="#e11d48" />
              </marker>
            </defs>

            {connectors.map((c) => {
              const active =
                Boolean(simResult?.activeEdges.includes(c.id)) ||
                (c.id === 'jd_rules->specific_jd' &&
                  Boolean(simResult?.activeSteps.includes('jd_rules')) &&
                  s.jdSpecificEnabled) ||
                (c.id === 'jd_rules->all_open_jd' &&
                  Boolean(simResult?.activeSteps.includes('jd_rules')) &&
                  s.jdAllOpenEnabled) ||
                (c.id === 'validate->store' &&
                  Boolean(simResult?.activeSteps.includes('validate')) &&
                  s.storageEnabled &&
                  !simResult?.activeEdges.includes('validate->end_invalid'));
              const dimmed = simRunning && !active;
              const stroke = edgeColor(c.tone, active);
              const marker = active
                ? c.tone === 'rose'
                  ? 'url(#arr-rose)'
                  : c.tone === 'amber'
                  ? 'url(#arr-amber)'
                  : c.tone === 'blue'
                  ? 'url(#arr-blue)'
                  : 'url(#arr-green)'
                : c.tone === 'blue'
                ? 'url(#arr-blue)'
                : c.tone === 'log'
                ? 'url(#arr-log)'
                : 'url(#arr-slate)';

              return (
                <g key={c.id} className="transition-opacity duration-200" style={{ opacity: dimmed ? 0.22 : 1 }}>
                  <path
                    d={c.d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={active ? 3.2 : c.dashed ? 1.8 : 2.2}
                    strokeDasharray={c.dashed ? '5 5' : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    markerStart={c.bidirectional ? marker : undefined}
                    markerEnd={marker}
                  />
                  {c.label && c.lx !== undefined && c.ly !== undefined && (
                    <g transform={`translate(${c.lx}, ${c.ly})`}>
                      <rect
                        x={-Math.max(26, c.label.length * 4 + 9)}
                        y={-12}
                        width={Math.max(52, c.label.length * 8 + 18)}
                        height={24}
                        rx={8}
                        fill={
                          c.tone === 'green'
                            ? '#ecfdf5'
                            : c.tone === 'blue'
                            ? '#eff6ff'
                            : c.tone === 'amber'
                            ? '#fffbeb'
                            : c.tone === 'rose'
                            ? '#fff1f2'
                            : '#ffffff'
                        }
                        stroke={
                          c.tone === 'green'
                            ? '#86efac'
                            : c.tone === 'blue'
                            ? '#93c5fd'
                            : c.tone === 'amber'
                            ? '#fcd34d'
                            : c.tone === 'rose'
                            ? '#fda4af'
                            : '#cbd5e1'
                        }
                        strokeWidth={1.2}
                      />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={12}
                        fontWeight={700}
                        fontFamily="DM Sans, sans-serif"
                        fill={
                          c.tone === 'green'
                            ? '#065f46'
                            : c.tone === 'blue'
                            ? '#1d4ed8'
                            : c.tone === 'amber'
                            ? '#92400e'
                            : c.tone === 'rose'
                            ? '#9f1239'
                            : '#334155'
                        }
                      >
                        {c.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Subtle lane captions for instant 5th-grade readability */}
          <div className="pointer-events-none absolute left-2 top-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Main Flow (toggle any switch ON / OFF · double-click any label to rename)
          </div>
          <div className="pointer-events-none absolute left-[194px] top-[382px] text-[11px] font-medium text-rose-600">
            Stops AI run early
          </div>
          <div className="pointer-events-none absolute left-[634px] top-[321px] flex w-[154px] justify-center text-[11px] font-medium text-amber-700">
            <span className="whitespace-nowrap rounded bg-[#fcfcfd] px-1.5">No Tracker sync</span>
          </div>

          {/* All Pipeline Nodes */}
          {(Object.keys(LAYOUT) as StepId[])
            .filter((id) => id !== 'end_low')
            .map((id) => {
            const box = LAYOUT[id];
            const step = config.steps[id];
            return (
              <div
                key={id}
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                className="absolute"
              >
                <FlowNodeCard
                  step={step}
                  config={config}
                  selected={!presentMode && selectedId === id}
                  simActive={Boolean(simResult?.activeSteps.includes(id))}
                  simRunning={simRunning}
                  presentMode={presentMode}
                  width={box.w}
                  height={box.h}
                  onSelect={() => {
                    if (presentMode) return;
                    if (id === 'audit_log') {
                      setSelectedId(null);
                      setActivityLogOpen(true);
                      return;
                    }
                    setSelectedId(id);
                  }}
                  onToggleStep={(enabled) => updateStep(id, { enabled })}
                  onRename={(title) => updateStep(id, { title })}
                  onUpdateSettings={updateSettings}
                />
              </div>
            );
          })}
          {/* Queue Card Directly Under Resume Incoming (live backend load balancer + ON/OFF) */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!presentMode) setSelectedId('incoming');
            }}
            style={{ left: 8, top: 202, width: 160, height: 82 }}
            className={`absolute flex cursor-pointer select-none flex-col justify-between rounded-xl border-[2px] px-2.5 py-2 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] ${
              queueStatus.enabled
                ? 'border-blue-500 bg-white'
                : 'border-dashed border-amber-400 bg-amber-50/40'
            } ${
              simResult?.activeSteps.includes('incoming') && queueStatus.enabled
                ? 'ring-4 ring-blue-200'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex min-w-0 items-center gap-1 font-display text-[13px] font-semibold leading-tight text-slate-900">
                <Layers
                  className={`h-3.5 w-3.5 shrink-0 ${
                    queueStatus.enabled ? 'text-blue-600' : 'text-amber-600'
                  }`}
                />
                <span className="truncate">Queue</span>
              </span>
              {!presentMode && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={queueStatus.enabled}
                  aria-label="Toggle Queue flow"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleToggleQueue(!queueStatus.enabled);
                  }}
                  className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    queueStatus.enabled ? 'bg-blue-600' : 'bg-amber-400'
                  }`}
                >
                  <span
                    className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      queueStatus.enabled ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              )}
            </div>

            {/* Mini visual FIFO queue graphic (3 resumes lined up in order) */}
            <div
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 ${
                queueStatus.enabled
                  ? 'border-blue-100 bg-blue-50/60'
                  : 'border-amber-200/80 bg-amber-50/70'
              }`}
            >
              <span
                className={`h-2.5 flex-1 rounded-sm ${
                  queueStatus.enabled ? 'bg-blue-500/85' : 'bg-amber-500/70'
                }`}
              />
              <span
                className={`h-2.5 flex-1 rounded-sm ${
                  queueStatus.enabled ? 'bg-blue-400/75' : 'bg-amber-400/65'
                }`}
              />
              <span
                className={`h-2.5 flex-1 rounded-sm ${
                  queueStatus.enabled ? 'bg-blue-300/80' : 'bg-amber-300/70'
                }`}
              />
              <span
                className={`ml-0.5 text-[11px] font-bold leading-none ${
                  queueStatus.enabled ? 'text-blue-700' : 'text-amber-700'
                }`}
              >
                {queueStatus.enabled ? '→' : '‖'}
              </span>
            </div>

            <span
              className={`truncate text-center text-[11px] font-medium leading-tight tabular-nums ${
                queueStatus.enabled ? 'text-slate-500' : 'text-amber-800'
              }`}
            >
              {queueStatus.enabled
                ? queueStatus.waiting > 0 || queueStatus.inFlight > 0
                  ? `${queueStatus.inFlight}/${queueStatus.maxInFlight} active · ${queueStatus.waiting} waiting`
                  : 'Balanced · Ready'
                : `Paused · ${queueStatus.waiting} in Queue`}
            </span>
          </div>

          {/* Separate Optional Store Node Under Mandatory Validate Resume */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!presentMode) setSelectedId('validate');
            }}
            style={{ left: 196, top: 182, width: 148, height: 58 }}
            className={`absolute flex cursor-pointer select-none flex-col justify-center rounded-xl border-[2px] px-3 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] ${
              s.storageEnabled
                ? 'border-teal-500 bg-white'
                : 'border-dashed border-slate-300 bg-slate-50 opacity-70'
            } ${
              simResult?.activeSteps.includes('validate') &&
              s.storageEnabled &&
              !simResult?.activeEdges.includes('validate->end_invalid')
                ? 'ring-4 ring-teal-200'
                : simRunning && !s.storageEnabled
                ? 'opacity-35'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-display text-[13px] font-semibold text-slate-900">
                Store File
              </span>
              {!presentMode && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={s.storageEnabled}
                  aria-label="Toggle Store File"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateSettings({ storageEnabled: !s.storageEnabled });
                  }}
                  className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    s.storageEnabled ? 'bg-teal-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      s.storageEnabled ? 'translate-x-3.5' : 'translate-x-0'
                    }`}
                  />
                </button>
              )}
            </div>
            <span className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
              {s.storageEnabled ? s.storageFolder : 'Skip saving'}
            </span>
          </div>

          {/* 2 Child Scope Nodes Directly Under Job Description (with nested Job Brief subset graphic inside each JD) */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!presentMode) setSelectedId('jd_rules');
            }}
            style={{ left: 378, top: 202, width: 184, height: 84 }}
            className={`absolute flex cursor-pointer select-none flex-col justify-between rounded-xl border-[2px] px-2.5 py-2 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] ${
              s.jdSpecificEnabled
                ? 'border-blue-500 bg-white'
                : 'border-dashed border-slate-300 bg-slate-50 opacity-70'
            } ${
              simResult?.activeSteps.includes('jd_rules') && s.jdSpecificEnabled
                ? 'ring-4 ring-blue-200'
                : simRunning && !(simResult?.activeSteps.includes('jd_rules') && s.jdSpecificEnabled)
                ? 'opacity-35'
                : ''
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-display text-[13px] font-semibold leading-tight text-slate-900">
                  1. Specific JD
                </span>
                {!presentMode && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.jdSpecificEnabled}
                    aria-label="Toggle Specific JD"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSettings({ jdSpecificEnabled: !s.jdSpecificEnabled });
                    }}
                    className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      s.jdSpecificEnabled ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                        s.jdSpecificEnabled ? 'translate-x-3.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                )}
              </div>
              <div className="mt-0.5 truncate text-[11px] font-medium leading-tight text-slate-500">
                {s.specificJdName || 'Pick an active JD'}
              </div>
            </div>

            {/* Nested subset attribute inside 1. Specific JD */}
            <div className="flex items-center gap-1 pl-0.5">
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!presentMode) openJdModalWithSweep();
                }}
                title="Job Brief is a required attribute inside each JD — click to edit in JD Library"
                className={`flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg border px-2 py-0.5 text-left transition-colors ${
                  selectedSpecificJd
                    ? selectedSpecificJd.jobBrief?.trim()
                      ? 'border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80'
                      : 'border-amber-300 bg-amber-50/80 text-amber-800 hover:bg-amber-100/80'
                    : 'border-dashed border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold leading-tight">
                  <FileText className="h-3 w-3 shrink-0 opacity-80" />
                  <span className="truncate">Job Brief</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold leading-tight">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      selectedSpecificJd
                        ? selectedSpecificJd.jobBrief?.trim()
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  {selectedSpecificJd
                    ? selectedSpecificJd.jobBrief?.trim()
                      ? 'Ready'
                      : 'Needed'
                    : 'Subset'}
                </span>
              </button>
            </div>
          </div>

          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!presentMode) setSelectedId('jd_rules');
            }}
            style={{ left: 378, top: 302, width: 184, height: 84 }}
            className={`absolute flex cursor-pointer select-none flex-col justify-between rounded-xl border-[2px] px-2.5 py-2 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] ${
              s.jdAllOpenEnabled
                ? 'border-emerald-500 bg-white'
                : 'border-dashed border-slate-300 bg-slate-50 opacity-70'
            } ${
              simResult?.activeSteps.includes('jd_rules') && s.jdAllOpenEnabled
                ? 'ring-4 ring-emerald-200'
                : simRunning && !(simResult?.activeSteps.includes('jd_rules') && s.jdAllOpenEnabled)
                ? 'opacity-35'
                : ''
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-display text-[13px] font-semibold leading-tight text-slate-900">
                  2. All Open Positions
                </span>
                {!presentMode && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.jdAllOpenEnabled}
                    aria-label="Toggle All Open Positions"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSettings({ jdAllOpenEnabled: !s.jdAllOpenEnabled });
                    }}
                    className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                      s.jdAllOpenEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                        s.jdAllOpenEnabled ? 'translate-x-3.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                )}
              </div>
              <div className="mt-0.5 truncate text-[11px] font-medium leading-tight text-slate-500">
                Top {s.topJdLimit} of {activeJds.length} active
              </div>
            </div>

            {/* Nested subset attribute inside 2. All Open Positions */}
            <div className="flex items-center gap-1 pl-0.5">
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!presentMode) openJdModalWithSweep();
                }}
                title="Each open JD carries its own Job Brief attribute — click to edit in JD Library"
                className={`flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg border px-2 py-0.5 text-left transition-colors ${
                  activeJds.length === 0
                    ? 'border-dashed border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    : activeBriefCount === activeJds.length
                    ? 'border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80'
                    : 'border-amber-300 bg-amber-50/80 text-amber-800 hover:bg-amber-100/80'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold leading-tight">
                  <FileText className="h-3 w-3 shrink-0 opacity-80" />
                  <span className="truncate">Job Brief</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold leading-tight tabular-nums">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeJds.length === 0
                        ? 'bg-slate-400'
                        : activeBriefCount === activeJds.length
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  {activeJds.length === 0
                    ? 'Subset'
                    : `${activeBriefCount}/${activeJds.length}`}
                </span>
              </button>
            </div>
          </div>

          {/* Good Match -> Email Recruiter Node (Direct child of Priority Call, ends in Log + syncs to Tracker) */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!presentMode) setSelectedId('condition');
            }}
            style={{ left: 820, top: 256, width: 156, height: 68 }}
            className={`absolute flex cursor-pointer select-none flex-col items-center justify-center rounded-2xl border-[2px] border-blue-400 bg-blue-50 px-3 text-center shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-blue-500 hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)] ${
              simResult?.activeEdges.includes('condition->good_match')
                ? 'ring-4 ring-blue-200'
                : simRunning
                ? 'opacity-35'
                : ''
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ToolGraphic tool="gmail" size={20} />
              <span className="truncate font-display text-[13px] font-semibold text-blue-900">
                Email Recruiter
              </span>
            </div>
            <span className="mt-0.5 truncate text-[11px] font-medium text-blue-700">
              Instant email only
            </span>
          </div>
            </div>
          </div>
        </div>

        {/* Compact Storage + JD Library + AI Brain + Tracker + Automation Buttons directly below the flowchart */}
        <div className="mx-auto mt-3 flex w-full max-w-[1378px] flex-wrap items-center justify-start gap-2.5">
          <InternalStoragePanel
            storageEnabled={s.storageEnabled}
            storageFolder={s.storageFolder}
            queueEnabled={queueStatus.enabled}
            queueVersion={queueVersion}
            onQueueUpdated={() => {
              void refreshQueueStatus();
            }}
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openJdModalWithSweep();
            }}
            title={`Open JD Library (${activeJds.length}/${MAX_ACTIVE_JDS} active, ${jds.length}/30 total)`}
            className="inline-flex h-[38px] w-[140px] shrink-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-blue-500/80 bg-white px-3 text-[13px] text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-blue-600 hover:bg-blue-50/40"
          >
            <span className="flex min-w-0 items-center gap-1.5 font-display text-[13px] font-semibold">
              <Briefcase className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="truncate">JDs</span>
            </span>
            <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-500">
              {activeJds.length}/{MAX_ACTIVE_JDS}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBrainModalOpen(true);
            }}
            title="Open AI Brain (All JDs × All Candidates 3-stage matcher)"
            className="inline-flex h-[38px] w-[144px] shrink-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-indigo-500/80 bg-white px-3 text-[13px] text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-indigo-600 hover:bg-indigo-50/40"
          >
            <span className="flex min-w-0 items-center gap-1.5 font-display text-[13px] font-semibold">
              <Cpu className="h-4 w-4 shrink-0 text-indigo-600" />
              <span className="truncate">AI Brain</span>
            </span>
            <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-500">
              {brainLastRun ? brainLastRun.strongCount : '3S'}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setTrackerModalOpen(true);
            }}
            title="Open Sheet Tracker (≥50%) and User Log & Reports (<50%)"
            className="inline-flex h-[38px] w-[144px] shrink-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-emerald-500/80 bg-white px-3 text-[13px] text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-emerald-600 hover:bg-emerald-50/40"
          >
            <span className="flex min-w-0 items-center gap-1.5 font-display text-[13px] font-semibold">
              <Sheet className="h-4 w-4 shrink-0 text-emerald-600" />
              <span className="truncate">Tracker</span>
            </span>
            <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-500">
              {trackerCount}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            title="Email automations"
            className="inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-rose-400/80 bg-white px-3.5 font-display text-[13px] font-semibold text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-rose-500 hover:bg-rose-50/40"
          >
            <ToolGraphic tool="gmail" size={16} />
            <span>Email</span>
          </button>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            title="WhatsApp Business automations"
            className="inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-green-500/80 bg-white px-3.5 font-display text-[13px] font-semibold text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-green-600 hover:bg-green-50/40"
          >
            <ToolGraphic tool="whatsapp" size={16} />
            <span>WhatsApp Business</span>
          </button>
        </div>

        {/* Inline ATS Candidate Results directly underneath Storage / JDs / AI Brain / Tracker */}
        {!presentMode && (
          <AtsResultsSection
            hasRun={Boolean(brainLastRun)}
            split={trackerSplit}
            onChangeStatus={handleChangeTrackerStatus}
            onChangeNote={handleChangeTrackerNote}
            onOpenBrain={() => setBrainModalOpen(true)}
            sheetConfigured={trackerSheetConfigured}
            syncing={trackerSyncing}
            refreshing={trackerRefreshing}
            syncMessage={trackerSyncMsg}
            onSyncToSheet={handleSyncTrackerToSheet}
            onRefreshFromSheet={handleRefreshTrackerFromSheet}
          />
        )}

        {/* Live Trace Summary + Recent Audit Log Entries */}
        {simResult && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="stage-enter mt-5 w-full max-w-[1378px] rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_6px_20px_rgba(15,23,42,0.05)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`h-4 w-4 ${
                    simResult.outcome === 'matched'
                      ? 'text-emerald-600'
                      : simResult.outcome === 'review'
                      ? 'text-amber-500'
                      : simResult.outcome === 'paused'
                      ? 'text-slate-400'
                      : 'text-rose-600'
                  }`}
                />
                <span className="font-display text-sm font-semibold text-slate-900">
                  Trace: {simResult.label}
                </span>
                <span className="text-xs tabular-nums text-slate-400">{simResult.timestamp}</span>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                Toggle any step ON/OFF to watch the path update live
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {simResult.summary.map((line, i) => (
                <div
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <span className="font-mono text-[10px] font-semibold text-slate-400">
                    {i + 1}.
                  </span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
            {runHistory.length > 1 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                <span className="font-semibold text-slate-600">Recent test logs:</span>
                {runHistory.slice(1).map((h, i) => (
                  <button
                    key={`${h.timestamp}-${i}`}
                    type="button"
                    onClick={() => setSimResult(h)}
                    className="rounded-lg bg-slate-100 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-200"
                  >
                    {h.label} · {h.timestamp}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Right-Side Step Inspector Drawer */}
      {!presentMode && selectedStep && (
        <div onClick={(e) => e.stopPropagation()}>
          <StepInspector
            step={selectedStep}
            config={config}
            jds={jds}
            onOpenJdLibrary={openJdModalWithSweep}
            onOpenBrain={() => setBrainModalOpen(true)}
            onOpenTracker={() => setTrackerModalOpen(true)}
            onOpenActivityLog={() => setActivityLogOpen(true)}
            activityLogCount={activityLog.counts.total}
            onSelectSpecificJd={handleSelectSpecificJd}
            strongFitSync={strongFitSync}
            queueStatus={queueStatus}
            onToggleQueue={(next) => void handleToggleQueue(next)}
            onChangeQueueConcurrency={(n) => void handleChangeQueueConcurrency(n)}
            onClose={() => setSelectedId(null)}
            onUpdateStep={updateStep}
            onUpdateSettings={updateSettings}
          />
        </div>
      )}

      {/* In-page JD Library Popup */}
      <JdLibraryModal
        open={jdModalOpen}
        onClose={() => setJdModalOpen(false)}
        jds={jds}
        specificJdId={s.specificJdId}
        lifecycleNotice={jdLifecycleNotice}
        onDismissLifecycleNotice={() => setJdLifecycleNotice('')}
        onChangeJds={handleChangeJds}
        onSelectSpecificJd={handleSelectSpecificJd}
      />

      {/* In-page AI Brain Popup */}
      <AiBrainModal
        open={brainModalOpen}
        onClose={() => setBrainModalOpen(false)}
        jds={jds}
        config={config}
        lastRun={brainLastRun}
        onChangeLastRun={setBrainLastRun}
        onUpdateJds={handleChangeJds}
        onUpdateSettings={updateSettings}
      />

      {/* In-page Unified Results & Sheet Tracker Popup */}
      <TrackerModal
        open={trackerModalOpen}
        onClose={() => setTrackerModalOpen(false)}
        lastRun={brainLastRun}
        strongThreshold={s.strongThreshold}
        specificJdId={s.specificJdId}
        strongFitRules={strongFitRules}
        statuses={trackerStatuses}
        notes={trackerNotes}
        onChangeStatus={handleChangeTrackerStatus}
        onChangeNote={handleChangeTrackerNote}
        sheetConfigured={trackerSheetConfigured}
        syncing={trackerSyncing}
        refreshing={trackerRefreshing}
        syncMessage={trackerSyncMsg}
        liveSheetRows={liveSheetRows}
        onSyncToSheet={handleSyncTrackerToSheet}
        onRefreshFromSheet={handleRefreshTrackerFromSheet}
      />

      {/* In-page Clean Branch Activity Log Popup */}
      <ActivityLogModal
        open={activityLogOpen}
        onClose={() => setActivityLogOpen(false)}
        entries={activityLog.entries}
        counts={activityLog.counts}
        logEnabled={config.steps.audit_log.enabled}
        retentionDays={s.logRetentionDays}
      />
      {/* Require JD Selection Modal when turning Flow ON with both JDs OFF */}
      {showJdPrompt && (
        <div
          onClick={() => setShowJdPrompt(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 px-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Choose a Job Description first
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              The flow needs at least one JD target turned ON before running. Which one should we enable?
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfig((prev) => ({
                    ...prev,
                    masterEnabled: true,
                    settings: { ...prev.settings, jdSpecificEnabled: true },
                  }));
                  setShowJdPrompt(false);
                }}
                className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
              >
                Turn on Specific JD &amp; Start Flow
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfig((prev) => ({
                    ...prev,
                    masterEnabled: true,
                    settings: { ...prev.settings, jdAllOpenEnabled: true },
                  }));
                  setShowJdPrompt(false);
                }}
                className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
              >
                Turn on All Open Positions &amp; Start Flow
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfig((prev) => ({
                    ...prev,
                    masterEnabled: true,
                    settings: {
                      ...prev.settings,
                      jdSpecificEnabled: true,
                      jdAllOpenEnabled: true,
                    },
                  }));
                  setShowJdPrompt(false);
                }}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
              >
                Turn on Both (Specific first, then All Open)
              </button>
              <button
                type="button"
                onClick={() => setShowJdPrompt(false)}
                className="mt-1 w-full rounded-xl py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
