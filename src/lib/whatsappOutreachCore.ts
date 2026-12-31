export const DAILY_CAP_DEFAULT = 40;
export const DAILY_CAP_HARD_MAX = 50;
export const BATCH_CAP = 15;
export const BATCH_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
export const COOLDOWN_MIN_SEC = 18;
export const COOLDOWN_MAX_SEC = 35;
export const MAX_COMPLIANCE_STRIKES = 3;
export const WHATSAPP_WINDOW_NAME = 'whatsapp_outreach_window';

export type ContactStatus = 'pending' | 'sent' | 'aborted' | 'not_on_whatsapp';

export interface ParsedContactCandidate {
  id: string;
  name: string;
  firstName: string;
  rawPhone: string;
  normalizedPhone: string; // digits only, e.g. 919876543210
  valid: boolean;
  invalidReason?: string;
  sources: string[];
  checked: boolean;
  status: ContactStatus;
  lastError?: string;
}

export interface ComplianceResult {
  approved: boolean;
  severity: 'none' | 'warning' | 'severe';
  violations: string[];
}

export interface DailyQuotaState {
  dateKey: string; // YYYY-MM-DD
  sentCount: number;
}

// ============================================================================
// PHONE NORMALIZATION & VALIDATION
// ============================================================================
export function normalizePhoneNumber(rawInput: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', reason: 'Empty phone number' };
  }

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return { valid: false, normalized: '', reason: 'No digits found' };
  }

  // Strip international 00 prefix (e.g. 0091...)
  if (digits.startsWith('00') && digits.length > 11) {
    digits = digits.slice(2);
  }

  // Strip single leading trunk 0 on 11-digit Indian numbers (e.g. 09876543210 -> 9876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  // Default 10-digit numbers to India country code 91 (91XXXXXXXXXX)
  if (digits.length === 10) {
    // Reject obvious Indian STD landline prefixes starting with 0 or 1
    if (digits.startsWith('0') || digits.startsWith('1')) {
      return {
        valid: false,
        normalized: digits,
        reason: 'Likely landline or invalid mobile prefix',
      };
    }
    digits = `91${digits}`;
  }

  if (digits.length < 11) {
    return {
      valid: false,
      normalized: digits,
      reason: 'Too short for international WhatsApp format',
    };
  }

  if (digits.length > 15) {
    return {
      valid: false,
      normalized: digits,
      reason: 'Too long (>15 digits)',
    };
  }

  if (digits.startsWith('0')) {
    return {
      valid: false,
      normalized: digits,
      reason: 'Invalid country code prefix (0)',
    };
  }

  // Reject repeating dummy digits or sequential 1234567890
  const localTail = digits.length >= 10 ? digits.slice(-10) : digits;
  if (/^(\d)\1{7,}$/.test(localTail) || localTail === '1234567890' || localTail === '0123456789') {
    return {
      valid: false,
      normalized: digits,
      reason: 'Dummy or repeating digit sequence',
    };
  }

  // For India 91 numbers, verify 12 digits total and mobile start digit [6-9]
  if (digits.startsWith('91')) {
    if (digits.length !== 12) {
      return {
        valid: false,
        normalized: digits,
        reason: 'Indian WhatsApp number must be 12 digits (91 + 10-digit mobile)',
      };
    }
    if (!/^91[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        normalized: digits,
        reason: 'Indian number is not a valid mobile prefix (6–9) — likely landline',
      };
    }
  }

  return { valid: true, normalized: digits };
}

