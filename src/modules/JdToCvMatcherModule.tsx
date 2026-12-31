import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderPlus,
  Loader2,
  Mail,
  MessageSquare,
  RotateCcw,
  Send,
  Smartphone,
  Sparkles,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  buildResumeFileLookup,
  downloadShortlistZipPackage,
  downloadSingleCandidateResume,
  ensureShortlistFolder,
  getCandidateSelectionKey,
  handoffCandidatesToEmailOutreach,
  handoffCandidatesToMobileContactsSync,
  handoffCandidatesToWhatsAppOutreach,
  sanitizeSlug,
  saveCandidatesToStorageFolder,
  SHORTLIST_STATUSES,
  type ShortlistStatus,
} from '../lib/shortlistActions';
import { readRecentSimplifiedJdText } from '../lib/sourcingBridge';
import {
  loadUserStorageWorkspace,
  type StorageFolder,
} from '../lib/workspaceStorageVault';
import type { ModuleViewProps } from './types';

interface EvaluatedCandidate {
  rank: number;
  name: string;
  phones: string[];
  emails: string[];
  github_url: string;
  filename: string;
  merged_from: string[];
  score: number;
  total_exp_years: number | null;
  location: string;
  current_company: string;
  end_client_if_payroll: string;
  is_third_party_payroll: boolean;
  why_it_matches: string;
  what_to_check: string[];
  matched_must_haves: string[];
  missing_must_haves: string[];
  matched_primary?: string[];
  missing_primary?: string[];
  matched_secondary: string[];
  badges: Array<'Hidden Gem' | 'Flagged' | 'Duplicates Merged' | '3rd-Party Payroll'>;
  is_hidden_gem: boolean;
  is_flagged: boolean;
}

interface TriageBatchResponse {
  engineUsed: 'ollama-local' | 'local-deterministic';
  ollamaModel?: string;
  jdCriteria: {
    core_domain: string;
    must_have_skills: string[];
    primary_skills?: string[];
    secondary_skills: string[];
    min_exp: number | null;
    max_exp: number | null;
    location: string;
    recency_cutoff_year: number;
    user_overrides?: {
      must_have_skills: boolean;
      primary_skills: boolean;
      secondary_skills: boolean;
    };
  };
  totalUploaded: number;
  uniqueProfilesCount: number;
  qualifiedCount: number;
  droppedCount: number;
  top25Count: number;
  distribution: {
    bucket100_80: number;
    bucket79_60: number;
    bucket59_40: number;
    bucket39_20: number;
    bucket19_0_dropped: number;
  };
  top25: EvaluatedCandidate[];
  secondBatch: EvaluatedCandidate[];
  duplicateMerges: Array<{
    keptFile: string;
    mergedFile: string;
    candidateName: string;
    reason: string;
  }>;
  droppedLog: Array<{
    filename: string;
    candidateName: string;
    detectedDomain: string;
    reason: string;
  }>;
  dropReasonBreakdown: Array<{ reason: string; count: number }>;
  nearMisses: Array<{
    filename: string;
    candidateName: string;
    detectedDomain: string;
    reason: string;
  }>;
  circuitBreaker: {
    zeroMatches: boolean;
    highVolumeCollapsed: boolean;
  };
  processingMs: number;
}

const MAX_FILES = 100;
const MATCHER_CACHE_KEY = 'rp_jd_cv_matcher_v1';

function countParsedSkills(raw: string): number {
  const seen = new Set<string>();
  for (const part of raw.split(/[,;\n|]+/)) {
    const clean = part.trim().toLowerCase();
    if (clean.length >= 2) seen.add(clean);
  }
  return seen.size;
}

function isAcceptedResumeFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.pdf') || lower.endsWith('.docx');
}

