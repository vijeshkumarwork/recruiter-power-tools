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
import {
  formatOrGroupForPortal,
  formatSecondarySkillsForPortal,
  readStoredBooleanPortalMode,
  saveBooleanPortalMode,
  transformBooleanExpressionForPortal,
  type BooleanPortalMode,
} from '../lib/booleanPlatformFormat';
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
  jdContext?: string[];
  recruiterNotes?: string[];
  addOns: {
    exclusions: string[];
    domainIndustry: string[];
    targetCompanies: string[];
    targetCompaniesPrimary?: string[];
    targetCompaniesSecondary?: string[];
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
  targetCompaniesPrimary?: string;
  targetCompaniesSecondary?: string;
}

interface BooleanArchitectOutput {
  roleLabel: string;
  hiringCompany: string;
  addOnsLoaded: boolean;
  stage1Rows: Stage1ParagraphRow[];
  boxC: BoxCBlueprint;
  boxD: BoxDBooleanBlocks;
}

const BOOLEAN_4BOX_CACHE_KEY = 'rp_boolean_assist_4box_v3';
const CLIENT_TIMEOUT_MS = 68_000;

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
  emptyNote?: string;
  copiedKey: string | null;
  onCopy: (key: string, text: string) => void;
}

function CopyCodeBlock({
  id,
  title,
  optionalTag,
  subtitle,
  code,
  emptyNote,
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
        {code && (
          <button
            type="button"
            onClick={() => onCopy(id, code)}
            className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer shrink-0 whitespace-nowrap"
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
        )}
      </div>

      {code ? (
        <pre className="rounded-[9px] border border-slate-200/85 bg-slate-50/80 px-3.5 py-3 text-[13px] leading-[1.6] font-mono text-[#131b2e] whitespace-pre-wrap break-words select-all">
          {code}
        </pre>
      ) : (
        <p className="rounded-[9px] border border-slate-200/70 bg-slate-50/50 px-3.5 py-2.5 text-[12.5px] text-slate-500">
          {emptyNote ?? '—'}
        </p>
      )}
    </div>
  );
}