export function deriveFirstName(fullName: string): string {
  const clean = fullName.trim().replace(/\s+/g, ' ');
  if (!clean || /^(candidate|unknown|unnamed)$/i.test(clean)) return 'there';
  const first = clean.split(' ')[0].replace(/[^A-Za-z.'-]/g, '');
  if (!first) return 'there';
  return first.charAt(0).toUpperCase() + first.slice(1);
}

// ============================================================================
// RAW TEXT PARSER + MULTI-SOURCE DEDUPLICATION
// ============================================================================
export function parseContactsFromRawText(
  rawText: string,
  sourceLabel = 'Pasted Text'
): ParsedContactCandidate[] {
  const results: ParsedContactCandidate[] = [];
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const phoneRx = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{3,6}(?:[\s.-]?\d{2,4})?|\b\d{5,6}\b/g;

  for (const line of lines) {
    const phoneMatches = line.match(phoneRx) || [];
    const candidatePhones = phoneMatches.filter((m) => m.replace(/\D/g, '').length >= 5);

    if (candidatePhones.length === 0) continue;

    // Extract name text before/around phone on the same line
    let nameCandidate = line;
    for (const p of candidatePhones) {
      nameCandidate = nameCandidate.replace(p, ' ');
    }
    nameCandidate = nameCandidate
      .replace(/[|,;\t/]+/g, ' ')
      .replace(/\b(phone|mobile|mob|whatsapp|wa|contact|tel|name)\b[:-]?/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!nameCandidate || nameCandidate.length < 2 || /^\d+$/.test(nameCandidate)) {
      nameCandidate = 'Candidate';
    }

    for (const rawPhone of candidatePhones) {
      const norm = normalizePhoneNumber(rawPhone);
      const id = norm.normalized || `inv-${results.length}-${rawPhone.replace(/\W/g, '')}`;
      results.push({
        id,
        name: nameCandidate,
        firstName: deriveFirstName(nameCandidate),
        rawPhone: rawPhone.trim(),
        normalizedPhone: norm.normalized,
        valid: norm.valid,
        invalidReason: norm.reason,
        sources: [sourceLabel],
        checked: norm.valid,
        status: norm.valid ? 'pending' : 'not_on_whatsapp',
      });
    }
  }

  return results;
}

export function mergeAndDeduplicateContacts(
  existing: ParsedContactCandidate[],
  incoming: ParsedContactCandidate[]
): {
  validContacts: ParsedContactCandidate[];
  invalidContacts: ParsedContactCandidate[];
  mergedDuplicatesCount: number;
} {
  const byKey = new Map<string, ParsedContactCandidate>();
  let mergedDuplicatesCount = 0;

  const insert = (item: ParsedContactCandidate, isIncoming: boolean) => {
    const key = item.normalizedPhone
      ? `${item.valid ? 'v' : 'i'}:${item.normalizedPhone}`
      : `raw:${item.rawPhone.toLowerCase()}`;

    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        ...item,
        sources: [...new Set(item.sources)],
      });
      return;
    }

    if (isIncoming) {
      mergedDuplicatesCount += 1;
    }

    const betterName =
      prev.name === 'Candidate' && item.name !== 'Candidate'
        ? item.name
        : prev.name.length < item.name.length && item.name !== 'Candidate'
          ? item.name
          : prev.name;

    byKey.set(key, {
      ...prev,
      name: betterName,
      firstName: deriveFirstName(betterName),
      sources: [...new Set([...prev.sources, ...item.sources])],
    });
  };

  for (const c of existing) insert(c, false);
  for (const c of incoming) insert(c, true);

  const validContacts: ParsedContactCandidate[] = [];
  const invalidContacts: ParsedContactCandidate[] = [];

  for (const contact of byKey.values()) {
    if (contact.valid && contact.status !== 'not_on_whatsapp') {
      validContacts.push(contact);
    } else {
      invalidContacts.push({
        ...contact,
        checked: false,
        status: 'not_on_whatsapp',
      });
    }
  }

  return { validContacts, invalidContacts, mergedDuplicatesCount };
}

