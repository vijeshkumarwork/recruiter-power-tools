export type NavKey = 'platform' | 'solutions' | 'pricing' | 'resources';

export type FeatureKey =
  | 'simplified-jd'
  | 'boolean-assist'
  | 'xray-search'
  | 'jd-to-cv-matcher'
  | 'whatsapp-outreach'
  | 'mobile-contacts-sync'
  | 'email-outreach'
  | 'storage'
  | 'talentflow-ats'
  | 'vault-match';

export interface NavItem {
  key: NavKey;
  label: string;
  heading: string;
  summary: string;
  highlights: Array<{
    title: string;
    detail: string;
  }>;
}

export interface FeatureItem {
  key: FeatureKey;
  title: string;
  subtitle: string;
  description: string;
  bullets: string[];
  metricLabel: string;
}

export interface WalkthroughStage {
  id: string;
  step: string;
  title: string;
  duration: string;
  description: string;
  focusLabel: string;
  highlightBox: string;
}

export const COMMAND_CENTER_IMAGE = `${import.meta.env.BASE_URL}assets/aistudio/9c71b771-db27-44d6-89bd-c17243398af2_c13cf71a.jpeg`;

export const NAV_ITEMS: NavItem[] = [
  {
    key: 'platform',
    label: 'Platform',
    heading: 'Unified AI Recruiting Command Center',
    summary:
      'Move from raw hiring brief to booked interview inside one workspace designed for high-velocity talent teams.',
    highlights: [
      {
        title: 'Structured Job Briefs',
        detail: 'Turn rough hiring manager notes into weighted technical skills, location bands, and must-have criteria.',
      },
      {
        title: 'Dual Pool Discovery',
        detail: 'Search your 45k+ internal talent pool alongside parsed inbound applications simultaneously.',
      },
      {
        title: 'Semantic Candidate Ranking',
        detail: 'Compare project depth and architecture overlap rather than brittle exact-keyword matches.',
      },
      {
        title: 'Direct Channel Outreach',
        detail: 'Launch tailored WhatsApp messages and Outlook interview invites with delivery and open tracking.',
      },
    ],
  },
  {
    key: 'solutions',
    label: 'Solutions',
    heading: 'Built for Modern Hiring Workflows',
    summary:
      'Adapt sourcing depth, scoring rubrics, and outreach templates to match how your team fills critical roles.',
    highlights: [
      {
        title: 'Technical & Engineering Hiring',
        detail: 'Surface backend, cloud, FastAPI, and AI engineers across GitHub, LinkedIn, and niche job boards.',
      },
      {
        title: 'Executive & Agency Desks',
        detail: 'Export structured candidate shortlists straight to client-ready spreadsheets in one click.',
      },
      {
        title: 'High-Volume Inbound Screening',
        detail: 'Parse hundreds of daily applications automatically and focus recruiter calls on top matches.',
      },
    ],
  },
  {
    key: 'pricing',
    label: 'Pricing',
    heading: 'Clear Seat-Based Workstation Plans',
    summary:
      'Start with a single recruiter workstation or equip an entire hub with shared talent databases and reporting.',
    highlights: [
      {
        title: 'Solo Recruiter',
        detail: 'Includes Simplified JD, Boolean Assist, X-Ray Search, and spreadsheet exports for one seat.',
      },
      {
        title: 'Growth Team',
        detail: 'Adds Auto Resume Match, WhatsApp Integration, Outlook email sync, and shared hub pipelines.',
      },
      {
        title: 'Enterprise Hub',
        detail: 'Custom ATS connectors, SSO workstation provisioning, dedicated rate limits, and SLA support.',
      },
    ],
  },
  {
    key: 'resources',
    label: 'Resources',
    heading: 'Playbooks & Recruiter Guides',
    summary:
      'Practical references for cleaner boolean queries, faster shortlisting, and higher candidate response rates.',
    highlights: [
      {
        title: 'X-Ray Search Query Library',
        detail: 'Ready-to-use cross-platform templates for software engineering, data, and product design roles.',
      },
      {
        title: 'WhatsApp Outreach Etiquette',
        detail: 'Concise first-touch scripts that convert passive candidates into scheduled screening calls.',
      },
      {
        title: 'Workstation Onboarding Guide',
        detail: 'Set up recruiter IDs, 6-digit access PINs, and automated interview reminders in under ten minutes.',
      },
    ],
  },
];

