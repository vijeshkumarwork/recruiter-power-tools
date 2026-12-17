import crypto from 'crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import nodemailer from 'nodemailer';
import { extractTextItems } from 'unpdf';
import {
  deduplicateAndNormalizeEmailEntries,
  parseEmailCandidatesFromText,
  type ParsedEmailBatchResult,
} from '../src/lib/emailOutreachCore.ts';

export const MAX_EMAIL_UPLOAD_FILES = 50;

export interface EmailUploadFile {
  filename: string;
  mimetype: string;
  buffer: Buffer;
}

function parseDelimitedRows(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);
  return rows;
}

function entriesFromTabularRows(
  rows: string[][],
  sourceLabel: string
): Array<{ rawEmail: string; nameHint: string; lineIndex: number; source: string }> {
  if (rows.length === 0) return [];

  const headerRow = rows[0].map((c) => c.toLowerCase().trim());
  const emailIdx = headerRow.findIndex((h) => /\b(e-?mail|mail|email\s*address)\b/i.test(h));
  const nameIdx = headerRow.findIndex((h) =>
    /\b(name|candidate|full\s*name|first\s*name)\b/i.test(h)
  );

  const startRow = emailIdx !== -1 || nameIdx !== -1 ? 1 : 0;
  const extracted: Array<{
    rawEmail: string;
    nameHint: string;
    lineIndex: number;
    source: string;
  }> = [];

  for (let r = startRow; r < rows.length; r += 1) {
    const cols = rows[r];
    if (!cols || cols.length === 0) continue;

    let rawEmail = emailIdx !== -1 ? (cols[emailIdx] || '').trim() : '';
    let nameHint = nameIdx !== -1 ? (cols[nameIdx] || '').trim() : '';

    if (!rawEmail) {
      for (const cell of cols) {
        if (cell.includes('@')) {
          rawEmail = cell.trim();
          break;
        }
      }
    }

    if (!nameHint) {
      for (const cell of cols) {
        if (cell !== rawEmail && /[A-Za-z]{2,}/.test(cell) && !cell.includes('@') && !/^\d+$/.test(cell.trim())) {
          nameHint = cell.trim();
          break;
        }
      }
    }

    if (rawEmail) {
      extracted.push({ rawEmail, nameHint, lineIndex: r, source: sourceLabel });
    }
  }

  return extracted;
}

async function extractPdfTextLayoutSorted(buffer: Buffer): Promise<string> {
  const { items } = await extractTextItems(new Uint8Array(buffer));
  const pages: string[] = [];

  for (const pageItems of items) {
    const sorted = [...pageItems].sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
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
    if (currentLine.length > 0) lines.push(currentLine.join(' '));
    pages.push(lines.join('\n'));
  }

  return pages.join('\n\n').trim();
}

