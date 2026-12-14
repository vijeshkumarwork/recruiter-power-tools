import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Layers, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import {
  consumeBooleanToXRayPending,
  readBooleanToXRayPayload,
  readRecentSimplifiedJdText,
  XRAY_STATE_CACHE_KEY,
  type BooleanToXRayPayload,
} from '../lib/sourcingBridge';
import type { ModuleViewProps } from './types';

type SearchPlatform = 'linkedin' | 'github';

interface XRaySearchCriteria {
  platform: SearchPlatform;
  country: string;
  title: string;
  primarySkills: string;
  secondarySkills: string;
  location: string;
  excludeKeywords: string;
  currentEmployer: string;
  pastEmployer: string;
  certificates: string;
  education: string;
  excludeJobPages: boolean;
  autoExpandAliases: boolean;
}

interface NormalizedFieldResult {
  raw: string;
  tokens: string[];
  booleanClause: string;
  adjustments: string[];
}

interface CompiledXRayQuery {
  query: string;
  googleSearchUrl: string;
  platformSiteOperator: string;
  fieldBreakdown: {
    country: string;
    title: NormalizedFieldResult;
    primarySkills: NormalizedFieldResult;
    secondarySkills: NormalizedFieldResult;
    location: NormalizedFieldResult;
    excludeKeywords: NormalizedFieldResult;
    currentEmployer: NormalizedFieldResult;
    pastEmployer: NormalizedFieldResult;
    certificates: NormalizedFieldResult;
    education: NormalizedFieldResult;
  };
  activeCriteriaCount: number;
  allCriteriaTerms: string[];
}

interface CountryOption {
  code: string;
  name: string;
  linkedinSubdomain: string;
}

const PSE_ENGINE_ID = '7666b426aff27440a';

const PSE_FULL_WIDTH_CSS = `
.scoutray-pse-container,
.scoutray-pse-container .gsc-control-cse,
.scoutray-pse-container .gsc-control-wrapper-cse,
.scoutray-pse-container .gsc-results-wrapper-nooverlay,
.scoutray-pse-container .gsc-results-wrapper-visible,
.scoutray-pse-container .gsc-resultsRoot,
.scoutray-pse-container .gsc-results,
.scoutray-pse-container .gsc-wrapper,
.scoutray-pse-container .gsc-above-wrapper-area,
.scoutray-pse-container .gsc-webResult,
.scoutray-pse-container .gsc-result,
.scoutray-pse-container .gs-webResult,
.scoutray-pse-container .gs-result,
.scoutray-pse-container table.gsc-table-result {
  width: 100% !important;
  max-width: 100% !important;
}
.scoutray-pse-container .gsc-control-cse {
  padding: 0 !important;
  border: none !important;
  background-color: transparent !important;
}
.scoutray-pse-container .gsc-table-cell-snippet-close,
.scoutray-pse-container .gsc-table-cell-snippet-open {
  width: 100% !important;
}
.scoutray-pse-container .gs-webResult .gs-snippet,
.scoutray-pse-container .gs-webResult .gs-title,
.scoutray-pse-container .gs-webResult .gs-title * {
  max-width: 100% !important;
}
`;

const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'IN', name: 'India', linkedinSubdomain: 'in.linkedin.com/in' },
  { code: 'US', name: 'United States', linkedinSubdomain: 'www.linkedin.com/in' },
  { code: 'GLOBAL', name: 'Global (All Countries)', linkedinSubdomain: 'linkedin.com/in' },
  { code: 'UK', name: 'United Kingdom', linkedinSubdomain: 'uk.linkedin.com/in' },
  { code: 'CA', name: 'Canada', linkedinSubdomain: 'ca.linkedin.com/in' },
  { code: 'DE', name: 'Germany', linkedinSubdomain: 'de.linkedin.com/in' },
  { code: 'AU', name: 'Australia', linkedinSubdomain: 'au.linkedin.com/in' },
  { code: 'SG', name: 'Singapore', linkedinSubdomain: 'sg.linkedin.com/in' },
  { code: 'NL', name: 'Netherlands', linkedinSubdomain: 'nl.linkedin.com/in' },
  { code: 'FR', name: 'France', linkedinSubdomain: 'fr.linkedin.com/in' },
  { code: 'AE', name: 'United Arab Emirates', linkedinSubdomain: 'ae.linkedin.com/in' },
  { code: 'IE', name: 'Ireland', linkedinSubdomain: 'ie.linkedin.com/in' },
  { code: 'IL', name: 'Israel', linkedinSubdomain: 'il.linkedin.com/in' },
  { code: 'JP', name: 'Japan', linkedinSubdomain: 'jp.linkedin.com/in' },
  { code: 'BR', name: 'Brazil', linkedinSubdomain: 'br.linkedin.com/in' },
  { code: 'PL', name: 'Poland', linkedinSubdomain: 'pl.linkedin.com/in' },
  { code: 'ES', name: 'Spain', linkedinSubdomain: 'es.linkedin.com/in' },
  { code: 'SE', name: 'Sweden', linkedinSubdomain: 'se.linkedin.com/in' },
  { code: 'CH', name: 'Switzerland', linkedinSubdomain: 'ch.linkedin.com/in' },
];