// ============================================================================
// CUSTOM SPINTAX ENGINE & OFFICIAL WA.ME LINK BUILDER
// ============================================================================
export function resolveSpintax(
  template: string,
  firstName: string,
  variationSeed = 0
): string {
  const cleanName = (firstName || '').trim();
  const hasRealName =
    Boolean(cleanName) && !/^(there|candidate|unknown|unnamed)$/i.test(cleanName);

  let output = template.replace(/\{FirstName\}/gi, hasRealName ? cleanName : '');

  // Resolve {opt1|opt2|...} blocks deterministically by seed (+ block offset) so preview & variation are crisp
  let blockIdx = 0;
  output = output.replace(/\{([^{}]+)\}/g, (match, inner: string) => {
    if (!inner.includes('|')) return match;
    const options = inner
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (options.length === 0) return '';
    const choice = options[(variationSeed + blockIdx) % options.length];
    blockIdx += 1;
    return choice;
  });

  return output
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildWhatsAppDeepLink(normalizedPhone: string, message: string): string {
  const cleanDigits = normalizedPhone.replace(/\D/g, '');
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`;
}

// ============================================================================
// CONTENT COMPLIANCE & QUALITY CHECK GATE (3-STRIKE LOCKDOWN)
// ============================================================================
const SEVERE_ABUSE_OR_HARM_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  {
    rx: /\b(fuck|shit|bitch|asshole|bastard|dickhead|motherfucker|cunt|slut|whore)\b/i,
    reason: 'Profanity or abusive language is strictly prohibited.',
  },
  {
    rx: /\b(kill\s+you|murder|bomb|terrorist|suicide|self[- ]harm|rape|assault|threaten|extort)\b/i,
    reason: 'Threats, violence, or content harmful to human safety is strictly prohibited.',
  },
  {
    rx: /\b(racist|nigger|faggot|kike|chink|paki|untouchable|inferior\s+race|caste\s+slur)\b/i,
    reason: 'Hate speech, slurs, or discriminatory language is strictly prohibited.',
  },
];

const SEVERE_SCAM_OR_PHISHING_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  {
    rx: /\b(registration\s+fee|security\s+deposit|pay\s+to\s+apply|refundable\s+deposit|processing\s+fee|training\s+fee|upi\s+fee|send\s+money\s+to\s+confirm|pay\s+₹|pay\s+\$)\b/i,
    reason: 'Fee-for-job / registration fee / deposit request violates recruiting compliance.',
  },
  {
    rx: /\b(send\s+otp|share\s+otp|bank\s+pin|cvv|atm\s+pin|aadhaar\s+copy\s+now|crypto\s+investment|guaranteed\s+daily\s+income|double\s+your\s+money)\b/i,
    reason: 'Phishing, credential harvesting, or financial scam wording detected.',
  },
  {
    rx: /https?:\/\/(?:\d{1,3}\.){3}\d{1,3}\b|https?:\/\/(?:bit\.ly|tinyurl\.com|rb\.gy|t\.co|cutt\.ly|is\.gd)\/\S+/i,
    reason: 'Untrusted shortened URLs or raw IP links are blocked to prevent phishing flags.',
  },
];

const QUALITY_SPAM_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  {
    rx: /\b(congratulations\s+you\s+won|lottery|jackpot|casino|betting\s+bonus|earn\s+from\s+home\s+fast|click\s+fast\s+limited\s+offer)\b/i,
    reason: 'Off-topic promotional or spam phrasing detected.',
  },
];

export function checkMessageCompliance(draft: string): ComplianceResult {
  const trimmed = draft.trim();
  const severeViolations: string[] = [];
  const warningViolations: string[] = [];

  for (const rule of SEVERE_ABUSE_OR_HARM_PATTERNS) {
    if (rule.rx.test(trimmed)) severeViolations.push(rule.reason);
  }
  for (const rule of SEVERE_SCAM_OR_PHISHING_PATTERNS) {
    if (rule.rx.test(trimmed)) severeViolations.push(rule.reason);
  }
  for (const rule of QUALITY_SPAM_PATTERNS) {
    if (rule.rx.test(trimmed)) warningViolations.push(rule.reason);
  }

  if (trimmed.length < 15) {
    warningViolations.push(
      'Message is too short — write a clear, professional recruiting outreach note (15+ chars).'
    );
  }

  // Check unprofessional ALL-CAPS shouting
  const letters = trimmed.replace(/[^A-Za-z]/g, '');
  const upperLetters = trimmed.replace(/[^A-Z]/g, '');
  if (letters.length >= 25 && upperLetters.length / letters.length > 0.6) {
    warningViolations.push('Unprofessional tone: avoid writing most of the message in ALL CAPS.');
  }

  // Excessive exclamation spam
  if (/!{4,}/.test(trimmed)) {
    warningViolations.push('Unprofessional tone: remove excessive exclamation marks.');
  }

  if (severeViolations.length > 0) {
    return {
      approved: false,
      severity: 'severe',
      violations: [...new Set([...severeViolations, ...warningViolations])],
    };
  }

  if (warningViolations.length > 0) {
    return {
      approved: false,
      severity: 'warning',
      violations: [...new Set(warningViolations)],
    };
  }

  return {
    approved: true,
    severity: 'none',
    violations: [],
  };
}

export function checkTemplateParamsCompliance(paramText: string): ComplianceResult {
  const trimmed = paramText.trim();
  if (!trimmed) {
    return { approved: true, severity: 'none', violations: [] };
  }
  const severeViolations: string[] = [];
  const warningViolations: string[] = [];

  for (const rule of SEVERE_ABUSE_OR_HARM_PATTERNS) {
    if (rule.rx.test(trimmed)) severeViolations.push(rule.reason);
  }
  for (const rule of SEVERE_SCAM_OR_PHISHING_PATTERNS) {
    if (rule.rx.test(trimmed)) severeViolations.push(rule.reason);
  }
  for (const rule of QUALITY_SPAM_PATTERNS) {
    if (rule.rx.test(trimmed)) warningViolations.push(rule.reason);
  }

  if (severeViolations.length > 0) {
    return {
      approved: false,
      severity: 'severe',
      violations: [...new Set([...severeViolations, ...warningViolations])],
    };
  }
  if (warningViolations.length > 0) {
    return {
      approved: false,
      severity: 'warning',
      violations: [...new Set(warningViolations)],
    };
  }
  return {
    approved: true,
    severity: 'none',
    violations: [],
  };
}

// ============================================================================
// ANTI-BAN GUARDRAILS: QUIET HOURS, DAILY CAP, BATCH CAP, COOLDOWN
// ============================================================================
export function isQuietHours(date: Date = new Date()): boolean {
  const hour = date.getHours();
  const minute = date.getMinutes();
  // Quiet Hours: 9:00 PM (21:00) through 8:30 AM (08:30)
  if (hour >= 21) return true;
  if (hour < 8) return true;
  if (hour === 8 && minute < 30) return true;
  return false;
}

export function clampDailyCap(requestedCap: number): number {
  if (!Number.isFinite(requestedCap)) return DAILY_CAP_DEFAULT;
  return Math.max(1, Math.min(DAILY_CAP_HARD_MAX, Math.round(requestedCap)));
}

export function getRandomPerSendCooldownSec(rng: () => number = Math.random): number {
  const span = COOLDOWN_MAX_SEC - COOLDOWN_MIN_SEC + 1;
  return COOLDOWN_MIN_SEC + Math.floor(rng() * span);
}

export function getTodayDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function canStartPacedSend(params: {
  moduleLocked: boolean;
  complianceCleared: boolean;
  whatsappWebConfirmed: boolean;
  checkedValidCount: number;
  sentToday: number;
  dailyCap: number;
  quietHoursActive: boolean;
  quietHoursOverride: boolean;
  batchCooldownRemainingSec: number;
  isAdmin?: boolean;
}): { allowed: boolean; reason?: string } {
  if (params.checkedValidCount <= 0) {
    return {
      allowed: false,
      reason: 'Select at least 1 valid WhatsApp candidate in the checklist.',
    };
  }
  if (params.isAdmin) {
    return { allowed: true };
  }
  if (params.moduleLocked) {
    return {
      allowed: false,
      reason: 'WhatsApp Outreach is locked after 3 severe policy violations.',
    };
  }
  if (!params.complianceCleared) {
    return {
      allowed: false,
      reason: 'Run and pass Content Compliance Check on the current draft first.',
    };
  }
  if (!params.whatsappWebConfirmed) {
    return {
      allowed: false,
      reason: 'Open WhatsApp Web Login and confirm you are signed in first.',
    };
  }
  const safeCap = clampDailyCap(params.dailyCap);
  if (params.sentToday >= safeCap) {
    return {
      allowed: false,
      reason: `Daily limit reached (${params.sentToday}/${safeCap} sent today).`,
    };
  }
  if (params.quietHoursActive && !params.quietHoursOverride) {
    return {
      allowed: false,
      reason: 'Quiet Hours active (9:00 PM – 8:30 AM). Sending is paused until 8:30 AM.',
    };
  }
  if (params.batchCooldownRemainingSec > 0) {
    return {
      allowed: false,
      reason: `Batch cooldown active (${params.batchCooldownRemainingSec}s remaining before next batch of 15).`,
    };
  }
  return { allowed: true };
}

// ============================================================================
// MOBILE CONTACT TAG & GOOGLE CONTACTS CSV / VCARD EXPORT (NO RATE LIMITS/TIMERS)
// ============================================================================
export const GOOGLE_CONTACTS_CSV_HEADERS = [
  'Name',
  'Given Name',
  'Family Name',
  'Phone 1 - Type',
  'Phone 1 - Value',
  'Notes',
] as const;

export type ContactTagNameOrder = 'name_first' | 'role_first';

export interface MobileContactTagConfig {
  prefix: string;
  roleName: string;
  roleId: string;
  nameOrder?: ContactTagNameOrder;
  omitPrefix?: boolean;
}

export interface FormattedGoogleContactRow {
  displayName: string;
  givenName: string;
  familyName: string;
  phoneType: 'Mobile';
  phoneValue: string;
  notes: string;
  candidateName: string;
  sources: string[];
}

export function sanitizeTagSegment(value: string, fallback: string): string {
  const cleaned = value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatTodayContactTag(date: Date = new Date()): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = SHORT_MONTHS[date.getMonth()] || 'Jan';
  const year = date.getFullYear();
  return `${day}${month}${year}`;
}

export function generateUniqueContactTagId(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `ID-${num}`;
}

export function formatMobileContactDisplayName(
  candidateName: string,
  config: MobileContactTagConfig
): string {
  const roleName = sanitizeTagSegment(config.roleName, 'Position');
  const roleId = sanitizeTagSegment(config.roleId, 'REQ');
  const name = sanitizeTagSegment(candidateName, 'Candidate');

  if (config.omitPrefix) {
    if (config.nameOrder === 'role_first') {
      return `${roleName} - ${roleId} - ${name}`;
    }
    return `${name} - ${roleName} - ${roleId}`;
  }

  const prefix = sanitizeTagSegment(config.prefix, 'Temp');
  if (config.nameOrder === 'role_first') {
    return `${prefix} - ${roleName} - ${roleId} - ${name}`;
  }
  return `${prefix} - ${name} - ${roleName} - ${roleId}`;
}

export function formatPhoneForGoogleContacts(phoneInput: string): string | null {
  const trimmed = phoneInput.trim();
  if (!trimmed) return null;
  const norm = normalizePhoneNumber(trimmed);
  if (!norm.valid || !norm.normalized) return null;
  return `+${norm.normalized}`;
}

function splitTaggedNameParts(
  candidateName: string,
  config: MobileContactTagConfig
): { displayName: string; givenName: string; familyName: string } {
  const displayName = formatMobileContactDisplayName(candidateName, config);
  const cleanCandidate = sanitizeTagSegment(candidateName, 'Candidate');
  const roleName = sanitizeTagSegment(config.roleName, 'Position');
  const roleId = sanitizeTagSegment(config.roleId, 'REQ');

  const tokens = cleanCandidate.split(' ').filter(Boolean);
  const firstToken = tokens[0] || 'Candidate';
  const restTokens = tokens.slice(1).join(' ');

  if (config.omitPrefix) {
    if (config.nameOrder === 'role_first') {
      return {
        displayName,
        givenName: `${roleName} - ${roleId} - ${firstToken}`,
        familyName: restTokens,
      };
    }
    return {
      displayName,
      givenName: firstToken,
      familyName: restTokens ? `${restTokens} - ${roleName} - ${roleId}` : `- ${roleName} - ${roleId}`,
    };
  }

  const prefix = sanitizeTagSegment(config.prefix, 'Temp');

  if (config.nameOrder === 'role_first') {
    return {
      displayName,
      givenName: `${prefix} - ${roleName} - ${roleId} - ${firstToken}`,
      familyName: restTokens,
    };
  }

  return {
    displayName,
    givenName: `${prefix} - ${firstToken}`,
    familyName: restTokens ? `${restTokens} - ${roleName} - ${roleId}` : `- ${roleName} - ${roleId}`,
  };
}

export function buildGoogleContactRows(
  contacts: ReadonlyArray<Pick<ParsedContactCandidate, 'name' | 'normalizedPhone' | 'rawPhone' | 'sources'>>,
  config: MobileContactTagConfig
): FormattedGoogleContactRow[] {
  const prefix = config.omitPrefix ? '' : sanitizeTagSegment(config.prefix, 'Temp');
  const roleName = sanitizeTagSegment(config.roleName, 'Position');
  const roleId = sanitizeTagSegment(config.roleId, 'REQ');

  const seenPhones = new Set<string>();
  const rows: FormattedGoogleContactRow[] = [];

  for (const contact of contacts) {
    const e164 =
      formatPhoneForGoogleContacts(contact.normalizedPhone) ||
      formatPhoneForGoogleContacts(contact.rawPhone);
    if (!e164) continue;
    if (seenPhones.has(e164)) continue;
    seenPhones.add(e164);

    const { displayName, givenName, familyName } = splitTaggedNameParts(contact.name, config);
    const cleanCandidate = sanitizeTagSegment(contact.name, 'Candidate');
    const sourceText = contact.sources?.length ? contact.sources.join(', ') : 'Manual List';
    const notes = prefix
      ? `Role: ${roleName} | Req ID: ${roleId} | Tag: ${prefix} | Candidate: ${cleanCandidate} | Source: ${sourceText}`
      : `Role: ${roleName} | Req ID: ${roleId} | Candidate: ${cleanCandidate} | Source: ${sourceText}`;

    rows.push({
      displayName,
      givenName,
      familyName,
      phoneType: 'Mobile',
      phoneValue: e164,
      notes,
      candidateName: cleanCandidate,
      sources: contact.sources || [],
    });
  }

  return rows;
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r?\n/g, ' ');
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateGoogleContactsCsv(
  contacts: ReadonlyArray<Pick<ParsedContactCandidate, 'name' | 'normalizedPhone' | 'rawPhone' | 'sources'>>,
  config: MobileContactTagConfig
): { csvContent: string; rows: FormattedGoogleContactRow[] } {
  const rows = buildGoogleContactRows(contacts, config);
  const lines: string[] = [GOOGLE_CONTACTS_CSV_HEADERS.join(',')];

  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(row.displayName),
        escapeCsvCell(row.givenName),
        escapeCsvCell(row.familyName),
        escapeCsvCell(row.phoneType),
        escapeCsvCell(row.phoneValue),
        escapeCsvCell(row.notes),
      ].join(',')
    );
  }

  return {
    csvContent: lines.join('\r\n'),
    rows,
  };
}

function escapeVCardText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function generateGoogleContactsVCard(
  contacts: ReadonlyArray<Pick<ParsedContactCandidate, 'name' | 'normalizedPhone' | 'rawPhone' | 'sources'>>,
  config: MobileContactTagConfig
): { vcfContent: string; rows: FormattedGoogleContactRow[] } {
  const rows = buildGoogleContactRows(contacts, config);
  const prefix = config.omitPrefix ? '' : sanitizeTagSegment(config.prefix, 'Temp');
  const roleId = sanitizeTagSegment(config.roleId, 'REQ');
  const categories = prefix
    ? `${escapeVCardText(prefix)},${escapeVCardText(roleId)}`
    : escapeVCardText(roleId);

  const cards = rows.map((row) =>
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${escapeVCardText(row.displayName)}`,
      `N:${escapeVCardText(row.familyName)};${escapeVCardText(row.givenName)};;;`,
      `TEL;TYPE=CELL:${row.phoneValue}`,
      `NOTE:${escapeVCardText(row.notes)}`,
      `CATEGORIES:${categories}`,
      'END:VCARD',
    ].join('\r\n')
  );

  return {
    vcfContent: cards.join('\r\n'),
    rows,
  };
}

