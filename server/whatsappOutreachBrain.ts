import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { extractTextItems } from 'unpdf';
import {
  buildWhatsAppCloudPayload,
  checkMessageCompliance,
  checkTemplateParamsCompliance,
  deriveFirstName,
  mergeAndDeduplicateContacts,
  normalizePhoneNumber,
  parseContactsFromRawText,
  type ComplianceResult,
  type ParsedContactCandidate,
  type WhatsAppCloudSendInput,
  type WhatsAppCloudStatusSummary,
  type WhatsAppCloudTemplateSummary,
} from '../src/lib/whatsappOutreachCore.ts';

export const MAX_OUTREACH_UPLOAD_FILES = 50;
const OLLAMA_BASE_URL = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';
const META_GRAPH_ORIGIN = 'https://graph.facebook.com';
const DEFAULT_WA_API_VERSION = 'v21.0';


export interface OutreachUploadFile {
  filename: string;
  mimetype: string;
  buffer: Buffer;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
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
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') i += 1;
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

function contactsFromTabularRows(
  rows: string[][],
  sourceLabel: string
): ParsedContactCandidate[] {
  if (rows.length === 0) return [];

  const headerRow = rows[0].map((c) => c.toLowerCase().trim());
  const nameIdx = headerRow.findIndex((h) =>
    /\b(name|candidate|full\s*name|first\s*name)\b/i.test(h)
  );
  const phoneIdx = headerRow.findIndex((h) =>
    /\b(phone|mobile|whatsapp|wa|contact|number|tel)\b/i.test(h)
  );

  const startRow = nameIdx !== -1 || phoneIdx !== -1 ? 1 : 0;
  const out: ParsedContactCandidate[] = [];

  for (let r = startRow; r < rows.length; r += 1) {
    const cols = rows[r];
    if (!cols || cols.length === 0) continue;

    let rawName = nameIdx !== -1 ? cols[nameIdx] || '' : '';
    let rawPhone = phoneIdx !== -1 ? cols[phoneIdx] || '' : '';

    // Heuristic fallback if headers were absent
    if (!rawPhone) {
      for (const cell of cols) {
        if (cell.replace(/\D/g, '').length >= 7) {
          rawPhone = cell;
          break;
        }
      }
    }
    if (!rawName) {
      for (const cell of cols) {
        if (cell !== rawPhone && /[A-Za-z]{2,}/.test(cell) && !cell.includes('@')) {
          rawName = cell;
          break;
        }
      }
    }

    if (!rawPhone) continue;
    const cleanName = rawName.trim() || 'Candidate';
    const norm = normalizePhoneNumber(rawPhone);
    const id = norm.normalized || `inv-${r}-${rawPhone.replace(/\W/g, '')}`;

    out.push({
      id,
      name: cleanName,
      firstName: deriveFirstName(cleanName),
      rawPhone: rawPhone.trim(),
      normalizedPhone: norm.normalized,
      valid: norm.valid,
      invalidReason: norm.reason,
      sources: [sourceLabel],
      checked: norm.valid,
      status: norm.valid ? 'pending' : 'not_on_whatsapp',
    });
  }

  return out;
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
      return words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    }
  }

  return (
    filename
      .replace(/\.(pdf|docx|txt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\b(resume|cv|updated|final|latest)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Candidate'
  );
}

export async function parseOutreachFiles(files: OutreachUploadFile[]): Promise<{
  validContacts: ParsedContactCandidate[];
  invalidContacts: ParsedContactCandidate[];
  mergedDuplicatesCount: number;
  skippedFiles: Array<{ filename: string; reason: string }>;
}> {
  const extractedAll: ParsedContactCandidate[] = [];
  const skippedFiles: Array<{ filename: string; reason: string }> = [];

  for (const file of files.slice(0, MAX_OUTREACH_UPLOAD_FILES)) {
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
        const contacts = contactsFromTabularRows(rows, `Excel (${file.filename})`);
        if (contacts.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No phone numbers found in workbook' });
        } else {
          extractedAll.push(...contacts);
        }
      } else if (lower.endsWith('.csv')) {
        const rows = parseCsvRows(file.buffer.toString('utf8'));
        const contacts = contactsFromTabularRows(rows, `CSV (${file.filename})`);
        if (contacts.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No phone numbers found in CSV' });
        } else {
          extractedAll.push(...contacts);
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

        const candidateName = extractNameFromResumeText(text, file.filename);
        const phones = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{3,6}(?:[\s.-]?\d{2,4})?/g) || [];
        const rawPhones = phones.filter((p) => {
          const digits = p.replace(/\D/g, '');
          if (digits.length < 7 || digits.length > 15) return false;
          if (/^(19|20)\d{2}/.test(digits) && digits.length === 8) return false;
          return true;
        });

        if (rawPhones.length === 0) {
          skippedFiles.push({ filename: file.filename, reason: 'No phone number found in resume' });
        } else {
          for (const rawPhone of rawPhones.slice(0, 2)) {
            const norm = normalizePhoneNumber(rawPhone);
            extractedAll.push({
              id: norm.normalized || `inv-${file.filename}-${rawPhone.replace(/\W/g, '')}`,
              name: candidateName,
              firstName: deriveFirstName(candidateName),
              rawPhone: rawPhone.trim(),
              normalizedPhone: norm.normalized,
              valid: norm.valid,
              invalidReason: norm.reason,
              sources: [`Resume (${file.filename})`],
              checked: norm.valid,
              status: norm.valid ? 'pending' : 'not_on_whatsapp',
            });
          }
        }
      } else {
        // Attempt raw text fallback for unknown small files? No, enforce clean formats
        const fallback = parseContactsFromRawText(file.buffer.toString('utf8'), file.filename);
        if (fallback.length === 0) {
          skippedFiles.push({
            filename: file.filename,
            reason: 'Unsupported file format (use PDF, DOCX, XLSX, CSV, or TXT)',
          });
        } else {
          extractedAll.push(...fallback);
        }
      }
    } catch (err) {
      skippedFiles.push({
        filename: file.filename,
        reason: err instanceof Error ? err.message : 'Unable to parse file',
      });
    }
  }

  const merged = mergeAndDeduplicateContacts([], extractedAll);
  return {
    ...merged,
    skippedFiles,
  };
}