const DEFAULT_CRITERIA: XRaySearchCriteria = {
  platform: 'linkedin',
  country: 'IN',
  title: '',
  primarySkills: '',
  secondarySkills: '',
  location: '',
  excludeKeywords: '',
  currentEmployer: '',
  pastEmployer: '',
  certificates: '',
  education: '',
  excludeJobPages: true,
  autoExpandAliases: true,
};

const ALIAS_MAP: Record<string, string[]> = {
  js: ['JavaScript', 'JS'],
  javascript: ['JavaScript', 'JS'],
  ts: ['TypeScript', 'TS'],
  typescript: ['TypeScript', 'TS'],
  react: ['React', 'ReactJS', 'React.js'],
  reactjs: ['React', 'ReactJS', 'React.js'],
  node: ['Node.js', 'NodeJS'],
  nodejs: ['Node.js', 'NodeJS'],
  'node js': ['Node.js', 'NodeJS'],
  next: ['Next.js', 'NextJS'],
  nextjs: ['Next.js', 'NextJS'],
  k8s: ['Kubernetes', 'K8s'],
  kubernetes: ['Kubernetes', 'K8s'],
  aws: ['AWS', 'Amazon Web Services'],
  gcp: ['GCP', 'Google Cloud'],
  azure: ['Azure', 'Microsoft Azure'],
  ml: ['Machine Learning', 'ML'],
  ai: ['Artificial Intelligence', 'AI'],
  genai: ['Generative AI', 'GenAI', 'LLM'],
  llm: ['LLM', 'Large Language Models'],
  postgres: ['PostgreSQL', 'Postgres'],
  postgresql: ['PostgreSQL', 'Postgres'],
  py: ['Python'],
  golang: ['Go', 'Golang'],
  go: ['Go', 'Golang'],
  cpp: ['C++'],
  csharp: ['C#', '.NET'],
  dotnet: ['.NET', 'C#'],
  qa: ['QA', 'Quality Assurance', 'SDET'],
  pm: ['Product Manager', 'PM'],
  tpm: ['Technical Program Manager', 'TPM'],
  em: ['Engineering Manager'],
  sre: ['SRE', 'Site Reliability Engineer'],
  devops: ['DevOps', 'Platform Engineer'],
  sr: ['Senior', 'Sr'],
  jr: ['Junior', 'Jr'],
  eng: ['Engineer', 'Engineering'],
  dev: ['Developer'],
  swe: ['Software Engineer', 'SWE'],
  fe: ['Frontend', 'Front End'],
  frontend: ['Frontend', 'Front End'],
  be: ['Backend', 'Back End'],
  backend: ['Backend', 'Back End'],
  fullstack: ['Full Stack', 'Fullstack'],
  'full stack': ['Full Stack', 'Fullstack'],
  blr: ['Bengaluru', 'Bangalore'],
  bangalore: ['Bengaluru', 'Bangalore'],
  bengaluru: ['Bengaluru', 'Bangalore'],
  sf: ['San Francisco', 'SF', 'Bay Area'],
  nyc: ['New York', 'NYC'],
  la: ['Los Angeles'],
  ncr: ['Delhi', 'Gurgaon', 'Gurugram', 'Noida'],
  hyd: ['Hyderabad'],
  mum: ['Mumbai'],
  lon: ['London'],
  'aws saa': ['AWS Certified Solutions Architect', 'AWS SAA'],
  cka: ['CKA', 'Certified Kubernetes Administrator'],
  pmp: ['PMP', 'Project Management Professional'],
  cissp: ['CISSP'],
  btech: ['B.Tech', 'BTech', 'Bachelor of Technology'],
  'b.tech': ['B.Tech', 'BTech', 'Bachelor of Technology'],
  mtech: ['M.Tech', 'MTech', 'Master of Technology'],
  cs: ['Computer Science'],
  iit: ['IIT', 'Indian Institute of Technology'],
  mit: ['MIT', 'Massachusetts Institute of Technology'],
};

const FILLER_PREFIXES = [
  /^(looking\s+for|need|must\s+have|required|should\s+have|good\s+to\s+have|nice\s+to\s+have|prefer|preferably|located\s+in|based\s+in|from|near|in|at|with|having|worked\s+at|ex|former|previously\s+at|certified\s+in|degree\s+in|no|not|exclude|without|avoid)\s+/i,
];

