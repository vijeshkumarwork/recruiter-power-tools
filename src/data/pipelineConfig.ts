import { ToolType } from '../components/talentflow/ToolIcons';
import { DEFAULT_STAGE3_PROMPT } from './brainTypes';
import type { StrongFitRules } from './androidNotifyContract';

export type StepId =
  | 'incoming'
  | 'validate'
  | 'jd_rules'
  | 'brain'
  | 'condition'
  | 'sheet'
  | 'strong_fit'
  | 'recruiter_notify'
  | 'auto_reply'
  | 'end_invalid'
  | 'end_review'
  | 'end_low'
  | 'end_complete'
  | 'audit_log';

export interface PipelineStep {
  id: StepId;
  title: string;
  subtitle: string;
  enabled: boolean;
  tool: ToolType;
  shape: 'pill' | 'rect' | 'diamond' | 'rail';
  accent: 'blue' | 'slate' | 'indigo' | 'amber' | 'green' | 'rose' | 'teal';
}

export interface PipelineConfig {
  title: string;
  masterEnabled: boolean;
  steps: Record<StepId, PipelineStep>;
  settings: {
    // Incoming
    sourceEmail: boolean;
    sourceWhatsapp: boolean;
    sourceWebhook: boolean;
    queueEnabled?: boolean;
    // Validate & Storage
    checkIsResume: boolean;
    dedupeEnabled: boolean;
    dedupeDays: 30 | 60 | 90;
    storageEnabled: boolean;
    storageFolder: string;
    // JD & Rules
    jdSpecificEnabled: boolean;
    jdAllOpenEnabled: boolean;
    jdMode?: 'specific' | 'all_open';
    specificJdId?: string;
    specificJdName: string;
    topJdLimit: 1 | 2 | 3;
    requiredSkills: string;
    minExperience: number;
    knockoutRule: string;
    // AI Brain
    brainStrictness: 'flexible' | 'balanced' | 'strict';
    brainStage1UseLlm?: boolean;
    brainStage1Threshold?: number;
    brainStage2Threshold?: number;
    brainStage3Prompt?: string;
    brainMasterSampleRatePct?: number;
    // Condition thresholds
    strongThreshold: number;
    borderlineThreshold: number;
    // Sheet
    sheetTab: string;
    includeRowLinkInAlert: boolean;
    // Strong Fit Gate (between Update Sheet & Notify App)
    strongFitMinScore: number;
    strongFitRequireMustHaves: boolean;
    strongFitRequireRoleFit: boolean;
    strongFitRequireQaPass: boolean;
    strongFitGroupMultiJd: boolean;
    keepInSheetDigest: boolean;
    // Recruiter Notify
    recruiterAppEnabled: boolean;
    recruiterDigestMode: 'instant' | 'daily_digest';
    // Auto Reply
    autoReplyEmailEnabled: boolean;
    autoReplyWhatsappEnabled: boolean;
    autoReplyCooldownDays: number;
    autoReplyStrongTemplate: string;
    autoReplyLowEnabled: boolean;
    // Global Audit Log
    logInvalid: boolean;
    logBorderline: boolean;
    logLow: boolean;
    logKeepInSheet: boolean;
    logMatched: boolean;
    logRetentionDays: 30 | 60 | 90;
  };
}

export type ScenarioKey = 'strong' | 'borderline' | 'low' | 'duplicate' | 'invalid';

export interface SimulationResult {
  scenario: ScenarioKey;
  label: string;
  score?: number;
  outcome: 'matched' | 'review' | 'low' | 'duplicate' | 'invalid' | 'paused';
  activeSteps: StepId[];
  activeEdges: string[];
  summary: string[];
  timestamp: string;
}

export const STORAGE_KEY = 'resume_auto_match_pipeline_v3';

