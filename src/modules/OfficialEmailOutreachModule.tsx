import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Loader2,
  Mail,
  Paperclip,
  Play,
  RotateCcw,
  Save,
  Send,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildMailLaunchUrl,
  DEFAULT_EMAIL_TEMPLATES,
  deduplicateAndNormalizeEmailEntries,
  generateEmailDispatchCsv,
  OFFICIAL_MAIL_WINDOW_NAME,
  parseEmailCandidatesFromText,
  personalizeEmailContent,
  repairAndNormalizeEmail,
  SAMPLE_EMAIL_CANDIDATE_TEXT,
  validateEmailLaunchQuality,
  type EmailCandidate,
  type EmailDispatchRecord,
  type EmailTemplateItem,
  type InvalidEmailEntry,
  type MailClientMode,
} from '../lib/emailOutreachCore';
import type { ModuleViewProps } from './types';

const STORAGE_TEMPLATES_KEY = 'rp_email_outreach_templates_v1';
const STORAGE_CLIENT_KEY = 'rp_email_outreach_client_v1';
const STORAGE_DRAFT_TEXT_KEY = 'rp_email_outreach_candidates_v1';

interface UploadedFileEmailRecord {
  id: string;
  rawEmail: string;
  nameHint: string;
  source: string;
}

function readCustomTemplates(): EmailTemplateItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_TEMPLATES_KEY);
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

