import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Loader2,
  LogOut,
  OctagonX,
  Paperclip,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_EMAIL_TEMPLATES,
  deduplicateAndNormalizeEmailEntries,
  generateEmailDispatchCsv,
  GmailSendAuthError,
  parseEmailCandidatesFromText,
  personalizeEmailContent,
  repairAndNormalizeEmail,
  SAMPLE_EMAIL_CANDIDATE_TEXT,
  sendSingleEmailViaGmailApi,
  validateEmailLaunchQuality,
  type EmailCandidate,
  type EmailDispatchRecord,
  type EmailMimeAttachment,
  type EmailTemplateItem,
  type InvalidEmailEntry,
  type MailClientMode,
} from '../lib/emailOutreachCore';
import { auth } from '../lib/firebase';
import {
  clearCachedGmailAccessToken,
  disconnectGmailSend,
  getCachedGmailAccessToken,
  getCachedGmailAccount,
  initGmailSendAuth,
  mapGmailAuthError,
  signInWithGmailSend,
  signInWithGmailSendViaFirebase,
  syncGmailSessionWithAtsUser,
  type GmailSenderAccount,
} from '../lib/gmailSendAuth';
import type { ModuleViewProps } from './types';

const STORAGE_TEMPLATES_PREFIX = 'rp_email_outreach_templates_v1';
const STORAGE_CLIENT_PREFIX = 'rp_email_outreach_client_v3';
const STORAGE_ACCOUNT_TYPE_PREFIX = 'rp_email_outreach_acct_type_v1';
const STORAGE_DRAFT_TEXT_PREFIX = 'rp_email_outreach_candidates_v1';
const STORAGE_SETUP_DONE_PREFIX = 'rp_email_outreach_setup_done_v1';

type SenderAccountType = 'personal' | 'official';

function readStoredAccountType(storageKey: string): SenderAccountType {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === 'personal' || raw === 'official') return raw;
  } catch {
    // Ignore storage error
  }
  return 'official';
}

function readSetupDone(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

interface UploadedFileEmailRecord {
  id: string;
  rawEmail: string;
  nameHint: string;
  source: string;
}

function readCustomTemplates(storageKey: string): EmailTemplateItem[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is EmailTemplateItem =>
          typeof t === 'object' &&
          t !== null &&
          typeof (t as EmailTemplateItem).id === 'string' &&
          typeof (t as EmailTemplateItem).name === 'string' &&
          typeof (t as EmailTemplateItem).subject === 'string' &&
          typeof (t as EmailTemplateItem).body === 'string'
      )
      .map((t) => ({ ...t, isCustom: true }));
  } catch {
    return [];
  }
}

function readStoredMailClient(storageKey: string): MailClientMode {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === 'gmail_auto' || raw === 'smtp_auto') {
      return raw;
    }
  } catch {
    // Ignore storage error
  }
  return 'gmail_auto';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read attachment file.'));
    reader.readAsDataURL(file);
  });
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

const MAIL_CLIENT_OPTIONS: Array<{ id: MailClientMode; label: string }> = [
  { id: 'gmail_auto', label: 'Gmail' },
  { id: 'smtp_auto', label: 'Outlook' },
];

