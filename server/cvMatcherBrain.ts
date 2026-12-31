import { createHash } from 'crypto';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { extractLinks, extractTextItems } from 'unpdf';

export const MAX_RESUMES_PER_BATCH = 100;
export const DEFAULT_RECENCY_CUTOFF_YEAR = 2025;
const OLLAMA_BASE_URL = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';

export interface UploadedResumeFile {
  filename: string;
  mimetype: string;
  buffer: Buffer;
}

export interface CareerTimelineEntry {
  company: string;
  end_client_if_payroll: string;
  is_third_party_payroll: boolean;
  title: string;
  start_date: string;
  end_date: string;
  start_year: number | null;
  end_year: number | null;
  skills_used: string[];
  concrete_project_scope: string;
  bullet_word_count: number;
}

export interface ExtractedResumeProfile {
  filename: string;
  rawText: string;
  name: string;
  phones: string[];
  emails: string[];
  github_url: string;
  total_exp_years: number | null;
  location: string;
  highest_education: string;
  header_skills: string[];
  career_timeline: CareerTimelineEntry[];
  merged_from: string[];
}

export interface SkillTierOverrides {
  mustHaveSkills?: string | string[];
  primarySkills?: string | string[];
  secondarySkills?: string | string[];
  minExp?: number | null;
  maxExp?: number | null;
  strictExpGate?: boolean;
}

export interface JdCriteria {
  core_domain: string;
  must_have_skills: string[];
  primary_skills: string[];
  secondary_skills: string[];
  min_exp: number | null;
  max_exp: number | null;
  strict_exp_gate?: boolean;
  location: string;
  recency_cutoff_year: number;
  jd_4grams: string[];
  user_overrides?: {
    must_have_skills: boolean;
    primary_skills: boolean;
    secondary_skills: boolean;
    exp?: boolean;
  };
}

export interface AutoFillJdResult {
  core_domain: string;
  must_have_skills: string[];
  primary_skills: string[];
  secondary_skills: string[];
  min_exp: number | null;
  max_exp: number | null;
  location: string;
}

export interface DuplicateMergeLog {
  keptFile: string;
  mergedFile: string;
  candidateName: string;
  reason: string;
}

export interface DroppedCandidateLog {
  filename: string;
  candidateName: string;
  detectedDomain: string;
  reason: string;
}

export interface EvaluatedCandidate {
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
  matched_primary: string[];
  missing_primary: string[];
  matched_secondary: string[];
  resume_last_year?: number | null;
  is_stale_cv?: boolean;
  badges: Array<'Hidden Gem' | 'Flagged' | 'Duplicates Merged' | '3rd-Party Payroll'>;
  is_hidden_gem: boolean;
  is_flagged: boolean;
}

export interface ScoreDistributionBuckets {
  bucket100_80: number;
  bucket79_60: number;
  bucket59_40: number;
  bucket39_20: number;
  bucket19_0_dropped: number;
}

export interface NearMissSummary {
  filename: string;
  candidateName: string;
  detectedDomain: string;
  reason: string;
}

export interface TriageBatchResponse {
  engineUsed: 'ollama-local' | 'local-deterministic';
  ollamaModel?: string;
  jdCriteria: JdCriteria;
  totalUploaded: number;
  uniqueProfilesCount: number;
  qualifiedCount: number;
  droppedCount: number;
  top25Count: number;
  distribution: ScoreDistributionBuckets;
  top25: EvaluatedCandidate[];
  secondBatch: EvaluatedCandidate[];
  duplicateMerges: DuplicateMergeLog[];
  droppedLog: DroppedCandidateLog[];
  dropReasonBreakdown: Array<{ reason: string; count: number }>;
  nearMisses: NearMissSummary[];
  circuitBreaker: {
    zeroMatches: boolean;
    highVolumeCollapsed: boolean;
  };
  processingMs: number;
}

// ============================================================================
// SHA-256 IN-MEMORY CACHE (Zero repeated LLM calls across re-runs)
// ============================================================================
const jdExtractionCache = new Map<string, JdCriteria>();
const resumeProfileCache = new Map<string, ExtractedResumeProfile>();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