export function BooleanAssistModule({ onNavigateModule }: ModuleViewProps) {
  const [jdInput, setJdInput] = useState('');
  const [lastAnalyzedJd, setLastAnalyzedJd] = useState('');
  const [simplifiedJdAvailable, setSimplifiedJdAvailable] = useState('');
  const [dismissedCarryOver, setDismissedCarryOver] = useState(false);

  const [result, setResult] = useState<BooleanArchitectOutput | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [isLoadingBreakdown, setIsLoadingBreakdown] = useState(false);
  const [breakdownError, setBreakdownError] = useState<string | null>(null);
  const [portalMode, setPortalMode] = useState<BooleanPortalMode>(() =>
    typeof window !== 'undefined' ? readStoredBooleanPortalMode() : 'naukri'
  );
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
    setBreakdownError(null);
    setIsLoadingBreakdown(false);
    setShowBreakdown(false);
    setDismissedCarryOver(true);
    if (overrideText) {
      setJdInput(trimmed);
    }

    try {
      const response = await fetch('/api/boolean-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jdText: trimmed }),
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        data?: BooleanArchitectOutput;
        error?: string;
      };

      if (!response.ok || !payload.data) {
        setError(payload.error || 'Could not analyze the JD right now.');
        return;
      }

      setResult({
        ...payload.data,
        hiringCompany: payload.data.hiringCompany || '',
        addOnsLoaded: false,
        stage1Rows: [],
      });
      setLastAnalyzedJd(trimmed);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (timedOut) {
        setError('Request timed out. Please retry.');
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

  const handleToggleBreakdown = async () => {
    if (!result) return;
    if (showBreakdown) {
      setShowBreakdown(false);
      return;
    }

    setShowBreakdown(true);
    setBreakdownError(null);

    if (result.stage1Rows.length > 0 || isLoadingBreakdown) return;

    const sourceJd = (lastAnalyzedJd || jdInput).trim();
    if (sourceJd.length < 30) {
      setBreakdownError('Job Description text is needed to load the A & B context box.');
      return;
    }

    setIsLoadingBreakdown(true);
    try {
      const response = await fetch('/api/boolean-breakdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jdText: sourceJd }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        data?: { stage1Rows: Stage1ParagraphRow[] };
        error?: string;
      };

      if (!response.ok || !payload.data?.stage1Rows) {
        setBreakdownError(payload.error || 'Could not load the A & B context box right now.');
        return;
      }

      setResult((prev) =>
        prev ? { ...prev, stage1Rows: payload.data?.stage1Rows ?? [] } : prev
      );
    } catch {
      setBreakdownError('Network error while loading the A & B context box. Please retry.');
    } finally {
      setIsLoadingBreakdown(false);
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
    setIsLoadingBreakdown(false);
    setBreakdownError(null);
    setJdInput('');
    setLastAnalyzedJd('');
    setResult(null);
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
          location: result.boxC.location,
          existingTerms,
        }),
      });

      const payload = (await response.json()) as {
        data?: {
          exclusions: string[];
          domainIndustry: string[];
          targetCompanies: string[];
          targetCompaniesPrimary?: string[];
          targetCompaniesSecondary?: string[];
          notExclusions: string;
          domainIndustryBoolean: string;
          targetCompaniesBoolean: string;
          targetCompaniesPrimaryBoolean?: string;
          targetCompaniesSecondaryBoolean?: string;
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
                  targetCompaniesPrimary: addOns.targetCompaniesPrimary,
                  targetCompaniesSecondary: addOns.targetCompaniesSecondary,
                },
              },
              boxD: {
                ...prev.boxD,
                notExclusions: addOns.notExclusions,
                domainIndustry: addOns.domainIndustryBoolean,
                targetCompanies: addOns.targetCompaniesBoolean,
                targetCompaniesPrimary: addOns.targetCompaniesPrimaryBoolean,
                targetCompaniesSecondary: addOns.targetCompaniesSecondaryBoolean,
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

  const handlePortalModeChange = (next: BooleanPortalMode) => {
    setPortalMode(next);
    saveBooleanPortalMode(next);
  };

  const displayBoxD = useMemo<BoxDBooleanBlocks | null>(() => {
    if (!result) return null;
    const rawClusterA = result.boxD.primarySkills.clusterA || '';
    const clusterA = /\s+AND\s+/.test(rawClusterA)
      ? transformBooleanExpressionForPortal(rawClusterA, portalMode)
      : formatOrGroupForPortal(
          result.boxC.primarySkills.coreDomainAnchor,
          portalMode,
          true
        ) || rawClusterA;

    const rawClusterC = result.boxD.primarySkills.clusterC || '';
    const clusterC = /\s+AND\s+/.test(rawClusterC)
      ? transformBooleanExpressionForPortal(rawClusterC, portalMode)
      : formatOrGroupForPortal(
          result.boxC.primarySkills.handsOnTools,
          portalMode,
          true
        ) || rawClusterC;

    return {
      title:
        formatOrGroupForPortal(result.boxC.titles, portalMode, false) ||
        result.boxD.title,
      contextWords:
        formatOrGroupForPortal(result.boxC.primarySkills.contextWords, portalMode, true) ||
        result.boxD.contextWords,
      primarySkills: {
        clusterA,
        clusterB:
          formatOrGroupForPortal(
            result.boxC.primarySkills.architectureFoundations,
            portalMode,
            true
          ) || result.boxD.primarySkills.clusterB,
        clusterC,
      },
      secondarySkill:
        formatSecondarySkillsForPortal(result.boxC.secondarySkills, portalMode) ||
        result.boxD.secondarySkill,
      notExclusions: '',
      domainIndustry: formatOrGroupForPortal(
        result.boxC.addOns.domainIndustry,
        portalMode,
        true
      ),
      targetCompanies: formatOrGroupForPortal(
        result.boxC.addOns.targetCompanies,
        portalMode,
        false
      ),
      targetCompaniesPrimary: formatOrGroupForPortal(
        result.boxC.addOns.targetCompaniesPrimary ??
          result.boxC.addOns.targetCompanies.slice(
            0,
            Math.ceil(result.boxC.addOns.targetCompanies.length / 2)
          ),
        portalMode,
        false
      ),
      targetCompaniesSecondary: formatOrGroupForPortal(
        result.boxC.addOns.targetCompaniesSecondary ??
          result.boxC.addOns.targetCompanies.slice(
            Math.ceil(result.boxC.addOns.targetCompanies.length / 2)
          ),
        portalMode,
        false
      ),
    };
  }, [result, portalMode]);

  return (
    <div className="max-w-[1140px] mx-auto min-h-[calc(100vh-120px)] flex flex-col gap-5">
      {/* Minimal Sticky Header */}
      <div className="sticky top-[64px] z-20 -mx-1 px-1 pt-1 pb-3 bg-white/95 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              Boolean Assist
            </h1>
            {result?.roleLabel && (
              <span className="text-[13px] font-medium text-slate-500 truncate max-w-[300px]">
                · {result.roleLabel}
              </span>
            )}
          </div>

          <div
            role="group"
            aria-label="Boolean syntax mode"
            className="inline-flex items-center rounded-[8px] border border-slate-200 bg-slate-100/80 p-0.5"
          >
            <button
              type="button"
              onClick={() => handlePortalModeChange('naukri')}
              aria-pressed={portalMode === 'naukri'}
              title={'Naukri mode: converts plurals and variants to * wildcards (e.g., LLM*, "Graph Database*", "Knowledge Graph*")'}
              className={`rounded-[6px] px-2.5 py-1 text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                portalMode === 'naukri'
                  ? 'bg-white text-[#131b2e] shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              Naukri
            </button>
            <button
              type="button"
              onClick={() => handlePortalModeChange('linkedin')}
              aria-pressed={portalMode === 'linkedin'}
              title="LinkedIn mode: expands singular, plural, and spelling variants explicitly (no * wildcards)"
              className={`rounded-[6px] px-2.5 py-1 text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                portalMode === 'linkedin'
                  ? 'bg-white text-[#131b2e] shadow-xs'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              LinkedIn
            </button>
          </div>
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
              onClick={() => void handleToggleBreakdown()}
              aria-expanded={showBreakdown}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12.5px] font-medium text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
              <span>
                {showBreakdown ? 'Hide A & B Context Box' : 'Show A & B Context Box'}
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

        {/* Direct Boolean Loading State (No A/B/C/D Overhead) */}
        {isAnalyzing ? (
          <div className="space-y-4 pb-2">
            <div className="rounded-[12px] border border-[#2859c5]/20 bg-gradient-to-br from-[#f8fbff] to-white p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Loader2
                  className="w-4 h-4 text-[#2859c5] animate-spin shrink-0"
                  aria-hidden="true"
                />
                <p className="text-[14px] font-semibold text-[#131b2e]">
                  Reading the full JD and building your 7 Boolean &amp; recruiter blocks…
                </p>
              </div>
              <span className="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">
                {elapsedSec}s
              </span>
            </div>

            <div className="space-y-3">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="rounded-[12px] border border-slate-200/80 bg-white p-5 space-y-2.5"
                >
                  <div className="h-4 w-44 rounded bg-slate-100 animate-pulse" />
                  <div className="h-11 w-full rounded bg-slate-100 animate-pulse" />
                </div>
              ))}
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
              Paste a Job Description below to jump straight into your 7 Boolean &amp; recruiter blocks. The paragraph-by-paragraph A &amp; B context box stays optional on demand whenever you want to inspect it.
            </p>
          </div>
        ) : (
          <div className="space-y-8 pb-2">
            {/* ON-DEMAND A & B CONTEXT BOX (SEPARATE FEATURE — ONLY LOADED ON CLICK) */}
            {showBreakdown && (
              <div className="rounded-[14px] border border-slate-200/90 bg-slate-50/50 p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                  <div>
                    <h2 className="text-[14px] font-bold text-[#131b2e]">
                      A &amp; B Context Box (Paragraph-by-Paragraph Breakdown)
                    </h2>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      Loaded separately on demand — does not delay or affect your Boolean strings below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBreakdown(false)}
                    className="rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-slate-700 cursor-pointer shrink-0"
                  >
                    Hide
                  </button>
                </div>

                {isLoadingBreakdown ? (
                  <div className="rounded-[12px] border border-slate-200/80 bg-white p-6 flex items-center gap-2.5 text-[13.5px] text-slate-600">
                    <Loader2 className="w-4 h-4 text-[#2859c5] animate-spin shrink-0" aria-hidden="true" />
                    <span>Generating paragraph-by-paragraph A &amp; B context breakdown…</span>
                  </div>
                ) : breakdownError ? (
                  <div className="rounded-[10px] border border-red-200 bg-red-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[12.5px] font-medium text-red-700">{breakdownError}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowBreakdown(false);
                        window.setTimeout(() => void handleToggleBreakdown(), 0);
                      }}
                      className="rounded-[7px] border border-red-200 bg-white hover:bg-red-50 px-3 py-1 text-[12px] font-semibold text-red-700 cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                ) : result.stage1Rows.length > 0 ? (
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
                        Extracted expectation, must-have &amp; preferred signals per paragraph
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
                ) : null}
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
                      onClick={() => void handleToggleBreakdown()}
                      className="font-semibold text-[#2859c5] hover:underline cursor-pointer"
                    >
                      {showBreakdown
                        ? 'Hide the A & B context box'
                        : 'Show the A & B context box'}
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
                  code={displayBoxD?.title ?? result.boxD.title}
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 2. MUST HAVE */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-2-must-have"
                  title="2. MUST HAVE"
                  subtitle="Gatekeeper filter — technical role/tool/terms required or the CV gets rejected (distinct pillars joined with AND)"
                  code={
                    displayBoxD?.primarySkills.clusterA ??
                    result.boxD.primarySkills.clusterA
                  }
                  emptyNote="No isolated gatekeeper term extracted — review Primary Skills below."
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 3. Primary Skills */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-3-primary"
                  title="3. Primary Skills"
                  subtitle="Core required hands-on skills, languages, frameworks, and libraries for the role"
                  code={
                    displayBoxD?.primarySkills.clusterC ??
                    result.boxD.primarySkills.clusterC
                  }
                  emptyNote="No additional Primary Skills extracted."
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 4. Secondary Skills */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-4-secondary"
                  title="4. Secondary Skills"
                  subtitle="Good-to-have / preferred bonus skills — tools and methodologies are separated with AND"
                  code={displayBoxD?.secondarySkill ?? result.boxD.secondarySkill}
                  emptyNote="No preferred secondary skills specified in this JD."
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 5. Additional Tools / Resources */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                <CopyCodeBlock
                  id="list-5-tools"
                  title="5. Additional Tools / Resources"
                  subtitle="Supporting & workplace tools used day to day (e.g., MS Teams, Outlook, Jira, Confluence, Git)"
                  code={
                    displayBoxD?.primarySkills.clusterB ??
                    result.boxD.primarySkills.clusterB
                  }
                  emptyNote="No supporting or workplace tools mentioned in this JD."
                  copiedKey={copiedKey}
                  onCopy={(key, text) => void handleCopy(key, text)}
                />
              </section>

              {/* 6. JD Context */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-bold text-[#131b2e] leading-snug">
                      6. JD Context
                    </h3>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      Top 3 points — what the interview panel is looking for
                    </p>
                  </div>
                  {(result.boxC.jdContext?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          'list-6-context',
                          (result.boxC.jdContext ?? []).map((p) => `• ${p}`).join('\n')
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {copiedKey === 'list-6-context' ? (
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
                  )}
                </div>

                {result.boxC.jdContext && result.boxC.jdContext.length > 0 ? (
                  <ul className="rounded-[9px] border border-slate-200/85 bg-slate-50/70 px-4 py-3 space-y-1.5 text-[13px] leading-[1.55] text-[#131b2e] list-disc list-inside">
                    {result.boxC.jdContext.map((point, idx) => (
                      <li key={`jd-context-${idx}`}>{point}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-[9px] border border-slate-200/70 bg-slate-50/50 px-3.5 py-2.5 text-[12.5px] text-slate-500">
                    Run a fresh JD analysis to populate the top 3 interview panel points.
                  </p>
                )}
              </section>

              {/* 7. Recruiter Notes */}
              <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[15px] font-bold text-[#131b2e] leading-snug">
                      7. Recruiter Notes
                    </h3>
                    <p className="text-[12.5px] text-slate-500 mt-0.5">
                      Top 3 core resume checks (certifications, deep ownership &amp; subtle deal-breakers — not generic years or education)
                    </p>
                  </div>
                  {(result.boxC.recruiterNotes?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          'list-7-notes',
                          (result.boxC.recruiterNotes ?? []).map((n) => `• ${n}`).join('\n')
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {copiedKey === 'list-7-notes' ? (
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
                  )}
                </div>

                {result.boxC.recruiterNotes && result.boxC.recruiterNotes.length > 0 ? (
                  <ul className="rounded-[9px] border border-slate-200/85 bg-slate-50/70 px-4 py-3 space-y-1.5 text-[13px] leading-[1.55] text-[#131b2e] list-disc list-inside">
                    {result.boxC.recruiterNotes.map((note, idx) => (
                      <li key={`note-${idx}`}>{note}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-[9px] border border-slate-200/70 bg-slate-50/50 px-3.5 py-2.5 text-[12.5px] text-slate-600 space-y-1">
                    {result.boxC.experienceLevel && (
                      <p>
                        <span className="font-semibold text-[#131b2e]">Experience:</span>{' '}
                        {result.boxC.experienceLevel}
                      </p>
                    )}
                    {result.boxC.location && (
                      <p>
                        <span className="font-semibold text-[#131b2e]">Location / Work Mode:</span>{' '}
                        {result.boxC.location}
                      </p>
                    )}
                    {!result.boxC.experienceLevel && !result.boxC.location && (
                      <p className="text-slate-500">
                        Run a fresh JD analysis to populate detailed Recruiter Notes.
                      </p>
                    )}
                  </div>
                )}
              </section>

              {!result.addOnsLoaded ? (
                <section className="rounded-[12px] border border-dashed border-slate-300 bg-slate-50/60 p-5 sm:p-6 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-bold text-[#131b2e]">
                          Domain / Industry · Target Companies
                        </h3>
                        <span className="text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 rounded-[5px] px-2 py-0.5">
                          if needed
                        </span>
                      </div>
                      <p className="text-[12.5px] text-slate-500">
                        Optional add-on blocks—kept on demand so Sections 1–7 load fast.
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
                          : 'Generate Add-Ons (Domain & Target Companies)'}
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
                  {/* Domain / Industry — if needed */}
                  <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6">
                    <CopyCodeBlock
                      id="list-5-domain"
                      title="Domain / Industry"
                      optionalTag="if needed"
                      subtitle="Business sector/industry keywords only (e.g., Fintech, financial*, Healthcare) — tech stacks and generic IT terms are excluded."
                      code={displayBoxD?.domainIndustry ?? result.boxD.domainIndustry}
                      emptyNote="No business industry filter needed — this role looks industry-agnostic."
                      copiedKey={copiedKey}
                      onCopy={(key, text) => void handleCopy(key, text)}
                    />
                  </section>

                  {/* Target Companies — Primary & Secondary */}
                  <section className="rounded-[12px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15.5px] font-bold tracking-[-0.015em] text-[#131b2e]">
                          Target Companies
                        </h3>
                        <span className="text-[11.5px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 rounded-[5px] px-2 py-0.5">
                          if needed
                        </span>
                      </div>
                      <p className="text-[12.5px] text-slate-500">
                        {result.hiringCompany
                          ? `India-first peer pool split into Primary (left) and Secondary (right), excluding ${result.hiringCompany}.`
                          : 'India-first peer pool split into Primary (left) and Secondary (right).'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Primary (left) */}
                      <div className="rounded-[10px] border border-slate-200/90 bg-slate-50/40 p-4 flex flex-col">
                        <CopyCodeBlock
                          id="list-6-companies-primary"
                          title="Primary"
                          subtitle="Direct peers and exact-domain competitors."
                          code={
                            displayBoxD?.targetCompaniesPrimary ??
                            result.boxD.targetCompaniesPrimary ??
                            ''
                          }
                          emptyNote="No primary target companies suggested for this JD."
                          copiedKey={copiedKey}
                          onCopy={(key, text) => void handleCopy(key, text)}
                        />
                      </div>

                      {/* Secondary (right) */}
                      <div className="rounded-[10px] border border-slate-200/90 bg-slate-50/40 p-4 flex flex-col">
                        <CopyCodeBlock
                          id="list-6-companies-secondary"
                          title="Secondary"
                          subtitle="Adjacent peers to widen your search pool."
                          code={
                            displayBoxD?.targetCompaniesSecondary ??
                            result.boxD.targetCompaniesSecondary ??
                            ''
                          }
                          emptyNote="No secondary target companies suggested for this JD."
                          copiedKey={copiedKey}
                          onCopy={(key, text) => void handleCopy(key, text)}
                        />
                      </div>
                    </div>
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
