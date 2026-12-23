export type JdPriority = 'high' | 'normal' | 'low';

export type BrainEngineKind = 'local' | 'groq' | 'openrouter';

export type MasterDisposition = 'pass' | 'warn' | 'hold' | 'quarantine';

export interface RedactionSummary {
  code: string;
  emailsRemoved: number;
  phonesRemoved: number;
  urlsRemoved: number;
  nameHitsRemoved: number;
  idPatternsRemoved: number;
  addressLinesRemoved: number;
  totalRemoved: number;
  preSendLeakFree: boolean;
}

export interface MasterPolicyFlag {
  policy:
    | 'pii_leak'
    | 'stage_drift'
    | 'evidence_gap'
    | 'score_contradiction'
    | 'bias_language'
    | 'missing_recruiter_assist';
  severity: 'warn' | 'hold' | 'quarantine';
  message: string;
}

export interface MasterQaVerdict {
  disposition: MasterDisposition;
  sampleAudited: boolean;
  stageSpread: number;
  communicationAction: string;
  flags: MasterPolicyFlag[];
  auditedAt: string;
}

export interface BrainAlert {
  id: string;
  severity: 'warn' | 'hold' | 'quarantine';
  anonymousCode: string;
  jobRef: string;
  policy: string;
  message: string;
  actionTaken: string;
  createdAt: string;
}

export interface LearningFeedbackEntry {
  id: string;
  anonymousCode: string;
  jobRef: string;
  roleFamily: string;
  modelScore: number;
  masterDisposition: MasterDisposition;
  humanDecision: 'approved_push' | 'confirmed_hold' | 'override_reject' | 'rule_added';
  note: string;
  approvedRule?: string;
  ruleActive: boolean;
  createdAt: string;
}

export interface JdSelfLog {
  roleFamily: string;
  primarySkills: string[];
  secondarySkills: string[];
  minExperience: number;
  locationMode: string;
  knockouts: string[];
  priority: JdPriority;
  summary: string;
  indexedAt: string;
  indexedBy: BrainEngineKind;
}

export interface BrainCandidateInput {
  id: string;
  name: string;
  fileName?: string;
  text: string;
}

export interface BrainStatus {
  groqConfigured: boolean;
  openrouterConfigured: boolean;
  models: {
    stage1: string;
    stage2: string;
    stage3: string;
    fallback: string;
  };
}

export interface Stage1Result {
  score: number;
  verdict: 'pass' | 'drop';
  roleDetected: string;
  roleAligned: boolean;
  primaryHits: string[];
  primaryMissing: string[];
  summary: string;
  engine: BrainEngineKind;
  model?: string;
}

export interface Stage2Result {
  score: number;
  verdict: 'pass' | 'drop';
  primaryMatchPct: number;
  secondaryMatchPct: number;
  employerExposure: string;
  contextSummary: string;
  summary: string;
  engine: BrainEngineKind;
  model?: string;
}

export interface Stage3Result {
  score: number;
  finalScore: number;
  verdict: 'strong' | 'borderline' | 'low';
  recruiterComment: string;
  matchHighlights: string[];
  gapsToVerify: string[];
  interviewQuestions: string[];
  engine: BrainEngineKind;
  model?: string;
}

export interface MatrixMatchRow {
  id: string;
  anonymousCode: string;
  candidateId: string;
  candidateName: string;
  fileName?: string;
  redactionSummary?: RedactionSummary;
  jdId: string;
  jobRef: string;
  jdTitle: string;
  clientProject: string;
  priority: JdPriority;
  stage1: Stage1Result;
  stage2: Stage2Result | null;
  stage3: Stage3Result | null;
  masterQa?: MasterQaVerdict;
  finalScore: number;
  bucket: 'strong' | 'borderline' | 'low' | 'filtered' | 'held' | 'quarantined';
  stoppedAtStage: 1 | 2 | 3;
  pushedNext: boolean;
  evaluatedAt: string;
}

export interface BrainRunSummary {
  runId: string;
  evaluatedAt: string;
  jdCount: number;
  candidateCount: number;
  pairCount: number;
  stage1Passed: number;
  stage2Passed: number;
  stage3Evaluated: number;
  strongCount: number;
  borderlineCount: number;
  lowCount: number;
  filteredCount: number;
  heldCount?: number;
  quarantinedCount?: number;
  masterPassedCount?: number;
  masterWarnedCount?: number;
  piiStrippedTotal?: number;
  alerts?: BrainAlert[];
  enginesUsed: BrainEngineKind[];
  notices: string[];
  rows: MatrixMatchRow[];
}

export type BrainQueueStatus = 'queued' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';

export interface BrainQueueProgress {
  jobId: string;
  status: BrainQueueStatus;
  createdAt: string;
  updatedAt: string;
  totalCandidates: number;
  processedCandidates: number;
  totalPairs: number;
  processedPairs: number;
  concurrency: number;
  elapsedMs: number;
  etaMs: number;
  stage1Dropped: number;
  stage2Dropped: number;
  stage3Judged: number;
  masterPassed: number;
  masterWarned: number;
  masterHeld: number;
  masterQuarantined: number;
  piiStrippedTotal: number;
  alerts: BrainAlert[];
  error?: string;
  result?: BrainRunSummary;
}

export const BRAIN_LAST_RUN_KEY = 'talentflow_brain_last_run_v1';
export const BRAIN_LEARNING_KEY = 'talentflow_brain_learning_v1';

export const DEFAULT_STAGE3_PROMPT = [
  'Evaluate this anonymized candidate from multiple hiring angles using Stage 1 and Stage 2 findings:',
  '1. Verify real depth of primary skills versus keyword stuffing.',
  '2. Weigh career progression, tenure stability, and employer environment exposure.',
  '3. Check alignment with role seniority, location/knockout rules, and transferable context.',
  '4. Write a concise recruiter comment explaining why it matched or fell short.',
  '5. Provide 3 focused interview questions to verify the biggest risks or gaps.',
].join('\n');
