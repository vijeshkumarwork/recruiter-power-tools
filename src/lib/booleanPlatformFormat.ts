export type BooleanPortalMode = 'naukri' | 'linkedin';

export const BOOLEAN_PORTAL_STORAGE_KEY = 'rp_boolean_portal_mode_v2';

const METHODOLOGY_TERM_PATTERNS: RegExp[] = [
  /^(?:agile|scrum|kanban|safe|waterfall|lean|xp|itil|sdlc|prince2|pmp)$/i,
  /^(?:tdd|bdd|ddd|atdd|fdd)$/i,
  /^(?:test[\s-]+driven|behaviou?r[\s-]+driven|domain[\s-]+driven)(?:\s+(?:development|design))?$/i,
  /^(?:extreme|pair|mob)\s+programming$/i,
  /^(?:scrum\s+master|sprint\s+planning|pi\s+planning|shape\s+up|design\s+thinking|six\s+sigma)$/i,
  /^(?:agile\s+(?:methodolog(?:y|ies)|practices?|framework|delivery|development)|scrum\s+(?:framework|ceremonies|methodology))$/i,
  /^(?:shift[\s-]+left|continuous\s+improvement|code\s+reviews?|peer\s+reviews?|retrospectives?)$/i,
];

interface PortalTransformRule {
  match: string[];
  naukri: string[];
  linkedin: string[];
}

