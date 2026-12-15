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

export async function sendSingleEmailViaSmtp(params: {
  to: string;
  subject: string;
  body: string;
  attachment?: {
    filename: string;
    contentBase64: string;
    contentType?: string;
  };
}): Promise<{ ok: true; messageId: string } | { ok: false; status: number; error: string }> {
  const status = getSmtpRelayStatus();
  if (!status.configured) {
    return {
      ok: false,
      status: 503,
      error:
        'Backend SMTP relay is not configured yet (set SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in .env). Default Zero-IT Outlook / Gmail Web mode works immediately with no setup.',
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT) || 587;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 25_000,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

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
      from: status.fromEmail,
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
      error: err instanceof Error ? err.message : 'SMTP delivery failed.',
    };
  }
}