function extractNameFromResumeText(text: string, filename: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && l.length <= 55)
    .slice(0, 8);

  const ignoreRx =
    /\b(resume|curriculum vitae|cv|profile|summary|contact|email|phone|mobile|linkedin|github|portfolio|experience|skills)\b|@|\d{4}/i;

  for (const line of lines) {
    const cleaned = line.replace(/[|•·,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (ignoreRx.test(cleaned)) continue;
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length >= 1 && words.length <= 4 && words.every((w) => /^[A-Za-z.'-]+$/.test(w))) {
      return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    }
  }

  return (
    filename
      .replace(/\.(pdf|docx|doc|txt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\b(resume|cv|updated|final|latest)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || ''
  );
}

export async function parseEmailSourceFiles(files: EmailUploadFile[]): Promise<
  ParsedEmailBatchResult & {
    skippedFiles: Array<{ filename: string; reason: string }>;
  }
> {
  const rawEntries: Array<{
    rawEmail: string;
    nameHint: string;
    lineIndex: number;
    source: string;
  }> = [];
  const skippedFiles: Array<{ filename: string; reason: string }> = [];

  for (const file of files.slice(0, MAX_EMAIL_UPLOAD_FILES)) {
    const lower = file.filename.toLowerCase();
    try {
      if (lower.endsWith('.xlsx')) {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(file.buffer as unknown as ArrayBuffer);
        const rows: string[][] = [];
        const sheet = workbook.worksheets[0];
        if (sheet) {
          sheet.eachRow((row) => {
            const vals = (row.values as unknown[]).slice(1).map((v) => {
              if (v === null || v === undefined) return '';
              if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text);
              return String(v);
            });
            if (vals.some((v) => v.trim().length > 0)) rows.push(vals);
          });
        }
        const entries = entriesFromTabularRows(rows, `Excel (${file.filename})`);
        if (entries.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No email addresses found in Excel sheet' });
        } else {
          rawEntries.push(...entries);
        }
      } else if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
        const text = file.buffer.toString('utf8');
        const delimiter: ',' | '\t' = lower.endsWith('.tsv') || (!text.includes(',') && text.includes('\t')) ? '\t' : ',';
        const rows = parseDelimitedRows(text, delimiter);
        const entries = entriesFromTabularRows(rows, `Sheet (${file.filename})`);
        if (entries.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No email addresses found in file' });
        } else {
          rawEntries.push(...entries);
        }
      } else if (lower.endsWith('.pdf') || lower.endsWith('.docx') || lower.endsWith('.txt')) {
        let text = '';
        if (lower.endsWith('.pdf')) {
          text = await extractPdfTextLayoutSorted(file.buffer);
        } else if (lower.endsWith('.docx')) {
          const doc = await mammoth.extractRawText({ buffer: file.buffer });
          text = (doc.value || '').trim();
        } else {
          text = file.buffer.toString('utf8').trim();
        }

        // If TXT file looks like a multi-line candidate list with multiple emails, parse line-by-line
        const emailMatches = text.match(/[^\s,;<>()[\]"]+@[^\s,;<>()[\]"]+/g) || [];
        if (lower.endsWith('.txt') && emailMatches.length > 1) {
          const txtParsed = parseEmailCandidatesFromText(text, `Text (${file.filename})`);
          for (const c of txtParsed.validCandidates) {
            rawEntries.push({
              rawEmail: c.email,
              nameHint: c.fullName,
              lineIndex: 0,
              source: c.source,
            });
          }
          for (const inv of txtParsed.invalidEntries) {
            rawEntries.push({
              rawEmail: inv.rawEmail,
              nameHint: inv.nameHint,
              lineIndex: inv.lineIndex,
              source: `Text (${file.filename})`,
            });
          }
          if (txtParsed.validCandidates.length === 0 && txtParsed.invalidEntries.length === 0) {
            skippedFiles.push({ filename: file.filename, reason: 'No email addresses found in text file' });
          }
        } else if (emailMatches.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No email address found in resume' });
        } else {
          const firstEmailMatch = emailMatches[0];
          if (!firstEmailMatch) {
            skippedFiles.push({ filename: file.filename, reason: 'No email address found in resume' });
          } else {
            const candidateName = extractNameFromResumeText(text, file.filename);
            rawEntries.push({
              rawEmail: firstEmailMatch,
              nameHint: candidateName,
              lineIndex: 0,
              source: `Resume (${file.filename})`,
            });
          }
        }
      } else {
        skippedFiles.push({
          filename: file.filename,
          reason: 'Unsupported file type (use CSV, TSV, XLSX, PDF, DOCX, or TXT)',
        });
      }
    } catch (err) {
      skippedFiles.push({
        filename: file.filename,
        reason: err instanceof Error ? err.message : 'Unable to parse file',
      });
    }
  }

  const result = deduplicateAndNormalizeEmailEntries(rawEntries);
  return {
    ...result,
    skippedFiles,
  };
}

export type SmtpAccountType = 'personal' | 'official';

export type SmtpProviderId =
  | 'outlook_personal'
  | 'outlook_official'
  | 'gmail_smtp'
  | 'zoho'
  | 'yahoo'
  | 'godaddy'
  | 'hostinger'
  | 'custom';

export interface SmtpProviderPreset {
  id: SmtpProviderId;
  label: string;
  host: string;
  port: number;
  accountType: SmtpAccountType;
}

export const SMTP_PROVIDER_PRESETS: Record<SmtpProviderId, SmtpProviderPreset> = {
  outlook_personal: {
    id: 'outlook_personal',
    label: 'Outlook Personal',
    host: 'smtp-mail.outlook.com',
    port: 587,
    accountType: 'personal',
  },
  outlook_official: {
    id: 'outlook_official',
    label: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    accountType: 'official',
  },
  gmail_smtp: {
    id: 'gmail_smtp',
    label: 'Gmail SMTP (App Password)',
    host: 'smtp.gmail.com',
    port: 465,
    accountType: 'personal',
  },
  zoho: {
    id: 'zoho',
    label: 'Zoho Mail',
    host: 'smtp.zoho.com',
    port: 465,
    accountType: 'official',
  },
  yahoo: {
    id: 'yahoo',
    label: 'Yahoo Mail',
    host: 'smtp.mail.yahoo.com',
    port: 465,
    accountType: 'personal',
  },
  godaddy: {
    id: 'godaddy',
    label: 'GoDaddy Workspace',
    host: 'smtpout.secureserver.net',
    port: 465,
    accountType: 'official',
  },
  hostinger: {
    id: 'hostinger',
    label: 'Hostinger Email',
    host: 'smtp.hostinger.com',
    port: 465,
    accountType: 'official',
  },
  custom: {
    id: 'custom',
    label: 'Custom Company SMTP',
    host: '',
    port: 587,
    accountType: 'official',
  },
};

export interface SmtpRuntimeConfig {
  configured: boolean;
  host: string;
  port: number;
  user: string;
  pass: string;
  fromEmail: string;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
  source?: 'user_linked' | 'session_token' | 'owner_env' | 'none';
}

interface EncryptedSmtpVaultRecord {
  iv: string;
  tag: string;
  ciphertext: string;
}

const EPHEMERAL_SMTP_VAULT_KEY = crypto.randomBytes(32);
const userLinkedSmtpVault = new Map<string, EncryptedSmtpVaultRecord>();
const emailRelayRateWindow = new Map<string, { count: number; resetAt: number }>();

const SMTP_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function checkEmailRelayRateLimit(clientKey: string, maxRequests = 120, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = emailRelayRateWindow.get(clientKey);
  if (!entry || now >= entry.resetAt) {
    emailRelayRateWindow.set(clientKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function getSmtpVaultKey(): Buffer {
  const configured = (process.env.CREDENTIAL_VAULT_SECRET || '').trim();
  if (configured) {
    return crypto.createHash('sha256').update(`smtp:${configured}`, 'utf8').digest();
  }
  return EPHEMERAL_SMTP_VAULT_KEY;
}

function isPrivateIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIpAddress(normalized.slice('::ffff:'.length));
    }
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export function isAllowedPublicSmtpHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host || host.length > 253) return false;
  if (net.isIP(host)) {
    return !isPrivateIpAddress(host);
  }
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return false;
  }
  return true;
}

export async function verifyPublicSmtpHostDns(host: string): Promise<boolean> {
  if (!isAllowedPublicSmtpHost(host)) return false;
  if (net.isIP(host)) return !isPrivateIpAddress(host);
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((rec) => !isPrivateIpAddress(rec.address));
  } catch {
    return false;
  }
}

