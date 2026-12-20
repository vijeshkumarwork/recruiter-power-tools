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
  targetCompaniesPrimary?: string;
  targetCompaniesSecondary?: string;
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
  targetCompaniesPrimary: string[];
  targetCompaniesSecondary: string[];
  notExclusions: string;
  domainIndustryBoolean: string;
  targetCompaniesBoolean: string;
  targetCompaniesPrimaryBoolean: string;
  targetCompaniesSecondaryBoolean: string;
}

const STREAM_TIMEOUT_MS = 60_000;
const ADDONS_PRIMARY_TIMEOUT_MS = 35_000;
const ADDONS_FALLBACK_TIMEOUT_MS = 18_000;

const GENERIC_UMBRELLA_TERMS = new Set([
  'ai',
  'artificial intelligence',
  'ml',
  'machine learning',
  'software engineering',
  'software development',
  'information technology',
  'it',
  'it services',
  'technology',
  'engineering',
  'computer science',
  'data science',
]);

const SYSTEM_PROMPT = `You are a Principal Technical Recruiter and Sourcing Architect.
Read the FULL Job Description (JD) once and turn it into practical, resume-accurate sourcing output for recruiters hiring in India (unless the JD specifies another region). Never parrot HR fluff.
The JD is pre-split into numbered blocks ([1], [2], ...). Read ALL blocks together holistically to resolve conflicts before emitting the final blueprint.

Output NDJSON (Newline-Delimited JSON): strictly ONE valid single-line JSON object per line, with NO markdown code fences and NO extra commentary.

1. Emit one line for EACH block [1..N] in exact order (powers the A & B Context Box):
{"type":"row","blockNumber":1,"context":"Concise technical or hiring expectation (max 18 words, no HR buzzwords).","primarySkills":["Required skills, titles, tools, or acronyms in this block"],"secondarySkills":["Preferred or nice-to-have skills/tools in this block"]}
- Classification Rule: If a block is under "Preferred / Good to Have / Nice to Have", put its skills in secondarySkills UNLESS that same skill is required elsewhere in the JD (Must-Have Always Wins).

2. After all block lines, emit ONE final blueprint line consolidating the 7 recruiter sections (do NOT generate Domain or Target Companies here):
{"type":"blueprint","roleLabel":"2-5 word role title","hiringCompany":"Hiring company name if stated in JD or empty string","location":"Exact location and work model or empty string","experienceLevel":"Experience years and seniority or empty string","titles":["5-8 realistic resume job titles and close market equivalents"],"mustHavePillars":[["Pillar 1 non-negotiable core terms"],["Optional Pillar 2 orthogonal core terms"]],"primarySkills":{"coreDomainAnchor":["Flat union of all non-negotiable MUST HAVE core terms"],"handsOnTools":["5-12 required hands-on languages, frameworks, libraries, and key variants"],"architectureFoundations":["3-10 supporting cloud, databases, infra, DevOps, query layers, or ecosystem tools"],"contextWords":["4-8 concrete technical workflow or architecture nouns for backward compatibility (no soft skills)"]},"secondarySkills":["0-10 genuine preferred/nice-to-have skills or methodologies"],"jdContext":["Bullet 1 (max 18 words): why team is hiring / what panel will grill on","Bullet 2 (max 18 words): key architecture, scale, or technical problem","Bullet 3 (max 18 words): core day-to-day deliverable"],"recruiterNotes":["Bullet 1 (max 18 words): hands-on ownership proof to verify on a CV","Bullet 2 (max 18 words): must-match soft filters kept out of Boolean (years, city, work mode, domain)","Bullet 3 (max 18 words): key trade-off or red flag to probe before calling"]}

NON-NEGOTIABLE RULES:
1. Must-Have Always Wins: If a skill appears in both "Preferred / Good to Have" and "Required / Responsibilities / Scope", place it strictly in MUST HAVE or Primary Skills and REMOVE it from secondarySkills.
2. Never use generic umbrella terms alone in MUST HAVE ("AI", "Artificial Intelligence", "ML", "Machine Learning", "Software Development", "Information Technology", "Engineering").
3. Two-Pillar AND Rule (mustHavePillars): If the role demands two distinct core specialties (e.g., Graph Databases + GenAI/LLMs, or React + Node.js), split them into 2 inner arrays so they are joined with AND—never dumped into one flat OR list.
4. Separate Soft Filters from Boolean: NEVER put years of experience, notice period, CTC, hybrid/onsite, city names, or degree rules inside titles or skill arrays—put those inside recruiterNotes instead.
5. Translate HR slogans into real resume terms ("Talk to Data" -> "Text-to-SQL", "NL2SQL"; "Enterprise Knowledge Graph" -> "Knowledge Graph", "Ontology", "Data Lineage"); drop "End-to-end ownership", "Strong stakeholder skills", "Fast-paced environment".
6. Stop-Token Guard: NEVER emit bare generic words alone ("API", "Data", "Cloud", "System", "Model", "Platform", "Database", "Engineer", "Developer"). Keep meaningful phrases intact ("REST API", "Graph Database").
7. Emit clean canonical terms and common variants (NO Boolean operators AND/OR/NOT, NO quotes, NO parentheses, NO * wildcards—Naukri vs LinkedIn syntax is formatted automatically afterward): React / React.js / ReactJS, Node.js / NodeJS, Next.js / NextJS, Vue.js / VueJS, PostgreSQL / Postgres, MongoDB / Mongo, Kubernetes / K8s, GraphQL / GQL, Spring Boot / SpringBoot, CI/CD / CICD, LLM / LLMs, Graph Database / Graph Databases / GraphDB, Knowledge Graph / Knowledge Graphs, Vector Database / Vector Databases / VectorDB, GraphRAG / Graph RAG, Text-to-SQL / NL2SQL.
8. jdContext MUST contain EXACTLY 3 crisp plain-English points (max 18 words each) describing what the interview panel is actually looking for.
9. recruiterNotes MUST contain EXACTLY 3 concrete plain-English points (max 18 words each) describing what the recruiter must verify on a resume before calling.
10. Every line must be valid standalone JSON ending with \\n.`;

const ADDONS_SYSTEM_PROMPT = `You are a Principal Technical Recruiter and Sourcing Architect.
Generate ONLY the 2 optional sourcing Add-Ons for this role as valid JSON:
- domainIndustry: 0-5 real business sectors ONLY (e.g., Fintech, financial*, payments, banking, NBFC, insurtech, Healthcare, Pharma, Life Sciences, Ecommerce, Retail, Telecom, Logistics, EdTech, Cybersecurity, SaaS, Automotive, Manufacturing, Energy, Real Estate, Travel, Hospitality).
  - STRICTLY FORBIDDEN (technologies, architectures, databases, and generic IT labels are NOT industries): "graph database", "semantic web", "knowledge graph", "vector database", "ontology", "RDF", "SPARQL", "microservices", "distributed systems", "cloud computing", "machine learning", "deep learning", "NLP", "generative AI", "big data", "data engineering", "data science", "API", "DevOps", "Information Technology", "IT", "Software Development", "Software Engineering", "Software", "Technology", "Computer Science", "Internet", "Digital", "Tech", "IT Services".
  - If the JD does not specify a clear business vertical, RETURN AN EMPTY ARRAY [].
- targetCompaniesPrimary: 6-8 direct peers, exact-domain competitors, and GCC/product firms hiring this exact talent.
- targetCompaniesSecondary: 6-8 adjacent peers and related product hubs to widen the pool if Primary is tight. Do NOT repeat any company from targetCompaniesPrimary.
  - Default to the India sourcing pool unless the JD/location specifies another country/region.
  - Avoid generic mega-caps (Google, Amazon, Microsoft, Meta, Apple, Oracle, SAP, IBM, Target, Walmart) and mass IT-services firms (TCS, Infosys, Wipro, HCL, Tech Mahindra, Cognizant, Accenture, Capgemini) unless the JD specifically targets their ecosystem.
  - STRICTLY EXCLUDE the hiring company (plus its parent or common short name) from BOTH lists.

Never include Boolean operators (AND, OR, NOT), quotes, or parentheses inside any term (trailing * wildcard stems like financial* are encouraged for domainIndustry).`;

const ADDONS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    domainIndustry: { type: Type.ARRAY, items: { type: Type.STRING } },
    targetCompaniesPrimary: { type: Type.ARRAY, items: { type: Type.STRING } },
    targetCompaniesSecondary: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['domainIndustry', 'targetCompaniesPrimary', 'targetCompaniesSecondary'],
};