export async function runComplianceCheckWithOptionalOllama(
  draft: string
): Promise<ComplianceResult & { engine: 'deterministic' | 'deterministic+ollama' }> {
  const deterministic = checkMessageCompliance(draft);
  if (!deterministic.approved) {
    return { ...deterministic, engine: 'deterministic' };
  }

  // Optional local Ollama secondary check (zero cost, safe 800ms ping fallback)
  try {
    const pingController = new AbortController();
    const pingTimer = setTimeout(() => pingController.abort(), 800);
    const tagsRes = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: pingController.signal });
    clearTimeout(pingTimer);

    if (!tagsRes.ok) {
      return { ...deterministic, engine: 'deterministic' };
    }
    const tagsJson = (await tagsRes.json()) as { models?: Array<{ name?: string }> };
    const model = tagsJson.models?.find((m) => typeof m.name === 'string')?.name || OLLAMA_MODEL;

    const genController = new AbortController();
    const genTimer = setTimeout(() => genController.abort(), 10_000);
    const genRes = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: { temperature: 0 },
        prompt: `You are a recruiting message safety moderator. Check if this WhatsApp recruiting message contains abuse, harassment, hate speech, threats, job-fee scams, phishing, or spam. Return JSON: {"approved": boolean, "severity": "none" | "warning" | "severe", "violations": string[]}.\n\nMessage:\n${draft.slice(0, 2000)}`,
      }),
      signal: genController.signal,
    });
    clearTimeout(genTimer);

    if (!genRes.ok) {
      return { ...deterministic, engine: 'deterministic' };
    }
    const genData = (await genRes.json()) as { response?: string };
    if (!genData.response) {
      return { ...deterministic, engine: 'deterministic' };
    }

    const parsed = JSON.parse(genData.response) as Partial<ComplianceResult>;
    if (typeof parsed.approved === 'boolean' && !parsed.approved) {
      return {
        approved: false,
        severity: parsed.severity === 'severe' ? 'severe' : 'warning',
        violations:
          Array.isArray(parsed.violations) && parsed.violations.length > 0
            ? parsed.violations.map(String)
            : ['Flagged by local Ollama compliance review.'],
        engine: 'deterministic+ollama',
      };
    }

    return { ...deterministic, engine: 'deterministic+ollama' };
  } catch {
    return { ...deterministic, engine: 'deterministic' };
  }
}

