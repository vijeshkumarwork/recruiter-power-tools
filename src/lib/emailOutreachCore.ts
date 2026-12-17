export type MailClientMode = 'gmail_auto' | 'smtp_auto' | 'outlook_web' | 'outlook_desktop';

export const OFFICIAL_MAIL_WINDOW_NAME = 'official_mail_compose';

export interface EmailTemplateItem {
  id: string;
  name: string;
  subject: string;
  body: string;
  isCustom: boolean;
}

export interface EmailCandidate {
  id: string;
  email: string; // normalized lowercase valid email
  fullName: string; // display label in dispatch log (never injected into message body)
  firstName: string; // preserved only for optional log display
  rawInput: string;
  repaired: boolean;
  source: string;
}

export interface InvalidEmailEntry {
  id: string;
  rawEmail: string;
  nameHint: string;
  reason: string;
  lineIndex: number;
}

export interface ParsedEmailBatchResult {
  validCandidates: EmailCandidate[];
  invalidEntries: InvalidEmailEntry[];
  duplicateCount: number;
  repairedCount: number;
}

export type DispatchStatus = 'queued' | 'sending' | 'sent' | 'skipped' | 'failed' | 'stopped';

export interface EmailDispatchRecord {
  candidate: EmailCandidate;
  status: DispatchStatus;
  sentAt?: string;
  clientUsed?: MailClientMode | 'gmail_api' | 'smtp_relay';
  subjectRendered?: string;
  bodyRendered?: string;
  messageId?: string;
  error?: string;
}

export const DEFAULT_EMAIL_TEMPLATES: EmailTemplateItem[] = [
  {
    id: 'role-invite-ai-tech',
    name: 'Role Invitation — AI / Tech',
    subject: 'Opportunity: Senior AI / Software Engineer Role',
    body: `Hello,

I came across your profile and thought your engineering background aligns closely with a Senior AI / Software Engineer role we are currently hiring for.

Would you be open to a brief 10-minute introductory call this week to discuss the team and scope? Feel free to reply with a convenient time.

Best regards,
Recruiting Team`,
    isCustom: false,
  },
  {
    id: 'quick-follow-up',
    name: 'Quick Follow-Up',
    subject: 'Following up: Engineering role conversation',
    body: `Hello,

Wanted to briefly follow up on my earlier note regarding the engineering opportunity on our team.

If you are exploring new roles or curious to learn more, I would love to share the details in a quick call this week.

Best regards,
Recruiting Team`,
    isCustom: false,
  },
  {
    id: 'passive-talent-checkin',
    name: 'Passive Talent Check-In',
    subject: 'Quick note regarding your background',
    body: `Hello,

I noticed your recent engineering work and wanted to connect directly. Even if you are not actively exploring right now, I would love to keep you posted on high-impact roles tailored to your background.

Let me know if you are open to a quick chat sometime soon.

Best regards,
Recruiting Team`,
    isCustom: false,
  },
];

export const SAMPLE_EMAIL_CANDIDATE_TEXT = [
  'Karthik Menon, karthik.menon@gmail.com',
  'Priya Nair <priya.nair@outlook.com>',
  'Arjun Rao, arjun.rao@gmail.com.',
  "Meera Iyer, meera.iyer@yahoo.co.in';",
  'KARTHIK.MENON@gmail.com',
  'vikram.sharma@techcorp.io',
  'rohan@@broken-domain',
  'sneha@gmai',
].join('\n');

const GENERIC_MAILBOX_PREFIXES = new Set([
  'info',
  'hr',
  'admin',
  'administrator',
  'support',
  'careers',
  'career',
  'jobs',
  'job',
  'contact',
  'hello',
  'hi',
  'hey',
  'noreply',
  'no-reply',
  'donotreply',
  'mail',
  'team',
  'sales',
  'billing',
  'office',
  'recruiting',
  'recruitment',
  'talent',
  'enquiries',
  'inquiry',
]);