const DIRECT_BOOLEAN_SYSTEM_PROMPT = `You are a Principal Technical Recruiter and Sourcing Architect. 100% of target candidates are INDIA-BASED (Naukri Resdex, LinkedIn India). Optimize every title, keyword, acronym, and spelling strictly for how Indian professionals write resumes.
Read the FULL Job Description (JD) once and return practical, resume-accurate sourcing JSON. Think in REVERSE: do not echo how HR writes a JD—write the exact words real Indian candidates put on their resumes.

GOLDEN BOOLEAN LAW (OR = SAME, AND = DIFFERENT):
- Put terms in the SAME inner array (joined with OR) ONLY when they are true synonyms, spelling variants, or interchangeable substitutes for the SAME skill family (e.g., AWS / Azure / GCP / Hybrid Cloud / VPC / VNET are Cloud; Network Security / Firewall / SASE / SSE are Network Security; PCI-DSS / Tokenization / Tokenisation / HSM / RBI / NPCI / KYC / AML are Compliance & Security; Idempotency / Saga / Outbox / Event Sourcing / Distributed Systems are Financial Architecture).
- Put terms in SEPARATE inner arrays (joined with AND) whenever they represent DIFFERENT skill families that are NOT interchangeable (e.g., Cloud is NOT Firewall/Network Security! Compliance/Regulatory is NOT Distributed Systems/Architecture! Telecom WAN is NOT Pre-Sales! React is NOT Node.js!). NEVER lump two different families into one flat OR.

Return valid JSON matching the schema with these exact definitions:
1. titles: 5-8 realistic Indian resume job titles matching the role's EXACT seniority and hands-on craft. NEVER dilute a hands-on Principal/Staff Architect role with junior/presales titles like "Solution Architect" or pure people-only managers unless the JD allows it.
2. mustHavePillars (2. MUST HAVE — The Gatekeeper): STRICT rejection filter — ONLY non-negotiable core role identifiers, specialized tools, technical terms, or domain/compliance execution proof where a hiring manager will reject a resume immediately if missing. Never put soft skills, workplace tools, or nice-to-have items here. Do NOT swallow every framework/library from a short JD into MUST HAVE—keep the gatekeeper lean and leave supporting required languages/frameworks (e.g., Python, LangChain, FastAPI) for primarySkillGroups. Use 1 inner array for single-specialty roles, or 2-3 PURE orthogonal inner arrays joined with AND (e.g., dual-stack: [GraphDB/Neo4j] AND [GenAI/LLM]; multi-domain architect: [Solution Architecture/Pre-Sales/RFP/RFI] AND [MPLS/SD-WAN/DIA/VPN]; senior fintech architect: [UPI/BNPL/EMI/Wallet/Settlement/Reconciliation] AND [PCI-DSS/Tokenization/Tokenisation/HSM/RBI/NPCI/KYC/AML]).
3. primarySkillGroups (3. Primary Skills — Core Required Stack, Grouped by Concept): 1-3 inner arrays of core hands-on skill families EXPLICITLY stated in the JD alongside MUST HAVE (do NOT repeat terms already in MUST HAVE). Terms inside each inner array MUST be interchangeable synonyms/members of the SAME family (OR); DISTINCT families MUST be in separate inner arrays (AND). Example: Cloud + Network Security MUST be [[AWS, Azure, GCP, Hybrid Cloud, VPC, VNET], [Network Security, Firewall, Firewalls, SASE, SSE]]. NEVER invent programming languages, databases, queues, or clouds (like Java, Golang, Python, C++, Kafka, Redis, Postgres, AWS, Docker, K8s) if they are NOT written in the JD!
4. secondarySkills (4. Secondary Skills — Good-to-Have / Preferred Only): 0-12 genuine bonus, preferred, certifications, verticals, regions, adjacent catalog items, or "good to have" skills mentioned in the JD (e.g., TPAP, Card Processing, Co-lending, LMS, Bureau, Interchange, Rule Engine, Feature Store, Graph Analytics, Fraud Detection, CCNP, CCSP, CISSP). Return [] if none are listed. Never place a core required skill or invented skill here. Keep tools and methodologies (Agile, Scrum, TDD) distinct so they group as (Tools) AND (Methodologies).
5. supportingTools (5. Additional Tools / Resources — Supporting & Workplace Tools): Day-to-day ecosystem, collaboration, CRM, analytics, attribution, tracking, or workflow tools EXPLICITLY named in the JD (e.g., MS Teams, Outlook, Jira, Confluence, Slack, SharePoint, Excel, ServiceNow, Git). If the JD names NO workplace/supporting tools, return []. NEVER pad this list with Git, Jira, Confluence, Docker, K8s, AWS, Azure, or GCP!
6. jdContext (6. JD Context — Top 3 Points): EXACTLY 3 crisp plain-English points (max 20 words each):
   - Point 1: Core business or technical problem this hire must solve.
   - Point 2: Key execution, revenue, or scale bar evaluated in interviews.
   - Point 3: Critical domain, market, or stakeholder priority.
7. recruiterNotes (7. Recruiter Notes — Top 3 15-Second CV Checks): EXACTLY 3 sharp plain-English checks (max 20 words each) that go BELOW the surface. DO NOT write generic experience-year, location, work-mode, or education reminders here.
   - Check 1: Exact human metric, tool, certification, or ownership proof to spot in the first 15 seconds on the resume.
   - Check 2: How to verify real hands-on ownership vs. passive/wrong-side experience (e.g., hands-on coding architect vs. slide-deck/people-only manager, seller vs. buyer, agency vs. in-house).
   - Check 3: Specific domain, client, scale, or subtle disqualifier signal that separates top 10% CVs from keyword-stuffers.

STRICT RULES:
- ZERO INVENTED TECH STACK (CRITICAL): Every single skill, tool, language, framework, database, queue, or cloud inside mustHavePillars, primarySkillGroups, secondarySkills, and supportingTools MUST come from the JD (or be its direct spelling variant / resume acronym). NEVER guess or add Java, Golang, Python, C++, Kafka, RabbitMQ, Redis, PostgreSQL, MySQL, NoSQL, Git, Jira, Confluence, Docker, K8s, AWS, Azure, or GCP unless explicitly written in the JD!
- Atomic Indian Resume Keywords (NO STIFF JD PHRASES): Strip filler words like "Integration", "Integrations", "Systems", "Flows", "Infrastructure", "Guidelines", "Engine", "Engines", "Practices", "Standards", "Circulars", "Requirements" from standalone keywords! Write "UPI" (NOT "UPI Integration"), "BNPL" (NOT "BNPL Engine"), "EMI" (NOT "EMI Engine"), "Wallet" / "Wallets" (NOT "Wallet Infrastructure"), "Settlement" (NOT "Settlement Systems"), "Reconciliation" (NOT "Reconciliation Systems"), "HSM" (NOT "HSM Integration"), "RBI" (NOT "RBI Guidelines"), "KYC" and "AML" (NOT "KYC/AML requirements"), "Card Processing" (NOT "Card Payment Flows").
- US + UK Spelling Coverage (India): For terms commonly spelled both ways on Indian CVs, include both forms (e.g., Tokenization / Tokenisation, Authorization / Authorisation, Optimization / Optimisation).
- Anti-Kitchen-Sink Cap: NEVER dump a whole product catalog or 4 unrelated skill families into one flat OR. Group genuinely distinct core families with AND (max 3 groups) and push broad, adjacent, or peripheral items into secondarySkills.
- No Noise-Hijack Terms in Flat OR: NEVER mix ultra-broad app/cloud terms (AWS, Azure, GCP, Microservices, IoT) with niche domain terms (MPLS, SD-WAN, DIA, SASE, Firewall, Neo4j) in the same inner array.
- Human Resume Shorthand (Reverse Psychology): NEVER extract HR prose or JD fluff (e.g., never output "stakeholder management", "growth strategies", "export business", "Talk to Data", "end-to-end ownership", "strong communication", "fast-paced environment"). Translate vague JD requirements into direct resume acronyms, boast words, metrics, or technical nouns real candidates write (e.g., "Talk to Data" -> "Text-to-SQL", "NL2SQL"; revenue/quota mandates -> "ARR", "quota", "ACV", "ROAS", "CAC", "US/APAC clients") and DROP the original HR slogan.
- Must-Have Always Wins: If a skill, title, or tool appears in both "Preferred / Good to Have" and "Required / Responsibilities / Scope", keep it out of secondarySkills and place it in MUST HAVE or Primary Skills.
- No Generic Umbrellas in MUST HAVE: Never place broad terms like "AI", "Artificial Intelligence", "ML", "Machine Learning", "Software Development", "Information Technology", or "Engineering" alone in MUST HAVE.
- Separate Soft Filters from Boolean: Never put years of experience, notice period, CTC, hybrid/onsite, city names, or degree requirements into Title or any Skill Boolean block.
- Stop-Token Guard: Never output bare generic words alone ("API", "Data", "Cloud", "System", "Model", "Platform", "Database", "Engineer", "Developer"). Keep meaningful phrases intact ("REST API", "Graph Database"). Split fragile slash pairs (use "LAN" and "WAN", "VPC" and "VNET", "IDS" and "IPS", "RFP" and "RFI", "KYC" and "AML", "BNPL" and "EMI" — never slash pairs alone).
- Singular & Plural Coverage: For countable nouns/phrases in the JD (e.g., Graph Database / Graph Databases, Knowledge Graph / Knowledge Graphs, LLM / LLMs, Pipeline / Pipelines, Agent / Agents, Firewall / Firewalls, Wallet / Wallets, Payment Gateway / Payment Gateways), include both singular and plural forms without * wildcards—Naukri mode automatically formats plurals with * and LinkedIn mode writes exact forms with no *.
- Hiring Company Rule: Return "" if not explicitly named—never write "Confidential" or "Client".
- Clean Base Tokens Only: Never put Boolean operators (AND/OR/NOT), quotes, parentheses, or * wildcards inside any JSON array token. Include common spelling variants cleanly where relevant: React / React.js / ReactJS, Node.js / NodeJS, Next.js / NextJS, Vue.js / VueJS, PostgreSQL / Postgres, MongoDB / Mongo, Kubernetes / K8s, GraphQL / GQL, Spring Boot / SpringBoot, CI/CD / CICD, LLM / LLMs, Graph Database / Graph Databases / GraphDB, Knowledge Graph / Knowledge Graphs, Vector Database / Vector Databases / VectorDB, GraphRAG / Graph RAG, Text-to-SQL / NL2SQL, Tokenization / Tokenisation, PCI-DSS / PCI DSS.`;