function stripFillerWords(text: string): string {
  let cleaned = text.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of FILLER_PREFIXES) {
      const next = cleaned.replace(pattern, '').trim();
      if (next !== cleaned) {
        cleaned = next;
        changed = true;
      }
    }
  }
  return cleaned;
}

function quoteIfNeeded(term: string): string {
  const trimmed = term.trim().replace(/^["']+|["']+$/g, '');
  if (!trimmed) return '';
  if (/[\s.&+#/-]/.test(trimmed)) {
    return `"${trimmed}"`;
  }
  return trimmed;
}

function tokenizeRawInput(raw: string): { tokens: string[]; adjustments: string[] } {
  const trimmed = raw.trim();
  if (!trimmed) return { tokens: [], adjustments: [] };

  const adjustments: string[] = [];
  const working = trimmed
    .replace(/[()]/g, ' ')
    .replace(/\b(maybe|plus|along\s+with|as\s+well\s+as|such\s+as|like|e\.g\.?)\b/gi, ',');

  if (/\b(and|or|maybe|plus|with|no|without|exclude)\b/i.test(trimmed)) {
    adjustments.push('Cleaned natural phrasing into search terms');
  }

  const rawParts = working
    .split(/[,;\n|]+|\s+\/\s+|\s+(?:AND|OR|&|\+)\s+/i)
    .map((part) => stripFillerWords(part))
    .map((part) => part.replace(/^[-!]+/, '').trim())
    .filter((part) => part.length > 0);

  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of rawParts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(part);
    }
  }

  return { tokens, adjustments };
}

function expandToken(token: string, autoExpand: boolean): { expr: string; expanded: boolean } {
  const normalizedKey = token.toLowerCase().trim();
  if (autoExpand && ALIAS_MAP[normalizedKey]) {
    const aliases = ALIAS_MAP[normalizedKey];
    if (aliases.length > 1) {
      return {
        expr: `(${aliases.map(quoteIfNeeded).join(' OR ')})`,
        expanded: true,
      };
    }
    return {
      expr: quoteIfNeeded(aliases[0]),
      expanded: aliases[0].toLowerCase() !== normalizedKey,
    };
  }

  if (autoExpand && /\s/.test(token)) {
    const words = token.split(/\s+/);
    const expandedWords = words.map((w) => {
      const lower = w.toLowerCase();
      if (lower === 'sr' || lower === 'sr.') return 'Senior';
      if (lower === 'jr' || lower === 'jr.') return 'Junior';
      if (lower === 'dev') return 'Developer';
      if (lower === 'eng') return 'Engineer';
      if (lower === 'mgr') return 'Manager';
      return w;
    });
    const rebuilt = expandedWords.join(' ');
    if (rebuilt.toLowerCase() !== normalizedKey) {
      return {
        expr: `(${quoteIfNeeded(rebuilt)} OR ${quoteIfNeeded(token)})`,
        expanded: true,
      };
    }
  }

  return { expr: quoteIfNeeded(token), expanded: false };
}

function normalizeOrGroup(raw: string, autoExpand: boolean): NormalizedFieldResult {
  const { tokens, adjustments } = tokenizeRawInput(raw);
  if (tokens.length === 0) {
    return { raw, tokens: [], booleanClause: '', adjustments: [] };
  }

  const parts = tokens.map((token) => expandToken(token, autoExpand).expr);
  const booleanClause = parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
  return { raw, tokens, booleanClause, adjustments };
}

function splitTopLevelAndGroups(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let inQuote = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (!inQuote) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;

      if (depth === 0 && (ch === ',' || ch === ';' || ch === '\n' || ch === '|')) {
        if (current.trim()) parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());

  const finalParts: string[] = [];
  for (const part of parts) {
    if (/\s+\bOR\b\s+/i.test(part)) {
      finalParts.push(part);
    } else {
      const subParts = part
        .split(/\s+\/\s+|\s+(?:AND|&|\+)\s+/i)
        .map((s) => s.trim())
        .filter(Boolean);
      finalParts.push(...subParts);
    }
  }
  return finalParts;
}

function normalizeAndGroup(raw: string, autoExpand: boolean): NormalizedFieldResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { raw, tokens: [], booleanClause: '', adjustments: [] };
  }

  const groups = splitTopLevelAndGroups(trimmed);
  const tokens: string[] = [];
  const clauses: string[] = [];
  const seenTokens = new Set<string>();
  const adjustments: string[] = [];

  for (const group of groups) {
    if (/\s+\bOR\b\s+/i.test(group)) {
      const orTokens = tokenizeRawInput(group.replace(/\s+\bOR\b\s+/gi, ',')).tokens;
      if (orTokens.length === 0) continue;
      for (const t of orTokens) {
        if (!seenTokens.has(t.toLowerCase())) {
          seenTokens.add(t.toLowerCase());
          tokens.push(t);
        }
      }
      const orParts = orTokens.map((t) => expandToken(t, autoExpand).expr);
      clauses.push(orParts.length === 1 ? orParts[0] : `(${orParts.join(' OR ')})`);
    } else {
      const cleaned = stripFillerWords(group.replace(/[()]/g, ' ').replace(/^[-!]+/, '').trim());
      if (!cleaned) continue;
      if (!seenTokens.has(cleaned.toLowerCase())) {
        seenTokens.add(cleaned.toLowerCase());
        tokens.push(cleaned);
        clauses.push(expandToken(cleaned, autoExpand).expr);
      }
    }
  }

  if (/\b(and|or|maybe|plus|with)\b/i.test(trimmed)) {
    adjustments.push('Cleaned natural phrasing into search terms');
  }

  return { raw, tokens, booleanClause: clauses.join(' '), adjustments };
}