function readStoredMailClient(): MailClientMode {
  try {
    const raw = localStorage.getItem(STORAGE_CLIENT_KEY);
    if (raw === 'outlook_web' || raw === 'gmail_web' || raw === 'outlook_desktop') {
      return raw;
    }
  } catch {
    // Ignore storage error
  }
  return 'outlook_web';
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

const MAIL_CLIENT_OPTIONS: Array<{ id: MailClientMode; label: string }> = [
  { id: 'outlook_web', label: 'Outlook Web' },
  { id: 'gmail_web', label: 'Gmail Web' },
  { id: 'outlook_desktop', label: 'Outlook Desktop' },
];

export function OfficialEmailOutreachModule(_props: Partial<ModuleViewProps>) {
  // Header client preference
  const [mailClient, setMailClient] = useState<MailClientMode>(() => readStoredMailClient());

  // Step 1: Message & Template Stack
  const [customTemplates, setCustomTemplates] = useState<EmailTemplateItem[]>(() =>
    readCustomTemplates()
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
      return sessionStorage.getItem(STORAGE_DRAFT_TEXT_KEY) || '';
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

  // Step 3 & Post-Step-3 Dispatch State
  const [runRecords, setRunRecords] = useState<EmailDispatchRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [lastOpenedIdx, setLastOpenedIdx] = useState<number | null>(null);
  const [qualityError, setQualityError] = useState<string | null>(null);
  const [smtpNotice, setSmtpNotice] = useState<string | null>(null);
  const [isAutoStepping, setIsAutoStepping] = useState(false);
  const [copiedBodyIdx, setCopiedBodyIdx] = useState<number | null>(null);

  const composeWindowRef = useRef<Window | null>(null);
  const autoStepAbortRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CLIENT_KEY, mailClient);
    } catch {
      // Ignore storage error
    }
  }, [mailClient]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATES_KEY, JSON.stringify(customTemplates));
    } catch {
      // Ignore storage error
    }
  }, [customTemplates]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_DRAFT_TEXT_KEY, rawCandidatesText);
    } catch {
      // Ignore storage error
    }
  }, [rawCandidatesText]);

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
    // Preserve total duplicate and auto-repair counts including within pasted text itself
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
    setImportError(null);
    setQualityError(null);
    setShowInvalidReview(false);
    setInvalidDraftEdits({});
    setUploadedFileRows([]);
    setRawCandidatesText(SAMPLE_EMAIL_CANDIDATE_TEXT);
    // Reset active dispatch run cleanly when loading a new list
    setRunRecords([]);
    setNextCursor(null);
    setLastOpenedIdx(null);
  };

  const handleClearCandidates = () => {
    setRawCandidatesText('');
    setUploadedFileRows([]);
    setImportError(null);
    setShowInvalidReview(false);
    setInvalidDraftEdits({});
    setRunRecords([]);
    setNextCursor(null);
    setLastOpenedIdx(null);
    setQualityError(null);
  };

  const applyInvalidEmailEdit = useCallback(
    (inv: InvalidEmailEntry, replacementRaw: string) => {
      const nextVal = replacementRaw.trim();
      const targetLower = inv.rawEmail.trim().toLowerCase();

      // Update inside rawCandidatesText if present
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

      // Also update inside uploadedFileRows if present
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

  // Helper to launch single 1-by-1 To: compose window
  const launchIndividualCompose = (
    candidate: EmailCandidate,
    client: MailClientMode
  ): { subjectRendered: string; bodyRendered: string; url: string } => {
    const { subject: subjectRendered, body: bodyRendered } = personalizeEmailContent(
      subject,
      body,
      candidate.firstName
    );
    const url = buildMailLaunchUrl({
      client,
      toEmail: candidate.email,
      subject: subjectRendered,
      body: bodyRendered,
    });

    if (client === 'outlook_desktop') {
      const a = document.createElement('a');
      a.href = url;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else {
      try {
        const win = window.open(url, OFFICIAL_MAIL_WINDOW_NAME);
        if (win) {
          composeWindowRef.current = win;
          win.focus?.();
        }
      } catch {
        // Re-open anchor remains accessible in card below Step 3
      }
    }

    return { subjectRendered, bodyRendered, url };
  };

  const handlePrimarySendAction = () => {
    setQualityError(null);
    setSmtpNotice(null);

    // Case 1: Completed run -> Start Over
    if (nextCursor !== null && nextCursor >= runRecords.length && runRecords.length > 0) {
      setRunRecords([]);
      setNextCursor(null);
      setLastOpenedIdx(null);
      return;
    }

    // Quality Gate Check (silent unless triggered)
    const activeCount = runRecords.length > 0 ? runRecords.length : validCandidates.length;
    const gate = validateEmailLaunchQuality({
      validCandidatesCount: activeCount,
      subject,
      body,
    });
    if (!gate.ok) {
      setQualityError(gate.reason || 'Please resolve validation errors before sending.');
      return;
    }

    // Case 2: Start new 1-by-1 run
    if (nextCursor === null || runRecords.length === 0) {
      const initialQueue: EmailDispatchRecord[] = validCandidates.map((c) => ({
        candidate: c,
        status: 'queued',
      }));
      const first = initialQueue[0];
      const { subjectRendered, bodyRendered } = launchIndividualCompose(first.candidate, mailClient);
      const sentAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      initialQueue[0] = {
        ...first,
        status: 'sent',
        sentAt,
        clientUsed: mailClient,
        subjectRendered,
        bodyRendered,
      };

      setRunRecords(initialQueue);
      setLastOpenedIdx(0);
      setNextCursor(1);
      return;
    }

    // Case 3: Open Next candidate in active queue
    const idx = nextCursor;
    const target = runRecords[idx];
    if (!target) return;

    const { subjectRendered, bodyRendered } = launchIndividualCompose(target.candidate, mailClient);
    const sentAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    setRunRecords((prev) =>
      prev.map((rec, i) =>
        i === idx
          ? {
              ...rec,
              status: 'sent',
              sentAt,
              clientUsed: mailClient,
              subjectRendered,
              bodyRendered,
            }
          : rec
      )
    );
    setLastOpenedIdx(idx);
    setNextCursor(idx + 1);
  };

  const handleSkipCurrent = () => {
    if (nextCursor === null || nextCursor >= runRecords.length) return;
    const idx = nextCursor;
    setRunRecords((prev) =>
      prev.map((rec, i) =>
        i === idx
          ? {
              ...rec,
              status: 'skipped',
              sentAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            }
          : rec
      )
    );
    setNextCursor(idx + 1);
  };

  const handleAutoStepSmtp = async () => {
    setQualityError(null);
    setSmtpNotice(null);

    const targets = runRecords.length > 0 ? runRecords : validCandidates.map((c) => ({ candidate: c, status: 'queued' as const }));
    const gate = validateEmailLaunchQuality({
      validCandidatesCount: targets.length,
      subject,
      body,
    });
    if (!gate.ok) {
      setQualityError(gate.reason || 'Fix subject, body, or candidates before sending.');
      return;
    }

    try {
      const statusRes = await fetch('/api/email-outreach/smtp-status');
      const statusData = (await statusRes.json()) as { configured?: boolean; fromEmail?: string };
      if (!statusData.configured) {
        setSmtpNotice(
          'Backend SMTP relay is not configured in this workspace (SMTP_HOST, SMTP_USER, SMTP_PASS). Zero-IT mode is active by default — click Start 1-by-1 Send to launch directly in Outlook Web, Gmail Web, or Outlook Desktop.'
        );
        return;
      }
    } catch {
      setSmtpNotice(
        'Could not reach backend SMTP status endpoint. Use Start 1-by-1 Send for immediate Zero-IT browser delivery.'
      );
      return;
    }

    setIsAutoStepping(true);
    autoStepAbortRef.current = false;

    const attachmentPayload = jdAttachment
      ? {
          filename: jdAttachment.name,
          contentBase64: await readFileAsBase64(jdAttachment),
          contentType: jdAttachment.type || 'application/octet-stream',
        }
      : undefined;

    const working = [...targets];
    setRunRecords(working);

    for (let i = 0; i < working.length; i += 1) {
      if (autoStepAbortRef.current) break;
      if (working[i].status === 'sent' || working[i].status === 'skipped') continue;

      const { subject: subjRendered, body: bodyRendered } = personalizeEmailContent(
        subject,
        body,
        working[i].candidate.firstName
      );

      try {
        const res = await fetch('/api/email-outreach/send-one', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: working[i].candidate.email,
            subject: subjRendered,
            body: bodyRendered,
            attachment: attachmentPayload,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

        if (res.ok && data.ok) {
          working[i] = {
            ...working[i],
            status: 'sent',
            sentAt: nowStr,
            clientUsed: 'smtp_relay',
            subjectRendered: subjRendered,
            bodyRendered,
          };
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
      } catch {
        working[i] = {
          ...working[i],
          status: 'failed',
          clientUsed: 'smtp_relay',
          error: 'Network error during SMTP relay send',
        };
      }

      setRunRecords([...working]);
      setLastOpenedIdx(i);
      setNextCursor(i + 1);
    }

    setIsAutoStepping(false);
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
    autoStepAbortRef.current = true;
    setIsAutoStepping(false);
    setRunRecords([]);
    setNextCursor(null);
    setLastOpenedIdx(null);
    setQualityError(null);
    setSmtpNotice(null);
  };

  const isRunActive = nextCursor !== null && nextCursor < runRecords.length;
  const isRunCompleted = nextCursor !== null && runRecords.length > 0 && nextCursor >= runRecords.length;

  const primaryCtaLabel = useMemo(() => {
    if (isRunCompleted) {
      return `All ${runRecords.length} Sent · Start Over`;
    }
    if (isRunActive && nextCursor !== null) {
      const nextCand = runRecords[nextCursor]?.candidate;
      const displayName =
        nextCand?.firstName || nextCand?.fullName || nextCand?.email.split('@')[0] || 'Next';
      return `Open Next (#${nextCursor + 1} of ${runRecords.length} · ${displayName})`;
    }
    if (validCandidates.length > 0) {
      return `Start 1-by-1 Send (${validCandidates.length} ${validCandidates.length === 1 ? 'Candidate' : 'Candidates'})`;
    }
    return 'Start 1-by-1 Send';
  }, [isRunCompleted, isRunActive, nextCursor, runRecords, validCandidates.length]);

  const lastOpenedRecord =
    lastOpenedIdx !== null && runRecords[lastOpenedIdx] ? runRecords[lastOpenedIdx] : null;

  const summaryQuietLine = useMemo(() => {
    if (!rawCandidatesText.trim() && uploadedFileRows.length === 0) {
      return 'Paste candidate names and emails above, or upload Excel, CSV, or resume files.';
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

  return (
    <div className="bg-slate-50 min-h-[calc(100vh-64px)] -mx-5 sm:-mx-8 -my-6 py-10">
      <div className="max-w-3xl mx-auto px-6 space-y-8">
        {/* MINIMAL HEADER */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Official Email Outreach
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Send personalized 1-by-1 role invites from your official Outlook or Gmail without IT setup.
            </p>
          </div>

          {/* Mail Client Pill Selector */}
          <div
            role="group"
            aria-label="Default mail client"
            className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 shadow-xs self-start sm:self-auto shrink-0"
          >
            {MAIL_CLIENT_OPTIONS.map((opt) => {
              const active = mailClient === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMailClient(opt.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
                onChange={(e) => handleSelectTemplate(e.target.value)}
                className="flex-1 min-w-[220px] rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 focus:border-slate-400 focus:outline-none cursor-pointer"
              >
                {allTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.isCustom ? `${tpl.name} (Saved)` : tpl.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowSaveTemplateInput((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2.5 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Save className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span>Save Current</span>
              </button>

              {selectedTemplateObj?.isCustom && (
                <button
                  type="button"
                  onClick={() => handleDeleteCustomTemplate(selectedTemplateObj.id)}
                  title="Delete saved template"
                  aria-label="Delete saved template"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 p-2.5 text-slate-500 cursor-pointer transition-colors"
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
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              placeholder="Opportunity: Senior AI / Software Engineer Role"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
            />
          </div>

          {/* Message Body */}
          <div className="space-y-1.5">
            <label htmlFor="email-body-textarea" className="block text-sm font-medium text-slate-700">
              Message Body
            </label>
            <textarea
              id="email-body-textarea"
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              rows={7}
              placeholder="Hello {CandidateName},&#10;&#10;Write your personalized role invitation..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none resize-y"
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
                onClick={() => jdFileInputRef.current?.click()}
                className="w-full rounded-xl border border-dashed border-slate-300 hover:border-slate-400 bg-slate-50/60 hover:bg-slate-50 py-3 px-4 flex items-center justify-center gap-2 text-sm font-medium text-slate-600 cursor-pointer transition-colors"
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
                  onClick={() => setJdAttachment(null)}
                  aria-label="Remove JD attachment"
                  className="rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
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
              disabled={isImportingFiles}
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
              disabled={isImportingFiles}
              onClick={() => resumeInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              <FileUp className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Import Resumes</span>
            </button>

            <button
              type="button"
              onClick={handleLoadSample}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3.5 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Load Sample</span>
            </button>

            {(rawCandidatesText || uploadedFileRows.length > 0) && (
              <button
                type="button"
                onClick={handleClearCandidates}
                className="ml-auto inline-flex items-center gap-1 rounded-xl py-2 px-3 text-sm font-medium text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                <span>Clear</span>
              </button>
            )}
          </div>

          {/* Paste Area */}
          <div className="space-y-2">
            <label htmlFor="email-candidates-paste" className="sr-only">
              Candidate names and emails
            </label>
            <textarea
              id="email-candidates-paste"
              value={rawCandidatesText}
              onChange={(e) => {
                setRawCandidatesText(e.target.value);
                if (qualityError) setQualityError(null);
              }}
              rows={6}
              placeholder="Paste Name, Email · Name <email@domain.com> · Excel tab rows · or raw emails&#10;Karthik Menon, karthik.menon@gmail.com&#10;Priya Nair <priya.nair@outlook.com>"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none resize-y"
            />

            {/* Single Quiet Summary Line */}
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

        {/* STEP 3 · SEND 1-BY-1 (CLEAN ACTION CARD) */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-semibold tabular-nums shrink-0">
              3
            </span>
            <h2 className="text-base font-semibold text-slate-900">
              Send 1-by-1
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={isAutoStepping}
              onClick={handlePrimarySendAction}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 py-3 px-5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              {isRunActive ? (
                <Send className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{primaryCtaLabel}</span>
            </button>

            {isRunActive && (
              <button
                type="button"
                disabled={isAutoStepping}
                onClick={handleSkipCurrent}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-3 px-4 text-sm font-medium text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
              >
                <SkipForward className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <span>Skip Current</span>
              </button>
            )}

            <button
              type="button"
              disabled={isAutoStepping}
              onClick={() => void handleAutoStepSmtp()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 py-3 px-4 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap transition-colors"
            >
              {isAutoStepping ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Mail className="w-4 h-4 text-slate-500" aria-hidden="true" />
              )}
              <span>{isAutoStepping ? 'Sending via Relay…' : 'Auto-Step Mode (SMTP / Relay)'}</span>
            </button>
          </div>
        </section>

        {/* QUALITY GATE ALERT OR SMTP NOTICE (STRICTLY BELOW STEP 3) */}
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
              <p className="font-semibold">SMTP Relay Not Configured</p>
              <p className="mt-0.5 text-amber-800">{smtpNotice}</p>
            </div>
          </div>
        )}

        {/* PROGRESS & DISPATCH LOG (STRICTLY BELOW STEP 3, ONLY AFTER SEND STARTS) */}
        {runRecords.length > 0 && (
          <div className="mt-8 space-y-6">
            {/* Current / Last Opened Card */}
            {lastOpenedRecord && lastOpenedIdx !== null && (
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Last Opened Recipient
                    </p>
                    <p className="mt-1 text-base font-semibold text-slate-900">
                      #{lastOpenedIdx + 1} ·{' '}
                      {lastOpenedRecord.candidate.fullName ||
                        lastOpenedRecord.candidate.firstName ||
                        'Candidate'}{' '}
                      ·{' '}
                      <span className="font-mono text-sm font-normal text-slate-600">
                        {lastOpenedRecord.candidate.email}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const text =
                          lastOpenedRecord.bodyRendered ||
                          personalizeEmailContent(
                            subject,
                            body,
                            lastOpenedRecord.candidate.firstName
                          ).body;
                        void navigator.clipboard?.writeText(text);
                        setCopiedBodyIdx(lastOpenedIdx);
                        window.setTimeout(() => setCopiedBodyIdx(null), 1800);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3.5 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      {copiedBodyIdx === lastOpenedIdx ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      )}
                      <span>{copiedBodyIdx === lastOpenedIdx ? 'Copied' : 'Copy Body'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        launchIndividualCompose(lastOpenedRecord.candidate, mailClient)
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3.5 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      <span>Re-open</span>
                    </button>
                  </div>
                </div>

                {jdAttachment && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs font-medium text-amber-900 flex items-center gap-2">
                    <Paperclip className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>
                      Remember to attach{' '}
                      <strong className="font-semibold">{jdAttachment.name}</strong> in the compose window.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Clean 1-by-1 Progress List */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900">
                  1-by-1 Dispatch Progress
                </h3>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {runRecords.filter((r) => r.status === 'sent').length} / {runRecords.length} sent
                </span>
              </div>

              <ul className="divide-y divide-slate-100">
                {runRecords.map((rec, idx) => {
                  const isUpNext = isRunActive && idx === nextCursor;
                  const labelName =
                    rec.candidate.fullName ||
                    rec.candidate.firstName ||
                    rec.candidate.email.split('@')[0];

                  return (
                    <li
                      key={rec.candidate.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-slate-900">{labelName}</span>
                        <span className="text-slate-300 mx-2">·</span>
                        <span className="font-mono text-xs text-slate-600">
                          {rec.candidate.email}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 tabular-nums text-xs">
                        {rec.status === 'sent' && (
                          <span className="font-semibold text-emerald-700">
                            Sent {idx + 1}/{runRecords.length}
                            {rec.sentAt ? ` · ${rec.sentAt}` : ''}
                          </span>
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
                          <span
                            className={`font-medium ${
                              isUpNext ? 'text-slate-900 font-semibold' : 'text-slate-400'
                            }`}
                          >
                            {isUpNext ? `Up Next ${idx + 1}/${runRecords.length}` : 'Queued'}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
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
                  onClick={handleResetBatch}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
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
  );
}
