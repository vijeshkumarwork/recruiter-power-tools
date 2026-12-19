import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RotateCcw,
  Sparkles,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import { readRecentSimplifiedJdText } from '../lib/sourcingBridge';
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
    secondary_skills: string[];
    min_exp: number | null;
    max_exp: number | null;
    location: string;
    recency_cutoff_year: number;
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

const MAX_FILES = 50;
const MATCHER_CACHE_KEY = 'rp_jd_cv_matcher_v1';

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

function CandidateRowsTable({ rows }: { rows: EvaluatedCandidate[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/80 text-[11.5px] font-bold uppercase tracking-[0.04em] text-slate-500">
            <th className="py-3 pl-5 pr-4 w-[28%] min-w-[230px]">Candidate</th>
            <th className="py-3 px-4 w-[11%] min-w-[96px]">Score</th>
            <th className="py-3 pl-4 pr-5 w-[61%] min-w-[340px]">Clarity Breakdown</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((cand) => (
            <tr key={`${cand.rank}-${cand.filename}`} className="align-top hover:bg-slate-50/40">
              {/* Column 1: Candidate */}
              <td className="py-4 pl-5 pr-4 space-y-1.5">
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
              <td className="py-4 pl-4 pr-5 space-y-2.5 text-[13px] leading-[1.55]">
                <div>
                  <span className="font-bold text-[#131b2e]">Why It Matches: </span>
                  <span className="text-slate-700">{cand.why_it_matches}</span>
                </div>

                <div>
                  <span className="font-bold text-[#131b2e]">What to Check: </span>
                  <ul className="mt-1 space-y-1 text-slate-600 list-disc pl-4">
                    {cand.what_to_check.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JdToCvMatcherModule(_props: Partial<ModuleViewProps>) {
  const [jdText, setJdText] = useState('');
  const [recentJd] = useState(() => readRecentSimplifiedJdText());
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [isMatching, setIsMatching] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TriageBatchResponse | null>(null);
  const [secondBatchOpen, setSecondBatchOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(MATCHER_CACHE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          jdText?: string;
          result?: TriageBatchResponse | null;
        };
        if (typeof parsed.jdText === 'string') setJdText(parsed.jdText);
        if (parsed.result && parsed.result.jdCriteria) setResult(parsed.result);
      }
    } catch {
      // Ignore cache error
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        MATCHER_CACHE_KEY,
        JSON.stringify({ jdText, result })
      );
    } catch {
      // Ignore cache error
    }
  }, [jdText, result]);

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
    setFiles([]);
    setResult(null);
    setError(null);
    setSecondBatchOpen(false);
    try {
      sessionStorage.removeItem(MATCHER_CACHE_KEY);
    } catch {
      // Ignore cache error
    }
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

    try {
      const formData = new FormData();
      formData.append('jdText', jdText.trim());
      formData.append('preferOllama', 'true');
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

  const handleExportExcel = async () => {
    if (!result || isExporting) return;
    setIsExporting(true);
    setError(null);
    try {
      const response = await fetch('/api/cv-match/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result }),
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
      anchor.download = 'JD_vs_Candidate_Triage_Consolidated.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Network error while exporting consolidated spreadsheet.');
    } finally {
      setIsExporting(false);
    }
  };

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
    <div className="max-w-[1140px] mx-auto space-y-6 pb-8">
      {/* Input Workspace */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              JD to CV Matcher
            </h1>
            <p className="mt-0.5 text-[13.5px] text-slate-500">
              Paste a Job Description and drop up to 50 PDF/DOCX resumes for local deduplication, domain gating, and Top 25% triage.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClear}
              disabled={!jdText && files.length === 0 && !result}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3 py-2 text-[12.5px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              disabled={!result || isExporting}
              onClick={() => void handleExportExcel()}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3.5 py-2 text-[12.5px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2859c5]" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              )}
              <span>Export All Results to Consolidated Sheet (.xlsx)</span>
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

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 1. JD Textarea */}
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
              rows={8}
              maxLength={18000}
              placeholder="Paste the full client Job Description here..."
              className="w-full rounded-[10px] border border-slate-200 bg-slate-50/70 px-3.5 py-3 text-[13.5px] leading-[1.55] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2859c5]/15 resize-y min-h-[195px]"
            />
          </div>

          {/* 2. Drag-and-drop PDF/DOCX zone */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#131b2e]">
                2. Candidate Resumes (Up to 50 PDF / DOCX)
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
              className={`rounded-[10px] border-2 border-dashed p-5 min-h-[195px] flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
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
                Drag &amp; drop PDF or DOCX resumes here, or click to browse
              </p>
              <p className="mt-1 text-[12px] text-slate-500">
                Duplicate files sharing phone, email, or name + company merge silently
              </p>
            </div>

            {files.length > 0 && (
              <div className="max-h-[112px] overflow-y-auto flex flex-wrap gap-1.5 pt-1">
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
            className="rounded-[9px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-700 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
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
              </div>
            </div>

            {/* Horizontal segmented bar */}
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

            {/* 5 Bucket Counts */}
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
                    Downloads a 3-tab Excel workbook: Top 25% Shortlist, 2nd Batch Pool, and Batch Summary &amp; Filtered Log.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportExcel()}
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
                <div className="border-b border-slate-200/80 px-5 py-4 flex flex-wrap items-center justify-between gap-2 bg-white">
                  <div>
                    <h2 className="text-[16px] font-bold text-[#131b2e]">
                      Top 25% Shortlist ({result.top25.length} of {result.qualifiedCount} qualified)
                    </h2>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      Call-ready priority queue dynamically sliced at the top 25% of evaluated candidates.
                    </p>
                  </div>
                </div>

                <CandidateRowsTable rows={result.top25} />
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
                      <CandidateRowsTable rows={result.secondBatch} />
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