// ============================================================================
// OFFICIAL WHATSAPP BUSINESS CLOUD API (META GRAPH API — SERVER PROXY ONLY)
// ============================================================================
function readFirebaseWebApiKey(): string | null {
  const fromEnv = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { apiKey?: unknown };
    return typeof raw.apiKey === 'string' && raw.apiKey.trim() ? raw.apiKey.trim() : null;
  } catch {
    return null;
  }
}

export async function verifyFirebaseBearerToken(
  authorizationHeader: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: true; uid: string; email?: string } | { ok: false; status: number; error: string }> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required. Please sign in again.' };
  }
  const idToken = authorizationHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const apiKey = readFirebaseWebApiKey();
  if (!apiKey) {
    return { ok: false, status: 500, error: 'Firebase configuration missing on server.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      return { ok: false, status: 401, error: 'Session expired or unauthorized. Please sign in again.' };
    }
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean; disabled?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || user.disabled) {
      return { ok: false, status: 401, error: 'Active recruiter account required.' };
    }
    if (user.emailVerified === false) {
      return { ok: false, status: 403, error: 'Verify your workspace email before using Official API send.' };
    }
    return { ok: true, uid: user.localId, email: user.email };
  } catch {
    return { ok: false, status: 503, error: 'Unable to verify recruiter session right now.' };
  } finally {
    clearTimeout(timer);
  }
}

const DEFAULT_BOOTSTRAP_ADMIN_EMAIL = 'vijeshkumar.work@gmail.com';

function readFirebaseProjectMetadata(): { projectId: string; databaseId: string } | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: unknown;
      firestoreDatabaseId?: unknown;
    };
    const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    const databaseId =
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : '(default)';
    return projectId ? { projectId, databaseId } : null;
  } catch {
    return null;
  }
}