const STRICT_EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function repairAndNormalizeEmail(rawInput: string): {
  valid: boolean;
  normalizedEmail: string;
  repaired: boolean;
  reason?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, normalizedEmail: '', repaired: false, reason: 'Empty email' };
  }

  // Strip surrounding brackets, quotes, whitespace, and trailing punctuation typos (e.g. .com., .co.in', .com;)
  const cleaned = trimmed
    .replace(/^[<'"`\s([{\u2018\u201C]+/, '')
    .replace(/[>'"`\s)\]},;:.!\u2019\u201D]+$/, '')
    .toLowerCase();

  const repaired = cleaned !== trimmed.toLowerCase();

  if (!cleaned.includes('@')) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Missing @ symbol' };
  }

  const atCount = (cleaned.match(/@/g) || []).length;
  if (atCount > 1) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Multiple @ symbols' };
  }

  const [localPart, domainPart] = cleaned.split('@');
  if (!localPart || !domainPart) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Incomplete email address' };
  }

  if (localPart.includes('..') || domainPart.includes('..')) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Consecutive dots in address' };
  }

  if (!domainPart.includes('.')) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Missing domain extension (e.g. .com)' };
  }

  const domainLabels = domainPart.split('.');
  const tld = domainLabels[domainLabels.length - 1] || '';
  if (tld.length < 2 || (!/^[a-z]{2,}$/i.test(tld) && !tld.startsWith('xn--'))) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Invalid domain extension' };
  }

  if (!STRICT_EMAIL_REGEX.test(cleaned)) {
    return { valid: false, normalizedEmail: cleaned, repaired, reason: 'Invalid email format' };
  }

  return { valid: true, normalizedEmail: cleaned, repaired };
}

function toTitleWord(token: string): string {
  if (!token) return '';
  return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
}

export function inferFirstNameFromEmail(normalizedEmail: string): string {
  const local = (normalizedEmail.split('@')[0] || '').trim().toLowerCase();
  if (!local || GENERIC_MAILBOX_PREFIXES.has(local)) return '';

  const segments = local
    .split(/[._+-]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (GENERIC_MAILBOX_PREFIXES.has(seg)) continue;
    const alphaLead = seg.replace(/\d+$/, '');
    if (alphaLead.length >= 2 && /^[a-z]+$/i.test(alphaLead)) {
      return toTitleWord(alphaLead);
    }
  }

  return '';
}