export const DEFAULT_PIPELINE: PipelineConfig = {
  title: 'Resume Auto Match automations',
  masterEnabled: true,
  steps: {
    incoming: {
      id: 'incoming',
      title: 'Resume Incoming',
      subtitle: 'Triggers when a CV arrives via email, WhatsApp, or upload',
      enabled: true,
      tool: 'resume',
      shape: 'pill',
      accent: 'blue',
    },
    validate: {
      id: 'validate',
      title: 'Validate Resume',
      subtitle: 'Mandatory check: verify valid resume & block duplicates',
      enabled: true,
      tool: 'storage',
      shape: 'rect',
      accent: 'teal',
    },
    jd_rules: {
      id: 'jd_rules',
      title: 'Job Description',
      subtitle: '1. Specific JD · 2. All Open Positions — each JD includes its Job Brief (AI expectations)',
      enabled: true,
      tool: 'linkedin',
      shape: 'rect',
      accent: 'slate',
    },
    brain: {
      id: 'brain',
      title: 'AI Brain',
      subtitle: '3-Stage Match: reads, compares & judges every CV against active JDs',
      enabled: true,
      tool: 'ai',
      shape: 'rect',
      accent: 'indigo',
    },
    condition: {
      id: 'condition',
      title: 'Priority Call',
      subtitle: 'Meets bar (>50% + JD) goes to Sheet · Average Fit stays in ATS for manual review',
      enabled: true,
      tool: 'empty',
      shape: 'diamond',
      accent: 'amber',
    },
    sheet: {
      id: 'sheet',
      title: 'Update Sheet',
      subtitle: 'Only Strong Fit & Good Match rows (>50% + JD criteria) update Sheet',
      enabled: true,
      tool: 'sheets',
      shape: 'rect',
      accent: 'green',
    },
    strong_fit: {
      id: 'strong_fit',
      title: 'Strong Fit',
      subtitle: 'Urgent Strong Fit = Email + App instant · Good Match = Instant Email only',
      enabled: true,
      tool: 'empty',
      shape: 'diamond',
      accent: 'green',
    },
    recruiter_notify: {
      id: 'recruiter_notify',
      title: 'Notify - by Powertools Android App',
      subtitle: 'Strong Fit: instant Email + Powertools Android App notifications',
      enabled: true,
      tool: 'android',
      shape: 'rect',
      accent: 'green',
    },
    auto_reply: {
      id: 'auto_reply',
      title: 'Auto Reply Candidate',
      subtitle: 'Neutral acknowledgement only (we prioritize — humans select or reject)',
      enabled: true,
      tool: 'whatsapp',
      shape: 'rect',
      accent: 'green',
    },
    end_invalid: {
      id: 'end_invalid',
      title: 'Quarantine & End',
      subtitle: 'Non-resume or duplicate stopped before AI costs',
      enabled: true,
      tool: 'empty',
      shape: 'pill',
      accent: 'rose',
    },
    end_review: {
      id: 'end_review',
      title: 'ATS Review',
      subtitle: 'Kept in ATS Results for manual review (not sent to Tracker)',
      enabled: true,
      tool: 'empty',
      shape: 'pill',
      accent: 'amber',
    },
    end_low: {
      id: 'end_low',
      title: 'ATS Only',
      subtitle: 'Kept in ATS Results for manual review (no auto-rejection)',
      enabled: true,
      tool: 'empty',
      shape: 'pill',
      accent: 'slate',
    },
    end_complete: {
      id: 'end_complete',
      title: 'Done',
      subtitle: 'Shortlisted, recruiter notified, candidate updated',
      enabled: true,
      tool: 'empty',
      shape: 'pill',
      accent: 'green',
    },
    audit_log: {
      id: 'audit_log',
      title: 'Create Log (Every Branch)',
      subtitle: 'Readable activity trail for every branch (0 AI tokens)',
      enabled: true,
      tool: 'empty',
      shape: 'rail',
      accent: 'slate',
    },
  },
  settings: {
    sourceEmail: true,
    sourceWhatsapp: true,
    sourceWebhook: false,
    queueEnabled: true,
    checkIsResume: true,
    dedupeEnabled: true,
    dedupeDays: 30,
    storageEnabled: true,
    storageFolder: '/Resumes/Incoming',
    jdSpecificEnabled: true,
    jdAllOpenEnabled: true,
    specificJdName: 'Senior React Engineer',
    topJdLimit: 2,
    requiredSkills: 'React, TypeScript, REST APIs',
    minExperience: 3,
    knockoutRule: 'Must match work location or remote policy',
    brainStrictness: 'balanced',
    brainStage1UseLlm: false,
    brainStage1Threshold: 35,
    brainStage2Threshold: 50,
    brainStage3Prompt: DEFAULT_STAGE3_PROMPT,
    brainMasterSampleRatePct: 20,
    strongThreshold: 75,
    borderlineThreshold: 55,
    sheetTab: 'AutoMatch_Candidates',
    includeRowLinkInAlert: true,
    strongFitMinScore: 75,
    strongFitRequireMustHaves: true,
    strongFitRequireRoleFit: true,
    strongFitRequireQaPass: true,
    strongFitGroupMultiJd: true,
    keepInSheetDigest: false,
    recruiterAppEnabled: true,
    recruiterDigestMode: 'instant',
    autoReplyEmailEnabled: true,
    autoReplyWhatsappEnabled: true,
    autoReplyCooldownDays: 14,
    autoReplyStrongTemplate: 'Thanks for applying! Your profile matches our open role — our recruiter will reach out shortly.',
    autoReplyLowEnabled: false,
    logInvalid: true,
    logBorderline: true,
    logLow: true,
    logKeepInSheet: true,
    logMatched: true,
    logRetentionDays: 90,
  },
};