// ============================================================================
// OFFICIAL WHATSAPP BUSINESS CLOUD API TYPES & PURE HELPERS
// ============================================================================
export type WhatsAppDeliveryMode = 'web' | 'official_api';
export type WhatsAppOfficialMessageType = 'template' | 'text';

export interface WhatsAppCloudTemplateConfig {
  templateName: string;
  languageCode: string;
  /** Up to 6 body parameter templates; supports {FirstName} and {FullName} tokens */
  bodyParams: string[];
}

export interface WhatsAppCloudSendInput {
  toPhoneDigits: string;
  candidateName: string;
  firstName: string;
  messageType: WhatsAppOfficialMessageType;
  template?: WhatsAppCloudTemplateConfig;
  textBody?: string;
}

export type WhatsAppCloudDispatchStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'stopped';

export interface WhatsAppCloudDispatchRecord {
  candidateId: string;
  name: string;
  phone: string;
  status: WhatsAppCloudDispatchStatus;
  messageId?: string;
  detail?: string;
  timestamp: string;
}

export interface WhatsAppCloudStatusSummary {
  configured: boolean;
  relayAuthorized?: boolean;
  userLinked?: boolean;
  source?: 'user_linked' | 'owner_env' | 'none';
  apiVersion: string;
  phoneNumberIdPreview: string | null;
  wabaConfigured: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  probeWarning?: string;
}

