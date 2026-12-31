import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  OctagonAlert,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  Unlink,
  UploadCloud,
  UserX,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  BATCH_CAP,
  BATCH_COOLDOWN_MS,
  buildWhatsAppCloudPayload,
  buildWhatsAppDeepLink,
  canStartPacedSend,
  checkMessageCompliance,
  checkTemplateParamsCompliance,
  clampDailyCap,
  DAILY_CAP_DEFAULT,
  DAILY_CAP_HARD_MAX,
  generateWhatsAppCloudDispatchCsv,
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
  type WhatsAppCloudDispatchRecord,
  type WhatsAppCloudStatusSummary,
  type WhatsAppCloudTemplateSummary,
  type WhatsAppDeliveryMode,
  type WhatsAppOfficialMessageType,
} from '../lib/whatsappOutreachCore';
import type { ModuleViewProps } from './types';

const STORAGE_CONTACTS_KEY = 'rp_wa_outreach_contacts_v1';
const STORAGE_HANDOFF_PASTE_KEY = 'rp_wa_outreach_handoff_paste_v1';
const STORAGE_DRAFT_KEY = 'rp_wa_outreach_draft_v1';
const STORAGE_DAILY_KEY = 'rp_wa_outreach_daily_v1';
const STORAGE_STRIKES_KEY = 'rp_wa_outreach_strikes_v1';
const STORAGE_DELIVERY_MODE_KEY = 'rp_wa_delivery_mode_v1';

function readStoredWhatsAppContacts(): {
  validContacts: ParsedContactCandidate[];
  invalidContacts: ParsedContactCandidate[];
} {
  try {
    const raw = sessionStorage.getItem(STORAGE_CONTACTS_KEY);
    if (!raw) return { validContacts: [], invalidContacts: [] };
    const parsed = JSON.parse(raw) as {
      validContacts?: ParsedContactCandidate[];
      invalidContacts?: ParsedContactCandidate[];
    };
    return {
      validContacts: Array.isArray(parsed.validContacts) ? parsed.validContacts : [],
      invalidContacts: Array.isArray(parsed.invalidContacts) ? parsed.invalidContacts : [],
    };
  } catch {
    return { validContacts: [], invalidContacts: [] };
  }
}

function consumeWhatsAppHandoffPaste(): string {
  try {
    const raw = sessionStorage.getItem(STORAGE_HANDOFF_PASTE_KEY);
    if (!raw) return '';
    sessionStorage.removeItem(STORAGE_HANDOFF_PASTE_KEY);
    return raw;
  } catch {
    return '';
  }
}

const DEFAULT_TEMPLATE = 'Hi {FirstName},\n';

function readStoredMessageDraft(): string {
  try {
    const saved = sessionStorage.getItem(STORAGE_DRAFT_KEY);
    if (!saved || saved.includes('hope you are having a great week|quick message')) {
      return DEFAULT_TEMPLATE;
    }
    return saved;
  } catch {
    return DEFAULT_TEMPLATE;
  }
}

function readStoredDeliveryMode(): WhatsAppDeliveryMode {
  try {
    const raw = localStorage.getItem(STORAGE_DELIVERY_MODE_KEY);
    if (raw === 'official_api' || raw === 'web') return raw;
  } catch {
    // Ignore storage error
  }
  return 'web';
}