// ============================================================================
// SKILL TAXONOMY, PRIMITIVES & DOMAIN CLASSIFICATION
// ============================================================================
const CANONICAL_SKILLS: Array<{ label: string; patterns: RegExp[] }> = [
  { label: 'Generative AI', patterns: [/\bgenerative\s+ai\b/i, /\bgen\s*ai\b/i] },
  { label: 'LLMs', patterns: [/\bllms?\b/i, /\blarge\s+language\s+models?\b/i] },
  { label: 'RAG', patterns: [/\brag\b/i, /\bretrieval[- ]augmented\s+generation\b/i] },
  { label: 'Agentic AI', patterns: [/\bagentic\s+ai\b/i, /\bai\s+agents?\b/i, /\bmulti[- ]agent\b/i] },
  { label: 'LangGraph', patterns: [/\blanggraph\b/i] },
  { label: 'LangChain', patterns: [/\blangchain\b/i] },
  { label: 'LlamaIndex', patterns: [/\bllamaindex\b/i, /\bllama[- ]index\b/i] },
  { label: 'CrewAI', patterns: [/\bcrewai\b/i, /\bcrew\s+ai\b/i] },
  { label: 'AutoGen', patterns: [/\bautogen\b/i] },
  { label: 'MCP', patterns: [/\bmcp\b/i, /\bmodel\s+context\s+protocol\b/i] },
  { label: 'Function Calling', patterns: [/\bfunction\s+calling\b/i, /\btool\s+calling\b/i] },
  { label: 'Prompt Engineering', patterns: [/\bprompt\s+engineering\b/i, /\bprompting\b/i] },
  { label: 'Vector Databases', patterns: [/\bvector\s+databases?\b/i, /\bvector\s+db\b/i, /\bvector\s+store\b/i] },
  { label: 'pgvector', patterns: [/\bpgvector\b/i] },
  { label: 'Qdrant', patterns: [/\bqdrant\b/i] },
  { label: 'Pinecone', patterns: [/\bpinecone\b/i] },
  { label: 'Weaviate', patterns: [/\bweaviate\b/i] },
  { label: 'ChromaDB', patterns: [/\bchromadb\b/i, /\bchroma\b/i] },
  { label: 'FAISS', patterns: [/\bfaiss\b/i] },
  { label: 'Milvus', patterns: [/\bmilvus\b/i] },
  { label: 'Embeddings', patterns: [/\bembeddings?\b/i, /\bsemantic\s+search\b/i, /\bhybrid\s+search\b/i] },
  { label: 'Fine-Tuning', patterns: [/\bfine[- ]tuning\b/i, /\blora\b/i, /\bqlora\b/i, /\bpeft\b/i, /\brlhf\b/i] },
  { label: 'vLLM', patterns: [/\bvllm\b/i] },
  { label: 'Ollama', patterns: [/\bollama\b/i] },
  { label: 'Hugging Face', patterns: [/\bhugging\s*face\b/i, /\btransformers\b/i] },
  { label: 'OpenAI API', patterns: [/\bopenai\b/i, /\bgpt[- ]?4\b/i, /\bgpt[- ]?3\.5\b/i] },
  { label: 'Anthropic Claude', patterns: [/\banthropic\b/i, /\bclaude\b/i] },
  { label: 'Gemini', patterns: [/\bgemini\b/i, /\bvertex\s+ai\b/i] },
  { label: 'Python', patterns: [/\bpython\b/i] },
  { label: 'FastAPI', patterns: [/\bfastapi\b/i] },
  { label: 'Django', patterns: [/\bdjango\b/i] },
  { label: 'Flask', patterns: [/\bflask\b/i] },
  { label: 'PyTorch', patterns: [/\bpytorch\b/i] },
  { label: 'TensorFlow', patterns: [/\btensorflow\b/i] },
  { label: 'Scikit-learn', patterns: [/\bscikit[- ]learn\b/i, /\bsklearn\b/i] },
  { label: 'Machine Learning', patterns: [/\bmachine\s+learning\b/i] },
  { label: 'Deep Learning', patterns: [/\bdeep\s+learning\b/i] },
  { label: 'NLP', patterns: [/\bnlp\b/i, /\bnatural\s+language\s+processing\b/i] },
  { label: 'Computer Vision', patterns: [/\bcomputer\s+vision\b/i, /\bopencv\b/i] },
  { label: 'TypeScript', patterns: [/\btypescript\b/i] },
  { label: 'JavaScript', patterns: [/\bjavascript\b/i, /\bes6\b/i] },
  { label: 'React', patterns: [/\breact(?:\.?js)?\b/i] },
  { label: 'Next.js', patterns: [/\bnext(?:\.?js)\b/i] },
  { label: 'Node.js', patterns: [/\bnode(?:\.?js)\b/i] },
  { label: 'Express', patterns: [/\bexpress(?:\.?js)?\b/i] },
  { label: 'Java', patterns: [/\bjava\b(?!script)/i] },
  { label: 'Spring Boot', patterns: [/\bspring[- ]*boot\b/i, /\bspring\s+mvc\b/i, /\bspring\s+framework\b/i] },
  { label: 'Hibernate', patterns: [/\bhibernate\b/i, /\bjpa\b/i] },
  { label: 'JVM', patterns: [/\bjvm\b/i] },
  { label: 'J2EE', patterns: [/\bj2ee\b/i, /\bjakarta\s+ee\b/i, /\bservlets?\b/i] },
  { label: 'Maven', patterns: [/\bmaven\b/i] },
  { label: 'Gradle', patterns: [/\bgradle\b/i] },
  { label: 'Go', patterns: [/\bgolang\b/i, /\bgo\s+programming\b/i] },
  { label: 'C# / .NET', patterns: [/\bc#\b/i, /\b\.net\b/i, /\basp\.net\b/i] },
  { label: 'C++', patterns: [/\bc\+\+\b/i] },
  { label: 'Rust', patterns: [/\brust\b/i] },
  { label: 'SQL', patterns: [/\bsql\b/i] },
  { label: 'PostgreSQL', patterns: [/\bpostgresql\b/i, /\bpostgres\b/i] },
  { label: 'MySQL', patterns: [/\bmysql\b/i] },
  { label: 'MongoDB', patterns: [/\bmongodb\b/i] },
  { label: 'Redis', patterns: [/\bredis\b/i] },
  { label: 'Elasticsearch', patterns: [/\belasticsearch\b/i, /\bopensearch\b/i] },
  { label: 'Kafka', patterns: [/\bkafka\b/i] },
  { label: 'Spark', patterns: [/\bpyspark\b/i, /\bapache\s+spark\b/i, /\bspark\b/i] },
  { label: 'Snowflake', patterns: [/\bsnowflake\b/i] },
  { label: 'Databricks', patterns: [/\bdatabricks\b/i] },
  { label: 'Airflow', patterns: [/\bairflow\b/i] },
  { label: 'dbt', patterns: [/\bdbt\b/i] },
  { label: 'Docker', patterns: [/\bdocker\b/i] },
  { label: 'Kubernetes', patterns: [/\bkubernetes\b/i, /\bk8s\b/i] },
  { label: 'Terraform', patterns: [/\bterraform\b/i] },
  { label: 'AWS', patterns: [/\baws\b/i, /\bamazon\s+web\s+services\b/i, /\bbedrock\b/i, /\bsagemaker\b/i] },
  { label: 'GCP', patterns: [/\bgcp\b/i, /\bgoogle\s+cloud\b/i] },
  { label: 'Azure', patterns: [/\bazure\b/i] },
  { label: 'CI/CD', patterns: [/\bci\/?cd\b/i, /\bgithub\s+actions\b/i, /\bjenkins\b/i] },
  { label: 'REST APIs', patterns: [/\brest\s*apis?\b/i, /\brestful\b/i] },
  { label: 'GraphQL', patterns: [/\bgraphql\b/i] },
  { label: 'Microservices', patterns: [/\bmicroservices?\b/i] },
  { label: 'System Design', patterns: [/\bsystem\s+design\b/i, /\bdistributed\s+systems?\b/i] },
  { label: 'MLOps', patterns: [/\bmlops\b/i, /\bllmops\b/i, /\bmlflow\b/i, /\blangsmith\b/i] },
  { label: 'Playwright', patterns: [/\bplaywright\b/i] },
  { label: 'Selenium', patterns: [/\bselenium\b/i] },
  { label: 'Cypress', patterns: [/\bcypress\b/i] },
  { label: 'Tailwind CSS', patterns: [/\btailwind\b/i] },
];

// Hidden Gem implementation primitives: if JD asks for key, these primitives also satisfy it
const HIDDEN_GEM_PRIMITIVES: Record<string, string[]> = {
  RAG: [
    'pgvector',
    'qdrant',
    'pinecone',
    'weaviate',
    'chromadb',
    'faiss',
    'milvus',
    'embeddings',
    'vector databases',
    'llamaindex',
    'langchain',
  ],
  'Agentic AI': [
    'langgraph',
    'crewai',
    'autogen',
    'mcp',
    'function calling',
    'langchain',
  ],
  LLMs: ['openai api', 'anthropic claude', 'gemini', 'vllm', 'ollama', 'hugging face', 'fine-tuning'],
  'Generative AI': [
    'llms',
    'rag',
    'agentic ai',
    'langgraph',
    'langchain',
    'openai api',
    'anthropic claude',
    'gemini',
    'vllm',
    'ollama',
    'embeddings',
  ],
  'Vector Databases': ['pgvector', 'qdrant', 'pinecone', 'weaviate', 'chromadb', 'faiss', 'milvus'],
  Microservices: ['rest apis', 'graphql', 'kafka', 'docker', 'kubernetes', 'fastapi', 'spring boot'],
  Kubernetes: ['docker', 'aws', 'gcp', 'azure', 'terraform'],
  Java: ['spring boot', 'hibernate', 'jvm', 'j2ee', 'maven', 'gradle'],
};

const THIRD_PARTY_PAYROLL_AGENCIES = [
  'randstad',
  'quess',
  'teamlease',
  'adecco',
  'kelly services',
  'manpower',
  'teksystems',
  'collabera',
  'allegis',
  'ciel hr',
  'xpheno',
  'abc consultants',
  'staffing',
  'payroll',
];

const TIER_1_PEDIGREE_KEYWORDS = [
  'google',
  'microsoft',
  'amazon',
  'meta',
  'apple',
  'netflix',
  'uber',
  'stripe',
  'databricks',
  'snowflake',
  'openai',
  'anthropic',
  'nvidia',
  'adobe',
  'salesforce',
  'oracle',
  'atlassian',
  'flipkart',
  'swiggy',
  'zomato',
  'razorpay',
  'phonepe',
  'cred',
  'meesho',
  'ola',
  'paytm',
  'jpmorgan',
  'goldman sachs',
  'morgan stanley',
  'walmart',
  'intuit',
  'cisco',
  'ibm',
  'sap',
  'freshworks',
  'zoho',
  'postman',
  'browserstack',
  'thoughtworks',
  'iit',
  'nit',
  'iiit',
  'bits pilani',
];

const THIRD_PARTY_PAYROLL_PATTERNS = THIRD_PARTY_PAYROLL_AGENCIES.map(
  (kw) => new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
);

const TIER_1_PEDIGREE_PATTERNS = TIER_1_PEDIGREE_KEYWORDS.map(
  (kw) => new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
);

type DomainBucket =
  | 'AI / GenAI & ML'
  | 'Software Engineering'
  | 'Data Engineering'
  | 'Cloud / DevOps / SRE'
  | 'QA Automation'
  | 'Manual QA'
  | 'Product Management'
  | 'Sales / BD'
  | 'HR / Recruiting'
  | 'General Tech';

function classifyDomain(text: string): DomainBucket {
  const lower = text.toLowerCase();

  const scoreMap: Record<DomainBucket, number> = {
    'AI / GenAI & ML': 0,
    'Software Engineering': 0,
    'Data Engineering': 0,
    'Cloud / DevOps / SRE': 0,
    'QA Automation': 0,
    'Manual QA': 0,
    'Product Management': 0,
    'Sales / BD': 0,
    'HR / Recruiting': 0,
    'General Tech': 0,
  };

  const bump = (bucket: DomainBucket, rx: RegExp, weight: number) => {
    const matches = lower.match(new RegExp(rx.source, 'gi'));
    if (matches) scoreMap[bucket] += Math.min(matches.length, 4) * weight;
  };

  bump('AI / GenAI & ML', /\b(generative ai|genai|llm|rag|langgraph|langchain|crewai|autogen|vector\s*db|pgvector|qdrant|embeddings|pytorch|machine learning|deep learning|ai engineer|ml engineer)\b/, 3);
  bump('Software Engineering', /\b(software engineer|full\s*stack|backend|frontend|react|node\.js|typescript|fastapi|django|spring boot|microservices|java|golang|python developer)\b/, 2.5);
  bump('Data Engineering', /\b(data engineer|pyspark|snowflake|databricks|airflow|dbt|etl|data warehouse|kafka|bigquery)\b/, 3);
  bump('Cloud / DevOps / SRE', /\b(devops|sre|site reliability|kubernetes|terraform|ci\/cd|helm|jenkins|platform engineer|cloud infrastructure)\b/, 3);
  bump('QA Automation', /\b(sdet|automation engineer|playwright|selenium|cypress|test automation)\b/, 3);
  bump('Manual QA', /\b(manual testing|manual qa|black box testing|test cases|bug tracking|jira testing|regression testing)\b/, 3.5);
  bump('Product Management', /\b(product manager|product owner|product roadmap|prd|go-to-market)\b/, 3.5);
  bump('Sales / BD', /\b(business development|account executive|inside sales|cold calling|quota attainment|b2b sales|lead generation|relationship manager|sales executive)\b/, 4.5);
  bump('HR / Recruiting', /\b(talent acquisition|technical recruiter|hr generalist|payroll processing|onboarding|human resources|us it recruiter)\b/, 4.5);

  // If manual QA has zero automation signals, keep Manual QA separate from AI/SWE
  if (scoreMap['Manual QA'] > 0 && scoreMap['QA Automation'] === 0 && scoreMap['Software Engineering'] < 5) {
    return 'Manual QA';
  }

  let best: DomainBucket = 'General Tech';
  let bestScore = 0;
  for (const [bucket, val] of Object.entries(scoreMap) as Array<[DomainBucket, number]>) {
    if (val > bestScore) {
      bestScore = val;
      best = bucket;
    }
  }
  return bestScore > 0 ? best : 'General Tech';
}

function isDomainCompatible(jdDomain: DomainBucket, cvDomain: DomainBucket, cvText: string): { ok: boolean; reason: string } {
  if (jdDomain === cvDomain) return { ok: true, reason: '' };

  const techDomains: Set<DomainBucket> = new Set([
    'AI / GenAI & ML',
    'Software Engineering',
    'Data Engineering',
    'Cloud / DevOps / SRE',
    'QA Automation',
    'General Tech',
  ]);

  const nonTechDomains: Set<DomainBucket> = new Set(['Sales / BD', 'HR / Recruiting', 'Manual QA']);

  if (techDomains.has(jdDomain) && nonTechDomains.has(cvDomain)) {
    return {
      ok: false,
      reason: `Domain mismatch: ${cvDomain} profile dropped for ${jdDomain} role`,
    };
  }

  if (jdDomain === 'Sales / BD' && techDomains.has(cvDomain)) {
    return {
      ok: false,
      reason: `Domain mismatch: ${cvDomain} profile dropped for ${jdDomain} role`,
    };
  }

  if (jdDomain === 'HR / Recruiting' && techDomains.has(cvDomain)) {
    return {
      ok: false,
      reason: `Domain mismatch: ${cvDomain} profile dropped for ${jdDomain} role`,
    };
  }

  if (jdDomain === 'AI / GenAI & ML') {
    const lower = cvText.toLowerCase();
    const hasRelevantEngineeringBridge =
      /\b(python|pytorch|tensorflow|llm|rag|ai|ml|machine learning|fastapi|embeddings|vector|data|backend|software engineer)\b/i.test(
        lower
      );
    if (!hasRelevantEngineeringBridge) {
      return {
        ok: false,
        reason: `Domain mismatch: ${cvDomain} lacks AI/ML or Python engineering bridge`,
      };
    }
  }

  return { ok: true, reason: '' };
}

// ============================================================================
// STEP 1: LAYOUT-SORTED PDF & DOCX TEXT EXTRACTION
// ============================================================================
export async function extractTextFromResume(file: UploadedResumeFile): Promise<string> {
  const lowerName = file.filename.toLowerCase();

  if (lowerName.endsWith('.pdf') || file.mimetype === 'application/pdf') {
    const uint8 = new Uint8Array(file.buffer);
    const { items } = await extractTextItems(uint8);
    let annotationLinks: string[] = [];
    try {
      const linkRes = await extractLinks(uint8);
      annotationLinks = linkRes.links.flat().filter((u) => typeof u === 'string');
    } catch {
      // Ignore optional PDF annotation link failures
    }

    const pageTexts: string[] = [];
    for (const pageItems of items) {
      // Sort top-to-bottom (y descending in PDF space), then left-to-right (x ascending)
      const sorted = [...pageItems].sort((a, b) => {
        if (Math.abs(b.y - a.y) > 3.5) {
          return b.y - a.y;
        }
        return a.x - b.x;
      });

      const lines: string[] = [];
      let currentLine: string[] = [];
      let currentY: number | null = null;

      for (const item of sorted) {
        const str = item.str.replace(/\s+/g, ' ').trim();
        if (!str) continue;
        if (currentY === null || Math.abs(item.y - currentY) <= 3.5) {
          currentLine.push(str);
          if (currentY === null) currentY = item.y;
        } else {
          if (currentLine.length > 0) lines.push(currentLine.join(' '));
          currentLine = [str];
          currentY = item.y;
        }
      }
      if (currentLine.length > 0) {
        lines.push(currentLine.join(' '));
      }
      pageTexts.push(lines.join('\n'));
    }

    const extraLinks = annotationLinks.length > 0 ? `\nLinks: ${annotationLinks.join(' ')}` : '';
    return `${pageTexts.join('\n\n')}${extraLinks}`.trim();
  }

  if (
    lowerName.endsWith('.docx') ||
    file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return (result.value || '').trim();
  }

  if (lowerName.endsWith('.txt')) {
    return file.buffer.toString('utf8').trim();
  }

  throw new Error('Unsupported file format (only PDF and DOCX are supported).');
}

// ============================================================================
// CONTACT, FUZZY NAME & TIMELINE EXTRACTION
// ============================================================================
function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function extractPhones(text: string): string[] {
  const matches = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,6}/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) continue;
    // Skip obvious year spans like 2021-2025
    if (/^(19|20)\d{2}/.test(digits) && digits.length === 8) continue;
    const norm = normalizePhoneDigits(digits);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(m.trim());
    }
  }
  return out;
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const lower = m.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}

function extractGithubUrl(text: string): string {
  const match = text.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i)
    || text.match(/github\.com\/[A-Za-z0-9_.-]+/i);
  if (!match) return '';
  return match[0].startsWith('http') ? match[0] : `https://${match[0]}`;
}

