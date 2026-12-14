import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  OctagonAlert,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  UserX,
} from 'lucide-react';
import {
  BATCH_CAP,
  BATCH_COOLDOWN_MS,
  buildWhatsAppDeepLink,
  canStartPacedSend,
  checkMessageCompliance,
  clampDailyCap,
  DAILY_CAP_DEFAULT,
  DAILY_CAP_HARD_MAX,
  getRandomPerSendCooldownSec,
  getTodayDateKey,
  isQuietHours,
  MAX_COMPLIANCE_STRIKES,
  mergeAndDeduplicateContacts,
  parseContactsFromRawText,
  resolveSpintax,
  WHATSAPP_WINDOW_NAME,
  type ComplianceResult,
  type DailyQuotaState,
  type ParsedContactCandidate,
} from '../lib/whatsappOutreachCore';
import type { ModuleViewProps } from './types';

const STORAGE_CONTACTS_KEY = 'rp_wa_outreach_contacts_v1';
const STORAGE_DRAFT_KEY = 'rp_wa_outreach_draft_v1';
const STORAGE_DAILY_KEY = 'rp_wa_outreach_daily_v1';
const STORAGE_STRIKES_KEY = 'rp_wa_outreach_strikes_v1';

const DEFAULT_TEMPLATE =
  'Hi {FirstName}, {hope you are having a great week|quick message}. {We are hiring for|I am reaching out regarding} an engineering role that matches your background. Would you be {open to a quick chat|available for a 5-minute call} this week?';