export const FEATURE_ITEMS: FeatureItem[] = [
  {
    key: 'simplified-jd',
    title: 'Simplified JD',
    subtitle: 'Instant AI profiling & criteria',
    description:
      'Convert lengthy job descriptions or quick stakeholder calls into clean, structured briefs with prioritized skill tags and experience criteria.',
    bullets: [
      'Auto-extract core skills, stack equivalents, and role seniority',
      'Separate mandatory requirements from nice-to-have signals',
      'Reuse approved profiles directly inside search and resume scoring',
    ],
    metricLabel: 'Role brief ready in under 30 seconds',
  },
  {
    key: 'boolean-assist',
    title: 'Boolean Assist',
    subtitle: 'Smart search operator generator',
    description:
      'Describe the ideal candidate in plain language and generate clean, accurate boolean strings packed with synonyms and role title variations.',
    bullets: [
      'Eliminates unbalanced parentheses and syntax errors automatically',
      'Expands stack abbreviations, frameworks, and regional titles',
      'Ready to copy into LinkedIn, GitHub, portals, or X-Ray Search',
    ],
    metricLabel: 'Zero manual boolean debugging',
  },
  {
    key: 'xray-search',
    title: 'X-Ray Search',
    subtitle: 'Deep search across 14+ public platforms',
    description:
      'Combine internal database lookups with precision cross-platform public searches to reach passive candidates missed by job boards.',
    bullets: [
      'Searches talent pools, inbound portals, GitHub, LinkedIn, and more',
      'Pairs smoothly with Boolean Assist to broaden high-signal recall',
      'Deduplicates returning candidates automatically across sources',
    ],
    metricLabel: '45k+ talent pool indexed alongside 14+ platforms',
  },
  {
    key: 'jd-to-cv-matcher',
    title: 'JD to CV Matcher',
    subtitle: 'Local 50-CV triage & Top 25% shortlist',
    description:
      'Drop up to 50 PDF or DOCX resumes against any JD to deduplicate, gate non-matching domains, flag CV stuffing, rescue hidden gems, and export a 3-tab Excel sheet.',
    bullets: [
      'Silently merges duplicate phone, email, or fuzzy name + company files',
      'Separates Top 25% call-ready matches from the 2nd Batch drawer',
      'Exports 3-tab consolidated .xlsx workbook in one click',
    ],
    metricLabel: 'Up to 50 resumes triaged locally in seconds',
  },
  {
    key: 'whatsapp-outreach',
    title: 'WhatsApp Outreach',
    subtitle: 'Free paced wa.me outreach & compliance gate',
    description:
      'Run safe, free candidate outreach via official wa.me deep links with multi-source phone deduplication, Spintax templates, compliance gating, and anti-ban pacing.',
    bullets: [
      'Parses resumes, Excel/CSV, and pasted text with silent phone deduplication',
      'Hard-locks sends behind content compliance and WhatsApp Web pre-flight checks',
      'Enforces daily/batch caps, 18–35s pacing locks, quiet hours, and Kill Switch',
    ],
    metricLabel: '100% free via official wa.me links',
  },
  {
    key: 'mobile-contacts-sync',
    title: 'Mobile Contact Sync',
    subtitle: '100+ tagged Google Contacts sync',
    description:
      'Tag 100+ candidate phone numbers with Req IDs and push directly to Google Contacts via the People API (or CSV/vCard fallback) for manual calls and WhatsApp messages.',
    bullets: [
      'Formats contacts as Name - Position Title - ID with +91 normalization',
      'Pushes directly to Google Contacts via People API with live progress',
      'Filter by Req ID inside WhatsApp or Phone Contacts for calls and Broadcast lists',
    ],
    metricLabel: 'Built for 100+ manual calls & WhatsApp outreach',
  },
  {
    key: 'email-outreach',
    title: 'Email Outreach',
    subtitle: 'Personal or official Gmail & Outlook sender',
    description:
      'Send your exact message automatically one by one to every candidate directly in the To: field via Personal or Official Gmail or Outlook with an instant kill switch.',
    bullets: [
      'Connect Personal or Official Gmail / Outlook independently of ATS login',
      'Delivers individual To: emails verbatim with zero BCC grouping',
      'Instant Kill Switch halts remaining queue immediately if needed',
    ],
    metricLabel: 'Automated 1-by-1 To: delivery + Kill Switch',
  },
  {
    key: 'storage',
    title: 'Storage',
    subtitle: 'Personal folders, notes & saved files',
    description:
      'Organize resumes, job descriptions, templates, and recruiter notes inside nested folders with instant search, preview, and downloads.',
    bullets: [
      'Create unlimited nested folders with color tags and breadcrumb navigation',
      'Create editable text/Markdown notes that sync across devices',
      'Upload PDF, DOCX, Excel, CSV, and image files with instant preview',
    ],
    metricLabel: 'Private per-user folder & file vault',
  },
  {
    key: 'talentflow-ats',
    title: 'Priority Call',
    subtitle: '(Resume Fitment Check to Auto Reply)',
    description:
      'Orchestrate end-to-end resume intake, FIFO queueing, PII-shielded 3-stage AI scoring, Master QA, JD Library, and 2-way Google Sheet tracker sync.',
    bullets: [
      'Visual pipeline canvas with Master Flow control, Simulator & Queue load balancer',
      'Privacy Vault redacts PII before 3-stage AI Brain scoring & 6-policy Master QA',
      '2-way Google Sheet tracker sync, JD Library, Activity Log & CSV exports',
    ],
    metricLabel: 'Automated resume fitment check to auto reply',
  },
  {
    key: 'vault-match',
    title: 'Vault Match',
    subtitle: '(Multiple JDs to Ready Resumes)',
    description:
      'Preview the reversed RAG workflow where multiple incoming JDs search your living resume pool, verify freshness and fit, and circulate ranked updates back to you.',
    bullets: [
      'Full lifecycle blueprint: Create, Establish, Mature, Die, and Loop back',
      'Hybrid RAG retrieval combining hard filters, exact keywords, and semantic search',
      'Interactive stage walkthrough and node inspector ready for approval before build',
    ],
    metricLabel: 'Design preview · JD-to-Vault RAG loop',
  },
];