function extractCandidateName(text: string, filename: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && l.length <= 55)
    .slice(0, 8);

  const ignoreRx =
    /\b(resume|curriculum vitae|cv|profile|summary|contact|email|phone|mobile|linkedin|github|portfolio|address|objective|experience|skills)\b|@|\d{4}/i;

  for (const line of lines) {
    const cleaned = line.replace(/[|•·,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (ignoreRx.test(cleaned)) continue;
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length >= 1 && words.length <= 4 && words.every((w) => /^[A-Za-z.'-]+$/.test(w))) {
      return words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    }
  }

  return filename
    .replace(/\.(pdf|docx|txt)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(resume|cv|updated|final|latest)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || 'Candidate';
}

function jaroWinkler(s1: string, s2: string): number {
  const a = s1.toLowerCase().trim();
  const b = s2.toLowerCase().trim();
  if (!a || !b) return 0;
  if (a === b) return 1;

  const matchDistance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatched = new Array<boolean>(a.length).fill(false);
  const bMatched = new Array<boolean>(b.length).fill(false);
  let matches = 0;

  for (let i = 0; i < a.length; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j += 1) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches += 1;
      break;
    }
  }

  if (matches === 0) return 0;

  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k += 1;
    if (a[i] !== b[k]) t += 1;
    k += 1;
  }

  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, a.length, b.length); i += 1) {
    if (a[i] === b[i]) prefix += 1;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

function extractSkillsFromText(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const skill of CANONICAL_SKILLS) {
    if (skill.patterns.some((rx) => rx.test(text))) {
      if (!seen.has(skill.label)) {
        seen.add(skill.label);
        found.push(skill.label);
      }
    }
  }
  return found;
}

function extractExperienceYears(text: string): number | null {
  const directMatches = [
    ...text.matchAll(/(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:experience|exp)/gi),
    ...text.matchAll(/total\s+(?:experience|exp)\s*[:-]?\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/gi),
  ];
  const nums = directMatches
    .map((m) => Number.parseFloat(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 40);
  if (nums.length > 0) {
    return Math.max(...nums);
  }

  // Fallback: compute span from earliest start year to latest end year in text
  const years = [...text.matchAll(/\b(20\d{2}|19\d{2})\b/g)]
    .map((m) => Number.parseInt(m[1], 10))
    .filter((y) => y >= 1995 && y <= 2026);
  if (years.length >= 2) {
    const minY = Math.min(...years);
    const maxY = /\b(present|current|till date|now)\b/i.test(text) ? 2026 : Math.max(...years);
    const span = maxY - minY;
    if (span >= 1 && span <= 35) return span;
  }
  return null;
}

function extractLocationFromText(text: string): string {
  const cityList = [
    'Bengaluru',
    'Bangalore',
    'Mumbai',
    'Delhi',
    'New Delhi',
    'NCR',
    'Gurgaon',
    'Gurugram',
    'Noida',
    'Hyderabad',
    'Pune',
    'Chennai',
    'Kolkata',
    'Ahmedabad',
    'San Francisco',
    'New York',
    'Seattle',
    'Austin',
    'London',
    'Singapore',
    'Dubai',
    'Remote',
  ];
  const topSection = text.slice(0, 1200);
  const found: string[] = [];
  for (const city of cityList) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(topSection)) {
      const normalized = city === 'Bangalore' ? 'Bengaluru' : city;
      if (!found.includes(normalized)) found.push(normalized);
    }
  }
  if (found.length > 0) return found.slice(0, 3).join(', ');
  for (const city of cityList) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(text)) {
      return city === 'Bangalore' ? 'Bengaluru' : city;
    }
  }
  return '';
}

function extractEducation(text: string): string {
  const match = text.match(
    /\b(Ph\.?D|M\.?Tech|M\.?S\.?|Master(?:'s)?|MBA|B\.?Tech|B\.?E\.?|B\.?Sc|Bachelor(?:'s)?)(?:\s+in\s+[A-Za-z &/]{2,35})?/i
  );
  return match ? match[0].trim() : '';
}

function extractYearFromDateToken(token: string): number | null {
  if (/\b(present|current|till\s*date|ongoing|now)\b/i.test(token)) {
    return 2026;
  }
  const m = token.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function detectPayrollInfo(blockText: string, companyLine: string): {
  isThirdParty: boolean;
  endClient: string;
} {
  const combined = `${companyLine}\n${blockText}`;
  const isThirdParty = THIRD_PARTY_PAYROLL_PATTERNS.some((rx) => rx.test(combined));
  if (!isThirdParty) return { isThirdParty: false, endClient: '' };

  const clientMatch =
    blockText.match(/(?:end\s*client|client|deployed\s+(?:at|to)|deputed\s+(?:at|to))\s*(?:[:-]\s*|\s+)([A-Z][A-Za-z0-9 &.,'-]{1,40})/) ||
    companyLine.match(/(?:at|for|client)\s+([A-Z][A-Za-z0-9 &.-]{2,35})/);

  const rawEndClient = clientMatch ? clientMatch[1].trim() : '';
  const cleanEndClient = rawEndClient
    .replace(/\s+(?:building|using|developing|working|leading|managing|designing|supporting|maintaining|for|with|on|in|and)\b.*$/i, '')
    .replace(/[.,;:-]+$/, '')
    .trim();

  return {
    isThirdParty: true,
    endClient: cleanEndClient,
  };
}

function extractCareerTimelineDeterministic(text: string): {
  headerSkills: string[];
  timeline: CareerTimelineEntry[];
} {
  const lines = text.split('\n').map((l) => l.trim());

  // Identify explicit Skills section vs Experience/Projects section
  let inSkillsSection = false;
  let inExperienceSection = false;
  const headerSkillLines: string[] = [];
  const experienceLines: string[] = [];

  for (const line of lines) {
    if (/^(?:technical\s+)?skills|core\s+competencies|tech\s+stack|tools\s*&\s*technologies/i.test(line) && line.length < 45) {
      inSkillsSection = true;
      inExperienceSection = false;
      continue;
    }
    if (/^(?:work\s+)?experience|professional\s+experience|employment|career\s+history|projects/i.test(line) && line.length < 50) {
      inSkillsSection = false;
      inExperienceSection = true;
      continue;
    }
    if (/^education|certifications|awards|publications/i.test(line) && line.length < 40) {
      inSkillsSection = false;
      inExperienceSection = false;
      continue;
    }

    if (inSkillsSection) headerSkillLines.push(line);
    else if (inExperienceSection) experienceLines.push(line);
  }

  const headerSkills = extractSkillsFromText(
    headerSkillLines.length > 0 ? headerSkillLines.join('\n') : text.slice(0, 1200)
  );

  // Split experienceLines into chronological role blocks using date range patterns
  const dateRangeRx =
    /((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{4}|\b(?:19|20)\d{2}\b)\s*(?:-|–|—|to)\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{4}|\b(?:19|20)\d{2}\b|present|current|till\s*date|now)/i;

  const sourceLines = experienceLines.length > 0 ? experienceLines : lines;
  const blocks: Array<{ header: string; prevLine: string; startDate: string; endDate: string; bodyLines: string[] }> = [];

  for (let i = 0; i < sourceLines.length; i += 1) {
    const line = sourceLines[i];
    const match = line.match(dateRangeRx);
    if (match) {
      blocks.push({
        header: line,
        prevLine: i > 0 ? sourceLines[i - 1] : '',
        startDate: match[1].trim(),
        endDate: match[2].trim(),
        bodyLines: [],
      });
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1].bodyLines.push(line);
    }
  }

  const timeline: CareerTimelineEntry[] = blocks.map((b) => {
    const cleanHeader = b.header.replace(dateRangeRx, '').replace(/[|•·–—-]+$/g, '').trim();
    const companyCandidate = cleanHeader || b.prevLine || 'Organization';
    const parts = companyCandidate.split(/\s*[|,@–—-]\s*/).filter(Boolean);
    const title = parts[0] || 'Role';
    const company = parts[1] || parts[0] || 'Organization';

    const bodyText = b.bodyLines.join(' ').trim();
    const payroll = detectPayrollInfo(bodyText, `${b.prevLine} ${b.header}`);

    return {
      company: company.slice(0, 80),
      end_client_if_payroll: payroll.endClient,
      is_third_party_payroll: payroll.isThirdParty,
      title: title.slice(0, 80),
      start_date: b.startDate,
      end_date: b.endDate,
      start_year: extractYearFromDateToken(b.startDate),
      end_year: extractYearFromDateToken(b.endDate),
      skills_used: extractSkillsFromText(`${b.header}\n${bodyText}`),
      concrete_project_scope: bodyText.slice(0, 600),
      bullet_word_count: bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0,
    };
  });

  // Sort chronologically newest-first
  timeline.sort((a, b) => (b.end_year ?? 0) - (a.end_year ?? 0));

  // If no explicit date blocks found, synthesize 1 fallback scope block from body
  if (timeline.length === 0) {
    const bodyText = experienceLines.join(' ').trim() || text.slice(400);
    const years = [...text.matchAll(/\b(20\d{2})\b/g)].map((m) => Number.parseInt(m[1], 10));
    const maxYear = /\b(present|current)\b/i.test(text)
      ? 2026
      : years.length > 0
        ? Math.max(...years)
        : null;
    const payroll = detectPayrollInfo(bodyText, text.slice(0, 600));
    timeline.push({
      company: 'Recent Experience',
      end_client_if_payroll: payroll.endClient,
      is_third_party_payroll: payroll.isThirdParty,
      title: 'Candidate Profile',
      start_date: years.length > 0 ? String(Math.min(...years)) : '',
      end_date: maxYear ? String(maxYear) : '',
      start_year: years.length > 0 ? Math.min(...years) : null,
      end_year: maxYear,
      skills_used: extractSkillsFromText(bodyText),
      concrete_project_scope: bodyText.slice(0, 600),
      bullet_word_count: bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0,
    });
  }

  return { headerSkills, timeline };
}

// ============================================================================
// OPTIONAL FREE LOCAL OLLAMA CLIENT (Auto-detected; never required)
// ============================================================================
async function isOllamaReachable(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const firstModel = json.models?.find((m) => typeof m.name === 'string')?.name;
    return firstModel || OLLAMA_MODEL;
  } catch {
    return null;
  }
}

async function callOllamaJson<T>(model: string, prompt: string): Promise<T | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        format: 'json',
        options: { temperature: 0 },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    if (!data.response) return null;
    return JSON.parse(data.response) as T;
  } catch {
    return null;
  }
}

