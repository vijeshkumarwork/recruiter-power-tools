import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  checkRateLimit,
  FALLBACK_MODEL,
  PRIMARY_MODEL,
  validateJdInput,
} from './jdBrain.ts';

export { checkRateLimit, validateJdInput };

export interface Stage1ParagraphRow {
  originalJd: string;
  context: string;
  primarySkills: string[];
  secondarySkills: string[];
}

export interface BoxCBlueprint {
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

export interface BoxDBooleanBlocks {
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

export interface BooleanArchitectOutput {
  roleLabel: string;
  hiringCompany: string;
  addOnsLoaded: boolean;
  stage1Rows: Stage1ParagraphRow[];
  boxC: BoxCBlueprint;
  boxD: BoxDBooleanBlocks;
}

export type BooleanStreamEvent =
  | { type: 'started' }
  | { type: 'init'; totalBlocks: number; model: string }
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

export interface BooleanAddOnsResult {
  exclusions: string[];
  domainIndustry: string[];
  targetCompanies: string[];
  notExclusions: string;
  domainIndustryBoolean: string;
  targetCompaniesBoolean: string;
}

const STREAM_TIMEOUT_MS = 40_000;
const ADDONS_TIMEOUT_MS = 25_000;

const GENERIC_UMBRELLA_TERMS = new Set([
  'ai',
  'artificial intelligence',
  'ml',
  'machine learning',
  'software engineering',
  'software development',
  'information technology',
  'it',
  'technology',
  'engineering',
  'computer science',
  'data science',
]);

const SYSTEM_PROMPT = `You are a Senior Technical Talent Sourcing Architect.
The Job Description is pre-split into numbered blocks ([1], [2], ...). Do NOT repeat or echo original JD text.

Output NDJSON (Newline-Delimited JSON): strictly ONE valid single-line JSON object per line, with NO markdown code fences and NO extra commentary.

1. Emit one line for EACH block [1..N] in exact order:
{"type":"row","blockNumber":1,"context":"Concise technical or hiring expectation (max 18 words, no HR buzzwords).","primarySkills":["Required skills, titles, tools, or acronyms in this block"],"secondarySkills":["Preferred or nice-to-have skills/tools in this block"]}

Classification Rule for Stage 1 rows:
- If a block has a "Skills Preferred", "Good to Have", "Nice to Have", or "Preferred Experience" header/context, put its skills strictly in secondarySkills (NEVER primarySkills).

2. After all block lines, emit ONE final blueprint line consolidating Sections 1-4 (do NOT generate Exclusions, Domain, or Target Companies here):
{"type":"blueprint","roleLabel":"2-5 word role title","hiringCompany":"Hiring company name if stated in JD or empty string","location":"Exact location and work model or empty string","experienceLevel":"Experience years and seniority or empty string","titles":["4-8 target and adjacent job titles"],"primarySkills":{"contextWords":["3-8 delivery, lifecycle, or stakeholder keywords"],"coreDomainAnchor":["2-5 specific domain differentiators from the JD"],"architectureFoundations":["2-6 system, API, data, or cloud terms"],"handsOnTools":["4-10 explicit and implied languages, frameworks, libraries, or tools"]},"secondarySkills":["3-10 preferred or nice-to-have skills/tools"]}

Strict Rules:
- Never use Boolean operators (AND, OR, NOT), quotes, or parentheses inside any value.
- Never put location, work model, or years of experience inside skill or title arrays.
- coreDomainAnchor MUST contain specific domain differentiators from the JD (e.g., Generative AI, GenAI, Agentic AI, Large Language Models), NEVER generic umbrella terms alone (Artificial Intelligence, Machine Learning).
- handsOnTools MUST include both explicit tools and strongly implied ecosystem frameworks/libraries (e.g., LangGraph, CrewAI, AutoGen, LangChain, FastAPI, Vector Databases when LLM/Agentic/RAG is in scope).
- Every line must be valid standalone JSON ending with \\n.`;

const ADDONS_SYSTEM_PROMPT = `You are a Senior Technical Talent Sourcing Architect.
Generate ONLY the 3 optional sourcing Add-Ons for this role as valid JSON:
- exclusions: 6-10 noise roles, junior/intern levels, academic titles, or non-technical commercial roles to exclude (plain terms, no quotes/Boolean operators).
- domainIndustry: 4-8 relevant industry verticals, sectors, or business models mentioned or strongly implied by the JD.
- targetCompanies: 12-18 Tier-1 peer, competitor, or ecosystem companies where this exact talent pool currently works (tailored to JD market/geography if specified). STRICTLY EXCLUDE the hiring company if provided.

Never include Boolean operators (AND, OR, NOT), quotes, or parentheses inside any term.`;

const ADDONS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    exclusions: { type: Type.ARRAY, items: { type: Type.STRING } },
    domainIndustry: { type: Type.ARRAY, items: { type: Type.STRING } },
    targetCompanies: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['exclusions', 'domainIndustry', 'targetCompanies'],
};

function isBoilerplateLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^(?:https?:\/\/|www\.)\S+$/i.test(trimmed)) return true;
  if (
    /^(?:sign in to apply|apply on company (?:website|site)|easy apply|save job|report this job|show more|show less|follow us(?: on)?|connect with us|share this job)\s*:?\s*$/i.test(
      trimmed
    )
  ) {
    return true;
  }
  // Social platform link cluster lines (e.g. "LinkedIn | Twitter | Facebook | YouTube")
  if (
    /^(?:(?:linkedin|twitter|x|facebook|instagram|youtube|glassdoor|website|blog)\s*(?:[|,/•·-]\s*)?){2,}$/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

function isFooterHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  return /^(?:[a-z0-9&.' -]{1,45}\s+)?(?:sites|social\s*(?:links|media|channels)|follow\s*us|connect\s*with\s*us|useful\s*links|quick\s*links)\s*:?\s*$/i.test(
    trimmed
  );
}

export function stripFooterAndLinks(jdText: string): string {
  const lines = jdText.replace(/\r\n/g, '\n').split('\n');
  const cleanedLines: string[] = [];
  let skipFooterLinks = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (isFooterHeadingLine(trimmed)) {
      skipFooterLinks = true;
      continue;
    }

    if (skipFooterLinks) {
      if (
        !trimmed ||
        isBoilerplateLine(trimmed) ||
        /(?:https?:\/\/|www\.)/i.test(trimmed) ||
        trimmed.split(/\s+/).length <= 4
      ) {
        continue;
      }
      skipFooterLinks = false;
    }

    if (isBoilerplateLine(trimmed)) {
      continue;
    }

    // Strip inline raw URLs while keeping surrounding text intact
    const withoutUrls = line
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\bwww\.\S+/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trimEnd();

    if (trimmed && !withoutUrls.trim()) {
      continue;
    }

    cleanedLines.push(withoutUrls);
  }

  return cleanedLines.join('\n').trim();
}