export function inferSmtpHostAndPort(params: {
  email: string;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
  host?: string;
  port?: number;
}): {
  provider: SmtpProviderId;
  accountType: SmtpAccountType;
  host: string;
  port: number;
} {
  const accountType: SmtpAccountType = params.accountType === 'personal' ? 'personal' : 'official';
  const explicitHost = (params.host || '').trim();
  const explicitPort = params.port !== undefined && Number.isFinite(Number(params.port)) && Number(params.port) > 0
    ? Number(params.port)
    : undefined;

  if (explicitHost) {
    const provider: SmtpProviderId = params.provider || 'custom';
    return {
      provider,
      accountType,
      host: explicitHost,
      port: explicitPort || 587,
    };
  }

  if (params.provider && params.provider !== 'custom' && SMTP_PROVIDER_PRESETS[params.provider]) {
    const preset = SMTP_PROVIDER_PRESETS[params.provider];
    return {
      provider: preset.id,
      accountType: params.accountType || preset.accountType,
      host: preset.host,
      port: explicitPort || preset.port,
    };
  }

  const domain = (params.email.split('@')[1] || '').trim().toLowerCase();
  let detectedId: SmtpProviderId =
    accountType === 'personal' ? 'outlook_personal' : 'outlook_official';

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    detectedId = 'gmail_smtp';
  } else if (domain === 'zoho.com' || domain === 'zohomail.com' || domain === 'zoho.in') {
    detectedId = 'zoho';
  } else if (domain.startsWith('yahoo.')) {
    detectedId = 'yahoo';
  } else if (
    domain === 'outlook.com' ||
    domain === 'hotmail.com' ||
    domain === 'live.com' ||
    domain === 'msn.com'
  ) {
    detectedId = 'outlook_personal';
  }

  const preset = SMTP_PROVIDER_PRESETS[detectedId];
  return {
    provider: preset.id,
    accountType: params.accountType || preset.accountType,
    host: preset.host,
    port: explicitPort || preset.port,
  };
}