// ============================================================================
// STEP 2: JD CRITERIA EXTRACTION
// ============================================================================
function build4Grams(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const grams = new Set<string>();
  for (let i = 0; i <= words.length - 4; i += 1) {
    const gram = `${words[i]} ${words[i + 1]} ${words[i + 2]} ${words[i + 3]}`;
    // Skip ultra-generic boilerplate 4-grams
    if (/^(we are looking for|looking for a strong|ability to work in|years of experience in|bachelor degree in computer)$/.test(gram)) {
      continue;
    }
    grams.add(gram);
  }
  return Array.from(grams);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function isConfusablePair(aLower: string, bLower: string): boolean {
  return (
    (aLower === 'java' && bLower.startsWith('javascript')) ||
    (bLower === 'java' && aLower.startsWith('javascript')) ||
    (aLower === 'react' && bLower === 'reactive') ||
    (bLower === 'react' && aLower === 'reactive')
  );
}

function isCloseTypoMatch(candidateToken: string, targetSkill: string): boolean {
  const a = candidateToken.trim().toLowerCase().replace(/[^a-z0-9+#.\s]/g, '');
  const b = targetSkill.trim().toLowerCase().replace(/[^a-z0-9+#.\s]/g, '');
  // Guardrail: never fuzzy-match short skills (<=4 chars like Java, SQL, AWS, Go, RAG, NLP)
  if (a.length < 5 || b.length < 5) return false;
  if (a[0] !== b[0]) return false;
  if (isConfusablePair(a, b)) return false;
  const maxLen = Math.max(a.length, b.length);
  const maxDist = maxLen >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > maxDist) return false;
  const dist = damerauLevenshtein(a, b);
  if (dist > maxDist) return false;
  return jaroWinkler(a, b) >= 0.86;
}

function findTypoMatchInText(targetSkill: string, textLower: string): string | null {
  const targetClean = targetSkill.trim().toLowerCase().replace(/[^a-z0-9+#.\s]/g, '').replace(/\s+/g, ' ');
  if (targetClean.length < 5) return null;
  const targetWords = targetClean.split(' ').filter(Boolean);
  const windowSize = targetWords.length;
  if (windowSize === 0 || windowSize > 3) return null;

  const words = textLower
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const firstChar = targetClean[0];

  for (let i = 0; i <= words.length - windowSize; i += 1) {
    if (words[i][0] !== firstChar) continue;
    const phrase = windowSize === 1 ? words[i] : words.slice(i, i + windowSize).join(' ');
    if (phrase === targetClean) return phrase;
    if (isCloseTypoMatch(phrase, targetClean)) {
      return phrase;
    }
  }
  return null;
}

function parseOptionalExp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 45) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number.parseFloat(raw.trim());
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 45) return parsed;
  }
  return null;
}

function getResumeLastYear(profile: ExtractedResumeProfile): number | null {
  const currentYear = 2026;
  const validTimelineYears = profile.career_timeline
    .flatMap((t) => [t.end_year, t.start_year])
    .filter((y): y is number => typeof y === 'number' && y >= 1995 && y <= currentYear);
  if (validTimelineYears.length > 0) {
    return Math.max(...validTimelineYears);
  }
  if (/\b(present|current|till\s*date|now)\b/i.test(profile.rawText)) {
    return currentYear;
  }
  const textYears = [...profile.rawText.matchAll(/\b(20\d{2}|19\d{2})\b/g)]
    .map((m) => Number.parseInt(m[1], 10))
    .filter((y) => y >= 1995 && y <= currentYear);
  return textYears.length > 0 ? Math.max(...textYears) : null;
}

function normalizeSkillLabel(raw: string): string {
  const cleaned = raw.replace(/^[-*•·\d.)\s]+/, '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  const canonical = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === lower);
  if (canonical) return canonical.label;
  // Exact canonical alias match
  for (const entry of CANONICAL_SKILLS) {
    if (entry.patterns.some((rx) => new RegExp(`^(?:${rx.source})$`, 'i').test(cleaned))) {
      return entry.label;
    }
  }
  // Safe typo snap for user-entered skills (e.g. "kubernets" -> "Kubernetes", "sprng boot" -> "Spring Boot")
  for (const entry of CANONICAL_SKILLS) {
    if (isCloseTypoMatch(cleaned, entry.label)) {
      return entry.label;
    }
  }
  return cleaned;
}

export function parseSkillList(raw: unknown, maxItems = 15): string[] {
  const tokens: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        tokens.push(...item.split(/[,;\n|]+/));
      }
    }
  } else if (typeof raw === 'string') {
    tokens.push(...raw.split(/[,;\n|]+/));
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const label = normalizeSkillLabel(token);
    if (!label || label.length < 2) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label.slice(0, 48));
    if (out.length >= maxItems) break;
  }
  return out;
}

export function dedupeSkillTiers(
  mustHave: string[],
  primary: string[],
  secondary: string[]
): {
  must_have_skills: string[];
  primary_skills: string[];
  secondary_skills: string[];
} {
  const used = new Set<string>();
  const keepUnique = (list: string[]): string[] => {
    const result: string[] = [];
    for (const item of list) {
      const cleaned = item.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (used.has(key)) continue;
      used.add(key);
      result.push(cleaned);
    }
    return result;
  };

  // Precedence: Must-Have > Primary > Secondary
  return {
    must_have_skills: keepUnique(mustHave),
    primary_skills: keepUnique(primary),
    secondary_skills: keepUnique(secondary),
  };
}

function extractExpRangeFromJd(jdText: string): { min_exp: number | null; max_exp: number | null } {
  const rangeMatch = jdText.match(/(\d{1,2})\s*(?:-|to|–)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i);
  const minOnlyMatch = jdText.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i);
  const minExp = rangeMatch
    ? Number.parseInt(rangeMatch[1], 10)
    : minOnlyMatch
      ? Number.parseInt(minOnlyMatch[1], 10)
      : null;
  const maxExp = rangeMatch
    ? Number.parseInt(rangeMatch[2], 10)
    : minExp !== null
      ? minExp + 4
      : null;
  return { min_exp: minExp, max_exp: maxExp };
}

export function autoFillCriteriaFromJd(jdText: string): AutoFillJdResult {
  const trimmed = (jdText || '').trim();
  const prefSplitRx =
    /\n(?:\s*(?:skills\s+preferred|preferred\s+(?:skills|experience|qualifications)|good\s+to\s+have|nice\s+to\s+have|bonus\s+skills|optional|desirable|plus)\b[^\n]*)/i;
  const parts = trimmed.split(prefSplitRx);
  const mainJdPart = parts[0] || trimmed;
  const preferredJdPart = parts.slice(1).join('\n');

  // Identify explicit Must-Have / Mandatory lines inside main JD
  const explicitMustLines: string[] = [];
  const otherMainLines: string[] = [];
  const mustLineRx =
    /\b(?:must[- ]?have|mandatory|required|non[- ]?negotiable|essential|hands[- ]?on\s+experience\s+in|strong\s+(?:proficiency|expertise|experience)\s+(?:in|with))\b/i;

  for (const line of mainJdPart.split(/\r?\n/)) {
    if (mustLineRx.test(line)) explicitMustLines.push(line);
    else otherMainLines.push(line);
  }

  // Score canonical skills by frequency in main JD so the true core stack surfaces first
  const countSkillHits = (text: string, label: string): number => {
    const entry = CANONICAL_SKILLS.find((c) => c.label === label);
    if (!entry) return 0;
    let total = 0;
    for (const rx of entry.patterns) {
      const m = text.match(new RegExp(rx.source, 'gi'));
      if (m) total += m.length;
    }
    return total;
  };

  const rankByFrequency = (skills: string[], text: string): string[] =>
    [...skills].sort((a, b) => countSkillHits(text, b) - countSkillHits(text, a));

  const mainAllSkills = rankByFrequency(extractSkillsFromText(mainJdPart), mainJdPart);
  const explicitMustSkills = rankByFrequency(
    extractSkillsFromText(explicitMustLines.join('\n')),
    mainJdPart
  );
  const otherMainSkills = rankByFrequency(
    extractSkillsFromText(otherMainLines.join('\n')),
    mainJdPart
  );
  const preferredSkills = extractSkillsFromText(preferredJdPart);

  let mustHave: string[] = [];
  let primary: string[] = [];
  let secondary: string[] = [...preferredSkills];

  if (explicitMustSkills.length > 0) {
    mustHave = explicitMustSkills.slice(0, 4);
    primary = [...otherMainSkills, ...explicitMustSkills.slice(4)].slice(0, 6);
  } else if (mainAllSkills.length > 0) {
    const mustCount = Math.min(3, Math.max(1, Math.ceil(mainAllSkills.length * 0.35)));
    mustHave = mainAllSkills.slice(0, mustCount);
    primary = mainAllSkills.slice(mustCount, mustCount + 6);
  }

  // If preferred section didn't exist, place tail main skills as Secondary bonus
  if (secondary.length === 0 && mainAllSkills.length > mustHave.length + primary.length) {
    secondary = mainAllSkills.slice(mustHave.length + primary.length, mustHave.length + primary.length + 5);
  }

  const tiers = dedupeSkillTiers(
    mustHave.slice(0, 6),
    primary.slice(0, 8),
    secondary.slice(0, 8)
  );
  const { min_exp, max_exp } = extractExpRangeFromJd(trimmed);

  return {
    core_domain: classifyDomain(trimmed),
    must_have_skills: tiers.must_have_skills,
    primary_skills: tiers.primary_skills,
    secondary_skills: tiers.secondary_skills,
    min_exp,
    max_exp,
    location: extractLocationFromText(trimmed),
  };
}

export async function extractJdCriteria(
  jdText: string,
  ollamaModel: string | null,
  overrides?: SkillTierOverrides
): Promise<JdCriteria> {
  const overrideMust = parseSkillList(overrides?.mustHaveSkills, 15);
  const overridePrimary = parseSkillList(overrides?.primarySkills, 15);
  const overrideSecondary = parseSkillList(overrides?.secondarySkills, 15);

  const hasMustOverride = overrideMust.length > 0;
  const hasPrimaryOverride = overridePrimary.length > 0;
  const hasSecondaryOverride = overrideSecondary.length > 0;
  const overrideMinExp = parseOptionalExp(overrides?.minExp);
  const overrideMaxExp = parseOptionalExp(overrides?.maxExp);
  const hasExpOverride = overrideMinExp !== null || overrideMaxExp !== null;
  const strictExpGate = Boolean(overrides?.strictExpGate) && hasExpOverride;

  const key = sha256(
    JSON.stringify({
      jd: jdText.trim(),
      m: overrideMust,
      p: overridePrimary,
      s: overrideSecondary,
      minE: overrideMinExp,
      maxE: overrideMaxExp,
      strictE: strictExpGate,
    })
  );
  const cached = jdExtractionCache.get(key);
  if (cached) return cached;

  const auto = autoFillCriteriaFromJd(jdText);

  let mustHaveSkills = hasMustOverride ? overrideMust : auto.must_have_skills;
  let primarySkills = hasPrimaryOverride ? overridePrimary : auto.primary_skills;
  let secondarySkills = hasSecondaryOverride ? overrideSecondary : auto.secondary_skills;
  let coreDomain = auto.core_domain;
  let minExp = hasExpOverride ? overrideMinExp : auto.min_exp;
  let maxExp = hasExpOverride ? overrideMaxExp : auto.max_exp;
  if (minExp !== null && maxExp !== null && maxExp < minExp) {
    const tmp = minExp;
    minExp = maxExp;
    maxExp = tmp;
  }
  let location = auto.location;
  let recencyCutoffYear = DEFAULT_RECENCY_CUTOFF_YEAR;

  if (ollamaModel && (!hasMustOverride || !hasPrimaryOverride || !hasSecondaryOverride)) {
    const llmJd = await callOllamaJson<{
      core_domain?: string;
      must_have_skills?: string[];
      primary_skills?: string[];
      secondary_skills?: string[];
      min_exp?: number | null;
      max_exp?: number | null;
      location?: string;
      recency_cutoff_year?: number;
    }>(
      ollamaModel,
      `Extract structured hiring criteria from this JD as JSON with keys: core_domain, must_have_skills (array, core gating skills), primary_skills (array, daily hands-on skills), secondary_skills (array, nice-to-have bonus skills), min_exp (number or null), max_exp (number or null), location (string), recency_cutoff_year (number, default 2025).\n\nJD:\n${jdText.slice(0, 8000)}`
    );

    if (llmJd) {
      coreDomain = llmJd.core_domain || coreDomain;
      if (!hasMustOverride && Array.isArray(llmJd.must_have_skills) && llmJd.must_have_skills.length > 0) {
        mustHaveSkills = parseSkillList(llmJd.must_have_skills, 10);
      }
      if (!hasPrimaryOverride && Array.isArray(llmJd.primary_skills) && llmJd.primary_skills.length > 0) {
        primarySkills = parseSkillList(llmJd.primary_skills, 10);
      }
      if (!hasSecondaryOverride && Array.isArray(llmJd.secondary_skills) && llmJd.secondary_skills.length > 0) {
        secondarySkills = parseSkillList(llmJd.secondary_skills, 10);
      }
      if (!hasExpOverride && typeof llmJd.min_exp === 'number') minExp = llmJd.min_exp;
      if (!hasExpOverride && typeof llmJd.max_exp === 'number') maxExp = llmJd.max_exp;
      if (typeof llmJd.location === 'string' && llmJd.location) location = llmJd.location;
      if (typeof llmJd.recency_cutoff_year === 'number') recencyCutoffYear = llmJd.recency_cutoff_year;
    }
  }

  // Enforce strict cross-tier deduplication: Must-Have > Primary > Secondary
  const deduped = dedupeSkillTiers(mustHaveSkills, primarySkills, secondarySkills);

  const criteria: JdCriteria = {
    core_domain: coreDomain,
    must_have_skills: deduped.must_have_skills,
    primary_skills: deduped.primary_skills,
    secondary_skills: deduped.secondary_skills,
    min_exp: minExp,
    max_exp: maxExp,
    strict_exp_gate: strictExpGate,
    location,
    recency_cutoff_year: recencyCutoffYear,
    jd_4grams: build4Grams(jdText),
    user_overrides: {
      must_have_skills: hasMustOverride,
      primary_skills: hasPrimaryOverride,
      secondary_skills: hasSecondaryOverride,
      exp: hasExpOverride,
    },
  };

  jdExtractionCache.set(key, criteria);
  return criteria;
}