export const WALKTHROUGH_STAGES: WalkthroughStage[] = [
  {
    id: 'brief',
    step: '01',
    title: 'Job Brief & Role Profiling',
    duration: '0:00 – 0:28',
    description:
      'Drop in a role description for Senior Software Engineer (Bengaluru, Full-Time) and extract structured signals such as Python, Cloud, FastAPI, and System Design.',
    focusLabel: 'Left stage · Job Brief',
    highlightBox: 'left-[3.5%] top-[30%] w-[19.5%] h-[56%]',
  },
  {
    id: 'search',
    step: '02',
    title: 'Database & Application Search',
    duration: '0:28 – 0:58',
    description:
      'Run simultaneous discovery across 45k+ internal talent records, 142 parsed inbound portal applications, and 14+ public sourcing platforms including GitHub and LinkedIn.',
    focusLabel: 'Center-left stage · Sourcing Radar',
    highlightBox: 'left-[26%] top-[33%] w-[24%] h-[62%]',
  },
  {
    id: 'scoring',
    step: '03',
    title: 'AI Match & Semantic Scoring',
    duration: '0:58 – 1:30',
    description:
      'Rank every matched profile with semantic fit percentages—surfacing Arjun K. (98.4%, 9.8/10), Ananya R. (96.2%), and Rohan S. (94.8%) ready for review.',
    focusLabel: 'Center-right stage · Match Score',
    highlightBox: 'left-[52%] top-[30%] w-[20%] h-[65%]',
  },
  {
    id: 'outreach',
    step: '04',
    title: '1-Click Candidate Outreach',
    duration: '1:30 – 2:00',
    description:
      'Trigger personalized WhatsApp messages and Outlook interview invitations directly from the shortlist with delivery and open confirmation tracked in one flow.',
    focusLabel: 'Right stage · Candidate Outreach',
    highlightBox: 'left-[76%] top-[31%] w-[20.5%] h-[57%]',
  },
];