export function extractCandidateNames(
  explicitName: string,
  normalizedEmail: string
): { fullName: string; firstName: string } {
  const cleanedExplicit = explicitName
    .replace(/^[<'"`\s]+|[>'"`\s,;|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    cleanedExplicit &&
    /[A-Za-z]{2,}/.test(cleanedExplicit) &&
    !cleanedExplicit.includes('@') &&
    !/^(candidate|unknown|unnamed|email|name)$/i.test(cleanedExplicit)
  ) {
    const tokens = cleanedExplicit.split(' ').filter(Boolean);
    const first = tokens[0].replace(/[^A-Za-z.'-]/g, '');
    const formattedTokens = tokens.map((t) => toTitleWord(t));
    return {
      fullName: formattedTokens.join(' '),
      firstName: first ? toTitleWord(first) : inferFirstNameFromEmail(normalizedEmail),
    };
  }

  const inferred = inferFirstNameFromEmail(normalizedEmail);
  return {
    fullName: inferred,
    firstName: inferred,
  };
}

export function parseEmailCandidatesFromText(
  rawText: string,
  sourceLabel = 'Pasted List'
): ParsedEmailBatchResult {
  const rawTokensFound: Array<{
    rawEmail: string;
    nameHint: string;
    lineIndex: number;
  }> = [];

  const lines = rawText.split(/\r?\n/);
  const emailLikeRx = /[^\s,;<>()[\]"]*@[^\s,;<>()[\]"]*/g;

  lines.forEach((rawLine, lineIndex) => {
    const line = rawLine.trim();
    if (!line) return;

    const matches = [...line.matchAll(emailLikeRx)]
      .map((m) => m[0])
      .filter((tok) => tok.includes('@') && tok.length >= 3);

    if (matches.length === 0) return;

    if (matches.length === 1) {
      const token = matches[0];
      let nameHint = line.replace(token, ' ');
      nameHint = nameHint
        .replace(/[<>()[\]"'\t,;|/]+/g, ' ')
        .replace(/\b(name|email|e-mail|candidate|to|contact)\b[:-]?/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      rawTokensFound.push({ rawEmail: token, nameHint, lineIndex });
      return;
    }

    for (const token of matches) {
      rawTokensFound.push({ rawEmail: token, nameHint: '', lineIndex });
    }
  });

  return deduplicateAndNormalizeEmailEntries(
    rawTokensFound.map((item) => ({
      ...item,
      source: sourceLabel,
    }))
  );
}

export function deduplicateAndNormalizeEmailEntries(
  entries: ReadonlyArray<{
    rawEmail: string;
    nameHint?: string;
    lineIndex?: number;
    source?: string;
  }>
): ParsedEmailBatchResult {
  const byEmail = new Map<string, EmailCandidate>();
  const invalidEntries: InvalidEmailEntry[] = [];
  const seenInvalid = new Set<string>();
  let duplicateCount = 0;
  let repairedCount = 0;

  entries.forEach((entry, idx) => {
    const check = repairAndNormalizeEmail(entry.rawEmail);
    if (!check.valid) {
      const invKey = check.normalizedEmail || entry.rawEmail.trim().toLowerCase();
      if (invKey && !seenInvalid.has(invKey)) {
        seenInvalid.add(invKey);
        invalidEntries.push({
          id: `inv-${idx}-${invKey.replace(/[^a-z0-9]/g, '')}`,
          rawEmail: entry.rawEmail.trim(),
          nameHint: (entry.nameHint || '').trim(),
          reason: check.reason || 'Invalid email address',
          lineIndex: entry.lineIndex ?? idx,
        });
      }
      return;
    }

    const email = check.normalizedEmail;
    if (check.repaired) repairedCount += 1;

    const { fullName, firstName } = extractCandidateNames(entry.nameHint || '', email);
    const existing = byEmail.get(email);

    if (existing) {
      duplicateCount += 1;
      const betterFull =
        fullName.length > existing.fullName.length ? fullName : existing.fullName;
      const betterFirst =
        fullName.length > existing.fullName.length && firstName
          ? firstName
          : existing.firstName || firstName;

      byEmail.set(email, {
        ...existing,
        fullName: betterFull,
        firstName: betterFirst,
        repaired: existing.repaired || check.repaired,
      });
      return;
    }

    byEmail.set(email, {
      id: email,
      email,
      fullName,
      firstName,
      rawInput: entry.rawEmail.trim(),
      repaired: check.repaired,
      source: entry.source || 'List',
    });
  });

  return {
    validCandidates: [...byEmail.values()],
    invalidEntries,
    duplicateCount,
    repairedCount,
  };
}

/**
 * Preserves the user's exact authored Subject and Message Body verbatim without
 * injecting any candidate name ("Hello XXXXX" is left completely up to the user).
 */
export function personalizeEmailContent(
  subjectTemplate: string,
  bodyTemplate: string,
  _firstName?: string
): { subject: string; body: string } {
  return {
    subject: subjectTemplate.trim(),
    body: bodyTemplate.trim(),
  };
}

export function buildMailLaunchUrl(params: {
  client: 'outlook_web' | 'outlook_desktop';
  toEmail: string;
  subject: string;
  body: string;
}): string {
  const email = params.toEmail.trim().toLowerCase();
  const encSubject = encodeURIComponent(params.subject);
  const encBody = encodeURIComponent(params.body);

  if (params.client === 'outlook_desktop') {
    return `mailto:${email}?subject=${encSubject}&body=${encBody}`;
  }

  return `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(email)}&subject=${encSubject}&body=${encBody}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function wrapBase64Lines(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += 76) {
    lines.push(clean.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeHeaderSubject(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const b64 = bytesToBase64(new TextEncoder().encode(clean));
  return `=?UTF-8?B?${b64}?=`;
}

export interface EmailMimeAttachment {
  filename: string;
  contentBase64: string;
  contentType?: string;
}

/**
 * Builds an RFC 2822 raw MIME message encoded as base64url for Gmail API users.messages.send.
 * Always addresses a single candidate in the To: header (never BCC).
 */
export function buildRawMimeEmail(params: {
  toEmail: string;
  subject: string;
  body: string;
  replyTo?: string;
  attachment?: EmailMimeAttachment;
}): string {
  const toClean = sanitizeHeaderValue(params.toEmail).toLowerCase();
  const replyToClean = params.replyTo ? sanitizeHeaderValue(params.replyTo).toLowerCase() : '';
  const encodedSubject = encodeMimeHeaderSubject(params.subject);
  const bodyNormalized = params.body.replace(/\r?\n/g, '\r\n');
  const bodyBase64 = wrapBase64Lines(
    bytesToBase64(new TextEncoder().encode(bodyNormalized))
  );

  const optionalHeaders = replyToClean ? [`Reply-To: ${replyToClean}`] : [];
  let rawMime: string;

  if (params.attachment?.contentBase64) {
    const boundary = `rp_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const safeFilename = sanitizeHeaderValue(params.attachment.filename || 'JD_Attachment').replace(/"/g, "'");
    const mimeType = sanitizeHeaderValue(
      params.attachment.contentType || 'application/octet-stream'
    );
    const wrappedAttachment = wrapBase64Lines(params.attachment.contentBase64);

    rawMime = [
      `To: ${toClean}`,
      ...optionalHeaders,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      bodyBase64,
      '',
      `--${boundary}`,
      `Content-Type: ${mimeType}; name="${safeFilename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      '',
      wrappedAttachment,
      `--${boundary}--`,
    ].join('\r\n');
  } else {
    rawMime = [
      `To: ${toClean}`,
      ...optionalHeaders,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      bodyBase64,
    ].join('\r\n');
  }

  return toBase64Url(new TextEncoder().encode(rawMime));
}

export class GmailSendAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GmailSendAuthError';
  }
}

export const GMAIL_API_TIMEOUT_MS = 25_000;
const MAX_GMAIL_SIMPLE_ATTACHMENT_BYTES = 3_500_000;

export async function sendSingleEmailViaGmailApi(params: {
  accessToken: string;
  toEmail: string;
  subject: string;
  body: string;
  replyTo?: string;
  attachment?: EmailMimeAttachment;
  signal?: AbortSignal;
}): Promise<{ messageId: string }> {
  if (!params.accessToken) {
    throw new GmailSendAuthError('Gmail session expired or missing access token.');
  }

  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (params.attachment?.contentBase64) {
    const estimatedBytes = Math.floor((params.attachment.contentBase64.length * 3) / 4);
    if (estimatedBytes > MAX_GMAIL_SIMPLE_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${params.attachment.filename}" exceeds the 3.5 MB browser send limit. Please compress or attach a smaller JD file.`
      );
    }
  }

  const raw = buildRawMimeEmail({
    toEmail: params.toEmail,
    subject: params.subject,
    body: params.body,
    replyTo: params.replyTo,
    attachment: params.attachment,
  });

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, GMAIL_API_TIMEOUT_MS);

  const onCallerAbort = () => {
    timeoutController.abort();
  };
  params.signal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
      signal: timeoutController.signal,
    });

    if (res.status === 401) {
      throw new GmailSendAuthError(
        'Your Google authorization expired (401). Please sign in again to continue sending.'
      );
    }

    if (!res.ok) {
      let errDetail = `Gmail API error (${res.status})`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) errDetail = errJson.error.message;
      } catch {
        // ignore json parse failure
      }

      if (
        res.status === 403 &&
        /(insufficient|permission|scope|not been used in project|disabled|accessNotConfigured)/i.test(
          errDetail
        )
      ) {
        throw new GmailSendAuthError(
          `Gmail permission or API issue (403): ${errDetail}`
        );
      }

      throw new Error(errDetail);
    }

    const payload = (await res.json()) as { id?: string };
    return { messageId: payload.id || 'sent' };
  } catch (err) {
    if (timedOut) {
      throw new Error(
        'Gmail send request timed out after 25s. Please check your internet connection and retry.'
      );
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onCallerAbort);
  }
}