// ============================================================================
// STEP 1B: SILENT DEDUPLICATION
// ============================================================================
function buildInitialProfile(filename: string, rawText: string): ExtractedResumeProfile {
  const phones = extractPhones(rawText);
  const emails = extractEmails(rawText);
  const github_url = extractGithubUrl(rawText);
  const name = extractCandidateName(rawText, filename);
  const { headerSkills, timeline } = extractCareerTimelineDeterministic(rawText);

  return {
    filename,
    rawText,
    name,
    phones,
    emails,
    github_url,
    total_exp_years: extractExperienceYears(rawText),
    location: extractLocationFromText(rawText),
    highest_education: extractEducation(rawText),
    header_skills: headerSkills,
    career_timeline: timeline,
    merged_from: [],
  };
}

function completenessScore(profile: ExtractedResumeProfile): number {
  return (
    profile.rawText.length +
    profile.career_timeline.length * 400 +
    profile.phones.length * 150 +
    profile.emails.length * 150 +
    (profile.github_url ? 200 : 0)
  );
}

function deduplicateProfiles(profiles: ExtractedResumeProfile[]): {
  unique: ExtractedResumeProfile[];
  merges: DuplicateMergeLog[];
} {
  const unique: ExtractedResumeProfile[] = [];
  const merges: DuplicateMergeLog[] = [];

  for (const incoming of profiles) {
    const incomingPhoneNorms = new Set(incoming.phones.map(normalizePhoneDigits).filter(Boolean));
    const incomingEmailNorms = new Set(incoming.emails.map((e) => e.toLowerCase()));
    const incomingCompanies = new Set(
      incoming.career_timeline
        .map((c) => c.company.toLowerCase().trim())
        .filter((c) => c.length >= 3 && c !== 'recent experience' && c !== 'organization')
    );

    let matchedIdx = -1;
    let matchReason = '';

    for (let i = 0; i < unique.length; i += 1) {
      const existing = unique[i];
      const existingPhoneNorms = existing.phones.map(normalizePhoneDigits).filter(Boolean);
      const existingEmailNorms = existing.emails.map((e) => e.toLowerCase());

      if (existingPhoneNorms.some((p) => incomingPhoneNorms.has(p))) {
        matchedIdx = i;
        matchReason = 'Same normalized phone number';
        break;
      }
      if (existingEmailNorms.some((e) => incomingEmailNorms.has(e))) {
        matchedIdx = i;
        matchReason = 'Same normalized email';
        break;
      }

      const nameSim = jaroWinkler(existing.name, incoming.name);
      if (nameSim >= 0.92) {
        const existingCompanies = existing.career_timeline
          .map((c) => c.company.toLowerCase().trim())
          .filter((c) => c.length >= 3 && c !== 'recent experience' && c !== 'organization');
        const overlapsCompany = existingCompanies.some((c) => incomingCompanies.has(c));
        if (overlapsCompany) {
          matchedIdx = i;
          matchReason = `Fuzzy name match (${Math.round(nameSim * 100)}%) + overlapping company`;
          break;
        }
      }
    }

    if (matchedIdx === -1) {
      unique.push(incoming);
      continue;
    }

    const existing = unique[matchedIdx];
    const incomingWins = completenessScore(incoming) > completenessScore(existing);
    const survivor = incomingWins ? incoming : existing;
    const dropped = incomingWins ? existing : incoming;

    // Merge alternate phones, emails, github_url, and filenames onto survivor
    const phoneSet = new Set(survivor.phones.map(normalizePhoneDigits));
    for (const p of dropped.phones) {
      const norm = normalizePhoneDigits(p);
      if (!phoneSet.has(norm)) {
        phoneSet.add(norm);
        survivor.phones.push(p);
      }
    }

    const emailSet = new Set(survivor.emails.map((e) => e.toLowerCase()));
    for (const e of dropped.emails) {
      if (!emailSet.has(e.toLowerCase())) {
        emailSet.add(e.toLowerCase());
        survivor.emails.push(e);
      }
    }

    if (!survivor.github_url && dropped.github_url) {
      survivor.github_url = dropped.github_url;
    }

    survivor.merged_from = [...survivor.merged_from, dropped.filename, ...dropped.merged_from];
    unique[matchedIdx] = survivor;

    merges.push({
      keptFile: survivor.filename,
      mergedFile: dropped.filename,
      candidateName: survivor.name,
      reason: matchReason,
    });
  }

  return { unique, merges };
}

// ============================================================================
// STEP 3: CONCURRENCY-LIMITED OLLAMA ENRICHMENT (concurrency = 2, temp = 0)
// ============================================================================
async function enrichSurvivorProfile(
  profile: ExtractedResumeProfile,
  ollamaModel: string | null
): Promise<ExtractedResumeProfile> {
  const hash = sha256(profile.rawText);
  const cached = resumeProfileCache.get(hash);
  if (cached) {
    return {
      ...cached,
      filename: profile.filename,
      phones: profile.phones,
      emails: profile.emails,
      merged_from: profile.merged_from,
    };
  }

  if (ollamaModel) {
    const llmProfile = await callOllamaJson<{
      name?: string;
      total_exp_years?: number | null;
      location?: string;
      highest_education?: string;
      header_skills?: string[];
      career_timeline?: Array<{
        company?: string;
        end_client_if_payroll?: string;
        is_third_party_payroll?: boolean;
        title?: string;
        start_date?: string;
        end_date?: string;
        skills_used?: string[];
        concrete_project_scope?: string;
      }>;
    }>(
      ollamaModel,
      `Extract structured candidate timeline JSON with keys: name, total_exp_years (number or null), location, highest_education, header_skills (array), career_timeline (array of {company, end_client_if_payroll, is_third_party_payroll, title, start_date, end_date, skills_used, concrete_project_scope}).\n\nResume:\n${profile.rawText.slice(0, 7500)}`
    );

    if (llmProfile && Array.isArray(llmProfile.career_timeline) && llmProfile.career_timeline.length > 0) {
      const normalizedTimeline: CareerTimelineEntry[] = llmProfile.career_timeline.map((t) => ({
        company: t.company || 'Organization',
        end_client_if_payroll: t.end_client_if_payroll || '',
        is_third_party_payroll: Boolean(t.is_third_party_payroll),
        title: t.title || 'Engineer',
        start_date: t.start_date || '',
        end_date: t.end_date || '',
        start_year: extractYearFromDateToken(t.start_date || ''),
        end_year: extractYearFromDateToken(t.end_date || ''),
        skills_used: Array.isArray(t.skills_used) ? t.skills_used : [],
        concrete_project_scope: t.concrete_project_scope || '',
        bullet_word_count: (t.concrete_project_scope || '').split(/\s+/).filter(Boolean).length,
      }));
      normalizedTimeline.sort((a, b) => (b.end_year ?? 0) - (a.end_year ?? 0));

      const enriched: ExtractedResumeProfile = {
        ...profile,
        name: llmProfile.name || profile.name,
        total_exp_years:
          typeof llmProfile.total_exp_years === 'number'
            ? llmProfile.total_exp_years
            : profile.total_exp_years,
        location: llmProfile.location || profile.location,
        highest_education: llmProfile.highest_education || profile.highest_education,
        header_skills:
          Array.isArray(llmProfile.header_skills) && llmProfile.header_skills.length > 0
            ? llmProfile.header_skills
            : profile.header_skills,
        career_timeline: normalizedTimeline,
      };
      resumeProfileCache.set(hash, enriched);
      return enriched;
    }
  }

  resumeProfileCache.set(hash, profile);
  return profile;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await fn(items[current]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// ============================================================================
// STEP 4: DETERMINISTIC ANTI-STUFFING, HIDDEN GEM & SCORING ENGINE (0-100%)
// ============================================================================
function exactSkillRegex(skillLabel: string): RegExp {
  const escaped = escapeRegExp(skillLabel.trim());
  if (/^[a-z0-9]/i.test(skillLabel) && /[a-z0-9]$/i.test(skillLabel)) {
    return new RegExp(`\\b${escaped}\\b`, 'i');
  }
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
}

function textMatchesSkill(targetSkill: string, textLower: string): boolean {
  const targetLower = targetSkill.trim().toLowerCase();
  if (!targetLower) return false;
  const canonical = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === targetLower);
  if (canonical) {
    return canonical.patterns.some((rx) => rx.test(textLower));
  }
  return exactSkillRegex(targetLower).test(textLower);
}

function buildWorkBodyWithoutSkillsHeader(rawText: string): string {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bodyLines: string[] = [];
  let inSkillsBlock = false;
  let sawExperienceSection = false;

  for (const line of lines) {
    if (
      /^(?:technical\s+)?skills|core\s+competencies|tech\s+stack|technologies|expertise|tools\s*&\s*technologies/i.test(
        line
      ) &&
      line.length < 55
    ) {
      inSkillsBlock = true;
      continue;
    }
    if (
      /^(?:work\s+)?experience|professional\s+experience|employment|career\s+history|projects/i.test(line) &&
      line.length < 55
    ) {
      inSkillsBlock = false;
      sawExperienceSection = true;
      continue;
    }
    if (/^education|certifications|awards|publications/i.test(line) && line.length < 40) {
      inSkillsBlock = false;
      continue;
    }
    if (inSkillsBlock) continue;
    bodyLines.push(line);
  }

  // Only treat header-skills stripping as authoritative if we found explicit section headers or substantial body lines
  if (sawExperienceSection || bodyLines.length >= 3) {
    return bodyLines.join('\n');
  }
  return rawText;
}

function checkSkillEvidence(
  targetSkill: string,
  profile: ExtractedResumeProfile,
  workBodyLower: string,
  timelineSkillsSet: Set<string>,
  headerSkillsSet: Set<string>
): { matchedInWork: boolean; headerOnly: boolean; viaPrimitive?: string; typoMatched?: string } {
  const targetLower = targetSkill.trim().toLowerCase();
  const inWork = timelineSkillsSet.has(targetLower) || textMatchesSkill(targetSkill, workBodyLower);
  if (inWork) {
    return { matchedInWork: true, headerOnly: false };
  }

  // Safe spelling-mistake check inside work body (length >= 5, guarded against false friends)
  const typoWork = findTypoMatchInText(targetSkill, workBodyLower);
  if (typoWork) {
    return { matchedInWork: true, headerOnly: false, typoMatched: typoWork };
  }

  const canonical = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === targetLower);
  const canonicalKey = canonical?.label || targetSkill;
  const primitives = HIDDEN_GEM_PRIMITIVES[canonicalKey] || [];
  for (const prim of primitives) {
    const primEntry = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === prim);
    if (timelineSkillsSet.has(prim)) {
      return { matchedInWork: false, headerOnly: false, viaPrimitive: primEntry?.label || prim };
    }
    if (primEntry && primEntry.patterns.some((rx) => rx.test(workBodyLower))) {
      return { matchedInWork: false, headerOnly: false, viaPrimitive: primEntry.label };
    }
    if (!primEntry && textMatchesSkill(prim, workBodyLower)) {
      return { matchedInWork: false, headerOnly: false, viaPrimitive: prim };
    }
  }

  const inHeader =
    headerSkillsSet.has(targetLower) ||
    profile.header_skills.some((h) => h.toLowerCase() === targetLower);
  if (inHeader) {
    return { matchedInWork: false, headerOnly: true };
  }

  return { matchedInWork: false, headerOnly: false };
}