function normalizeExcludeGroup(raw: string): NormalizedFieldResult {
  const { tokens, adjustments } = tokenizeRawInput(raw);
  if (tokens.length === 0) {
    return { raw, tokens: [], booleanClause: '', adjustments: [] };
  }

  const parts = tokens.map((token) => `-${quoteIfNeeded(token)}`);
  return { raw, tokens, booleanClause: parts.join(' '), adjustments };
}

function compileXRayQuery(criteria: XRaySearchCriteria): CompiledXRayQuery {
  const countryOption =
    COUNTRY_OPTIONS.find((c) => c.code === criteria.country) || COUNTRY_OPTIONS[0];

  const platformSiteOperator = `site:${countryOption.linkedinSubdomain}`;

  const title = normalizeOrGroup(criteria.title, criteria.autoExpandAliases);
  const primarySkills = normalizeAndGroup(criteria.primarySkills, criteria.autoExpandAliases);
  const secondarySkills = normalizeOrGroup(criteria.secondarySkills, criteria.autoExpandAliases);
  const location = normalizeOrGroup(criteria.location, criteria.autoExpandAliases);
  const excludeKeywords = normalizeExcludeGroup(criteria.excludeKeywords);
  const currentEmployer = normalizeOrGroup(criteria.currentEmployer, false);
  const pastEmployer = normalizeOrGroup(criteria.pastEmployer, false);
  const certificates = normalizeOrGroup(criteria.certificates, criteria.autoExpandAliases);
  const education = normalizeOrGroup(criteria.education, criteria.autoExpandAliases);

  const clauses: string[] = [platformSiteOperator];
  if (criteria.excludeJobPages) {
    clauses.push('-inurl:jobs -inurl:company -intitle:jobs');
  }
  if (title.booleanClause) clauses.push(title.booleanClause);
  if (primarySkills.booleanClause) clauses.push(primarySkills.booleanClause);
  if (secondarySkills.booleanClause) clauses.push(secondarySkills.booleanClause);
  if (location.booleanClause) clauses.push(location.booleanClause);
  if (currentEmployer.booleanClause) clauses.push(currentEmployer.booleanClause);
  if (pastEmployer.booleanClause) clauses.push(pastEmployer.booleanClause);
  if (certificates.booleanClause) clauses.push(certificates.booleanClause);
  if (education.booleanClause) clauses.push(education.booleanClause);
  if (excludeKeywords.booleanClause) clauses.push(excludeKeywords.booleanClause);

  const query = clauses.join(' ');
  const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;

  const allCriteriaTerms = [
    ...title.tokens,
    ...primarySkills.tokens,
    ...secondarySkills.tokens,
    ...location.tokens,
    ...currentEmployer.tokens,
    ...pastEmployer.tokens,
    ...certificates.tokens,
    ...education.tokens,
  ];

  const activeFields = [
    title.tokens.length > 0,
    primarySkills.tokens.length > 0,
    secondarySkills.tokens.length > 0,
    location.tokens.length > 0,
    excludeKeywords.tokens.length > 0,
    currentEmployer.tokens.length > 0,
    pastEmployer.tokens.length > 0,
    certificates.tokens.length > 0,
    education.tokens.length > 0,
    countryOption.code !== 'GLOBAL',
  ];

  return {
    query,
    googleSearchUrl,
    platformSiteOperator,
    fieldBreakdown: {
      country: countryOption.name,
      title,
      primarySkills,
      secondarySkills,
      location,
      excludeKeywords,
      currentEmployer,
      pastEmployer,
      certificates,
      education,
    },
    activeCriteriaCount: activeFields.filter(Boolean).length,
    allCriteriaTerms,
  };
}

