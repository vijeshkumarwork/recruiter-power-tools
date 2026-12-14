import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { extractTextItems } from 'unpdf';
import {
  checkMessageCompliance,
  deriveFirstName,
  mergeAndDeduplicateContacts,
  normalizePhoneNumber,
  parseContactsFromRawText,
  type ComplianceResult,
  type ParsedContactCandidate,
} from '../src/lib/whatsappOutreachCore.ts';

export const MAX_OUTREACH_UPLOAD_FILES = 50;
const OLLAMA_BASE_URL = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';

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