function candidateHasSkillOrPrimitive(
  targetSkill: string,
  candidateSkillSet: Set<string>,
  rawLower: string
): { matched: boolean; viaPrimitive?: string; typoMatched?: string } {
  const targetLower = targetSkill.toLowerCase();
  if (candidateSkillSet.has(targetLower)) {
    return { matched: true };
  }

  if (textMatchesSkill(targetSkill, rawLower)) {
    return { matched: true };
  }

  // Safe spelling-mistake match (length >= 5, first-letter match, Damerau-Levenshtein bounded)
  const typoToken = findTypoMatchInText(targetSkill, rawLower);
  if (typoToken) {
    return { matched: true, typoMatched: typoToken };
  }

  // Hidden Gem Primitive check
  const canonical = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === targetLower);
  const canonicalKey = canonical?.label || targetSkill;
  const primitives = HIDDEN_GEM_PRIMITIVES[canonicalKey] || [];
  for (const prim of primitives) {
    const primEntry = CANONICAL_SKILLS.find((c) => c.label.toLowerCase() === prim);
    if (candidateSkillSet.has(prim)) {
      return { matched: true, viaPrimitive: primEntry?.label || prim };
    }
    if (primEntry && primEntry.patterns.some((rx) => rx.test(rawLower))) {
      return { matched: true, viaPrimitive: primEntry.label };
    }
    if (!primEntry && textMatchesSkill(prim, rawLower)) {
      return { matched: true, viaPrimitive: prim };
    }
  }

  return { matched: false };
}