function badgeTone(badge: EvaluatedCandidate['badges'][number]): string {
  switch (badge) {
    case 'Hidden Gem':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Flagged':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Duplicates Merged':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case '3rd-Party Payroll':
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

function scoreTone(score: number): string {
  if (score >= 80) return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  if (score >= 60) return 'text-[#1a47a8] bg-blue-50 border-blue-200';
  if (score >= 40) return 'text-amber-800 bg-amber-50 border-amber-200';
  return 'text-slate-700 bg-slate-100 border-slate-200';
}

function buildFolderDepthOptions(folders: StorageFolder[]): Array<{ id: string; label: string }> {
  const byParent = new Map<string, StorageFolder[]>();
  const validIds = new Set(folders.map((f) => f.id));
  for (const f of folders) {
    const key = f.parentId && validIds.has(f.parentId) ? f.parentId : '';
    const list = byParent.get(key) ?? [];
    list.push(f);
    byParent.set(key, list);
  }
  const options: Array<{ id: string; label: string }> = [];
  const walk = (parentId: string, depth: number) => {
    const children = (byParent.get(parentId) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
    for (const child of children) {
      options.push({
        id: child.id,
        label: `${depth > 0 ? `${'  '.repeat(depth)}└ ` : ''}${child.name}`,
      });
      walk(child.id, depth + 1);
    }
  };
  walk('', 0);
  return options;
}

function buildFilteredWorkbookPayload(
  base: TriageBatchResponse,
  selected: EvaluatedCandidate[]
): TriageBatchResponse {
  const sorted = [...selected].sort((a, b) => a.rank - b.rank);
  return {
    ...base,
    top25: sorted,
    secondBatch: [],
    qualifiedCount: sorted.length,
    top25Count: sorted.length,
  };
}

function CandidateRowsTable({
  rows,
  selectedKeys,
  savedFolderByKey,
  onToggleOne,
  onToggleMany,
  onDownloadOne,
}: {
  rows: EvaluatedCandidate[];
  selectedKeys: Set<string>;
  savedFolderByKey: Record<string, string>;
  onToggleOne: (key: string) => void;
  onToggleMany: (keys: string[], shouldSelect: boolean) => void;
  onDownloadOne: (cand: EvaluatedCandidate) => void;
}) {
  const rowKeys = useMemo(() => rows.map((r) => getCandidateSelectionKey(r)), [rows]);
  const allChecked = rowKeys.length > 0 && rowKeys.every((k) => selectedKeys.has(k));

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/80 text-[11.5px] font-bold uppercase tracking-[0.04em] text-slate-500">
            <th className="py-3 pl-4 pr-2 w-10">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={(e) => onToggleMany(rowKeys, e.target.checked)}
                aria-label="Select all rows in this table"
                className="w-4 h-4 rounded border-slate-300 text-[#2859c5] focus:ring-[#2859c5]/30 cursor-pointer accent-[#2859c5]"
              />
            </th>
            <th className="py-3 pl-1 pr-4 w-[27%] min-w-[225px]">Candidate</th>
            <th className="py-3 px-4 w-[10%] min-w-[92px]">Score</th>
            <th className="py-3 pl-4 pr-4 w-[58%] min-w-[330px]">Clarity Breakdown</th>
            <th className="py-3 pr-4 w-11 text-right" aria-label="Download" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((cand) => {
            const key = getCandidateSelectionKey(cand);
            const isChecked = selectedKeys.has(key);
            const savedFolder = savedFolderByKey[key];

            return (
              <tr
                key={key}
                className={`align-top transition-colors ${
                  isChecked ? 'bg-[#eef4ff]' : 'hover:bg-slate-50/50'
                }`}
              >
                {/* Checkbox */}
                <td className="py-4 pl-4 pr-2">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleOne(key)}
                    aria-label={`Select ${cand.name}`}
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#2859c5] focus:ring-[#2859c5]/30 cursor-pointer accent-[#2859c5]"
                  />
                </td>

                {/* Column 1: Candidate */}
                <td className="py-4 pl-1 pr-4 space-y-1.5">
                  <p className="text-[14.5px] font-bold text-[#131b2e] leading-snug">
                    {cand.name}
                  </p>
                  <p className="text-[12.5px] text-slate-700 font-medium tabular-nums">
                    {cand.phones[0] || 'Phone not found'}
                  </p>
                  <p className="text-[12px] text-slate-500 break-all">
                    {cand.emails[0] || 'Email not found'}
                  </p>

                  <p className="text-[11.5px] text-slate-500 pt-0.5">
                    {cand.is_third_party_payroll
                      ? cand.end_client_if_payroll
                        ? `${cand.end_client_if_payroll} (via ${cand.current_company})`
                        : `${cand.current_company} (Payroll)`
                      : cand.current_company}
                    {cand.total_exp_years !== null ? ` · ${cand.total_exp_years} yrs` : ''}
                    {cand.location ? ` · ${cand.location}` : ''}
                  </p>

                  {savedFolder && (
                    <p className="text-[11.5px] font-medium text-emerald-700 inline-flex items-center gap-1 pt-0.5">
                      <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Saved · {savedFolder}</span>
                    </p>
                  )}

                  {cand.badges.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {cand.badges.map((badge) => (
                        <span
                          key={badge}
                          className={`inline-block rounded-[5px] border px-2 py-0.5 text-[11px] font-semibold ${badgeTone(badge)}`}
                        >
                          {badge}
                        </span>
                      ))}
                    </div>
                  )}
                </td>

                {/* Column 2: Score */}
                <td className="py-4 px-4">
                  <span
                    className={`inline-flex items-center justify-center rounded-[8px] border px-3 py-1.5 text-[15px] font-bold tabular-nums ${scoreTone(cand.score)}`}
                  >
                    {cand.score}%
                  </span>
                </td>

                {/* Column 3: Clarity Breakdown */}
                <td className="py-4 pl-4 pr-4 space-y-2 text-[13px] leading-[1.55]">
                  <div>
                    <span className="font-bold text-[#131b2e]">Why It Matches: </span>
                    <span className="text-slate-700">{cand.why_it_matches}</span>
                  </div>

                  {((cand.matched_must_haves?.length ?? 0) > 0 ||
                    (cand.matched_primary?.length ?? 0) > 0 ||
                    (cand.missing_must_haves?.length ?? 0) > 0) && (
                    <div className="text-[12px] text-slate-600 space-y-0.5 border-l-2 border-slate-200 pl-2.5">
                      {(cand.matched_must_haves?.length ?? 0) > 0 && (
                        <p>
                          <span className="font-semibold text-emerald-700">Must-Have:</span>{' '}
                          {cand.matched_must_haves.join(', ')}
                          {(cand.missing_must_haves?.length ?? 0) > 0 && (
                            <span className="text-amber-700">
                              {' '}
                              · Missing: {cand.missing_must_haves.join(', ')}
                            </span>
                          )}
                        </p>
                      )}
                      {(cand.matched_primary?.length ?? 0) > 0 && (
                        <p>
                          <span className="font-semibold text-[#1e4ab0]">Primary:</span>{' '}
                          {cand.matched_primary?.join(', ')}
                          {(cand.missing_primary?.length ?? 0) > 0 && (
                            <span className="text-slate-500">
                              {' '}
                              · Gap: {cand.missing_primary?.join(', ')}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <span className="font-bold text-[#131b2e]">What to Check: </span>
                    <ul className="mt-1 space-y-1 text-slate-600 list-disc pl-4">
                      {cand.what_to_check.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                </td>

                {/* Single-row 1-by-1 download button */}
                <td className="py-4 pr-4 text-right">
                  <button
                    type="button"
                    title={`Download resume (${cand.name}_${Math.round(cand.score)})`}
                    aria-label={`Download ${cand.name} resume`}
                    onClick={() => onDownloadOne(cand)}
                    className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-[#2859c5] hover:bg-blue-50 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function JdToCvMatcherModule(props: Partial<ModuleViewProps>) {
  const { onNavigateModule } = props;

  const [jdText, setJdText] = useState('');
  const [recentJd] = useState(() => readRecentSimplifiedJdText());
  const [mustHaveInput, setMustHaveInput] = useState('');
  const [primaryInput, setPrimaryInput] = useState('');
  const [secondaryInput, setSecondaryInput] = useState('');
  const [minExpInput, setMinExpInput] = useState('');
  const [maxExpInput, setMaxExpInput] = useState('');
  const [strictExpGate, setStrictExpGate] = useState(false);
  const [isAutoFilling, setIsAutoFilling] = useState(false);
  const [autoFillNotice, setAutoFillNotice] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [isMatching, setIsMatching] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<{ message: string; showOpenStorage?: boolean } | null>(
    null
  );

  const [result, setResult] = useState<TriageBatchResponse | null>(null);
  const [secondBatchOpen, setSecondBatchOpen] = useState(false);
  const [nearMissesOpen, setNearMissesOpen] = useState(false);

  // Selection & Shortlist persistence
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [savedFolderByKey, setSavedFolderByKey] = useState<Record<string, string>>({});

  // Floating bar popovers
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [outreachMenuOpen, setOutreachMenuOpen] = useState(false);

  // Save to Storage Modal State
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [storageLoadingFolders, setStorageLoadingFolders] = useState(false);
  const [storageFolders, setStorageFolders] = useState<StorageFolder[]>([]);
  const [storageMode, setStorageMode] = useState<'new' | 'existing'>('new');
  const [existingFolderId, setExistingFolderId] = useState('');
  const [parentFolderId, setParentFolderId] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [defaultStatus, setDefaultStatus] = useState<ShortlistStatus>('To Call');
  const [isSavingToStorage, setIsSavingToStorage] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);
  const outreachMenuRef = useRef<HTMLDivElement | null>(null);
  const snackbarTimerRef = useRef<number | null>(null);

  const showSnackbar = useCallback((message: string, showOpenStorage = false) => {
    setSnackbar({ message, showOpenStorage });
    if (snackbarTimerRef.current) window.clearTimeout(snackbarTimerRef.current);
    snackbarTimerRef.current = window.setTimeout(() => {
      setSnackbar(null);
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (snackbarTimerRef.current) window.clearTimeout(snackbarTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const closeMenus = (event: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(event.target as Node)) {
        setDownloadMenuOpen(false);
      }
      if (outreachMenuRef.current && !outreachMenuRef.current.contains(event.target as Node)) {
        setOutreachMenuOpen(false);
      }
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(MATCHER_CACHE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          jdText?: string;
          result?: TriageBatchResponse | null;
          savedFolderByKey?: Record<string, string>;
        };
        if (typeof parsed.jdText === 'string') setJdText(parsed.jdText);
        if (parsed.result && parsed.result.jdCriteria) setResult(parsed.result);
        if (parsed.savedFolderByKey && typeof parsed.savedFolderByKey === 'object') {
          setSavedFolderByKey(parsed.savedFolderByKey);
        }
      }
    } catch {
      // Ignore cache error
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        MATCHER_CACHE_KEY,
        JSON.stringify({ jdText, result, savedFolderByKey })
      );
    } catch {
      // Ignore cache error
    }
  }, [jdText, result, savedFolderByKey]);

  const fileLookup = useMemo(() => buildResumeFileLookup(files), [files]);

  const allCandidates = useMemo(() => {
    if (!result) return [];
    return [...result.top25, ...result.secondBatch];
  }, [result]);

  const selectedCandidates = useMemo(() => {
    return allCandidates.filter((c) => selectedKeys.has(getCandidateSelectionKey(c)));
  }, [allCandidates, selectedKeys]);

  const defaultShortlistName = useMemo(() => {
    const domain = result?.jdCriteria?.core_domain?.trim() || 'Candidates';
    return `${domain} - Shortlist`.slice(0, 72);
  }, [result]);

  const addFiles = useCallback((incoming: FileList | File[]) => {
    setError(null);
    const incomingArr = Array.from(incoming);
    const valid = incomingArr.filter(isAcceptedResumeFile);
    const rejectedCount = incomingArr.length - valid.length;

    if (rejectedCount > 0) {
      setError(`Skipped ${rejectedCount} unsupported file(s). Only PDF and DOCX resumes are accepted.`);
    }

    if (valid.length === 0) return;

    setFiles((prev) => {
      const existingNames = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const file of valid) {
        const sig = `${file.name}:${file.size}`;
        if (!existingNames.has(sig) && next.length < MAX_FILES) {
          existingNames.add(sig);
          next.push(file);
        }
      }
      if (prev.length + valid.length > MAX_FILES) {
        setError(`Batch cap is ${MAX_FILES} resumes at once.`);
      }
      return next;
    });
  }, []);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleClear = () => {
    setJdText('');
    setMustHaveInput('');
    setPrimaryInput('');
    setSecondaryInput('');
    setMinExpInput('');
    setMaxExpInput('');
    setStrictExpGate(false);
    setAutoFillNotice(null);
    setFiles([]);
    setResult(null);
    setError(null);
    setSecondBatchOpen(false);
    setNearMissesOpen(false);
    setSelectedKeys(new Set());
    setSavedFolderByKey({});
    try {
      sessionStorage.removeItem(MATCHER_CACHE_KEY);
    } catch {
      // Ignore cache error
    }
  };

  const handleAutoFillFromJd = async () => {
    if (jdText.trim().length < 30) {
      setError('Paste at least 30 characters of a Job Description before auto-filling.');
      return;
    }

    setIsAutoFilling(true);
    setError(null);
    setAutoFillNotice(null);

    try {
      const response = await fetch('/api/cv-match/autofill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jdText: jdText.trim() }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        data?: {
          core_domain: string;
          must_have_skills: string[];
          primary_skills: string[];
          secondary_skills: string[];
          min_exp?: number | null;
          max_exp?: number | null;
        };
        error?: string;
      };

      if (!response.ok || !payload.data) {
        setError(payload.error || 'Could not extract skills from JD right now.');
        return;
      }

      setMustHaveInput(payload.data.must_have_skills.join(', '));
      setPrimaryInput(payload.data.primary_skills.join(', '));
      setSecondaryInput(payload.data.secondary_skills.join(', '));
      if (typeof payload.data.min_exp === 'number') setMinExpInput(String(payload.data.min_exp));
      if (typeof payload.data.max_exp === 'number') setMaxExpInput(String(payload.data.max_exp));
      const totalExtracted =
        payload.data.must_have_skills.length +
        payload.data.primary_skills.length +
        payload.data.secondary_skills.length;
      setAutoFillNotice(
        totalExtracted > 0
          ? `Filled ${payload.data.must_have_skills.length} Must-Have · ${payload.data.primary_skills.length} Primary · ${payload.data.secondary_skills.length} Secondary`
          : 'No standard skills detected'
      );
    } catch {
      setError('Network error while extracting skill tiers from JD.');
    } finally {
      setIsAutoFilling(false);
    }
  };

  const handleToggleOne = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleToggleMany = useCallback((keys: string[], shouldSelect: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (shouldSelect) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  }, []);

  const handleSelectTop25 = () => {
    if (!result) return;
    setSelectedKeys(new Set(result.top25.map((c) => getCandidateSelectionKey(c))));
  };

  const handleSelectAllQualified = () => {
    if (!result) return;
    setSelectedKeys(new Set(allCandidates.map((c) => getCandidateSelectionKey(c))));
  };

  const handleMatchCandidates = async () => {
    if (jdText.trim().length < 30) {
      setError('Please paste at least 30 characters of a Job Description.');
      return;
    }
    if (files.length === 0) {
      setError('Please upload at least 1 PDF or DOCX resume.');
      return;
    }

    setIsMatching(true);
    setError(null);
    setSecondBatchOpen(false);
    setSelectedKeys(new Set());
    setSavedFolderByKey({});

    try {
      const formData = new FormData();
      formData.append('jdText', jdText.trim());
      formData.append('preferOllama', 'true');
      if (mustHaveInput.trim()) formData.append('mustHaveSkills', mustHaveInput.trim());
      if (primaryInput.trim()) formData.append('primarySkills', primaryInput.trim());
      if (secondaryInput.trim()) formData.append('secondarySkills', secondaryInput.trim());
      if (minExpInput.trim()) formData.append('minExp', minExpInput.trim());
      if (maxExpInput.trim()) formData.append('maxExp', maxExpInput.trim());
      if (strictExpGate) formData.append('strictExpGate', 'true');
      for (const file of files) {
        formData.append('resumes', file);
      }

      const response = await fetch('/api/cv-match', {
        method: 'POST',
        body: formData,
      });

      const rawText = await response.text();
      let payload: { data?: TriageBatchResponse; error?: string } = {};
      if (rawText) {
        try {
          payload = JSON.parse(rawText) as { data?: TriageBatchResponse; error?: string };
        } catch {
          payload = {};
        }
      }

      if (!response.ok || !payload.data) {
        if (response.status === 413) {
          setError(
            'Upload batch is too large for the serverless limit (~4.5 MB on Vercel). Try uploading fewer or smaller resume files at a time.'
          );
        } else if (response.status === 404) {
          setError(
            'CV Matcher API endpoint (/api/cv-match) is not deployed yet on this host. Redeploy the latest code to Vercel and try again.'
          );
        } else if (response.status === 504) {
          setError('CV triage timed out. Try running a smaller batch of resumes.');
        } else {
          setError(
            payload.error || `Could not evaluate resumes right now (HTTP ${response.status}).`
          );
        }
        return;
      }

      setResult(payload.data);
    } catch {
      setError('Network error while running candidate triage. Please try again.');
    } finally {
      setIsMatching(false);
    }
  };

  const fetchExcelBlob = useCallback(async (payload: TriageBatchResponse): Promise<Blob | null> => {
    try {
      const response = await fetch('/api/cv-match/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result: payload }),
      });
      if (!response.ok) return null;
      return await response.blob();
    } catch {
      return null;
    }
  }, []);

  const handleExportExcel = async (onlySelected = false) => {
    if (!result || isExporting) return;
    if (onlySelected && selectedCandidates.length === 0) return;

    setIsExporting(true);
    setDownloadMenuOpen(false);
    setError(null);
    try {
      const payload = onlySelected
        ? buildFilteredWorkbookPayload(result, selectedCandidates)
        : result;

      const response = await fetch('/api/cv-match/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result: payload }),
      });

      if (!response.ok) {
        const rawErr = await response.text().catch(() => '');
        let errPayload: { error?: string } = {};
        if (rawErr) {
          try {
            errPayload = JSON.parse(rawErr) as { error?: string };
          } catch {
            errPayload = {};
          }
        }
        if (response.status === 404) {
          setError(
            'Excel export endpoint (/api/cv-match/export) is not deployed yet on this host. Redeploy the latest code to Vercel.'
          );
        } else {
          setError(errPayload.error || `Failed to generate Excel workbook (HTTP ${response.status}).`);
        }
        return;
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = onlySelected
        ? `${sanitizeSlug(defaultShortlistName)}-Summary.xlsx`
        : 'JD_vs_Candidate_Triage_Consolidated.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      showSnackbar(
        onlySelected
          ? `Exported ${selectedCandidates.length} selected candidate(s) to Excel`
          : 'Exported full results workbook'
      );
    } catch {
      setError('Network error while exporting consolidated spreadsheet.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadOne = useCallback(
    (cand: EvaluatedCandidate) => {
      setError(null);
      const outcome = downloadSingleCandidateResume(cand, fileLookup);
      if (!outcome.ok) {
        setError(outcome.error);
        return;
      }
      showSnackbar(`Downloaded ${outcome.filename}`);
    },
    [fileLookup, showSnackbar]
  );

  const handleDownloadZip = async () => {
    if (!result || selectedCandidates.length === 0 || isZipping) return;
    setIsZipping(true);
    setDownloadMenuOpen(false);
    setError(null);
    try {
      const xlsxBlob = await fetchExcelBlob(
        buildFilteredWorkbookPayload(result, selectedCandidates)
      );
      const outcome = await downloadShortlistZipPackage({
        candidates: selectedCandidates,
        fileLookup,
        folderLabel: defaultShortlistName,
        xlsxBlob,
      });

      if (outcome.missingResumes > 0 && outcome.includedResumes === 0) {
        showSnackbar(
          `Downloaded ${outcome.zipName} with summary sheet (re-drop PDFs/DOCX to include original files)`
        );
      } else if (outcome.missingResumes > 0) {
        showSnackbar(
          `Downloaded ${outcome.zipName} (${outcome.includedResumes} resume(s) + summary · ${outcome.missingResumes} original file(s) missing)`
        );
      } else {
        showSnackbar(
          `Downloaded ${outcome.zipName} (${outcome.includedResumes} resume(s) + summary)`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build .zip package.');
    } finally {
      setIsZipping(false);
    }
  };

  const openSaveToStorageModal = async () => {
    if (selectedCandidates.length === 0) return;
    setDownloadMenuOpen(false);
    setOutreachMenuOpen(false);
    setError(null);
    setStorageModalOpen(true);
    setNewFolderName((prev) => prev || defaultShortlistName);

    const uid = auth.currentUser?.uid;
    if (!uid) {
      setStorageFolders([]);
      return;
    }

    setStorageLoadingFolders(true);
    try {
      const snapshot = await loadUserStorageWorkspace(uid);
      setStorageFolders(snapshot.folders);
      const shortlistsFolder = snapshot.folders.find(
        (f) => f.parentId === '' && f.name.trim().toLowerCase() === 'shortlists'
      );
      if (shortlistsFolder) {
        setParentFolderId(shortlistsFolder.id);
      }
      if (snapshot.folders.length > 0 && !existingFolderId) {
        setExistingFolderId(snapshot.folders[0].id);
      }
    } catch {
      setStorageFolders([]);
    } finally {
      setStorageLoadingFolders(false);
    }
  };

  const handleConfirmSaveToStorage = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setError('Please sign in to save shortlisted candidates to Storage.');
      return;
    }
    if (selectedCandidates.length === 0) return;

    setIsSavingToStorage(true);
    setError(null);
    try {
      const { folder, allFiles } = await ensureShortlistFolder({
        uid,
        existingFolderId: storageMode === 'existing' ? existingFolderId : undefined,
        newFolderName: storageMode === 'new' ? newFolderName : undefined,
        parentFolderId: storageMode === 'new' ? parentFolderId : '',
      });

      const outcome = await saveCandidatesToStorageFolder({
        uid,
        folder,
        allFiles,
        candidates: selectedCandidates,
        fileLookup,
        defaultStatus,
        tagLabel: sanitizeSlug(folder.name, 'Shortlist'),
      });

      setSavedFolderByKey((prev) => {
        const next = { ...prev };
        for (const cand of selectedCandidates) {
          next[getCandidateSelectionKey(cand)] = outcome.folderName;
        }
        return next;
      });

      setStorageModalOpen(false);
      const parts: string[] = [];
      if (outcome.savedCount > 0) {
        parts.push(`Saved ${outcome.savedCount} to ${outcome.folderName}`);
      }
      if (outcome.skippedDuplicates.length > 0) {
        parts.push(`Skipped ${outcome.skippedDuplicates.length} duplicate(s)`);
      }
      if (outcome.missingBinaryCount > 0 && outcome.savedCount > 0) {
        parts.push(`${outcome.missingBinaryCount} saved as summary note only`);
      }
      showSnackbar(parts.join(' · ') || 'No new candidates to add', true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save shortlist to Storage.');
    } finally {
      setIsSavingToStorage(false);
    }
  };

  const handleOutreachHandoff = (target: 'email-outreach' | 'whatsapp-outreach' | 'mobile-contacts-sync') => {
    setOutreachMenuOpen(false);
    if (selectedCandidates.length === 0) return;

    if (target === 'email-outreach') {
      const uid = auth.currentUser?.uid || 'anon';
      const outcome = handoffCandidatesToEmailOutreach(selectedCandidates, uid);
      if (outcome.count === 0) {
        setError('None of the selected candidates have an email address.');
        return;
      }
      showSnackbar(
        `Loaded ${outcome.count} candidate(s) into Email Outreach${
          outcome.skippedNoEmail > 0 ? ` (${outcome.skippedNoEmail} without email skipped)` : ''
        }`
      );
      onNavigateModule?.('email-outreach');
      return;
    }

    if (target === 'whatsapp-outreach') {
      const outcome = handoffCandidatesToWhatsAppOutreach(selectedCandidates);
      if (outcome.count === 0) {
        setError('None of the selected candidates have a valid phone number.');
        return;
      }
      showSnackbar(
        `Loaded ${outcome.count} candidate(s) into WhatsApp Outreach${
          outcome.skippedNoPhone > 0 ? ` (${outcome.skippedNoPhone} without phone skipped)` : ''
        }`
      );
      onNavigateModule?.('whatsapp-outreach');
      return;
    }

    const roleName = result?.jdCriteria?.core_domain || 'Shortlist';
    const outcome = handoffCandidatesToMobileContactsSync(selectedCandidates, roleName, '');
    if (outcome.count === 0) {
      setError('None of the selected candidates have a valid phone number.');
      return;
    }
    showSnackbar(
      `Loaded ${outcome.count} candidate(s) into Mobile Contact Sync (${roleName})`
    );
    onNavigateModule?.('mobile-contacts-sync');
  };

  const storageFolderOptions = useMemo(
    () => buildFolderDepthOptions(storageFolders),
    [storageFolders]
  );

  const totalBucketCount = useMemo(() => {
    if (!result) return 0;
    const d = result.distribution;
    return (
      d.bucket100_80 +
      d.bucket79_60 +
      d.bucket59_40 +
      d.bucket39_20 +
      d.bucket19_0_dropped
    );
  }, [result]);

  const bucketItems = useMemo(() => {
    if (!result) return [];
    const d = result.distribution;
    const total = Math.max(totalBucketCount, 1);
    return [
      {
        label: '100–80%',
        count: d.bucket100_80,
        pct: Math.round((d.bucket100_80 / total) * 100),
        barClass: 'bg-emerald-500',
        chipClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      },
      {
        label: '79–60%',
        count: d.bucket79_60,
        pct: Math.round((d.bucket79_60 / total) * 100),
        barClass: 'bg-[#2859c5]',
        chipClass: 'bg-blue-50 text-[#1a47a8] border-blue-200',
      },
      {
        label: '59–40%',
        count: d.bucket59_40,
        pct: Math.round((d.bucket59_40 / total) * 100),
        barClass: 'bg-amber-400',
        chipClass: 'bg-amber-50 text-amber-800 border-amber-200',
      },
      {
        label: '39–20%',
        count: d.bucket39_20,
        pct: Math.round((d.bucket39_20 / total) * 100),
        barClass: 'bg-orange-400',
        chipClass: 'bg-orange-50 text-orange-800 border-orange-200',
      },
      {
        label: '19–0% (Dropped)',
        count: d.bucket19_0_dropped,
        pct: Math.round((d.bucket19_0_dropped / total) * 100),
        barClass: 'bg-slate-400',
        chipClass: 'bg-slate-100 text-slate-700 border-slate-200',
      },
    ];
  }, [result, totalBucketCount]);

  return (
    <div className={`max-w-[1140px] mx-auto space-y-6 ${selectedCandidates.length > 0 ? 'pb-24' : 'pb-8'}`}>
      {/* Input Workspace */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              JD to CV Matcher
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClear}
              disabled={!jdText && !mustHaveInput && !primaryInput && !secondaryInput && !minExpInput && !maxExpInput && files.length === 0 && !result}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3 py-2 text-[12.5px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              disabled={!result || isExporting}
              onClick={() => void handleExportExcel(false)}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3.5 py-2 text-[12.5px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2859c5]" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              )}
              <span>Export All Results (.xlsx)</span>
            </button>

            <button
              type="button"
              disabled={isMatching || jdText.trim().length < 30 || files.length === 0}
              onClick={() => void handleMatchCandidates()}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-50 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              {isMatching ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{isMatching ? 'Evaluating Batch…' : 'Match Candidates'}</span>
            </button>
          </div>
        </div>

        {/* Pre-flight summary */}
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-100 py-2 text-[12px] text-slate-600">
          <span className="tabular-nums">
            <strong className="font-semibold text-[#131b2e]">
              {countParsedSkills(mustHaveInput) || 'Auto'}
            </strong>{' '}
            Must-Have ·{' '}
            <strong className="font-semibold text-[#131b2e]">
              {countParsedSkills(primaryInput) || 'Auto'}
            </strong>{' '}
            Primary ·{' '}
            <strong className="font-semibold text-[#131b2e]">
              {countParsedSkills(secondaryInput) || 'Auto'}
            </strong>{' '}
            Secondary ·{' '}
            <strong className="font-semibold text-[#131b2e]">{files.length}</strong> CV
            {files.length === 1 ? '' : 's'} ready
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Left Column: 1. JD Textarea + 3 Optional Skill Override Boxes */}
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="matcher-jd-textarea" className="text-[13px] font-bold text-[#131b2e]">
                  1. Job Description
                </label>
                {recentJd && jdText.trim() !== recentJd.trim() && (
                  <button
                    type="button"
                    onClick={() => setJdText(recentJd)}
                    className="text-[12px] font-semibold text-[#2859c5] hover:underline cursor-pointer"
                  >
                    Use recent JD from Simplified JD
                  </button>
                )}
              </div>
              <textarea
                id="matcher-jd-textarea"
                value={jdText}
                onChange={(e) => setJdText(e.target.value)}
                rows={7}
                maxLength={18000}
                placeholder="Paste the full client Job Description here..."
                className="w-full rounded-[10px] border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[13.5px] leading-[1.55] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15 resize-y min-h-[155px]"
              />
            </div>

            {/* Optional Skill Tier Overrides */}
            <div className="rounded-[10px] border border-slate-200/90 bg-slate-50/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-bold text-[#131b2e]">Match Criteria</p>
                <button
                  type="button"
                  disabled={isAutoFilling || jdText.trim().length < 30}
                  onClick={() => void handleAutoFillFromJd()}
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 px-2.5 py-1.5 text-[12px] font-semibold text-[#2859c5] cursor-pointer whitespace-nowrap"
                >
                  {isAutoFilling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isAutoFilling ? 'Extracting…' : 'Auto-fill from JD'}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label
                    htmlFor="matcher-must-have"
                    className="block text-[12px] font-semibold text-[#131b2e] mb-1"
                  >
                    Must-Have Skills
                  </label>
                  <input
                    id="matcher-must-have"
                    type="text"
                    value={mustHaveInput}
                    onChange={(e) => setMustHaveInput(e.target.value)}
                    placeholder="Java, Spring Boot"
                    className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15"
                  />
                </div>

                <div>
                  <label
                    htmlFor="matcher-primary-skills"
                    className="block text-[12px] font-semibold text-[#131b2e] mb-1"
                  >
                    Primary Skills
                  </label>
                  <input
                    id="matcher-primary-skills"
                    type="text"
                    value={primaryInput}
                    onChange={(e) => setPrimaryInput(e.target.value)}
                    placeholder="Microservices, Kafka, PostgreSQL, REST APIs"
                    className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15"
                  />
                </div>

                <div>
                  <label
                    htmlFor="matcher-secondary-skills"
                    className="block text-[12px] font-semibold text-[#131b2e] mb-1"
                  >
                    Secondary Skills
                  </label>
                  <input
                    id="matcher-secondary-skills"
                    type="text"
                    value={secondaryInput}
                    onChange={(e) => setSecondaryInput(e.target.value)}
                    placeholder="AWS, Docker, Kubernetes"
                    className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5 items-end pt-0.5">
                  <div>
                    <label
                      htmlFor="matcher-min-exp"
                      className="block text-[12px] font-semibold text-[#131b2e] mb-1"
                    >
                      Min Exp (yrs)
                    </label>
                    <input
                      id="matcher-min-exp"
                      type="number"
                      min={0}
                      max={40}
                      value={minExpInput}
                      onChange={(e) => setMinExpInput(e.target.value)}
                      placeholder="5"
                      className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 tabular-nums focus:border-[#2859c5] focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="matcher-max-exp"
                      className="block text-[12px] font-semibold text-[#131b2e] mb-1"
                    >
                      Max Exp (yrs)
                    </label>
                    <input
                      id="matcher-max-exp"
                      type="number"
                      min={0}
                      max={45}
                      value={maxExpInput}
                      onChange={(e) => setMaxExpInput(e.target.value)}
                      placeholder="8"
                      className="w-full rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[13px] text-[#131b2e] placeholder:text-slate-400 tabular-nums focus:border-[#2859c5] focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15"
                    />
                  </div>
                  <label className="flex items-center gap-2 h-[38px] px-2.5 rounded-[8px] border border-slate-200 bg-white text-[12px] font-medium text-[#131b2e] cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={strictExpGate}
                      onChange={(e) => setStrictExpGate(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#2859c5] cursor-pointer"
                    />
                    <span>Strict Exp</span>
                  </label>
                </div>
              </div>

              {autoFillNotice && (
                <p className="text-[11.5px] font-medium text-emerald-700">{autoFillNotice}</p>
              )}
            </div>
          </div>

          {/* Right Column: 2. Drag-and-drop PDF/DOCX zone */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#131b2e]">
                2. Candidate Resumes (Up to {MAX_FILES} PDF / DOCX)
              </span>
              <span className="text-[12px] font-medium text-slate-500 tabular-nums">
                {files.length} / {MAX_FILES} selected
              </span>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-[10px] border-2 border-dashed p-5 min-h-[340px] flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-[#2859c5] bg-[#f4f8ff]'
                  : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => {
                  if (e.target.files?.length) addFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <UploadCloud className="w-7 h-7 text-[#2859c5] mb-2" aria-hidden="true" />
              <p className="text-[13.5px] font-semibold text-[#131b2e]">
                Drop PDF or DOCX resumes, or click to browse
              </p>
            </div>

            {files.length > 0 && (
              <div className="max-h-[124px] overflow-y-auto flex flex-wrap gap-1.5 pt-1">
                {files.map((file, idx) => (
                  <span
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 max-w-[230px]"
                  >
                    <FileText className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{file.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveFile(idx);
                      }}
                      aria-label={`Remove ${file.name}`}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[9px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-700 flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-red-500 hover:text-red-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* Results Area */}
      {result && (
        <div className="space-y-6">
          {/* 1. Horizontal Score Distribution Bar (100% down to 0%) */}
          <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[15.5px] font-bold text-[#131b2e]">
                  Score Distribution ({result.uniqueProfilesCount} unique from {result.totalUploaded} files)
                </h2>
                <p className="text-[12.5px] text-slate-500 mt-0.5">
                  Domain: <span className="font-semibold text-slate-700">{result.jdCriteria.core_domain}</span>
                  {result.duplicateMerges.length > 0
                    ? ` · ${result.duplicateMerges.length} duplicate(s) silently merged`
                    : ''}
                  {` · ${result.droppedCount} dropped at gate`}
                </p>
                {(result.jdCriteria.must_have_skills.length > 0 ||
                  (result.jdCriteria.primary_skills?.length ?? 0) > 0 ||
                  result.jdCriteria.secondary_skills.length > 0) && (
                  <p className="text-[11.5px] text-slate-500 mt-1">
                    {result.jdCriteria.must_have_skills.length > 0 && (
                      <>
                        <span className="font-semibold text-slate-700">Must-Have:</span>{' '}
                        {result.jdCriteria.must_have_skills.join(', ')}
                      </>
                    )}
                    {(result.jdCriteria.primary_skills?.length ?? 0) > 0 && (
                      <>
                        {result.jdCriteria.must_have_skills.length > 0 ? ' · ' : ''}
                        <span className="font-semibold text-slate-700">Primary:</span>{' '}
                        {result.jdCriteria.primary_skills?.join(', ')}
                      </>
                    )}
                    {result.jdCriteria.secondary_skills.length > 0 && (
                      <>
                        {' · '}
                        <span className="font-semibold text-slate-700">Secondary:</span>{' '}
                        {result.jdCriteria.secondary_skills.join(', ')}
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="h-4 w-full rounded-[6px] overflow-hidden bg-slate-100 flex">
              {bucketItems.map(
                (bucket) =>
                  bucket.count > 0 && (
                    <div
                      key={bucket.label}
                      style={{ width: `${Math.max(bucket.pct, 4)}%` }}
                      title={`${bucket.label}: ${bucket.count} candidate(s)`}
                      className={`${bucket.barClass} h-full transition-all border-r border-white/40 last:border-r-0`}
                    />
                  )
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {bucketItems.map((bucket) => (
                <div
                  key={bucket.label}
                  className={`rounded-[8px] border px-3 py-2 flex items-center justify-between gap-2 ${bucket.chipClass}`}
                >
                  <span className="text-[12px] font-semibold whitespace-nowrap">{bucket.label}</span>
                  <span className="text-[14px] font-bold tabular-nums">{bucket.count}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Circuit Breaker: 0 Qualified Matches */}
          {result.circuitBreaker.zeroMatches ? (
            <section className="rounded-[14px] border border-amber-200 bg-amber-50/50 p-5 sm:p-6 space-y-4">
              <div>
                <h2 className="text-[15.5px] font-bold text-[#131b2e]">
                  0 Qualified Matches Passed the Domain Gate
                </h2>
                <p className="text-[13px] text-slate-600 mt-0.5">
                  All {result.droppedCount} unique file(s) were filtered out before deep scoring. Review the drop breakdown and closest near-misses below.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-slate-500">
                  Drop-Reason Breakdown
                </p>
                <div className="space-y-1.5">
                  {result.dropReasonBreakdown.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-[8px] border border-amber-200/80 bg-white px-3.5 py-2 flex items-center justify-between gap-3 text-[13px]"
                    >
                      <span className="text-slate-700">{item.reason}</span>
                      <span className="font-bold text-[#131b2e] tabular-nums">{item.count}</span>
                    </div>
                  ))}
                </div>
              </div>

              {result.nearMisses.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-slate-500">
                    Top 2 Near-Misses
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {result.nearMisses.map((nm, idx) => (
                      <div
                        key={idx}
                        className="rounded-[10px] border border-slate-200 bg-white p-3.5 space-y-1"
                      >
                        <p className="text-[13.5px] font-bold text-[#131b2e]">{nm.candidateName}</p>
                        <p className="text-[12px] text-slate-500">{nm.detectedDomain} · {nm.filename}</p>
                        <p className="text-[12.5px] text-slate-700">{nm.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : (
            <>
              {/* Consolidated Sheet Export Prompt Banner */}
              <section className="rounded-[12px] border border-[#2859c5]/25 bg-[#f6f9ff] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[14px] font-bold text-[#131b2e]">
                    Export all results to a consolidated spreadsheet?
                  </p>
                  <p className="text-[12.5px] text-slate-600">
                    Includes columns: Rank, Name, Phone, Email, Match %, Exp (Yrs), Location, Company / End-Client, Primary Matched, Primary Missing, Why It Matches, and What to Check.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportExcel(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {isExporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isExporting ? 'Exporting…' : 'Export .xlsx Workbook'}</span>
                </button>
              </section>

              {/* 2. Top 25% Qualified Candidates Table */}
              <section className="rounded-[14px] border border-slate-200/90 bg-white overflow-hidden">
                <div className="border-b border-slate-200/80 px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                  <div>
                    <h2 className="text-[16px] font-bold text-[#131b2e]">
                      Top 25% Shortlist ({result.top25.length} of {result.qualifiedCount} qualified)
                    </h2>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      Select candidates to download a .zip pack, save to a Storage folder, or send to outreach.
                    </p>
                  </div>

                  {/* Quick-select controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleSelectTop25}
                      className="h-8 px-3 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 text-[12px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
                    >
                      Select Top 25%
                    </button>
                    <button
                      type="button"
                      onClick={handleSelectAllQualified}
                      className="h-8 px-3 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 text-[12px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
                    >
                      Select All ({allCandidates.length})
                    </button>
                    {selectedKeys.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedKeys(new Set())}
                        className="h-8 px-2.5 rounded-[7px] text-[12px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <CandidateRowsTable
                  rows={result.top25}
                  selectedKeys={selectedKeys}
                  savedFolderByKey={savedFolderByKey}
                  onToggleOne={handleToggleOne}
                  onToggleMany={handleToggleMany}
                  onDownloadOne={handleDownloadOne}
                />
              </section>

              {/* 3. 2nd Batch Drawer */}
              {result.secondBatch.length > 0 && (
                <section className="rounded-[14px] border border-slate-200/90 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setSecondBatchOpen((v) => !v)}
                    aria-expanded={secondBatchOpen}
                    className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Users className="w-4 h-4 text-[#2859c5] shrink-0" aria-hidden="true" />
                      <div>
                        <span className="text-[15px] font-bold text-[#131b2e]">
                          2nd Batch Drawer ({result.secondBatch.length} remaining contenders)
                        </span>
                        <p className="text-[12px] text-slate-500 mt-0.5">
                          Work the Top 25% first, then expand the remaining ranked pool on demand.
                        </p>
                      </div>
                    </div>
                    {secondBatchOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {secondBatchOpen && (
                    <div className="border-t border-slate-200/80">
                      <CandidateRowsTable
                        rows={result.secondBatch}
                        selectedKeys={selectedKeys}
                        savedFolderByKey={savedFolderByKey}
                        onToggleOne={handleToggleOne}
                        onToggleMany={handleToggleMany}
                        onDownloadOne={handleDownloadOne}
                      />
                    </div>
                  )}
                </section>
              )}

              {/* 4. Near-Misses Review Drawer (borderline / related-stack / header-only / low-text PDFs) */}
              {result.nearMisses.length > 0 && (
                <section className="rounded-[14px] border border-amber-200/90 bg-amber-50/40 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setNearMissesOpen((v) => !v)}
                    aria-expanded={nearMissesOpen}
                    className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-amber-50/70 transition-colors cursor-pointer"
                  >
                    <div>
                      <span className="text-[14.5px] font-bold text-[#131b2e]">
                        Near-Misses to Review ({result.nearMisses.length})
                      </span>
                    </div>
                    {nearMissesOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {nearMissesOpen && (
                    <div className="border-t border-amber-200/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {result.nearMisses.map((nm, idx) => (
                        <div
                          key={`${nm.filename}-${idx}`}
                          className="rounded-[10px] border border-amber-200/80 bg-white p-3.5 space-y-1"
                        >
                          <p className="text-[13.5px] font-bold text-[#131b2e]">{nm.candidateName}</p>
                          <p className="text-[12px] text-slate-500">
                            {nm.detectedDomain} · {nm.filename}
                          </p>
                          <p className="text-[12.5px] text-slate-700">{nm.reason}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Slim Sticky Floating Action Bar (visible only when 1+ candidates selected) */}
      {selectedCandidates.length > 0 && (
        <div
          role="region"
          aria-label="Selected candidate actions"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 rounded-full bg-[#202124] text-white shadow-2xl px-3 sm:px-4 h-12 flex items-center gap-1.5 sm:gap-2.5 max-w-[95vw]"
        >
          <span className="text-[13px] font-semibold pl-1.5 pr-1 whitespace-nowrap tabular-nums">
            {selectedCandidates.length} selected
          </span>

          <span className="h-5 w-px bg-white/20 shrink-0" aria-hidden="true" />

          {/* Download Menu (.zip vs Excel Only) */}
          <div className="relative" ref={downloadMenuRef}>
            <button
              type="button"
              disabled={isZipping || isExporting}
              onClick={(e) => {
                e.stopPropagation();
                setOutreachMenuOpen(false);
                setDownloadMenuOpen((prev) => !prev);
              }}
              className="h-8 px-3 rounded-full hover:bg-white/15 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {isZipping || isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Download</span>
              <ChevronDown className="w-3 h-3 opacity-80" aria-hidden="true" />
            </button>

            {downloadMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-full left-0 mb-2 w-60 rounded-[12px] bg-white text-[#202124] border border-slate-200 shadow-2xl py-1.5 text-[13px]"
              >
                <button
                  type="button"
                  onClick={() => void handleDownloadZip()}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#f1f3f4] flex items-start gap-2.5 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#1a73e8] mt-0.5 shrink-0" />
                  <span>
                    <span className="block font-medium">Download .zip Pack</span>
                    <span className="block text-[11.5px] text-[#5f6368]">
                      Renamed resumes + summary Excel
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportExcel(true)}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#f1f3f4] flex items-start gap-2.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                  <span>
                    <span className="block font-medium">Excel Only (Selected)</span>
                    <span className="block text-[11.5px] text-[#5f6368]">
                      {selectedCandidates.length} selected row(s)
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Save to Storage */}
          <button
            type="button"
            onClick={() => void openSaveToStorageModal()}
            className="h-8 px-3 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Save to Storage</span>
          </button>

          {/* Outreach Handoff Menu */}
          <div className="relative" ref={outreachMenuRef}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDownloadMenuOpen(false);
                setOutreachMenuOpen((prev) => !prev);
              }}
              className="h-8 px-3 rounded-full hover:bg-white/15 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Outreach</span>
              <ChevronDown className="w-3 h-3 opacity-80" aria-hidden="true" />
            </button>

            {outreachMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-full right-0 mb-2 w-60 rounded-[12px] bg-white text-[#202124] border border-slate-200 shadow-2xl py-1.5 text-[13px]"
              >
                <button
                  type="button"
                  onClick={() => handleOutreachHandoff('email-outreach')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
                >
                  <Mail className="w-4 h-4 text-[#2859c5] shrink-0" />
                  <span>Send to Email Outreach</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOutreachHandoff('whatsapp-outreach')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4 text-green-700 shrink-0" />
                  <span>Send to WhatsApp Outreach</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOutreachHandoff('mobile-contacts-sync')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Send to Mobile Contact Sync</span>
                </button>
              </div>
            )}
          </div>

          <span className="h-5 w-px bg-white/20 shrink-0 hidden sm:block" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setSelectedKeys(new Set())}
            aria-label="Clear selection"
            title="Clear selection"
            className="w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Save to Storage Folder Picker Modal */}
      {storageModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => !isSavingToStorage && setStorageModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-medium text-[#202124]">
                  Save {selectedCandidates.length} candidate{selectedCandidates.length === 1 ? '' : 's'} to Storage
                </h3>
                <p className="text-[12.5px] text-[#5f6368] mt-0.5">
                  Saves renamed resumes and updates Shortlist_Notes.md (duplicates skipped automatically).
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSavingToStorage && setStorageModalOpen(false)}
                aria-label="Close dialog"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-400 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {storageLoadingFolders ? (
              <div className="py-8 flex items-center justify-center gap-2 text-[13px] text-[#5f6368]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1a73e8]" />
                <span>Loading folders...</span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-1 p-1 rounded-[10px] bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setStorageMode('new')}
                    className={`flex-1 h-8 rounded-[7px] text-[12.5px] font-medium transition cursor-pointer ${
                      storageMode === 'new'
                        ? 'bg-white text-[#202124] shadow-xs'
                        : 'text-[#5f6368] hover:text-[#202124]'
                    }`}
                  >
                    New folder
                  </button>
                  <button
                    type="button"
                    disabled={storageFolders.length === 0}
                    onClick={() => setStorageMode('existing')}
                    className={`flex-1 h-8 rounded-[7px] text-[12.5px] font-medium transition cursor-pointer disabled:opacity-45 ${
                      storageMode === 'existing'
                        ? 'bg-white text-[#202124] shadow-xs'
                        : 'text-[#5f6368] hover:text-[#202124]'
                    }`}
                  >
                    Existing folder ({storageFolders.length})
                  </button>
                </div>

                {storageMode === 'new' ? (
                  <>
                    <div>
                      <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                        Shortlist folder name
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="e.g., JAVA - Shortlist"
                        autoFocus
                        className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:outline-none text-[13.5px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                        Place inside
                      </label>
                      <select
                        value={parentFolderId}
                        onChange={(e) => setParentFolderId(e.target.value)}
                        className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                      >
                        <option value="">My files (top level)</option>
                        {storageFolderOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                      Choose existing folder
                    </label>
                    <select
                      value={existingFolderId}
                      onChange={(e) => setExistingFolderId(e.target.value)}
                      className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                    >
                      {storageFolderOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                    Initial candidate status (recorded in Shortlist_Notes.md)
                  </label>
                  <select
                    value={defaultStatus}
                    onChange={(e) => setDefaultStatus(e.target.value as ShortlistStatus)}
                    className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                  >
                    {SHORTLIST_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isSavingToStorage}
                onClick={() => setStorageModalOpen(false)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#5f6368] hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isSavingToStorage ||
                  storageLoadingFolders ||
                  (storageMode === 'new' ? !newFolderName.trim() : !existingFolderId)
                }
                onClick={() => void handleConfirmSaveToStorage()}
                className="h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55"
              >
                {isSavingToStorage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderPlus className="w-3.5 h-3.5" />
                )}
                <span>{isSavingToStorage ? 'Saving...' : 'Save shortlist'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Snackbar Notification */}
      {snackbar && (
        <div
          role="status"
          className={`fixed left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-[8px] bg-[#202124] text-white text-[13px] shadow-xl flex items-center gap-3 max-w-[92vw] ${
            selectedCandidates.length > 0 ? 'bottom-20' : 'bottom-5'
          }`}
        >
          <span>{snackbar.message}</span>
          {snackbar.showOpenStorage && onNavigateModule && (
            <button
              type="button"
              onClick={() => {
                setSnackbar(null);
                onNavigateModule('storage');
              }}
              className="text-[#8ab4f8] hover:text-[#aecbfa] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Open Storage
            </button>
          )}
        </div>
      )}
    </div>
  );
}