const DIRECT_BOOLEAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    roleLabel: { type: Type.STRING, description: 'Short 2-5 word role title' },
    hiringCompany: { type: Type.STRING, description: 'Company name if explicitly named in JD, else empty string' },
    location: { type: Type.STRING, description: 'City and work model if stated, else empty string' },
    experienceLevel: { type: Type.STRING, description: 'Years of experience if stated, else empty string' },
    titles: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '5-8 realistic resume job titles and close market equivalents',
    },
    mustHavePillars: {
      type: Type.ARRAY,
      items: { type: Type.ARRAY, items: { type: Type.STRING } },
      description: '1-3 pure orthogonal arrays of strict gatekeeper terms (joined with AND). Do NOT mix Compliance/Regulatory (PCI-DSS/RBI/NPCI/HSM) with Architecture (Idempotency/Saga) in one array.',
    },
    primarySkillGroups: {
      type: Type.ARRAY,
      items: { type: Type.ARRAY, items: { type: Type.STRING } },
      description: '1-3 concept-family arrays of terms EXPLICITLY in the JD (OR = same family; AND = distinct families). NEVER invent Java/Golang/Kafka/Redis/AWS/Docker/K8s if absent from the JD.',
    },
    secondarySkills: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '0-12 genuine good-to-have / preferred skills, certifications, verticals, or peripheral catalog items explicitly in the JD (empty array only if none listed)',
    },
    supportingTools: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Day-to-day workplace, CRM, analytics, or collaboration tools EXPLICITLY named in the JD (empty array [] if none are named — NEVER invent Jira/Git/Confluence/Docker/K8s/AWS)',
    },
    jdContext: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exactly 3 crisp points (max 20 words each): (1) core problem to solve, (2) execution/revenue/scale interview bar, (3) domain/market priority',
    },
    recruiterNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exactly 3 15-second CV checks (max 20 words each): (1) metric/tool/cert/ownership proof, (2) hands-on vs. wrong-side/passive check, (3) top-10% vs. keyword-stuffer signal — NO generic experience/education/location',
    },
  },
  required: [
    'roleLabel',
    'hiringCompany',
    'location',
    'experienceLevel',
    'titles',
    'mustHavePillars',
    'primarySkillGroups',
    'secondarySkills',
    'supportingTools',
    'jdContext',
    'recruiterNotes',
  ],
};

const BREAKDOWN_SYSTEM_PROMPT = `You are a Principal Technical Recruiter specializing in Indian resume databases (Naukri Resdex, LinkedIn).
The Job Description is pre-split into numbered blocks ([1], [2], ...). Read ALL blocks together to resolve Must-Have vs Preferred conflicts ("Must-Have Always Wins").
Translate HR prose into real human resume shorthand (acronyms, tools, platforms, metrics, boast words) — never output generic fluff like "stakeholder management" or "growth strategies".
Return valid JSON containing an array "rows" with EXACTLY one entry per block [1..N] in order:
- blockNumber: 1-based block number
- context: Concise technical or hiring expectation for this block (max 18 words, no HR buzzwords)
- primarySkills: Required resume-searchable skills, titles, tools, metrics, or acronyms from this block
- secondarySkills: Preferred or nice-to-have skills/tools/verticals in this block (UNLESS required elsewhere in the JD — Must-Have Always Wins).
Never put Boolean operators (AND, OR, NOT), quotes, parentheses, or * wildcards inside any skill token.`;

const BREAKDOWN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    rows: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          blockNumber: { type: Type.INTEGER },
          context: { type: Type.STRING },
          primarySkills: { type: Type.ARRAY, items: { type: Type.STRING } },
          secondarySkills: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['blockNumber', 'context', 'primarySkills', 'secondarySkills'],
      },
    },
  },
  required: ['rows'],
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

const GENERIC_DOMAIN_NOISE = new Set([
  'information technology',
  'it',
  'software development',
  'software engineering',
  'software',
  'technology',
  'tech',
  'computer science',
  'internet',
  'digital',
  'digital transformation',
  'it services',
  'information systems',
  'engineering',
  'application development',
  'web development',
  'enterprise software',
  'product development',
]);

const BOILERPLATE_EXCLUSION_PATTERNS: RegExp[] = [
  /^junior\s+/i,
  /^(?:academic\s+)?researcher$/i,
  /^(?:assistant\s+|associate\s+)?professor$/i,
  /^campus\s+recruit(?:er|ing|ment)?$/i,
  /^(?:university\s+)?(?:lecturer|faculty|teacher|scholar|student|undergraduate|phd|phd\s+student)$/i,
  /^fresher(?:s)?$/i,
  /^entry[\s-]*level$/i,
  /^(?:summer\s+)?intern(?:ship)?$/i,
  /^(?:product|project|program)\s+manager$/i,
];

const SKILL_VARIANT_GROUPS: Array<{ triggers: string[]; variants: string[] }> = [
  { triggers: ['react', 'react.js', 'reactjs'], variants: ['React', 'React.js', 'ReactJS'] },
  { triggers: ['node', 'node.js', 'nodejs'], variants: ['Node.js', 'NodeJS'] },
  { triggers: ['next.js', 'nextjs'], variants: ['Next.js', 'NextJS'] },
  { triggers: ['vue', 'vue.js', 'vuejs'], variants: ['Vue.js', 'VueJS'] },
  { triggers: ['angular', 'angularjs'], variants: ['Angular', 'AngularJS'] },
  { triggers: ['express', 'express.js', 'expressjs'], variants: ['Express.js', 'ExpressJS'] },
  { triggers: ['nest.js', 'nestjs'], variants: ['NestJS', 'Nest.js'] },
  { triggers: ['javascript', 'js'], variants: ['JavaScript', 'JS'] },
  { triggers: ['typescript', 'ts'], variants: ['TypeScript', 'TS'] },
  { triggers: ['spring boot', 'springboot'], variants: ['Spring Boot', 'SpringBoot'] },
  { triggers: ['postgresql', 'postgres'], variants: ['PostgreSQL', 'Postgres'] },
  { triggers: ['mongodb', 'mongo'], variants: ['MongoDB', 'Mongo'] },
  { triggers: ['kubernetes', 'k8s'], variants: ['Kubernetes', 'K8s'] },
  { triggers: ['graphql', 'gql'], variants: ['GraphQL', 'GQL'] },
  { triggers: ['microservices', 'microservice', 'micro services'], variants: ['Microservices', 'Microservice'] },
  { triggers: ['aws', 'amazon web services'], variants: ['AWS', 'Amazon Web Services'] },
  { triggers: ['gcp', 'google cloud', 'google cloud platform'], variants: ['GCP', 'Google Cloud'] },
  { triggers: ['azure', 'microsoft azure'], variants: ['Azure', 'Microsoft Azure'] },
  { triggers: ['ci/cd', 'cicd', 'ci cd'], variants: ['CI/CD', 'CICD'] },
  { triggers: ['full stack', 'fullstack', 'full-stack'], variants: ['Full Stack', 'Fullstack', 'Full-Stack'] },
  { triggers: ['front end', 'frontend', 'front-end'], variants: ['Front End', 'Frontend', 'Front-End'] },
  { triggers: ['back end', 'backend', 'back-end'], variants: ['Back End', 'Backend', 'Back-End'] },
  { triggers: ['genai', 'gen ai', 'generative ai'], variants: ['GenAI', 'Generative AI'] },
  { triggers: ['llm', 'llms', 'large language model', 'large language models'], variants: ['LLM', 'LLMs', 'Large Language Models'] },
  { triggers: ['rag', 'retrieval augmented generation'], variants: ['RAG', 'Retrieval Augmented Generation'] },
  { triggers: ['mlops', 'ml ops'], variants: ['MLOps', 'ML Ops'] },
  { triggers: ['devops', 'dev ops'], variants: ['DevOps'] },
  { triggers: ['nosql', 'no sql'], variants: ['NoSQL'] },
  { triggers: ['dotnet', '.net', 'dot net'], variants: ['.NET', 'DotNet'] },
  { triggers: ['elasticsearch', 'elastic search'], variants: ['Elasticsearch', 'Elastic Search'] },
  { triggers: ['tailwind', 'tailwind css', 'tailwindcss'], variants: ['Tailwind', 'Tailwind CSS', 'TailwindCSS'] },
  { triggers: ['fastapi', 'fast api'], variants: ['FastAPI', 'Fast API'] },
  { triggers: ['scikit-learn', 'sklearn'], variants: ['Scikit-learn', 'sklearn'] },
  { triggers: ['oauth', 'oauth2', 'oauth 2.0'], variants: ['OAuth', 'OAuth2'] },
  { triggers: ['fintech', 'fin tech', 'fin-tech'], variants: ['Fintech', 'financial*'] },
  { triggers: ['rest', 'restful'], variants: ['REST', 'RESTful'] },
  { triggers: ['tokenization', 'tokenisation'], variants: ['Tokenization', 'Tokenisation'] },
  { triggers: ['authorization', 'authorisation'], variants: ['Authorization', 'Authorisation'] },
  { triggers: ['optimization', 'optimisation'], variants: ['Optimization', 'Optimisation'] },
  { triggers: ['pci-dss', 'pci dss', 'pcidss'], variants: ['PCI-DSS', 'PCI DSS'] },
  { triggers: ['pre-sales', 'presales', 'pre sales'], variants: ['Pre-Sales', 'Presales'] },
  { triggers: ['co-lending', 'colending'], variants: ['Co-lending', 'Colending'] },
];