export const SCENARIO_OPTIONS: Array<{ key: ScenarioKey; label: string; score?: number }> = [
  { key: 'strong', label: 'Strong Match', score: 88 },
  { key: 'borderline', label: 'Borderline', score: 64 },
  { key: 'low', label: 'Low Match', score: 38 },
  { key: 'duplicate', label: 'Duplicate CV' },
  { key: 'invalid', label: 'Not a Resume' },
];

export function loadPipeline(): PipelineConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PipelineConfig>;
      if (parsed.steps && parsed.settings) {
        const mergedSettings = { ...DEFAULT_PIPELINE.settings, ...parsed.settings };
        if (typeof parsed.settings.jdSpecificEnabled !== 'boolean' && parsed.settings.jdMode) {
          mergedSettings.jdSpecificEnabled = parsed.settings.jdMode === 'specific';
        }
        if (typeof parsed.settings.jdAllOpenEnabled !== 'boolean' && parsed.settings.jdMode) {
          mergedSettings.jdAllOpenEnabled = parsed.settings.jdMode === 'all_open';
        }
        const mergedSteps = { ...DEFAULT_PIPELINE.steps, ...parsed.steps };
        if (mergedSteps.auto_reply.title === 'Auto-Reply') {
          mergedSteps.auto_reply = { ...mergedSteps.auto_reply, title: 'Auto Reply Candidate' };
        }
        if (
          mergedSteps.jd_rules.title === 'JD Scope & Rules' ||
          mergedSteps.jd_rules.subtitle === 'Pick Specific JD and/or All Open Positions & fine-tune match rules'
        ) {
          mergedSteps.jd_rules = {
            ...mergedSteps.jd_rules,
            title: 'Job Description',
            subtitle: DEFAULT_PIPELINE.steps.jd_rules.subtitle,
          };
        }
        if (mergedSteps.validate.title === 'Validate & Store') {
          mergedSteps.validate = {
            ...mergedSteps.validate,
            title: 'Validate Resume',
            subtitle: 'Mandatory check: verify valid resume & block duplicates',
          };
        }
        if (
          mergedSteps.recruiter_notify.tool === 'gmail' ||
          mergedSteps.recruiter_notify.tool === 'outlook' ||
          mergedSteps.recruiter_notify.subtitle.includes('WhatsApp')
        ) {
          mergedSteps.recruiter_notify = {
            ...mergedSteps.recruiter_notify,
            title: DEFAULT_PIPELINE.steps.recruiter_notify.title,
            subtitle: DEFAULT_PIPELINE.steps.recruiter_notify.subtitle,
            tool: 'android',
            accent: 'green',
          };
        }
        if (typeof (parsed.settings as Partial<PipelineConfig['settings']>).recruiterAppEnabled !== 'boolean') {
          mergedSettings.recruiterAppEnabled = true;
        }
        if (!mergedSteps.strong_fit) {
          mergedSteps.strong_fit = DEFAULT_PIPELINE.steps.strong_fit;
        }
        if (
          mergedSteps.condition.title === 'Score Check' ||
          mergedSteps.condition.title === 'Checkpoint' ||
          mergedSteps.condition.subtitle.includes('Low to Archive') ||
          mergedSteps.condition.subtitle.includes('Review to human')
        ) {
          mergedSteps.condition = {
            ...mergedSteps.condition,
            title: DEFAULT_PIPELINE.steps.condition.title,
            subtitle: DEFAULT_PIPELINE.steps.condition.subtitle,
          };
        }
        if (typeof (parsed.settings as Partial<PipelineConfig['settings']>).logKeepInSheet !== 'boolean') {
          mergedSettings.logKeepInSheet = true;
        }
        if (
          mergedSettings.logRetentionDays !== 30 &&
          mergedSettings.logRetentionDays !== 60 &&
          mergedSettings.logRetentionDays !== 90
        ) {
          mergedSettings.logRetentionDays = 90;
        }
        if (mergedSteps.end_review.title === 'Manual Review' || mergedSteps.end_review.title === 'Average Fit') {
          mergedSteps.end_review = {
            ...mergedSteps.end_review,
            title: DEFAULT_PIPELINE.steps.end_review.title,
            subtitle: DEFAULT_PIPELINE.steps.end_review.subtitle,
          };
        }
        return {
          title: parsed.title || DEFAULT_PIPELINE.title,
          masterEnabled: parsed.masterEnabled ?? true,
          steps: mergedSteps,
          settings: mergedSettings,
        };
      }
    }
  } catch {
    // Fall back to default.
  }
  return DEFAULT_PIPELINE;
}