// Safe single-word prefix rules (never put * inside quotes; never stem stems < 4 chars).
const SKILL_AND_DOMAIN_RULES: PortalTransformRule[] = [
  { match: ['react', 'react.js', 'reactjs', 'react*'], naukri: ['React*'], linkedin: ['React', 'React.js', 'ReactJS'] },
  { match: ['node', 'node.js', 'nodejs', 'node*'], naukri: ['Node*'], linkedin: ['Node.js', 'NodeJS'] },
  { match: ['vue', 'vue.js', 'vuejs', 'vue*'], naukri: ['Vue*'], linkedin: ['Vue.js', 'VueJS'] },
  { match: ['angular', 'angularjs', 'angular*'], naukri: ['Angular*'], linkedin: ['Angular', 'AngularJS'] },
  { match: ['express', 'express.js', 'expressjs', 'express*'], naukri: ['Express*'], linkedin: ['Express.js', 'ExpressJS'] },
  { match: ['postgresql', 'postgres', 'postgres*', 'postgre', 'postgre*'], naukri: ['Postgre*'], linkedin: ['PostgreSQL', 'Postgres'] },
  { match: ['mongodb', 'mongo', 'mongo*'], naukri: ['Mongo*'], linkedin: ['MongoDB', 'Mongo'] },
  { match: ['kubernetes', 'kubernet*'], naukri: ['Kubernet*'], linkedin: ['Kubernetes'] },
  { match: ['microservice', 'microservices', 'micro service', 'micro services', 'microservice*'], naukri: ['Microservice*'], linkedin: ['Microservices', 'Microservice'] },
  { match: ['ontology', 'ontologies', 'ontolog*'], naukri: ['Ontolog*'], linkedin: ['Ontology', 'Ontologies'] },
  { match: ['elasticsearch', 'elastic search', 'elastic*'], naukri: ['Elastic*'], linkedin: ['Elasticsearch', 'Elastic Search'] },
  { match: ['tailwind', 'tailwindcss', 'tailwind css', 'tailwind*'], naukri: ['Tailwind*'], linkedin: ['Tailwind', 'Tailwind CSS', 'TailwindCSS'] },
  { match: ['rest', 'restful', 'rest*'], naukri: ['REST', 'RESTful'], linkedin: ['REST', 'RESTful'] },
  { match: ['llm', 'llms', 'llm*'], naukri: ['LLM*'], linkedin: ['LLM', 'LLMs'] },
  { match: ['large language model', 'large language models', 'large language model*'], naukri: ['Large Language Model*'], linkedin: ['Large Language Model', 'Large Language Models'] },
  { match: ['terraform', 'terraform*'], naukri: ['Terraform*'], linkedin: ['Terraform'] },
  { match: ['salesforce', 'salesforce*'], naukri: ['Salesforce*'], linkedin: ['Salesforce'] },
  { match: ['graph database', 'graph databases', 'graph database*', 'graphdb'], naukri: ['Graph Database*', 'GraphDB'], linkedin: ['Graph Database', 'Graph Databases', 'GraphDB'] },
  { match: ['knowledge graph', 'knowledge graphs', 'knowledge graph*'], naukri: ['Knowledge Graph*'], linkedin: ['Knowledge Graph', 'Knowledge Graphs'] },
  { match: ['vector database', 'vector databases', 'vector database*', 'vectordb'], naukri: ['Vector Database*', 'VectorDB'], linkedin: ['Vector Database', 'Vector Databases', 'VectorDB'] },
  { match: ['agentic solution', 'agentic solutions', 'agentic solution*'], naukri: ['Agentic Solution*'], linkedin: ['Agentic Solution', 'Agentic Solutions'] },
  { match: ['financial*', 'financial', 'financial services', 'financial technology'], naukri: ['financial*'], linkedin: ['Financial', 'Financial Services'] },
  { match: ['fintech', 'fin tech', 'fin-tech'], naukri: ['Fintech'], linkedin: ['Fintech'] },
  { match: ['bank', 'banks', 'banking', 'bank*'], naukri: ['bank*'], linkedin: ['Banking', 'Bank'] },
  { match: ['insurance', 'insurtech', 'insur*'], naukri: ['insur*'], linkedin: ['Insurance', 'Insurtech'] },
  { match: ['payment', 'payments', 'paytech', 'payment*'], naukri: ['payment*'], linkedin: ['Payments', 'Payment'] },
  { match: ['healthcare', 'healthtech', 'health*'], naukri: ['health*'], linkedin: ['Healthcare', 'Healthtech'] },
  { match: ['telecom', 'telecommunications', 'telecom*'], naukri: ['telecom*'], linkedin: ['Telecom', 'Telecommunications'] },
  { match: ['logistics', 'logistic*'], naukri: ['logistic*'], linkedin: ['Logistics'] },
  { match: ['ecommerce', 'e-commerce', 'ecomm*'], naukri: ['ecomm*'], linkedin: ['Ecommerce', 'E-commerce'] },
  { match: ['analytics', 'analytical', 'analytic*'], naukri: ['analytic*'], linkedin: ['Analytics'] },
  { match: ['automation', 'automated', 'automating', 'automat*'], naukri: ['automat*'], linkedin: ['Automation'] },
  { match: ['deployment', 'deploying', 'deploy', 'deploy*'], naukri: ['deploy*'], linkedin: ['Deployment'] },
  { match: ['optimization', 'optimizing', 'optimize', 'optimiz*'], naukri: ['optimiz*'], linkedin: ['Optimization'] },
  { match: ['integration', 'integrating', 'integrate', 'integrat*'], naukri: ['integrat*'], linkedin: ['Integration'] },
  { match: ['virtualization', 'virtualized', 'virtualiz*'], naukri: ['virtualiz*'], linkedin: ['Virtualization'] },
  { match: ['containerization', 'containerized', 'containers', 'container*'], naukri: ['container*'], linkedin: ['Containerization', 'Containers'] },
  { match: ['distributed', 'distributing', 'distribut*'], naukri: ['distribut*'], linkedin: ['Distributed'] },
  { match: ['scalability', 'scalable', 'scaling', 'scalab*'], naukri: ['scalab*'], linkedin: ['Scalability', 'Scalable'] },
  { match: ['architect', 'architecture', 'architectural', 'architect*'], naukri: ['architect*'], linkedin: ['Architecture'] },
  { match: ['retail', 'retail*'], naukri: ['retail*'], linkedin: ['Retail'] },
  { match: ['pipeline', 'pipelines', 'pipeline*'], naukri: ['pipeline*'], linkedin: ['Pipeline', 'Pipelines'] },
  { match: ['agent', 'agents', 'agentic', 'agent*'], naukri: ['agent*'], linkedin: ['Agent', 'Agents', 'Agentic'] },
  { match: ['webhook', 'webhooks', 'webhook*'], naukri: ['webhook*'], linkedin: ['Webhook', 'Webhooks'] },
  { match: ['embedding', 'embeddings', 'embedding*'], naukri: ['embedding*'], linkedin: ['Embedding', 'Embeddings'] },
  { match: ['connector', 'connectors', 'connector*'], naukri: ['connector*'], linkedin: ['Connector', 'Connectors'] },
  { match: ['schema', 'schemas', 'schema*'], naukri: ['schema*'], linkedin: ['Schema', 'Schemas'] },
  { match: ['query', 'queries', 'quer*'], naukri: ['quer*'], linkedin: ['Query', 'Queries'] },
  { match: ['library', 'libraries', 'librar*'], naukri: ['librar*'], linkedin: ['Library', 'Libraries'] },
  { match: ['dashboard', 'dashboards', 'dashboard*'], naukri: ['dashboard*'], linkedin: ['Dashboard', 'Dashboards'] },
  { match: ['algorithm', 'algorithms', 'algorithm*'], naukri: ['algorithm*'], linkedin: ['Algorithm', 'Algorithms'] },
  { match: ['policy', 'policies', 'polic*'], naukri: ['polic*'], linkedin: ['Policy', 'Policies'] },
  { match: ['entity', 'entities', 'entit*'], naukri: ['entit*'], linkedin: ['Entity', 'Entities'] },
  { match: ['dependency', 'dependencies', 'dependenc*'], naukri: ['dependenc*'], linkedin: ['Dependency', 'Dependencies'] },
  { match: ['firewall', 'firewalls', 'firewall*'], naukri: ['Firewall*'], linkedin: ['Firewall', 'Firewalls'] },
  { match: ['lan/wan', 'lan / wan'], naukri: ['LAN', 'WAN'], linkedin: ['LAN', 'WAN'] },
  { match: ['tokenization', 'tokenisation'], naukri: ['Tokenization', 'Tokenisation'], linkedin: ['Tokenization', 'Tokenisation'] },
  { match: ['authorization', 'authorisation'], naukri: ['Authorization', 'Authorisation'], linkedin: ['Authorization', 'Authorisation'] },
  { match: ['optimization', 'optimisation'], naukri: ['Optimization', 'Optimisation'], linkedin: ['Optimization', 'Optimisation'] },
  { match: ['pci-dss', 'pci dss', 'pcidss'], naukri: ['PCI-DSS', 'PCI DSS'], linkedin: ['PCI-DSS', 'PCI DSS'] },
  { match: ['pre-sales', 'presales', 'pre sales'], naukri: ['Pre-Sales', 'Presales'], linkedin: ['Pre-Sales', 'Presales'] },
  { match: ['wallet', 'wallets', 'wallet*'], naukri: ['Wallet*'], linkedin: ['Wallet', 'Wallets'] },
  { match: ['settlement', 'settlements', 'settlement*'], naukri: ['Settlement*'], linkedin: ['Settlement', 'Settlements'] },
  { match: ['bureau', 'bureaus', 'bureau*'], naukri: ['Bureau*'], linkedin: ['Bureau', 'Bureaus'] },
  { match: ['co-lending', 'colending'], naukri: ['Co-lending', 'Colending'], linkedin: ['Co-lending', 'Colending'] },
];