function isSectionHeader(block: string): boolean {
  const trimmed = block.trim();
  if (!trimmed || trimmed.includes('\n')) return false;
  if (trimmed.length > 95) return false;
  if (trimmed.endsWith(':')) return true;
  if (
    /^(?:job\s*summary|about\s*(?:the\s*)?(?:role|position|company|us)|role\s*(?:overview|summary)|key\s*responsibilities(?:\s*&\s*duties)?|responsibilities(?:\s*&\s*duties)?|duties|what\s*you(?:'ll|\s*will)\s*do|what\s*you\s*bring|required\s*(?:skills|qualifications|experience)|must\s*have(?:\s*skills)?|primary\s*skills|skills\s*required|skills\s*preferred|preferred\s*(?:skills|experience|qualifications)|good\s*to\s*have(?:\s*skills)?|nice\s*to\s*have(?:\s*skills)?|bonus\s*skills|technical\s*skills|qualifications|education)\s*:?$/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return !/[.!?]$/.test(trimmed) && trimmed.split(/\s+/).length <= 7;
}

export function splitJdIntoBlocks(jdText: string): string[] {
  const sanitizedText = stripFooterAndLinks(jdText);
  const rawChunks = sanitizedText
    .split(/\n\s*\n+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  if (rawChunks.length === 0) {
    return [jdText.trim()];
  }

  // Merge standalone section headers into the following content block
  const merged: string[] = [];
  for (let i = 0; i < rawChunks.length; i += 1) {
    const current = rawChunks[i];
    const next = rawChunks[i + 1];
    if (next && isSectionHeader(current)) {
      merged.push(`${current}\n${next}`);
      i += 1;
      continue;
    }
    merged.push(current);
  }

  // Group into ~7-8 rich blocks cleanly without dropping any content
  const TARGET_MAX_BLOCKS = 9;
  while (merged.length > TARGET_MAX_BLOCKS) {
    // Find the shortest adjacent pair to merge so blocks stay balanced
    let bestIdx = 0;
    let bestCombinedLen = Infinity;
    for (let i = 0; i < merged.length - 1; i += 1) {
      const combinedLen = merged[i].length + merged[i + 1].length;
      if (combinedLen < bestCombinedLen) {
        bestCombinedLen = combinedLen;
        bestIdx = i;
      }
    }
    merged.splice(bestIdx, 2, `${merged[bestIdx]}\n\n${merged[bestIdx + 1]}`);
  }

  return merged;
}

function cleanPlainText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanItem(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[`"'\u201C\u201D\u2018\u2019()]/g, '')
    .replace(/\b(?:AND|OR|NOT)\b/g, ' ')
    .replace(/^(?:and|or|not)\b|\b(?:and|or|not)$/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
}

function normalizeList(
  items: unknown,
  maxCount: number,
  globalSeen?: Set<string>
): string[] {
  if (!Array.isArray(items)) return [];
  const localSeen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = cleanItem(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (localSeen.has(key)) continue;
    if (globalSeen && globalSeen.has(key)) continue;
    localSeen.add(key);
    globalSeen?.add(key);
    out.push(cleaned);
    if (out.length >= maxCount) break;
  }
  return out;
}

function filterSpecificDomainAnchors(anchors: string[]): string[] {
  const specific = anchors.filter(
    (term) => !GENERIC_UMBRELLA_TERMS.has(term.toLowerCase())
  );
  return specific.length > 0 ? specific : anchors;
}

function isSameCompany(candidate: string, hiringCompany: string): boolean {
  const hc = hiringCompany
    .toLowerCase()
    .replace(/\b(?:pvt|ltd|inc|llc|corp|technologies|technology|solutions|india|private|limited)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!hc || hc.length < 3) return false;
  const cand = candidate
    .toLowerCase()
    .replace(/\b(?:pvt|ltd|inc|llc|corp|technologies|technology|solutions|india|private|limited)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!cand) return false;
  return cand === hc || cand.includes(hc) || hc.includes(cand);
}

function buildBooleanOrGroup(items: string[]): string {
  if (items.length === 0) return '';
  const formatted = items.map((term) => `"${term.replace(/"/g, '').trim()}"`);
  return `(${formatted.join(' OR ')})`;
}

function sanitizeBlueprint(raw: Record<string, unknown>): {
  roleLabel: string;
  hiringCompany: string;
  boxC: BoxCBlueprint;
  boxD: BoxDBooleanBlocks;
} {
  const rawPrimary = (typeof raw.primarySkills === 'object' && raw.primarySkills !== null
    ? raw.primarySkills
    : {}) as Record<string, unknown>;

  const globalSeen = new Set<string>();

  const titles = normalizeList(raw.titles, 12, globalSeen);
  const contextWords = normalizeList(rawPrimary.contextWords, 12, globalSeen);
  const rawAnchors = normalizeList(rawPrimary.coreDomainAnchor, 10, globalSeen);
  const coreDomainAnchor = filterSpecificDomainAnchors(rawAnchors);
  const architectureFoundations = normalizeList(
    rawPrimary.architectureFoundations,
    12,
    globalSeen
  );
  const handsOnTools = normalizeList(rawPrimary.handsOnTools, 14, globalSeen);
  const secondarySkills = normalizeList(raw.secondarySkills, 14, globalSeen);

  const boxC: BoxCBlueprint = {
    titles,
    location: cleanPlainText(raw.location, 140).replace(/\s+/g, ' '),
    experienceLevel: cleanPlainText(raw.experienceLevel, 140).replace(/\s+/g, ' '),
    primarySkills: {
      contextWords,
      coreDomainAnchor,
      architectureFoundations,
      handsOnTools,
    },
    secondarySkills,
    addOns: {
      exclusions: [],
      domainIndustry: [],
      targetCompanies: [],
    },
  };

  const boxD: BoxDBooleanBlocks = {
    title: buildBooleanOrGroup(titles),
    contextWords: buildBooleanOrGroup(contextWords),
    primarySkills: {
      clusterA: buildBooleanOrGroup(coreDomainAnchor),
      clusterB: buildBooleanOrGroup(architectureFoundations),
      clusterC: buildBooleanOrGroup(handsOnTools),
    },
    secondarySkill: buildBooleanOrGroup(secondarySkills),
    notExclusions: '',
    domainIndustry: '',
    targetCompanies: '',
  };

  return {
    roleLabel: cleanPlainText(raw.roleLabel, 90).replace(/\s+/g, ' ') || 'Target Role',
    hiringCompany: cleanPlainText(raw.hiringCompany, 100).replace(/\s+/g, ' '),
    boxC,
    boxD,
  };
}

function tryParseNdjsonLine(rawLine: string): Record<string, unknown> | null {
  const trimmed = rawLine
    .trim()
    .replace(/^```(?:json|ndjson)?/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!trimmed) return null;

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;

  const candidate = trimmed.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function getErrorStatus(error: unknown): number {
  if (typeof error === 'object' && error !== null) {
    const maybe = error as { status?: unknown; code?: unknown };
    if (typeof maybe.status === 'number') return maybe.status;
    if (typeof maybe.code === 'number') return maybe.code;
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (/429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) return 429;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(msg)) return 400;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  return 500;
}

function toFriendlyErrorMessage(error: unknown, timedOut: boolean): string {
  if (timedOut) {
    return 'Request timed out after 40 seconds while analyzing the JD. Please try again.';
  }
  const status = getErrorStatus(error);
  if (status === 429) {
    return 'AI rate limit reached right now. Please wait 20-30 seconds and try again.';
  }
  if (status === 403 || status === 400) {
    return 'Gemini API key is invalid or restricted. Check GEMINI_API_KEY in Settings > Secrets.';
  }
  if (status === 404) {
    return 'Selected AI model could not be found. Verify model configuration.';
  }
  return 'Could not analyze the JD right now. Please try again.';
}

export async function* streamBooleanExtractEvents(
  jdText: string,
  externalSignal?: AbortSignal
): AsyncGenerator<BooleanStreamEvent> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    yield {
      type: 'error',
      message:
        'GEMINI_API_KEY is not configured yet. Add it in Settings > Secrets (or environment variables).',
    };
    return;
  }

  const blocks = splitJdIntoBlocks(jdText);
  const numberedJd = blocks.map((b, idx) => `[${idx + 1}]\n${b}`).join('\n\n');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const attempts = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastError: unknown = null;
  let overallTimedOut = false;

  const overallController = new AbortController();
  const overallTimeoutId = setTimeout(() => {
    overallTimedOut = true;
    overallController.abort();
  }, STREAM_TIMEOUT_MS);

  const onExternalAbort = () => overallController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    for (let i = 0; i < attempts.length; i += 1) {
      const model = attempts[i];
      if (overallController.signal.aborted || externalSignal?.aborted) break;

      const attemptController = new AbortController();
      const onOverallAbort = () => attemptController.abort();
      overallController.signal.addEventListener('abort', onOverallAbort, { once: true });

      let firstChunkStallId: ReturnType<typeof setTimeout> | null = null;
      let stalledBeforeFirstChunk = false;
      if (i < attempts.length - 1) {
        firstChunkStallId = setTimeout(() => {
          stalledBeforeFirstChunk = true;
          attemptController.abort();
        }, 12_000);
      }

      let emittedAnyRow = false;
      let emittedComplete = false;
      let sequentialRowIndex = 0;
      const emittedIndices = new Set<number>();

      const processLine = (line: string): BooleanStreamEvent | null => {
        const parsed = tryParseNdjsonLine(line);
        if (!parsed) return null;

        if (parsed.type === 'row') {
          const rawBlockNum =
            typeof parsed.blockNumber === 'number' && Number.isFinite(parsed.blockNumber)
              ? Math.round(parsed.blockNumber) - 1
              : sequentialRowIndex;
          let idx = Math.max(0, Math.min(blocks.length - 1, rawBlockNum));
          if (emittedIndices.has(idx) && sequentialRowIndex < blocks.length) {
            idx = sequentialRowIndex;
          }
          emittedIndices.add(idx);
          sequentialRowIndex += 1;

          const cleanedRow: Stage1ParagraphRow = {
            originalJd: blocks[idx] ?? '',
            context:
              cleanPlainText(parsed.context, 380).replace(/\s+/g, ' ') ||
              'Core role details from this section of the JD.',
            primarySkills: normalizeList(parsed.primarySkills, 16),
            secondarySkills: normalizeList(parsed.secondarySkills, 16),
          };
          emittedAnyRow = true;
          return { type: 'row', data: cleanedRow };
        }

        if (parsed.type === 'blueprint') {
          const sanitized = sanitizeBlueprint(parsed);
          emittedComplete = true;
          return {
            type: 'complete',
            data: sanitized,
          };
        }

        return null;
      };

      try {
        yield { type: 'init', totalBlocks: blocks.length, model };

        const stream = await ai.models.generateContentStream({
          model,
          contents: `Analyze these ${blocks.length} numbered JD blocks and output NDJSON lines:\n\n${numberedJd}`,
          config: {
            systemInstruction: SYSTEM_PROMPT,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
            abortSignal: attemptController.signal,
          },
        });

        let lineBuffer = '';

        for await (const chunk of stream) {
          if (attemptController.signal.aborted) break;
          if (firstChunkStallId !== null) {
            clearTimeout(firstChunkStallId);
            firstChunkStallId = null;
          }
          const text = chunk.text;
          if (!text) continue;
          lineBuffer += text;

          let nlIdx = lineBuffer.indexOf('\n');
          while (nlIdx !== -1) {
            const line = lineBuffer.slice(0, nlIdx);
            lineBuffer = lineBuffer.slice(nlIdx + 1);
            const event = processLine(line);
            if (event) {
              yield event;
            }
            nlIdx = lineBuffer.indexOf('\n');
          }
        }

        if (attemptController.signal.aborted) {
          if (overallTimedOut) {
            throw new Error('Request timed out after 40s.');
          }
          if (stalledBeforeFirstChunk) {
            throw new Error('Primary model stalled before first token.');
          }
          throw new Error('Request aborted.');
        }

        if (lineBuffer.trim()) {
          const trailingEvent = processLine(lineBuffer);
          if (trailingEvent) {
            yield trailingEvent;
          }
        }

        if (!emittedAnyRow && !emittedComplete) {
          throw new Error('Model returned an empty response.');
        }

        if (!emittedComplete) {
          const fallbackBlueprint = sanitizeBlueprint({
            roleLabel: 'Target Role',
            hiringCompany: '',
            titles: [],
            location: '',
            experienceLevel: '',
            primarySkills: {
              contextWords: [],
              coreDomainAnchor: [],
              architectureFoundations: [],
              handsOnTools: [],
            },
            secondarySkills: [],
          });
          yield { type: 'complete', data: fallbackBlueprint };
        }

        return;
      } catch (err) {
        lastError = err;
        if (externalSignal?.aborted && !overallTimedOut) {
          return;
        }
        const canFallback =
          i < attempts.length - 1 &&
          !overallTimedOut &&
          !emittedAnyRow &&
          !emittedComplete;
        if (canFallback) {
          continue;
        }
        break;
      } finally {
        if (firstChunkStallId !== null) {
          clearTimeout(firstChunkStallId);
        }
        overallController.signal.removeEventListener('abort', onOverallAbort);
      }
    }
  } finally {
    clearTimeout(overallTimeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }

  if (externalSignal?.aborted && !overallTimedOut) return;
  yield {
    type: 'error',
    message: toFriendlyErrorMessage(lastError, overallTimedOut),
  };
}

export async function generateBooleanAddOns(params: {
  jdText: string;
  roleLabel?: string;
  hiringCompany?: string;
  existingTerms?: string[];
}): Promise<
  | { ok: true; data: BooleanAddOnsResult }
  | { ok: false; status: number; message: string }
> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      message:
        'GEMINI_API_KEY is not configured yet. Add it in Settings > Secrets (or environment variables).',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const cleanedJd = stripFooterAndLinks(params.jdText).slice(0, 7000);
  const hiringCompany = (params.hiringCompany || '').trim();
  const roleLabel = (params.roleLabel || '').trim();

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ADDONS_TIMEOUT_MS);

  try {
    const promptLines = [
      roleLabel ? `Role: ${roleLabel}` : '',
      hiringCompany
        ? `Hiring Company (STRICTLY EXCLUDE from targetCompanies): ${hiringCompany}`
        : '',
      '',
      'Job Description:',
      cleanedJd,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: FALLBACK_MODEL,
      contents: promptLines,
      config: {
        systemInstruction: ADDONS_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: ADDONS_SCHEMA,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
        abortSignal: controller.signal,
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      return {
        ok: false,
        status: 500,
        message: 'Could not generate Add-Ons right now. Please try again.',
      };
    }

    const parsed = JSON.parse(rawText) as {
      exclusions?: unknown;
      domainIndustry?: unknown;
      targetCompanies?: unknown;
    };

    const globalSeen = new Set<string>(
      (params.existingTerms || []).map((t) => cleanItem(t).toLowerCase()).filter(Boolean)
    );

    const exclusions = normalizeList(parsed.exclusions, 10, globalSeen);
    const domainIndustry = normalizeList(parsed.domainIndustry, 8, globalSeen);
    const rawCompanies = normalizeList(parsed.targetCompanies, 20, globalSeen);
    const targetCompanies = hiringCompany
      ? rawCompanies.filter((company) => !isSameCompany(company, hiringCompany))
      : rawCompanies;

    return {
      ok: true,
      data: {
        exclusions,
        domainIndustry,
        targetCompanies,
        notExclusions: buildBooleanOrGroup(exclusions),
        domainIndustryBoolean: buildBooleanOrGroup(domainIndustry),
        targetCompaniesBoolean: buildBooleanOrGroup(targetCompanies),
      },
    };
  } catch (err) {
    const status = getErrorStatus(err);
    return {
      ok: false,
      status: timedOut ? 504 : status,
      message: timedOut
        ? 'Add-Ons request timed out. Please try again.'
        : toFriendlyErrorMessage(err, false),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function extractBooleanParamsFromJd(jdText: string): Promise<
  | { ok: true; data: BooleanArchitectOutput; model: string }
  | { ok: false; status: number; message: string }
> {
  const stage1Rows: Stage1ParagraphRow[] = [];
  let modelUsed: string = PRIMARY_MODEL;
  let completed: {
    roleLabel: string;
    hiringCompany: string;
    boxC: BoxCBlueprint;
    boxD: BoxDBooleanBlocks;
  } | null = null;
  let errorMessage: string | null = null;

  for await (const event of streamBooleanExtractEvents(jdText)) {
    if (event.type === 'init') {
      modelUsed = event.model;
    } else if (event.type === 'row') {
      stage1Rows.push(event.data);
    } else if (event.type === 'complete') {
      completed = event.data;
    } else if (event.type === 'error') {
      errorMessage = event.message;
    }
  }

  if (errorMessage || !completed) {
    return {
      ok: false,
      status: 500,
      message: errorMessage || 'Could not analyze the JD right now. Please try again.',
    };
  }

  return {
    ok: true,
    data: {
      roleLabel: completed.roleLabel,
      hiringCompany: completed.hiringCompany,
      addOnsLoaded: false,
      stage1Rows,
      boxC: completed.boxC,
      boxD: completed.boxD,
    },
    model: modelUsed,
  };
}
