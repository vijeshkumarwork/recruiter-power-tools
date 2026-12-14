export const SIMPLIFIED_JD_CACHE_KEY = 'rp_simplified_jd_last_v1';
export const BOOLEAN_TO_XRAY_KEY = 'rp_boolean_to_xray_v1';
export const BOOLEAN_TO_XRAY_PENDING_KEY = 'rp_boolean_to_xray_pending_v1';
export const XRAY_STATE_CACHE_KEY = 'rp_xray_search_state_v1';

export interface BooleanToXRayPayload {
  roleLabel: string;
  hiringCompany: string;
  country: string;
  title: string;
  primarySkills: string;
  secondarySkills: string;
  location: string;
  excludeKeywords: string;
  clusters: {
    titles: string[];
    coreDomainAnchor: string[];
    architectureFoundations: string[];
    handsOnTools: string[];
    secondarySkills: string[];
    exclusions: string[];
  };
  updatedAt: number;
}

const INDIA_HINTS =
  /\b(india|bengaluru|bangalore|mumbai|delhi|ncr|gurgaon|gurugram|noida|hyderabad|pune|chennai|kolkata|ahmedabad|kochi|jaipur|chandigarh)\b/i;
const US_HINTS =
  /\b(united states|usa|u\.s\.|new york|nyc|san francisco|bay area|austin|seattle|boston|chicago|los angeles|california|texas|atlanta|denver)\b/i;
const UK_HINTS =
  /\b(united kingdom|uk|u\.k\.|london|manchester|edinburgh|birmingham|bristol|cambridge)\b/i;
const CA_HINTS = /\b(canada|toronto|vancouver|montreal|ottawa|calgary)\b/i;
const DE_HINTS = /\b(germany|berlin|munich|frankfurt|hamburg|stuttgart)\b/i;
const AU_HINTS = /\b(australia|sydney|melbourne|brisbane|perth)\b/i;
const SG_HINTS = /\b(singapore)\b/i;
const AE_HINTS = /\b(uae|united arab emirates|dubai|abu dhabi)\b/i;
const NL_HINTS = /\b(netherlands|amsterdam|rotterdam|utrecht|eindhoven)\b/i;
const FR_HINTS = /\b(france|paris|lyon|toulouse)\b/i;
const IE_HINTS = /\b(ireland|dublin|cork)\b/i;

export function detectCountryCode(locationText: string): string {
  const text = locationText.trim();
  if (!text) return 'IN';
  if (INDIA_HINTS.test(text)) return 'IN';
  if (US_HINTS.test(text)) return 'US';
  if (UK_HINTS.test(text)) return 'UK';
  if (CA_HINTS.test(text)) return 'CA';
  if (DE_HINTS.test(text)) return 'DE';
  if (AU_HINTS.test(text)) return 'AU';
  if (SG_HINTS.test(text)) return 'SG';
  if (AE_HINTS.test(text)) return 'AE';
  if (NL_HINTS.test(text)) return 'NL';
  if (FR_HINTS.test(text)) return 'FR';
  if (IE_HINTS.test(text)) return 'IE';
  return 'GLOBAL';
}

export function cleanCitiesFromLocation(locationText: string): string {
  if (!locationText.trim()) return '';
  // Remove parenthetical notes like "(Hybrid - 3 days/week in office; relocation assistance available)"
  let cleaned = locationText.replace(/\([^)]*\)/g, ' ');
  // Remove trailing work-model or relocation phrases
  cleaned = cleaned
    .replace(
      /\b(hybrid|remote|onsite|on-site|wfo|wfh|in-office|relocation\s+assistance\s+available|relocation\s+available|pan\s+india|across\s+india)\b/gi,
      ' '
    )
    .replace(
      /\b(india|united states|usa|united kingdom|uk|canada|germany|australia|singapore|uae|united arab emirates|netherlands|france|ireland)\b/gi,
      ' '
    );

  const parts = cleaned
    .replace(/\s+\bor\b\s+/gi, ',')
    .replace(/\s+\band\b\s+/gi, ',')
    .split(/[,;/|]+/)
    .map((p) => p.replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim())
    .filter((p) => p.length >= 2 && !/^\d+\s*days?/i.test(p));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.slice(0, 5).join(', ');
}

function dedupeList(items: string[], maxItems: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

export function buildXRayPayloadFromBoolean(input: {
  roleLabel: string;
  hiringCompany: string;
  location: string;
  titles: string[];
  coreDomainAnchor: string[];
  architectureFoundations: string[];
  handsOnTools: string[];
  secondarySkills: string[];
  exclusions: string[];
}): BooleanToXRayPayload {
  const titles = dedupeList(input.titles, 6);
  // Google X-Ray treats space-separated Primary Skills as strict AND.
  // Pick the sharpest 2 core domain anchors + up to 2 hands-on tools (max 4 total)
  // so searches return rich profiles instead of over-filtering to 0 results.
  const corePrimary = dedupeList(
    [...input.coreDomainAnchor.slice(0, 2), ...input.handsOnTools.slice(0, 2)],
    4
  );
  const fallbackPrimary =
    corePrimary.length > 0
      ? corePrimary
      : dedupeList(input.architectureFoundations, 3);

  const secondary = dedupeList(input.secondarySkills, 6);
  const exclusions = dedupeList(input.exclusions, 6);

  return {
    roleLabel: input.roleLabel,
    hiringCompany: input.hiringCompany,
    country: detectCountryCode(input.location),
    title: titles.join(', '),
    primarySkills: fallbackPrimary.join(', '),
    secondarySkills: secondary.join(', '),
    location: cleanCitiesFromLocation(input.location),
    excludeKeywords: exclusions.join(', '),
    clusters: {
      titles: dedupeList(input.titles, 10),
      coreDomainAnchor: dedupeList(input.coreDomainAnchor, 6),
      architectureFoundations: dedupeList(input.architectureFoundations, 8),
      handsOnTools: dedupeList(input.handsOnTools, 12),
      secondarySkills: dedupeList(input.secondarySkills, 12),
      exclusions: dedupeList(input.exclusions, 10),
    },
    updatedAt: Date.now(),
  };
}

export function saveBooleanToXRayPayload(payload: BooleanToXRayPayload): void {
  try {
    sessionStorage.setItem(BOOLEAN_TO_XRAY_KEY, JSON.stringify(payload));
  } catch {
    // Ignore sessionStorage error
  }
}

export function readBooleanToXRayPayload(): BooleanToXRayPayload | null {
  try {
    const raw = sessionStorage.getItem(BOOLEAN_TO_XRAY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BooleanToXRayPayload>;
    if (!parsed || typeof parsed.title !== 'string') return null;
    return parsed as BooleanToXRayPayload;
  } catch {
    return null;
  }
}

export function markBooleanToXRayPending(): void {
  try {
    sessionStorage.setItem(BOOLEAN_TO_XRAY_PENDING_KEY, '1');
  } catch {
    // Ignore sessionStorage error
  }
}

export function consumeBooleanToXRayPending(): boolean {
  try {
    const flag = sessionStorage.getItem(BOOLEAN_TO_XRAY_PENDING_KEY);
    if (flag === '1') {
      sessionStorage.removeItem(BOOLEAN_TO_XRAY_PENDING_KEY);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function readRecentSimplifiedJdText(): string {
  try {
    const raw = sessionStorage.getItem(SIMPLIFIED_JD_CACHE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { jdInput?: unknown };
    return typeof parsed.jdInput === 'string' ? parsed.jdInput.trim() : '';
  } catch {
    return '';
  }
}