export function simulatePipeline(config: PipelineConfig, scenario: ScenarioKey): SimulationResult {
  const s = config.settings;
  const st = config.steps;
  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  if (!config.masterEnabled) {
    return {
      scenario,
      label: SCENARIO_OPTIONS.find((o) => o.key === scenario)?.label ?? scenario,
      outcome: 'paused',
      activeSteps: [],
      activeEdges: [],
      summary: ['Flow is paused (turn on Master Flow to run).'],
      timestamp,
    };
  }

  const activeSteps: StepId[] = ['incoming'];
  const activeEdges: string[] = [];
  const summary: string[] = [];

  const activeSources = [
    s.sourceEmail && 'Email',
    s.sourceWhatsapp && 'WhatsApp',
    s.sourceWebhook && 'Webhook',
  ].filter(Boolean);
  summary.push(`Received via ${activeSources.length ? activeSources.join(' / ') : 'Manual trigger'}`);
  activeEdges.push('incoming->queue');
  summary.push(
    s.queueEnabled !== false
      ? 'Queue ON — load balancer transmitting FIFO to validation & AI'
      : 'Queue OFF — stored by default in Storage tagged "Queue"'
  );

  // Validate & Store (always runs when Flow is ON)
  {
    activeSteps.push('validate');
    activeEdges.push('incoming->validate');

    if (scenario === 'invalid' && s.checkIsResume) {
      activeSteps.push('end_invalid');
      activeEdges.push('validate->end_invalid');
      summary.push('Blocked: file is not a valid resume (saved AI credits)');
      if (st.audit_log.enabled && s.logInvalid) {
        activeSteps.push('audit_log');
        activeEdges.push('end_invalid->log');
        summary.push('Logged as Invalid File');
      }
      return {
        scenario,
        label: 'Not a Resume',
        outcome: 'invalid',
        activeSteps,
        activeEdges,
        summary,
        timestamp,
      };
    }

    if (scenario === 'duplicate' && s.dedupeEnabled) {
      activeSteps.push('end_invalid');
      activeEdges.push('validate->end_invalid');
      summary.push(`Blocked: duplicate CV found within last ${s.dedupeDays} days`);
      if (st.audit_log.enabled && s.logInvalid) {
        activeSteps.push('audit_log');
        activeEdges.push('end_invalid->log');
        summary.push('Logged as Duplicate');
      }
      return {
        scenario,
        label: 'Duplicate CV',
        outcome: 'duplicate',
        activeSteps,
        activeEdges,
        summary,
        timestamp,
      };
    }

    summary.push(
      s.storageEnabled
        ? `Validated & saved to ${s.storageFolder}`
        : 'Validated (file storage OFF — skipped saving)'
    );
  }

  // JD Scope & Rules (must have at least one target JD ON before AI Brain)
  activeSteps.push('jd_rules');
  activeEdges.push('validate->jd_rules');
  if (!s.jdSpecificEnabled && !s.jdAllOpenEnabled) {
    summary.push('Paused: turn on Specific JD or All Open Positions before running AI Brain');
    if (st.audit_log.enabled) {
      activeSteps.push('audit_log');
      summary.push('Logged as Paused (No JD selected)');
    }
    return {
      scenario,
      label: 'Paused — Choose JD',
      outcome: 'paused',
      activeSteps,
      activeEdges,
      summary,
      timestamp,
    };
  }

  let jdSummary = '';
  if (s.jdSpecificEnabled && s.jdAllOpenEnabled) {
    jdSummary = `Checks Specific JD (${s.specificJdName}) first, then All Open Positions (Top ${s.topJdLimit})`;
  } else if (s.jdSpecificEnabled) {
    jdSummary = `Matching dedicated role: ${s.specificJdName}`;
  } else {
    jdSummary = `Matching All Open Positions (Top ${s.topJdLimit} best-fit)`;
  }
  summary.push(jdSummary);

  // AI Brain (always runs when Flow is ON)
  const score = scenario === 'strong' ? 88 : scenario === 'borderline' ? 64 : scenario === 'low' ? 38 : 72;
  activeSteps.push('brain');
  activeEdges.push('jd_rules->brain');
  summary.push(`AI Brain (${s.brainStrictness}) scored candidate ${score}%`);

  // 3 Direct Branches from Priority Call: Strong Fit | Good Match | Average Fit
  activeSteps.push('condition');
  activeEdges.push('brain->condition');

  const passesStrongFit =
    score >= s.strongThreshold && (!st.strong_fit.enabled || score >= s.strongFitMinScore);

  if (passesStrongFit) {
    activeSteps.push('strong_fit');
    activeEdges.push('condition->strong_fit');
    const checks = [
      s.strongFitRequireMustHaves && 'Must-haves',
      s.strongFitRequireRoleFit && 'Role fit',
      s.strongFitRequireQaPass && 'QA Pass',
    ].filter(Boolean);
    summary.push(
      `Strong Fit (${score}% ≥ ${Math.max(s.strongThreshold, s.strongFitMinScore)}%${
        st.strong_fit.enabled && checks.length ? ` · ${checks.join(', ')}` : ''
      })`
    );

    if (st.sheet.enabled) {
      activeSteps.push('sheet');
      activeEdges.push('strong_fit->sheet');
      summary.push(`Mapped to Sheet "${s.sheetTab}"`);
    } else {
      summary.push('Sheet sync skipped (OFF)');
    }

    if (st.recruiter_notify.enabled && s.recruiterAppEnabled) {
      activeSteps.push('recruiter_notify');
      activeEdges.push('strong_fit->recruiter_notify');
      summary.push(
        `Instant Email + Powertools Android App notification sent (${
          s.strongFitGroupMultiJd ? 'grouped per CV' : 'per match'
        }${s.includeRowLinkInAlert && st.sheet.enabled ? ', live Sheet ready' : ''})`
      );
    } else {
      activeEdges.push('strong_fit->recruiter_notify');
      summary.push('Recruiter alert skipped (OFF)');
    }

    if (st.auto_reply.enabled && (s.autoReplyEmailEnabled || s.autoReplyWhatsappEnabled)) {
      activeSteps.push('auto_reply');
      activeEdges.push('recruiter_notify->auto_reply');
      const modes = [
        s.autoReplyEmailEnabled && 'Email',
        s.autoReplyWhatsappEnabled && 'WhatsApp',
      ].filter(Boolean);
      summary.push(`Candidate auto-reply sent via ${modes.join(' + ')} (${s.autoReplyCooldownDays}d cooldown)`);
    } else {
      activeEdges.push('recruiter_notify->auto_reply');
      summary.push('Auto-reply skipped (OFF)');
    }

    activeSteps.push('end_complete');
    activeEdges.push('auto_reply->end_complete');

    if (st.audit_log.enabled && s.logMatched) {
      activeSteps.push('audit_log');
      activeEdges.push('end_complete->log');
      summary.push('Logged as Strong Fit (Email + App)');
    }

    return {
      scenario,
      label: `Strong Fit (${score}%)`,
      score,
      outcome: 'matched',
      activeSteps,
      activeEdges,
      summary,
      timestamp,
    };
  }

  if (score >= s.borderlineThreshold) {
    activeEdges.push('condition->good_match');
    summary.push(
      `Good Match (${score}%) — Direct branch from Priority Call, instant Email sent to recruiter (no app ping)`
    );

    if (st.sheet.enabled) {
      activeSteps.push('sheet');
      activeEdges.push('good_match->sheet');
      summary.push(`Mapped to Sheet "${s.sheetTab}"`);
    } else {
      summary.push('Sheet sync skipped (OFF)');
    }

    if (st.audit_log.enabled && (s.logKeepInSheet || s.logMatched)) {
      activeSteps.push('audit_log');
      activeEdges.push('good_match->log');
      summary.push('Logged as Good Match (Email only)');
    }

    return {
      scenario,
      label: `Good Match (${score}%)`,
      score,
      outcome: 'review',
      activeSteps,
      activeEdges,
      summary,
      timestamp,
    };
  }

  activeSteps.push('end_review');
  activeEdges.push('condition->end_review');
  summary.push(`Average Fit (${score}%) → Kept in ATS for manual review (not sent to Sheet, never auto-rejected)`);

  if (st.audit_log.enabled && (s.logBorderline || s.logLow)) {
    activeSteps.push('audit_log');
    activeEdges.push('end_review->log');
    summary.push('Logged as Average Fit (ATS only)');
  }

  return {
    scenario,
    label: `Average Fit (${score}%)`,
    score,
    outcome: 'low',
    activeSteps,
    activeEdges,
    summary,
    timestamp,
  };
}

export function buildStrongFitRules(config: PipelineConfig): StrongFitRules {
  const s = config.settings;
  return {
    enabled: config.steps.strong_fit.enabled,
    appNotifyEnabled: config.steps.recruiter_notify.enabled && s.recruiterAppEnabled,
    minScore: s.strongFitMinScore,
    requireMustHaves: s.strongFitRequireMustHaves,
    requireRoleFit: s.strongFitRequireRoleFit,
    requireQaPass: s.strongFitRequireQaPass,
    groupMultiJd: s.strongFitGroupMultiJd,
    keepInSheetDigest: s.keepInSheetDigest,
    digestMode: s.recruiterDigestMode,
    includeSheetLink: s.includeRowLinkInAlert,
    sheetTab: s.sheetTab,
  };
}