const RULE_LOOKUP = new Map<string, PortalTransformRule>();
for (const rule of SKILL_AND_DOMAIN_RULES) {
  for (const key of rule.match) {
    RULE_LOOKUP.set(key.toLowerCase(), rule);
  }
}

export function isMethodologyTerm(term: string): boolean {
  const cleaned = term.trim();
  if (!cleaned) return false;
  return METHODOLOGY_TERM_PATTERNS.some((re) => re.test(cleaned));
}

export function formatPortalToken(term: string, mode: BooleanPortalMode): string {
  let cleaned = term.replace(/"/g, '').trim();
  if (!cleaned) return '';

  // Never keep * in LinkedIn mode; in Naukri mode keep * on single words AND multi-word quoted phrases (e.g. "Graph Database*", LLM*)
  if (cleaned.includes('*')) {
    if (mode === 'linkedin') {
      cleaned = cleaned.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    } else {
      const stem = cleaned.replace(/\*+$/g, '').replace(/\s+/g, ' ').trim();
      const lastWord = stem.split(/\s+/).pop() ?? '';
      // Allow stems >= 3 chars (so LLM* works), keep 1-2 letter tokens exact (Go, R, AI, ML)
      cleaned = lastWord.length >= 3 ? `${stem}*` : stem;
    }
  }

  if (!cleaned) return '';

  // Single-word unquoted wildcard stays unquoted (LLM*, React*, Pipeline*)
  if (cleaned.includes('*') && !/\s/.test(cleaned)) {
    return cleaned;
  }

  // Quote multi-word phrases (including "Graph Database*") and tokens with special punctuation (React.js, Node.js, C++, C#, .NET, CI/CD)
  if (/[\s.#+/&-]/.test(cleaned)) {
    return `"${cleaned}"`;
  }

  return cleaned;
}

export function transformTermsForPortal(
  items: string[],
  mode: BooleanPortalMode,
  allowStemming: boolean
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushUnique = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned) continue;

    if (!allowStemming) {
      pushUnique(mode === 'linkedin' ? cleaned.replace(/\*/g, '').trim() : cleaned);
      continue;
    }

    const rule = RULE_LOOKUP.get(cleaned.toLowerCase());
    if (rule) {
      const targets = mode === 'naukri' ? rule.naukri : rule.linkedin;
      for (const t of targets) {
        pushUnique(t);
      }
      continue;
    }

    if (mode === 'linkedin' && cleaned.includes('*')) {
      const stripped = cleaned.replace(/\*/g, '').trim();
      if (stripped) {
        pushUnique(stripped.charAt(0).toUpperCase() + stripped.slice(1));
      }
      continue;
    }

    pushUnique(cleaned);
  }

  if (mode === 'naukri' && allowStemming) {
    return collapseSingularPluralPairsForNaukri(out);
  }

  return out;
}

