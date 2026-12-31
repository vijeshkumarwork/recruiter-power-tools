import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
} from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  Check,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { toFriendlyActionError } from '../lib/firestoreErrors';
import { buildBriefPdfDocument, triggerPreparedPdfDownload } from '../lib/simplifiedJdPdf';
import {
  computeBriefByteSize,
  consumeMonthlyPdfDownload,
  deleteSavedJdBrief,
  getMonthlyPdfUsage,
  getOldestBriefsToAutoDelete,
  listSavedJdBriefs,
  MAX_BRIEF_BYTES,
  MAX_FILE_NAME_LENGTH,
  MAX_PDF_DOWNLOADS_PER_MONTH,
  MAX_SAVED_BRIEFS,
  renameSavedJdBrief,
  saveJdBrief,
  suggestDefaultFileName,
  validateBriefSizeForSave,
  type MonthlyPdfUsage,
  type SavedJdBrief,
} from '../lib/simplifiedJdStorage';
import type { ModuleViewProps } from './types';

interface StageMeta {
  num: number;
  id: string;
  shortTitle: string;
  fullTitle: string;
}

const STAGES: readonly StageMeta[] = [
  { num: 1, id: 'stage-1', shortTitle: 'Simplified JD', fullTitle: 'Stage 1: Simplified JD' },
  { num: 2, id: 'stage-2', shortTitle: 'Recruiter Notes', fullTitle: 'Stage 2: Recruiter Notes on JD' },
  { num: 3, id: 'stage-3', shortTitle: 'Target Companies', fullTitle: 'Stage 3: Domain Focus & Target Companies' },
  { num: 4, id: 'stage-4', shortTitle: 'Screening Guide', fullTitle: 'Stage 4: Candidate Evaluation & Screening Guide' },
  { num: 5, id: 'stage-5', shortTitle: 'Candidate Pitch', fullTitle: 'Stage 5: Candidate Pitch Simplified' },
  { num: 6, id: 'stage-6', shortTitle: 'Passive Outreach', fullTitle: 'Stage 6: Passive Candidate Outreach' },
];

const LOADING_MESSAGES = [
  'Fetching brief & stripping out corporate boilerplate…',
  'Translating JD jargon into day-to-day reality…',
  'Mapping India target companies & sourcing pools…',
  'Building smart resume checks & screening questions…',
  'Crafting candidate pitch & outreach hooks…',
];

const SESSION_CACHE_KEY = 'rp_simplified_jd_last_v1';

async function copyToClipboard(text: string): Promise<boolean> {
  const cleaned = text.trim();
  if (!cleaned) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(cleaned);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const area = document.createElement('textarea');
    area.value = cleaned;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function parseStagesFromMarkdown(markdown: string): Record<number, string> {
  const result: Record<number, string> = {};
  const headingRegex = /^#{1,3}\s*Stage\s+([1-6])\s*:[^\n]*$/gim;
  const matches: Array<{ num: number; headerEnd: number; headerStart: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = headingRegex.exec(markdown)) !== null) {
    matches.push({
      num: Number(match[1]),
      headerStart: match.index,
      headerEnd: match.index + match[0].length,
    });
  }

  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].headerStart : markdown.length;
    const body = markdown.slice(current.headerEnd, nextStart).trim();
    result[current.num] = body;
  }

  return result;
}

function extractStage6Templates(stage6Text: string): { email: string; whatsapp: string } {
  if (!stage6Text) return { email: '', whatsapp: '' };
  const emailMarker = /(?:^|\n)#{1,4}\s*1\.\s*Passive Outreach Email[^\n]*\n/i;
  const waMarker = /(?:^|\n)#{1,4}\s*2\.\s*WhatsApp Broadcast Message[^\n]*\n/i;

  const waMatch = waMarker.exec(stage6Text);
  const emailMatch = emailMarker.exec(stage6Text);

  let email = '';
  let whatsapp = '';

  if (emailMatch) {
    const start = emailMatch.index + emailMatch[0].length;
    const end = waMatch && waMatch.index > start ? waMatch.index : stage6Text.length;
    email = stage6Text.slice(start, end).trim();
  }
  if (waMatch) {
    const start = waMatch.index + waMatch[0].length;
    whatsapp = stage6Text.slice(start).trim();
  }

  return { email, whatsapp };
}