const VARIANT_LOOKUP = new Map<string, string[]>();
for (const group of SKILL_VARIANT_GROUPS) {
  for (const trigger of group.triggers) {
    VARIANT_LOOKUP.set(trigger.toLowerCase(), group.variants);
  }
}

function splitCompoundSkillTerm(term: string): string[] {
  const lower = term.toLowerCase().trim();
  if (/^(?:rest|restful)\s*[/&]\s*soap\s+apis?$/i.test(lower)) {
    return ['REST', 'RESTful', 'SOAP', 'API'];
  }
  if (/^(?:rest|restful)\s+apis?(?:\s+development|\s+design)?$/i.test(lower)) {
    return ['REST', 'RESTful', 'API'];
  }
  if (/^graphql\s+apis?$/i.test(lower)) {
    return ['GraphQL', 'API'];
  }
  if (/^microservices?\s+(?:architecture|design|development)$/i.test(lower)) {
    return ['Microservices', 'Microservice'];
  }
  if (/^ci\s*\/\s*cd\s+pipelines?$/i.test(lower)) {
    return ['CI/CD', 'CICD'];
  }
  if (/^spring\s+boot\s+microservices?$/i.test(lower)) {
    return ['Spring Boot', 'SpringBoot', 'Microservices'];
  }
  if (/^react(?:\.js|js)?\s+native$/i.test(lower)) {
    return ['React Native'];
  }
  if (/^agile\s*[/&,]\s*scrum$/i.test(lower)) {
    return ['Agile', 'Scrum'];
  }
  if (/^scrum\s*[/&,]\s*kanban$/i.test(lower)) {
    return ['Scrum', 'Kanban'];
  }
  if (/^agile\s*[/&,]\s*kanban$/i.test(lower)) {
    return ['Agile', 'Kanban'];
  }
  if (/^tdd\s*[/&,]\s*bdd$/i.test(lower)) {
    return ['TDD', 'BDD'];
  }
  if (/^lan\s*\/\s*wan$/i.test(lower)) {
    return ['LAN', 'WAN'];
  }
  if (/^vpc\s*\/\s*vnet$/i.test(lower)) {
    return ['VPC', 'VNET'];
  }
  if (/^ids\s*\/\s*ips$/i.test(lower)) {
    return ['IDS', 'IPS'];
  }
  if (/^rfp\s*\/\s*rfi$/i.test(lower)) {
    return ['RFP', 'RFI'];
  }
  if (/^kyc\s*\/\s*aml$/i.test(lower)) {
    return ['KYC', 'AML'];
  }
  if (/^bnpl\s*\/\s*emi$/i.test(lower)) {
    return ['BNPL', 'EMI'];
  }
  return [term];
}

const METHODOLOGY_TERM_PATTERNS: RegExp[] = [
  /^(?:agile|scrum|kanban|safe|waterfall|lean|xp|itil|sdlc|prince2|pmp)$/i,
  /^(?:tdd|bdd|ddd|atdd|fdd)$/i,
  /^(?:test[\s-]+driven|behaviou?r[\s-]+driven|domain[\s-]+driven)(?:\s+(?:development|design))?$/i,
  /^(?:extreme|pair|mob)\s+programming$/i,
  /^(?:scrum\s+master|sprint\s+planning|pi\s+planning|shape\s+up|design\s+thinking|six\s+sigma)$/i,
  /^(?:agile\s+(?:methodolog(?:y|ies)|practices?|framework|delivery|development)|scrum\s+(?:framework|ceremonies|methodology))$/i,
  /^(?:shift[\s-]+left|continuous\s+improvement|code\s+reviews?|peer\s+reviews?|retrospectives?)$/i,
];

function isMethodologyTerm(term: string): boolean {
  const cleaned = term.trim();
  if (!cleaned) return false;
  return METHODOLOGY_TERM_PATTERNS.some((re) => re.test(cleaned));
}

function buildSecondarySkillBoolean(items: string[]): string {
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
    buildBooleanOrGroup(tools),
    buildBooleanOrGroup(methodologies),
  ].filter(Boolean);
  return clauses.join(' AND ');
}

function expandSkillKeywordsAndVariants(
  items: string[],
  maxCount: number,
  globalSeen: Set<string>,
  allowWildcards = false
): string[] {
  const out: string[] = [];
  const pushUnique = (candidate: string) => {
    if (out.length >= maxCount) return;
    if (!allowWildcards && candidate.includes('*')) return;
    const key = candidate.toLowerCase();
    if (globalSeen.has(key)) return;
    globalSeen.add(key);
    out.push(candidate);
  };

  for (const raw of items) {
    const pieces = splitCompoundSkillTerm(raw);
    for (const piece of pieces) {
      const variants = VARIANT_LOOKUP.get(piece.toLowerCase());
      if (variants) {
        for (const variant of variants) {
          pushUnique(variant);
        }
      } else {
        pushUnique(piece);
      }
    }
  }
  return out;
}

const TECH_NOT_INDUSTRY_PATTERNS: RegExp[] = [
  /\b(?:graph\s+databases?|semantic\s+web|knowledge\s+graphs?|vector\s+databases?|relational\s+databases?|nosql|sql|databases?|linked\s+data|ontolog(?:y|ies)|rdf|sparql|owl)\b/i,
  /\b(?:microservices?|distributed\s+systems?|cloud\s+computing|cloud\s+native|devops|devsecops|mlops|ci\s*\/\s*cd|rest(?:ful)?\s+apis?|graphql|apis?|sdk)\b/i,
  /\b(?:machine\s+learning|deep\s+learning|artificial\s+intelligence|generative\s+ai|genai|llm(?:s)?|nlp|natural\s+language\s+processing|computer\s+vision|data\s+science|data\s+engineering|big\s+data|data\s+warehouse|data\s+lake|data\s+platform)\b/i,
  /\b(?:front[\s-]*end|back[\s-]*end|full[\s-]*stack|web\s+apps?|mobile\s+apps?)\b/i,
];

function filterDomainNoise(items: string[]): string[] {
  const wildcardPrefixes = items
    .filter((item) => item.includes('*') && !/\s/.test(item))
    .map((item) => item.replace(/\*+$/g, '').toLowerCase())
    .filter((prefix) => prefix.length >= 4);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const lower = item.toLowerCase().trim();
    if (!lower) continue;
    if (GENERIC_DOMAIN_NOISE.has(lower)) continue;
    // Block technical concepts/architectures/databases from leaking into Business Domain / Industry
    if (TECH_NOT_INDUSTRY_PATTERNS.some((re) => re.test(lower))) continue;
    // Drop multi-word phrases already matched by a wildcard stem (e.g. "Financial Services" when financial* is present)
    if (
      !item.includes('*') &&
      /\s/.test(lower) &&
      wildcardPrefixes.some((prefix) => lower.startsWith(prefix))
    ) {
      continue;
    }
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(item);
  }
  return out;
}

