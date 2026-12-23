import crypto from 'crypto';
import type { BrainCandidateInput, RedactionSummary } from '../src/data/brainTypes.ts';

export interface BlindedCandidate {
  code: string;
  candidateId: string;
  blindedText: string;
  redaction: RedactionSummary;
  nameTokens: string[];
}

export interface PrivacyVaultEntry {
  code: string;
  candidateId: string;
  candidateName: string;
  fileName?: string;
  redaction: RedactionSummary;
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /(?:https?:\/\/|www\.)[^\s,;<>()"']+/gi;
const SOCIAL_RE = /\b(?:linkedin|github|gitlab|behance|dribbble|twitter|x|instagram|facebook)\.com\/[^\s,;<>()"']*/gi;
const HANDLE_RE = /(?:^|\s)@[a-zA-Z0-9_.-]{3,32}\b/g;
// Phone numbers (international, +91, formatted 10-digit, avoiding 4-digit years)
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?){2,4}\d{3,4}\b/g;
// Government / privacy IDs (Aadhaar 12-digit grouped, PAN ABCDE1234F, SSN, Passport label)
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const AADHAAR_RE = /\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const DOB_LINE_RE = /^(?:\s*(?:d\.?o\.?b\.?|date\s+of\s+birth|birth\s*date|passport(?:\s*(?:no|number))?|aadhaa?r(?:\s*(?:no|number))?|pan\s*(?:no|number|card)?|ssn|marital\s+status|gender|sex|nationality|religion|caste|father['’]?s?\s+name|mother['’]?s?\s+name)\s*[:\-–—]\s*.*|.*\b(?:d\.?o\.?b\.?|date\s+of\s+birth|birth\s*date|marital\s+status|father['’]?s?\s+name|mother['’]?s?\s+name)\b.*)$/gim;
const ADDRESS_LINE_RE = /^(?:\s*(?:home|permanent|current|residential|mailing|present|correspondence)?\s*(?:address|residence)\s*[:\-–—]\s*.*|.*\b(?:pin\s*code|pincode|zip\s*code|postal\s*code|flat\s*no\.?|house\s*no\.?|door\s*no\.?)\b.*)$/gim;
const CONTACT_HEADER_RE = /^(?:\s*(?:name|candidate|applicant|email|e-mail|mail|phone|mobile|mob|tel|contact|cell|whatsapp|linkedin|portfolio|website)\s*[:\-–—]\s*.*)$/gim;

const PROTECTED_SKILL_WORDS = new Set([
  'java',
  'react',
  'node',
  'python',
  'sales',
  'data',
  'cloud',
  'spring',
  'angular',
  'docker',
  'senior',
  'junior',
  'lead',
  'manager',
  'engineer',
  'developer',
  'analyst',
  'resume',
  'profile',
  'candidate',
  'updated',
  'final',
  'latest',
  'new',
  'copy',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function makeAnonymousCode(candidateId: string, text: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${candidateId}:${text.slice(0, 400)}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `TF-C-${hash}`;
}

function extractNameTokens(candidateName: string, fileName?: string): string[] {
  const combined = `${candidateName || ''} ${(fileName || '').replace(/\.(pdf|docx|txt|md)$/i, '')}`;
  const raw = combined
    .split(/[^a-zA-Z]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !PROTECTED_SKILL_WORDS.has(t.toLowerCase()));
  return Array.from(new Set(raw)).slice(0, 8);
}

function countAndReplace(text: string, re: RegExp, replacement: string): { next: string; count: number } {
  let count = 0;
  const clone = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const next = text.replace(clone, (match) => {
    // Avoid stripping plain 4-digit years or tiny numbers when matching phones
    if (re === PHONE_RE) {
      const digits = match.replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 15) return match;
    }
    count += 1;
    return replacement;
  });
  return { next, count };
}

export function detectPiiLeaks(text: string, knownNameTokens: string[] = []): string[] {
  const leaks: string[] = [];
  const clean = String(text || '');
  if (!clean) return leaks;

  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(clean)) {
    leaks.push('email address');
  }
  if (/(?:https?:\/\/|www\.)[^\s,;<>()"']+/i.test(clean) || /\b(?:linkedin|github)\.com\//i.test(clean)) {
    leaks.push('profile URL / LinkedIn');
  }
  const phoneMatches = clean.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?){2,4}\d{3,4}\b/g) || [];
  if (phoneMatches.some((m) => {
    const d = m.replace(/\D/g, '');
    return d.length >= 10 && d.length <= 14;
  })) {
    leaks.push('phone number');
  }
  if (/\b[A-Z]{5}\d{4}[A-Z]\b/.test(clean) || /\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/.test(clean) || /\b\d{3}-\d{2}-\d{4}\b/.test(clean)) {
    leaks.push('government ID pattern');
  }
  for (const tok of knownNameTokens) {
    if (tok.length < 4) continue;
    const re = new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i');
    if (re.test(clean)) {
      leaks.push('candidate name token');
      break;
    }
  }
  return Array.from(new Set(leaks));
}

export function blindCandidateForAiBrain(input: BrainCandidateInput): {
  blinded: BlindedCandidate;
  vaultEntry: PrivacyVaultEntry;
} {
  const code = makeAnonymousCode(input.id, input.text);
  const nameTokens = extractNameTokens(input.name, input.fileName);

  let text = String(input.text || '');

  // 1. Strip labeled contact/personal header lines first
  const rContact = countAndReplace(text, CONTACT_HEADER_RE, '[REDACTED_CONTACT]');
  text = rContact.next;

  const rDob = countAndReplace(text, DOB_LINE_RE, '[REDACTED_PERSONAL]');
  text = rDob.next;

  const rAddr = countAndReplace(text, ADDRESS_LINE_RE, '[REDACTED_ADDRESS]');
  text = rAddr.next;

  // 2. Strip emails
  const rEmail = countAndReplace(text, EMAIL_RE, '[REDACTED_EMAIL]');
  text = rEmail.next;

  // 3. Strip URLs, LinkedIn, GitHub, portfolios & @handles
  const rSocial = countAndReplace(text, SOCIAL_RE, '[REDACTED_PROFILE_URL]');
  text = rSocial.next;
  const rUrl = countAndReplace(text, URL_RE, '[REDACTED_URL]');
  text = rUrl.next;
  const rHandle = countAndReplace(text, HANDLE_RE, ' [REDACTED_HANDLE]');
  text = rHandle.next;

  // 4. Strip phone numbers
  const rPhone = countAndReplace(text, PHONE_RE, '[REDACTED_PHONE]');
  text = rPhone.next;

  // 5. Strip ID patterns (PAN, Aadhaar, SSN)
  const rPan = countAndReplace(text, PAN_RE, '[REDACTED_ID]');
  text = rPan.next;
  const rAadhaar = countAndReplace(text, AADHAAR_RE, '[REDACTED_ID]');
  text = rAadhaar.next;
  const rSsn = countAndReplace(text, SSN_RE, '[REDACTED_ID]');
  text = rSsn.next;

  // 6. Strip known candidate name tokens (from filename or entered name)
  let nameHitsRemoved = 0;
  for (const tok of nameTokens) {
    const tokRe = new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'gi');
    text = text.replace(tokRe, () => {
      nameHitsRemoved += 1;
      return '[CANDIDATE]';
    });
  }