function scoreCandidateDeterministically(
  profile: ExtractedResumeProfile,
  jd: JdCriteria
): EvaluatedCandidate {
  const rawLower = profile.rawText.toLowerCase();
  const whatToCheck: string[] = [];

  const timelineText = profile.career_timeline
    .map((t) => `${t.title} ${t.company} ${t.concrete_project_scope} ${t.skills_used.join(' ')}`)
    .join('\n')
    .toLowerCase();
  const workBodyLower = buildWorkBodyWithoutSkillsHeader(profile.rawText).toLowerCase();

  const recentEntries = profile.career_timeline.slice(0, 2);
  const recentText = recentEntries
    .map((t) => `${t.title} ${t.company} ${t.concrete_project_scope} ${t.skills_used.join(' ')}`)
    .join('\n')
    .toLowerCase();

  const allTimelineSkills = new Set<string>(
    profile.career_timeline.flatMap((t) => t.skills_used.map((s) => s.toLowerCase()))
  );
  const allCandidateSkills = new Set<string>([
    ...profile.header_skills.map((s) => s.toLowerCase()),
    ...allTimelineSkills,
    ...extractSkillsFromText(profile.rawText).map((s) => s.toLowerCase()),
  ]);

  const hasMust = jd.must_have_skills.length > 0;
  const hasPrimary = jd.primary_skills.length > 0;
  // Transparent 100-pt weights: Must-Have (35) + Primary (35) + Secondary Bonus (10) + Exp & Recency (20)
  // If one of Must-Have or Primary is omitted, reallocate its 35 pts cleanly so top matches still reach 90-100%.
  const mustWeight = hasMust ? (hasPrimary ? 35 : 70) : 0;
  const primaryWeight = hasPrimary ? (hasMust ? 35 : 70) : 0;
  const secondaryWeight = 10;

  // 1. Must-Have Matching (Gate + 35 pts)
  const matchedMustHaves: string[] = [];
  const missingMustHaves: string[] = [];
  const primitiveRescues: string[] = [];
  const typoMatches: string[] = [];
  let recentCoreHits = 0;
  let staleCoreHits = 0;

  for (const skill of jd.must_have_skills) {
    const check = candidateHasSkillOrPrimitive(skill, allCandidateSkills, rawLower);
    if (check.matched) {
      matchedMustHaves.push(skill);
      if (check.viaPrimitive) {
        primitiveRescues.push(`${skill} (via ${check.viaPrimitive})`);
      }
      if (check.typoMatched) {
        typoMatches.push(`'${check.typoMatched}' → ${skill}`);
      }
      const inRecent =
        textMatchesSkill(skill, recentText) ||
        (check.viaPrimitive ? textMatchesSkill(check.viaPrimitive, recentText) : false) ||
        (check.typoMatched ? recentText.includes(check.typoMatched) : false);
      const latestEndYear = recentEntries[0]?.end_year ?? null;
      if (inRecent && (latestEndYear === null || latestEndYear >= jd.recency_cutoff_year)) {
        recentCoreHits += 1;
      } else if (!inRecent && profile.career_timeline.length > 0 && latestEndYear !== null && latestEndYear < jd.recency_cutoff_year) {
        staleCoreHits += 1;
      } else if (inRecent) {
        recentCoreHits += 1;
      } else {
        staleCoreHits += 1;
      }
    } else {
      missingMustHaves.push(skill);
    }
  }

  let score = 0;
  if (hasMust) {
    score += Math.round((matchedMustHaves.length / jd.must_have_skills.length) * mustWeight);
  } else if (!hasPrimary) {
    score += 45;
  }

  if (missingMustHaves.length > 0) {
    whatToCheck.push(`Verify missing/unclear must-haves: ${missingMustHaves.slice(0, 4).join(', ')}.`);
  }

  // 2. Primary Skills Close-Match Ranking (35 pts, negotiable ~60% threshold: e.g. 3 of 5 is already strong)
  const matchedPrimary: string[] = [];
  const missingPrimary: string[] = [];
  let primaryWeightedSum = 0;

  for (const skill of jd.primary_skills) {
    const check = candidateHasSkillOrPrimitive(skill, allCandidateSkills, rawLower);
    if (check.matched) {
      matchedPrimary.push(skill);
      if (check.viaPrimitive) {
        primitiveRescues.push(`${skill} (via ${check.viaPrimitive})`);
      }
      if (check.typoMatched) {
        typoMatches.push(`'${check.typoMatched}' → ${skill}`);
      }
      const inRecent =
        textMatchesSkill(skill, recentText) ||
        (check.viaPrimitive ? textMatchesSkill(check.viaPrimitive, recentText) : false) ||
        (check.typoMatched ? recentText.includes(check.typoMatched) : false);
      const inWorkBody =
        textMatchesSkill(skill, workBodyLower) ||
        allTimelineSkills.has(skill.toLowerCase()) ||
        (check.typoMatched ? workBodyLower.includes(check.typoMatched) : false);
      if (check.viaPrimitive) {
        primaryWeightedSum += inRecent ? 0.55 : 0.45;
        if (inRecent) recentCoreHits += 1;
      } else if (inRecent) {
        primaryWeightedSum += 1.0;
        recentCoreHits += 1;
      } else if (inWorkBody) {
        primaryWeightedSum += 0.85;
      } else {
        primaryWeightedSum += 0.5;
      }
    } else {
      missingPrimary.push(skill);
    }
  }

  if (hasPrimary) {
    const totalPrimary = jd.primary_skills.length;
    const primaryTarget = Math.max(1, Math.ceil(totalPrimary * 0.6)); // e.g. 5 -> 3, 4 -> 3, 3 -> 2
    if (primaryWeightedSum >= primaryTarget) {
      const extraRatio =
        totalPrimary > primaryTarget
          ? Math.min(1, (primaryWeightedSum - primaryTarget) / (totalPrimary - primaryTarget))
          : 1;
      score += Math.round(primaryWeight * (0.85 + 0.15 * extraRatio));
    } else {
      score += Math.round(primaryWeight * (primaryWeightedSum / primaryTarget) * 0.65);
    }
  }
  if (missingPrimary.length > 0) {
    const primaryTarget = Math.max(1, Math.ceil(jd.primary_skills.length * 0.6));
    if (matchedPrimary.length >= primaryTarget) {
      whatToCheck.push(`Negotiable primary gap (${matchedPrimary.length}/${jd.primary_skills.length} met): ${missingPrimary.slice(0, 4).join(', ')}.`);
    } else {
      whatToCheck.push(`Check primary skill depth (${matchedPrimary.length}/${jd.primary_skills.length} met): ${missingPrimary.slice(0, 4).join(', ')}.`);
    }
  }

  // 3. Secondary Skills Bonus (ANY 1 match unlocks full +10 pts; missing never penalizes)
  const matchedSecondary: string[] = [];
  for (const sec of jd.secondary_skills) {
    const check = candidateHasSkillOrPrimitive(sec, allCandidateSkills, rawLower);
    if (check.matched) {
      matchedSecondary.push(sec);
      if (check.typoMatched) {
        typoMatches.push(`'${check.typoMatched}' → ${sec}`);
      }
    }
  }
  if (jd.secondary_skills.length > 0 && matchedSecondary.length >= 1) {
    score += secondaryWeight;
  } else if (jd.secondary_skills.length === 0 && (matchedMustHaves.length > 0 || matchedPrimary.length > 0)) {
    score += 5;
  }

  if (typoMatches.length > 0) {
    whatToCheck.push(`Spelling match (${Array.from(new Set(typoMatches)).slice(0, 3).join(', ')}) — confirm exact skill.`);
  }

  // 4. Experience (±40% tolerance + stale-CV honesty) + Recency (+20 pts max combined)
  const resumeLastYear = getResumeLastYear(profile);
  const isStaleCv = resumeLastYear !== null && resumeLastYear <= jd.recency_cutoff_year - 2;
  const latestEndYear = profile.career_timeline[0]?.end_year ?? null;
  if (recentCoreHits > 0 && (latestEndYear === null || latestEndYear >= jd.recency_cutoff_year)) {
    score += 10;
  } else if ((staleCoreHits > 0 && recentCoreHits === 0) || isStaleCv) {
    score -= 10;
    whatToCheck.push(
      resumeLastYear
        ? `CV ends ${resumeLastYear} — verify recent hands-on delivery.`
        : `Core skills last evidenced before ${jd.recency_cutoff_year} — confirm recent hands-on delivery.`
    );
  } else if (matchedMustHaves.length > 0 || matchedPrimary.length > 0) {
    score += 5;
  }

  const exp = profile.total_exp_years;
  const hasMin = jd.min_exp !== null;
  const hasMax = jd.max_exp !== null;
  if ((hasMin || hasMax) && exp !== null) {
    const min = jd.min_exp ?? 0;
    const max = jd.max_exp ?? 99;
    const lowTol = hasMin ? min * 0.6 : 0;
    const highTol = hasMax ? max * 1.4 : 99;
    if (exp >= min && exp <= max) {
      score += 10;
    } else if (isStaleCv) {
      score += 6;
      whatToCheck.push(
        `CV states ${exp} yrs (ends ${resumeLastYear}) — verify current total experience.`
      );
    } else if (exp >= lowTol && exp <= highTol) {
      score += 6;
      const rangeLabel = hasMin && hasMax ? `${min}–${max}` : hasMin ? `${min}+` : `up to ${max}`;
      whatToCheck.push(
        `Experience (${exp} yrs) slightly outside ${rangeLabel} yrs target (within tolerance).`
      );
    } else {
      score += 2;
      const rangeLabel = hasMin && hasMax ? `${min}–${max}` : hasMin ? `${min}+` : `up to ${max}`;
      whatToCheck.push(
        `Experience (${exp} yrs) outside ${rangeLabel} yrs target — align level.`
      );
    }
  } else if (hasMin || hasMax) {
    score += 6;
    whatToCheck.push('Total experience not clearly stated — confirm on call.');
  } else {
    score += 6;
  }

  // 5. Anti-Stuffing Check (JD 4-grams >= 3 OR header-only skills with 0 timeline mentions)
  const normalizedCvWords = rawLower.replace(/[^a-z0-9+#.\s]/g, ' ').replace(/\s+/g, ' ');
  let copied4GramCount = 0;
  for (const gram of jd.jd_4grams) {
    if (normalizedCvWords.includes(gram)) {
      copied4GramCount += 1;
      if (copied4GramCount >= 6) break;
    }
  }

  const headerOnlySkills = profile.header_skills.filter((skill) => {
    const skLower = skill.toLowerCase();
    const isJdRelevant =
      jd.must_have_skills.some((m) => m.toLowerCase() === skLower) ||
      jd.primary_skills.some((p) => p.toLowerCase() === skLower) ||
      jd.secondary_skills.some((s) => s.toLowerCase() === skLower);
    if (!isJdRelevant) return false;
    return !textMatchesSkill(skill, timelineText) && !allTimelineSkills.has(skLower);
  });

  let isFlagged = false;
  if (copied4GramCount >= 3) {
    isFlagged = true;
    score -= 14;
    whatToCheck.push(
      `Anti-stuffing check: ${copied4GramCount}+ exact multi-word phrases mirror the JD — probe for real project ownership.`
    );
  }
  if (headerOnlySkills.length >= 2) {
    isFlagged = true;
    score -= 8;
    whatToCheck.push(
      `Skills listed only in header without timeline/project evidence: ${headerOnlySkills.slice(0, 4).join(', ')}.`
    );
  }

  // 6. Hidden Gem Rescue (Strong employer/school pedigree or GitHub + sparse bullets, or underlying primitives)
  const companyAndClientText = profile.career_timeline
    .map((t) => `${t.company} ${t.end_client_if_payroll}`)
    .join(' ');
  const hasTier1Company = TIER_1_PEDIGREE_PATTERNS.some((rx) => rx.test(companyAndClientText));
  const hasTier1School = /\b(iit|nit|iiit|bits\s+pilani|iisc)\b/i.test(
    `${profile.highest_education} ${profile.rawText}`
  );
  const hasTier1Pedigree = hasTier1Company || hasTier1School;
  const avgBulletWords =
    profile.career_timeline.length > 0
      ? profile.career_timeline.reduce((acc, item) => acc + item.bullet_word_count, 0) /
        profile.career_timeline.length
      : 0;
  const hasSparseBullets = avgBulletWords > 0 && avgBulletWords < 35;
  const hasCoreMatch =
    matchedMustHaves.length > 0 || matchedPrimary.length > 0 || primitiveRescues.length > 0;

  let isHiddenGem = false;
  if (
    hasCoreMatch &&
    (primitiveRescues.length > 0 || ((hasTier1Pedigree || Boolean(profile.github_url)) && hasSparseBullets))
  ) {
    isHiddenGem = true;
    if ((hasTier1Pedigree || Boolean(profile.github_url)) && hasSparseBullets) {
      score += 4;
      whatToCheck.push(
        `Hidden Gem probe: concise CV project descriptions (<35 words avg) despite strong ${
          profile.github_url ? 'GitHub/' : ''
        }pedigree & core primitives — ask them to walk through architecture & production scale.`
      );
    } else if (primitiveRescues.length > 0) {
      whatToCheck.push(
        `Hidden Gem signal: uses underlying primitives (${primitiveRescues.slice(0, 2).join(', ')}) even without exact JD buzzwords — confirm production depth.`
      );
    }
  }

  // Clamp 5–100
  const finalScore = Math.max(5, Math.min(100, Math.round(score)));

  const currentRole = profile.career_timeline[0];
  const currentCompany = currentRole?.company || 'Not specified';
  const endClient = currentRole?.end_client_if_payroll || '';
  const isThirdParty = Boolean(currentRole?.is_third_party_payroll);

  if (isThirdParty) {
    whatToCheck.unshift(
      endClient
        ? `3rd-party payroll (${currentCompany}) deployed at end-client ${endClient} — verify client tenure & direct hands-on scope.`
        : `3rd-party payroll (${currentCompany}) — confirm underlying end-client name and delivery ownership.`
    );
  }

  // Build 2 crisp plain-English sentences for "Why It Matches"
  const coreHighlights = [...matchedMustHaves.slice(0, 3), ...matchedPrimary.slice(0, 3)];
  const sentence1 =
    coreHighlights.length > 0
      ? `Demonstrates ${coreHighlights.slice(0, 5).join(', ')}${
          primitiveRescues.length > 0 ? ` (including ${primitiveRescues[0]})` : ''
        } across ${currentRole?.title ? `${currentRole.title} work` : 'relevant projects'}.`
      : `Brings aligned ${jd.core_domain} engineering background with ${
          exp !== null ? `${exp} years` : 'relevant'
        } experience at ${currentCompany}.`;

  const sentence2Parts: string[] = [];
  if (matchedSecondary.length > 0) {
    sentence2Parts.push(`adds bonus ${matchedSecondary.slice(0, 3).join(', ')}`);
  }
  if (isThirdParty && endClient) {
    sentence2Parts.push(`delivered at end-client ${endClient}`);
  } else if (currentCompany !== 'Not specified') {
    sentence2Parts.push(`most recently at ${currentCompany}`);
  }
  if (exp !== null) {
    sentence2Parts.push(`${exp} yrs total experience`);
  }
  const sentence2 =
    sentence2Parts.length > 0
      ? `${sentence2Parts[0].charAt(0).toUpperCase()}${sentence2Parts[0].slice(1)}${
          sentence2Parts.length > 1 ? `, ${sentence2Parts.slice(1).join(' with ')}` : ''
        }.`
      : 'Passed domain relevance and timeline verification for recruiter call screening.';

  const badges: EvaluatedCandidate['badges'] = [];
  if (isHiddenGem) badges.push('Hidden Gem');
  if (isFlagged) badges.push('Flagged');
  if (profile.merged_from.length > 0) badges.push('Duplicates Merged');
  if (isThirdParty) badges.push('3rd-Party Payroll');

  if (whatToCheck.length === 0) {
    whatToCheck.push('Verify notice period, compensation alignment, and hands-on system ownership.');
  }

  return {
    rank: 0,
    name: profile.name,
    phones: profile.phones,
    emails: profile.emails,
    github_url: profile.github_url,
    filename: profile.filename,
    merged_from: profile.merged_from,
    score: finalScore,
    total_exp_years: exp,
    location: profile.location,
    current_company: currentCompany,
    end_client_if_payroll: endClient,
    is_third_party_payroll: isThirdParty,
    why_it_matches: `${sentence1} ${sentence2}`,
    what_to_check: whatToCheck,
    matched_must_haves: matchedMustHaves,
    missing_must_haves: missingMustHaves,
    matched_primary: matchedPrimary,
    missing_primary: missingPrimary,
    matched_secondary: matchedSecondary,
    resume_last_year: resumeLastYear,
    is_stale_cv: isStaleCv,
    badges,
    is_hidden_gem: isHiddenGem,
    is_flagged: isFlagged,
  };
}

// ============================================================================
// MAIN 7-STEP TRIAGE ORCHESTRATOR
// ============================================================================
export async function runCandidateTriageBatch(params: {
  jdText: string;
  files: UploadedResumeFile[];
  preferOllama?: boolean;
  overrides?: SkillTierOverrides;
}): Promise<TriageBatchResponse> {
  const startedAt = Date.now();
  const { jdText, files, preferOllama = true, overrides } = params;

  const ollamaModel = preferOllama ? await isOllamaReachable() : null;

  // Step 1: Parse files & Silent Deduplication
  const parsedProfiles: ExtractedResumeProfile[] = [];
  const parseErrors: DroppedCandidateLog[] = [];
  const nearMisses: NearMissSummary[] = [];

  for (const file of files.slice(0, MAX_RESUMES_PER_BATCH)) {
    try {
      const rawText = await extractTextFromResume(file);
      if (!rawText || rawText.length < 40) {
        const emptyReason = 'Empty or scanned image-only resume (no selectable text extracted)';
        parseErrors.push({
          filename: file.filename,
          candidateName: file.filename.replace(/\.(pdf|docx)$/i, ''),
          detectedDomain: 'Unreadable / Empty',
          reason: emptyReason,
        });
        nearMisses.push({
          filename: file.filename,
          candidateName: file.filename.replace(/\.(pdf|docx)$/i, ''),
          detectedDomain: 'Unreadable / Empty',
          reason: 'Low/no selectable text PDF — open manually to verify core skills before discarding.',
        });
        continue;
      }
      parsedProfiles.push(buildInitialProfile(file.filename, rawText));
    } catch (err) {
      parseErrors.push({
        filename: file.filename,
        candidateName: file.filename.replace(/\.(pdf|docx)$/i, ''),
        detectedDomain: 'Parse Error',
        reason: err instanceof Error ? err.message : 'Unable to parse document',
      });
    }
  }

  const { unique, merges } = deduplicateProfiles(parsedProfiles);

  // Step 2: JD Criteria Extraction (1x, cached, user overrides always take precedence)
  const jdCriteria = await extractJdCriteria(jdText, ollamaModel, overrides);

  // Step 3 (Pass 1): Domain Gate + Strict Must-Have Evidence Gate (ignores job titles)
  const domainSurvivors: ExtractedResumeProfile[] = [];
  const droppedLog: DroppedCandidateLog[] = [...parseErrors];

  for (const profile of unique) {
    const cvDomain = classifyDomain(profile.rawText);
    const gate = isDomainCompatible(jdCriteria.core_domain as DomainBucket, cvDomain, profile.rawText);
    if (!gate.ok) {
      droppedLog.push({
        filename: profile.filename,
        candidateName: profile.name,
        detectedDomain: cvDomain,
        reason: gate.reason,
      });
      continue;
    }

    // Strict Must-Have Pass 1 gate: require work/project evidence (not just header dump or title)
    if (jdCriteria.must_have_skills.length > 0) {
      const workBodyLower = buildWorkBodyWithoutSkillsHeader(profile.rawText).toLowerCase();
      const timelineSkillsSet = new Set<string>(
        profile.career_timeline.flatMap((t) => t.skills_used.map((s) => s.toLowerCase()))
      );
      const headerSkillsSet = new Set<string>(profile.header_skills.map((s) => s.toLowerCase()));

      const directWorkHits: string[] = [];
      const primitiveHits: string[] = [];
      const headerOnlyHits: string[] = [];
      const missingMusts: string[] = [];

      for (const skill of jdCriteria.must_have_skills) {
        const ev = checkSkillEvidence(skill, profile, workBodyLower, timelineSkillsSet, headerSkillsSet);
        if (ev.matchedInWork) {
          directWorkHits.push(skill);
        } else if (ev.viaPrimitive) {
          primitiveHits.push(`${skill} (via ${ev.viaPrimitive})`);
        } else if (ev.headerOnly) {
          headerOnlyHits.push(skill);
        } else {
          missingMusts.push(skill);
        }
      }

      if (directWorkHits.length === 0) {
        if (primitiveHits.length > 0) {
          const reason = `Related stack found (${primitiveHits.slice(0, 3).join(', ')}) without explicit must-have evidence in experience bullets — review before discarding`;
          droppedLog.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          nearMisses.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          continue;
        }
        if (headerOnlyHits.length > 0) {
          const reason = `Must-have skill(s) listed only in header without work/project evidence: ${headerOnlyHits.join(', ')}`;
          droppedLog.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          nearMisses.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          continue;
        }
        if (profile.rawText.length < 180) {
          const reason = `Low selectable text PDF — could not verify must-have skill(s): ${missingMusts.join(', ')}`;
          droppedLog.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          nearMisses.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason,
          });
          continue;
        }

        droppedLog.push({
          filename: profile.filename,
          candidateName: profile.name,
          detectedDomain: cvDomain,
          reason: `Missing required must-have skill(s): ${missingMusts.join(', ')}`,
        });
        continue;
      }
    }

    // Optional Strict Experience Gate (never hard-drops stale/old or un-dated CVs)
    if (jdCriteria.strict_exp_gate && (jdCriteria.min_exp !== null || jdCriteria.max_exp !== null)) {
      const lastYear = getResumeLastYear(profile);
      const isStale = lastYear !== null && lastYear <= jdCriteria.recency_cutoff_year - 2;
      const exp = profile.total_exp_years;
      if (!isStale && exp !== null) {
        const min = jdCriteria.min_exp ?? 0;
        const max = jdCriteria.max_exp ?? 99;
        const lowTol = jdCriteria.min_exp !== null ? min * 0.6 : 0;
        const highTol = jdCriteria.max_exp !== null ? max * 1.4 : 99;
        if (exp < lowTol || exp > highTol) {
          const rangeLabel =
            jdCriteria.min_exp !== null && jdCriteria.max_exp !== null
              ? `${min}–${max}`
              : jdCriteria.min_exp !== null
                ? `${min}+`
                : `up to ${max}`;
          droppedLog.push({
            filename: profile.filename,
            candidateName: profile.name,
            detectedDomain: cvDomain,
            reason: `Experience (${exp} yrs) outside strict range (${rangeLabel} yrs)`,
          });
          continue;
        }
      }
    }

    domainSurvivors.push(profile);
  }

  // Circuit breaker if 0 qualified matches after Pass 1 gating
  if (domainSurvivors.length === 0) {
    const reasonCounts = new Map<string, number>();
    for (const d of droppedLog) {
      reasonCounts.set(d.reason, (reasonCounts.get(d.reason) ?? 0) + 1);
    }
    const dropReasonBreakdown = Array.from(reasonCounts.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count);

    const fallbackNearMisses =
      nearMisses.length > 0
        ? nearMisses.slice(0, 8)
        : droppedLog.slice(0, 2).map((d) => ({
            filename: d.filename,
            candidateName: d.candidateName,
            detectedDomain: d.detectedDomain,
            reason: d.reason,
          }));

    return {
      engineUsed: ollamaModel ? 'ollama-local' : 'local-deterministic',
      ollamaModel: ollamaModel || undefined,
      jdCriteria,
      totalUploaded: files.length,
      uniqueProfilesCount: unique.length,
      qualifiedCount: 0,
      droppedCount: droppedLog.length,
      top25Count: 0,
      distribution: {
        bucket100_80: 0,
        bucket79_60: 0,
        bucket59_40: 0,
        bucket39_20: 0,
        bucket19_0_dropped: droppedLog.length,
      },
      top25: [],
      secondBatch: [],
      duplicateMerges: merges,
      droppedLog,
      dropReasonBreakdown,
      nearMisses: fallbackNearMisses,
      circuitBreaker: {
        zeroMatches: true,
        highVolumeCollapsed: false,
      },
      processingMs: Date.now() - startedAt,
    };
  }

  // Enrich survivors (concurrency = 2 if local Ollama is active)
  const enrichedSurvivors = await mapWithConcurrency(domainSurvivors, 2, (p) =>
    enrichSurvivorProfile(p, ollamaModel)
  );

  // Step 4 (Pass 2): Deterministic Anti-Stuffing, Hidden Gem & Close-Match Scoring
  const evaluated = enrichedSurvivors.map((p) => scoreCandidateDeterministically(p, jdCriteria));

  // Sort by score descending, then matched must-haves, then matched primary
  evaluated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.matched_must_haves.length !== a.matched_must_haves.length) {
      return b.matched_must_haves.length - a.matched_must_haves.length;
    }
    return b.matched_primary.length - a.matched_primary.length;
  });

  evaluated.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  // Step 5: Dynamic Top 25% Cutoff & 5-Bucket Horizontal Distribution
  const distribution: ScoreDistributionBuckets = {
    bucket100_80: 0,
    bucket79_60: 0,
    bucket59_40: 0,
    bucket39_20: 0,
    bucket19_0_dropped: droppedLog.length,
  };

  for (const cand of evaluated) {
    if (cand.score >= 80) distribution.bucket100_80 += 1;
    else if (cand.score >= 60) distribution.bucket79_60 += 1;
    else if (cand.score >= 40) distribution.bucket59_40 += 1;
    else if (cand.score >= 20) distribution.bucket39_20 += 1;
    else distribution.bucket19_0_dropped += 1;
  }

  const top25Count = Math.max(1, Math.ceil(evaluated.length * 0.25));
  const top25 = evaluated.slice(0, top25Count);
  const secondBatch = evaluated.slice(top25Count);

  const reasonCounts = new Map<string, number>();
  for (const d of droppedLog) {
    reasonCounts.set(d.reason, (reasonCounts.get(d.reason) ?? 0) + 1);
  }

  return {
    engineUsed: ollamaModel ? 'ollama-local' : 'local-deterministic',
    ollamaModel: ollamaModel || undefined,
    jdCriteria,
    totalUploaded: files.length,
    uniqueProfilesCount: unique.length,
    qualifiedCount: evaluated.length,
    droppedCount: droppedLog.length,
    top25Count,
    distribution,
    top25,
    secondBatch,
    duplicateMerges: merges,
    droppedLog,
    dropReasonBreakdown: Array.from(reasonCounts.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    nearMisses: nearMisses.slice(0, 8),
    circuitBreaker: {
      zeroMatches: false,
      highVolumeCollapsed: evaluated.length > 40,
    },
    processingMs: Date.now() - startedAt,
  };
}