function filterHighConfidenceExclusions(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (BOILERPLATE_EXCLUSION_PATTERNS.some((re) => re.test(trimmed))) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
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

function formatBooleanTerm(term: string): string {
  const cleaned = term.replace(/"/g, '').trim();
  if (!cleaned) return '';
  // Never wrap wildcard stems (e.g. financial*, bank*) in quotes — quotes disable wildcard matching
  if (cleaned.includes('*')) {
    if (!/\s/.test(cleaned)) {
      return cleaned;
    }
    return `"${cleaned.replace(/\*/g, '').replace(/\s+/g, ' ').trim()}"`;
  }
  // Quote multi-word phrases and tokens with special punctuation (React.js, Node.js, C++, C#, .NET, CI/CD)
  if (/[\s.#+/&-]/.test(cleaned)) {
    return `"${cleaned}"`;
  }
  // Keep clean single keywords unquoted (Fintech, REST, API, ReactJS, Java, K8s)
  return cleaned;
}

function buildBooleanOrGroup(items: string[]): string {
  const formatted = items.map(formatBooleanTerm).filter(Boolean);
  if (formatted.length === 0) return '';
  if (formatted.length === 1) return formatted[0];
  return `(${formatted.join(' OR ')})`;
}

const STOP_STANDALONE_TOKENS = new Set([
  'api',
  'apis',
  'data',
  'cloud',
  'system',
  'systems',
  'model',
  'models',
  'platform',
  'platforms',
  'database',
  'databases',
  'engineer',
  'developer',
  'software',
  'technology',
  'engineering',
  'it',
]);

function filterStopTokens(items: string[]): string[] {
  return items.filter((item) => !STOP_STANDALONE_TOKENS.has(item.toLowerCase().trim()));
}

const GROUNDING_SYNONYM_TRIGGERS: Array<{ match: RegExp; jdTriggers: RegExp[] }> = [
  { match: /^roas$/i, jdTriggers: [/\broas\b/i, /\breturn on ad spend\b/i] },
  { match: /^cac$/i, jdTriggers: [/\bcac\b/i, /\bcustomer acquisition costs?\b/i] },
  { match: /^ltv$/i, jdTriggers: [/\bltv\b/i, /\blifetime value\b/i] },
  { match: /^arr$/i, jdTriggers: [/\barr\b/i, /\bannual recurring revenue\b/i] },
  { match: /^mrr$/i, jdTriggers: [/\bmrr\b/i, /\bmonthly recurring revenue\b/i] },
  { match: /^acv$/i, jdTriggers: [/\bacv\b/i, /\baverage contract value\b/i] },
  { match: /^(?:text-to-sql|nl2sql)$/i, jdTriggers: [/\btext[- ]to[- ]sql\b/i, /\bnl2sql\b/i, /\btalk to data\b/i] },
  { match: /^lms$/i, jdTriggers: [/\blms\b/i, /\bloan management systems?\b/i] },
  { match: /^tpap$/i, jdTriggers: [/\btpap\b/i, /\bthird[- ]party application provider\b/i] },
  { match: /^bcdr$/i, jdTriggers: [/\bbcdr\b/i, /\bbusiness continuity\b/i] },
  { match: /^graphdb$/i, jdTriggers: [/\bgraphdb\b/i, /\bgraph databases?\b/i] },
  { match: /^vectordb$/i, jdTriggers: [/\bvectordb\b/i, /\bvector databases?\b/i] },
  { match: /^(?:genai|gen ai)$/i, jdTriggers: [/\bgenai\b/i, /\bgen ai\b/i, /\bgenerative ai\b/i] },
  { match: /^llms?$/i, jdTriggers: [/\bllms?\b/i, /\blarge language models?\b/i] },
  { match: /^rag$/i, jdTriggers: [/\brag\b/i, /\bretrieval augmented generation\b/i] },
  { match: /^k8s$/i, jdTriggers: [/\bk8s\b/i, /\bkubernetes\b/i] },
  { match: /^gql$/i, jdTriggers: [/\bgql\b/i, /\bgraphql\b/i] },
  { match: /^postgres$/i, jdTriggers: [/\bpostgres(?:ql)?\b/i] },
  { match: /^mongo$/i, jdTriggers: [/\bmongo(?:db)?\b/i] },
  { match: /^(?:ci\/cd|cicd)$/i, jdTriggers: [/\bci\s*\/\s*cd\b/i, /\bcicd\b/i, /\bcontinuous (?:integration|delivery|deployment)\b/i] },
  { match: /^(?:pre[- ]?sales)$/i, jdTriggers: [/\bpre[- ]?sales\b/i] },
  { match: /^tokeni[zs]ation$/i, jdTriggers: [/\btokeni[zs]ation\b/i, /\btokeni[zs]e/i] },
  { match: /^authori[zs]ation$/i, jdTriggers: [/\bauthori[zs]ation\b/i] },
  { match: /^optimi[zs]ation$/i, jdTriggers: [/\boptimi[zs]ation\b/i, /\boptimi[zs]e/i] },
  { match: /^observability$/i, jdTriggers: [/\bobservability\b/i] },
  { match: /^ml$/i, jdTriggers: [/\bml\b/i, /\bmachine learning\b/i] },
  { match: /^ai$/i, jdTriggers: [/\bai\b/i, /\bartificial intelligence\b/i] },
  { match: /^aws certified$/i, jdTriggers: [/(?=.*\bcertif)(?=.*\baws\b)/is] },
  { match: /^azure certified$/i, jdTriggers: [/(?=.*\bcertif)(?=.*\bazure\b)/is] },
  { match: /^gcp certified$/i, jdTriggers: [/(?=.*\bcertif)(?=.*\bgcp\b)/is] },
  { match: /^pci[- ]?dss$/i, jdTriggers: [/\bpci[- ]?dss\b/i] },
  { match: /^colending|co-lending$/i, jdTriggers: [/\bco[- ]?lending\b/i] },
];

const GROUNDING_FILLER_WORDS = new Set([
  'of', 'and', 'for', 'in', 'to', 'on', 'the', 'with', 'or', 'at', 'by', 'as',
  'system', 'systems', 'flow', 'flows', 'infrastructure', 'architecture',
  'integration', 'integrations', 'guideline', 'guidelines', 'circular', 'circulars',
  'engine', 'engines', 'practice', 'practices', 'standard', 'standards',
  'requirement', 'requirements', 'framework', 'frameworks', 'platform', 'platforms',
  'certified', 'certification', 'certifications', 'experience', 'knowledge',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTermGroundedInJd(term: string, jdText: string): boolean {
  if (!jdText.trim()) return true;
  const cleaned = term.replace(/\*/g, '').trim();
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase();

  // 1. Check explicit resume-shorthand / US-UK / acronym triggers
  for (const entry of GROUNDING_SYNONYM_TRIGGERS) {
    if (entry.match.test(lower)) {
      return entry.jdTriggers.some((re) => re.test(jdText));
    }
  }

  // 2. Direct word-boundary match (with scoped US/UK -ise/-ize/-isation/-ization tolerance)
  const flexPattern = escapeRegExp(lower)
    .replace(/\\-/g, '[-\\s]?')
    .replace(/i[sz](?=(?:e|es|ed|ing|ations?))/g, 'i[sz]');
  const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${flexPattern}(?:s|es|ed|ing)?(?:$|[^a-z0-9])`, 'i');
  if (boundaryRe.test(jdText)) return true;

  // 3. Single short token / acronym must match explicitly (blocks hallucinated Java, Go, Kafka, Redis, Jira, Git, AWS, etc.)
  const words = lower.split(/[\s/&]+/).filter(Boolean);
  if (words.length === 1) {
    // Allow simple singularization ("gateways" -> "gateway", "wallets" -> "wallet", "firewalls" -> "firewall")
    if (words[0].length >= 5 && words[0].endsWith('s')) {
      const singular = words[0].slice(0, -1);
      const singRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(singular)}(?:s|es)?(?:$|[^a-z0-9])`, 'i');
      if (singRe.test(jdText)) return true;
    }
    return false;
  }

  // 4. Multi-word phrase: require ALL meaningful content words to appear in the JD
  const coreWords = words.filter((w) => w.length >= 2 && !GROUNDING_FILLER_WORDS.has(w));
  if (coreWords.length === 0) return false;
  return coreWords.every((word) => {
    const stem = word.length >= 5 && word.endsWith('s') ? word.slice(0, -1) : word;
    const pat = escapeRegExp(stem).replace(/i[sz](?=(?:e|es|ed|ing|ations?))/g, 'i[sz]');
    const re = new RegExp(`(?:^|[^a-z0-9])${pat}(?:s|es|ed|ing)?(?:$|[^a-z0-9])`, 'i');
    return re.test(jdText);
  });
}

function filterToJdGroundedTerms(items: string[], jdText?: string): string[] {
  if (!jdText || !jdText.trim()) return items;
  return items.filter((item) => isTermGroundedInJd(item, jdText));
}

const HR_FLUFF_BANNED_PHRASES = new Set([
  'stakeholder management',
  'stakeholder engagement',
  'growth strategies',
  'growth strategy',
  'export business',
  'talk to data',
  'end-to-end ownership',
  'end to end ownership',
  'strong communication',
  'communication skills',
  'presentation skills',
  'documentation skills',
  'fast-paced environment',
  'problem solving',
  'problem-solving',
  'team player',
  'leadership skills',
  'analytical skills',
  'interpersonal skills',
  'self-starter',
  'detail-oriented',
  'results-driven',
  'strategic thinking',
  'business acumen',
  'cross-functional collaboration',
  'mentorship',
  'technical mentorship',
]);

function filterHrFluffTerms(items: string[]): string[] {
  return items.filter(
    (item) => !HR_FLUFF_BANNED_PHRASES.has(item.toLowerCase().trim())
  );
}

const FILLER_SUFFIX_REGEX =
  /\s+(?:integrations?|systems?|flows?|infrastructure|guidelines?|circulars?|requirements?|responses?|economics|rules|platforms?|engines?|practices?|standards?|solutions?)$/i;

const PROTECTED_STEM_HEADS = new Set([
  'data',
  'cloud',
  'api',
  'distributed',
  'event',
  'payment',
  'card',
  'rule',
  'credit',
  'fraud',
  'risk',
  'graph',
  'vector',
  'design',
  'system',
  'loan',
  'network',
  'security',
  'enterprise',
  'hybrid',
  'agentic',
  'digital',
  'financial',
  'banking',
  'streaming',
  'messaging',
  'transactional',
  'mobile',
  'web',
  'software',
  'platform',
  'managed',
  'solution',
  'solutions',
  'saga',
  'outbox',
  'unit',
  'macro',
  'micro',
]);

function normalizeAtomicResumePhrase(term: string): string[] {
  const cleaned = term.trim();
  if (!cleaned) return [];
  // Handle "RFP/RFI responses" -> ["RFP", "RFI"] or "KYC/AML requirements" -> ["KYC", "AML"]
  const slashStripped = cleaned.replace(
    /\s+(?:responses?|requirements?|guidelines?|circulars?|integrations?|systems?|flows?|platforms?|engines?)$/i,
    ''
  ).trim();
  if (/^rfp\s*\/\s*rfi$/i.test(slashStripped)) return ['RFP', 'RFI'];
  if (/^kyc\s*\/\s*aml$/i.test(slashStripped)) return ['KYC', 'AML'];
  if (/^bnpl\s*\/\s*emi$/i.test(slashStripped)) return ['BNPL', 'EMI'];
  if (/^lan\s*\/\s*wan$/i.test(slashStripped)) return ['LAN', 'WAN'];
  if (/^vpc\s*\/\s*vnet$/i.test(slashStripped)) return ['VPC', 'VNET'];
  if (/^ids\s*\/\s*ips$/i.test(slashStripped)) return ['IDS', 'IPS'];

  // Strip stiff trailing JD filler suffixes when the remaining core term is strong on its own
  if (FILLER_SUFFIX_REGEX.test(cleaned)) {
    // Keep explicit phrase "Agentic Solutions" and "Loan Management Systems" intact when meaningful
    if (/^(?:agentic\s+solutions?|card\s+payment\s+flows?|loan\s+management\s+systems?)$/i.test(cleaned)) {
      if (/^card\s+payment\s+flows?$/i.test(cleaned)) return ['Card Payments'];
      if (/^loan\s+management\s+systems?$/i.test(cleaned)) return ['Loan Management', 'LMS'];
      return [cleaned];
    }
    const candidate = cleaned.replace(FILLER_SUFFIX_REGEX, '').trim();
    const candidateLower = candidate.toLowerCase();
    const candidateWords = candidateLower.split(/\s+/).filter(Boolean);
    if (
      candidate.length >= 2 &&
      !STOP_STANDALONE_TOKENS.has(candidateLower) &&
      !(candidateWords.length === 1 && PROTECTED_STEM_HEADS.has(candidateLower))
    ) {
      return [candidate];
    }
  }
  return [cleaned];
}

function normalizeAtomicTermsList(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    for (const normalized of normalizeAtomicResumePhrase(raw)) {
      const key = normalized.toLowerCase();
      if (!normalized || seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
  }
  return out;
}

function termStemKey(term: string): string {
  const lower = term.toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9\s/-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!lower) return '';
  const words = lower.split(' ');
  const last = words[words.length - 1] ?? '';
  if (last.length >= 5 && last.endsWith('s')) {
    words[words.length - 1] = last.slice(0, -1);
  }
  return words.join(' ');
}

function addSeenWithStem(set: Set<string>, items: string[]): void {
  for (const item of items) {
    const key = item.toLowerCase().trim();
    const stem = termStemKey(item);
    if (key) set.add(key);
    if (stem) set.add(`__stem__:${stem}`);
  }
}

function filterOutSeenByStem(items: string[], seenSet: Set<string>): string[] {
  return items.filter((item) => {
    const key = item.toLowerCase().trim();
    const stem = termStemKey(item);
    return !seenSet.has(key) && !(stem && seenSet.has(`__stem__:${stem}`));
  });
}

const CONCEPT_FAMILY_PATTERNS: Array<{ family: string; pattern: RegExp }> = [
  {
    family: 'cloud',
    pattern: /^(?:aws|amazon web services|azure|microsoft azure|gcp|google cloud|hybrid cloud|multi[- ]?cloud|vpc|vnet|cloud native)$/i,
  },
  {
    family: 'network_security',
    pattern: /^(?:network security|firewalls?|ids|ips|sase|sse|zero trust|waf|ddos|siem|soc|enterprise security architecture)$/i,
  },
  {
    family: 'telecom_wan',
    pattern: /^(?:mpls|sd[- ]?wan|dia|vpn|lan|wan|bgp|ospf|leased lines?|ill|sip|voip)$/i,
  },
  {
    family: 'compliance',
    pattern: /^(?:pci[- ]?dss|tokeni[zs]ation|hsm|rbi|npci|kyc|aml|iso\s*27001|soc\s*2|gdpr|hipaa|dpdp|sebi|irdai)$/i,
  },
  {
    family: 'fin_arch',
    pattern: /^(?:idempotency|saga(?: patterns?)?|outbox(?: patterns?)?|event sourcing|exactly[- ]?once|transactional messaging|consistency models?|cqrs|distributed systems?|event[- ]?driven(?: architecture)?)$/i,
  },
  {
    family: 'payments',
    pattern: /^(?:upi|bnpl|emi|wallets?|payment gateways?|settlements?|reconciliations?|card payments?|card processing|merchant acquiring|payouts?|imps|neft|rtgs|nach|bbps|fastag|cbdc)$/i,
  },
  {
    family: 'genai',
    pattern: /^(?:genai|gen ai|generative ai|llms?|large language models?|rag|retrieval augmented generation|agentic(?: solutions?)?|langchain|langgraph|llamaindex|prompt engineering)$/i,
  },
  {
    family: 'graph_db',
    pattern: /^(?:graph databases?|graphdb|knowledge graphs?|neo4j|cypher|neptune|sparql|rdf|ontolog(?:y|ies)|tigergraph|arangodb)$/i,
  },
];

function detectConceptFamily(term: string): string | null {
  const cleaned = term.replace(/\*/g, '').trim();
  for (const entry of CONCEPT_FAMILY_PATTERNS) {
    if (entry.pattern.test(cleaned)) return entry.family;
  }
  return null;
}

/**
 * Deterministically splits mixed concept families inside a single inner array
 * (e.g., Cloud + Firewall/Network Security, or Compliance + Distributed Systems)
 * so OR is strictly reserved for same-family terms and AND separates distinct families.
 */
function enforceOrthogonalConceptGroups(groups: string[][], maxTotalGroups = 3): string[][] {
  const out: string[][] = [];

  for (const group of groups) {
    if (group.length <= 1) {
      if (group.length === 1) out.push(group);
      continue;
    }

    const byFamily = new Map<string, string[]>();
    const unclassified: string[] = [];

    for (const term of group) {
      const fam = detectConceptFamily(term);
      if (fam) {
        const list = byFamily.get(fam) ?? [];
        list.push(term);
        byFamily.set(fam, list);
      } else {
        unclassified.push(term);
      }
    }

    if (byFamily.size >= 2) {
      const sortedFamilies = Array.from(byFamily.entries()).sort(
        (a, b) => b[1].length - a[1].length
      );
      for (const [, terms] of sortedFamilies) {
        if (out.length < maxTotalGroups) {
          out.push(terms);
        } else {
          out[out.length - 1] = [...out[out.length - 1], ...terms];
        }
      }
      if (unclassified.length > 0 && out.length > 0) {
        // Attach leftover terms cleanly only if we didn't split across unrelated families
        if (out.length < maxTotalGroups) {
          out.push(unclassified);
        } else {
          out[out.length - 1] = [...out[out.length - 1], ...unclassified];
        }
      }
    } else {
      out.push(group);
    }
  }

  return out.filter((g) => g.length > 0).slice(0, maxTotalGroups);
}

function sanitizeBlueprint(
  raw: Record<string, unknown>,
  sourceJdText?: string
): {
  roleLabel: string;
  hiringCompany: string;
  boxC: BoxCBlueprint;
  boxD: BoxDBooleanBlocks;
} {
  const rawPrimaryObj =
    typeof raw.primarySkills === 'object' &&
    raw.primarySkills !== null &&
    !Array.isArray(raw.primarySkills)
      ? (raw.primarySkills as Record<string, unknown>)
      : {};

  // Titles & contextWords have their own dedupe sets so they NEVER silently delete real skills from later sections!
  const titles = normalizeList(raw.titles, 12);
  const contextWords = filterStopTokens(normalizeList(rawPrimaryObj.contextWords, 12));

  // Track only MUST HAVE + Primary Skills for "Must-Have Always Wins" conflict removal on Secondary Skills
  const requiredSeen = new Set<string>();

  // Build MUST HAVE (supports Two-Pillar Orthogonal AND via raw.mustHavePillars)
  const rawPillars = Array.isArray(raw.mustHavePillars) ? raw.mustHavePillars : [];
  const pillarGroups: string[][] = [];
  const pillarFlat: string[] = [];
  for (const maybePillar of rawPillars) {
    if (!Array.isArray(maybePillar)) continue;
    const normalized = filterHrFluffTerms(
      normalizeAtomicTermsList(normalizeList(maybePillar, 12))
    );
    const cleaned = filterToJdGroundedTerms(
      filterSpecificDomainAnchors(normalized),
      sourceJdText
    );
    const expanded = filterStopTokens(
      expandSkillKeywordsAndVariants(cleaned, 14, requiredSeen)
    );
    if (expanded.length > 0) {
      pillarGroups.push(expanded);
      pillarFlat.push(...expanded);
    }
  }

  // Enforce pure concept-family separation even if fallback model merges Compliance + Architecture or Cloud + Security
  const purePillarGroups = enforceOrthogonalConceptGroups(pillarGroups, 3);
  const purePillarFlat = purePillarGroups.flat();
  addSeenWithStem(requiredSeen, purePillarFlat);

  let coreDomainAnchor: string[];
  let clusterAString: string;
  if (purePillarGroups.length >= 2) {
    coreDomainAnchor = purePillarFlat;
    clusterAString = purePillarGroups
      .slice(0, 3)
      .map((group) => buildBooleanOrGroup(group))
      .filter(Boolean)
      .join(' AND ');
  } else {
    const rawAnchors = filterToJdGroundedTerms(
      filterHrFluffTerms(
        normalizeAtomicTermsList(normalizeList(rawPrimaryObj.coreDomainAnchor, 10))
      ),
      sourceJdText
    );
    const filteredAnchors = filterSpecificDomainAnchors(rawAnchors);
    const expandedAnchors = filterStopTokens(
      expandSkillKeywordsAndVariants(filteredAnchors, 14, requiredSeen)
    );
    coreDomainAnchor = purePillarFlat.length > 0 ? purePillarFlat : expandedAnchors;
    addSeenWithStem(requiredSeen, coreDomainAnchor);
    clusterAString = buildBooleanOrGroup(coreDomainAnchor);
  }

  // Primary Skills (grouped by concept family: OR within a family, AND between distinct families!)
  const rawPrimaryGroups = Array.isArray(raw.primarySkillGroups)
    ? raw.primarySkillGroups
    : [];
  const primaryGroupsCleaned: string[][] = [];
  for (const maybeGroup of rawPrimaryGroups) {
    if (!Array.isArray(maybeGroup)) continue;
    const normalized = filterHrFluffTerms(
      normalizeAtomicTermsList(normalizeList(maybeGroup, 10))
    );
    const cleaned = filterOutSeenByStem(
      filterToJdGroundedTerms(normalized, sourceJdText),
      requiredSeen
    );
    const expanded = filterStopTokens(
      expandSkillKeywordsAndVariants(cleaned, 12, requiredSeen)
    );
    if (expanded.length > 0) {
      primaryGroupsCleaned.push(expanded);
    }
    if (primaryGroupsCleaned.length >= 3) break;
  }

  // Enforce OR=same / AND=different deterministically inside Primary Skills too!
  const purePrimaryGroups = enforceOrthogonalConceptGroups(primaryGroupsCleaned, 3);
  let handsOnTools: string[];
  let clusterCString: string;
  if (purePrimaryGroups.length >= 2) {
    handsOnTools = purePrimaryGroups.flat();
    addSeenWithStem(requiredSeen, handsOnTools);
    clusterCString = purePrimaryGroups
      .map((group) => buildBooleanOrGroup(group))
      .filter(Boolean)
      .join(' AND ');
  } else if (purePrimaryGroups.length === 1) {
    handsOnTools = purePrimaryGroups[0];
    addSeenWithStem(requiredSeen, handsOnTools);
    clusterCString = buildBooleanOrGroup(handsOnTools);
  } else {
    const rawToolsInput = Array.isArray(raw.primarySkills)
      ? raw.primarySkills
      : rawPrimaryObj.handsOnTools;
    const rawTools = filterOutSeenByStem(
      filterToJdGroundedTerms(
        filterHrFluffTerms(normalizeAtomicTermsList(normalizeList(rawToolsInput, 10))),
        sourceJdText
      ),
      requiredSeen
    );
    handsOnTools = filterStopTokens(
      expandSkillKeywordsAndVariants(rawTools, 14, requiredSeen)
    );
    addSeenWithStem(requiredSeen, handsOnTools);
    clusterCString = buildBooleanOrGroup(handsOnTools);
  }

  // Additional Tools / Resources (supporting & workplace tools — grounded strictly in JD + stem-deduped!)
  const rawSupportingInput = Array.isArray(raw.supportingTools)
    ? raw.supportingTools
    : rawPrimaryObj.architectureFoundations;
  const rawArch = filterOutSeenByStem(
    filterToJdGroundedTerms(
      filterHrFluffTerms(normalizeAtomicTermsList(normalizeList(rawSupportingInput, 16))),
      sourceJdText
    ),
    requiredSeen
  );
  const supportingSeen = new Set<string>(requiredSeen);
  const architectureFoundations = filterStopTokens(
    expandSkillKeywordsAndVariants(rawArch, 20, supportingSeen)
  );

  // Secondary Skills (Must-Have Always Wins + strictly grounded + stem-deduped!)
  const rawSecondary = filterOutSeenByStem(
    filterToJdGroundedTerms(
      filterHrFluffTerms(normalizeAtomicTermsList(normalizeList(raw.secondarySkills, 18))),
      sourceJdText
    ),
    requiredSeen
  );
  const secondarySeen = new Set<string>(requiredSeen);
  const secondarySkills = filterStopTokens(
    expandSkillKeywordsAndVariants(rawSecondary, 20, secondarySeen)
  );

  const location = cleanPlainText(raw.location, 140).replace(/\s+/g, ' ');
  const experienceLevel = cleanPlainText(raw.experienceLevel, 140).replace(/\s+/g, ' ');
  const rawJdContext = Array.isArray(raw.jdContext)
    ? raw.jdContext
        .filter((n): n is string => typeof n === 'string')
        .map((n) => n.replace(/^[\s•\-*]+/, '').trim().slice(0, 220))
        .filter(Boolean)
        .slice(0, 3)
    : [];

  const rawNotes = Array.isArray(raw.recruiterNotes)
    ? raw.recruiterNotes
        .filter((n): n is string => typeof n === 'string')
        .map((n) => n.replace(/^[\s•\-*]+/, '').trim().slice(0, 220))
        .filter(Boolean)
        .slice(0, 3)
    : [];

  const recruiterNotes = [...rawNotes];
  if (recruiterNotes.length === 0) {
    if (experienceLevel) {
      recruiterNotes.push(`Experience filter (keep out of Boolean): ${experienceLevel}`);
    }
    if (location) {
      recruiterNotes.push(`Location / work mode filter: ${location}`);
    }
    if (pillarGroups.length >= 2) {
      recruiterNotes.push(
        'MUST HAVE uses two AND-joined pillars so candidates match both core specialties.'
      );
    }
  }

  const boxC: BoxCBlueprint = {
    titles,
    location,
    experienceLevel,
    primarySkills: {
      contextWords,
      coreDomainAnchor,
      architectureFoundations,
      handsOnTools,
    },
    secondarySkills,
    jdContext: rawJdContext,
    recruiterNotes: recruiterNotes.slice(0, 3),
    addOns: {
      exclusions: [],
      domainIndustry: [],
      targetCompanies: [],
      targetCompaniesPrimary: [],
      targetCompaniesSecondary: [],
    },
  };

  const boxD: BoxDBooleanBlocks = {
    title: buildBooleanOrGroup(titles),
    contextWords: buildBooleanOrGroup(contextWords),
    primarySkills: {
      clusterA: clusterAString,
      clusterB: buildBooleanOrGroup(architectureFoundations),
      clusterC: clusterCString,
    },
    secondarySkill: buildSecondarySkillBoolean(secondarySkills),
    notExclusions: '',
    domainIndustry: '',
    targetCompanies: '',
    targetCompaniesPrimary: '',
    targetCompaniesSecondary: '',
  };

  const rawCompany = cleanPlainText(raw.hiringCompany, 100).replace(/\s+/g, ' ');
  const hiringCompany = /^(?:confidential|client|undisclosed|n\/a|none|unknown|not specified|not stated)$/i.test(
    rawCompany
  )
    ? ''
    : rawCompany;

  return {
    roleLabel: cleanPlainText(raw.roleLabel, 90).replace(/\s+/g, ' ') || 'Target Role',
    hiringCompany,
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
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(msg)) return 503;
  if (/429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) return 429;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(msg)) return 400;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  return 500;
}

function toFriendlyErrorMessage(error: unknown, timedOut: boolean): string {
  if (timedOut) {
    return 'Request timed out while analyzing the JD. Please try again.';
  }
  const status = getErrorStatus(error);
  if (status === 503) {
    return 'AI service is temporarily busy (high demand). Please wait a few seconds and retry.';
  }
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
      void stalledBeforeFirstChunk;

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
          contents: `Analyze these ${blocks.length} numbered JD blocks holistically and output NDJSON lines:\n\n${numberedJd}`,
          config: {
            systemInstruction: SYSTEM_PROMPT,
            temperature: 0,
            thinkingConfig: {
              thinkingLevel: i === 0 ? ThinkingLevel.HIGH : ThinkingLevel.LOW,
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
  location?: string;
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
  const location = (params.location || '').trim();

  const promptLines = [
    roleLabel ? `Role: ${roleLabel}` : '',
    location ? `Location / Market: ${location}` : 'Location / Market: Not stated (default to India sourcing pool)',
    hiringCompany
      ? `Hiring Company (STRICTLY EXCLUDE from targetCompanies): ${hiringCompany}`
      : '',
    '',
    'Job Description:',
    cleanedJd,
  ]
    .filter(Boolean)
    .join('\n');

  const attempts = [
    { model: PRIMARY_MODEL, timeoutMs: ADDONS_PRIMARY_TIMEOUT_MS },
    { model: FALLBACK_MODEL, timeoutMs: ADDONS_FALLBACK_TIMEOUT_MS },
  ];

  let lastError: unknown = null;
  let lastTimedOut = false;

  for (let i = 0; i < attempts.length; i += 1) {
    const { model, timeoutMs } = attempts[i];
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: promptLines,
        config: {
          systemInstruction: ADDONS_SYSTEM_PROMPT,
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: ADDONS_SCHEMA,
          thinkingConfig: {
            thinkingLevel: i === 0 ? ThinkingLevel.HIGH : ThinkingLevel.LOW,
          },
          abortSignal: controller.signal,
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        lastError = new Error('Empty response from model.');
        lastTimedOut = false;
        continue;
      }

      const parsed = JSON.parse(rawText) as {
        exclusions?: unknown;
        domainIndustry?: unknown;
        targetCompanies?: unknown;
        targetCompaniesPrimary?: unknown;
        targetCompaniesSecondary?: unknown;
      };

      const globalSeen = new Set<string>(
        (params.existingTerms || []).map((t) => cleanItem(t).toLowerCase()).filter(Boolean)
      );

      const rawDomain = normalizeList(parsed.domainIndustry, 6);
      const domainIndustry = filterDomainNoise(
        expandSkillKeywordsAndVariants(rawDomain, 8, globalSeen, true)
      ).slice(0, 6);

      const rawPrimary = normalizeList(parsed.targetCompaniesPrimary, 8, globalSeen);
      const rawSecondary = normalizeList(parsed.targetCompaniesSecondary, 8, globalSeen);
      const fallbackCombined =
        rawPrimary.length === 0 && rawSecondary.length === 0
          ? normalizeList(parsed.targetCompanies, 12, globalSeen)
          : [];

      const primaryList =
        rawPrimary.length > 0 || rawSecondary.length > 0
          ? rawPrimary
          : fallbackCombined.slice(0, Math.ceil(fallbackCombined.length / 2));
      const secondaryList =
        rawPrimary.length > 0 || rawSecondary.length > 0
          ? rawSecondary
          : fallbackCombined.slice(Math.ceil(fallbackCombined.length / 2));

      const targetCompaniesPrimary = hiringCompany
        ? primaryList.filter((company) => !isSameCompany(company, hiringCompany))
        : primaryList;
      const targetCompaniesSecondary = hiringCompany
        ? secondaryList.filter((company) => !isSameCompany(company, hiringCompany))
        : secondaryList;
      const targetCompanies = [...targetCompaniesPrimary, ...targetCompaniesSecondary];

      return {
        ok: true,
        data: {
          exclusions: [],
          domainIndustry,
          targetCompanies,
          targetCompaniesPrimary,
          targetCompaniesSecondary,
          notExclusions: '',
          domainIndustryBoolean: buildBooleanOrGroup(domainIndustry),
          targetCompaniesBoolean: buildBooleanOrGroup(targetCompanies),
          targetCompaniesPrimaryBoolean: buildBooleanOrGroup(targetCompaniesPrimary),
          targetCompaniesSecondaryBoolean: buildBooleanOrGroup(targetCompaniesSecondary),
        },
      };
    } catch (err) {
      lastError = err;
      lastTimedOut = timedOut;
      const status = getErrorStatus(err);
      if (status === 400 || status === 403) {
        break;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const status = getErrorStatus(lastError);
  return {
    ok: false,
    status: lastTimedOut ? 504 : status,
    message: lastTimedOut
      ? 'Add-Ons request timed out. Please try again.'
      : toFriendlyErrorMessage(lastError, false),
  };
}

export async function generateBooleanBreakdown(jdText: string): Promise<
  | { ok: true; data: { stage1Rows: Stage1ParagraphRow[] }; model: string }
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

  const blocks = splitJdIntoBlocks(jdText);
  if (blocks.length === 0) {
    return {
      ok: false,
      status: 400,
      message: 'Please paste a readable Job Description before viewing the breakdown.',
    };
  }

  const numberedJd = blocks.map((b, i) => `[${i + 1}] ${b}`).join('\n\n---\n\n');
  const attempts = [
    { model: PRIMARY_MODEL, timeoutMs: ADDONS_PRIMARY_TIMEOUT_MS },
    { model: FALLBACK_MODEL, timeoutMs: ADDONS_FALLBACK_TIMEOUT_MS },
  ];

  let lastError: unknown = null;
  let lastTimedOut = false;

  for (let i = 0; i < attempts.length; i += 1) {
    const { model, timeoutMs } = attempts[i];
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Analyze these ${blocks.length} numbered JD blocks:\n\n${numberedJd}`,
        config: {
          systemInstruction: BREAKDOWN_SYSTEM_PROMPT,
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: BREAKDOWN_SCHEMA,
          thinkingConfig: {
            thinkingLevel: i === 0 ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
          },
          abortSignal: controller.signal,
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        lastError = new Error('Empty response from model.');
        lastTimedOut = false;
        continue;
      }

      const parsed = JSON.parse(rawText) as {
        rows?: Array<{
          blockNumber?: number;
          context?: unknown;
          primarySkills?: unknown;
          secondarySkills?: unknown;
        }>;
      };

      const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const rowByIndex = new Map<number, Stage1ParagraphRow>();

      rawRows.forEach((row, fallbackIdx) => {
        const blockIdx =
          typeof row.blockNumber === 'number' &&
          Number.isFinite(row.blockNumber) &&
          row.blockNumber >= 1 &&
          row.blockNumber <= blocks.length
            ? Math.floor(row.blockNumber) - 1
            : fallbackIdx;
        if (blockIdx < 0 || blockIdx >= blocks.length || rowByIndex.has(blockIdx)) return;
        rowByIndex.set(blockIdx, {
          originalJd: blocks[blockIdx] ?? '',
          context:
            cleanPlainText(row.context, 380).replace(/\s+/g, ' ') ||
            'Core role details from this section of the JD.',
          primarySkills: normalizeList(row.primarySkills, 16),
          secondarySkills: normalizeList(row.secondarySkills, 16),
        });
      });

      const stage1Rows = Array.from(rowByIndex.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, row]) => row);

      if (stage1Rows.length === 0) {
        lastError = new Error('No breakdown rows returned.');
        lastTimedOut = false;
        continue;
      }

      return {
        ok: true,
        data: { stage1Rows },
        model,
      };
    } catch (err) {
      lastError = err;
      lastTimedOut = timedOut;
      const status = getErrorStatus(err);
      if (status === 400 || status === 403) break;
    } finally {
      clearTimeout(timer);
    }
  }

  const status = getErrorStatus(lastError);
  return {
    ok: false,
    status: lastTimedOut ? 504 : status,
    message: lastTimedOut
      ? 'Breakdown request timed out. Please try again.'
      : toFriendlyErrorMessage(lastError, false),
  };
}

export async function extractBooleanParamsFromJd(jdText: string): Promise<
  | { ok: true; data: BooleanArchitectOutput; model: string }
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

  const cleanedJd = stripFooterAndLinks(jdText).slice(0, 14000);
  if (!cleanedJd.trim()) {
    return {
      ok: false,
      status: 400,
      message: 'Please paste a readable Job Description before generating Boolean strings.',
    };
  }

  const attempts = [
    { model: PRIMARY_MODEL, timeoutMs: 28_000, thinkingLevel: ThinkingLevel.HIGH },
    { model: FALLBACK_MODEL, timeoutMs: 32_000, thinkingLevel: ThinkingLevel.HIGH },
    { model: FALLBACK_MODEL, timeoutMs: 28_000, thinkingLevel: ThinkingLevel.MEDIUM },
  ];

  let lastError: unknown = null;
  let lastTimedOut = false;

  for (let i = 0; i < attempts.length; i += 1) {
    const { model, timeoutMs, thinkingLevel } = attempts[i];
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Read the full Job Description below holistically and return the 7 core recruiter & Boolean sections as valid JSON:\n\n${cleanedJd}`,
        config: {
          systemInstruction: DIRECT_BOOLEAN_SYSTEM_PROMPT,
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: DIRECT_BOOLEAN_SCHEMA,
          thinkingConfig: {
            thinkingLevel,
          },
          abortSignal: controller.signal,
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        lastError = new Error('Empty response from model.');
        lastTimedOut = false;
        continue;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const completed = sanitizeBlueprint(parsed, cleanedJd);

      return {
        ok: true,
        data: {
          roleLabel: completed.roleLabel,
          hiringCompany: completed.hiringCompany,
          addOnsLoaded: false,
          stage1Rows: [],
          boxC: completed.boxC,
          boxD: completed.boxD,
        },
        model,
      };
    } catch (err) {
      lastError = err;
      lastTimedOut = timedOut;
      const status = getErrorStatus(err);
      if (status === 400 || status === 403) break;
    } finally {
      clearTimeout(timer);
    }
  }

  const status = getErrorStatus(lastError);
  return {
    ok: false,
    status: lastTimedOut ? 504 : status,
    message: lastTimedOut
      ? 'Request timed out while generating Boolean strings. Please try again.'
      : toFriendlyErrorMessage(lastError, false),
  };
}