function encryptUserSmtpCredentials(
  aadContext: string,
  payload: SmtpRuntimeConfig & { exp?: number }
): EncryptedSmtpVaultRecord {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSmtpVaultKey(), iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const plaintext = JSON.stringify({
    host: payload.host,
    port: payload.port,
    user: payload.user,
    pass: payload.pass,
    fromEmail: payload.fromEmail,
    accountType: payload.accountType || 'official',
    provider: payload.provider || 'custom',
    ...(payload.exp ? { exp: payload.exp } : {}),
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptUserSmtpCredentials(
  aadContext: string,
  record: EncryptedSmtpVaultRecord,
  source: 'user_linked' | 'session_token' = 'user_linked'
): SmtpRuntimeConfig | null {
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getSmtpVaultKey(),
      Buffer.from(record.iv, 'base64')
    );
    decipher.setAAD(Buffer.from(aadContext, 'utf8'));
    decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as {
      host?: string;
      port?: number;
      user?: string;
      pass?: string;
      fromEmail?: string;
      accountType?: SmtpAccountType;
      provider?: SmtpProviderId;
      exp?: number;
    };
    if (!parsed.host || !parsed.user || !parsed.pass) return null;
    if (!isAllowedPublicSmtpHost(parsed.host)) return null;
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) return null;

    return {
      configured: true,
      host: parsed.host,
      port: Number(parsed.port) || 587,
      user: parsed.user,
      pass: parsed.pass,
      fromEmail: parsed.fromEmail || parsed.user,
      accountType: parsed.accountType === 'personal' ? 'personal' : 'official',
      provider: parsed.provider || 'custom',
      source,
    };
  } catch {
    return null;
  }
}

export function sealSmtpSessionToken(uid: string, payload: SmtpRuntimeConfig): string {
  const sealed = encryptUserSmtpCredentials(`${uid.trim()}:smtp-session`, {
    ...payload,
    exp: Date.now() + SMTP_SESSION_TTL_MS,
  });
  return `v1.${sealed.iv}.${sealed.tag}.${sealed.ciphertext}`;
}

export function openSmtpSessionToken(uid: string, token?: string): SmtpRuntimeConfig | null {
  if (!uid || !token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  return decryptUserSmtpCredentials(
    `${uid.trim()}:smtp-session`,
    { iv: parts[1], tag: parts[2], ciphertext: parts[3] },
    'session_token'
  );
}

function validateAndBuildSmtpConfig(params: {
  uid: string;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
  email: string;
  username?: string;
  password: string;
  host?: string;
  port?: number;
}):
  | { ok: true; uid: string; runtime: SmtpRuntimeConfig }
  | { ok: false; status: number; error: string } {
  const uid = params.uid.trim();
  const fromEmail = params.email.trim();
  const authUser = (params.username || '').trim() || fromEmail;
  const password = params.password;

  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    return { ok: false, status: 400, error: 'Invalid user identifier.' };
  }
  if (!fromEmail || !fromEmail.includes('@')) {
    return { ok: false, status: 400, error: 'Valid sender email address is required.' };
  }
  if (!password.trim()) {
    return { ok: false, status: 400, error: 'Password or App Password is required.' };
  }

  const inferred = inferSmtpHostAndPort({
    email: fromEmail,
    accountType: params.accountType,
    provider: params.provider,
    host: params.host,
    port: params.port,
  });

  if (!isAllowedPublicSmtpHost(inferred.host)) {
    return { ok: false, status: 400, error: 'Invalid or private SMTP hostname.' };
  }
  if (![25, 465, 587, 2525].includes(inferred.port)) {
    return { ok: false, status: 400, error: 'SMTP port must be 587, 465, 2525, or 25.' };
  }

  return {
    ok: true,
    uid,
    runtime: {
      configured: true,
      host: inferred.host,
      port: inferred.port,
      user: authUser,
      pass: password,
      fromEmail,
      accountType: inferred.accountType,
      provider: inferred.provider,
      source: 'user_linked',
    },
  };
}