  // 7. Also scrub top-line standalone full name header if it looks like "First Last" (2-3 capitalized words, no tech keywords)
  const lines = text.split('\n');
  if (lines.length > 0) {
    const first = lines[0].trim();
    if (
      /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z]+){1,2}$/.test(first) &&
      !/(engineer|developer|manager|analyst|architect|consultant|summary|profile|resume|experience|skills|sales|lead)/i.test(first)
    ) {
      lines[0] = `[CANDIDATE ${code}]`;
      nameHitsRemoved += 1;
    }
  }
  text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // Prefix strictly with anonymous tracking code
  const finalBlindedText = `CANDIDATE_CODE: ${code}\n${text}`;
  const residual = detectPiiLeaks(finalBlindedText, nameTokens);

  const redaction: RedactionSummary = {
    code,
    emailsRemoved: rEmail.count,
    phonesRemoved: rPhone.count,
    urlsRemoved: rSocial.count + rUrl.count + rHandle.count,
    nameHitsRemoved,
    idPatternsRemoved: rPan.count + rAadhaar.count + rSsn.count + rDob.count,
    addressLinesRemoved: rAddr.count + rContact.count,
    totalRemoved:
      rEmail.count +
      rPhone.count +
      rSocial.count +
      rUrl.count +
      rHandle.count +
      nameHitsRemoved +
      rPan.count +
      rAadhaar.count +
      rSsn.count +
      rDob.count +
      rAddr.count +
      rContact.count,
    preSendLeakFree: residual.length === 0,
  };

  return {
    blinded: {
      code,
      candidateId: input.id,
      blindedText: finalBlindedText,
      redaction,
      nameTokens,
    },
    vaultEntry: {
      code,
      candidateId: input.id,
      candidateName: input.name,
      fileName: input.fileName,
      redaction,
    },
  };
}