function readStoredStrikes(): number {
  try {
    const raw = localStorage.getItem(STORAGE_STRIKES_KEY);
    const num = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

function readStoredDailyQuota(): DailyQuotaState {
  const today = getTodayDateKey();
  try {
    const raw = localStorage.getItem(STORAGE_DAILY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyQuotaState>;
      if (parsed.dateKey === today && typeof parsed.sentCount === 'number') {
        return { dateKey: today, sentCount: Math.max(0, parsed.sentCount) };
      }
    }
  } catch {
    // Ignore storage error
  }
  return { dateKey: today, sentCount: 0 };
}

function formatClockSeconds(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function WhatsAppOutreachModule(props: Partial<ModuleViewProps>) {
  // Zone 1 & 2 state
  const [rawPasteText, setRawPasteText] = useState('');
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [parseFeedback, setParseFeedback] = useState<string | null>(null);
  const [validContacts, setValidContacts] = useState<ParsedContactCandidate[]>([]);
  const [invalidContacts, setInvalidContacts] = useState<ParsedContactCandidate[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Zone 3 state (Spintax + Pre-Flight Gates)
  const [messageDraft, setMessageDraft] = useState(DEFAULT_TEMPLATE);
  const [previewSeed, setPreviewSeed] = useState(0);
  const [complianceState, setComplianceState] = useState<{
    checkedForDraft: string | null;
    checking: boolean;
    result: ComplianceResult | null;
  }>({ checkedForDraft: null, checking: false, result: null });
  const [severeStrikes, setSevereStrikes] = useState<number>(() => readStoredStrikes());
  const [whatsappWindowOpened, setWhatsappWindowOpened] = useState(false);
  const [whatsappWebConfirmed, setWhatsappWebConfirmed] = useState(false);

  // Zone 4 state (Anti-Ban Pacing & Kill Switch)
  const [dailyQuota, setDailyQuota] = useState<DailyQuotaState>(() => readStoredDailyQuota());
  const [dailyCap, setDailyCap] = useState<number>(DAILY_CAP_DEFAULT);
  const [quietHoursActive, setQuietHoursActive] = useState<boolean>(() => isQuietHours());
  const [quietHoursOverride, setQuietHoursOverride] = useState(false);

  const [sessionActive, setSessionActive] = useState(false);
  const [sessionQueueIds, setSessionQueueIds] = useState<string[]>([]);
  const [sessionCursor, setSessionCursor] = useState(0);
  const [batchSentCount, setBatchSentCount] = useState(0);
  const [perSendCooldownSec, setPerSendCooldownSec] = useState(0);
  const [batchCooldownSec, setBatchCooldownSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const whatsappWindowRef = useRef<Window | null>(null);

  // Restore saved contacts and draft cleanly
  useEffect(() => {
    try {
      const savedContacts = sessionStorage.getItem(STORAGE_CONTACTS_KEY);
      if (savedContacts) {
        const parsed = JSON.parse(savedContacts) as {
          validContacts?: ParsedContactCandidate[];
          invalidContacts?: ParsedContactCandidate[];
        };
        if (Array.isArray(parsed.validContacts)) setValidContacts(parsed.validContacts);
        if (Array.isArray(parsed.invalidContacts)) setInvalidContacts(parsed.invalidContacts);
      }
      const savedDraft = sessionStorage.getItem(STORAGE_DRAFT_KEY);
      if (savedDraft) setMessageDraft(savedDraft);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        STORAGE_CONTACTS_KEY,
        JSON.stringify({ validContacts, invalidContacts })
      );
    } catch {
      // Ignore storage error
    }
  }, [validContacts, invalidContacts]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_DRAFT_KEY, messageDraft);
    } catch {
      // Ignore storage error
    }
  }, [messageDraft]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DAILY_KEY, JSON.stringify(dailyQuota));
    } catch {
      // Ignore storage error
    }
  }, [dailyQuota]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STRIKES_KEY, String(severeStrikes));
    } catch {
      // Ignore storage error
    }
  }, [severeStrikes]);

  // Periodically sync quiet hours & roll over daily quota at midnight
  useEffect(() => {
    const id = window.setInterval(() => {
      setQuietHoursActive(isQuietHours());
      const today = getTodayDateKey();
      setDailyQuota((prev) =>
        prev.dateKey === today ? prev : { dateKey: today, sentCount: 0 }
      );
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Countdown tick for per-send cooldown (18-35s) and batch cooldown (10m)
  useEffect(() => {
    if (perSendCooldownSec <= 0 && batchCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setPerSendCooldownSec((s) => (s > 0 ? s - 1 : 0));
      setBatchCooldownSec((s) => {
        if (s <= 1) {
          if (s === 1) setBatchSentCount(0);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [perSendCooldownSec, batchCooldownSec]);

  const moduleLocked = severeStrikes >= MAX_COMPLIANCE_STRIKES;

  const complianceCleared = Boolean(
    complianceState.result?.approved &&
      complianceState.checkedForDraft === messageDraft
  );

  const checkedValidContacts = useMemo(
    () =>
      validContacts.filter(
        (c) => c.checked && c.status !== 'sent' && c.status !== 'not_on_whatsapp'
      ),
    [validContacts]
  );

  const sendEligibility = useMemo(
    () =>
      canStartPacedSend({
        moduleLocked,
        complianceCleared,
        whatsappWebConfirmed,
        checkedValidCount: checkedValidContacts.length,
        sentToday: dailyQuota.sentCount,
        dailyCap,
        quietHoursActive,
        quietHoursOverride,
        batchCooldownRemainingSec: batchCooldownSec,
      }),
    [
      moduleLocked,
      complianceCleared,
      whatsappWebConfirmed,
      checkedValidContacts.length,
      dailyQuota.sentCount,
      dailyCap,
      quietHoursActive,
      quietHoursOverride,
      batchCooldownSec,
    ]
  );

  const previewCandidate = validContacts[0];
  const previewRenderedMessage = useMemo(
    () =>
      resolveSpintax(
        messageDraft,
        previewCandidate?.firstName || 'Aarav',
        previewSeed
      ),
    [messageDraft, previewCandidate, previewSeed]
  );

  const activeCandidate = useMemo(() => {
    if (!sessionActive || sessionCursor >= sessionQueueIds.length) return null;
    const targetId = sessionQueueIds[sessionCursor];
    return validContacts.find((c) => c.id === targetId) || null;
  }, [sessionActive, sessionCursor, sessionQueueIds, validContacts]);

  const activeRenderedMessage = useMemo(() => {
    if (!activeCandidate) return '';
    return resolveSpintax(messageDraft, activeCandidate.firstName, sessionCursor);
  }, [activeCandidate, messageDraft, sessionCursor]);

  const activeDeepLink = useMemo(() => {
    if (!activeCandidate) return '';
    return buildWhatsAppDeepLink(activeCandidate.normalizedPhone, activeRenderedMessage);
  }, [activeCandidate, activeRenderedMessage]);

  const mergeIncoming = useCallback(
    (incomingValid: ParsedContactCandidate[], incomingInvalid: ParsedContactCandidate[], skippedCount = 0) => {
      const merged = mergeAndDeduplicateContacts(
        [...validContacts, ...invalidContacts],
        [...incomingValid, ...incomingInvalid]
      );
      setValidContacts(merged.validContacts);
      setInvalidContacts(merged.invalidContacts);
      setParseFeedback(
        `Loaded ${merged.validContacts.length} WhatsApp-ready contact(s), ${merged.invalidContacts.length} invalid/non-WhatsApp, and merged ${merged.mergedDuplicatesCount} duplicate(s)${
          skippedCount > 0 ? ` (${skippedCount} file(s) had no phone numbers)` : ''
        }.`
      );
    },
    [validContacts, invalidContacts]
  );

  const handleParseRawText = () => {
    setErrorMessage(null);
    if (!rawPasteText.trim()) {
      setErrorMessage('Paste names and phone numbers first.');
      return;
    }
    const parsed = parseContactsFromRawText(rawPasteText, 'Pasted Text');
    if (parsed.length === 0) {
      setErrorMessage('No phone numbers detected in the pasted text.');
      return;
    }
    mergeIncoming(
      parsed.filter((p) => p.valid),
      parsed.filter((p) => !p.valid)
    );
    setRawPasteText('');
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const selected = Array.from(fileList).slice(0, 50);
    if (selected.length === 0) return;

    setIsParsingFiles(true);
    setErrorMessage(null);
    setParseFeedback(null);

    try {
      const formData = new FormData();
      for (const file of selected) {
        formData.append('files', file);
      }

      const res = await fetch('/api/whatsapp-outreach/parse-files', {
        method: 'POST',
        body: formData,
      });

      const payload = (await res.json()) as {
        data?: {
          validContacts: ParsedContactCandidate[];
          invalidContacts: ParsedContactCandidate[];
          mergedDuplicatesCount: number;
          skippedFiles: Array<{ filename: string; reason: string }>;
        };
        error?: string;
      };

      if (!res.ok || !payload.data) {
        setErrorMessage(payload.error || 'Could not extract contacts from uploaded files.');
        return;
      }

      mergeIncoming(
        payload.data.validContacts,
        payload.data.invalidContacts,
        payload.data.skippedFiles.length
      );
    } catch {
      setErrorMessage('Network error while reading uploaded files.');
    } finally {
      setIsParsingFiles(false);
    }
  };

  const handleDraftChange = (nextDraft: string) => {
    setMessageDraft(nextDraft);
    // Hard-lock Send whenever the draft changes until re-checked
    if (complianceState.checkedForDraft !== nextDraft) {
      setComplianceState((prev) => ({ ...prev, result: null, checkedForDraft: null }));
    }
  };

  const handleRunComplianceCheck = async () => {
    if (moduleLocked) return;
    setErrorMessage(null);
    setComplianceState({ checkedForDraft: null, checking: true, result: null });

    let result: ComplianceResult;
    try {
      const res = await fetch('/api/whatsapp-outreach/compliance-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: messageDraft }),
      });
      if (res.ok) {
        result = (await res.json()) as ComplianceResult;
      } else {
        result = checkMessageCompliance(messageDraft);
      }
    } catch {
      result = checkMessageCompliance(messageDraft);
    }

    if (!result.approved && result.severity === 'severe') {
      setSevereStrikes((prev) => prev + 1);
    }

    setComplianceState({
      checkedForDraft: messageDraft,
      checking: false,
      result,
    });
  };

  const handleOpenWhatsAppWebLogin = () => {
    setErrorMessage(null);
    try {
      const win = window.open('https://web.whatsapp.com', WHATSAPP_WINDOW_NAME);
      if (win) {
        whatsappWindowRef.current = win;
        win.focus?.();
      }
    } catch {
      // Fallback link below stays available if iframe blocks pop-ups
    }
    setWhatsappWindowOpened(true);
  };

  const handleMoveToNotOnWhatsApp = (contactId: string) => {
    const target = validContacts.find((c) => c.id === contactId);
    if (!target) return;
    setValidContacts((prev) => prev.filter((c) => c.id !== contactId));
    setInvalidContacts((prev) => [
      {
        ...target,
        valid: false,
        checked: false,
        status: 'not_on_whatsapp',
        invalidReason: 'Marked Not on WhatsApp by recruiter',
      },
      ...prev,
    ]);
    // Advance session if moved candidate was current
    if (sessionActive && activeCandidate?.id === contactId) {
      setSessionCursor((c) => c + 1);
    }
  };

  const handleStartPacedSend = () => {
    if (!sendEligibility.allowed) {
      setErrorMessage(sendEligibility.reason || 'Pre-flight gates are not cleared yet.');
      return;
    }

    const remainingDaily = clampDailyCap(dailyCap) - dailyQuota.sentCount;
    const queue = checkedValidContacts.slice(0, Math.min(remainingDaily, BATCH_CAP));

    if (queue.length === 0) {
      setErrorMessage('No eligible pending candidates left for today.');
      return;
    }

    setErrorMessage(null);
    setStatusMessage(
      `Paced session started for ${queue.length} candidate(s). Click "Open Next in WhatsApp" for each contact.`
    );
    setSessionQueueIds(queue.map((c) => c.id));
    setSessionCursor(0);
    setBatchSentCount(0);
    setPerSendCooldownSec(0);
    setSessionActive(true);
  };

  const handleOpenCurrentInWhatsApp = () => {
    if (!activeCandidate || !activeDeepLink || perSendCooldownSec > 0 || batchCooldownSec > 0) {
      return;
    }

    // Open official wa.me link in reusable named window
    try {
      const win = window.open(activeDeepLink, WHATSAPP_WINDOW_NAME);
      if (win) {
        whatsappWindowRef.current = win;
        win.focus?.();
      }
    } catch {
      // Inline anchor link fallback remains visible
    }

    const sentId = activeCandidate.id;
    setValidContacts((prev) =>
      prev.map((c) => (c.id === sentId ? { ...c, status: 'sent', checked: false } : c))
    );

    const today = getTodayDateKey();
    const nextDailyCount =
      (dailyQuota.dateKey === today ? dailyQuota.sentCount : 0) + 1;
    setDailyQuota({ dateKey: today, sentCount: nextDailyCount });

    const nextBatchCount = batchSentCount + 1;
    setBatchSentCount(nextBatchCount);

    const nextCursor = sessionCursor + 1;
    setSessionCursor(nextCursor);

    if (nextCursor >= sessionQueueIds.length || nextDailyCount >= clampDailyCap(dailyCap)) {
      setSessionActive(false);
      setPerSendCooldownSec(0);
      if (nextBatchCount >= BATCH_CAP) {
        setBatchCooldownSec(Math.round(BATCH_COOLDOWN_MS / 1000));
        setStatusMessage(
          `Batch of ${BATCH_CAP} complete. 10-minute cooldown started before the next batch.`
        );
      } else {
        setStatusMessage(`Batch completed cleanly (${nextBatchCount} opened in WhatsApp).`);
      }
      return;
    }

    if (nextBatchCount >= BATCH_CAP) {
      setSessionActive(false);
      setPerSendCooldownSec(0);
      setBatchCooldownSec(Math.round(BATCH_COOLDOWN_MS / 1000));
      setStatusMessage(
        `Batch cap (${BATCH_CAP}) reached. 10-minute cooldown started to protect your account.`
      );
      return;
    }

    const cooldown = getRandomPerSendCooldownSec();
    setPerSendCooldownSec(cooldown);
    setStatusMessage(
      `Opened WhatsApp for ${activeCandidate.name}. Randomized ${cooldown}s pacing lock active before next candidate.`
    );
  };

  const handleKillSwitch = () => {
    const remainingIds = new Set(sessionQueueIds.slice(sessionCursor));
    setSessionActive(false);
    setPerSendCooldownSec(0);
    setBatchCooldownSec(0);
    setSessionQueueIds([]);
    setSessionCursor(0);

    if (remainingIds.size > 0) {
      setValidContacts((prev) =>
        prev.map((c) =>
          remainingIds.has(c.id) && c.status === 'pending'
            ? { ...c, status: 'aborted' }
            : c
        )
      );
    }

    setStatusMessage(
      `KILL SWITCH activated — all timers cleared and ${remainingIds.size} remaining queued contact(s) marked aborted.`
    );
  };

  const handleResetAll = () => {
    handleKillSwitch();
    setValidContacts([]);
    setInvalidContacts([]);
    setRawPasteText('');
    setParseFeedback(null);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      sessionStorage.removeItem(STORAGE_CONTACTS_KEY);
    } catch {
      // Ignore storage error
    }
  };

  if (moduleLocked) {
    return (
      <div className="max-w-[920px] mx-auto py-8">
        <section className="rounded-[14px] border border-rose-200 bg-rose-50/70 p-6 sm:p-8 space-y-3">
          <div className="flex items-center gap-2.5 text-rose-700">
            <ShieldAlert className="w-6 h-6 shrink-0" aria-hidden="true" />
            <h1 className="text-[20px] font-bold">WhatsApp Outreach Locked</h1>
          </div>
          <p className="text-[14px] leading-[1.6] text-rose-900">
            This module has been locked after <strong>{severeStrikes}</strong> severe content policy violations (abuse, harassment, scams, or harmful content). Outreach sending is disabled on this browser to protect candidates and compliance.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-[1140px] mx-auto space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
            WhatsApp Outreach
          </h1>
          <p className="mt-0.5 text-[13.5px] text-slate-500">
            100% free official <code className="font-mono text-[12.5px]">wa.me</code> recruiter desk with compliance gating, spintax, paced sends, and instant Kill Switch.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetAll}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-[12.5px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Reset List</span>
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-[10px] border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-[10px] border border-blue-200 bg-[#f4f8ff] px-4 py-3 text-[13px] font-medium text-[#1a47a8] flex items-center gap-2">
          <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* ZONE 1: Multi-Source Input */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[15.5px] font-bold text-[#131b2e]">
            1. Multi-Source Contact Input
          </h2>
          <span className="text-[12px] text-slate-500">
            Resumes (PDF / DOCX) · Excel / CSV · Raw Text · 10-digit Indian numbers default to 91XXXXXXXXXX
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* File Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) void handleUploadFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-[10px] border-2 border-dashed p-5 min-h-[168px] flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#2859c5] bg-[#f4f8ff]'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.csv,.txt"
              onChange={(e) => {
                if (e.target.files?.length) void handleUploadFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            {isParsingFiles ? (
              <Loader2 className="w-7 h-7 text-[#2859c5] animate-spin mb-2" aria-hidden="true" />
            ) : (
              <UploadCloud className="w-7 h-7 text-[#2859c5] mb-2" aria-hidden="true" />
            )}
            <p className="text-[13.5px] font-semibold text-[#131b2e]">
              {isParsingFiles
                ? 'Extracting & deduplicating phone numbers…'
                : 'Drop resumes (PDF/DOCX) or sheets (XLSX/CSV) here'}
            </p>
            <p className="mt-1 text-[12px] text-slate-500">
              Auto-detects Name &amp; Phone columns and merges duplicate phone numbers
            </p>
          </div>

          {/* Raw Text Paste */}
          <div className="space-y-2.5">
            <textarea
              value={rawPasteText}
              onChange={(e) => setRawPasteText(e.target.value)}
              rows={5}
              placeholder="Paste raw names & phone numbers (one per line), e.g.&#10;Aarav Sharma, 9876543210&#10;Meera Nair | +91 91234 56789"
              className="w-full rounded-[10px] border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none resize-y min-h-[126px]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-slate-500">
                {parseFeedback || 'Duplicates merge automatically by normalized phone.'}
              </span>
              <button
                type="button"
                onClick={handleParseRawText}
                disabled={!rawPasteText.trim()}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3.5 py-2 text-[12.5px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
                <span>Parse &amp; Add Text</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ZONE 2: Consolidated Deduplicated Checklist */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#131b2e]">
              2. Consolidated Candidate Checklist
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5 tabular-nums">
              {validContacts.length} WhatsApp-ready · {checkedValidContacts.length} checked for send · {invalidContacts.length} non-WhatsApp / invalid
            </p>
          </div>

          {validContacts.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setValidContacts((prev) =>
                    prev.map((c) => (c.status === 'pending' || c.status === 'aborted' ? { ...c, checked: true } : c))
                  )
                }
                className="rounded-[7px] border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
              >
                Check All Pending
              </button>
              <button
                type="button"
                onClick={() => setValidContacts((prev) => prev.map((c) => ({ ...c, checked: false })))}
                className="rounded-[7px] border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
              >
                Uncheck All
              </button>
            </div>
          )}
        </div>

        {validContacts.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-slate-500">
            Upload resumes, Excel/CSV sheets, or paste phone numbers above to populate the outreach queue.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11.5px] font-bold uppercase tracking-[0.04em] text-slate-500">
                <tr>
                  <th className="py-2.5 pl-5 pr-3 w-[48px]">Send</th>
                  <th className="py-2.5 px-3">Candidate</th>
                  <th className="py-2.5 px-3">WhatsApp Number</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {validContacts.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/50">
                    <td className="py-3 pl-5 pr-3">
                      <input
                        type="checkbox"
                        checked={c.checked}
                        disabled={c.status === 'sent'}
                        onChange={(e) =>
                          setValidContacts((prev) =>
                            prev.map((item) =>
                              item.id === c.id ? { ...item, checked: e.target.checked } : item
                            )
                          )
                        }
                        aria-label={`Select ${c.name}`}
                        className="h-4 w-4 rounded border-slate-300 text-[#2859c5] focus:ring-[#2859c5] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#131b2e]">{c.name}</p>
                      <p className="text-[11.5px] text-slate-400">
                        {c.sources.join(' · ')}
                      </p>
                    </td>
                    <td className="py-3 px-3 font-mono text-[12.5px] text-slate-700 tabular-nums">
                      +{c.normalizedPhone}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-[12px] font-semibold ${
                          c.status === 'sent'
                            ? 'text-emerald-700'
                            : c.status === 'aborted'
                              ? 'text-rose-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {c.status === 'sent'
                          ? 'Opened in WhatsApp'
                          : c.status === 'aborted'
                            ? 'Aborted (Kill Switch)'
                            : 'Ready'}
                      </span>
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right">
                      <button
                        type="button"
                        onClick={() => handleMoveToNotOnWhatsApp(c.id)}
                        className="inline-flex items-center gap-1 rounded-[6px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-600 cursor-pointer whitespace-nowrap"
                      >
                        <UserX className="w-3 h-3" aria-hidden="true" />
                        <span>Not on WhatsApp</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Separate Non-WhatsApp / Invalid Numbers Section */}
        {invalidContacts.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/60 px-5 py-4 space-y-2.5">
            <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-slate-500">
              Non-WhatsApp / Invalid Numbers ({invalidContacts.length})
            </p>
            <div className="divide-y divide-slate-200/70 rounded-[9px] border border-slate-200 bg-white">
              {invalidContacts.map((inv) => (
                <div
                  key={inv.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                >
                  <div>
                    <span className="font-semibold text-[#131b2e]">{inv.name}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="font-mono text-slate-600 tabular-nums">{inv.rawPhone}</span>
                  </div>
                  <span className="text-[12px] text-amber-700 font-medium">
                    {inv.invalidReason || 'Not on WhatsApp'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ZONE 3: Spintax Composer + Pre-Flight Gates */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#131b2e]">
              3. Spintax Composer &amp; Pre-Flight Gates
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5">
              Personalize with <code className="font-mono">{'{FirstName}'}</code> and <code className="font-mono">{'{option1|option2}'}</code> variations. Editing resets compliance approval.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleDraftChange(`${messageDraft} {FirstName}`.trimStart())}
              className="rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 cursor-pointer"
            >
              + {'{FirstName}'}
            </button>
            <button
              type="button"
              onClick={() => handleDraftChange(`${messageDraft} {Hi|Hello|Hey}`.trimStart())}
              className="rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 cursor-pointer"
            >
              + {'{Hi|Hello|Hey}'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="wa-spintax-draft" className="block text-[12.5px] font-semibold text-slate-700">
              Outreach Message Template
            </label>
            <textarea
              id="wa-spintax-draft"
              value={messageDraft}
              onChange={(e) => handleDraftChange(e.target.value)}
              rows={5}
              maxLength={2000}
              className="w-full rounded-[10px] border border-slate-200 bg-slate-50/70 px-3.5 py-3 text-[13.5px] leading-[1.55] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-slate-700">
                Live Preview ({previewCandidate?.name || 'Sample Candidate'})
              </span>
              <button
                type="button"
                onClick={() => setPreviewSeed((s) => s + 1)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#2859c5] hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Next Variation</span>
              </button>
            </div>
            <div className="rounded-[10px] border border-slate-200 bg-slate-50/80 px-4 py-3.5 min-h-[126px] text-[13.5px] leading-[1.6] text-[#131b2e] whitespace-pre-wrap">
              {previewRenderedMessage}
            </div>
          </div>
        </div>

        {/* Two Pre-Flight Gates */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Gate 1: Compliance Check */}
          <div className="rounded-[10px] border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {complianceCleared ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                )}
                <span className="text-[13.5px] font-bold text-[#131b2e]">
                  Gate 1 · Content Compliance Check
                </span>
              </div>
              <span className="text-[11.5px] font-medium text-slate-500 tabular-nums">
                Strikes: {severeStrikes} / {MAX_COMPLIANCE_STRIKES}
              </span>
            </div>

            <button
              type="button"
              disabled={complianceState.checking}
              onClick={() => void handleRunComplianceCheck()}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#131b2e] hover:bg-slate-800 disabled:opacity-55 px-3.5 py-2 text-[12.5px] font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              {complianceState.checking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {complianceCleared
                  ? 'Compliance Cleared'
                  : 'Run Compliance & Quality Check'}
              </span>
            </button>

            {complianceState.result && complianceState.checkedForDraft === messageDraft && (
              <div
                className={`text-[12.5px] rounded-[8px] border px-3 py-2 ${
                  complianceState.result.approved
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {complianceState.result.approved ? (
                  <p className="font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Approved for outreach — respectful, clear, and compliant.</span>
                  </p>
                ) : (
                  <ul className="space-y-1 list-disc pl-4">
                    {complianceState.result.violations.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Gate 2: WhatsApp Web Pre-Flight Window */}
          <div className="rounded-[10px] border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <div className="flex items-center gap-2">
              {whatsappWebConfirmed ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              ) : (
                <ExternalLink className="w-4 h-4 text-[#2859c5] shrink-0" aria-hidden="true" />
              )}
              <span className="text-[13.5px] font-bold text-[#131b2e]">
                Gate 2 · WhatsApp Web Sign-In Window
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenWhatsAppWebLogin}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-[12.5px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
                <span>Open WhatsApp Web Login</span>
              </button>

              {whatsappWindowOpened && (
                <a
                  href="https://web.whatsapp.com"
                  target={WHATSAPP_WINDOW_NAME}
                  rel="noopener noreferrer"
                  className="text-[12px] font-medium text-[#2859c5] hover:underline"
                >
                  Direct link
                </a>
              )}
            </div>

            <label className="flex items-center gap-2 text-[12.5px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappWebConfirmed}
                onChange={(e) => setWhatsappWebConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2859c5] focus:ring-[#2859c5]"
              />
              <span>I am signed into WhatsApp Web in the dedicated outreach window</span>
            </label>
          </div>
        </div>
      </section>

      {/* ZONE 4: Paced Sender, Hard Limits & Instant Kill Switch */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#131b2e]">
              4. Paced Sender &amp; Anti-Ban Guardrails
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5 tabular-nums">
              Sent Today: {dailyQuota.sentCount} / {clampDailyCap(dailyCap)} (hard max {DAILY_CAP_HARD_MAX}) · Batch {batchSentCount} / {BATCH_CAP} · 18–35s pacing lock
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-600">
              <span>Daily Cap:</span>
              <input
                type="number"
                min={1}
                max={DAILY_CAP_HARD_MAX}
                value={dailyCap}
                onChange={(e) => setDailyCap(clampDailyCap(Number(e.target.value)))}
                className="w-16 rounded-[6px] border border-slate-200 px-2 py-1 text-[12.5px] font-semibold text-[#131b2e] tabular-nums"
              />
            </label>

            {!sessionActive ? (
              <button
                type="button"
                disabled={!sendEligibility.allowed}
                onClick={handleStartPacedSend}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-45 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Start Paced Send</span>
              </button>
            ) : (
              <span className="text-[12.5px] font-semibold text-emerald-700 tabular-nums">
                Session Active ({sessionCursor + 1} / {sessionQueueIds.length})
              </span>
            )}

            <button
              type="button"
              onClick={handleKillSwitch}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-rose-600 hover:bg-rose-700 px-4 py-2 text-[13px] font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              <OctagonAlert className="w-4 h-4" aria-hidden="true" />
              <span>KILL SWITCH</span>
            </button>
          </div>
        </div>

        {/* Quiet Hours Banner (9:00 PM - 8:30 AM) */}
        {quietHoursActive && (
          <div className="rounded-[9px] border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-amber-900">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                <strong>Quiet Hours active (9:00 PM – 8:30 AM):</strong> Sending is locked to avoid late-night candidate outreach.
              </span>
            </div>
            <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={quietHoursOverride}
                onChange={(e) => setQuietHoursOverride(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-amber-400"
              />
              <span>Override for international timezone</span>
            </label>
          </div>
        )}

        {/* Batch 10-min Cooldown Banner */}
        {batchCooldownSec > 0 && (
          <div className="rounded-[9px] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] font-semibold text-amber-900 flex items-center gap-2 tabular-nums">
            <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Batch cooldown active (15/15 sent): {formatClockSeconds(batchCooldownSec)} remaining before next batch unlocks.
            </span>
          </div>
        )}

        {/* Pre-flight lock explanation when not active */}
        {!sessionActive && !sendEligibility.allowed && sendEligibility.reason && (
          <p className="text-[12.5px] text-slate-500 flex items-center gap-1.5">
            <Ban className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span>{sendEligibility.reason}</span>
          </p>
        )}

        {/* Active Candidate Send Step Card */}
        {sessionActive && activeCandidate && (
          <div className="rounded-[12px] border border-[#2859c5]/30 bg-[#f6f9ff] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[15px] font-bold text-[#131b2e]">
                  Next Candidate: {activeCandidate.name}
                </p>
                <p className="text-[12.5px] font-mono text-slate-600 tabular-nums">
                  +{activeCandidate.normalizedPhone}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={perSendCooldownSec > 0 || batchCooldownSec > 0}
                  onClick={handleOpenCurrentInWhatsApp}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap tabular-nums"
                >
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {perSendCooldownSec > 0
                      ? `Cooldown Lock (${perSendCooldownSec}s)`
                      : 'Open Next in WhatsApp'}
                  </span>
                </button>

                {perSendCooldownSec === 0 && (
                  <a
                    href={activeDeepLink}
                    target={WHATSAPP_WINDOW_NAME}
                    rel="noopener noreferrer"
                    className="text-[12px] font-medium text-[#2859c5] hover:underline"
                  >
                    Direct wa.me link
                  </a>
                )}
              </div>
            </div>

            <pre className="rounded-[9px] border border-slate-200 bg-white px-4 py-3 text-[13px] leading-[1.55] font-sans text-[#131b2e] whitespace-pre-wrap">
              {activeRenderedMessage}
            </pre>
          </div>
        )}
      </section>

      {props.onNavigateModule && (
        <div className="rounded-[12px] border border-slate-200/90 bg-slate-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[13px] text-slate-600">
            <Smartphone className="w-4 h-4 text-[#2859c5] shrink-0" aria-hidden="true" />
            <span>
              Reaching <strong>100+ candidates</strong> manually from your phone without WhatsApp send timers or daily limits?
            </span>
          </div>
          <button
            type="button"
            onClick={() => props.onNavigateModule?.('mobile-contacts-sync')}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-[12.5px] font-semibold text-[#1a47a8] cursor-pointer whitespace-nowrap"
          >
            <span>Open Mobile Contact Sync</span>
          </button>
        </div>
      )}
    </div>
  );
}