function renderInlineFormatting(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b-${idx}`} className="font-semibold text-[#131b2e]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`i-${idx}`} className="italic text-slate-600">
          {token.slice(1, -1)}
        </em>
      );
    }
    idx += 1;
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function StageContentRenderer({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let bulletBuffer: string[] = [];
  let keyIdx = 0;

  const flushBullets = () => {
    if (bulletBuffer.length === 0) return;
    blocks.push(
      <ul key={`ul-${keyIdx++}`} className="space-y-1.5 pl-4 list-disc marker:text-slate-400">
        {bulletBuffer.map((item, idx) => (
          <li key={idx} className="text-[13.5px] leading-[1.6] text-slate-700">
            {renderInlineFormatting(item)}
          </li>
        ))}
      </ul>
    );
    bulletBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushBullets();
      continue;
    }

    if (/^\((?:Max\s+\d+\s+words[^)]*)\)$/i.test(line)) {
      continue;
    }

    if (/^#{3,4}\s+/.test(line)) {
      flushBullets();
      const heading = line.replace(/^#{3,4}\s+/, '').trim();
      blocks.push(
        <h4
          key={`h4-${keyIdx++}`}
          className="pt-2 text-[13px] font-semibold text-[#131b2e] border-t border-slate-100 first:border-t-0 first:pt-0"
        >
          {renderInlineFormatting(heading)}
        </h4>
      );
      continue;
    }

    if (/^[-*•]\s+/.test(line)) {
      bulletBuffer.push(line.replace(/^[-*•]\s+/, '').trim());
      continue;
    }

    flushBullets();
    blocks.push(
      <p key={`p-${keyIdx++}`} className="text-[13.5px] leading-[1.6] text-slate-700">
        {renderInlineFormatting(line)}
      </p>
    );
  }

  flushBullets();
  return <div className="space-y-2.5">{blocks}</div>;
}

type SaveModalIntent = 'save-only' | 'before-clear' | 'before-new-jd';

interface SaveModalState {
  intent: SaveModalIntent;
  fileName: string;
  pendingJdText?: string;
  pendingAutoGenerate?: boolean;
}

function makeStackSignature(jdText: string, briefMarkdown: string): string {
  return `${jdText.trim()}::${briefMarkdown.trim()}`;
}

export function SimplifiedJdModule(props: ModuleViewProps) {
  const isAdmin = Boolean(props.isAdmin);
  const [jdInput, setJdInput] = useState('');
  const [rawOutput, setRawOutput] = useState('');
  const [lastGeneratedJd, setLastGeneratedJd] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeJumpStage, setActiveJumpStage] = useState<number>(1);

  const [authUid, setAuthUid] = useState<string | null>(auth.currentUser?.uid ?? null);
  const [savedBriefs, setSavedBriefs] = useState<SavedJdBrief[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const [pdfUsage, setPdfUsage] = useState<MonthlyPdfUsage | null>(null);

  const [currentSavedId, setCurrentSavedId] = useState<string | null>(null);
  const [currentSavedName, setCurrentSavedName] = useState<string | null>(null);
  const [savedSignature, setSavedSignature] = useState<string>('');

  const [saveModal, setSaveModal] = useState<SaveModalState | null>(null);
  const [savingBrief, setSavingBrief] = useState(false);
  const [saveModalError, setSaveModalError] = useState<string | null>(null);

  const [savedDrawerOpen, setSavedDrawerOpen] = useState(false);
  const [savedSearch, setSavedSearch] = useState('');
  const [editingBriefId, setEditingBriefId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyBriefId, setBusyBriefId] = useState<string | null>(null);
  const [downloadingPdfKey, setDownloadingPdfKey] = useState<string | null>(null);
  const [loadingStepIdx, setLoadingStepIdx] = useState(0);
  const [loadingSeconds, setLoadingSeconds] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const stageRefs = useRef<Record<number, HTMLElement | null>>({});

  useEffect(() => {
    if (!isStreaming) {
      setLoadingStepIdx(0);
      setLoadingSeconds(0);
      return;
    }
    setLoadingStepIdx(0);
    setLoadingSeconds(0);
    const secTimer = window.setInterval(() => {
      setLoadingSeconds((s) => s + 1);
    }, 1000);
    const msgTimer = window.setInterval(() => {
      setLoadingStepIdx((idx) => (idx + 1) % LOADING_MESSAGES.length);
    }, 2400);
    return () => {
      window.clearInterval(secTimer);
      window.clearInterval(msgTimer);
    };
  }, [isStreaming]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUid(user?.emailVerified ? user.uid : null);
    });
    return unsubscribe;
  }, []);

  const refreshSavedAndQuota = useCallback(async (uid: string) => {
    setSavedLoading(true);
    try {
      const [briefs, usage] = await Promise.all([
        listSavedJdBriefs(uid),
        getMonthlyPdfUsage(uid),
      ]);
      setSavedBriefs(briefs);
      setPdfUsage(usage);
    } catch (err) {
      setError(toFriendlyActionError(err, 'Could not load saved briefs or monthly PDF quota.'));
    } finally {
      setSavedLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authUid) {
      setSavedBriefs([]);
      setPdfUsage(null);
      return;
    }
    void refreshSavedAndQuota(authUid);
  }, [authUid, refreshSavedAndQuota]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_CACHE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as {
        jdInput?: string;
        rawOutput?: string;
        savedBriefId?: string | null;
        savedFileName?: string | null;
        savedSignature?: string;
      };
      if (typeof parsed.jdInput === 'string') setJdInput(parsed.jdInput);
      if (typeof parsed.rawOutput === 'string') {
        setRawOutput(parsed.rawOutput);
        setLastGeneratedJd(parsed.jdInput?.trim() || '');
      }
      if (typeof parsed.savedBriefId === 'string') setCurrentSavedId(parsed.savedBriefId);
      if (typeof parsed.savedFileName === 'string') setCurrentSavedName(parsed.savedFileName);
      if (typeof parsed.savedSignature === 'string') setSavedSignature(parsed.savedSignature);
    } catch {
      // Ignore invalid cache
    }
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const parsedStages = useMemo(() => parseStagesFromMarkdown(rawOutput), [rawOutput]);
  const stage6Templates = useMemo(
    () => extractStage6Templates(parsedStages[6] || ''),
    [parsedStages]
  );

  const stage1Ready = Boolean(parsedStages[1]);
  const stage4Started = Boolean(parsedStages[4] || parsedStages[5] || parsedStages[6]);
  const wordCount = useMemo(() => {
    const trimmed = rawOutput.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [rawOutput]);

  const effectiveJdForStack = (lastGeneratedJd || jdInput).trim();
  const currentSignature = useMemo(
    () => (rawOutput.trim() ? makeStackSignature(effectiveJdForStack, rawOutput) : ''),
    [effectiveJdForStack, rawOutput]
  );
  const isCurrentStackSaved = Boolean(currentSignature && currentSignature === savedSignature);
  const hasUnsavedBrief = Boolean(rawOutput.trim() && !isStreaming && !isCurrentStackSaved);

  const filteredSavedBriefs = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    if (!q) return savedBriefs;
    return savedBriefs.filter(
      (item) =>
        item.fileName.toLowerCase().includes(q) ||
        item.jdText.toLowerCase().includes(q)
    );
  }, [savedBriefs, savedSearch]);

  const persistSessionCache = useCallback(
    (
      nextJd: string,
      nextOutput: string,
      nextSavedId: string | null,
      nextSavedName: string | null,
      nextSignature: string
    ) => {
      try {
        sessionStorage.setItem(
          SESSION_CACHE_KEY,
          JSON.stringify({
            jdInput: nextJd,
            rawOutput: nextOutput,
            savedBriefId: nextSavedId,
            savedFileName: nextSavedName,
            savedSignature: nextSignature,
          })
        );
      } catch {
        // Ignore storage errors
      }
    },
    []
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      setError('Could not access clipboard in this browser.');
      return;
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 1800);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const executeClearNow = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setJdInput('');
    setRawOutput('');
    setLastGeneratedJd('');
    setCurrentSavedId(null);
    setCurrentSavedName(null);
    setSavedSignature('');
    setError(null);
    try {
      sessionStorage.removeItem(SESSION_CACHE_KEY);
    } catch {
      // Ignore storage error
    }
  };

  const executeLoadNewJd = (nextJdText: string, autoRun: boolean) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setJdInput(nextJdText);
    setRawOutput('');
    setLastGeneratedJd('');
    setCurrentSavedId(null);
    setCurrentSavedName(null);
    setSavedSignature('');
    setError(null);
    try {
      sessionStorage.removeItem(SESSION_CACHE_KEY);
    } catch {
      // Ignore storage error
    }
    if (autoRun) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void handleGenerate(true, nextJdText);
    }
  };

  const openSavePrompt = (
    intent: SaveModalIntent,
    options?: { pendingJdText?: string; pendingAutoGenerate?: boolean }
  ) => {
    const defaultName =
      currentSavedName && isCurrentStackSaved
        ? currentSavedName
        : suggestDefaultFileName(effectiveJdForStack, rawOutput);
    setSaveModalError(null);
    setSaveModal({
      intent,
      fileName: defaultName,
      pendingJdText: options?.pendingJdText,
      pendingAutoGenerate: options?.pendingAutoGenerate,
    });
  };

  const requestClear = () => {
    if (hasUnsavedBrief) {
      openSavePrompt('before-clear');
      return;
    }
    executeClearNow();
  };

  const handleGenerate = async (forceRegenerate = false, overrideJdText?: string) => {
    const trimmed = (overrideJdText ?? jdInput).trim();
    if (trimmed.length < 30) {
      setError('Please paste at least 30 characters of a client JD to generate the 6-stage brief.');
      return;
    }

    if (!forceRegenerate && rawOutput && lastGeneratedJd === trimmed && !isStreaming) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsStreaming(true);
    setError(null);
    setNotice(null);
    setRawOutput('');
    setCurrentSavedId(null);
    setCurrentSavedName(null);
    setSavedSignature('');
    setActiveJumpStage(1);

    let accumulated = '';
    try {
      const response = await fetch('/api/simplify-jd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jdText: trimmed }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        let message = 'Could not generate the 6-stage JD brief right now.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload.error) message = payload.error;
        } catch {
          // Use fallback
        }
        setError(message);
        setIsStreaming(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!line) continue;

          const jsonText = line.slice(5).trim();
          if (!jsonText) continue;

          try {
            const event = JSON.parse(jsonText) as {
              type: 'meta' | 'chunk' | 'done' | 'error';
              text?: string;
              message?: string;
            };

            if (event.type === 'chunk' && event.text) {
              accumulated += event.text;
              setRawOutput(accumulated);
            } else if (event.type === 'error') {
              setError(event.message || 'AI request failed. Please try again.');
            }
          } catch {
            // Ignore malformed SSE fragment
          }
        }
      }

      if (accumulated.trim()) {
        setLastGeneratedJd(trimmed);
        persistSessionCache(trimmed, accumulated, null, null, '');
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError('Network error while connecting to the JD generator. Please try again.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const jumpToStage = (stageNum: number) => {
    setActiveJumpStage(stageNum);
    const el = stageRefs.current[stageNum];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const isExactCached = Boolean(
    rawOutput && !isStreaming && jdInput.trim() && lastGeneratedJd === jdInput.trim()
  );

  const handleGenerateAndScroll = (forceRegenerate = false) => {
    const trimmed = jdInput.trim();
    if (hasUnsavedBrief && trimmed.length >= 30 && trimmed !== lastGeneratedJd) {
      openSavePrompt('before-new-jd', {
        pendingJdText: trimmed,
        pendingAutoGenerate: true,
      });
      return;
    }
    if (trimmed.length >= 30) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    void handleGenerate(forceRegenerate);
  };

  const handleTextareaPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (isStreaming || !hasUnsavedBrief) return;
    const pasted = event.clipboardData.getData('text').trim();
    if (pasted.length >= 30 && pasted !== lastGeneratedJd) {
      event.preventDefault();
      openSavePrompt('before-new-jd', {
        pendingJdText: pasted,
        pendingAutoGenerate: false,
      });
    }
  };

  const handleConfirmSaveModal = async () => {
    if (!saveModal) return;
    if (!authUid) {
      setSaveModalError('Please sign in with a verified account to save briefs.');
      return;
    }

    const sizeCheck = validateBriefSizeForSave(effectiveJdForStack, rawOutput);
    if (!sizeCheck.valid) {
      setSaveModalError(sizeCheck.error);
      return;
    }

    setSavingBrief(true);
    setSaveModalError(null);
    setError(null);

    try {
      const updateExistingId =
        currentSavedId && savedBriefs.some((b) => b.id === currentSavedId) ? currentSavedId : null;

      const { savedBrief, deletedBriefNames } = await saveJdBrief({
        uid: authUid,
        existingBriefId: updateExistingId,
        fileName: saveModal.fileName,
        jdText: effectiveJdForStack,
        briefMarkdown: rawOutput,
        currentBriefs: savedBriefs,
      });

      const nextList = [
        savedBrief,
        ...savedBriefs.filter(
          (item) => item.id !== savedBrief.id && !deletedBriefNames.includes(item.fileName)
        ),
      ];
      // Re-refresh from server if any oldest entries were deleted to guarantee exact ID sync
      if (deletedBriefNames.length > 0) {
        await refreshSavedAndQuota(authUid);
      } else {
        setSavedBriefs(nextList.slice(0, MAX_SAVED_BRIEFS));
      }

      const nextSignature = makeStackSignature(effectiveJdForStack, rawOutput);

      if (deletedBriefNames.length > 0) {
        setNotice(
          `Saved "${savedBrief.fileName}". Because the ${MAX_SAVED_BRIEFS}-file limit was reached, oldest brief (${deletedBriefNames.join(', ')}) was automatically deleted.`
        );
      } else {
        setNotice(
          `Saved "${savedBrief.fileName}" (${Math.min(nextList.length, MAX_SAVED_BRIEFS)} / ${MAX_SAVED_BRIEFS} saved).`
        );
      }

      const intent = saveModal.intent;
      const pendingJd = saveModal.pendingJdText;
      const pendingAutoGen = Boolean(saveModal.pendingAutoGenerate);
      setSaveModal(null);

      if (intent === 'before-clear') {
        executeClearNow();
      } else if (intent === 'before-new-jd' && typeof pendingJd === 'string') {
        executeLoadNewJd(pendingJd, pendingAutoGen);
      } else {
        setCurrentSavedId(savedBrief.id);
        setCurrentSavedName(savedBrief.fileName);
        setSavedSignature(nextSignature);
        persistSessionCache(
          effectiveJdForStack,
          rawOutput,
          savedBrief.id,
          savedBrief.fileName,
          nextSignature
        );
      }
    } catch (err) {
      setSaveModalError(toFriendlyActionError(err, 'Could not save brief right now.'));
    } finally {
      setSavingBrief(false);
    }
  };

  const handleDiscardAndContinue = () => {
    if (!saveModal) return;
    const { intent, pendingJdText, pendingAutoGenerate } = saveModal;
    setSaveModal(null);
    setSaveModalError(null);

    if (intent === 'before-clear') {
      executeClearNow();
    } else if (intent === 'before-new-jd' && typeof pendingJdText === 'string') {
      executeLoadNewJd(pendingJdText, Boolean(pendingAutoGenerate));
    }
  };

  const handleDownloadSinglePdf = async (params: {
    key: string;
    fileName: string;
    briefMarkdown: string;
    dateLabel?: string;
  }) => {
    if (!authUid) {
      setError('Please sign in with a verified account to download PDFs.');
      return;
    }
    if (!isAdmin && pdfUsage && pdfUsage.remaining <= 0) {
      setError(
        `Monthly PDF download limit reached (${MAX_PDF_DOWNLOADS_PER_MONTH}/${MAX_PDF_DOWNLOADS_PER_MONTH} used for ${pdfUsage.monthKey}). Resets next month.`
      );
      return;
    }

    setDownloadingPdfKey(params.key);
    setError(null);

    try {
      const prepared = buildBriefPdfDocument({
        fileName: params.fileName,
        briefMarkdown: params.briefMarkdown,
        dateLabel: params.dateLabel,
      });

      if (isAdmin) {
        triggerPreparedPdfDownload(prepared.doc, prepared.downloadName);
        setNotice(`Downloaded "${prepared.downloadName}".`);
      } else {
        const nextUsage = await consumeMonthlyPdfDownload(authUid);
        setPdfUsage(nextUsage);
        triggerPreparedPdfDownload(prepared.doc, prepared.downloadName);
        setNotice(
          `Downloaded "${prepared.downloadName}" · ${nextUsage.remaining} of ${nextUsage.limit} monthly PDF downloads remaining.`
        );
      }
    } catch (err) {
      setError(toFriendlyActionError(err, 'Could not download PDF right now.'));
    } finally {
      setDownloadingPdfKey(null);
    }
  };

  const handleOpenSavedBrief = (brief: SavedJdBrief) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setJdInput(brief.jdText);
    setLastGeneratedJd(brief.jdText.trim());
    setRawOutput(brief.briefMarkdown);
    setCurrentSavedId(brief.id);
    setCurrentSavedName(brief.fileName);
    const sig = makeStackSignature(brief.jdText, brief.briefMarkdown);
    setSavedSignature(sig);
    setError(null);
    setNotice(`Opened saved brief "${brief.fileName}".`);
    setSavedDrawerOpen(false);
    persistSessionCache(brief.jdText, brief.briefMarkdown, brief.id, brief.fileName, sig);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRenameSavedBrief = async (briefId: string) => {
    if (!authUid) return;
    setBusyBriefId(briefId);
    setError(null);
    try {
      const updatedName = await renameSavedJdBrief(authUid, briefId, editingName);
      setSavedBriefs((prev) =>
        prev.map((item) =>
          item.id === briefId ? { ...item, fileName: updatedName, updatedAt: new Date() } : item
        )
      );
      if (currentSavedId === briefId) {
        setCurrentSavedName(updatedName);
      }
      setEditingBriefId(null);
      setEditingName('');
    } catch (err) {
      setError(toFriendlyActionError(err, 'Could not rename saved brief.'));
    } finally {
      setBusyBriefId(null);
    }
  };

  const handleDeleteSavedBrief = async (brief: SavedJdBrief) => {
    if (!authUid) return;
    setBusyBriefId(brief.id);
    setError(null);
    try {
      await deleteSavedJdBrief(authUid, brief.id);
      setSavedBriefs((prev) => prev.filter((item) => item.id !== brief.id));
      if (currentSavedId === brief.id) {
        setCurrentSavedId(null);
        setCurrentSavedName(null);
        setSavedSignature('');
      }
      setConfirmDeleteId(null);
      setNotice(`Deleted saved brief "${brief.fileName}".`);
    } catch (err) {
      setError(toFriendlyActionError(err, 'Could not delete saved brief.'));
    } finally {
      setBusyBriefId(null);
    }
  };

  const activePdfRemaining = pdfUsage?.remaining ?? MAX_PDF_DOWNLOADS_PER_MONTH;
  const activeBriefBytes = computeBriefByteSize(effectiveJdForStack, rawOutput);
  const saveModalIsUpdatingExisting = Boolean(
    currentSavedId && savedBriefs.some((item) => item.id === currentSavedId)
  );
  const oldestWillBeDeleted = saveModal
    ? getOldestBriefsToAutoDelete(savedBriefs, saveModalIsUpdatingExisting)
    : [];

  return (
    <div className="max-w-[1260px] mx-auto min-h-[calc(100vh-120px)] flex flex-col gap-4">
      {/* Top Pinned Header + Quick Navigate (1 2 3 4 5 6) */}
      <div className="sticky top-[64px] z-20 -mx-1 px-1 pt-1 pb-2 bg-white/95 backdrop-blur-sm space-y-2.5 border-b border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              Simplified JD
            </h1>
            {currentSavedName && isCurrentStackSaved && (
              <span className="hidden sm:inline-flex items-center gap-1 rounded-[6px] border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11.5px] font-medium text-emerald-700 truncate max-w-[240px]">
                <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{currentSavedName}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSavedDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12.5px] font-medium text-[#131b2e] transition cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>
                Saved ({savedBriefs.length}/{MAX_SAVED_BRIEFS})
              </span>
            </button>

            {rawOutput && !isStreaming && (
              <>
                <span className="hidden md:inline text-[12px] text-slate-400 tabular-nums">
                  {wordCount} words
                </span>

                <button
                  type="button"
                  onClick={() => openSavePrompt('save-only')}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    isCurrentStackSaved
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-[#131b2e]'
                  }`}
                >
                  {isCurrentStackSaved ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Bookmark className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  )}
                  <span>{isCurrentStackSaved ? 'Saved' : 'Save'}</span>
                </button>

                <button
                  type="button"
                  disabled={downloadingPdfKey !== null || activePdfRemaining <= 0}
                  onClick={() =>
                    void handleDownloadSinglePdf({
                      key: 'current',
                      fileName:
                        currentSavedName && isCurrentStackSaved
                          ? currentSavedName
                          : suggestDefaultFileName(effectiveJdForStack, rawOutput),
                      briefMarkdown: rawOutput,
                    })
                  }
                  title={`Single PDF export (${activePdfRemaining}/${MAX_PDF_DOWNLOADS_PER_MONTH} left this month)`}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 px-3 py-1.5 text-[12.5px] font-medium text-[#131b2e] transition cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>
                    {downloadingPdfKey === 'current'
                      ? 'Exporting…'
                      : `PDF (${activePdfRemaining}/${MAX_PDF_DOWNLOADS_PER_MONTH})`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCopy('all', rawOutput)}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#2859c5]/25 bg-[#eef4ff] hover:bg-[#e1ecff] px-3 py-1.5 text-[12.5px] font-semibold text-[#1a47a8] transition cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'all' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedKey === 'all' ? 'Copied all' : 'Copy all 6 stages'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <nav
          aria-label="Quick Navigate"
          className="rounded-[10px] border border-slate-200/90 bg-slate-50/75 px-3 py-2 flex items-center gap-2.5 overflow-x-auto"
        >
          <span className="text-[12px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
            Quick Navigate
          </span>
          <span className="h-4 w-px bg-slate-200 shrink-0" aria-hidden="true" />
          <div className="flex items-center gap-1.5 min-w-0">
            {STAGES.map((stage) => {
              const isReady = Boolean(parsedStages[stage.num]);
              const isActive = activeJumpStage === stage.num;
              return (
                <button
                  key={stage.id}
                  type="button"
                  disabled={!isReady}
                  onClick={() => jumpToStage(stage.num)}
                  title={stage.fullTitle}
                  className={`rounded-[7px] border px-2.5 py-1 text-[12.5px] transition whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isReady ? 'cursor-pointer' : 'cursor-not-allowed opacity-45'
                  } ${
                    isActive && isReady
                      ? 'border-[#2859c5]/35 bg-[#eef4ff] text-[#1a47a8] font-semibold'
                      : 'border-slate-200/80 bg-white hover:bg-slate-100 text-[#131b2e] font-medium'
                  }`}
                >
                  <span className="tabular-nums font-bold text-[#2859c5]">{stage.num}</span>
                  <span>{stage.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Middle Reading Area: 6 Stages of Recruiter Brief */}
      <section className="flex-1 flex flex-col gap-4 min-w-0">
        {notice && (
          <div
            role="status"
            className="rounded-[10px] border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-[13px] font-medium text-emerald-800 flex items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span className="truncate sm:whitespace-normal">{notice}</span>
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notification"
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-red-200 bg-red-50/75 px-3.5 py-2.5 text-[13px] font-medium text-red-700 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {!rawOutput && !isStreaming ? (
          <div className="flex-1 rounded-[12px] border border-slate-200/90 bg-white min-h-[280px] flex flex-col items-center justify-center text-center px-6 py-12">
            <span className="w-11 h-11 rounded-[10px] bg-violet-50 text-violet-600 inline-flex items-center justify-center">
              <FileText className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-[17px] font-bold text-[#131b2e]">
              6-Stage Recruiter Brief
            </h2>
            <p className="mt-1.5 max-w-lg text-[13.5px] leading-[1.6] text-slate-500">
              Most job descriptions are written for HR compliance, not sourcing. Break any role into plain-English reality, India target firms, screening cues, and outreach hooks that actually get replies.
            </p>
          </div>
        ) : (
          <div className="space-y-4 pb-2">
            {STAGES.map((stage) => {
              const content = parsedStages[stage.num] || '';
              const isFirstHalf = stage.num <= 3;

              if (!isFirstHalf && !stage4Started && isStreaming) {
                return null;
              }

              if (!stage1Ready && isStreaming) {
                if (stage.num > 1) return null;
                return (
                  <div
                    key="loading-batch-1"
                    className="rounded-[12px] border border-[#2859c5]/20 bg-gradient-to-br from-[#f8fbff] to-white p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Loader2
                          className="w-4 h-4 text-[#2859c5] animate-spin shrink-0"
                          aria-hidden="true"
                        />
                        <p className="text-[13.5px] font-semibold text-[#131b2e]">
                          {LOADING_MESSAGES[loadingStepIdx]}
                        </p>
                      </div>
                      <span className="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">
                        {loadingSeconds}s
                      </span>
                    </div>
                    <p className="text-[12px] text-slate-500">
                      Stages 1–3 appear first as soon as ready, followed right away by Stages 4–6.
                    </p>
                    <div className="h-3 w-3/4 rounded bg-slate-100 animate-pulse" />
                    <div className="h-3 w-full rounded bg-slate-100 animate-pulse" />
                    <div className="h-3 w-2/3 rounded bg-slate-100 animate-pulse" />
                  </div>
                );
              }

              if (!content && !isStreaming) {
                return null;
              }

              return (
                <article
                  key={stage.id}
                  id={stage.id}
                  ref={(el) => {
                    stageRefs.current[stage.num] = el;
                  }}
                  className="scroll-mt-[180px] rounded-[12px] border border-slate-200/90 bg-white p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100">
                    <h2 className="text-[15px] font-bold text-[#131b2e] min-w-0">
                      <span className="text-[#2859c5] tabular-nums mr-1.5">
                        0{stage.num}.
                      </span>
                      {stage.fullTitle.replace(/^Stage\s+\d+:\s*/, '')}
                    </h2>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {stage.num === 6 && stage6Templates.email && (
                        <button
                          type="button"
                          onClick={() => handleCopy('email', stage6Templates.email)}
                          className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-[#131b2e] cursor-pointer whitespace-nowrap"
                        >
                          {copiedKey === 'email' ? (
                            <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-500" aria-hidden="true" />
                          )}
                          <span>{copiedKey === 'email' ? 'Copied' : 'Copy Email'}</span>
                        </button>
                      )}

                      {stage.num === 6 && stage6Templates.whatsapp && (
                        <button
                          type="button"
                          onClick={() => handleCopy('whatsapp', stage6Templates.whatsapp)}
                          className="inline-flex items-center gap-1 rounded-[7px] border border-[#bbf7d0] bg-[#f0fdf4] hover:bg-[#dcfce7] px-2.5 py-1 text-[12px] font-semibold text-[#166534] cursor-pointer whitespace-nowrap"
                        >
                          {copiedKey === 'whatsapp' ? (
                            <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{copiedKey === 'whatsapp' ? 'Copied' : 'Copy WhatsApp'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!content}
                        onClick={() => handleCopy(`stage-${stage.num}`, content)}
                        className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 disabled:opacity-50 px-2.5 py-1 text-[12px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        {copiedKey === `stage-${stage.num}` ? (
                          <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3 text-slate-500" aria-hidden="true" />
                        )}
                        <span>{copiedKey === `stage-${stage.num}` ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  {content ? (
                    <StageContentRenderer content={content} />
                  ) : (
                    <div className="space-y-2 py-1">
                      <div className="h-3 w-4/5 rounded bg-slate-100 animate-pulse" />
                      <div className="h-3 w-3/5 rounded bg-slate-100 animate-pulse" />
                    </div>
                  )}
                </article>
              );
            })}

            {isStreaming && stage1Ready && !stage4Started && (
              <div className="rounded-[12px] border border-[#2859c5]/20 bg-[#f8fbff] px-4 py-3.5 flex items-center justify-between gap-3 text-[13px] text-[#131b2e]">
                <span className="flex items-center gap-2.5 min-w-0 font-medium">
                  <Loader2 className="w-4 h-4 text-[#2859c5] animate-spin shrink-0" aria-hidden="true" />
                  <span>Stages 1–3 ready above · Fetching screening guide, pitch &amp; outreach next…</span>
                </span>
                <span className="text-[12px] text-slate-400 tabular-nums shrink-0">
                  {loadingSeconds}s
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bottom Docked Chat-Bar Style Horizontal JD Input */}
      <section
        aria-label="Job description input bar"
        className="sticky bottom-3 z-20 mt-auto rounded-[12px] border border-slate-200/95 bg-white/95 backdrop-blur-sm p-2 sm:p-2.5 shadow-[0_-6px_24px_-12px_rgba(19,27,46,0.18)]"
      >
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="flex-1 min-w-0">
            <label htmlFor="client-jd-textarea" className="sr-only">
              Full Job Description
            </label>
            <textarea
              id="client-jd-textarea"
              value={jdInput}
              onChange={(e) => setJdInput(e.target.value)}
              onPaste={handleTextareaPaste}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isStreaming) {
                  e.preventDefault();
                  handleGenerateAndScroll(isExactCached);
                }
              }}
              maxLength={18000}
              rows={2}
              placeholder="Paste the full Job Description"
              className="w-full rounded-[9px] border border-slate-200/80 bg-slate-50/70 px-3.5 py-2 text-[13.5px] leading-[1.45] text-[#131b2e] placeholder:text-slate-400 focus:outline-none focus:border-[#2859c5] focus:bg-white focus:ring-2 focus:ring-[#2859c5]/15 resize-none h-[54px] max-h-[92px] overflow-y-auto"
            />
          </div>

          <div className="flex items-center justify-between md:justify-end gap-2 shrink-0 px-0.5">
            <span className="text-[11.5px] text-slate-400 tabular-nums whitespace-nowrap">
              {jdInput.trim().length.toLocaleString()} / 18,000
            </span>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={requestClear}
                disabled={!jdInput && !rawOutput && !isStreaming}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 hover:bg-slate-50 disabled:opacity-50 px-3 h-[40px] text-[13px] font-medium text-slate-700 transition cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-red-200 bg-red-50 hover:bg-red-100 px-4 h-[40px] text-[13px] font-semibold text-red-700 transition cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleGenerateAndScroll(isExactCached)}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] px-4 h-[40px] text-[13px] font-semibold text-white transition cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Simplify JD</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Save / Unsaved Guard Modal */}
      {saveModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-brief-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/40 backdrop-blur-[2px] p-4"
          onClick={() => !savingBrief && setSaveModal(null)}
        >
          <div
            className="w-full max-w-md rounded-[14px] border border-slate-200 bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="save-brief-modal-title"
                  className="text-[16px] font-bold text-[#131b2e]"
                >
                  {saveModal.intent === 'before-clear'
                    ? 'Save current brief before clearing?'
                    : saveModal.intent === 'before-new-jd'
                      ? 'Save current brief before loading new JD?'
                      : 'Save 6-Stage Brief'}
                </h2>
                <p className="mt-1 text-[12.5px] text-slate-500">
                  {saveModal.intent === 'save-only'
                    ? 'Choose a file name to store this stack in your saved library.'
                    : 'Your current brief has not been saved yet. Save it first or discard to continue.'}
                </p>
              </div>
              <button
                type="button"
                disabled={savingBrief}
                onClick={() => setSaveModal(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="save-brief-filename"
                className="block text-[12px] font-semibold text-slate-700"
              >
                File name
              </label>
              <input
                id="save-brief-filename"
                type="text"
                maxLength={MAX_FILE_NAME_LENGTH}
                value={saveModal.fileName}
                onChange={(e) =>
                  setSaveModal((prev) =>
                    prev ? { ...prev, fileName: e.target.value } : null
                  )
                }
                placeholder="Role Title - Date"
                className="w-full rounded-[8px] border border-slate-200 px-3 py-2 text-[13.5px] text-[#131b2e] focus:outline-none focus:border-[#2859c5] focus:ring-2 focus:ring-[#2859c5]/15"
              />
              <div className="flex items-center justify-between text-[11.5px] text-slate-500 tabular-nums">
                <span
                  className={
                    activeBriefBytes > MAX_BRIEF_BYTES ? 'text-red-600 font-semibold' : ''
                  }
                >
                  Size: {(activeBriefBytes / 1000).toFixed(1)} KB /{' '}
                  {(MAX_BRIEF_BYTES / 1000).toFixed(0)} KB max
                </span>
                <span>
                  Storage: {savedBriefs.length} / {MAX_SAVED_BRIEFS} saved
                </span>
              </div>
            </div>

            {oldestWillBeDeleted.length > 0 && (
              <div className="rounded-[9px] border border-amber-200 bg-amber-50/85 px-3 py-2.5 text-[12.5px] text-amber-900 space-y-1">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 text-amber-600 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    You have reached the <strong>{MAX_SAVED_BRIEFS}-file limit</strong>. Saving
                    this will automatically delete your oldest brief:{' '}
                    <strong>{oldestWillBeDeleted.map((b) => b.fileName).join(', ')}</strong>.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSaveModal(null);
                    setSavedDrawerOpen(true);
                  }}
                  className="text-[12px] font-semibold text-[#2859c5] hover:underline cursor-pointer pl-6"
                >
                  Open Saved Briefs to delete manually instead
                </button>
              </div>
            )}

            {saveModalError && (
              <p className="text-[12.5px] font-medium text-red-600">{saveModalError}</p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={savingBrief}
                onClick={() => setSaveModal(null)}
                className="rounded-[8px] border border-slate-200 hover:bg-slate-50 px-3 py-2 text-[13px] font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>

              {saveModal.intent !== 'save-only' && (
                <button
                  type="button"
                  disabled={savingBrief}
                  onClick={handleDiscardAndContinue}
                  className="rounded-[8px] border border-red-200 bg-red-50 hover:bg-red-100 px-3 py-2 text-[13px] font-semibold text-red-700 cursor-pointer"
                >
                  {saveModal.intent === 'before-clear' ? 'Discard & Clear' : 'Discard & Load'}
                </button>
              )}

              <button
                type="button"
                disabled={savingBrief}
                onClick={() => void handleConfirmSaveModal()}
                className="rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
              >
                {savingBrief
                  ? 'Saving…'
                  : saveModal.intent === 'before-clear'
                    ? 'Save & Clear'
                    : saveModal.intent === 'before-new-jd'
                      ? 'Save & Load New JD'
                      : 'Save Brief'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saved Briefs Library Drawer */}
      {savedDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="saved-briefs-drawer-title"
          className="fixed inset-0 z-50 flex justify-end bg-[#0f172a]/35 backdrop-blur-[2px]"
          onClick={() => setSavedDrawerOpen(false)}
        >
          <aside
            className="w-full max-w-lg h-full bg-white shadow-2xl border-l border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2
                  id="saved-briefs-drawer-title"
                  className="text-[16px] font-bold text-[#131b2e]"
                >
                  Saved Briefs ({savedBriefs.length}/{MAX_SAVED_BRIEFS})
                </h2>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Monthly PDF quota: {activePdfRemaining} of {MAX_PDF_DOWNLOADS_PER_MONTH}{' '}
                  remaining (single export only)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSavedDrawerOpen(false)}
                aria-label="Close saved briefs"
                className="w-8 h-8 rounded-full hover:bg-slate-100 inline-flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={savedSearch}
                  onChange={(e) => setSavedSearch(e.target.value)}
                  placeholder="Search saved briefs by file name or JD…"
                  className="w-full rounded-[8px] border border-slate-200 bg-slate-50/70 pl-8 pr-3 py-1.5 text-[13px] text-[#131b2e] focus:outline-none focus:border-[#2859c5] focus:bg-white"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
              {savedLoading ? (
                <div className="space-y-2.5">
                  <div className="h-16 rounded-[10px] bg-slate-100 animate-pulse" />
                  <div className="h-16 rounded-[10px] bg-slate-100 animate-pulse" />
                </div>
              ) : filteredSavedBriefs.length === 0 ? (
                <div className="text-center py-12 text-[13px] text-slate-500">
                  {savedBriefs.length === 0
                    ? 'No saved briefs yet. Generate a brief and click Save to keep it here.'
                    : 'No saved briefs match your search.'}
                </div>
              ) : (
                filteredSavedBriefs.map((brief) => {
                  const isEditing = editingBriefId === brief.id;
                  const isConfirmingDelete = confirmDeleteId === brief.id;
                  const isBusy = busyBriefId === brief.id;
                  const dateLabel = (brief.updatedAt || brief.createdAt)?.toLocaleDateString(
                    'en-US',
                    { month: 'short', day: 'numeric' }
                  );

                  return (
                    <div
                      key={brief.id}
                      className="rounded-[10px] border border-slate-200/90 bg-white p-3.5 space-y-2.5"
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={MAX_FILE_NAME_LENGTH}
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            className="flex-1 rounded-[7px] border border-slate-300 px-2.5 py-1 text-[13px] text-[#131b2e] focus:outline-none focus:border-[#2859c5]"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRenameSavedBrief(brief.id)}
                            className="rounded-[7px] bg-[#2859c5] px-2.5 py-1 text-[12px] font-semibold text-white cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingBriefId(null);
                              setEditingName('');
                            }}
                            className="rounded-[7px] border border-slate-200 px-2.5 py-1 text-[12px] text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-semibold text-[#131b2e] truncate">
                              {brief.fileName}
                            </p>
                            <p className="text-[11.5px] text-slate-400 tabular-nums mt-0.5">
                              {dateLabel ? `${dateLabel} · ` : ''}
                              {(brief.byteSize / 1000).toFixed(1)} KB
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenSavedBrief(brief)}
                              className="rounded-[7px] border border-[#2859c5]/25 bg-[#eef4ff] hover:bg-[#e1ecff] px-2.5 py-1 text-[12px] font-semibold text-[#1a47a8] cursor-pointer"
                            >
                              Open
                            </button>

                            <button
                              type="button"
                              disabled={
                                downloadingPdfKey !== null || activePdfRemaining <= 0
                              }
                              onClick={() =>
                                void handleDownloadSinglePdf({
                                  key: brief.id,
                                  fileName: brief.fileName,
                                  briefMarkdown: brief.briefMarkdown,
                                  dateLabel: dateLabel || undefined,
                                })
                              }
                              title={`Download single PDF (${activePdfRemaining}/${MAX_PDF_DOWNLOADS_PER_MONTH} left this month)`}
                              className="rounded-[7px] border border-slate-200 hover:bg-slate-50 disabled:opacity-45 px-2 py-1 text-[12px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" aria-hidden="true" />
                              <span>
                                {downloadingPdfKey === brief.id ? '…' : 'PDF'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingBriefId(brief.id);
                                setEditingName(brief.fileName);
                                setConfirmDeleteId(null);
                              }}
                              aria-label={`Rename ${brief.fileName}`}
                              title="Rename"
                              className="w-7 h-7 rounded-[7px] border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center text-slate-600 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmDeleteId(isConfirmingDelete ? null : brief.id)
                              }
                              aria-label={`Delete ${brief.fileName}`}
                              title="Delete"
                              className="w-7 h-7 rounded-[7px] border border-slate-200 hover:bg-red-50 hover:border-red-200 inline-flex items-center justify-center text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}

                      {isConfirmingDelete && (
                        <div className="flex items-center justify-between gap-2 rounded-[7px] bg-red-50 border border-red-200 px-2.5 py-1.5 text-[12px]">
                          <span className="text-red-700 font-medium">
                            Delete this saved brief permanently?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded px-2 py-0.5 text-slate-600 hover:bg-white cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteSavedBrief(brief)}
                              className="rounded bg-red-600 hover:bg-red-700 px-2.5 py-0.5 text-white font-semibold cursor-pointer"
                            >
                              {isBusy ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