// ============================================================================
// CONSOLIDATED 3-TAB EXCEL (.XLSX) GENERATOR
// ============================================================================
export async function buildConsolidatedWorkbookBuffer(
  result: TriageBatchResponse
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Recruiter Powertools - JD to CV Matcher';
  workbook.created = new Date();

  const candidateColumns: Partial<ExcelJS.Column>[] = [
    { header: 'Rank', key: 'rank', width: 8 },
    { header: 'Name', key: 'name', width: 24 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Match %', key: 'score', width: 11 },
    { header: 'Exp (Yrs)', key: 'exp', width: 11 },
    { header: 'Location', key: 'location', width: 18 },
    { header: 'Company / End-Client', key: 'company', width: 28 },
    { header: 'Primary Matched', key: 'primaryMatched', width: 28 },
    { header: 'Primary Missing', key: 'primaryMissing', width: 24 },
    { header: 'Why It Matches', key: 'why', width: 52 },
    { header: 'What to Check', key: 'check', width: 56 },
  ];

  const populateCandidateSheet = (sheet: ExcelJS.Worksheet, rows: EvaluatedCandidate[]) => {
    sheet.columns = candidateColumns;
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E3A8A' },
    };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    for (const c of rows) {
      const companyDisplay = c.is_third_party_payroll
        ? c.end_client_if_payroll
          ? `${c.end_client_if_payroll} (via ${c.current_company})`
          : `${c.current_company} (3rd-Party Payroll)`
        : c.current_company;

      const row = sheet.addRow({
        rank: c.rank,
        name: c.name,
        phone: c.phones.join(', ') || '—',
        email: c.emails.join(', ') || '—',
        score: `${c.score}%`,
        exp: c.total_exp_years !== null ? c.total_exp_years : '—',
        location: c.location || '—',
        company: companyDisplay,
        primaryMatched: (c.matched_primary || []).join(', ') || '—',
        primaryMissing: (c.missing_primary || []).join(', ') || '—',
        why: c.why_it_matches,
        check: c.what_to_check.join(' | '),
      });
      row.alignment = { vertical: 'top', wrapText: true };
    }
  };

  const tab1 = workbook.addWorksheet('Top 25% Shortlist');
  populateCandidateSheet(tab1, result.top25);

  const tab2 = workbook.addWorksheet('2nd Batch Pool');
  populateCandidateSheet(tab2, result.secondBatch);

  const tab3 = workbook.addWorksheet('Batch Summary & Filtered Log');
  tab3.columns = [
    { header: 'Section / Metric', key: 'col1', width: 32 },
    { header: 'Detail / Candidate', key: 'col2', width: 36 },
    { header: 'Value / Reason', key: 'col3', width: 56 },
  ];
  tab3.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  tab3.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF131B2E' },
  };
  tab3.views = [{ state: 'frozen', ySplit: 1 }];

  tab3.addRow({
    col1: 'Target Domain',
    col2: result.jdCriteria.core_domain,
    col3: `Must-Haves: ${result.jdCriteria.must_have_skills.join(', ') || 'Auto'} | Primary: ${(result.jdCriteria.primary_skills || []).join(', ') || '—'} | Secondary: ${result.jdCriteria.secondary_skills.join(', ') || '—'}`,
  });
  tab3.addRow({ col1: 'Total Files Uploaded', col2: String(result.totalUploaded), col3: `Unique Profiles: ${result.uniqueProfilesCount}` });
  tab3.addRow({ col1: 'Qualified / Dropped', col2: `${result.qualifiedCount} Qualified`, col3: `${result.droppedCount} Dropped` });
  tab3.addRow({ col1: 'Score Bucket 100–80%', col2: String(result.distribution.bucket100_80), col3: 'Top Tier' });
  tab3.addRow({ col1: 'Score Bucket 79–60%', col2: String(result.distribution.bucket79_60), col3: 'Strong Contenders' });
  tab3.addRow({ col1: 'Score Bucket 59–40%', col2: String(result.distribution.bucket59_40), col3: 'Partial / Screening Needed' });
  tab3.addRow({ col1: 'Score Bucket 39–20%', col2: String(result.distribution.bucket39_20), col3: 'Low Match' });
  tab3.addRow({ col1: 'Score Bucket 19–0% (Dropped)', col2: String(result.distribution.bucket19_0_dropped), col3: 'Domain-gate dropped or <=19%' });

  tab3.addRow({ col1: '', col2: '', col3: '' });
  tab3.addRow({ col1: '--- MERGED DUPLICATES LOG ---', col2: 'Kept File <- Merged File', col3: 'Reason' }).font = { bold: true };
  if (result.duplicateMerges.length === 0) {
    tab3.addRow({ col1: 'None', col2: 'No duplicates detected', col3: '—' });
  } else {
    for (const m of result.duplicateMerges) {
      tab3.addRow({
        col1: m.candidateName,
        col2: `${m.keptFile} <- ${m.mergedFile}`,
        col3: m.reason,
      });
    }
  }

  tab3.addRow({ col1: '', col2: '', col3: '' });
  tab3.addRow({ col1: '--- NEAR-MISSES TO REVIEW ---', col2: 'Candidate / File', col3: 'Review Note' }).font = { bold: true };
  if (!result.nearMisses || result.nearMisses.length === 0) {
    tab3.addRow({ col1: 'None', col2: 'No near-misses flagged', col3: '—' });
  } else {
    for (const nm of result.nearMisses) {
      tab3.addRow({
        col1: nm.detectedDomain,
        col2: `${nm.candidateName} (${nm.filename})`,
        col3: nm.reason,
      });
    }
  }

  tab3.addRow({ col1: '', col2: '', col3: '' });
  tab3.addRow({ col1: '--- DROPPED FILES LOG ---', col2: 'Candidate / File', col3: 'Drop Reason' }).font = { bold: true };
  if (result.droppedLog.length === 0) {
    tab3.addRow({ col1: 'None', col2: 'No files dropped', col3: '—' });
  } else {
    for (const d of result.droppedLog) {
      tab3.addRow({
        col1: d.detectedDomain,
        col2: `${d.candidateName} (${d.filename})`,
        col3: d.reason,
      });
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