declare global {
  interface Window {
    __gcse?: {
      parsetags?: 'explicit' | 'onload';
      callback?: () => void;
    };
    google?: {
      search?: {
        cse?: {
          element?: {
            render: (opts: {
              div: string | HTMLElement;
              tag: 'searchresults-only' | 'search';
              gname?: string;
              attributes?: Record<string, string>;
            }) => void;
            getElement: (gname: string) => {
              execute: (query: string) => void;
              clearAllResults: () => void;
            } | null;
          };
        };
      };
    };
  }
}

function loadInitialXRayState(): {
  criteria: XRaySearchCriteria;
  naturalInput: string;
  importedFromBoolean: string | null;
} {
  const pending = consumeBooleanToXRayPending();
  const booleanPayload = readBooleanToXRayPayload();

  let savedCriteria: Partial<XRaySearchCriteria> | null = null;
  let savedNatural = '';
  try {
    const raw = sessionStorage.getItem(XRAY_STATE_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        criteria?: Partial<XRaySearchCriteria>;
        naturalInput?: string;
      };
      if (parsed.criteria && typeof parsed.criteria === 'object') {
        savedCriteria = parsed.criteria;
      }
      if (typeof parsed.naturalInput === 'string') {
        savedNatural = parsed.naturalInput;
      }
    }
  } catch {
    // Ignore storage error
  }

  if (pending && booleanPayload) {
    return {
      criteria: {
        ...DEFAULT_CRITERIA,
        ...savedCriteria,
        platform: 'linkedin',
        country: booleanPayload.country || 'IN',
        title: booleanPayload.title,
        primarySkills: booleanPayload.primarySkills,
        secondarySkills: booleanPayload.secondarySkills,
        location: booleanPayload.location,
        excludeKeywords: booleanPayload.excludeKeywords,
      },
      naturalInput: savedNatural,
      importedFromBoolean: booleanPayload.roleLabel || 'Boolean Assist',
    };
  }

  return {
    criteria: savedCriteria ? { ...DEFAULT_CRITERIA, ...savedCriteria } : DEFAULT_CRITERIA,
    naturalInput: savedNatural,
    importedFromBoolean: null,
  };
}