const QUALITY_BLOCK_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  {
    rx: /\b(registration\s+fee|security\s+deposit|pay\s+to\s+apply|processing\s+fee|training\s+fee|refundable\s+deposit)\b/i,
    reason: 'Blocked: Fee-for-job or deposit wording violates recruiting compliance.',
  },
  {
    rx: /\b(send\s+otp|share\s+otp|bank\s+pin|cvv|atm\s+pin|double\s+your\s+money)\b/i,
    reason: 'Blocked: Sensitive credential or scam phrasing detected.',
  },
  {
    rx: /\b(fuck|shit|bitch|asshole|motherfucker|cunt)\b/i,
    reason: 'Blocked: Profanity or abusive language is not permitted in official outreach.',
  },
];

export function validateEmailLaunchQuality(params: {
  validCandidatesCount: number;
  subject: string;
  body: string;
}): { ok: boolean; reason?: string } {
  if (params.validCandidatesCount <= 0) {
    return {
      ok: false,
      reason: 'Add at least 1 valid candidate email address in Step 2 before sending.',
    };
  }
  if (!params.subject.trim()) {
    return {
      ok: false,
      reason: 'Enter an email Subject line in Step 1 before launching outreach.',
    };
  }
  if (!params.body.trim()) {
    return {
      ok: false,
      reason: 'Enter an email Message Body in Step 1 before launching outreach.',
    };
  }

  const combined = `${params.subject}\n${params.body}`;
  for (const rule of QUALITY_BLOCK_PATTERNS) {
    if (rule.rx.test(combined)) {
      return { ok: false, reason: rule.reason };
    }
  }

  return { ok: true };
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r?\n/g, ' ');
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateEmailDispatchCsv(records: ReadonlyArray<EmailDispatchRecord>): string {
  const headers = ['Order', 'Candidate Name', 'Email', 'Mail Client', 'Status', 'Timestamp', 'Subject'];
  const lines = [headers.join(',')];

  records.forEach((rec, idx) => {
    lines.push(
      [
        String(idx + 1),
        escapeCsvCell(rec.candidate.fullName || rec.candidate.firstName || '—'),
        escapeCsvCell(rec.candidate.email),
        escapeCsvCell(rec.clientUsed || '—'),
        escapeCsvCell(rec.status),
        escapeCsvCell(rec.sentAt || '—'),
        escapeCsvCell(rec.subjectRendered || '—'),
      ].join(',')
    );
  });

  return lines.join('\r\n');
}