export function linkUserSmtpCredentials(params: {
  uid: string;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
  email: string;
  username?: string;
  password: string;
  host?: string;
  port?: number;
}):
  | {
      ok: true;
      fromEmail: string;
      host: string;
      port: number;
      accountType: SmtpAccountType;
      provider: SmtpProviderId;
      smtpSessionToken: string;
    }
  | { ok: false; status: number; error: string } {
  const validated = validateAndBuildSmtpConfig(params);
  if (!validated.ok) return validated;

  const { uid, runtime } = validated;
  userLinkedSmtpVault.set(uid, encryptUserSmtpCredentials(uid, runtime));
  const smtpSessionToken = sealSmtpSessionToken(uid, runtime);

  return {
    ok: true,
    fromEmail: runtime.fromEmail,
    host: runtime.host,
    port: runtime.port,
    accountType: runtime.accountType || 'official',
    provider: runtime.provider || 'custom',
    smtpSessionToken,
  };
}

function buildNodemailerTransportConfig(runtime: SmtpRuntimeConfig) {
  return {
    host: runtime.host,
    port: runtime.port,
    secure: runtime.port === 465,
    requireTLS: runtime.port === 587,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 25_000,
    auth: {
      user: runtime.user,
      pass: runtime.pass,
    },
  };
}

export function mapSmtpConnectionError(err: unknown, host: string, email: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('5.7.139') ||
    lower.includes('basic authentication is disabled') ||
    (lower.includes('535') && (host.includes('office365') || host.includes('outlook')))
  ) {
    return `Microsoft rejected SMTP login for ${email} (Authenticated SMTP or Basic Auth is blocked). Enable "Authenticated SMTP" in Microsoft 365 Admin Center, or use an App Password / custom SMTP server.`;
  }

  if (host.includes('gmail.com') && (lower.includes('535') || lower.includes('invalid login') || lower.includes('username and password not accepted'))) {
    return 'Google rejected standard password SMTP login. Generate a 16-character Google App Password (myaccount.google.com/apppasswords) or connect via the Gmail tab.';
  }

  if (lower.includes('535') || lower.includes('authentication failed') || lower.includes('eauth') || lower.includes('invalid login')) {
    return `SMTP authentication failed for ${email}. Double-check your email, password (or App Password if MFA is enabled), and SMTP username.`;
  }

  if (lower.includes('enotfound') || lower.includes('eai_again')) {
    return `Could not find SMTP server "${host}". Check the server hostname under Server / Port settings.`;
  }

  if (lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('timeout')) {
    return `Timed out connecting to ${host}. Try toggling Port between 587 and 465 under Server / Port settings.`;
  }

  return raw || 'Could not connect to SMTP server.';
}

export async function verifyAndLinkUserSmtpCredentials(params: {
  uid: string;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
  email: string;
  username?: string;
  password: string;
  host?: string;
  port?: number;
}): Promise<
  | {
      ok: true;
      fromEmail: string;
      host: string;
      port: number;
      accountType: SmtpAccountType;
      provider: SmtpProviderId;
      smtpSessionToken: string;
    }
  | { ok: false; status: number; error: string }
> {
  const validated = validateAndBuildSmtpConfig(params);
  if (!validated.ok) return validated;

  const { uid, runtime } = validated;
  const dnsOk = await verifyPublicSmtpHostDns(runtime.host);
  if (!dnsOk) {
    return {
      ok: false,
      status: 400,
      error: `SMTP host "${runtime.host}" could not be resolved to a valid public mail server.`,
    };
  }

  try {
    const transporter = nodemailer.createTransport(buildNodemailerTransportConfig(runtime));
    await transporter.verify();
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: mapSmtpConnectionError(err, runtime.host, runtime.fromEmail),
    };
  }

  userLinkedSmtpVault.set(uid, encryptUserSmtpCredentials(uid, runtime));
  const smtpSessionToken = sealSmtpSessionToken(uid, runtime);

  return {
    ok: true,
    fromEmail: runtime.fromEmail,
    host: runtime.host,
    port: runtime.port,
    accountType: runtime.accountType || 'official',
    provider: runtime.provider || 'custom',
    smtpSessionToken,
  };
}