function parseCommaListEnv(raw: string | undefined): Set<string> {
  return new Set(
    (raw || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export async function isAuthorizedForOwnerServerRelays(
  params: { uid: string; email?: string; idToken: string },
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const normalizedEmail = (params.email || '').trim().toLowerCase();
  const adminEmails = new Set<string>([DEFAULT_BOOTSTRAP_ADMIN_EMAIL]);
  for (const e of parseCommaListEnv(process.env.ADMIN_EMAILS)) {
    adminEmails.add(e.toLowerCase());
  }
  if (normalizedEmail && adminEmails.has(normalizedEmail)) {
    return true;
  }

  const allowedUids = parseCommaListEnv(process.env.SERVER_RELAY_ALLOWED_UIDS);
  if (allowedUids.has(params.uid)) {
    return true;
  }

  // Fallback: check Firestore /admins/{uid} using the caller's own verified ID token (allowed by firestore.rules)
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.uid)) {
    return false;
  }
  const meta = readFirebaseProjectMetadata();
  if (!meta) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      meta.projectId
    )}/databases/${encodeURIComponent(meta.databaseId)}/documents/admins/${encodeURIComponent(
      params.uid
    )}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${params.idToken}` },
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyOwnerOrAuthorizedRelay(
  authorizationHeader: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; uid: string; email?: string; relayAuthorized: true }
  | { ok: false; status: number; error: string }
> {
  const authResult = await verifyFirebaseBearerToken(authorizationHeader, fetchImpl);
  if (!authResult.ok) return authResult;

  const idToken = authorizationHeader!.slice('Bearer '.length).trim();
  const allowed = await isAuthorizedForOwnerServerRelays(
    { uid: authResult.uid, email: authResult.email, idToken },
    fetchImpl
  );
  if (!allowed) {
    return {
      ok: false,
      status: 403,
      error:
        'Server-side SMTP & Official WhatsApp Cloud API credentials are protected for the workspace owner. Use your own Gmail (Auto) or WhatsApp Web option instead — zero server config required.',
    };
  }

  return {
    ok: true,
    uid: authResult.uid,
    email: authResult.email,
    relayAuthorized: true,
  };
}

export interface WhatsAppCloudRuntimeConfig {
  configured: boolean;
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  wabaId: string;
  appSecret?: string;
  source?: 'user_linked' | 'owner_env' | 'none';
  configError?: string;
}

interface EncryptedUserVaultRecord {
  iv: string;
  tag: string;
  ciphertext: string;
}

const EPHEMERAL_VAULT_KEY = crypto.randomBytes(32);
const userLinkedWhatsAppVault = new Map<string, EncryptedUserVaultRecord>();

function getCredentialVaultKey(): Buffer {
  const configured = (process.env.CREDENTIAL_VAULT_SECRET || '').trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_VAULT_KEY;
}

function encryptUserCredentials(uid: string, payload: WhatsAppCloudRuntimeConfig): EncryptedUserVaultRecord {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getCredentialVaultKey(), iv);
  cipher.setAAD(Buffer.from(uid, 'utf8'));
  const plaintext = JSON.stringify({
    accessToken: payload.accessToken,
    phoneNumberId: payload.phoneNumberId,
    wabaId: payload.wabaId,
    appSecret: payload.appSecret || '',
    apiVersion: payload.apiVersion,
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptUserCredentials(uid: string, record: EncryptedUserVaultRecord): WhatsAppCloudRuntimeConfig | null {
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getCredentialVaultKey(),
      Buffer.from(record.iv, 'base64')
    );
    decipher.setAAD(Buffer.from(uid, 'utf8'));
    decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as {
      accessToken?: string;
      phoneNumberId?: string;
      wabaId?: string;
      appSecret?: string;
      apiVersion?: string;
    };
    if (!parsed.accessToken || !parsed.phoneNumberId) return null;
    return {
      configured: true,
      accessToken: parsed.accessToken,
      phoneNumberId: parsed.phoneNumberId,
      wabaId: parsed.wabaId || '',
      appSecret: parsed.appSecret || '',
      apiVersion: parsed.apiVersion || DEFAULT_WA_API_VERSION,
      source: 'user_linked',
    };
  } catch {
    return null;
  }
}

export function computeMetaAppSecretProof(accessToken: string, appSecret?: string): string | null {
  const cleanSecret = (appSecret || '').trim();
  const cleanToken = (accessToken || '').trim();
  if (!cleanSecret || !cleanToken) return null;
  return crypto.createHmac('sha256', cleanSecret).update(cleanToken, 'utf8').digest('hex');
}

function appendMetaProof(rawUrl: string, accessToken: string, appSecret?: string): string {
  const proof = computeMetaAppSecretProof(accessToken, appSecret);
  if (!proof) return rawUrl;
  const parsed = new URL(rawUrl);
  parsed.searchParams.set('appsecret_proof', proof);
  return parsed.toString();
}

export function hasUserLinkedWhatsAppCredentials(uid: string): boolean {
  return Boolean(uid && userLinkedWhatsAppVault.has(uid));
}

export function getUserLinkedWhatsAppConfig(uid: string): WhatsAppCloudRuntimeConfig | null {
  if (!uid) return null;
  const entry = userLinkedWhatsAppVault.get(uid);
  if (!entry) return null;
  return decryptUserCredentials(uid, entry);
}

export function unlinkUserWhatsAppCredentials(uid: string): void {
  if (uid) {
    userLinkedWhatsAppVault.delete(uid);
  }
}

export async function linkUserWhatsAppCredentials(
  uid: string,
  input: {
    phoneNumberId: string;
    wabaId: string;
    accessToken: string;
    appSecret: string;
    apiVersion?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; status: WhatsAppCloudStatusSummary }
  | { ok: false; status: number; error: string }
> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    return { ok: false, status: 400, error: 'Invalid workspace account identifier.' };
  }

  const phoneNumberId = (input.phoneNumberId || '').trim();
  const wabaId = (input.wabaId || '').trim();
  const accessToken = (input.accessToken || '').trim();
  const appSecret = (input.appSecret || '').trim();
  const rawVersion = (input.apiVersion || DEFAULT_WA_API_VERSION).trim();
  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : DEFAULT_WA_API_VERSION;

  if (!/^\d{5,30}$/.test(phoneNumberId)) {
    return {
      ok: false,
      status: 400,
      error: 'Phone Number ID must be a valid numeric Meta ID (5–30 digits).',
    };
  }
  if (!/^\d{5,30}$/.test(wabaId)) {
    return {
      ok: false,
      status: 400,
      error: 'WABA ID must be a valid numeric WhatsApp Business Account ID (5–30 digits).',
    };
  }
  if (!accessToken || accessToken.length < 20 || accessToken.length > 2048 || /\s/.test(accessToken)) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid Meta Permanent Access Token without spaces or line breaks.',
    };
  }
  if (!appSecret || appSecret.length < 10 || appSecret.length > 256 || /\s/.test(appSecret)) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid Meta App Secret without spaces or line breaks.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    // 1. Verify Phone Number ID + Token + App Secret against Meta Graph API
    const phoneUrl = appendMetaProof(
      `${META_GRAPH_ORIGIN}/${apiVersion}/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
      accessToken,
      appSecret
    );
    const phoneRes = await fetchImpl(phoneUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    const phoneJson = (await phoneRes.json()) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { code?: number; message?: string };
    };
    if (!phoneRes.ok) {
      return {
        ok: false,
        status: phoneRes.status === 401 || phoneRes.status === 403 ? 401 : 400,
        error: mapMetaGraphError(phoneRes.status, phoneJson.error),
      };
    }

    // 2. Verify WABA ID belongs to the same verified account/token
    const wabaUrl = appendMetaProof(
      `${META_GRAPH_ORIGIN}/${apiVersion}/${wabaId}?fields=id,name`,
      accessToken,
      appSecret
    );
    const wabaRes = await fetchImpl(wabaUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    const wabaJson = (await wabaRes.json()) as {
      id?: string;
      name?: string;
      error?: { code?: number; message?: string };
    };
    if (!wabaRes.ok || !wabaJson.id) {
      return {
        ok: false,
        status: wabaRes.status === 401 || wabaRes.status === 403 ? 401 : 400,
        error: wabaJson.error
          ? mapMetaGraphError(wabaRes.status, wabaJson.error)
          : 'Could not verify WABA ID with Meta Graph API.',
      };
    }

    const runtimeCfg: WhatsAppCloudRuntimeConfig = {
      configured: true,
      accessToken,
      phoneNumberId,
      wabaId,
      appSecret,
      apiVersion,
      source: 'user_linked',
    };
    userLinkedWhatsAppVault.set(uid, encryptUserCredentials(uid, runtimeCfg));

    return {
      ok: true,
      status: {
        configured: true,
        relayAuthorized: true,
        userLinked: true,
        source: 'user_linked',
        apiVersion,
        phoneNumberIdPreview: maskPhoneId(phoneNumberId),
        wabaConfigured: true,
        displayPhoneNumber: phoneJson.display_phone_number,
        verifiedName: phoneJson.verified_name,
        qualityRating: phoneJson.quality_rating,
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 504,
      error: isAbort
        ? 'Timed out verifying credentials with Meta Graph API.'
        : 'Network error connecting to Meta Graph API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveWhatsAppCloudConfigForUid(
  params: { uid: string; email?: string; idToken: string },
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; config: WhatsAppCloudRuntimeConfig }
  | { ok: false; status: number; error: string }
> {
  const userLinked = getUserLinkedWhatsAppConfig(params.uid);
  if (userLinked?.configured) {
    return { ok: true, config: userLinked };
  }

  const ownerAllowed = await isAuthorizedForOwnerServerRelays(params, fetchImpl);
  if (!ownerAllowed) {
    return {
      ok: false,
      status: 403,
      error: 'Link your own Meta WhatsApp Business API Keys first, or switch to WhatsApp Web.',
    };
  }

  const envCfg = readWhatsAppCloudServerConfig();
  return { ok: true, config: envCfg };
}

function readWhatsAppCloudServerConfig(): WhatsAppCloudRuntimeConfig {
  const accessToken = (process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '').trim();
  const rawVersion = (process.env.WHATSAPP_CLOUD_API_VERSION || DEFAULT_WA_API_VERSION).trim();
  const wabaId = (process.env.WHATSAPP_CLOUD_WABA_ID || '').trim();

  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : DEFAULT_WA_API_VERSION;

  if (!accessToken || !phoneNumberId) {
    return {
      configured: false,
      accessToken: '',
      phoneNumberId: '',
      apiVersion,
      wabaId,
      source: 'none',
    };
  }

  if (!/^\d{5,30}$/.test(phoneNumberId)) {
    return {
      configured: false,
      accessToken: '',
      phoneNumberId: '',
      apiVersion,
      wabaId,
      source: 'none',
      configError: 'WHATSAPP_CLOUD_PHONE_NUMBER_ID must be a numeric Meta Phone Number ID.',
    };
  }

  return {
    configured: true,
    accessToken,
    phoneNumberId,
    apiVersion,
    wabaId: /^\d{5,30}$/.test(wabaId) ? wabaId : '',
    source: 'owner_env',
  };
}

function maskPhoneId(id: string): string {
  if (id.length <= 4) return '••••';
  return `••••${id.slice(-4)}`;
}

function mapMetaGraphError(status: number, errObj?: { code?: number; message?: string; error_subcode?: number }): string {
  const code = errObj?.code;
  const rawMsg = errObj?.message || 'WhatsApp Cloud API request failed.';
  if (code === 190) {
    return 'Meta access token expired or invalid (Code 190). Update your Permanent Access Token.';
  }
  if (code === 131030) {
    return 'Recipient number is not in your Meta test allowlist (Code 131030). Add the candidate number in Meta App Dashboard or switch to a live production number.';
  }
  if (code === 131047) {
    return '24-hour customer care window closed for free-form text (Code 131047). Switch to an Approved Meta Template for first outreach.';
  }
  if (code === 132001) {
    return 'Approved template name or language code not found in your WhatsApp Business Account (Code 132001).';
  }
  if (code === 132000) {
    return 'Template variable count mismatch (Code 132000). Match Body Parameters to the exact {{1}}, {{2}} placeholders in your Meta template.';
  }
  if (status === 401 || status === 403) {
    return `Meta Cloud API authorization rejected (${rawMsg}).`;
  }
  return code ? `Meta API Error ${code}: ${rawMsg}` : rawMsg;
}

export async function getWhatsAppCloudStatus(
  probeMeta = false,
  fetchImpl: typeof fetch = fetch,
  configOverride?: WhatsAppCloudRuntimeConfig
): Promise<WhatsAppCloudStatusSummary> {
  const cfg = configOverride || readWhatsAppCloudServerConfig();
  const base: WhatsAppCloudStatusSummary = {
    configured: cfg.configured,
    userLinked: cfg.source === 'user_linked',
    source: cfg.source || (cfg.configured ? 'owner_env' : 'none'),
    apiVersion: cfg.apiVersion,
    phoneNumberIdPreview: cfg.configured ? maskPhoneId(cfg.phoneNumberId) : null,
    wabaConfigured: Boolean(cfg.wabaId),
    probeWarning: cfg.configError,
  };

  if (!cfg.configured || !probeMeta) {
    return base;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = appendMetaProof(
      `${META_GRAPH_ORIGIN}/${cfg.apiVersion}/${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
      cfg.accessToken,
      cfg.appSecret
    );
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      signal: controller.signal,
    });
    const json = (await res.json()) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { code?: number; message?: string };
    };
    if (!res.ok) {
      return {
        ...base,
        probeWarning: mapMetaGraphError(res.status, json.error),
      };
    }
    return {
      ...base,
      displayPhoneNumber: json.display_phone_number,
      verifiedName: json.verified_name,
      qualityRating: json.quality_rating,
    };
  } catch {
    return {
      ...base,
      probeWarning: 'Configured, but Meta Graph API status check timed out.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWhatsAppCloudTemplates(
  fetchImpl: typeof fetch = fetch,
  configOverride?: WhatsAppCloudRuntimeConfig
): Promise<
  | { ok: true; templates: WhatsAppCloudTemplateSummary[] }
  | { ok: false; status: number; error: string }
> {
  const cfg = configOverride || readWhatsAppCloudServerConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      error: 'Official WhatsApp Cloud API is not configured yet.',
    };
  }
  if (!cfg.wabaId) {
    return {
      ok: false,
      status: 400,
      error: 'WABA ID is not set. Enter your template name manually or link your WABA ID to load approved templates.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const url = appendMetaProof(
      `${META_GRAPH_ORIGIN}/${cfg.apiVersion}/${cfg.wabaId}/message_templates?status=APPROVED&limit=50`,
      cfg.accessToken,
      cfg.appSecret
    );
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      signal: controller.signal,
    });
    const json = (await res.json()) as {
      data?: Array<{
        name?: string;
        language?: string;
        status?: string;
        category?: string;
        components?: Array<{ type?: string; text?: string }>;
      }>;
      error?: { code?: number; message?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        status: res.status >= 400 && res.status < 600 ? res.status : 502,
        error: mapMetaGraphError(res.status, json.error),
      };
    }

    const templates: WhatsAppCloudTemplateSummary[] = (json.data || [])
      .filter((t) => typeof t.name === 'string' && typeof t.language === 'string')
      .map((t) => {
        const bodyComp = t.components?.find((c) => c.type?.toUpperCase() === 'BODY');
        const bodyText = bodyComp?.text || '';
        const matches = bodyText.match(/\{\{\d+\}\}/g) || [];
        const uniquePlaceholders = new Set(matches);
        return {
          name: String(t.name),
          language: String(t.language),
          status: String(t.status || 'APPROVED'),
          category: t.category,
          bodyText,
          placeholderCount: uniquePlaceholders.size,
        };
      });

    return { ok: true, templates };
  } catch {
    return {
      ok: false,
      status: 504,
      error: 'Timed out fetching approved templates from Meta Graph API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendWhatsAppCloudMessage(
  input: WhatsAppCloudSendInput,
  fetchImpl: typeof fetch = fetch,
  configOverride?: WhatsAppCloudRuntimeConfig,
  options?: { bypassCompliance?: boolean }
): Promise<
  | { ok: true; messageId: string; toPhone: string }
  | { ok: false; status: number; error: string }
> {
  const cfg = configOverride || readWhatsAppCloudServerConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      error:
        cfg.configError ||
        'Official WhatsApp Cloud API credentials are not linked yet.',
    };
  }

  const built = buildWhatsAppCloudPayload(input);
  if (!built.ok) {
    return { ok: false, status: 400, error: built.error };
  }

  // Enforce content compliance guardrails on text content before touching Meta Graph API
  // (skipped only when the server explicitly verifies the caller as workspace Admin)
  if (!options?.bypassCompliance) {
    const textToAudit =
      input.messageType === 'text'
        ? input.textBody || ''
        : (input.template?.bodyParams || []).join(' ');

    if (textToAudit.trim()) {
      const compliance =
        input.messageType === 'text'
          ? checkMessageCompliance(textToAudit)
          : checkTemplateParamsCompliance(textToAudit);
      if (!compliance.approved) {
        return {
          ok: false,
          status: 400,
          error: compliance.violations[0] || 'Message blocked by content compliance check.',
        };
      }
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const endpoint = appendMetaProof(
      `${META_GRAPH_ORIGIN}/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`,
      cfg.accessToken,
      cfg.appSecret
    );
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(built.payload),
      signal: controller.signal,
    });

    const json = (await res.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number; message?: string; error_subcode?: number };
    };

    if (!res.ok) {
      return {
        ok: false,
        status: res.status >= 400 && res.status < 600 ? res.status : 502,
        error: mapMetaGraphError(res.status, json.error),
      };
    }

    const messageId = json.messages?.[0]?.id;
    if (!messageId) {
      return {
        ok: false,
        status: 502,
        error: 'Meta Cloud API did not return a WhatsApp message ID.',
      };
    }

    return {
      ok: true,
      messageId,
      toPhone: String(built.payload.to || ''),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 504,
      error: isAbort
        ? 'WhatsApp Cloud API request timed out after 20s.'
        : 'Network error communicating with Meta WhatsApp Cloud API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

