import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileSearch,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  buildXRayPayloadFromBoolean,
  markBooleanToXRayPending,
  readRecentSimplifiedJdText,
  saveBooleanToXRayPayload,
} from '../lib/sourcingBridge';
import type { ModuleViewProps } from './types';

interface Stage1ParagraphRow {
  originalJd: string;
  context: string;
  primarySkills: string[];
  secondarySkills: string[];
}

interface BoxCBlueprint {
  titles: string[];
  location: string;
  experienceLevel: string;
  primarySkills: {
    contextWords: string[];
    coreDomainAnchor: string[];
    architectureFoundations: string[];
    handsOnTools: string[];
  };
  secondarySkills: string[];
  addOns: {
    exclusions: string[];
    domainIndustry: string[];
    targetCompanies: string[];
  };
}

interface BoxDBooleanBlocks {
  title: string;
  contextWords: string;
  primarySkills: {
    clusterA: string;
    clusterB: string;
    clusterC: string;
  };
  secondarySkill: string;
  notExclusions: string;
  domainIndustry: string;
  targetCompanies: string;
}

interface BooleanArchitectOutput {
  roleLabel: string;
  hiringCompany: string;
  addOnsLoaded: boolean;
  stage1Rows: Stage1ParagraphRow[];
  boxC: BoxCBlueprint;
  boxD: BoxDBooleanBlocks;
}

type BooleanStreamEvent =
  | { type: 'started' }
  | { type: 'init'; totalBlocks: number; model?: string }
  | { type: 'row'; data: Stage1ParagraphRow }
  | {
      type: 'complete';
      data: {
        roleLabel: string;
        hiringCompany: string;
        boxC: BoxCBlueprint;
        boxD: BoxDBooleanBlocks;
      };
    }
  | { type: 'error'; message: string };

const BOOLEAN_4BOX_CACHE_KEY = 'rp_boolean_assist_4box_v3';
const CLIENT_TIMEOUT_MS = 50_000;

function readSimplifiedJdInput(): string {
  return readRecentSimplifiedJdText();
}

function TokenRow({ items, emptyText }: { items: string[]; emptyText?: string }) {
  if (items.length === 0) {
    return (
      <p className="text-[12.5px] text-slate-400">
        {emptyText ?? 'Not specified'}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item, idx) => (
        <code
          key={`${idx}-${item}`}
          className="rounded-[5px] border border-slate-200/90 bg-slate-50 px-2 py-0.5 font-mono text-[12px] text-[#131b2e]"
        >
          {item}
        </code>
      ))}
    </div>
  );
}

interface CopyCodeBlockProps {
  id: string;
  title: string;
  optionalTag?: string;
  subtitle?: string;
  code: string;
  copiedKey: string | null;
  onCopy: (key: string, text: string) => void;
}