function getSingularPluralStem(singular: string, plural: string): string | null {
  const s = singular.toLowerCase().trim();
  const p = plural.toLowerCase().trim();
  const sWords = s.split(/\s+/);
  const pWords = p.split(/\s+/);
  if (sWords.length !== pWords.length) return null;
  // Prefix words (for multi-word phrases like "knowledge graph" / "knowledge graphs") must match exactly
  for (let w = 0; w < sWords.length - 1; w += 1) {
    if (sWords[w] !== pWords[w]) return null;
  }
  const sLast = sWords[sWords.length - 1] ?? '';
  const pLast = pWords[pWords.length - 1] ?? '';
  // Allow alphabetic stems >= 3 chars (covers LLM/LLMs, Graph/Graphs, Model/Models, Database/Databases)
  if (!/^[a-z]{3,}$/.test(sLast) || !/^[a-z]{4,}$/.test(pLast)) return null;
  const prefix = sWords.slice(0, -1).join(' ');
  const joinPrefix = (stem: string) => (prefix ? `${prefix} ${stem}` : stem);
  if (pLast === `${sLast}s` || pLast === `${sLast}es`) {
    return joinPrefix(sLast);
  }
  if (sLast.endsWith('y') && !/[aeiou]y$/.test(sLast) && pLast === `${sLast.slice(0, -1)}ies`) {
    const stem = sLast.slice(0, -1);
    return stem.length >= 3 ? joinPrefix(stem) : null;
  }
  return null;
}

function collapseSingularPluralPairsForNaukri(terms: string[]): string[] {
  const lowerList = terms.map((t) => t.trim().toLowerCase());
  const stemByIndex = new Map<number, string>();
  const skipIndices = new Set<number>();

  for (let i = 0; i < terms.length; i += 1) {
    if (skipIndices.has(i) || terms[i].includes('*')) continue;
    for (let j = i + 1; j < terms.length; j += 1) {
      if (skipIndices.has(j) || terms[j].includes('*')) continue;
      const stemForward = getSingularPluralStem(lowerList[i], lowerList[j]);
      if (stemForward) {
        const displayStem = terms[i].trim().slice(0, stemForward.length);
        stemByIndex.set(i, `${displayStem}*`);
        skipIndices.add(j);
        continue;
      }
      const stemReverse = getSingularPluralStem(lowerList[j], lowerList[i]);
      if (stemReverse) {
        const displayStem = terms[j].trim().slice(0, stemReverse.length);
        stemByIndex.set(i, `${displayStem}*`);
        skipIndices.add(j);
      }
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < terms.length; i += 1) {
    if (skipIndices.has(i)) continue;
    const candidate = stemByIndex.get(i) ?? terms[i];
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

export function formatOrGroupForPortal(
  items: string[],
  mode: BooleanPortalMode,
  allowStemming = true
): string {
  const transformed = transformTermsForPortal(items, mode, allowStemming);
  const formatted = transformed
    .map((item) => formatPortalToken(item, mode))
    .filter(Boolean);
  if (formatted.length === 0) return '';
  if (formatted.length === 1) return formatted[0];
  return `(${formatted.join(' OR ')})`;
}

export function formatSecondarySkillsForPortal(
  items: string[],
  mode: BooleanPortalMode
): string {
  const tools: string[] = [];
  const methodologies: string[] = [];
  for (const item of items) {
    if (isMethodologyTerm(item)) {
      methodologies.push(item);
    } else {
      tools.push(item);
    }
  }
  const clauses = [
    formatOrGroupForPortal(tools, mode, true),
    formatOrGroupForPortal(methodologies, mode, false),
  ].filter(Boolean);
  return clauses.join(' AND ');
}

export function transformBooleanExpressionForPortal(
  expression: string,
  mode: BooleanPortalMode
): string {
  const trimmed = expression.trim();
  if (!trimmed) return '';
  const andParts = trimmed.split(/\s+AND\s+/);
  const formattedParts = andParts
    .map((part) => {
      const unwrapped = part.trim().replace(/^\((.*)\)$/, '$1').trim();
      if (!unwrapped) return '';
      const rawTerms = unwrapped
        .split(/\s+OR\s+/)
        .map((t) => t.trim().replace(/^"|"$/g, '').trim())
        .filter(Boolean);
      return formatOrGroupForPortal(rawTerms, mode, true);
    })
    .filter(Boolean);
  return formattedParts.join(' AND ');
}

export function readStoredBooleanPortalMode(): BooleanPortalMode {
  try {
    const saved = window.localStorage.getItem(BOOLEAN_PORTAL_STORAGE_KEY);
    return saved === 'linkedin' ? 'linkedin' : 'naukri';
  } catch {
    return 'naukri';
  }
}

export function saveBooleanPortalMode(mode: BooleanPortalMode): void {
  try {
    window.localStorage.setItem(BOOLEAN_PORTAL_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}