export function OfficialEmailOutreachModule(_props: Partial<ModuleViewProps>) {
  // Active ATS login user (strictly separate from the Gmail / Outlook sender account)
  const [atsUid, setAtsUid] = useState<string>(() => auth.currentUser?.uid || 'anon');
  const [atsEmail, setAtsEmail] = useState<string>(() => auth.currentUser?.email || '');

  const templatesStorageKey = `${STORAGE_TEMPLATES_PREFIX}_${atsUid}`;
  const clientStorageKey = `${STORAGE_CLIENT_PREFIX}_${atsUid}`;
  const accountTypeStorageKey = `${STORAGE_ACCOUNT_TYPE_PREFIX}_${atsUid}`;
  const draftStorageKey = `${STORAGE_DRAFT_TEXT_PREFIX}_${atsUid}`;
  const setupDoneStorageKey = `${STORAGE_SETUP_DONE_PREFIX}_${atsUid}`;

  // Header client preference & Personal/Official sender type
  const [mailClient, setMailClient] = useState<MailClientMode>(() =>
    readStoredMailClient(`${STORAGE_CLIENT_PREFIX}_${auth.currentUser?.uid || 'anon'}`)
  );
  const [senderAccountType, setSenderAccountType] = useState<SenderAccountType>(() =>
    readStoredAccountType(`${STORAGE_ACCOUNT_TYPE_PREFIX}_${auth.currentUser?.uid || 'anon'}`)
  );
  const [firstTimeSetupOpen, setFirstTimeSetupOpen] = useState<boolean>(
    () => !readSetupDone(`${STORAGE_SETUP_DONE_PREFIX}_${auth.currentUser?.uid || 'anon'}`)
  );
  const [manualModalTab, setManualModalTab] = useState<'gmail' | 'outlook' | null>(null);

  // Step 1: Message & Template Stack
  const [customTemplates, setCustomTemplates] = useState<EmailTemplateItem[]>(() =>
    readCustomTemplates(`${STORAGE_TEMPLATES_PREFIX}_${auth.currentUser?.uid || 'anon'}`)
  );
  const allTemplates = useMemo(
    () => [...DEFAULT_EMAIL_TEMPLATES, ...customTemplates],
    [customTemplates]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    DEFAULT_EMAIL_TEMPLATES[0].id
  );
  const [subject, setSubject] = useState<string>(DEFAULT_EMAIL_TEMPLATES[0].subject);
  const [body, setBody] = useState<string>(DEFAULT_EMAIL_TEMPLATES[0].body);

  const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [jdAttachment, setJdAttachment] = useState<File | null>(null);
  const jdFileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Candidate List (Auto-clean & Deduplicate)
  const [rawCandidatesText, setRawCandidatesText] = useState<string>(() => {
    try {
      return sessionStorage.getItem(`${STORAGE_DRAFT_TEXT_PREFIX}_${auth.currentUser?.uid || 'anon'}`) || '';
    } catch {
      return '';
    }
  });
  const [uploadedFileRows, setUploadedFileRows] = useState<UploadedFileEmailRecord[]>([]);
  const [isImportingFiles, setIsImportingFiles] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [showInvalidReview, setShowInvalidReview] = useState(false);
  const [invalidDraftEdits, setInvalidDraftEdits] = useState<Record<string, string>>({});
  const [copiedSkipped, setCopiedSkipped] = useState(false);

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);

  // Gmail OAuth Auth State (strictly in-memory access token, bound to ATS user UID)
  const [gmailUser, setGmailUser] = useState<GmailSenderAccount | null>(() => getCachedGmailAccount());
  const [gmailToken, setGmailToken] = useState<string | null>(() => getCachedGmailAccessToken());
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);
  const [gmailAuthError, setGmailAuthError] = useState<string | null>(null);

  // Outlook / SMTP Per-User Link & Dispatch State (session token kept strictly in JS memory)
  const [runRecords, setRunRecords] = useState<EmailDispatchRecord[]>([]);
  const [qualityError, setQualityError] = useState<string | null>(null);
  const [smtpNotice, setSmtpNotice] = useState<string | null>(null);
  const [killSwitchNotice, setKillSwitchNotice] = useState<string | null>(null);
  const [isCheckingRelay, setIsCheckingRelay] = useState(false);
  const [isAutoSending, setIsAutoSending] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [smtpFromEmail, setSmtpFromEmail] = useState<string>('');
  const [smtpSessionToken, setSmtpSessionToken] = useState<string | null>(null);
  const [outlookConnected, setOutlookConnected] = useState(false);
  const [outlookSource, setOutlookSource] = useState<'user_linked' | 'session_token' | 'owner_env' | 'none'>('none');
  const [linkedOutlookType, setLinkedOutlookType] = useState<SenderAccountType>('official');
  const [smtpProvider, setSmtpProvider] = useState<string>('auto');
  const [outlookEmailInput, setOutlookEmailInput] = useState('');
  const [outlookPasswordInput, setOutlookPasswordInput] = useState('');
  const [outlookCustomUsername, setOutlookCustomUsername] = useState('');
  const [outlookCustomHost, setOutlookCustomHost] = useState('');
  const [outlookCustomPort, setOutlookCustomPort] = useState('587');
  const [replyToEmail, setReplyToEmail] = useState('');
  const [showOutlookAdvanced, setShowOutlookAdvanced] = useState(false);
  const [isLinkingOutlook, setIsLinkingOutlook] = useState(false);
  const [outlookLinkError, setOutlookLinkError] = useState<string | null>(null);

  const killSwitchRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);
  const dispatchSectionRef = useRef<HTMLDivElement | null>(null);

  const scrollToDispatchFeedback = useCallback(() => {
    window.requestAnimationFrame(() => {
      dispatchSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  // Keep ATS user isolation airtight: if ATS login switches to another person, wipe prior Gmail/Outlook sender & draft state
  useEffect(() => {
    const unsubscribeAts = onAuthStateChanged(auth, (user) => {
      const nextUid = user?.uid || 'anon';
      const nextEmail = user?.email || '';
      setAtsEmail(nextEmail);
      setAtsUid((prevUid) => {
        if (prevUid !== nextUid) {
          void syncGmailSessionWithAtsUser(user?.uid ?? null);
          setGmailUser(null);
          setGmailToken(null);
          setOutlookConnected(false);
          setOutlookSource('none');
          setSmtpFromEmail('');
          setSmtpSessionToken(null);
          setOutlookEmailInput('');
          setOutlookPasswordInput('');
          setOutlookCustomUsername('');
          setOutlookLinkError(null);
          setUploadedFileRows([]);
          setRunRecords([]);
          setCustomTemplates(readCustomTemplates(`${STORAGE_TEMPLATES_PREFIX}_${nextUid}`));
          setMailClient(readStoredMailClient(`${STORAGE_CLIENT_PREFIX}_${nextUid}`));
          setSenderAccountType(readStoredAccountType(`${STORAGE_ACCOUNT_TYPE_PREFIX}_${nextUid}`));
          setFirstTimeSetupOpen(!readSetupDone(`${STORAGE_SETUP_DONE_PREFIX}_${nextUid}`));
          try {
            setRawCandidatesText(
              sessionStorage.getItem(`${STORAGE_DRAFT_TEXT_PREFIX}_${nextUid}`) || ''
            );
          } catch {
            setRawCandidatesText('');
          }
        }
        return nextUid;
      });
    });
    return unsubscribeAts;
  }, []);

  const handleCompleteFirstTimeSetup = (choice: 'gmail' | 'outlook' | 'both') => {
    try {
      localStorage.setItem(setupDoneStorageKey, '1');
    } catch {
      // Ignore storage error
    }
    setMailClient(choice === 'outlook' ? 'smtp_auto' : 'gmail_auto');
    setSmtpNotice(null);
    setQualityError(null);
    setFirstTimeSetupOpen(false);
  };

  useEffect(() => {
    const unsubscribe = initGmailSendAuth(
      (account, token) => {
        setGmailUser(account);
        setGmailToken(token);
      },
      () => {
        setGmailUser(null);
        setGmailToken(null);
      },
      atsUid === 'anon' ? null : atsUid
    );
    return unsubscribe;
  }, [atsUid]);

  const refreshOutlookStatus = useCallback(async () => {
    if (atsUid === 'anon') {
      setOutlookConnected(false);
      setOutlookSource('none');
      setSmtpFromEmail('');
      return;
    }
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return;
      const res = await fetch('/api/email-outreach/smtp-status', {
        headers: {
          Authorization: `Bearer ${idToken}`,
          ...(smtpSessionToken ? { 'x-smtp-session': smtpSessionToken } : {}),
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured?: boolean;
        source?: 'user_linked' | 'session_token' | 'owner_env' | 'none';
        fromEmail?: string;
        accountType?: SenderAccountType;
      };
      if (data.configured && data.fromEmail) {
        setOutlookConnected(true);
        setOutlookSource(data.source || 'user_linked');
        setSmtpFromEmail(data.fromEmail);
        setLinkedOutlookType(data.accountType === 'personal' ? 'personal' : 'official');
      } else {
        setOutlookConnected(false);
        setOutlookSource('none');
        setSmtpFromEmail('');
      }
    } catch {
      // Ignore transient status fetch failure
    }
  }, [atsUid, smtpSessionToken]);

  useEffect(() => {
    if (mailClient === 'smtp_auto') {
      void refreshOutlookStatus();
    }
  }, [mailClient, refreshOutlookStatus]);

  useEffect(() => {
    try {
      localStorage.setItem(clientStorageKey, mailClient);
    } catch {
      // Ignore storage error
    }
  }, [clientStorageKey, mailClient]);

  useEffect(() => {
    try {
      localStorage.setItem(accountTypeStorageKey, senderAccountType);
    } catch {
      // Ignore storage error
    }
  }, [accountTypeStorageKey, senderAccountType]);

  useEffect(() => {
    try {
      localStorage.setItem(templatesStorageKey, JSON.stringify(customTemplates));
    } catch {
      // Ignore storage error
    }
  }, [templatesStorageKey, customTemplates]);

  useEffect(() => {
    try {
      sessionStorage.setItem(draftStorageKey, rawCandidatesText);
    } catch {
      // Ignore storage error
    }
  }, [draftStorageKey, rawCandidatesText]);

  // Combine pasted text + uploaded Excel/CSV/Resume entries and deduplicate silently
  const parsedBatch = useMemo(() => {
    const pastedResult = parseEmailCandidatesFromText(rawCandidatesText, 'Pasted List');
    const combinedEntries = [
      ...pastedResult.validCandidates.map((c) => ({
        rawEmail: c.email,
        nameHint: c.fullName,
        source: c.source,
      })),
      ...pastedResult.invalidEntries.map((inv) => ({
        rawEmail: inv.rawEmail,
        nameHint: inv.nameHint,
        lineIndex: inv.lineIndex,
        source: 'Pasted List',
      })),
      ...uploadedFileRows.map((u, idx) => ({
        rawEmail: u.rawEmail,
        nameHint: u.nameHint,
        lineIndex: 10000 + idx,
        source: u.source,
      })),
    ];

    const normalized = deduplicateAndNormalizeEmailEntries(combinedEntries);
    return {
      ...normalized,
      duplicateCount: pastedResult.duplicateCount + normalized.duplicateCount,
      repairedCount: pastedResult.repairedCount + normalized.repairedCount,
    };
  }, [rawCandidatesText, uploadedFileRows]);

  const validCandidates = parsedBatch.validCandidates;
  const invalidEntries = parsedBatch.invalidEntries;

  // Step 1 Template handlers
  const handleSelectTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const tpl = allTemplates.find((t) => t.id === templateId);
    if (tpl) {
      setSubject(tpl.subject);
      setBody(tpl.body);
      setQualityError(null);
    }
  };

  const handleSaveCustomTemplate = () => {
    const trimmedName = newTemplateName.trim();
    if (!trimmedName) return;

    const newTpl: EmailTemplateItem = {
      id: `custom-${Date.now()}`,
      name: trimmedName,
      subject,
      body,
      isCustom: true,
    };

    setCustomTemplates((prev) => [...prev, newTpl]);
    setSelectedTemplateId(newTpl.id);
    setNewTemplateName('');
    setShowSaveTemplateInput(false);
  };

  const handleDeleteCustomTemplate = (id: string) => {
    setCustomTemplates((prev) => prev.filter((t) => t.id !== id));
    if (selectedTemplateId === id) {
      setSelectedTemplateId(DEFAULT_EMAIL_TEMPLATES[0].id);
      setSubject(DEFAULT_EMAIL_TEMPLATES[0].subject);
      setBody(DEFAULT_EMAIL_TEMPLATES[0].body);
    }
  };

  const selectedTemplateObj = allTemplates.find((t) => t.id === selectedTemplateId);

  // Step 2 File Import handler
  const handleUploadCandidateFiles = async (fileList: FileList | File[]) => {
    const selected = Array.from(fileList).slice(0, 50);
    if (selected.length === 0) return;

    setIsImportingFiles(true);
    setImportError(null);

    try {
      const formData = new FormData();
      for (const file of selected) {
        formData.append('files', file);
      }

      const res = await fetch('/api/email-outreach/parse-files', {
        method: 'POST',
        body: formData,
      });

      const payload = (await res.json()) as {
        data?: {
          validCandidates: EmailCandidate[];
          invalidEntries: InvalidEmailEntry[];
          skippedFiles: Array<{ filename: string; reason: string }>;
        };
        error?: string;
      };

      if (!res.ok || !payload.data) {
        setImportError(payload.error || 'Could not extract candidate emails from uploaded files.');
        return;
      }

      const newUploaded: UploadedFileEmailRecord[] = [
        ...payload.data.validCandidates.map((c, idx) => ({
          id: `up-v-${Date.now()}-${idx}`,
          rawEmail: c.email,
          nameHint: c.fullName,
          source: c.source,
        })),
        ...payload.data.invalidEntries.map((inv, idx) => ({
          id: `up-i-${Date.now()}-${idx}`,
          rawEmail: inv.rawEmail,
          nameHint: inv.nameHint,
          source: 'Uploaded File',
        })),
      ];

      if (newUploaded.length === 0 && payload.data.skippedFiles.length > 0) {
        setImportError(
          `No email addresses found in uploaded file(s) (${payload.data.skippedFiles[0].reason}).`
        );
      } else {
        setUploadedFileRows((prev) => [...prev, ...newUploaded]);
      }
    } catch {
      setImportError('Network error while extracting emails from uploaded files.');
    } finally {
      setIsImportingFiles(false);
    }
  };

  const handleLoadSample = () => {
    if (isAutoSending) return;
    setImportError(null);
    setQualityError(null);
    setKillSwitchNotice(null);
    setShowInvalidReview(false);
    setInvalidDraftEdits({});
    setUploadedFileRows([]);
    setRawCandidatesText(SAMPLE_EMAIL_CANDIDATE_TEXT);
    setRunRecords([]);
  };

  const handleClearCandidates = () => {
    if (isAutoSending) return;
    setRawCandidatesText('');
    setUploadedFileRows([]);
    setImportError(null);
    setShowInvalidReview(false);
    setInvalidDraftEdits({});
    setRunRecords([]);
    setQualityError(null);
    setKillSwitchNotice(null);
  };

  const applyInvalidEmailEdit = useCallback(
    (inv: InvalidEmailEntry, replacementRaw: string) => {
      const nextVal = replacementRaw.trim();
      const targetLower = inv.rawEmail.trim().toLowerCase();

      if (rawCandidatesText.toLowerCase().includes(targetLower)) {
        const updatedText = rawCandidatesText
          .split(/\r?\n/)
          .map((line) => {
            if (!line.toLowerCase().includes(targetLower)) return line;
            if (!nextVal) return '';
            const idx = line.toLowerCase().indexOf(targetLower);
            return `${line.slice(0, idx)}${nextVal}${line.slice(idx + targetLower.length)}`;
          })
          .filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''))
          .join('\n');
        setRawCandidatesText(updatedText);
      }

      setUploadedFileRows((prev) =>
        prev
          .map((u) => {
            if (u.rawEmail.trim().toLowerCase() !== targetLower) return u;
            if (!nextVal) return null;
            return { ...u, rawEmail: nextVal };
          })
          .filter((u): u is UploadedFileEmailRecord => u !== null)
      );

      setInvalidDraftEdits((prev) => {
        const copy = { ...prev };
        delete copy[inv.id];
        return copy;
      });
    },
    [rawCandidatesText]
  );

  // Auto-promote valid inline fix after brief idle pause
  useEffect(() => {
    const entries = Object.entries(invalidDraftEdits);
    if (entries.length === 0) return;

    const timers: number[] = [];
    for (const [invId, draftEmail] of entries) {
      const check = repairAndNormalizeEmail(draftEmail);
      if (check.valid) {
        const targetInv = invalidEntries.find((e) => e.id === invId);
        if (targetInv) {
          const t = window.setTimeout(() => {
            applyInvalidEmailEdit(targetInv, check.normalizedEmail);
          }, 700);
          timers.push(t);
        }
      }
    }

    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [invalidDraftEdits, invalidEntries, applyInvalidEmailEdit]);

  // Gmail OAuth Connect / Disconnect (bound to active ATS user, separate from ATS portal login)
  const handleConnectGmail = async (viaFirebaseFallback = false): Promise<string | null> => {
    setIsConnectingGmail(true);
    setGmailAuthError(null);
    try {
      const uidArg = atsUid === 'anon' ? null : atsUid;
      const { account, accessToken } = viaFirebaseFallback
        ? await signInWithGmailSendViaFirebase(uidArg)
        : await signInWithGmailSend(uidArg);
      setGmailUser(account);
      setGmailToken(accessToken);
      return accessToken;
    } catch (err) {
      setGmailAuthError(mapGmailAuthError(err));
      return null;
    } finally {
      setIsConnectingGmail(false);
    }
  };

  const handleDisconnectGmail = async () => {
    if (isAutoSending) return;
    await disconnectGmailSend();
    setGmailUser(null);
    setGmailToken(null);
    setGmailAuthError(null);
  };

  const handleConnectOutlook = async () => {
    if (isLinkingOutlook || isAutoSending) return;
    setOutlookLinkError(null);
    setSmtpNotice(null);

    const email = outlookEmailInput.trim();
    const password = outlookPasswordInput;
    if (!email || !email.includes('@')) {
      setOutlookLinkError('Enter a valid sender email address.');
      return;
    }
    if (!password.trim()) {
      setOutlookLinkError('Enter your Password or App Password.');
      return;
    }

    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) {
      setOutlookLinkError('Sign in to the portal first to link an Outlook / SMTP mailbox.');
      return;
    }

    setIsLinkingOutlook(true);
    try {
      const res = await fetch('/api/email-outreach/link-smtp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          accountType: senderAccountType,
          provider: smtpProvider !== 'auto' ? smtpProvider : undefined,
          email,
          username: showOutlookAdvanced && outlookCustomUsername.trim() ? outlookCustomUsername.trim() : undefined,
          password,
          host: showOutlookAdvanced && outlookCustomHost.trim() ? outlookCustomHost.trim() : undefined,
          port: showOutlookAdvanced && outlookCustomPort.trim() ? Number(outlookCustomPort.trim()) : undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        fromEmail?: string;
        accountType?: SenderAccountType;
        smtpSessionToken?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setOutlookLinkError(data.error || 'Could not verify SMTP login credentials.');
        return;
      }
      setOutlookPasswordInput('');
      setSmtpSessionToken(data.smtpSessionToken || null);
      setOutlookConnected(true);
      setOutlookSource('user_linked');
      setSmtpFromEmail(data.fromEmail || email);
      setLinkedOutlookType(data.accountType === 'personal' ? 'personal' : 'official');
      setShowOutlookAdvanced(false);
    } catch {
      setOutlookLinkError('Network error while connecting SMTP mailbox.');
    } finally {
      setIsLinkingOutlook(false);
    }
  };

  const handleDisconnectOutlook = async () => {
    if (isAutoSending || isLinkingOutlook) return;
    setOutlookLinkError(null);
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (idToken) {
      await fetch('/api/email-outreach/link-smtp', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      }).catch(() => undefined);
    }
    setSmtpSessionToken(null);
    setOutlookConnected(false);
    setOutlookSource('none');
    setSmtpFromEmail('');
    setOutlookPasswordInput('');
  };

  // Kill Switch: immediately aborts active request & halts batch queue
  const handleTriggerKillSwitch = () => {
    killSwitchRef.current = true;
    activeAbortRef.current?.abort();
  };

  // Automated Send Entry Point (validates & opens mandatory confirmation modal)
  const handleRequestAutomatedSend = async () => {
    if (isAutoSending || isCheckingRelay) return;
    setQualityError(null);
    setSmtpNotice(null);
    setOutlookLinkError(null);
    setKillSwitchNotice(null);
    setGmailAuthError(null);

    if (replyToEmail.trim()) {
      const replyCheck = repairAndNormalizeEmail(replyToEmail.trim());
      if (!replyCheck.valid) {
        setQualityError('Enter a valid Reply-To email address, or clear the Reply-To field.');
        scrollToDispatchFeedback();
        return;
      }
    }

    const targetsCount =
      runRecords.length > 0
        ? runRecords.filter((r) => r.status === 'queued' || r.status === 'stopped').length ||
          runRecords.length
        : validCandidates.length;

    const gate = validateEmailLaunchQuality({
      validCandidatesCount: targetsCount,
      subject,
      body,
    });
    if (!gate.ok) {
      setQualityError(gate.reason || 'Fix subject, body, or candidates before sending.');
      scrollToDispatchFeedback();
      return;
    }

    if (mailClient === 'gmail_auto') {
      const token = gmailToken || getCachedGmailAccessToken();
      if (!token) {
        const fresh = await handleConnectGmail();
        if (!fresh) return;
      }
      setConfirmModalOpen(true);
      return;
    }

    if (mailClient === 'smtp_auto') {
      setIsCheckingRelay(true);
      try {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (!idToken) {
          setSmtpNotice(
            'Sign in to your portal account first to connect Outlook / SMTP, or switch to Gmail above.'
          );
          scrollToDispatchFeedback();
          return;
        }
        const statusRes = await fetch('/api/email-outreach/smtp-status', {
          headers: {
            Authorization: `Bearer ${idToken}`,
            ...(smtpSessionToken ? { 'x-smtp-session': smtpSessionToken } : {}),
          },
          signal: AbortSignal.timeout(10_000),
        });
        const statusData = (await statusRes.json()) as {
          configured?: boolean;
          source?: 'user_linked' | 'session_token' | 'owner_env' | 'none';
          fromEmail?: string;
          accountType?: SenderAccountType;
        };
        if (!statusData.configured) {
          setOutlookConnected(false);
          setOutlookSource('none');
          setOutlookLinkError(
            'Connect your Outlook or company SMTP account above first, or switch to Gmail.'
          );
          return;
        }
        setOutlookConnected(true);
        setOutlookSource(statusData.source || 'user_linked');
        setLinkedOutlookType(statusData.accountType === 'personal' ? 'personal' : 'official');
        setSmtpFromEmail(statusData.fromEmail || 'SMTP');
        setConfirmModalOpen(true);
      } catch {
        setSmtpNotice(
          'Could not verify SMTP connection. Please reconnect your mailbox or switch to Gmail.'
        );
        scrollToDispatchFeedback();
      } finally {
        setIsCheckingRelay(false);
      }
    }
  };

  // Executes automated individual To: batch loop with Kill Switch support
  const handleConfirmAutomatedSend = async () => {
    setConfirmModalOpen(false);
    setQualityError(null);
    setSmtpNotice(null);
    setKillSwitchNotice(null);
    setGmailAuthError(null);

    const isFreshRun =
      runRecords.length === 0 ||
      runRecords.every((r) => r.status === 'sent' || r.status === 'skipped');

    const working: EmailDispatchRecord[] = isFreshRun
      ? validCandidates.map((c) => ({ candidate: c, status: 'queued' }))
      : runRecords.map((r) => (r.status === 'stopped' ? { ...r, status: 'queued' } : r));

    if (working.length === 0) return;

    const activeToken = gmailToken || getCachedGmailAccessToken() || '';
    if (mailClient === 'gmail_auto' && !activeToken) {
      setGmailToken(null);
      setGmailAuthError('Google authorization expired or missing. Please click Sign in with Google again.');
      return;
    }

    killSwitchRef.current = false;
    setIsAutoSending(true);
    setRunRecords([...working]);
    scrollToDispatchFeedback();

    let sentInRun = working.filter((r) => r.status === 'sent').length;
    let authFailed = false;

    try {
      let attachmentPayload: EmailMimeAttachment | undefined;
      if (jdAttachment) {
        try {
          attachmentPayload = {
            filename: jdAttachment.name,
            contentBase64: await readFileAsBase64(jdAttachment),
            contentType: jdAttachment.type || 'application/octet-stream',
          };
        } catch {
          setQualityError(
            `Could not read attached JD file "${jdAttachment.name}". Please re-attach it and try again.`
          );
          setRunRecords([]);
          scrollToDispatchFeedback();
          return;
        }
      }

      const { subject: subjRendered, body: bodyRendered } = personalizeEmailContent(subject, body);

    for (let i = 0; i < working.length; i += 1) {
      if (killSwitchRef.current) {
        break;
      }
      if (working[i].status === 'sent' || working[i].status === 'skipped') {
        continue;
      }

      working[i] = {
        ...working[i],
        status: 'sending',
      };
      setRunRecords([...working]);

      const controller = new AbortController();
      activeAbortRef.current = controller;

      const cleanReplyTo = replyToEmail.trim()
        ? repairAndNormalizeEmail(replyToEmail.trim()).normalizedEmail || undefined
        : undefined;

      try {
        if (mailClient === 'gmail_auto') {
          const res = await sendSingleEmailViaGmailApi({
            accessToken: activeToken,
            toEmail: working[i].candidate.email,
            subject: subjRendered,
            body: bodyRendered,
            replyTo: cleanReplyTo,
            attachment: attachmentPayload,
            signal: controller.signal,
          });
          const nowStr = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          working[i] = {
            ...working[i],
            status: 'sent',
            sentAt: nowStr,
            clientUsed: 'gmail_api',
            subjectRendered: subjRendered,
            bodyRendered,
            messageId: res.messageId,
          };
          sentInRun += 1;
        } else {
          const timeoutId = window.setTimeout(() => controller.abort(), 25_000);
          try {
            const idToken = await auth.currentUser?.getIdToken().catch(() => null);
            const res = await fetch('/api/email-outreach/send-one', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                ...(smtpSessionToken ? { 'x-smtp-session': smtpSessionToken } : {}),
              },
              body: JSON.stringify({
                to: working[i].candidate.email,
                subject: subjRendered,
                body: bodyRendered,
                replyTo: cleanReplyTo,
                attachment: attachmentPayload,
              }),
              signal: controller.signal,
            });
            const data = (await res.json()) as { ok?: boolean; messageId?: string; error?: string };
            const nowStr = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });

            if (res.ok && data.ok) {
              working[i] = {
                ...working[i],
                status: 'sent',
                sentAt: nowStr,
                clientUsed: 'smtp_relay',
                subjectRendered: subjRendered,
                bodyRendered,
                messageId: data.messageId,
              };
              sentInRun += 1;
            } else {
              working[i] = {
                ...working[i],
                status: 'failed',
                sentAt: nowStr,
                clientUsed: 'smtp_relay',
                subjectRendered: subjRendered,
                bodyRendered,
                error: data.error || 'Relay rejected email',
              };
            }
          } finally {
            window.clearTimeout(timeoutId);
          }
        }
      } catch (err) {
        if ((err instanceof DOMException && err.name === 'AbortError') && killSwitchRef.current) {
          working[i] = {
            ...working[i],
            status: 'stopped',
            clientUsed: mailClient === 'gmail_auto' ? 'gmail_api' : 'smtp_relay',
            error: 'Stopped by Kill Switch',
          };
          setRunRecords([...working]);
          break;
        }

        if (err instanceof DOMException && err.name === 'AbortError') {
          const nowStr = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          working[i] = {
            ...working[i],
            status: 'failed',
            sentAt: nowStr,
            clientUsed: mailClient === 'gmail_auto' ? 'gmail_api' : 'smtp_relay',
            subjectRendered: subjRendered,
            bodyRendered,
            error: 'Request timed out after 25s',
          };
        } else if (err instanceof GmailSendAuthError) {
          clearCachedGmailAccessToken();
          setGmailToken(null);
          setGmailAuthError(err.message);
          working[i] = {
            ...working[i],
            status: 'stopped',
            clientUsed: 'gmail_api',
            error: err.message,
          };
          authFailed = true;
          setRunRecords([...working]);
          break;
        } else {
          const nowStr = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          working[i] = {
            ...working[i],
            status: 'failed',
            sentAt: nowStr,
            clientUsed: mailClient === 'gmail_auto' ? 'gmail_api' : 'smtp_relay',
            subjectRendered: subjRendered,
            bodyRendered,
            error: err instanceof Error ? err.message : 'Failed to send email',
          };
        }
      }

      setRunRecords([...working]);

      // Brief pacing delay (350ms) between emails so Gmail rate stays healthy and Kill Switch responds smoothly
      if (i < working.length - 1 && !killSwitchRef.current) {
        await sleepInterruptible(350, controller.signal);
      }
    }

    if (killSwitchRef.current || authFailed) {
      let stoppedCount = 0;
      for (let j = 0; j < working.length; j += 1) {
        if (working[j].status === 'queued' || working[j].status === 'sending') {
          working[j] = {
            ...working[j],
            status: 'stopped',
          };
          stoppedCount += 1;
        } else if (working[j].status === 'stopped') {
          stoppedCount += 1;
        }
      }
      setRunRecords([...working]);
      if (killSwitchRef.current) {
        setKillSwitchNotice(
          `Kill Switch activated — halted sending after ${sentInRun} of ${working.length} emails (${stoppedCount} stopped).`
        );
      }
    }
    } catch (unexpectedErr) {
      setQualityError(
        unexpectedErr instanceof Error
          ? unexpectedErr.message
          : 'Unexpected error while running automated email batch.'
      );
      scrollToDispatchFeedback();
    } finally {
      activeAbortRef.current = null;
      setIsAutoSending(false);
    }
  };

  const handleDownloadDispatchCsv = () => {
    if (runRecords.length === 0) return;
    const csv = generateEmailDispatchCsv(runRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `email-outreach-dispatch-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleResetBatch = () => {
    killSwitchRef.current = true;
    activeAbortRef.current?.abort();
    setIsAutoSending(false);
    setRunRecords([]);
    setQualityError(null);
    setSmtpNotice(null);
    setKillSwitchNotice(null);
  };

  const sentCount = runRecords.filter((r) => r.status === 'sent').length;
  const stoppedCount = runRecords.filter((r) => r.status === 'stopped').length;
  const hasResumableStopped = !isAutoSending && stoppedCount > 0;
  const isAutoRunCompleted =
    !isAutoSending &&
    runRecords.length > 0 &&
    runRecords.every((r) => r.status === 'sent' || r.status === 'skipped' || r.status === 'failed');

  const summaryQuietLine = useMemo(() => {
    if (!rawCandidatesText.trim() && uploadedFileRows.length === 0) {
      return 'Paste candidate emails above, or upload Excel, CSV, or resume files.';
    }
    const parts: string[] = [
      `${validCandidates.length} unique ${validCandidates.length === 1 ? 'candidate' : 'candidates'} ready`,
    ];
    if (parsedBatch.duplicateCount > 0) {
      parts.push(
        `${parsedBatch.duplicateCount} ${parsedBatch.duplicateCount === 1 ? 'duplicate' : 'duplicates'} removed`
      );
    }
    if (parsedBatch.repairedCount > 0) {
      parts.push(`${parsedBatch.repairedCount} auto-repaired`);
    }
    return parts.join(' · ');
  }, [
    rawCandidatesText,
    uploadedFileRows.length,
    validCandidates.length,
    parsedBatch.duplicateCount,
    parsedBatch.repairedCount,
  ]);

  const pendingAutoTargetCount = useMemo(() => {
    if (hasResumableStopped) {
      return runRecords.filter((r) => r.status === 'queued' || r.status === 'stopped').length;
    }
    return validCandidates.length;
  }, [hasResumableStopped, runRecords, validCandidates.length]);

  return (
    <div className="bg-slate-50 min-h-[calc(100vh-64px)] -mx-5 sm:-mx-8 -my-6 py-10">
      <div className="max-w-3xl mx-auto px-6 space-y-8">
        {/* MINIMAL HEADER */}
        <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Email Outreach
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                <BookOpen className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <span>User Manual:</span>
              </span>
              <a
                href="#user-manual-gmail"
                onClick={(e) => {
                  e.preventDefault();
                  setManualModalTab('gmail');
                }}
                className="font-medium text-[#2859c5] hover:underline"
              >
                Gmail Setup Guide
              </a>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <a
                href="#user-manual-outlook"
                onClick={(e) => {
                  e.preventDefault();
                  setManualModalTab('outlook');
                }}
                className="font-medium text-[#2859c5] hover:underline"
              >
                Outlook Setup Guide
              </a>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <a
                href="#first-time-setup"
                onClick={(e) => {
                  e.preventDefault();
                  setFirstTimeSetupOpen(true);
                }}
                className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                First-Time Setup
              </a>
            </div>
          </div>

          {/* Mail Client Pill Selector */}
          <div
            role="group"
            aria-label="Mail delivery mode"
            className="inline-flex flex-wrap items-center rounded-xl border border-slate-200 bg-white p-1 shadow-xs self-start sm:self-auto shrink-0"
          >
            {MAIL_CLIENT_OPTIONS.map((opt) => {
              const active = mailClient === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isAutoSending}
                  onClick={() => {
                    setMailClient(opt.id);
                    setSmtpNotice(null);
                    setQualityError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </header>

        {/* STEP 1 · MESSAGE & TEMPLATE STACK */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-semibold tabular-nums shrink-0">
              1
            </span>
            <h2 className="text-base font-semibold text-slate-900">
              Message &amp; Template
            </h2>
          </div>

          {/* Saved Template Bar */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="email-template-select" className="sr-only">
                Choose Template
              </label>
              <select
                id="email-template-select"
                value={selectedTemplateId}
                disabled={isAutoSending}
                onChange={(e) => handleSelectTemplate(e.target.value)}
                className="flex-1 min-w-[220px] rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 focus:border-slate-400 focus:outline-none cursor-pointer disabled:opacity-60"
              >
                {allTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.isCustom ? `${tpl.name} (Saved)` : tpl.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={isAutoSending}
                onClick={() => setShowSaveTemplateInput((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2.5 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-60"
              >
                <Save className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span>Save Current</span>
              </button>

              {selectedTemplateObj?.isCustom && (
                <button
                  type="button"
                  disabled={isAutoSending}
                  onClick={() => handleDeleteCustomTemplate(selectedTemplateObj.id)}
                  title="Delete saved template"
                  aria-label="Delete saved template"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 p-2.5 text-slate-500 cursor-pointer transition-colors disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {showSaveTemplateInput && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustomTemplate();
                  }}
                  placeholder="Template name (e.g. Staff AI Screening)"
                  className="flex-1 min-w-[200px] rounded-xl border border-slate-200 bg-slate-50 py-2 px-3.5 text-sm text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newTemplateName.trim()}
                  onClick={handleSaveCustomTemplate}
                  className="rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-45 px-4 py-2 text-sm font-medium text-white cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSaveTemplateInput(false);
                    setNewTemplateName('');
                  }}
                  className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Subject Input */}
          <div className="space-y-1.5">
            <label htmlFor="email-subject-input" className="block text-sm font-medium text-slate-700">
              Subject
            </label>
            <input
              id="email-subject-input"
              type="text"
              disabled={isAutoSending}
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              placeholder="Opportunity: Senior AI / Software Engineer Role"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          {/* Message Body */}
          <div className="space-y-1.5">
            <label htmlFor="email-body-textarea" className="block text-sm font-medium text-slate-700">
              Message Body
            </label>
            <textarea
              id="email-body-textarea"
              disabled={isAutoSending}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              rows={7}
              placeholder="Hello,&#10;&#10;Write the exact message you want sent to every candidate..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none resize-y disabled:bg-slate-50"
            />
          </div>

          {/* JD Attachment Picker */}
          <div>
            <input
              ref={jdFileInputRef}
              type="file"
              accept=".pdf,.docx,.doc,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                if (f) setJdAttachment(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            {!jdAttachment ? (
              <button
                type="button"
                disabled={isAutoSending}
                onClick={() => jdFileInputRef.current?.click()}
                className="w-full rounded-xl border border-dashed border-slate-300 hover:border-slate-400 bg-slate-50/60 hover:bg-slate-50 py-3 px-4 flex items-center justify-center gap-2 text-sm font-medium text-slate-600 cursor-pointer transition-colors disabled:opacity-50"
              >
                <Paperclip className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span>Attach JD File (.pdf, .docx, .doc, .txt)</span>
              </button>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 px-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-900 truncate">
                    {jdAttachment.name}
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0">
                    {formatFileSize(jdAttachment.size)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isAutoSending}
                  onClick={() => setJdAttachment(null)}
                  aria-label="Remove JD attachment"
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer disabled:opacity-40"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </section>

        {/* STEP 2 · CANDIDATE LIST (AUTO-CLEAN & DEDUPLICATE) */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-semibold tabular-nums shrink-0">
              2
            </span>
            <h2 className="text-base font-semibold text-slate-900">
              Candidate List
            </h2>
          </div>

          {/* Clean Input Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={excelInputRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx"
              multiple
              onChange={(e) => {
                if (e.target.files?.length) void handleUploadCandidateFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={isImportingFiles || isAutoSending}
              onClick={() => excelInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              {isImportingFiles ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-500" aria-hidden="true" />
              ) : (
                <Upload className="w-4 h-4 text-slate-500" aria-hidden="true" />
              )}
              <span>Upload Excel / CSV</span>
            </button>

            <input
              ref={resumeInputRef}
              type="file"
              accept=".pdf,.docx,.txt"
              multiple
              onChange={(e) => {
                if (e.target.files?.length) void handleUploadCandidateFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={isImportingFiles || isAutoSending}
              onClick={() => resumeInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              <FileUp className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Import Resumes</span>
            </button>

            <button
              type="button"
              disabled={isAutoSending}
              onClick={handleLoadSample}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Load Sample</span>
            </button>

            {(rawCandidatesText || uploadedFileRows.length > 0) && (
              <button
                type="button"
                disabled={isAutoSending}
                onClick={handleClearCandidates}
                className="ml-auto inline-flex items-center gap-1 rounded-xl py-2 px-3 text-sm font-medium text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap disabled:opacity-40"
              >
                <span>Clear</span>
              </button>
            )}
          </div>

          {/* Paste Area */}
          <div className="space-y-2">
            <label htmlFor="email-candidates-paste" className="sr-only">
              Candidate emails
            </label>
            <textarea
              id="email-candidates-paste"
              disabled={isAutoSending}
              value={rawCandidatesText}
              onChange={(e) => {
                setRawCandidatesText(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              rows={6}
              placeholder="Paste emails, Name <email@domain.com>, or Excel rows&#10;karthik.menon@gmail.com&#10;priya.nair@outlook.com"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none resize-y disabled:bg-slate-50"
            />

            <p className="text-xs font-medium text-slate-600 tabular-nums">
              {summaryQuietLine}
            </p>
          </div>

          {importError && (
            <p className="text-xs font-medium text-rose-700">{importError}</p>
          )}

          {/* Collapsed & Optional Invalid Emails Accordion */}
          {invalidEntries.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-600 tabular-nums">
                  {invalidEntries.length}{' '}
                  {invalidEntries.length === 1 ? 'invalid email' : 'invalid emails'} skipped
                </span>
                <button
                  type="button"
                  onClick={() => setShowInvalidReview((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  <span>{showInvalidReview ? 'Hide' : 'Review'}</span>
                  {showInvalidReview ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              {showInvalidReview && (
                <div className="border-t border-slate-200 px-4 py-3 space-y-2.5 bg-white rounded-b-xl">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      Edit an invalid email inline to fix and promote it automatically.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const text = invalidEntries.map((i) => i.rawEmail).join('\n');
                        void navigator.clipboard?.writeText(text);
                        setCopiedSkipped(true);
                        window.setTimeout(() => setCopiedSkipped(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                    >
                      {copiedSkipped ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedSkipped ? 'Copied' : 'Copy Skipped'}</span>
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {invalidEntries.map((inv) => {
                      const val = invalidDraftEdits[inv.id] ?? inv.rawEmail;
                      return (
                        <div
                          key={inv.id}
                          className="py-2 flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            value={val}
                            onChange={(e) =>
                              setInvalidDraftEdits((prev) => ({
                                ...prev,
                                [inv.id]: e.target.value,
                              }))
                            }
                            onBlur={() => {
                              const check = repairAndNormalizeEmail(val);
                              if (check.valid) applyInvalidEmailEdit(inv, check.normalizedEmail);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const check = repairAndNormalizeEmail(val);
                                if (check.valid) applyInvalidEmailEdit(inv, check.normalizedEmail);
                              }
                            }}
                            aria-label={`Fix invalid email ${inv.rawEmail}`}
                            className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-slate-50 py-1.5 px-2.5 text-xs font-mono text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
                          />
                          <span className="text-xs text-amber-700">{inv.reason}</span>
                          <button
                            type="button"
                            onClick={() => applyInvalidEmailEdit(inv, '')}
                            title="Remove skipped row"
                            aria-label={`Remove ${inv.rawEmail}`}
                            className="rounded-lg p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* STEP 3 · CONNECT MAILBOX & SEND (CLEAN ACTION CARD + KILL SWITCH) */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-semibold tabular-nums shrink-0">
                3
              </span>
              <h2 className="text-base font-semibold text-slate-900">
                Send (Individual To:)
              </h2>
            </div>

            {/* Personal / Official Account Type Toggle */}
            <div
              role="group"
              aria-label="Account type"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5"
            >
              {(['personal', 'official'] as const).map((acctType) => {
                const active = senderAccountType === acctType;
                return (
                  <button
                    key={acctType}
                    type="button"
                    disabled={isAutoSending || isLinkingOutlook}
                    onClick={() => {
                      setSenderAccountType(acctType);
                      setOutlookLinkError(null);
                    }}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {acctType === 'personal' ? 'Personal' : 'Official'}
                  </button>
                );
              })}
            </div>
          </div>

          {mailClient === 'gmail_auto' && (
            <div className="space-y-4">
              {!gmailToken ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3">
                  <p className="text-xs sm:text-sm text-slate-600">
                    Connect your{' '}
                    <strong className="font-semibold text-slate-800">
                      {senderAccountType === 'personal' ? 'Personal Gmail' : 'Official Google Workspace Gmail'}
                    </strong>{' '}
                    to send from (kept separate from ATS login{atsEmail ? ` ${atsEmail}` : ''}).
                  </p>
                  <button
                    type="button"
                    disabled={isConnectingGmail || isAutoSending}
                    onClick={() => void handleConnectGmail()}
                    className="inline-flex items-center gap-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-800 shadow-xs transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <svg className="w-[16px] h-[16px]" viewBox="0 0 48 48" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                    <span>{isConnectingGmail ? 'Connecting Gmail…' : 'Sign in with Google'}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Sending from {senderAccountType === 'personal' ? 'Personal' : 'Official'} Gmail:{' '}
                    <strong className="font-semibold text-slate-800">
                      {gmailUser?.email || 'Connected Account'}
                    </strong>
                    {atsEmail && gmailUser?.email && gmailUser.email.toLowerCase() !== atsEmail.toLowerCase()
                      ? ` · ATS login (${atsEmail}) kept separate`
                      : ''}
                  </span>
                  <button
                    type="button"
                    disabled={isAutoSending}
                    onClick={() => void handleDisconnectGmail()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer disabled:opacity-40"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Switch Sender Email</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {isAutoSending ? (
                  <>
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center gap-2 rounded-xl bg-slate-900 opacity-85 py-3 px-5 text-sm font-semibold text-white whitespace-nowrap"
                    >
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>
                        Sending {sentCount}/{runRecords.length}…
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleTriggerKillSwitch}
                      className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-700 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors shadow-xs"
                    >
                      <OctagonX className="w-4 h-4" aria-hidden="true" />
                      <span>Kill Switch · Stop Now</span>
                    </button>
                  </>
                ) : isAutoRunCompleted ? (
                  <button
                    type="button"
                    onClick={handleResetBatch}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span>All {sentCount} Sent · Start New Batch</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isConnectingGmail}
                    onClick={() => void handleRequestAutomatedSend()}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {hasResumableStopped
                        ? `Resume Send (${pendingAutoTargetCount} Remaining)`
                        : pendingAutoTargetCount > 0
                          ? `Send (${pendingAutoTargetCount})`
                          : 'Send'}
                    </span>
                  </button>
                )}
              </div>

              {gmailAuthError && (
                <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-rose-700">
                  <span>{gmailAuthError}</span>
                  <button
                    type="button"
                    disabled={isConnectingGmail || isAutoSending}
                    onClick={() => void handleConnectGmail(true)}
                    className="underline font-semibold text-slate-800 hover:text-slate-950 cursor-pointer"
                  >
                    Retry via Firebase Popup
                  </button>
                </div>
              )}
            </div>
          )}

          {mailClient === 'smtp_auto' && (
            <div className="space-y-4">
              {outlookConnected && smtpFromEmail ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Verified &amp; sending from {linkedOutlookType === 'personal' ? 'Personal' : 'Official'} mailbox:{' '}
                    <strong className="font-semibold text-slate-800">{smtpFromEmail}</strong>
                    {outlookSource === 'owner_env' ? ' · Workspace Relay' : ''}
                  </span>
                  {outlookSource !== 'owner_env' && (
                    <button
                      type="button"
                      disabled={isAutoSending || isLinkingOutlook}
                      onClick={() => void handleDisconnectOutlook()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer disabled:opacity-40"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Switch Mailbox</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs sm:text-sm text-slate-700">
                      Connect your{' '}
                      <strong className="font-semibold text-slate-900">
                        {senderAccountType === 'personal'
                          ? 'Personal Outlook / Gmail / Yahoo'
                          : 'Official Outlook 365 / Company SMTP'}
                      </strong>{' '}
                      account.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowOutlookAdvanced((v) => !v)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      {showOutlookAdvanced ? 'Hide Server / Options' : 'Server / Port'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="email"
                      value={outlookEmailInput}
                      onChange={(e) => setOutlookEmailInput(e.target.value)}
                      placeholder={
                        senderAccountType === 'personal'
                          ? 'you@outlook.com'
                          : 'talent@yourcompany.com'
                      }
                      aria-label="Sender email address"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                    />
                    <input
                      type="password"
                      value={outlookPasswordInput}
                      onChange={(e) => setOutlookPasswordInput(e.target.value)}
                      placeholder="Password or App Password"
                      aria-label="SMTP password or app password"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                    />
                  </div>

                  {showOutlookAdvanced && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          value={smtpProvider}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSmtpProvider(val);
                            if (val === 'outlook_personal') {
                              setOutlookCustomHost('smtp-mail.outlook.com');
                              setOutlookCustomPort('587');
                            } else if (val === 'outlook_official') {
                              setOutlookCustomHost('smtp.office365.com');
                              setOutlookCustomPort('587');
                            } else if (val === 'gmail_smtp') {
                              setOutlookCustomHost('smtp.gmail.com');
                              setOutlookCustomPort('465');
                            } else if (val === 'zoho') {
                              setOutlookCustomHost('smtp.zoho.com');
                              setOutlookCustomPort('465');
                            } else if (val === 'yahoo') {
                              setOutlookCustomHost('smtp.mail.yahoo.com');
                              setOutlookCustomPort('465');
                            } else if (val === 'godaddy') {
                              setOutlookCustomHost('smtpout.secureserver.net');
                              setOutlookCustomPort('465');
                            } else if (val === 'hostinger') {
                              setOutlookCustomHost('smtp.hostinger.com');
                              setOutlookCustomPort('465');
                            }
                          }}
                          aria-label="SMTP provider preset"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
                        >
                          <option value="auto">Auto-detect Provider</option>
                          <option value="outlook_official">Outlook / Microsoft 365</option>
                          <option value="outlook_personal">Outlook Personal</option>
                          <option value="gmail_smtp">Gmail (App Password)</option>
                          <option value="zoho">Zoho Mail</option>
                          <option value="godaddy">GoDaddy Workspace</option>
                          <option value="hostinger">Hostinger Email</option>
                          <option value="yahoo">Yahoo Mail</option>
                          <option value="custom">Custom SMTP Server</option>
                        </select>
                        <input
                          type="text"
                          value={outlookCustomHost}
                          onChange={(e) => setOutlookCustomHost(e.target.value)}
                          placeholder={
                            senderAccountType === 'personal'
                              ? 'smtp-mail.outlook.com'
                              : 'smtp.office365.com'
                          }
                          aria-label="Custom SMTP host"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                        />
                        <input
                          type="number"
                          value={outlookCustomPort}
                          onChange={(e) => setOutlookCustomPort(e.target.value)}
                          placeholder="587"
                          aria-label="SMTP port"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={outlookCustomUsername}
                          onChange={(e) => setOutlookCustomUsername(e.target.value)}
                          placeholder="SMTP Login Username (optional if same as email)"
                          aria-label="SMTP login username"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                        />
                        <input
                          type="email"
                          value={replyToEmail}
                          onChange={(e) => setReplyToEmail(e.target.value)}
                          placeholder="Reply-To Email (optional)"
                          aria-label="Reply-To email"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Login verified live &amp; encrypted in memory. Use an App Password if MFA is enabled.
                    </span>
                    <button
                      type="button"
                      disabled={isLinkingOutlook || isAutoSending}
                      onClick={() => void handleConnectOutlook()}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-xs transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {isLinkingOutlook && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                      <span>{isLinkingOutlook ? 'Verifying…' : 'Connect & Verify'}</span>
                    </button>
                  </div>
                </div>
              )}

              {outlookLinkError && (
                <p className="text-xs font-medium text-rose-700">{outlookLinkError}</p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {isAutoSending ? (
                  <>
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center gap-2 rounded-xl bg-slate-900 opacity-85 py-3 px-5 text-sm font-semibold text-white whitespace-nowrap"
                    >
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Sending {sentCount}/{runRecords.length}…</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleTriggerKillSwitch}
                      className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-700 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors shadow-xs"
                    >
                      <OctagonX className="w-4 h-4" aria-hidden="true" />
                      <span>Kill Switch · Stop Now</span>
                    </button>
                  </>
                ) : isAutoRunCompleted ? (
                  <button
                    type="button"
                    onClick={handleResetBatch}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span>All {sentCount} Sent · Start New Batch</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isCheckingRelay || isLinkingOutlook}
                    onClick={() => void handleRequestAutomatedSend()}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {isCheckingRelay ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {isCheckingRelay
                        ? 'Checking Outlook…'
                        : hasResumableStopped
                          ? `Resume Send (${pendingAutoTargetCount} Remaining)`
                          : pendingAutoTargetCount > 0
                            ? `Send (${pendingAutoTargetCount})`
                            : 'Send'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        <div ref={dispatchSectionRef}>
        {/* QUALITY GATE / SMTP / KILL SWITCH ALERTS (STRICTLY BELOW STEP 3) */}
        {qualityError && (
          <div
            role="alert"
            className="mt-8 bg-white rounded-2xl border border-rose-200 shadow-xs p-5 flex items-start gap-3 text-sm text-rose-800"
          >
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Cannot launch outreach</p>
              <p className="mt-0.5 text-rose-700">{qualityError}</p>
            </div>
          </div>
        )}

        {smtpNotice && (
          <div
            role="status"
            className="mt-8 bg-white rounded-2xl border border-amber-200 shadow-xs p-5 flex items-start gap-3 text-sm text-amber-900"
          >
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Outlook Connection Required</p>
              <p className="mt-0.5 text-amber-800">{smtpNotice}</p>
              <a
                href="#user-manual-outlook"
                onClick={(e) => {
                  e.preventDefault();
                  setManualModalTab('outlook');
                }}
                className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-900 underline hover:text-amber-700"
              >
                <span>Open Outlook Setup Manual</span>
              </a>
            </div>
          </div>
        )}

        {killSwitchNotice && (
          <div
            role="status"
            className="mt-8 bg-white rounded-2xl border border-rose-200 shadow-xs p-5 flex items-start gap-3 text-sm text-rose-900"
          >
            <OctagonX className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Batch Stopped by Kill Switch</p>
              <p className="mt-0.5 text-rose-700">{killSwitchNotice}</p>
            </div>
          </div>
        )}

        {/* PROGRESS & DISPATCH LOG (STRICTLY BELOW STEP 3, ONLY AFTER SEND STARTS) */}
        {runRecords.length > 0 && (
          <div className="mt-8 space-y-6">
            {/* Live Dispatch Log */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Live Dispatch Log
                  </h3>
                  <p className="text-xs font-medium text-slate-500 tabular-nums mt-0.5">
                    {sentCount} / {runRecords.length} sent
                    {stoppedCount > 0 ? ` · ${stoppedCount} stopped` : ''}
                  </p>
                </div>

                {isAutoSending && (
                  <button
                    type="button"
                    onClick={handleTriggerKillSwitch}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 py-2 px-3.5 text-xs font-semibold text-white cursor-pointer transition-colors"
                  >
                    <OctagonX className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Kill Switch · Stop Now</span>
                  </button>
                )}
              </div>

              <ul className="divide-y divide-slate-100">
                {runRecords.map((rec, idx) => (
                  <li
                    key={rec.candidate.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-700">
                        {rec.candidate.email}
                      </span>
                      {rec.candidate.fullName && (
                        <span className="text-xs text-slate-400">
                          ({rec.candidate.fullName})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0 tabular-nums text-xs">
                      {rec.status === 'sending' && (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>Sending…</span>
                        </span>
                      )}
                      {rec.status === 'sent' && (
                        <span className="font-semibold text-emerald-700">
                          Sent {idx + 1}/{runRecords.length}
                          {rec.sentAt ? ` · ${rec.sentAt}` : ''}
                        </span>
                      )}
                      {rec.status === 'stopped' && (
                        <span className="font-semibold text-rose-700">Stopped</span>
                      )}
                      {rec.status === 'skipped' && (
                        <span className="font-medium text-slate-500">Skipped</span>
                      )}
                      {rec.status === 'failed' && (
                        <span className="font-semibold text-rose-700">
                          Failed{rec.error ? ` (${rec.error})` : ''}
                        </span>
                      )}
                      {rec.status === 'queued' && (
                        <span className="font-medium text-slate-400">Queued</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              {/* Footer Actions */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleDownloadDispatchCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-slate-500" aria-hidden="true" />
                  <span>Download Dispatch Report (.csv)</span>
                </button>

                <button
                  type="button"
                  disabled={isAutoSending}
                  onClick={handleResetBatch}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 py-2 px-3.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 text-slate-500" aria-hidden="true" />
                  <span>Reset Batch</span>
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>

      {/* MANDATORY CONFIRMATION DIALOG BEFORE SENDING AUTOMATED BATCH */}
      {confirmModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-email-batch-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-md w-full p-6 space-y-4">
            <h3 id="confirm-email-batch-title" className="text-base font-semibold text-slate-900">
              Send {pendingAutoTargetCount}{' '}
              {pendingAutoTargetCount === 1 ? 'Email' : 'Emails'}?
            </h3>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5 text-xs text-slate-700">
              <p>
                <span className="font-semibold text-slate-900">Sender:</span>{' '}
                {mailClient === 'gmail_auto'
                  ? `${senderAccountType === 'personal' ? 'Personal' : 'Official'} Gmail (${gmailUser?.email || 'Connected Account'})`
                  : `${linkedOutlookType === 'personal' ? 'Personal' : 'Official'} Outlook (${smtpFromEmail})`}
              </p>
              <p>
                <span className="font-semibold text-slate-900">Delivery:</span>{' '}
                {pendingAutoTargetCount} separate individual To: emails (never BCC)
              </p>
              <p className="truncate">
                <span className="font-semibold text-slate-900">Subject:</span> {subject.trim()}
              </p>
              {jdAttachment && (
                <p className="truncate">
                  <span className="font-semibold text-slate-900">Attachment:</span>{' '}
                  {jdAttachment.name}
                </p>
              )}
            </div>

            <p className="text-xs text-slate-500">
              Every candidate receives their own individual email automatically. You can hit{' '}
              <strong className="font-semibold text-rose-700">Kill Switch · Stop Now</strong>{' '}
              anytime after starting to stop remaining emails immediately.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAutomatedSend()}
                className="rounded-xl bg-slate-900 hover:bg-slate-800 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
              >
                Send Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FIRST-TIME SETUP CHOOSER MODAL (GMAIL / OUTLOOK / BOTH) */}
      {firstTimeSetupOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="first-time-setup-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-lg w-full p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="first-time-setup-title" className="text-base font-semibold text-slate-900">
                  First-Time Setup: Connect Your Email
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Choose Gmail or Outlook (Personal or Official). You can switch anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCompleteFirstTimeSetup('both')}
                aria-label="Close first-time setup"
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      1. Gmail — Personal or Official Workspace
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Connect your Personal Gmail or Official Google Workspace email via Google Sign-In and Send directly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCompleteFirstTimeSetup('gmail')}
                    className="rounded-xl bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0"
                  >
                    Use Gmail
                  </button>
                </div>
                <a
                  href="#user-manual-gmail"
                  onClick={(e) => {
                    e.preventDefault();
                    setManualModalTab('gmail');
                  }}
                  className="inline-block text-xs font-medium text-[#2859c5] hover:underline"
                >
                  Read Gmail Setup Manual →
                </a>
              </div>

              <div className="rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      2. Outlook — Personal or Official Microsoft 365
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Connect your Personal Outlook or Official company Microsoft 365 email in Step 3 and click Send.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCompleteFirstTimeSetup('outlook')}
                    className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 cursor-pointer shrink-0"
                  >
                    Use Outlook
                  </button>
                </div>
                <a
                  href="#user-manual-outlook"
                  onClick={(e) => {
                    e.preventDefault();
                    setManualModalTab('outlook');
                  }}
                  className="inline-block text-xs font-medium text-[#2859c5] hover:underline"
                >
                  Read Outlook Setup Manual →
                </a>
              </div>

              <div className="rounded-xl border border-slate-200 hover:border-slate-300 bg-white p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    3. I Use Both (Keep Both Open)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Switch freely between Gmail and Outlook (Personal or Official) anytime in the header.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCompleteFirstTimeSetup('both')}
                  className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-800 cursor-pointer shrink-0"
                >
                  Keep Both
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* USER MANUAL MODAL (GMAIL & OUTLOOK PERSONAL / OFFICIAL) */}
      {manualModalTab && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="email-user-manual-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-xl w-full max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-slate-700" aria-hidden="true" />
                <h3 id="email-user-manual-title" className="text-base font-semibold text-slate-900">
                  Email Outreach — User Manual
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setManualModalTab(null)}
                aria-label="Close user manual"
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="px-6 pt-4 flex items-center gap-2 border-b border-slate-100 pb-3">
              <button
                type="button"
                onClick={() => setManualModalTab('gmail')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  manualModalTab === 'gmail'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                Gmail (Personal / Official)
              </button>
              <button
                type="button"
                onClick={() => setManualModalTab('outlook')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  manualModalTab === 'outlook'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                Outlook (Personal / Official)
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-sm text-slate-700">
              {manualModalTab === 'gmail' ? (
                <>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs leading-relaxed">
                    <p className="font-semibold text-slate-900">
                      Connect Personal or Official Gmail &amp; Send
                    </p>
                    <ol className="list-decimal pl-4 space-y-1.5">
                      <li>
                        <strong>Separate from ATS Login:</strong> Your ATS login (e.g.{' '}
                        <span className="font-mono">{atsEmail || 'your-login@gmail.com'}</span>) is
                        only for accessing this portal. You can connect a completely different
                        Personal or Official Google Workspace Gmail address for candidate outreach.
                      </li>
                      <li>
                        <strong>One-Time Sign-In:</strong> Select <strong>Gmail</strong> in the
                        top-right switcher, choose <strong>Personal</strong> or{' '}
                        <strong>Official</strong>, and click <strong>Sign in with Google</strong>{' '}
                        in Step 3. Allow <em>Send email on your behalf</em>.
                      </li>
                      <li>
                        <strong>Switch Sender Anytime:</strong> Click{' '}
                        <strong>Switch Sender Email</strong> in Step 3 whenever you want to send
                        from another Gmail account. Logging out clears your token automatically.
                      </li>
                      <li>
                        <strong>Individual Delivery + Kill Switch:</strong> Paste or upload
                        candidates, optionally attach a JD (up to 3.5 MB), and click{' '}
                        <strong>Send</strong>. Every candidate gets an individual <code>To:</code>{' '}
                        email (never BCC). Hit <strong>Kill Switch · Stop Now</strong> anytime to
                        halt remaining emails immediately.
                      </li>
                    </ol>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <a
                      href="https://support.google.com/mail/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#2859c5] hover:underline"
                    >
                      <span>Official Google Gmail Help Center</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        handleCompleteFirstTimeSetup('gmail');
                        setManualModalTab(null);
                      }}
                      className="rounded-xl bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      Switch to Gmail
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs leading-relaxed">
                    <p className="font-semibold text-slate-900">
                      Connect Personal or Official Outlook &amp; Send
                    </p>
                    <ol className="list-decimal pl-4 space-y-1.5">
                      <li>
                        <strong>Choose Personal or Official:</strong> Select <strong>Outlook</strong>{' '}
                        in the top-right switcher, then pick <strong>Personal</strong> (
                        <code>smtp-mail.outlook.com</code>) or <strong>Official</strong> (
                        <code>smtp.office365.com</code> / Microsoft 365) in Step 3.
                      </li>
                      <li>
                        <strong>Connect Mailbox:</strong> Enter your Outlook email and Password (or
                        App Password if MFA / two-step verification is turned on) and click{' '}
                        <strong>Connect Outlook</strong>.
                      </li>
                      <li>
                        <strong>Microsoft 365 Official Accounts:</strong> If your company uses MFA
                        or blocks SMTP Auth by default, enable <em>Authenticated SMTP</em> in{' '}
                        <em>Microsoft 365 Admin Center → Users → Mail → Manage email apps</em> or
                        create an App Password.
                      </li>
                      <li>
                        <strong>Send Individually:</strong> Add candidates, optionally attach a JD,
                        and click <strong>Send</strong>. Every candidate gets an individual{' '}
                        <code>To:</code> email with live dispatch status and{' '}
                        <strong>Kill Switch · Stop Now</strong>.
                      </li>
                    </ol>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <a
                      href="https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#2859c5] hover:underline"
                    >
                      <span>Microsoft 365 Authenticated SMTP Guide</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        handleCompleteFirstTimeSetup('outlook');
                        setManualModalTab(null);
                      }}
                      className="rounded-xl bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      Switch to Outlook
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