function CopyCodeBlock({
  id,
  title,
  optionalTag,
  subtitle,
  code,
  copiedKey,
  onCopy,
}: CopyCodeBlockProps) {
  const isCopied = copiedKey === id;
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-[15px] font-bold text-[#131b2e] leading-snug">
              {title}
            </h3>
            {optionalTag && (
              <span className="text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 rounded-[5px] px-2 py-0.5">
                {optionalTag}
              </span>
            )}
          </div>
          {subtitle && (
            <p className="text-[12.5px] text-slate-500 mt-0.5">{subtitle}</p>
          )}
        </div>
        <button
          type="button"
          disabled={!code}
          onClick={() => onCopy(id, code)}
          className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 disabled:opacity-40 px-2.5 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer shrink-0 whitespace-nowrap"
        >
          {isCopied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="rounded-[9px] border border-slate-200/85 bg-slate-50/80 px-3.5 py-3 text-[13px] leading-[1.6] font-mono text-[#131b2e] whitespace-pre-wrap break-words select-all">
        {code || '—'}
      </pre>
    </div>
  );
}

export function BooleanAssistModule({ onNavigateModule }: ModuleViewProps) {
  const [jdInput, setJdInput] = useState('');
  const [lastAnalyzedJd, setLastAnalyzedJd] = useState('');
  const [simplifiedJdAvailable, setSimplifiedJdAvailable] = useState('');
  const [dismissedCarryOver, setDismissedCarryOver] = useState(false);

  const [result, setResult] = useState<BooleanArchitectOutput | null>(null);
  const [streamingRows, setStreamingRows] = useState<Stage1ParagraphRow[]>([]);
  const [totalBlocks, setTotalBlocks] = useState(0);
  const [streamStarted, setStreamStarted] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isLoadingAddOns, setIsLoadingAddOns] = useState(false);
  const [addOnsError, setAddOnsError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const fromSimplified = readSimplifiedJdInput();
    if (fromSimplified.length >= 30) {
      setSimplifiedJdAvailable(fromSimplified);
    }

    try {
      const savedRaw = sessionStorage.getItem(BOOLEAN_4BOX_CACHE_KEY);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw) as {
          jdInput?: unknown;
          lastAnalyzedJd?: unknown;
          result?: BooleanArchitectOutput | null;
        };
        if (typeof parsed.jdInput === 'string') setJdInput(parsed.jdInput);
        if (typeof parsed.lastAnalyzedJd === 'string') {
          setLastAnalyzedJd(parsed.lastAnalyzedJd);
        }
        if (
          parsed.result &&
          Array.isArray(parsed.result.stage1Rows) &&
          parsed.result.boxC &&
          parsed.result.boxD
        ) {
          setResult(parsed.result);
        }
      } else if (fromSimplified.length >= 30) {
        setJdInput(fromSimplified);
      }
    } catch {
      // Ignore cache error
    }

    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        BOOLEAN_4BOX_CACHE_KEY,
        JSON.stringify({
          jdInput,
          lastAnalyzedJd,
          result,
        })
      );
      if (result) {
        saveBooleanToXRayPayload(
          buildXRayPayloadFromBoolean({
            roleLabel: result.roleLabel,
            hiringCompany: result.hiringCompany,
            location: result.boxC.location,
            titles: result.boxC.titles,
            coreDomainAnchor: result.boxC.primarySkills.coreDomainAnchor,
            architectureFoundations: result.boxC.primarySkills.architectureFoundations,
            handsOnTools: result.boxC.primarySkills.handsOnTools,
            secondarySkills: result.boxC.secondarySkills,
            exclusions: result.boxC.addOns.exclusions,
          })
        );
      }
    } catch {
      // Ignore cache error
    }
  }, [jdInput, lastAnalyzedJd, result]);

  useEffect(() => {
    if (!isAnalyzing) {
      setElapsedSec(0);
      return;
    }
    const secId = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => {
      window.clearInterval(secId);
    };
  }, [isAnalyzing]);

  const showCarryOverCard = Boolean(
    simplifiedJdAvailable.length >= 30 &&
      !dismissedCarryOver &&
      !isAnalyzing &&
      (!result || (lastAnalyzedJd && simplifiedJdAvailable !== lastAnalyzedJd))
  );

  const jdPreviewLine = useMemo(() => {
    if (!simplifiedJdAvailable) return '';
    return simplifiedJdAvailable.replace(/\s+/g, ' ').slice(0, 180);
  }, [simplifiedJdAvailable]);

  const handleAnalyze = async (overrideText?: string) => {
    const trimmed = (overrideText ?? jdInput).trim();
    if (trimmed.length < 30) {
      setError('Please paste at least 30 characters of a client JD first.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);

    setIsAnalyzing(true);
    setError(null);
    setAddOnsError(null);
    setIsLoadingAddOns(false);
    setDismissedCarryOver(true);
    setStreamingRows([]);
    setTotalBlocks(0);
    setStreamStarted(false);
    if (overrideText) {
      setJdInput(trimmed);
    }

    const accumulatedRows: Stage1ParagraphRow[] = [];
    let streamError: string | null = null;
    let completedPayload: {
      roleLabel: string;
      hiringCompany: string;
      boxC: BoxCBlueprint;
      boxD: BoxDBooleanBlocks;
    } | null = null;

    const handleStreamLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      let event: BooleanStreamEvent;
      try {
        event = JSON.parse(line) as BooleanStreamEvent;
      } catch {
        return;
      }

      if (event.type === 'started') {
        setStreamStarted(true);
      } else if (event.type === 'init') {
        setStreamStarted(true);
        setTotalBlocks(event.totalBlocks);
      } else if (event.type === 'row') {
        accumulatedRows.push(event.data);
        setStreamingRows([...accumulatedRows]);
      } else if (event.type === 'complete') {
        completedPayload = event.data;
        setResult({
          roleLabel: event.data.roleLabel,
          hiringCompany: event.data.hiringCompany || '',
          addOnsLoaded: false,
          stage1Rows: [...accumulatedRows],
          boxC: event.data.boxC,
          boxD: event.data.boxD,
        });
        setShowBreakdown(false);
        setLastAnalyzedJd(trimmed);
      } else if (event.type === 'error') {
        streamError = event.message;
        setError(event.message);
      }
    };

    try {
      const response = await fetch('/api/boolean-extract-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jdText: trimmed }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let message = 'Could not analyze the JD right now.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload.error) message = payload.error;
        } catch {
          // Ignore JSON error
        }
        setError(message);
        return;
      }

      if (!response.body) {
        setError('Streaming response unavailable in this browser. Please try again.');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          handleStreamLine(line);
          nlIdx = buffer.indexOf('\n');
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        handleStreamLine(buffer);
      }

      if (!streamError && !completedPayload && !timedOut) {
        setError('Stream ended before the Boolean blueprint finished. Please retry.');
      } else if (completedPayload) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      if (timedOut) {
        setError('Request timed out after 50 seconds. Please retry.');
      } else if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError('Network error while analyzing the JD. Please try again.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsAnalyzing(false);
    }
  };

  const handleTryNewJd = () => {
    setDismissedCarryOver(true);
    setJdInput('');
    setError(null);
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 40);
  };

  const handleClear = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsAnalyzing(false);
    setIsLoadingAddOns(false);
    setAddOnsError(null);
    setJdInput('');
    setLastAnalyzedJd('');
    setResult(null);
    setStreamingRows([]);
    setTotalBlocks(0);
    setStreamStarted(false);
    setShowBreakdown(false);
    setError(null);
    setDismissedCarryOver(false);
    try {
      sessionStorage.removeItem(BOOLEAN_4BOX_CACHE_KEY);
    } catch {
      // Ignore error
    }
  };

  const handleGenerateAddOns = async () => {
    if (!result || isLoadingAddOns) return;
    const sourceJd = (lastAnalyzedJd || jdInput).trim();
    if (sourceJd.length < 30) {
      setAddOnsError('Job Description text is needed to generate Add-Ons.');
      return;
    }

    setIsLoadingAddOns(true);
    setAddOnsError(null);

    const existingTerms = [
      ...result.boxC.titles,
      ...result.boxC.primarySkills.contextWords,
      ...result.boxC.primarySkills.coreDomainAnchor,
      ...result.boxC.primarySkills.architectureFoundations,
      ...result.boxC.primarySkills.handsOnTools,
      ...result.boxC.secondarySkills,
    ];

    try {
      const response = await fetch('/api/boolean-addons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jdText: sourceJd,
          roleLabel: result.roleLabel,
          hiringCompany: result.hiringCompany,
          existingTerms,
        }),
      });

      const payload = (await response.json()) as {
        data?: {
          exclusions: string[];
          domainIndustry: string[];
          targetCompanies: string[];
          notExclusions: string;
          domainIndustryBoolean: string;
          targetCompaniesBoolean: string;
        };
        error?: string;
      };

      if (!response.ok || !payload.data) {
        setAddOnsError(payload.error || 'Could not generate Add-Ons right now.');
        return;
      }

      const addOns = payload.data;
      setResult((prev) =>
        prev
          ? {
              ...prev,
              addOnsLoaded: true,
              boxC: {
                ...prev.boxC,
                addOns: {
                  exclusions: addOns.exclusions,
                  domainIndustry: addOns.domainIndustry,
                  targetCompanies: addOns.targetCompanies,
                },
              },
              boxD: {
                ...prev.boxD,
                notExclusions: addOns.notExclusions,
                domainIndustry: addOns.domainIndustryBoolean,
                targetCompanies: addOns.targetCompaniesBoolean,
              },
            }
          : prev
      );
    } catch {
      setAddOnsError('Network error while generating Add-Ons. Please try again.');
    } finally {
      setIsLoadingAddOns(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSendToXRay = () => {
    if (!result) return;
    saveBooleanToXRayPayload(
      buildXRayPayloadFromBoolean({
        roleLabel: result.roleLabel,
        hiringCompany: result.hiringCompany,
        location: result.boxC.location,
        titles: result.boxC.titles,
        coreDomainAnchor: result.boxC.primarySkills.coreDomainAnchor,
        architectureFoundations: result.boxC.primarySkills.architectureFoundations,
        handsOnTools: result.boxC.primarySkills.handsOnTools,
        secondarySkills: result.boxC.secondarySkills,
        exclusions: result.boxC.addOns.exclusions,
      })
    );
    markBooleanToXRayPending();
    onNavigateModule('xray-search');
  };

  return (
    <div className="max-w-[1140px] mx-auto min-h-[calc(100vh-120px)] flex flex-col gap-5">
      {/* Minimal Sticky Header */}
      <div className="sticky top-[64px] z-20 -mx-1 px-1 pt-1 pb-3 bg-white/95 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
            Boolean Assist
          </h1>
          {result?.roleLabel && (
            <span className="text-[13px] font-medium text-slate-500 truncate max-w-[380px]">
              · {result.roleLabel}
            </span>
          )}
        </div>

        {result && !isAnalyzing && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSendToXRay}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] px-3 py-1.5 text-[12.5px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              <span>Run in X-Ray Search</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setShowBreakdown((v) => !v)}
              aria-expanded={showBreakdown}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12.5px] font-medium text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
              <span>
                {showBreakdown
                  ? 'Hide Breakdown Architect (A · B · C · D)'
                  : 'Breakdown Architect (A · B · C · D)'}
              </span>
              {showBreakdown ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              )}
            </button>
          </div>
        )}
      </div>

      {/* Main Canvas */}
      <section className="flex-1 flex flex-col gap-5 min-w-0">
        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-red-200 bg-red-50/75 px-3.5 py-2.5 text-[13px] font-medium text-red-700 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            {jdInput.trim().length >= 30 && !isAnalyzing && (
              <button
                type="button"
                onClick={() => void handleAnalyze()}
                className="rounded-[7px] border border-red-200 bg-white hover:bg-red-50 px-3 py-1 text-[12px] font-semibold text-red-700 cursor-pointer shrink-0 whitespace-nowrap"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Recent JD Carry-over from Simplified JD */}
        {showCarryOverCard && (
          <div className="rounded-[12px] border border-[#2859c5]/25 bg-[#f8fbff] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-[14px] font-bold text-[#131b2e]">
                Use your recent JD from Simplified JD, or try a new one?
              </p>
              <p className="text-[12.5px] text-slate-600 line-clamp-2">
                {jdPreviewLine}
                {simplifiedJdAvailable.length > 180 ? '…' : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleTryNewJd}
                className="rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-[12.5px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
              >
                Try a new JD
              </button>
              <button
                type="button"
                onClick={() => void handleAnalyze(simplifiedJdAvailable)}
                className="rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] px-4 py-2 text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Use this JD</span>
              </button>
            </div>
          </div>
        )}

        {/* Streaming Progress + Live Stage 1 Rows + Box C/D Skeletons */}
        {isAnalyzing ? (
          <div className="space-y-6 pb-2">
            <div className="rounded-[12px] border border-[#2859c5]/20 bg-gradient-to-br from-[#f8fbff] to-white p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Loader2
                  className="w-4 h-4 text-[#2859c5] animate-spin shrink-0"
                  aria-hidden="true"
                />
                <p className="text-[14px] font-semibold text-[#131b2e]">
                  {totalBlocks > 0
                    ? streamingRows.length < totalBlocks
                      ? `Decoding block ${streamingRows.length + 1} of ${totalBlocks}…`
                      : `Decoded ${totalBlocks} blocks — finalizing Box C & Box D…`
                    : streamStarted
                      ? 'Stream open — reading JD blocks…'
                      : 'Connecting to Sourcing Architect…'}
                </p>
              </div>
              <span className="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">
                {elapsedSec}s
              </span>
            </div>

            {streamingRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2 px-0.5">
                  <h2 className="text-[13px] font-bold uppercase tracking-[0.04em] text-slate-500">
                    Stage 1 · Live Paragraph Breakdown
                  </h2>
                  <span className="text-[12px] text-slate-400 tabular-nums">
                    {streamingRows.length} / {totalBlocks || streamingRows.length} blocks
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6">
                  <div className="rounded-t-[12px] border border-slate-200/90 bg-slate-100/70 px-5 py-3">
                    <h3 className="text-[14px] font-bold text-[#131b2e]">
                      A · Original JD
                    </h3>
                  </div>
                  <div className="hidden lg:block rounded-t-[12px] border border-slate-200/90 bg-slate-100/70 px-5 py-3">
                    <h3 className="text-[14px] font-bold text-[#131b2e]">
                      B · Context, Primary &amp; Secondary Skills
                    </h3>
                  </div>

                  {streamingRows.map((row, idx) => {
                    const isLast = idx === streamingRows.length - 1;
                    return (
                      <Fragment key={idx}>
                        <div
                          className={`border-x border-b border-slate-200/90 bg-white px-5 py-4 ${
                            isLast ? 'lg:rounded-b-[12px]' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <span className="text-[11px] font-semibold text-slate-400 tabular-nums mt-0.5 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <p className="text-[13.5px] leading-[1.6] text-slate-700 whitespace-pre-wrap break-words">
                              {row.originalJd}
                            </p>
                          </div>
                        </div>

                        <div
                          className={`border-x border-b border-slate-200/90 bg-white px-5 py-4 space-y-3 ${
                            isLast ? 'rounded-b-[12px] mb-0' : 'mb-4 lg:mb-0'
                          }`}
                        >
                          <p className="text-[13.5px] leading-[1.55] text-[#131b2e]">
                            <span className="font-semibold">Context: </span>
                            <span className="text-slate-700">{row.context}</span>
                          </p>
                          {row.primarySkills.length > 0 && (
                            <div className="space-y-1">
                              <p className="text-[12px] font-semibold text-[#131b2e]">
                                Primary Skills (Must Have):
                              </p>
                              <TokenRow items={row.primarySkills} />
                            </div>
                          )}
                          {row.secondarySkills.length > 0 && (
                            <div className="space-y-1">
                              <p className="text-[12px] font-semibold text-slate-600">
                                Secondary Skills (Good to Have):
                              </p>
                              <TokenRow items={row.secondarySkills} />
                            </div>
                          )}
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lightweight Box C & Box D Skeleton Placeholders */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-1">
              <div className="rounded-[12px] border border-slate-200/80 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-slate-500">
                    C · Organized Sourcing Blueprint
                  </span>
                  <span className="text-[11.5px] text-slate-400">Building…</span>
                </div>
                <div className="h-4 w-1/2 rounded bg-slate-100 animate-pulse" />
                <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
                <div className="h-10 w-5/6 rounded bg-slate-100 animate-pulse" />
              </div>

              <div className="rounded-[12px] border border-slate-200/80 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-slate-500">
                    D · Modular Boolean Strings
                  </span>
                  <span className="text-[11.5px] text-slate-400">Pending blueprint…</span>
                </div>
                <div className="h-4 w-1/2 rounded bg-slate-100 animate-pulse" />
                <div className="h-10 w-full rounded bg-slate-100 animate-pulse" />
                <div className="h-10 w-5/6 rounded bg-slate-100 animate-pulse" />
              </div>
            </div>
          </div>
        ) : !result ? (
          <div className="flex-1 rounded-[12px] border border-slate-200/90 bg-white min-h-[280px] flex flex-col items-center justify-center text-center px-6 py-12">
            <span className="w-11 h-11 rounded-[10px] bg-sky-50 text-sky-600 inline-flex items-center justify-center">
              <FileSearch className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-[17px] font-bold text-[#131b2e]">
              Turn Any JD Into Ready-to-Use Boolean Strings
            </h2>
            <p className="mt-1.5 max-w-xl text-[13.5px] leading-[1.6] text-slate-500">
              Paste a Job Description below to get clean, copy-ready Boolean strings for titles, skills, and context—with the full breakdown architect tucked away whenever you want to see how it was built.
            </p>
          </div>
        ) : (
          <div className="space-y-8 pb-2">
            {/* COLLAPSIBLE 4-BOX BREAKDOWN (HIDDEN BY DEFAULT — OPEN ON CURIOSITY) */}
            {showBreakdown && (
              <div className="rounded-[14px] border border-slate-200/90 bg-slate-50/50 p-4 sm:p-6 space-y-10">
                {/* TOP PAIR: BOX A & BOX B */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <h2 className="text-[13px] font-bold uppercase tracking-[0.04em] text-slate-500">
                      Stage 1 · Core Role Understanding (Paragraph by Paragraph)
                    </h2>
                    <span className="text-[12px] text-slate-400">
                      {result.stage1Rows.length} sections
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6">
                    <div className="rounded-t-[12px] border border-slate-200/90 bg-slate-100/70 px-5 py-3.5">
                      <h3 className="text-[14px] font-bold text-[#131b2e]">
                        A · Original JD
                      </h3>
                      <p className="text-[12px] text-slate-500 mt-0.5">
                        Exact JD paragraphs &amp; bulleted sections
                      </p>
                    </div>

                    <div className="hidden lg:block rounded-t-[12px] border border-slate-200/90 bg-slate-100/70 px-5 py-3.5">
                      <h3 className="text-[14px] font-bold text-[#131b2e]">
                        B · Context, Primary &amp; Secondary Skills
                      </h3>
                      <p className="text-[12px] text-slate-500 mt-0.5">
                        Core ideology, must-have signals &amp; good-to-have skills per paragraph
                      </p>
                    </div>

                    {result.stage1Rows.map((row, idx) => {
                      const isLast = idx === result.stage1Rows.length - 1;
                      return (
                        <Fragment key={idx}>
                          <div
                            className={`border-x border-b border-slate-200/90 bg-white px-5 py-4 ${
                              isLast ? 'lg:rounded-b-[12px]' : ''
                            }`}
                          >
                            <div className="flex items-start gap-2.5">
                              <span className="text-[11px] font-semibold text-slate-400 tabular-nums mt-0.5 shrink-0">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <p className="text-[13.5px] leading-[1.6] text-slate-700 whitespace-pre-wrap break-words">
                                {row.originalJd}
                              </p>
                            </div>
                          </div>

                          <div
                            className={`border-x border-b border-slate-200/90 bg-white px-5 py-4 space-y-3 ${
                              isLast ? 'rounded-b-[12px] mb-0' : 'mb-4 lg:mb-0'
                            }`}
                          >
                            <div className="lg:hidden text-[11px] font-bold uppercase tracking-[0.04em] text-[#2859c5]">
                              B · Context, Primary &amp; Secondary Skills
                            </div>

                            <p className="text-[13.5px] leading-[1.55] text-[#131b2e]">
                              <span className="font-semibold">Context: </span>
                              <span className="text-slate-700">{row.context}</span>
                            </p>

                            {row.primarySkills.length > 0 && (
                              <div className="space-y-1">
                                <p className="text-[12px] font-semibold text-[#131b2e]">
                                  Primary Skills (Must Have):
                                </p>
                                <TokenRow items={row.primarySkills} />
                              </div>
                            )}

                            {row.secondarySkills.length > 0 && (
                              <div className="space-y-1">
                                <p className="text-[12px] font-semibold text-slate-600">
                                  Secondary Skills (Good to Have):
                                </p>
                                <TokenRow items={row.secondarySkills} />
                              </div>
                            )}
                          </div>
                        </Fragment>
                      );
                    })}
                  </div>
                </div>

                {/* BOTTOM PAIR: BOX C & BOX D */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <h2 className="text-[13px] font-bold uppercase tracking-[0.04em] text-slate-500">
                      Stage 2 · Organized Blueprint &amp; Modular Boolean Strings
                    </h2>
                    <span className="text-[12px] text-slate-400">
                      Box C organizes all signals · Box D maps them to Boolean
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                    {/* BOX C */}
                    <section className="rounded-[12px] border border-slate-200/90 bg-white overflow-hidden">
                      <div className="border-b border-slate-200/80 bg-slate-100/70 px-5 py-3.5">
                        <h3 className="text-[14px] font-bold text-[#131b2e]">
                          C · Organized Sourcing Blueprint
                        </h3>
                        <p className="text-[12px] text-slate-500 mt-0.5">
                          Consolidated from Box B into Titles, Location, Experience, Skills &amp; Add-Ons
                        </p>
                      </div>

                      <div className="divide-y divide-slate-100">
                        <div className="p-5 space-y-2">
                          <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                            Titles
                          </h4>
                          <TokenRow items={result.boxC.titles} />
                        </div>

                        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-1">
                            <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                              Location
                            </h4>
                            <p className="text-[13px] text-slate-700">
                              {result.boxC.location || 'Not stated in JD (use portal filter)'}
                            </p>
                          </div>
                          <div className="space-y-1">
                            <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                              Experience Level
                            </h4>
                            <p className="text-[13px] text-slate-700">
                              {result.boxC.experienceLevel || 'Not stated in JD (use portal filter)'}
                            </p>
                          </div>
                        </div>

                        <div className="p-5 space-y-3.5">
                          <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                            Primary Skills (Must Have)
                          </h4>

                          <div className="space-y-1.5">
                            <p className="text-[12px] font-semibold text-slate-600">
                              Context &amp; Motion Words
                            </p>
                            <TokenRow items={result.boxC.primarySkills.contextWords} />
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[12px] font-semibold text-slate-600">
                              Core Domain Anchor
                            </p>
                            <TokenRow items={result.boxC.primarySkills.coreDomainAnchor} />
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[12px] font-semibold text-slate-600">
                              Architecture &amp; Foundations
                            </p>
                            <TokenRow items={result.boxC.primarySkills.architectureFoundations} />
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[12px] font-semibold text-slate-600">
                              Hands-On Tools &amp; Languages
                            </p>
                            <TokenRow items={result.boxC.primarySkills.handsOnTools} />
                          </div>
                        </div>

                        <div className="p-5 space-y-2">
                          <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                            Secondary Skills (Good to Have)
                          </h4>
                          <TokenRow
                            items={result.boxC.secondarySkills}
                            emptyText="No secondary skills mentioned"
                          />
                        </div>

                        <div className="p-5 space-y-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                              Add-Ons (Domain, Exclusions &amp; Target Companies)
                            </h4>
                            {!result.addOnsLoaded && (
                              <button
                                type="button"
                                disabled={isLoadingAddOns}
                                onClick={() => void handleGenerateAddOns()}
                                className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer whitespace-nowrap"
                              >
                                {isLoadingAddOns ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {isLoadingAddOns
                                    ? 'Generating…'
                                    : 'Generate Add-Ons (NOT, Domain & Target Companies)'}
                                </span>
                              </button>
                            )}
                          </div>

                          {addOnsError && (
                            <p className="text-[12.5px] text-red-600">{addOnsError}</p>
                          )}

                          {!result.addOnsLoaded ? (
                            <p className="text-[12.5px] text-slate-500">
                              Optional on-demand step (kept separate for faster initial loading).
                            </p>
                          ) : (
                            <>
                              <div className="space-y-1.5">
                                <p className="text-[12px] font-semibold text-slate-600">
                                  Domain / Industry
                                </p>
                                <TokenRow items={result.boxC.addOns.domainIndustry} />
                              </div>

                              <div className="space-y-1.5">
                                <p className="text-[12px] font-semibold text-slate-600">
                                  Exclusions (NOT)
                                </p>
                                <TokenRow items={result.boxC.addOns.exclusions} />
                              </div>

                              <div className="space-y-1.5">
                                <p className="text-[12px] font-semibold text-slate-600">
                                  Target Companies ({result.boxC.addOns.targetCompanies.length})
                                </p>
                                <TokenRow items={result.boxC.addOns.targetCompanies} />
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </section>

                    {/* BOX D */}
                    <section className="rounded-[12px] border border-slate-200/90 bg-white overflow-hidden">
                      <div className="border-b border-slate-200/80 bg-slate-100/70 px-5 py-3.5">
                        <h3 className="text-[14px] font-bold text-[#131b2e]">
                          D · Original Boolean Strings
                        </h3>
                        <p className="text-[12px] text-slate-500 mt-0.5">
                          Source signals mapped into copy-ready Boolean strings
                        </p>
                      </div>

                      <div className="divide-y divide-slate-100">
                        <div className="p-5">
                          <CopyCodeBlock
                            id="bd-title"
                            title="1. Title"
                            code={result.boxD.title}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                        </div>
                        <div className="p-5">
                          <CopyCodeBlock
                            id="bd-context"
                            title="2. Context Words"
                            code={result.boxD.contextWords}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                        </div>
                        <div className="p-5 space-y-4">
                          <h4 className="text-[14px] font-bold text-[#131b2e]">
                            3. Primary Skill Clusters
                          </h4>
                          <CopyCodeBlock
                            id="bd-cluster-a"
                            title="[Cluster A - Core Domain Anchor (Always Keep)]"
                            code={result.boxD.primarySkills.clusterA}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                          <CopyCodeBlock
                            id="bd-cluster-b"
                            title="[Cluster B - Architecture & Foundations (Toggle 1)]"
                            code={result.boxD.primarySkills.clusterB}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                          <CopyCodeBlock
                            id="bd-cluster-c"
                            title="[Cluster C - Hands-On Tools & Languages (Toggle 2)]"
                            code={result.boxD.primarySkills.clusterC}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                        </div>
                        <div className="p-5">
                          <CopyCodeBlock
                            id="bd-secondary"
                            title="4. Secondary Skill"
                            code={result.boxD.secondarySkill}
                            copiedKey={copiedKey}
                            onCopy={(key, text) => void handleCopy(key, text)}
                          />
                        </div>
                        {!result.addOnsLoaded ? (
                          <div className="p-5 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <h4 className="text-[13.5px] font-bold text-[#131b2e]">
                                  5–7. Optional Add-Ons (NOT, Domain &amp; Target Companies)
                                </h4>
                                <p className="text-[12px] text-slate-500 mt-0.5">
                                  Generate Sections 5, 6 &amp; 7 on demand when needed.
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={isLoadingAddOns}
                                onClick={() => void handleGenerateAddOns()}
                                className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer whitespace-nowrap"
                              >
                                {isLoadingAddOns ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {isLoadingAddOns
                                    ? 'Generating…'
                                    : 'Generate Add-Ons (NOT, Domain & Target Companies)'}
                                </span>
                              </button>
                            </div>
                            {addOnsError && (
                              <p className="text-[12.5px] text-red-600">{addOnsError}</p>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="p-5">
                              <CopyCodeBlock
                                id="bd-not"
                                title="5. NOT (Exclusions)"
                                optionalTag="if needed"
                                code={result.boxD.notExclusions}
                                copiedKey={copiedKey}
                                onCopy={(key, text) => void handleCopy(key, text)}
                              />
                            </div>
                            <div className="p-5">
                              <CopyCodeBlock
                                id="bd-domain"
                                title="6. Domain / Industry"
                                optionalTag="if needed"
                                code={result.boxD.domainIndustry}
                                copiedKey={copiedKey}
                                onCopy={(key, text) => void handleCopy(key, text)}
                              />
                            </div>
                            <div className="p-5">
                              <CopyCodeBlock
                                id="bd-companies"
                                title="7. Target Companies"
                                optionalTag="if needed"
                                code={result.boxD.targetCompanies}
                                copiedKey={copiedKey}
                                onCopy={(key, text) => void handleCopy(key, text)}
                              />
                            </div>
                          </>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
              </div>
            )}

            {/* DEFAULT CLEAN VIEW: ALL 7 MODULAR BOOLEAN BLOCKS ONE BY ONE */}
            <div className="space-y-4">
              <div className="px-0.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-[16px] font-bold tracking-[-0.01em] text-[#131b2e]">
                    Recommended Boolean Strings Based on the Job Description
                  </h2>
                  <p className="text-[13px] text-slate-500">
                    (Curious how the core engine structured these?{' '}
                    <button
                      type="button"
                      onClick={() => setShowBreakdown((v) => !v)}
                      className="font-semibold text-[#2859c5] hover:underline cursor-pointer"
                    >
                      {showBreakdown
                        ? 'Hide the Sourcing Breakdown Architect'
                        : 'Review the Sourcing Breakdown Architect'}
                    </button>
                    )
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSendToXRay}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#2859c5]/25 bg-[#f4f8ff] hover:bg-[#e8f0fe] px-3.5 py-2 text-[12.5px] font-semibold text-[#1a47a8] cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>Send Title, Primary &amp; Secondary to X-Ray</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* 1. Title */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-1-title"
                  title="1. Title"
                  subtitle="Target job titles & realistic adjacent market equivalents"
                  code={result.boxD.title}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 2. Context Words */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-2-context"
                  title="2. Context Words"
                  subtitle="Lifecycle, pre/post-sales motion & stakeholder alignment keywords"
                  code={result.boxD.contextWords}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 3. Primary Skill */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="text-[15px] font-bold text-[#131b2e]">
                    3. Primary Skill (Supply/Demand Boolean Clusters)
                  </h2>
                  <p className="text-[12.5px] text-slate-500 mt-0.5">
                    Start with Cluster A, then add Cluster B &amp; Cluster C depending on candidate supply
                  </p>
                </div>

                <CopyCodeBlock
                  id="list-3-cluster-a"
                  title="[Cluster A - Core Domain Anchor (Always Keep)]"
                  code={result.boxD.primarySkills.clusterA}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />

                <CopyCodeBlock
                  id="list-3-cluster-b"
                  title="[Cluster B - Architecture & Foundations (Toggle 1)]"
                  code={result.boxD.primarySkills.clusterB}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />

                <CopyCodeBlock
                  id="list-3-cluster-c"
                  title="[Cluster C - Hands-On Tools & Languages (Toggle 2)]"
                  code={result.boxD.primarySkills.clusterC}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 4. Secondary Skill */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-4-secondary"
                  title="4. Secondary Skill"
                  subtitle="Nice-to-have differentiators, vendor ecosystems & methodology bonuses"
                  code={result.boxD.secondarySkill}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {!result.addOnsLoaded ? (
                <section className="rounded-[12px] border border-dashed border-slate-300 bg-slate-50/60 p-5 sm:p-6 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-bold text-[#131b2e]">
                          5. NOT (Exclusions) · 6. Domain / Industry · 7. Target Companies
                        </h3>
                        <span className="text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 rounded-[5px] px-2 py-0.5">
                          if needed
                        </span>
                      </div>
                      <p className="text-[12.5px] text-slate-500">
                        Optional add-on blocks—kept on demand so Sections 1–4 load fast.
                        {result.hiringCompany
                          ? ` Automatically excludes ${result.hiringCompany} from Target Companies.`
                          : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isLoadingAddOns}
                      onClick={() => void handleGenerateAddOns()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-4 py-2.5 text-[12.5px] font-semibold text-white transition cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {isLoadingAddOns ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isLoadingAddOns
                          ? 'Generating Add-Ons…'
                          : 'Generate Add-Ons (NOT, Domain & Target Companies)'}
                      </span>
                    </button>
                  </div>

                  {addOnsError && (
                    <div
                      role="alert"
                      className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-medium text-red-700"
                    >
                      {addOnsError}
                    </div>
                  )}
                </section>
              ) : (
                <>
                  {/* 5. NOT (Exclusions) — if needed */}
                  <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                    <CopyCodeBlock
                      id="list-5-not"
                      title="5. NOT (Exclusions)"
                      optionalTag="if needed"
                      subtitle="Note: Use only if needed to filter out noise titles, junior/intern profiles, or pure non-technical sales roles."
                      code={result.boxD.notExclusions}
                      copiedKey={copiedKey}
                      onCopy={(key, text) => void handleCopy(key, text)}
                    />
                  </section>

                  {/* 6. Domain / Industry — if needed */}
                  <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                    <CopyCodeBlock
                      id="list-6-domain"
                      title="6. Domain / Industry"
                      optionalTag="if needed"
                      subtitle="Note: Use only if needed when matching candidates from specific industry verticals or business models is mandatory."
                      code={result.boxD.domainIndustry}
                      copiedKey={copiedKey}
                      onCopy={(key, text) => void handleCopy(key, text)}
                    />
                  </section>

                  {/* 7. Target Companies — if needed */}
                  <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                    <CopyCodeBlock
                      id="list-7-companies"
                      title="7. Target Companies"
                      optionalTag="if needed"
                      subtitle={
                        result.hiringCompany
                          ? `Note: Use only if needed to narrow outreach to peer or ecosystem firms (excluding ${result.hiringCompany}).`
                          : 'Note: Use only if needed to narrow outreach to Tier-1 peer, competitor, or ecosystem firms.'
                      }
                      code={result.boxD.targetCompanies}
                      copiedKey={copiedKey}
                      onCopy={(key, text) => void handleCopy(key, text)}
                    />
                  </section>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Bottom Docked Horizontal JD Bar */}
      <section
        aria-label="Job description input bar"
        className="sticky bottom-3 z-20 mt-auto rounded-[12px] border border-slate-200/95 bg-white/95 backdrop-blur-sm p-2 sm:p-2.5 shadow-[0_-6px_24px_-12px_rgba(19,27,46,0.18)]"
      >
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="flex-1 min-w-0">
            <label htmlFor="boolean-architect-textarea" className="sr-only">
              Full Job Description
            </label>
            <textarea
              ref={textareaRef}
              id="boolean-architect-textarea"
              value={jdInput}
              onChange={(e) => setJdInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isAnalyzing) {
                  e.preventDefault();
                  void handleAnalyze();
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
                onClick={handleClear}
                disabled={!jdInput && !result && !isAnalyzing}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 hover:bg-slate-50 disabled:opacity-50 px-3 h-[40px] text-[13px] font-medium text-slate-700 transition cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => void handleAnalyze()}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-60 px-4 h-[40px] text-[13px] font-semibold text-white transition cursor-pointer whitespace-nowrap"
              >
                {isAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{isAnalyzing ? 'Analyzing…' : 'Analyze JD'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