export function unlinkUserSmtpCredentials(uid: string): boolean {
  return userLinkedSmtpVault.delete(uid.trim());
}

export function getUserLinkedSmtpConfig(uid: string): {
  linked: boolean;
  fromEmail?: string;
  host?: string;
  port?: number;
  accountType?: SmtpAccountType;
  provider?: SmtpProviderId;
} {
  const record = userLinkedSmtpVault.get(uid.trim());
  if (!record) return { linked: false };
  const decrypted = decryptUserSmtpCredentials(uid.trim(), record);
  if (!decrypted) return { linked: false };
  return {
    linked: true,
    fromEmail: decrypted.fromEmail,
    host: decrypted.host,
    port: decrypted.port,
    accountType: decrypted.accountType,
    provider: decrypted.provider,
  };
}

export function getSmtpRelayStatus(): {
  configured: boolean;
  fromEmail: string;
} {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const fromEmail = (process.env.SMTP_FROM || user || '').trim();
  return {
    configured: Boolean(host && user && pass),
    fromEmail,
  };
}

export function resolveSmtpConfigForUid(
  uid: string,
  allowOwnerEnvFallback: boolean,
  smtpSessionToken?: string
): SmtpRuntimeConfig {
  const record = userLinkedSmtpVault.get(uid.trim());
  if (record) {
    const decrypted = decryptUserSmtpCredentials(uid.trim(), record, 'user_linked');
    if (decrypted) return decrypted;
  }

  if (smtpSessionToken) {
    const fromToken = openSmtpSessionToken(uid, smtpSessionToken);
    if (fromToken) return fromToken;
  }

  if (allowOwnerEnvFallback) {
    const owner = getSmtpRelayStatus();
    if (owner.configured) {
      return {
        configured: true,
        host: (process.env.SMTP_HOST || '').trim(),
        port: Number(process.env.SMTP_PORT) || 587,
        user: (process.env.SMTP_USER || '').trim(),
        pass: (process.env.SMTP_PASS || '').trim(),
        fromEmail: owner.fromEmail,
        accountType: 'official',
        provider: 'custom',
        source: 'owner_env',
      };
    }
  }

  return {
    configured: false,
    host: '',
    port: 587,
    user: '',
    pass: '',
    fromEmail: '',
    source: 'none',
  };
}

export async function sendSingleEmailViaSmtp(params: {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
  attachment?: {
    filename: string;
    contentBase64: string;
    contentType?: string;
  };
  smtpConfig?: SmtpRuntimeConfig;
}): Promise<{ ok: true; messageId: string } | { ok: false; status: number; error: string }> {
  const runtime: SmtpRuntimeConfig =
    params.smtpConfig ||
    resolveSmtpConfigForUid('', true);

  if (!runtime.configured) {
    return {
      ok: false,
      status: 503,
      error:
        'No Outlook / SMTP mailbox connected yet. Connect your mailbox (or switch to Gmail) to send.',
    };
  }

  const dnsOk = await verifyPublicSmtpHostDns(runtime.host);
  if (!dnsOk) {
    return {
      ok: false,
      status: 400,
      error: `Blocked SMTP host "${runtime.host}" — must resolve to a valid public mail server.`,
    };
  }

  try {
    const transporter = nodemailer.createTransport(buildNodemailerTransportConfig(runtime));

    const attachments = params.attachment?.contentBase64
      ? [
          {
            filename: params.attachment.filename,
            content: Buffer.from(params.attachment.contentBase64, 'base64'),
            contentType: params.attachment.contentType || 'application/octet-stream',
          },
        ]
      : undefined;

    const info = await transporter.sendMail({
      from: runtime.fromEmail,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      to: params.to,
      subject: params.subject,
      text: params.body,
      attachments,
    });

    return { ok: true, messageId: info.messageId || 'sent' };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: mapSmtpConnectionError(err, runtime.host, runtime.fromEmail),
    };
  }
}
