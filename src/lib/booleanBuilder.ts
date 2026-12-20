export type BooleanPlatform = 'linkedin' | 'naukri' | 'xray';
export type BooleanPrecision = 'strict' | 'balanced' | 'broad';

export interface SelectableTerm {
  id: string;
  label: string;
  enabled: boolean;
  synonyms?: string[];
  includeSynonyms?: boolean;
}

export interface BooleanWorkbenchState {
  roleLabel: string;
  titles: SelectableTerm[];
  primarySkills: SelectableTerm[];
  secondarySkills: SelectableTerm[];
  domains: SelectableTerm[];
  targetCompanies: SelectableTerm[];
  excludeTerms: SelectableTerm[];
  includeTitles: boolean;
  includeSecondary: boolean;
  includeDomain: boolean;
  includeCompanies: boolean;
  includeExclusions: boolean;
}

function quoteTerm(term: string, platform: BooleanPlatform): string {
  const cleaned = term.replace(/"/g, '').trim();
  if (!cleaned) return '';
  // Never wrap wildcard stems (e.g. financial*, bank*) in quotes — quotes disable wildcard matching
  if (cleaned.includes('*')) {
    if (!/\s/.test(cleaned)) {
      return cleaned;
    }
    return `"${cleaned.replace(/\*/g, '').replace(/\s+/g, ' ').trim()}"`;
  }
  // Always quote multi-word terms or terms with special chars (.NET, C++, Node.js, CI/CD, etc.)
  if (/[\s.#+/&-]/.test(cleaned)) {
    return `"${cleaned}"`;
  }
  // Keep clean single words unquoted on all platforms (even X-Ray matches unquoted single terms cleanly)
  void platform;
  return cleaned;
}

function formatOrGroup(terms: string[], platform: BooleanPlatform): string {
  const formatted = terms
    .map((t) => quoteTerm(t, platform))
    .filter(Boolean);
  if (formatted.length === 0) return '';
  if (formatted.length === 1) return formatted[0];
  return `(${formatted.join(' OR ')})`;
}

export function buildBooleanString(
  state: BooleanWorkbenchState,
  platform: BooleanPlatform
): {
  query: string;
  titlePart: string;
  primaryPart: string;
  secondaryPart: string;
  domainPart: string;
  companiesPart: string;
  excludePart: string;
  activeTokenCount: number;
} {
  let activeTokenCount = 0;

  // 1. Titles (OR)
  const enabledTitles = state.includeTitles
    ? state.titles.filter((t) => t.enabled).map((t) => t.label)
    : [];
  const titlePart = formatOrGroup(enabledTitles, platform);
  if (titlePart) activeTokenCount += enabledTitles.length;

  // 2. Primary Skills (AND — all must have, with optional OR synonyms inside each skill)
  const enabledPrimary = state.primarySkills.filter((s) => s.enabled);
  const primaryClauses: string[] = [];
  for (const skill of enabledPrimary) {
    const variants = [skill.label];
    if (skill.includeSynonyms !== false && skill.synonyms && skill.synonyms.length > 0) {
      variants.push(...skill.synonyms);
    }
    const clause = formatOrGroup(variants, platform);
    if (clause) {
      primaryClauses.push(clause);
      activeTokenCount += variants.length;
    }
  }
  const primaryPart = primaryClauses.join(' AND ');

  // 3. Secondary Skills (OR — any one good to have)
  const enabledSecondary = state.includeSecondary
    ? state.secondarySkills.filter((s) => s.enabled).map((s) => s.label)
    : [];
  const secondaryPart = formatOrGroup(enabledSecondary, platform);
  if (secondaryPart) activeTokenCount += enabledSecondary.length;

  // 4. Domain / Industry (Optional OR group)
  const enabledDomains = state.includeDomain
    ? state.domains.filter((d) => d.enabled).map((d) => d.label)
    : [];
  const domainPart = formatOrGroup(enabledDomains, platform);
  if (domainPart) activeTokenCount += enabledDomains.length;

  // 5. Targeted Companies (Optional OR group)
  const enabledCompanies = state.includeCompanies
    ? state.targetCompanies.filter((c) => c.enabled).map((c) => c.label)
    : [];
  const companiesPart = formatOrGroup(enabledCompanies, platform);
  if (companiesPart) activeTokenCount += enabledCompanies.length;

  // 6. Exclusions
  const enabledExcludes = state.includeExclusions
    ? state.excludeTerms.filter((e) => e.enabled).map((e) => e.label)
    : [];
  let excludePart = '';
  if (enabledExcludes.length > 0) {
    if (platform === 'xray') {
      excludePart = enabledExcludes.map((e) => `-${quoteTerm(e, platform)}`).join(' ');
    } else {
      const grouped = formatOrGroup(enabledExcludes, platform);
      excludePart = grouped ? `NOT ${grouped}` : '';
    }
    activeTokenCount += enabledExcludes.length;
  }

  const positiveSections = [
    titlePart,
    primaryPart,
    secondaryPart,
    domainPart,
    companiesPart,
  ].filter(Boolean);

  let query = positiveSections.join(' AND ');
  if (excludePart) {
    query = query ? `${query} ${excludePart}` : excludePart;
  }

  return {
    query,
    titlePart,
    primaryPart,
    secondaryPart,
    domainPart,
    companiesPart,
    excludePart,
    activeTokenCount,
  };
}

export function applyPrecisionPreset(
  state: BooleanWorkbenchState,
  preset: BooleanPrecision
): BooleanWorkbenchState {
  if (preset === 'broad') {
    return {
      ...state,
      includeTitles: true,
      includeSecondary: false,
      includeDomain: false,
      includeCompanies: false,
      includeExclusions: false,
      primarySkills: state.primarySkills.map((s, idx) => ({
        ...s,
        enabled: idx < 3,
      })),
    };
  }
  if (preset === 'balanced') {
    return {
      ...state,
      includeTitles: true,
      includeSecondary: state.secondarySkills.length > 0,
      includeDomain: false,
      includeCompanies: false,
      includeExclusions: state.excludeTerms.length > 0,
      primarySkills: state.primarySkills.map((s) => ({ ...s, enabled: true })),
    };
  }
  return {
    ...state,
    includeTitles: true,
    includeSecondary: state.secondarySkills.length > 0,
    includeDomain: state.domains.length > 0,
    includeCompanies: state.targetCompanies.length > 0,
    includeExclusions: state.excludeTerms.length > 0,
    primarySkills: state.primarySkills.map((s) => ({ ...s, enabled: true })),
  };
}