function splitCommaTerms(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toggleTermInCommaField(currentRaw: string, term: string): string {
  const existing = splitCommaTerms(currentRaw);
  const lower = term.trim().toLowerCase();
  const hasTerm = existing.some((item) => item.toLowerCase() === lower);
  if (hasTerm) {
    return existing.filter((item) => item.toLowerCase() !== lower).join(', ');
  }
  return [...existing, term.trim()].join(', ');
}

export function XRaySearchModule({ onNavigateModule }: Partial<ModuleViewProps>) {
  const initialRef = useRef<ReturnType<typeof loadInitialXRayState> | null>(null);
  if (!initialRef.current) {
    initialRef.current = loadInitialXRayState();
  }

  const [criteria, setCriteria] = useState<XRaySearchCriteria>(initialRef.current.criteria);
  const [pseTrigger, setPseTrigger] = useState<number>(0);

  const [naturalInput, setNaturalInput] = useState(initialRef.current.naturalInput);
  const [isParsingNatural, setIsParsingNatural] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [booleanPayload, setBooleanPayload] = useState<BooleanToXRayPayload | null>(() =>
    readBooleanToXRayPayload()
  );
  const [recentJd] = useState<string>(() => readRecentSimplifiedJdText());
  const [showSkillPicker, setShowSkillPicker] = useState(false);
  const [linkedBanner, setLinkedBanner] = useState<string | null>(
    initialRef.current.importedFromBoolean
  );

  const [scriptReady, setScriptReady] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const renderedRef = useRef(false);

  const compiled = useMemo(() => compileXRayQuery(criteria), [criteria]);

  const hasKeywords = useMemo(
    () =>
      compiled.allCriteriaTerms.length > 0 ||
      compiled.fieldBreakdown.excludeKeywords.tokens.length > 0,
    [compiled],
  );

  // Persist X-Ray fields so switching to Boolean Assist or other tabs never erases work
  useEffect(() => {
    try {
      sessionStorage.setItem(
        XRAY_STATE_CACHE_KEY,
        JSON.stringify({
          criteria,
          naturalInput,
        })
      );
    } catch {
      // Ignore storage error
    }
  }, [criteria, naturalInput]);

  // Refresh Boolean Assist link snapshot on mount
  useEffect(() => {
    setBooleanPayload(readBooleanToXRayPayload());
  }, []);

  useEffect(() => {
    if (!document.getElementById('xray-pse-width-styles')) {
      const style = document.createElement('style');
      style.id = 'xray-pse-width-styles';
      style.textContent = PSE_FULL_WIDTH_CSS;
      document.head.appendChild(style);
    }
  }, []);

  useEffect(() => {
    setScriptError(null);
    let cancelled = false;

    const renderElement = () => {
      if (cancelled || !containerRef.current) return;
      const cseEl = window.google?.search?.cse?.element;
      if (!cseEl) return;

      if (!renderedRef.current) {
        containerRef.current.innerHTML = '';
        cseEl.render({
          div: containerRef.current,
          tag: 'searchresults-only',
          gname: 'scoutray-pse',
          attributes: { linkTarget: '_blank' },
        });
        renderedRef.current = true;
      }
      setScriptReady(true);
    };

    if (window.google?.search?.cse?.element && renderedRef.current) {
      renderElement();
      return;
    }

    window.__gcse = {
      parsetags: 'explicit',
      callback: () => {
        if (document.readyState === 'complete') {
          renderElement();
        } else {
          window.addEventListener('load', renderElement, { once: true });
        }
      },
    };

    if (!document.getElementById('google-cse-script')) {
      const script = document.createElement('script');
      script.id = 'google-cse-script';
      script.async = true;
      script.src = `https://cse.google.com/cse.js?cx=${encodeURIComponent(PSE_ENGINE_ID)}`;
      script.onerror = () => {
        if (!cancelled) {
          setScriptError('Unable to load live search results right now.');
        }
      };
      document.head.appendChild(script);
    } else if (window.google?.search?.cse?.element) {
      renderElement();
    }

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hasKeywords) return;
    const timer = setTimeout(() => {
      setPseTrigger((n) => n + 1);
    }, 550);
    return () => clearTimeout(timer);
  }, [compiled.query, hasKeywords]);

  useEffect(() => {
    if (!scriptReady) return;
    const element = window.google?.search?.cse?.element?.getElement('scoutray-pse');
    if (!element) return;

    if (!hasKeywords) {
      element.clearAllResults();
      return;
    }

    if (pseTrigger > 0 && compiled.query.trim()) {
      element.execute(compiled.query);
    }
  }, [scriptReady, compiled.query, hasKeywords, pseTrigger]);

  const handleFieldChange = <K extends keyof XRaySearchCriteria>(
    field: K,
    value: XRaySearchCriteria[K],
  ) => {
    setCriteria((prev) => ({ ...prev, [field]: value }));
  };

  const handleReset = () => {
    setCriteria(DEFAULT_CRITERIA);
    setNaturalInput('');
    setLinkedBanner(null);
    setParseError(null);
    setPseTrigger(0);
    try {
      sessionStorage.removeItem(XRAY_STATE_CACHE_KEY);
    } catch {
      // Ignore storage error
    }
  };

  const handleImportFromBoolean = () => {
    const latest = readBooleanToXRayPayload();
    if (!latest) return;
    setBooleanPayload(latest);
    setCriteria((prev) => ({
      ...prev,
      platform: 'linkedin',
      country: latest.country || prev.country || 'IN',
      title: latest.title || prev.title,
      primarySkills: latest.primarySkills || prev.primarySkills,
      secondarySkills: latest.secondarySkills,
      location: latest.location || prev.location,
      excludeKeywords: latest.excludeKeywords || prev.excludeKeywords,
    }));
    setLinkedBanner(latest.roleLabel || 'Boolean Assist');
    setShowSkillPicker(true);
  };

  const handleRunSearch = useCallback(() => {
    if (!hasKeywords) return;
    setPseTrigger((n) => n + 1);
  }, [hasKeywords]);

  const runSmartFillWithText = async (inputText: string) => {
    const trimmed = inputText.trim();
    if (!trimmed || isParsingNatural) return;

    setIsParsingNatural(true);
    setParseError(null);
    setLinkedBanner(null);
    try {
      const response = await fetch('/api/xray/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: trimmed,
          platform: 'linkedin',
        }),
      });
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Auto-Fill requires the /api/xray/parse backend route. You can fill any of the 10 fields below directly.');
      }
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Could not auto-fill fields from description.');
      }
      setCriteria((prev) => ({
        ...prev,
        platform: 'linkedin',
        country: data.country && data.country !== 'GLOBAL' ? data.country : 'IN',
        title: data.title || '',
        primarySkills: data.primarySkills || '',
        secondarySkills: data.secondarySkills || '',
        location: data.location || '',
        excludeKeywords: data.excludeKeywords || '',
        currentEmployer: data.currentEmployer || '',
        pastEmployer: data.pastEmployer || '',
        certificates: data.certificates || '',
        education: data.education || '',
      }));
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse description.');
    } finally {
      setIsParsingNatural(false);
    }
  };

  const handleSmartFill = async (e: React.FormEvent) => {
    e.preventDefault();
    await runSmartFillWithText(naturalInput);
  };

  const handleFillFromRecentJd = async () => {
    if (!recentJd || isParsingNatural) return;
    setNaturalInput(recentJd);
    await runSmartFillWithText(recentJd);
  };

  const renderAdjustmentHint = (clause: string, raw: string) => {
    if (!raw.trim() || !clause || clause.trim() === raw.trim()) return null;
    return (
      <p className="mt-1 truncate font-mono text-[11px] text-slate-500" title={clause}>
        Adjusted: {clause}
      </p>
    );
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              LinkedIn X-Ray Builder
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Type naturally in any field—results update live below as you add or remove keywords.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              onClick={handleRunSearch}
              disabled={!hasKeywords}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
            >
              <span>Refresh Results</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSmartFill} className="mt-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={naturalInput}
              onChange={(e) => setNaturalInput(e.target.value)}
              maxLength={18000}
              placeholder="Paste a full Job Description or describe who you need (e.g., Senior Java dev in Bengaluru with Kafka, no agencies)..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
            {recentJd && !naturalInput.trim() && (
              <button
                type="button"
                disabled={isParsingNatural}
                onClick={() => void handleFillFromRecentJd()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Use Recent JD</span>
              </button>
            )}
            <button
              type="submit"
              disabled={!naturalInput.trim() || isParsingNatural}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isParsingNatural ? (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              ) : (
                <Sparkles className="h-4 w-4 text-blue-600" />
              )}
              <span>{isParsingNatural ? 'Filling...' : 'Auto-Fill Fields'}</span>
            </button>
          </div>
          {parseError && <p className="mt-1.5 text-xs text-red-600">{parseError}</p>}
        </form>

        {/* Direct Relationship Bar with Boolean Assist */}
        {booleanPayload && (
          <div className="mt-4 rounded-lg border border-blue-200/80 bg-[#f6f9ff] px-3.5 py-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <ArrowLeftRight className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">
                  Boolean Assist Ready
                  {booleanPayload.roleLabel ? `: ${booleanPayload.roleLabel}` : ''}
                </span>
                {linkedBanner && (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                    <Check className="h-3 w-3" />
                    Synced
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleImportFromBoolean}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Fetch Title, Primary &amp; Secondary</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSkillPicker((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5 text-blue-600" />
                  <span>{showSkillPicker ? 'Hide Skill Chips' : 'Pick Skill Chips'}</span>
                </button>

                {onNavigateModule && (
                  <button
                    type="button"
                    onClick={() => onNavigateModule('boolean-assist')}
                    className="rounded-md border border-transparent px-2 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 cursor-pointer whitespace-nowrap"
                  >
                    Open Boolean Assist
                  </button>
                )}
              </div>
            </div>

            {showSkillPicker && (
              <div className="border-t border-blue-200/70 pt-3 space-y-2.5">
                <p className="text-[11px] text-slate-500">
                  Click any skill chip from Boolean Assist to toggle it into Primary Skills (AND) or Secondary Skills (OR). Keep Primary Skills to 2–4 core terms for best Google X-Ray results.
                </p>

                {[
                  {
                    label: 'Cluster A · Core Anchor -> Primary',
                    items: booleanPayload.clusters.coreDomainAnchor,
                    target: 'primarySkills' as const,
                  },
                  {
                    label: 'Cluster B & C · Architecture & Tools -> Primary',
                    items: [
                      ...booleanPayload.clusters.handsOnTools,
                      ...booleanPayload.clusters.architectureFoundations,
                    ],
                    target: 'primarySkills' as const,
                  },
                  {
                    label: 'Secondary Skills -> Secondary',
                    items: booleanPayload.clusters.secondarySkills,
                    target: 'secondarySkills' as const,
                  },
                ]
                  .filter((group) => group.items.length > 0)
                  .map((group) => {
                    const activeTerms = splitCommaTerms(criteria[group.target]).map((t) =>
                      t.toLowerCase()
                    );
                    return (
                      <div key={group.label} className="space-y-1">
                        <p className="text-[11px] font-semibold text-slate-600">{group.label}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {group.items.map((skill) => {
                            const isSelected = activeTerms.includes(skill.toLowerCase());
                            return (
                              <button
                                key={`${group.target}-${skill}`}
                                type="button"
                                onClick={() =>
                                  handleFieldChange(
                                    group.target,
                                    toggleTermInCommaField(criteria[group.target], skill)
                                  )
                                }
                                className={`rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'border-blue-600 bg-blue-600 text-white'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50'
                                }`}
                              >
                                {isSelected ? '✓ ' : '+ '}
                                {skill}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="field-country" className="block text-xs font-semibold text-slate-700">
              Country
            </label>
            <select
              id="field-country"
              value={criteria.country}
              onChange={(e) => handleFieldChange('country', e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="field-title" className="block text-xs font-semibold text-slate-700">
              Job Title
            </label>
            <input
              id="field-title"
              type="text"
              value={criteria.title}
              onChange={(e) => handleFieldChange('title', e.target.value)}
              placeholder="e.g. sr backend eng or tech lead"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.title.booleanClause, criteria.title)}
          </div>

          <div>
            <label htmlFor="field-primary-skills" className="block text-xs font-semibold text-slate-700">
              Primary Skills (Must Have)
            </label>
            <input
              id="field-primary-skills"
              type="text"
              value={criteria.primarySkills}
              onChange={(e) => handleFieldChange('primarySkills', e.target.value)}
              placeholder="e.g. react, typescript and node js"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.primarySkills.booleanClause, criteria.primarySkills)}
          </div>

          <div>
            <label htmlFor="field-secondary-skills" className="block text-xs font-semibold text-slate-700">
              Secondary Skills (Good to Have)
            </label>
            <input
              id="field-secondary-skills"
              type="text"
              value={criteria.secondarySkills}
              onChange={(e) => handleFieldChange('secondarySkills', e.target.value)}
              placeholder="e.g. docker or graphql, redis"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.secondarySkills.booleanClause, criteria.secondarySkills)}
          </div>

          <div>
            <label htmlFor="field-location" className="block text-xs font-semibold text-slate-700">
              Location
            </label>
            <input
              id="field-location"
              type="text"
              value={criteria.location}
              onChange={(e) => handleFieldChange('location', e.target.value)}
              placeholder="e.g. blr, Austin or Remote"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.location.booleanClause, criteria.location)}
          </div>

          <div>
            <label htmlFor="field-exclude" className="block text-xs font-semibold text-slate-700">
              Exclude Keywords
            </label>
            <input
              id="field-exclude"
              type="text"
              value={criteria.excludeKeywords}
              onChange={(e) => handleFieldChange('excludeKeywords', e.target.value)}
              placeholder="e.g. no intern, agency, php"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.excludeKeywords.booleanClause, criteria.excludeKeywords)}
          </div>

          <div>
            <label htmlFor="field-current-employer" className="block text-xs font-semibold text-slate-700">
              Current Employer
            </label>
            <input
              id="field-current-employer"
              type="text"
              value={criteria.currentEmployer}
              onChange={(e) => handleFieldChange('currentEmployer', e.target.value)}
              placeholder="e.g. Stripe, Atlassian"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.currentEmployer.booleanClause, criteria.currentEmployer)}
          </div>

          <div>
            <label htmlFor="field-past-employer" className="block text-xs font-semibold text-slate-700">
              Past Employer
            </label>
            <input
              id="field-past-employer"
              type="text"
              value={criteria.pastEmployer}
              onChange={(e) => handleFieldChange('pastEmployer', e.target.value)}
              placeholder="e.g. Amazon or Flipkart"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.pastEmployer.booleanClause, criteria.pastEmployer)}
          </div>

          <div>
            <label htmlFor="field-certificates" className="block text-xs font-semibold text-slate-700">
              Certificates
            </label>
            <input
              id="field-certificates"
              type="text"
              value={criteria.certificates}
              onChange={(e) => handleFieldChange('certificates', e.target.value)}
              placeholder="e.g. aws saa, cka, pmp"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.certificates.booleanClause, criteria.certificates)}
          </div>

          <div>
            <label htmlFor="field-education" className="block text-xs font-semibold text-slate-700">
              Education
            </label>
            <input
              id="field-education"
              type="text"
              value={criteria.education}
              onChange={(e) => handleFieldChange('education', e.target.value)}
              placeholder="e.g. btech cs, iit, Stanford"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {renderAdjustmentHint(compiled.fieldBreakdown.education.booleanClause, criteria.education)}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        {scriptError && <p className="mb-3 text-xs text-red-600">{scriptError}</p>}

        {!hasKeywords && scriptReady && (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-slate-800">
              Start typing any job title, skill, or location above
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Matching LinkedIn profiles update live here as you add or delete keywords. Click any profile to open the full LinkedIn page directly.
            </p>
          </div>
        )}

        {!scriptReady && !scriptError && (
          <p className="py-10 text-center text-xs text-slate-500">
            Loading live LinkedIn search...
          </p>
        )}

        <div
          ref={containerRef}
          className={`scoutray-pse-container ${!hasKeywords ? 'hidden' : ''}`}
        />
      </section>
    </div>
  );
}