export interface WhatsAppCloudTemplateSummary {
  name: string;
  language: string;
  status: string;
  category?: string;
  bodyText?: string;
  placeholderCount: number;
}

export function validateWhatsAppTemplateName(name: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = name.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized: '', reason: 'Enter your Meta-approved template name.' };
  }
  if (!/^[a-z0-9_]{1,512}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'Template name may only contain lowercase letters, numbers, and underscores.',
    };
  }
  return { valid: true, normalized };
}

export function validateWhatsAppLanguageCode(code: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = code.trim();
  if (!normalized) {
    return { valid: false, normalized: '', reason: 'Enter a language code (for example en or en_US).' };
  }
  if (!/^[a-zA-Z]{2,3}(?:_[a-zA-Z0-9]{2,4})?$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'Use a standard Meta language code such as en, en_US, or hi.',
    };
  }
  return { valid: true, normalized };
}

export function resolveCandidateTemplateParam(
  rawValue: string,
  candidateName: string,
  firstName: string
): string {
  const safeFirst = firstName.trim() || 'there';
  const safeFull = candidateName.trim() || safeFirst;
  return rawValue
    .replace(/\{FirstName\}/gi, safeFirst)
    .replace(/\{FullName\}/gi, safeFull)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 1024);
}

export function buildWhatsAppCloudPayload(input: WhatsAppCloudSendInput):
  | {
      ok: true;
      payload: Record<string, unknown>;
      resolvedPreviewText: string;
    }
  | {
      ok: false;
      error: string;
    } {
  const phoneCheck = normalizePhoneNumber(input.toPhoneDigits);
  if (!phoneCheck.valid) {
    return {
      ok: false,
      error: phoneCheck.reason || 'Invalid WhatsApp phone number.',
    };
  }

  if (input.messageType === 'template') {
    const tplName = validateWhatsAppTemplateName(input.template?.templateName || '');
    if (!tplName.valid) {
      return { ok: false, error: tplName.reason || 'Invalid template name.' };
    }
    const langCode = validateWhatsAppLanguageCode(input.template?.languageCode || 'en');
    if (!langCode.valid) {
      return { ok: false, error: langCode.reason || 'Invalid template language code.' };
    }

    const rawParams = Array.isArray(input.template?.bodyParams)
      ? input.template.bodyParams.slice(0, 6)
      : [];
    const resolvedParams = rawParams
      .map((val) => resolveCandidateTemplateParam(String(val ?? ''), input.candidateName, input.firstName))
      .filter((val) => val.length > 0);

    const templateObj: Record<string, unknown> = {
      name: tplName.normalized,
      language: { code: langCode.normalized },
    };

    if (resolvedParams.length > 0) {
      templateObj.components = [
        {
          type: 'body',
          parameters: resolvedParams.map((text) => ({
            type: 'text',
            text,
          })),
        },
      ];
    }

    const resolvedPreviewText =
      resolvedParams.length > 0
        ? `[Template: ${tplName.normalized} (${langCode.normalized})] Params: ${resolvedParams.join(' | ')}`
        : `[Template: ${tplName.normalized} (${langCode.normalized})]`;

    return {
      ok: true,
      payload: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phoneCheck.normalized,
        type: 'template',
        template: templateObj,
      },
      resolvedPreviewText,
    };
  }

  const trimmedBody = (input.textBody || '').trim();
  if (!trimmedBody) {
    return {
      ok: false,
      error: 'Session text message body cannot be empty.',
    };
  }
  if (trimmedBody.length > 4096) {
    return {
      ok: false,
      error: 'WhatsApp Cloud API text messages must be 4,096 characters or fewer.',
    };
  }

  return {
    ok: true,
    payload: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phoneCheck.normalized,
      type: 'text',
      text: {
        preview_url: false,
        body: trimmedBody,
      },
    },
    resolvedPreviewText: trimmedBody,
  };
}

export function generateWhatsAppCloudDispatchCsv(
  records: ReadonlyArray<WhatsAppCloudDispatchRecord>
): string {
  const headers = ['Candidate Name', 'Phone', 'Status', 'Message ID', 'Detail', 'Timestamp'];
  const lines = [headers.join(',')];
  for (const r of records) {
    lines.push(
      [
        escapeCsvCell(r.name),
        escapeCsvCell(`+${r.phone.replace(/^\+/, '')}`),
        escapeCsvCell(r.status),
        escapeCsvCell(r.messageId || ''),
        escapeCsvCell(r.detail || ''),
        escapeCsvCell(r.timestamp),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}