function sleepInterruptible(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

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
  const isAdmin = Boolean(props.isAdmin);
  // Read sessionStorage synchronously so mount persistence effects never overwrite saved/handed-off contacts
  const [initialContacts] = useState(() => readStoredWhatsAppContacts());
  const [initialHandoffPaste] = useState(() => consumeWhatsAppHandoffPaste());

  // Contacts & Input
  const [rawPasteText, setRawPasteText] = useState(() => initialHandoffPaste);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [parseFeedback, setParseFeedback] = useState<string | null>(() =>
    initialHandoffPaste && initialContacts.validContacts.length > 0
      ? `Loaded ${initialContacts.validContacts.length} shortlisted candidate(s) from JD to CV Matcher.`
      : null
  );
  const [validContacts, setValidContacts] = useState<ParsedContactCandidate[]>(
    () => initialContacts.validContacts
  );
  const [invalidContacts, setInvalidContacts] = useState<ParsedContactCandidate[]>(
    () => initialContacts.invalidContacts
  );
  const [showCandidateList, setShowCandidateList] = useState<boolean>(
    () => Boolean(initialHandoffPaste) && initialContacts.validContacts.length > 0
  );
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Message & Automatic Red-Flag Compliance
  const [messageDraft, setMessageDraft] = useState<string>(() => readStoredMessageDraft());
  const [autoCompliance, setAutoCompliance] = useState<ComplianceResult>(() =>
    checkMessageCompliance(readStoredMessageDraft())
  );
  const [severeStrikes, setSevereStrikes] = useState<number>(() => readStoredStrikes());
  const [whatsappWindowOpened, setWhatsappWindowOpened] = useState(false);

  // Pacing & Kill Switch
  const [dailyQuota, setDailyQuota] = useState<DailyQuotaState>(() => readStoredDailyQuota());
  const [dailyCap, setDailyCap] = useState<number>(DAILY_CAP_DEFAULT);
  const [quietHoursActive, setQuietHoursActive] = useState<boolean>(() => isQuietHours());
  const [quietHoursOverride, setQuietHoursOverride] = useState<boolean>(() => isAdmin);

  const [sessionActive, setSessionActive] = useState(false);
  const [sessionQueueIds, setSessionQueueIds] = useState<string[]>([]);
  const [sessionCursor, setSessionCursor] = useState(0);
  const [batchSentCount, setBatchSentCount] = useState(0);
  const [perSendCooldownSec, setPerSendCooldownSec] = useState(0);
  const [batchCooldownSec, setBatchCooldownSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const whatsappWindowRef = useRef<Window | null>(null);

  // Mode Switcher ('web' | 'official_api')
  const [deliveryMode, setDeliveryMode] = useState<WhatsAppDeliveryMode>(() =>
    readStoredDeliveryMode()
  );

  // Official WhatsApp Cloud API State
  const [cloudStatus, setCloudStatus] = useState<WhatsAppCloudStatusSummary | null>(null);
  const [isCheckingCloudStatus, setIsCheckingCloudStatus] = useState(false);
  const [cloudTemplates, setCloudTemplates] = useState<WhatsAppCloudTemplateSummary[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [officialMsgType, setOfficialMsgType] = useState<WhatsAppOfficialMessageType>('template');
  const [templateName, setTemplateName] = useState('hello_world');
  const [templateLangCode, setTemplateLangCode] = useState('en_US');
  const [templateBodyParams, setTemplateBodyParams] = useState<string[]>(['{FirstName}']);
  const [apiPacingMs, setApiPacingMs] = useState<number>(1200);
  const [confirmApiSendOpen, setConfirmApiSendOpen] = useState(false);
  const [isApiDispatching, setIsApiDispatching] = useState(false);
  const [apiDispatchRecords, setApiDispatchRecords] = useState<WhatsAppCloudDispatchRecord[]>([]);
  const [apiDispatchProgress, setApiDispatchProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  // Link Own WhatsApp Business API Keys Modal State (held in memory only, verified & encrypted on server)
  const [linkKeysModalOpen, setLinkKeysModalOpen] = useState(false);
  const [linkPhoneNumberId, setLinkPhoneNumberId] = useState('');
  const [linkWabaId, setLinkWabaId] = useState('');
  const [linkAccessToken, setLinkAccessToken] = useState('');
  const [linkAppSecret, setLinkAppSecret] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isLinkingKeys, setIsLinkingKeys] = useState(false);
  const [isUnlinkingKeys, setIsUnlinkingKeys] = useState(false);

  const apiKillRef = useRef(false);
  const apiAbortRef = useRef<AbortController | null>(null);

  // Contacts & draft are hydrated synchronously above; persist updates directly.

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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DELIVERY_MODE_KEY, deliveryMode);
    } catch {
      // Ignore storage error
    }
  }, [deliveryMode]);

  const templateComplianceText = useMemo(
    () => templateBodyParams.map((p) => p.trim()).filter(Boolean).join(' '),
    [templateBodyParams]
  );

  // Automatic real-time compliance check (no manual Gate 1 button)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (deliveryMode === 'official_api' && officialMsgType === 'template') {
        setAutoCompliance(checkTemplateParamsCompliance(templateComplianceText));
      } else {
        setAutoCompliance(checkMessageCompliance(messageDraft));
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [deliveryMode, officialMsgType, messageDraft, templateComplianceText]);

  const getFirebaseIdToken = useCallback(async (): Promise<string | null> => {
    try {
      const user = auth.currentUser;
      if (!user) return null;
      return await user.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const refreshCloudStatus = useCallback(async () => {
    setIsCheckingCloudStatus(true);
    try {
      const token = await getFirebaseIdToken();
      const url = token
        ? '/api/whatsapp-outreach/cloud-status?probe=1'
        : '/api/whatsapp-outreach/cloud-status';
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (res.ok) {
        const json = (await res.json()) as WhatsAppCloudStatusSummary;
        setCloudStatus(json);
      }
    } catch {
      // Ignore transient network check errors
    } finally {
      setIsCheckingCloudStatus(false);
    }
  }, [getFirebaseIdToken]);

  useEffect(() => {
    if (deliveryMode === 'official_api') {
      void refreshCloudStatus();
    }
  }, [deliveryMode, refreshCloudStatus]);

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

  const moduleLocked = !isAdmin && severeStrikes >= MAX_COMPLIANCE_STRIKES;

  // Ensure a previously stored strike count on an admin browser never locks out the admin
  useEffect(() => {
    if (isAdmin && severeStrikes > 0) {
      setSevereStrikes(0);
    }
  }, [isAdmin, severeStrikes]);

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
        complianceCleared: autoCompliance.approved,
        whatsappWebConfirmed: true,
        checkedValidCount: checkedValidContacts.length,
        sentToday: dailyQuota.sentCount,
        dailyCap,
        quietHoursActive,
        quietHoursOverride: isAdmin || quietHoursOverride,
        batchCooldownRemainingSec: isAdmin ? 0 : batchCooldownSec,
        isAdmin,
      }),
    [
      isAdmin,
      moduleLocked,
      autoCompliance.approved,
      checkedValidContacts.length,
      dailyQuota.sentCount,
      dailyCap,
      quietHoursActive,
      quietHoursOverride,
      batchCooldownSec,
    ]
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
        `${merged.validContacts.length} ready${
          merged.invalidContacts.length > 0 ? ` · ${merged.invalidContacts.length} invalid` : ''
        }${merged.mergedDuplicatesCount > 0 ? ` · ${merged.mergedDuplicatesCount} duplicate(s) merged` : ''}${
          skippedCount > 0 ? ` · ${skippedCount} file(s) empty` : ''
        }`
      );
    },
    [validContacts, invalidContacts]
  );

  const handleParseRawText = () => {
    setErrorMessage(null);
    if (!rawPasteText.trim()) return;
    const parsed = parseContactsFromRawText(rawPasteText, 'Pasted');
    if (parsed.length === 0) {
      setErrorMessage('No valid phone numbers found in pasted text.');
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
        setErrorMessage(payload.error || 'Could not read uploaded files.');
        return;
      }

      mergeIncoming(
        payload.data.validContacts,
        payload.data.invalidContacts,
        payload.data.skippedFiles.length
      );
    } catch {
      setErrorMessage('Network error while reading files.');
    } finally {
      setIsParsingFiles(false);
    }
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
      // Direct link fallback handled below if needed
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
        invalidReason: 'Marked Not on WhatsApp',
      },
      ...prev,
    ]);
    if (sessionActive && activeCandidate?.id === contactId) {
      setSessionCursor((c) => c + 1);
    }
  };

  const handleStartPacedSend = async () => {
    // Final compliance check on click (records severe strikes if someone tries to bypass red-flag alert)
    let latestCheck = checkMessageCompliance(messageDraft);
    try {
      const res = await fetch('/api/whatsapp-outreach/compliance-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: messageDraft }),
      });
      if (res.ok) {
        latestCheck = (await res.json()) as ComplianceResult;
      }
    } catch {
      // Local check already performed
    }
    setAutoCompliance(latestCheck);

    if (!isAdmin && !latestCheck.approved) {
      if (latestCheck.severity === 'severe') {
        setSevereStrikes((prev) => prev + 1);
      }
      setErrorMessage(latestCheck.violations[0] || 'Fix the red-flag message alert before sending.');
      return;
    }

    if (!sendEligibility.allowed) {
      setErrorMessage(sendEligibility.reason || 'Cannot start send right now.');
      return;
    }

    const remainingDaily = isAdmin
      ? checkedValidContacts.length
      : clampDailyCap(dailyCap) - dailyQuota.sentCount;
    const queue = isAdmin
      ? checkedValidContacts.slice()
      : checkedValidContacts.slice(0, Math.min(remainingDaily, BATCH_CAP));
    if (queue.length === 0) {
      setErrorMessage('No eligible candidates left for today.');
      return;
    }

    if (!whatsappWindowOpened) {
      handleOpenWhatsAppWebLogin();
    }

    setErrorMessage(null);
    setStatusMessage(`Ready to send ${queue.length} candidate(s). Click "Send Next" below.`);
    setSessionQueueIds(queue.map((c) => c.id));
    setSessionCursor(0);
    setBatchSentCount(0);
    setPerSendCooldownSec(0);
    setSessionActive(true);
  };

  const handleOpenCurrentInWhatsApp = () => {
    if (!activeCandidate || !activeDeepLink || (!isAdmin && (perSendCooldownSec > 0 || batchCooldownSec > 0))) {
      return;
    }

    try {
      const win = window.open(activeDeepLink, WHATSAPP_WINDOW_NAME);
      if (win) {
        whatsappWindowRef.current = win;
        win.focus?.();
      }
    } catch {
      // Inline link remains visible
    }

    const sentId = activeCandidate.id;
    setValidContacts((prev) =>
      prev.map((c) => (c.id === sentId ? { ...c, status: 'sent', checked: false } : c))
    );

    const today = getTodayDateKey();
    const nextDailyCount = (dailyQuota.dateKey === today ? dailyQuota.sentCount : 0) + 1;
    setDailyQuota({ dateKey: today, sentCount: nextDailyCount });

    const nextBatchCount = batchSentCount + 1;
    setBatchSentCount(nextBatchCount);

    const nextCursor = sessionCursor + 1;
    setSessionCursor(nextCursor);

    if (nextCursor >= sessionQueueIds.length || (!isAdmin && nextDailyCount >= clampDailyCap(dailyCap))) {
      setSessionActive(false);
      setPerSendCooldownSec(0);
      if (!isAdmin && nextBatchCount >= BATCH_CAP) {
        setBatchCooldownSec(Math.round(BATCH_COOLDOWN_MS / 1000));
        setStatusMessage(`Batch of ${BATCH_CAP} done. 10-minute break started.`);
      } else {
        setStatusMessage(`Done — opened ${nextBatchCount} chat(s) in WhatsApp.`);
      }
      return;
    }

    if (!isAdmin && nextBatchCount >= BATCH_CAP) {
      setSessionActive(false);
      setPerSendCooldownSec(0);
      setBatchCooldownSec(Math.round(BATCH_COOLDOWN_MS / 1000));
      setStatusMessage(`Batch cap (${BATCH_CAP}) reached. 10-minute safety pause started.`);
      return;
    }

    if (isAdmin) {
      setPerSendCooldownSec(0);
      setStatusMessage(`Opened chat for ${activeCandidate.name}. Ready for next.`);
      return;
    }

    const cooldown = getRandomPerSendCooldownSec();
    setPerSendCooldownSec(cooldown);
    setStatusMessage(`Opened chat for ${activeCandidate.name}. Next unlocks in ${cooldown}s.`);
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
          remainingIds.has(c.id) && c.status === 'pending' ? { ...c, status: 'aborted' } : c
        )
      );
    }

    if (remainingIds.size > 0) {
      setStatusMessage(`Stopped — ${remainingIds.size} queued contact(s) halted.`);
    }
  };

  const handleLoadApprovedTemplates = async () => {
    setErrorMessage(null);
    setIsLoadingTemplates(true);
    try {
      const token = await getFirebaseIdToken();
      if (!token) {
        setErrorMessage('Sign in to load Meta approved templates.');
        return;
      }
      const res = await fetch('/api/whatsapp-outreach/cloud-templates', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        templates?: WhatsAppCloudTemplateSummary[];
        error?: string;
      };
      if (!res.ok) {
        setErrorMessage(data.error || 'Could not load approved WhatsApp templates.');
        return;
      }
      const list = Array.isArray(data.templates) ? data.templates : [];
      setCloudTemplates(list);
      setStatusMessage(
        list.length === 0
          ? 'No approved templates found on this WhatsApp Business account.'
          : `Loaded ${list.length} approved template(s).`
      );
    } catch {
      setErrorMessage('Network error loading templates.');
    } finally {
      setIsLoadingTemplates(false);
    }
  };

  const handleSelectApprovedTemplate = (tpl: WhatsAppCloudTemplateSummary) => {
    setTemplateName(tpl.name);
    setTemplateLangCode(tpl.language);
    if (tpl.placeholderCount === 0) {
      setTemplateBodyParams([]);
    } else {
      const nextParams = Array.from({ length: Math.min(6, tpl.placeholderCount) }, (_, idx) =>
        idx === 0 ? '{FirstName}' : templateBodyParams[idx] || ''
      );
      setTemplateBodyParams(nextParams);
    }
    setStatusMessage(`Template "${tpl.name}" selected.`);
  };

  const officialPayloadCheck = useMemo(() => {
    const sample = validContacts[0] || {
      id: 'sample',
      name: 'Aarav Sharma',
      firstName: 'Aarav',
      rawPhone: '9876543210',
      normalizedPhone: '919876543210',
      valid: true,
      sources: ['Sample'],
      checked: true,
      status: 'pending' as const,
    };
    return buildWhatsAppCloudPayload({
      toPhoneDigits: sample.normalizedPhone,
      candidateName: sample.name,
      firstName: sample.firstName,
      messageType: officialMsgType,
      template: {
        templateName,
        languageCode: templateLangCode,
        bodyParams: templateBodyParams,
      },
      textBody: resolveSpintax(messageDraft, sample.firstName, 0),
    });
  }, [
    validContacts,
    officialMsgType,
    templateName,
    templateLangCode,
    templateBodyParams,
    messageDraft,
  ]);

  const officialApiSendReady = useMemo(() => {
    if (!isAdmin && moduleLocked) return { allowed: false, reason: 'Locked after repeated policy violations.' };
    if (!cloudStatus?.configured) {
      return {
        allowed: false,
        reason: 'Link your WhatsApp Business API Keys first, or switch to WhatsApp Web.',
      };
    }
    if (checkedValidContacts.length === 0) {
      return { allowed: false, reason: 'Add contacts first.' };
    }
    if (!officialPayloadCheck.ok) {
      return { allowed: false, reason: officialPayloadCheck.error };
    }
    if (!isAdmin && !autoCompliance.approved) {
      return {
        allowed: false,
        reason: autoCompliance.violations[0] || 'Fix red-flag message alert first.',
      };
    }
    if (!isAdmin && quietHoursActive && !quietHoursOverride) {
      return { allowed: false, reason: 'Quiet Hours active (9 PM – 8:30 AM).' };
    }
    return { allowed: true };
  }, [
    isAdmin,
    moduleLocked,
    cloudStatus?.configured,
    checkedValidContacts.length,
    officialPayloadCheck,
    autoCompliance,
    quietHoursActive,
    quietHoursOverride,
  ]);

  const handleLinkApiKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    const token = await getFirebaseIdToken();
    if (!token) {
      setLinkError('Please sign in to your workspace account first.');
      return;
    }

    setIsLinkingKeys(true);
    try {
      const res = await fetch('/api/whatsapp-outreach/link-credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          phoneNumberId: linkPhoneNumberId.trim(),
          wabaId: linkWabaId.trim(),
          accessToken: linkAccessToken.trim(),
          appSecret: linkAppSecret.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: WhatsAppCloudStatusSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.status) {
        setLinkError(data.error || 'Could not verify WhatsApp Business API credentials with Meta.');
        return;
      }

      setCloudStatus(data.status);
      setLinkAccessToken('');
      setLinkAppSecret('');
      setLinkKeysModalOpen(false);
      setStatusMessage(
        `WhatsApp Business API connected (${data.status.displayPhoneNumber || data.status.phoneNumberIdPreview}).`
      );
    } catch {
      setLinkError('Network error verifying credentials. Please try again.');
    } finally {
      setIsLinkingKeys(false);
    }
  };

  const handleUnlinkApiKeys = async () => {
    setErrorMessage(null);
    const token = await getFirebaseIdToken();
    if (!token) return;
    setIsUnlinkingKeys(true);
    try {
      await fetch('/api/whatsapp-outreach/link-credentials', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setCloudTemplates([]);
      setStatusMessage('Unlinked your WhatsApp Business API keys from this session.');
      await refreshCloudStatus();
    } catch {
      setErrorMessage('Could not unlink WhatsApp Business API keys.');
    } finally {
      setIsUnlinkingKeys(false);
    }
  };

  const handleKillApiDispatch = () => {
    apiKillRef.current = true;
    apiAbortRef.current?.abort();
    setApiDispatchRecords((prev) =>
      prev.map((rec) =>
        rec.status === 'queued' || rec.status === 'sending'
          ? {
              ...rec,
              status: 'stopped',
              detail: 'Stopped',
              timestamp: new Date().toISOString(),
            }
          : rec
      )
    );
    setStatusMessage('Official API send stopped.');
  };

  const handleStartOfficialApiDispatch = async () => {
    setConfirmApiSendOpen(false);
    if (!officialApiSendReady.allowed || isApiDispatching) return;

    const latestCheck =
      officialMsgType === 'template'
        ? checkTemplateParamsCompliance(templateComplianceText)
        : checkMessageCompliance(messageDraft);
    setAutoCompliance(latestCheck);
    if (!isAdmin && !latestCheck.approved) {
      if (latestCheck.severity === 'severe') setSevereStrikes((prev) => prev + 1);
      setErrorMessage(latestCheck.violations[0] || 'Fix red-flag message alert first.');
      return;
    }

    const queue = checkedValidContacts.slice();
    if (queue.length === 0) return;

    const token = await getFirebaseIdToken();
    if (!token) {
      setErrorMessage('Sign in again to send via Official API.');
      return;
    }

    setErrorMessage(null);
    setStatusMessage(`Sending ${queue.length} message(s)…`);
    apiKillRef.current = false;
    const controller = new AbortController();
    apiAbortRef.current = controller;

    setIsApiDispatching(true);
    setApiDispatchProgress({ done: 0, total: queue.length });
    setApiDispatchRecords(
      queue.map((c) => ({
        candidateId: c.id,
        name: c.name,
        phone: c.normalizedPhone,
        status: 'queued',
        timestamp: new Date().toISOString(),
      }))
    );

    let sentOk = 0;
    let failedCount = 0;
    let stoppedCount = 0;

    try {
      for (let idx = 0; idx < queue.length; idx += 1) {
        const candidate = queue[idx];
        if (apiKillRef.current || controller.signal.aborted) {
          stoppedCount = queue.length - idx;
          break;
        }

        setApiDispatchRecords((prev) =>
          prev.map((rec) =>
            rec.candidateId === candidate.id
              ? { ...rec, status: 'sending', detail: 'Sending…' }
              : rec
          )
        );

        const resolvedText =
          officialMsgType === 'text'
            ? resolveSpintax(messageDraft, candidate.firstName, idx)
            : undefined;

        try {
          const res = await fetch('/api/whatsapp-outreach/cloud-send-one', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              toPhoneDigits: candidate.normalizedPhone,
              candidateName: candidate.name,
              firstName: candidate.firstName,
              messageType: officialMsgType,
              template:
                officialMsgType === 'template'
                  ? {
                      templateName,
                      languageCode: templateLangCode,
                      bodyParams: templateBodyParams,
                    }
                  : undefined,
              textBody: resolvedText,
            }),
            signal: controller.signal,
          });

          const data = (await res.json()) as {
            ok?: boolean;
            messageId?: string;
            error?: string;
          };

          if (res.ok && data.ok) {
            sentOk += 1;
            setValidContacts((prev) =>
              prev.map((c) =>
                c.id === candidate.id ? { ...c, status: 'sent', checked: false } : c
              )
            );
            setApiDispatchRecords((prev) =>
              prev.map((rec) =>
                rec.candidateId === candidate.id
                  ? {
                      ...rec,
                      status: 'sent',
                      messageId: data.messageId,
                      detail: 'Sent',
                      timestamp: new Date().toISOString(),
                    }
                  : rec
              )
            );
          } else {
            failedCount += 1;
            setApiDispatchRecords((prev) =>
              prev.map((rec) =>
                rec.candidateId === candidate.id
                  ? {
                      ...rec,
                      status: 'failed',
                      detail: data.error || `HTTP ${res.status}`,
                      timestamp: new Date().toISOString(),
                    }
                  : rec
              )
            );
          }
        } catch (err) {
          const wasAborted =
            apiKillRef.current ||
            controller.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError');
          if (wasAborted) {
            stoppedCount = queue.length - idx;
            break;
          }
          failedCount += 1;
          setApiDispatchRecords((prev) =>
            prev.map((rec) =>
              rec.candidateId === candidate.id
                ? {
                    ...rec,
                    status: 'failed',
                    detail: err instanceof Error ? err.message : 'Network error',
                    timestamp: new Date().toISOString(),
                  }
                : rec
            )
          );
        }

        setApiDispatchProgress({ done: idx + 1, total: queue.length });

        if (idx < queue.length - 1 && !apiKillRef.current && !controller.signal.aborted && apiPacingMs > 0) {
          await sleepInterruptible(apiPacingMs, controller.signal);
        }
      }

      if (apiKillRef.current || controller.signal.aborted) {
        setApiDispatchRecords((prev) =>
          prev.map((rec) =>
            rec.status === 'queued' || rec.status === 'sending'
              ? {
                  ...rec,
                  status: 'stopped',
                  detail: 'Stopped',
                  timestamp: new Date().toISOString(),
                }
              : rec
          )
        );
        setStatusMessage(`Stopped (${sentOk} sent, ${failedCount} failed, ${stoppedCount} stopped).`);
      } else {
        setStatusMessage(`Done: ${sentOk} sent, ${failedCount} failed.`);
      }
    } finally {
      apiAbortRef.current = null;
      setIsApiDispatching(false);
    }
  };

  const handleDownloadDispatchCsv = () => {
    if (apiDispatchRecords.length === 0) return;
    const csv = generateWhatsAppCloudDispatchCsv(apiDispatchRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `whatsapp-dispatch-${getTodayDateKey()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleResetAll = () => {
    setSessionActive(false);
    setPerSendCooldownSec(0);
    setBatchCooldownSec(0);
    setSessionQueueIds([]);
    setSessionCursor(0);
    if (isApiDispatching) {
      handleKillApiDispatch();
    }
    setApiDispatchRecords([]);
    setApiDispatchProgress({ done: 0, total: 0 });
    setValidContacts([]);
    setInvalidContacts([]);
    setShowCandidateList(false);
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
      <div className="max-w-[760px] mx-auto py-8">
        <section className="rounded-[12px] border border-rose-200 bg-rose-50/80 p-6 space-y-2.5">
          <div className="flex items-center gap-2 text-rose-700">
            <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h1 className="text-[18px] font-bold">WhatsApp Outreach Locked</h1>
          </div>
          <p className="text-[13.5px] text-rose-900">
            Sending is disabled on this browser after {severeStrikes} severe policy violations.
          </p>
        </section>
      </div>
    );
  }

  const hasAnyContacts = validContacts.length > 0 || invalidContacts.length > 0;
  const showConsolidatedTable = showCandidateList || sessionActive || isApiDispatching;

  return (
    <div className="max-w-[920px] mx-auto space-y-4 pb-8">
      {/* Compact Header & 2-Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100">
        <h1 className="text-[19px] font-bold tracking-[-0.02em] text-[#131b2e]">
          WhatsApp Outreach
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[9px] border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              disabled={isApiDispatching}
              onClick={() => setDeliveryMode('web')}
              className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                deliveryMode === 'web'
                  ? 'bg-white text-[#2859c5] shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>WhatsApp Web</span>
            </button>

            <button
              type="button"
              disabled={sessionActive}
              onClick={() => setDeliveryMode('official_api')}
              className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                deliveryMode === 'official_api'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Official API</span>
            </button>
          </div>

          {hasAnyContacts && (
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex items-center gap-1 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-600 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-[9px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-[9px] border border-blue-200 bg-[#f4f8ff] px-3.5 py-2.5 text-[13px] font-medium text-[#1a47a8] flex items-center justify-between gap-2">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            aria-label="Dismiss status"
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* STEP 1: Drop Files or Paste Contacts */}
      <section className="rounded-[12px] border border-slate-200/90 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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
            className={`rounded-[9px] border-2 border-dashed px-4 py-4 min-h-[108px] flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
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
              <Loader2 className="w-6 h-6 text-[#2859c5] animate-spin mb-1.5" aria-hidden="true" />
            ) : (
              <UploadCloud className="w-6 h-6 text-[#2859c5] mb-1.5" aria-hidden="true" />
            )}
            <p className="text-[13px] font-semibold text-[#131b2e]">
              {isParsingFiles ? 'Reading files…' : 'Drop Excel, CSV, PDF or DOCX'}
            </p>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              Or click to browse
            </p>
          </div>

          {/* Raw Text Paste */}
          <div className="flex flex-col gap-2">
            <textarea
              value={rawPasteText}
              onChange={(e) => setRawPasteText(e.target.value)}
              rows={3}
              placeholder={'Paste contacts (Name, Phone)\ne.g. Aarav, 9876543210'}
              className="w-full flex-1 rounded-[9px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-slate-500 truncate">
                {parseFeedback || 'Duplicates are merged automatically.'}
              </span>
              <button
                type="button"
                onClick={handleParseRawText}
                disabled={!rawPasteText.trim()}
                className="rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3 py-1.5 text-[12px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap shrink-0"
              >
                Add Contacts
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Consolidated Candidate List: Auto-hidden until contacts exist; collapsed until user clicks View or processing starts */}
      {hasAnyContacts && (
        <section className="rounded-[12px] border border-slate-200/90 bg-white overflow-hidden">
          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
            <div className="flex items-center gap-2 text-[13px] text-[#131b2e] font-semibold tabular-nums">
              <span>
                {checkedValidContacts.length} selected of {validContacts.length} ready
              </span>
              {invalidContacts.length > 0 && (
                <span className="text-[12px] font-normal text-amber-700">
                  · {invalidContacts.length} skipped
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {showConsolidatedTable && validContacts.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setValidContacts((prev) =>
                        prev.map((c) =>
                          c.status === 'pending' || c.status === 'aborted'
                            ? { ...c, checked: true }
                            : c
                        )
                      )
                    }
                    className="rounded-[6px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 cursor-pointer"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setValidContacts((prev) => prev.map((c) => ({ ...c, checked: false })))
                    }
                    className="rounded-[6px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 cursor-pointer"
                  >
                    Clear
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowCandidateList((v) => !v)}
                className="inline-flex items-center gap-1 rounded-[6px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-semibold text-[#2859c5] cursor-pointer"
              >
                <span>{showConsolidatedTable ? 'Hide' : 'View List'}</span>
                {showConsolidatedTable ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {showConsolidatedTable && (
            <div className="border-t border-slate-100">
              {validContacts.length > 0 && (
                <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <tbody className="divide-y divide-slate-100 text-[12.5px]">
                      {validContacts.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/50">
                          <td className="py-2 pl-4 pr-2 w-8">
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
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#2859c5] cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-2 font-medium text-[#131b2e]">{c.name}</td>
                          <td className="py-2 px-2 font-mono text-[12px] text-slate-600 tabular-nums">
                            +{c.normalizedPhone}
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`text-[11.5px] font-semibold ${
                                c.status === 'sent'
                                  ? 'text-emerald-700'
                                  : c.status === 'aborted'
                                    ? 'text-rose-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {c.status === 'sent'
                                ? 'Sent'
                                : c.status === 'aborted'
                                  ? 'Stopped'
                                  : 'Ready'}
                            </span>
                          </td>
                          <td className="py-2 pl-2 pr-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleMoveToNotOnWhatsApp(c.id)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-700 cursor-pointer"
                            >
                              <UserX className="w-3 h-3" aria-hidden="true" />
                              <span>Skip</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {invalidContacts.length > 0 && (
                <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11.5px] text-slate-600">
                  <span className="font-semibold text-amber-800">
                    Skipped ({invalidContacts.length}):
                  </span>{' '}
                  {invalidContacts
                    .slice(0, 6)
                    .map((i) => `${i.name} (${i.rawPhone})`)
                    .join(', ')}
                  {invalidContacts.length > 6 ? ` +${invalidContacts.length - 6} more` : ''}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {deliveryMode === 'web' ? (
        <>
          {/* STEP 2: Simple Message Box (No Preview, Auto Red-Flag Compliance) */}
          <section className="rounded-[12px] border border-slate-200/90 bg-white p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="wa-spintax-draft" className="text-[13.5px] font-bold text-[#131b2e]">
                Message
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMessageDraft((prev) => `${prev} {FirstName}`.trimStart())}
                  className="rounded-[6px] border border-slate-200 hover:bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 cursor-pointer"
                >
                  + {'{FirstName}'}
                </button>
                <button
                  type="button"
                  onClick={() => setMessageDraft((prev) => `${prev} {Hi|Hello|Hey}`.trimStart())}
                  className="rounded-[6px] border border-slate-200 hover:bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 cursor-pointer"
                >
                  + {'{Hi|Hello|Hey}'}
                </button>
              </div>
            </div>

            <textarea
              id="wa-spintax-draft"
              value={messageDraft}
              onChange={(e) => setMessageDraft(e.target.value)}
              rows={4}
              maxLength={2000}
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[13.5px] leading-[1.55] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />

            <p className="text-[11.5px] text-slate-500">
              <code className="font-mono">{'{FirstName}'}</code> uses the candidate&apos;s name if available, otherwise defaults cleanly to <code className="font-mono">Hi,</code>.
            </p>

            {/* Red Flag Alert (shown automatically ONLY when a policy/quality issue is detected) */}
            {!autoCompliance.approved && (
              <div
                role="alert"
                className="rounded-[9px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Red Flag — Fix before sending</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {autoCompliance.violations.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* STEP 3: Pre-Send Bar (Open WhatsApp Web right before Send + Kill Switch) */}
          <section className="rounded-[12px] border border-slate-200/90 bg-white p-4 space-y-3">
            {!isAdmin && quietHoursActive && (
              <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>Quiet Hours (9 PM – 8:30 AM) active.</span>
                </div>
                <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quietHoursOverride}
                    onChange={(e) => setQuietHoursOverride(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-amber-400"
                  />
                  <span>Override</span>
                </label>
              </div>
            )}

            {!isAdmin && batchCooldownSec > 0 && (
              <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12.5px] font-semibold text-amber-900 flex items-center gap-2 tabular-nums">
                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Safety pause (15/15 sent): {formatClockSeconds(batchCooldownSec)} remaining.</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-[12px] text-slate-500 tabular-nums">
                {isAdmin ? (
                  <span>
                    Sent today: <strong className="text-[#131b2e]">{dailyQuota.sentCount}</strong>
                  </span>
                ) : (
                  <>
                    <span>
                      Today: <strong className="text-[#131b2e]">{dailyQuota.sentCount}/{clampDailyCap(dailyCap)}</strong>
                    </span>
                    <span>·</span>
                    <span>Batch: {batchSentCount}/{BATCH_CAP}</span>
                    <label className="inline-flex items-center gap-1">
                      <span>· Cap:</span>
                      <input
                        type="number"
                        min={1}
                        max={DAILY_CAP_HARD_MAX}
                        value={dailyCap}
                        onChange={(e) => setDailyCap(clampDailyCap(Number(e.target.value)))}
                        className="w-12 rounded-[6px] border border-slate-200 px-1.5 py-0.5 text-[12px] font-semibold text-[#131b2e]"
                      />
                    </label>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenWhatsAppWebLogin}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-[12.5px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
                >
                  {whatsappWindowOpened ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
                  )}
                  <span>Open WhatsApp Web</span>
                </button>

                {!sessionActive ? (
                  <button
                    type="button"
                    disabled={!sendEligibility.allowed}
                    onClick={() => void handleStartPacedSend()}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-45 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Send ({checkedValidContacts.length})</span>
                  </button>
                ) : (
                  <span className="text-[12.5px] font-semibold text-emerald-700 tabular-nums px-1">
                    {sessionCursor + 1} / {sessionQueueIds.length}
                  </span>
                )}

                {sessionActive && (
                  <button
                    type="button"
                    onClick={handleKillSwitch}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-rose-600 hover:bg-rose-700 px-3.5 py-2 text-[12.5px] font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <OctagonAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}
              </div>
            </div>

            {/* Active Candidate Step */}
            {sessionActive && activeCandidate && (
              <div className="rounded-[10px] border border-[#2859c5]/30 bg-[#f6f9ff] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[14px] font-bold text-[#131b2e]">
                    {activeCandidate.name}
                  </p>
                  <p className="text-[12px] font-mono text-slate-600 tabular-nums">
                    +{activeCandidate.normalizedPhone}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={perSendCooldownSec > 0 || batchCooldownSec > 0}
                    onClick={handleOpenCurrentInWhatsApp}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {perSendCooldownSec > 0 ? `Wait ${perSendCooldownSec}s` : 'Send Next'}
                    </span>
                  </button>

                  {perSendCooldownSec === 0 && (
                    <a
                      href={activeDeepLink}
                      target={WHATSAPP_WINDOW_NAME}
                      rel="noopener noreferrer"
                      className="text-[12px] font-medium text-[#2859c5] hover:underline"
                    >
                      wa.me
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>
        </>
      ) : !cloudStatus?.configured ? (
        <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#131b2e]">
                <Cloud className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                <h2 className="text-[16.5px] font-bold">WhatsApp Business API Integration</h2>
              </div>
              <p className="text-[13px] leading-[1.55] text-slate-600">
                To use the official WhatsApp Business API integration, you must have an active, officially registered WhatsApp Business Platform account with Meta.
              </p>
            </div>

            {isCheckingCloudStatus && (
              <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0 mt-1" aria-hidden="true" />
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12.5px] leading-[1.55]">
            <div className="rounded-[10px] border border-slate-200 bg-slate-50/70 p-3.5 space-y-1">
              <p className="font-bold text-[#131b2e]">Already have an API account?</p>
              <p className="text-slate-600">
                Enter your Phone Number ID, WABA ID, Permanent Access Token and App Secret under{' '}
                <strong>Link API Keys</strong> to connect your account with this ATS.
              </p>
            </div>

            <div className="rounded-[10px] border border-slate-200 bg-slate-50/70 p-3.5 space-y-1">
              <p className="font-bold text-[#131b2e]">Don&apos;t have an API account?</p>
              <p className="text-slate-600">
                You can use the <strong>WhatsApp Web</strong> feature to communicate with candidates directly without API integration.
              </p>
            </div>

            <div className="rounded-[10px] border border-slate-200 bg-slate-50/70 p-3.5 space-y-1">
              <p className="font-bold text-[#131b2e]">Interested in getting an official API account?</p>
              <p className="text-slate-600">
                Explore the{' '}
                <a
                  href="https://business.whatsapp.com/products/business-platform"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#2859c5] hover:underline"
                >
                  WhatsApp Business Platform
                </a>{' '}
                and its registration process.
              </p>
            </div>
          </div>

          <div className="pt-1 space-y-2">
            <p className="text-[12px] font-semibold text-slate-500">
              Choose an option below to continue.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setDeliveryMode('web')}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-[13px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-[#2859c5]" aria-hidden="true" />
                <span>Switch to WhatsApp Web</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setLinkError(null);
                  setLinkKeysModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                <span>Link API Keys</span>
              </button>

              <a
                href="https://business.whatsapp.com/products/business-platform"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-[13px] font-semibold text-[#2859c5] whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
                <span>Explore WhatsApp API</span>
              </a>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* OFFICIAL WHATSAPP API MODE (Connected) */}
          <section className="rounded-[12px] border border-slate-200/90 bg-white p-4 space-y-4">
            {/* Compact Status Bar */}
            <div className="rounded-[9px] border border-emerald-200 bg-emerald-50/70 text-emerald-950 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <div className="flex items-center gap-2 font-medium">
                <Cloud className="w-4 h-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>
                  Connected ({cloudStatus.displayPhoneNumber || cloudStatus.phoneNumberIdPreview}
                  {cloudStatus.verifiedName ? ` · ${cloudStatus.verifiedName}` : ''})
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLinkError(null);
                    setLinkKeysModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-[7px] border border-emerald-200 bg-white hover:bg-emerald-50 px-2.5 py-1 text-[12px] font-semibold text-emerald-800 cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" aria-hidden="true" />
                  <span>Link API Keys</span>
                </button>

                {cloudStatus.userLinked && (
                  <button
                    type="button"
                    disabled={isUnlinkingKeys}
                    onClick={() => void handleUnlinkApiKeys()}
                    className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 px-2.5 py-1 text-[12px] font-semibold text-slate-600 cursor-pointer"
                  >
                    <Unlink className="w-3 h-3" aria-hidden="true" />
                    <span>Unlink</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isCheckingCloudStatus}
                  onClick={() => void refreshCloudStatus()}
                  aria-label="Refresh API status"
                  className="rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 p-1.5 text-slate-600 cursor-pointer"
                >
                  {isCheckingCloudStatus ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Template vs Session Text Toggle */}
            <div className="inline-flex rounded-[8px] border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setOfficialMsgType('template')}
                className={`rounded-[6px] px-3 py-1 text-[12px] font-semibold cursor-pointer ${
                  officialMsgType === 'template'
                    ? 'bg-white text-[#2859c5] shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Approved Template
              </button>
              <button
                type="button"
                onClick={() => setOfficialMsgType('text')}
                className={`rounded-[6px] px-3 py-1 text-[12px] font-semibold cursor-pointer ${
                  officialMsgType === 'text'
                    ? 'bg-white text-[#2859c5] shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                24h Session Message
              </button>
            </div>

            {officialMsgType === 'template' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="flex-1 min-w-[180px]">
                    <label htmlFor="wa-tpl-name" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Template Name
                    </label>
                    <input
                      id="wa-tpl-name"
                      type="text"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder="e.g. hello_world"
                      className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="w-28">
                    <label htmlFor="wa-tpl-lang" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Language
                    </label>
                    <input
                      id="wa-tpl-lang"
                      type="text"
                      value={templateLangCode}
                      onChange={(e) => setTemplateLangCode(e.target.value)}
                      placeholder="en_US"
                      className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                    />
                  </div>
                  {cloudStatus?.wabaConfigured && (
                    <button
                      type="button"
                      disabled={isLoadingTemplates}
                      onClick={() => void handleLoadApprovedTemplates()}
                      className="inline-flex items-center gap-1 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12px] font-semibold text-[#2859c5] cursor-pointer"
                    >
                      {isLoadingTemplates ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Load Templates</span>
                    </button>
                  )}
                </div>

                {cloudTemplates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {cloudTemplates.map((tpl) => (
                      <button
                        key={`${tpl.name}-${tpl.language}`}
                        type="button"
                        onClick={() => handleSelectApprovedTemplate(tpl)}
                        className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] font-mono cursor-pointer ${
                          templateName === tpl.name && templateLangCode === tpl.language
                            ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {tpl.name} ({tpl.language})
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-slate-700">
                      Template Variables (optional)
                    </span>
                    {templateBodyParams.length < 6 && (
                      <button
                        type="button"
                        onClick={() => setTemplateBodyParams((prev) => [...prev, ''])}
                        className="inline-flex items-center gap-1 rounded-[6px] border border-slate-200 hover:bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        <span>Add Variable</span>
                      </button>
                    )}
                  </div>

                  {templateBodyParams.map((paramVal, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-[11.5px] font-mono text-slate-500 w-9">
                        {`{{${idx + 1}}}`}
                      </span>
                      <input
                        type="text"
                        value={paramVal}
                        onChange={(e) => {
                          const next = [...templateBodyParams];
                          next[idx] = e.target.value;
                          setTemplateBodyParams(next);
                        }}
                        placeholder="{FirstName} or Role Name"
                        className="flex-1 rounded-[7px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-[12.5px] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label={`Remove variable ${idx + 1}`}
                        onClick={() =>
                          setTemplateBodyParams((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded-[6px] border border-slate-200 hover:bg-rose-50 hover:text-rose-700 p-1.5 text-slate-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="wa-api-text-draft" className="text-[12.5px] font-semibold text-slate-700">
                    Message
                  </label>
                  <button
                    type="button"
                    onClick={() => setMessageDraft((prev) => `${prev} {FirstName}`.trimStart())}
                    className="rounded-[6px] border border-slate-200 hover:bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 cursor-pointer"
                  >
                    + {'{FirstName}'}
                  </button>
                </div>
                <textarea
                  id="wa-api-text-draft"
                  value={messageDraft}
                  onChange={(e) => setMessageDraft(e.target.value)}
                  rows={4}
                  maxLength={4096}
                  className="w-full rounded-[9px] border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[13.5px] leading-[1.55] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            {/* Automatic Red Flag Alert */}
            {!autoCompliance.approved && (
              <div
                role="alert"
                className="rounded-[9px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Red Flag — Fix before sending</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {autoCompliance.violations.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Official API Action Bar */}
          <section className="rounded-[12px] border border-slate-200/90 bg-white p-4 space-y-3">
            {!isAdmin && quietHoursActive && (
              <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                <span>Quiet Hours (9 PM – 8:30 AM) active.</span>
                <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quietHoursOverride}
                    onChange={(e) => setQuietHoursOverride(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-amber-400"
                  />
                  <span>Override</span>
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[12px] text-slate-600">
                <span>Gap:</span>
                <select
                  value={apiPacingMs}
                  disabled={isApiDispatching}
                  onChange={(e) => setApiPacingMs(Number(e.target.value))}
                  className="rounded-[6px] border border-slate-200 bg-white px-2 py-1 text-[12px] font-semibold text-[#131b2e]"
                >
                  <option value={500}>0.5s</option>
                  <option value={1200}>1.2s</option>
                  <option value={2500}>2.5s</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                {!isApiDispatching ? (
                  <button
                    type="button"
                    disabled={!officialApiSendReady.allowed}
                    onClick={() => setConfirmApiSendOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Send All ({checkedValidContacts.length})</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-emerald-700 tabular-nums">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>
                      {apiDispatchProgress.done}/{apiDispatchProgress.total}
                    </span>
                  </span>
                )}

                {isApiDispatching && (
                  <button
                    type="button"
                    onClick={handleKillApiDispatch}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-rose-600 hover:bg-rose-700 px-3.5 py-2 text-[12.5px] font-bold text-white cursor-pointer"
                  >
                    <OctagonAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}
              </div>
            </div>

            {apiDispatchRecords.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-bold text-[#131b2e]">
                    Delivery Log ({apiDispatchRecords.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadDispatchCsv}
                    className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1 text-[11.5px] font-semibold text-slate-700 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>

                <div className="overflow-x-auto max-h-[220px] overflow-y-auto rounded-[9px] border border-slate-200">
                  <table className="w-full text-left border-collapse">
                    <tbody className="divide-y divide-slate-100 text-[12px]">
                      {apiDispatchRecords.map((rec) => (
                        <tr key={rec.candidateId}>
                          <td className="py-2 pl-3 pr-2 font-semibold text-[#131b2e]">{rec.name}</td>
                          <td className="py-2 px-2 font-mono text-slate-600 tabular-nums">+{rec.phone}</td>
                          <td className="py-2 px-2 font-semibold">
                            <span
                              className={
                                rec.status === 'sent'
                                  ? 'text-emerald-700'
                                  : rec.status === 'failed'
                                    ? 'text-rose-700'
                                    : rec.status === 'stopped'
                                      ? 'text-amber-700'
                                      : rec.status === 'sending'
                                        ? 'text-[#2859c5]'
                                        : 'text-slate-500'
                              }
                            >
                              {rec.status}
                            </span>
                          </td>
                          <td className="py-2 pl-2 pr-3 text-slate-500 font-mono text-[11px]">
                            {rec.messageId || rec.detail || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {props.onNavigateModule && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12.5px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
            <span>Need bulk phone contact export without timers?</span>
          </span>
          <button
            type="button"
            onClick={() => props.onNavigateModule?.('mobile-contacts-sync')}
            className="font-semibold text-[#2859c5] hover:underline cursor-pointer"
          >
            Mobile Contact Sync →
          </button>
        </div>
      )}

      {/* Confirm Modal for Official WhatsApp API */}
      {confirmApiSendOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-api-confirm-title"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-[420px] rounded-[12px] border border-slate-200 bg-white p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 id="wa-api-confirm-title" className="text-[16px] font-bold text-[#131b2e]">
                Send via Official API?
              </h3>
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setConfirmApiSendOpen(false)}
                className="rounded-[6px] p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-[9px] border border-slate-200 bg-slate-50 p-3 text-[13px] text-slate-700 space-y-1">
              <p>
                <strong>Candidates:</strong> {checkedValidContacts.length}
              </p>
              <p>
                <strong>Type:</strong>{' '}
                {officialMsgType === 'template'
                  ? `${templateName} (${templateLangCode})`
                  : '24h Session Message'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmApiSendOpen(false)}
                className="rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-[12.5px] font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleStartOfficialApiDispatch()}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 text-[12.5px] font-semibold text-white cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Confirm &amp; Send</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Link WhatsApp Business API Keys Modal */}
      {linkKeysModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-link-keys-title"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleLinkApiKeys(e)}
            className="w-full max-w-[460px] rounded-[12px] border border-slate-200 bg-white p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5">
              <div>
                <h3 id="wa-link-keys-title" className="text-[16px] font-bold text-[#131b2e]">
                  Link API Keys
                </h3>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Connect your Meta WhatsApp Business Platform account. Credentials are encrypted on the server for your session only.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setLinkKeysModalOpen(false)}
                className="rounded-[6px] p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {linkError && (
              <div
                role="alert"
                className="rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] font-medium text-rose-700"
              >
                {linkError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label htmlFor="wa-link-phone-id" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Phone Number ID
                </label>
                <input
                  id="wa-link-phone-id"
                  type="text"
                  required
                  value={linkPhoneNumberId}
                  onChange={(e) => setLinkPhoneNumberId(e.target.value)}
                  placeholder="e.g. 123456789012345"
                  className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="wa-link-waba-id" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  WABA ID (WhatsApp Business Account ID)
                </label>
                <input
                  id="wa-link-waba-id"
                  type="text"
                  required
                  value={linkWabaId}
                  onChange={(e) => setLinkWabaId(e.target.value)}
                  placeholder="e.g. 987654321098765"
                  className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="wa-link-token" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Permanent Access Token
                </label>
                <input
                  id="wa-link-token"
                  type="password"
                  required
                  autoComplete="off"
                  value={linkAccessToken}
                  onChange={(e) => setLinkAccessToken(e.target.value)}
                  placeholder="EAA..."
                  className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="wa-link-secret" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  App Secret
                </label>
                <input
                  id="wa-link-secret"
                  type="password"
                  required
                  autoComplete="off"
                  value={linkAppSecret}
                  onChange={(e) => setLinkAppSecret(e.target.value)}
                  placeholder="Meta App Secret"
                  className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <a
                href="https://business.whatsapp.com/products/business-platform"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[12px] font-medium text-[#2859c5] hover:underline"
              >
                Need an account?
              </a>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLinkKeysModalOpen(false)}
                  className="rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-[12.5px] font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLinkingKeys}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-4 py-1.5 text-[12.5px] font-semibold text-white cursor-pointer"
                >
                  {isLinkingKeys ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isLinkingKeys ? 'Verifying…' : 'Verify & Connect'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
