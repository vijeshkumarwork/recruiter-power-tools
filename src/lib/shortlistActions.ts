import JSZip from 'jszip';
import { normalizePhoneNumber, type ParsedContactCandidate } from './whatsappOutreachCore';
import {
  createNoteFile,
  createStorageFolder,
  loadUserStorageWorkspace,
  MAX_NOTE_CONTENT_LENGTH,
  triggerBlobDownload,
  updateStorageFile,
  uploadBinaryFileToStorage,
  type StorageFile,
  type StorageFolder,
} from './workspaceStorageVault';

export interface ShortlistCandidateLike {
  rank: number;
  name: string;
  phones: string[];
  emails: string[];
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
}

export const EMAIL_OUTREACH_DRAFT_PREFIX = 'rp_email_outreach_candidates_v1';
export const WHATSAPP_OUTREACH_CONTACTS_KEY = 'rp_wa_outreach_contacts_v1';
export const WHATSAPP_OUTREACH_HANDOFF_PASTE_KEY = 'rp_wa_outreach_handoff_paste_v1';
export const MOBILE_CONTACTS_PASTE_KEY = 'rp_mobile_contacts_sync_paste_v1';
export const MOBILE_CONTACTS_TAG_HANDOFF_KEY = 'rp_cv_matcher_mobile_tag_v1';

export type ShortlistStatus = 'To Call' | 'Interviewing' | 'Shared with Client' | 'Rejected';

export const SHORTLIST_STATUSES: ShortlistStatus[] = [
  'To Call',
  'Interviewing',
  'Shared with Client',
  'Rejected',
];

export function getCandidateSelectionKey(cand: ShortlistCandidateLike): string {
  return `${cand.rank}::${cand.filename}`;
}

export function sanitizeSlug(raw: string, fallback = 'Shortlist'): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function sanitizeFilePart(raw: string, fallback = 'Candidate'): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return cleaned || fallback;
}

export function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return '.pdf';
  const ext = filename.slice(dot).toLowerCase();
  return /^\.[a-z0-9]{2,6}$/.test(ext) ? ext : '.pdf';
}

export function buildRenamedResumeName(cand: ShortlistCandidateLike, originalFilename: string): string {
  const safeName = sanitizeFilePart(cand.name, 'Candidate');
  const ext = getFileExtension(originalFilename || cand.filename);
  const scoreInt = Math.max(0, Math.min(100, Math.round(cand.score)));
  return `${safeName}_${scoreInt}${ext}`;
}

export function buildResumeFileLookup(files: File[]): Map<string, File> {
  const map = new Map<string, File>();
  for (const file of files) {
    map.set(file.name, file);
    map.set(file.name.toLowerCase(), file);
  }
  return map;
}

export function findOriginalResumeFile(
  cand: ShortlistCandidateLike,
  lookup: Map<string, File>
): File | null {
  const candidatesToTry = [cand.filename, ...(cand.merged_from || [])];
  for (const name of candidatesToTry) {
    if (!name) continue;
    const direct = lookup.get(name) ?? lookup.get(name.toLowerCase());
    if (direct) return direct;
  }
  return null;
}

function getCompanyDisplay(cand: ShortlistCandidateLike): string {
  if (cand.is_third_party_payroll) {
    return cand.end_client_if_payroll
      ? `${cand.end_client_if_payroll} (via ${cand.current_company})`
      : `${cand.current_company} (3rd-Party Payroll)`;
  }
  return cand.current_company || '—';
}

function normalizePhoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

function normalizeEmailKey(raw: string): string {
  return raw.trim().toLowerCase();
}

export function csvEscape(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildShortlistSummaryCsv(candidates: ShortlistCandidateLike[]): string {
  const header = [
    'Rank',
    'Name',
    'Phone',
    'Email',
    'Match %',
    'Exp (Yrs)',
    'Location',
    'Company / End-Client',
    'Why It Matches',
    'What to Check',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const c of candidates) {
    lines.push(
      [
        String(c.rank),
        c.name,
        c.phones.join(', ') || '—',
        c.emails.join(', ') || '—',
        `${c.score}%`,
        c.total_exp_years !== null ? String(c.total_exp_years) : '—',
        c.location || '—',
        getCompanyDisplay(c),
        c.why_it_matches,
        c.what_to_check.join(' | '),
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function downloadSingleCandidateResume(
  cand: ShortlistCandidateLike,
  lookup: Map<string, File>
): { ok: true; filename: string } | { ok: false; error: string } {
  const file = findOriginalResumeFile(cand, lookup);
  if (!file) {
    return {
      ok: false,
      error: `Original file for ${cand.name} (${cand.filename}) isn't in memory from this session. Re-drop the resume files to download originals.`,
    };
  }
  const renamed = buildRenamedResumeName(cand, file.name);
  triggerBlobDownload(file, renamed);
  return { ok: true, filename: renamed };
}

export async function downloadShortlistZipPackage(params: {
  candidates: ShortlistCandidateLike[];
  fileLookup: Map<string, File>;
  folderLabel: string;
  xlsxBlob: Blob | null;
}): Promise<{ includedResumes: number; missingResumes: number; zipName: string }> {
  const { candidates, fileLookup, folderLabel, xlsxBlob } = params;
  const zip = new JSZip();
  const dateStamp = new Date().toISOString().slice(0, 10);
  const slug = sanitizeSlug(folderLabel, 'Shortlist');
  const zipName = `${slug}-${dateStamp}.zip`;

  const resumesDir = zip.folder('resumes');
  const usedNames = new Set<string>();
  let includedResumes = 0;
  let missingResumes = 0;

  for (const cand of candidates) {
    const original = findOriginalResumeFile(cand, fileLookup);
    if (!original || !resumesDir) {
      missingResumes += 1;
      continue;
    }
    let renamed = buildRenamedResumeName(cand, original.name);
    if (usedNames.has(renamed.toLowerCase())) {
      const ext = getFileExtension(renamed);
      const base = renamed.slice(0, -ext.length);
      let counter = 2;
      while (usedNames.has(`${base}_${counter}${ext}`.toLowerCase())) {
        counter += 1;
      }
      renamed = `${base}_${counter}${ext}`;
    }
    usedNames.add(renamed.toLowerCase());
    resumesDir.file(renamed, original);
    includedResumes += 1;
  }

  if (xlsxBlob) {
    zip.file('Shortlist_Summary.xlsx', xlsxBlob);
  } else {
    zip.file('Shortlist_Summary.csv', buildShortlistSummaryCsv(candidates));
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(zipBlob, zipName);
  return { includedResumes, missingResumes, zipName };
}

// ---------- Save to Storage Folder (Multi-Batch + Deduplication) ----------

function extractExistingIdentifiers(notesText: string, existingFiles: StorageFile[]): {
  emails: Set<string>;
  phones: Set<string>;
  names: Set<string>;
} {
  const emails = new Set<string>();
  const phones = new Set<string>();
  const names = new Set<string>();

  const emailMatches = notesText.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  for (const m of emailMatches) {
    emails.add(normalizeEmailKey(m));
  }

  const phoneLineMatches = notesText.match(/Phone:\s*([^\n]+)/gi) || [];
  for (const line of phoneLineMatches) {
    const cleaned = normalizePhoneKey(line);
    if (cleaned) phones.add(cleaned);
  }

  for (const file of existingFiles) {
    names.add(file.name.toLowerCase());
  }

  return { emails, phones, names };
}

function formatCandidateMarkdownEntry(
  cand: ShortlistCandidateLike,
  savedFilename: string,
  status: ShortlistStatus
): string {
  const dateStamp = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const lines = [
    `### ${cand.name} — ${cand.score}% Match`,
    `- **Status:** ${status}`,
    `- **Added:** ${dateStamp}`,
    `- **Phone:** ${cand.phones.join(', ') || '—'}`,
    `- **Email:** ${cand.emails.join(', ') || '—'}`,
    `- **Experience / Location:** ${cand.total_exp_years !== null ? `${cand.total_exp_years} yrs` : '—'} · ${cand.location || '—'}`,
    `- **Company / End-Client:** ${getCompanyDisplay(cand)}`,
    `- **File:** ${savedFilename}`,
    `- **Why It Matches:** ${cand.why_it_matches}`,
  ];
  if (cand.what_to_check.length > 0) {
    lines.push(`- **What to Check:** ${cand.what_to_check.join(' | ')}`);
  }
  return lines.join('\n');
}

export async function ensureShortlistFolder(params: {
  uid: string;
  existingFolderId?: string;
  newFolderName?: string;
  parentFolderId?: string;
}): Promise<{ folder: StorageFolder; allFolders: StorageFolder[]; allFiles: StorageFile[] }> {
  const { uid, existingFolderId, newFolderName, parentFolderId = '' } = params;
  const snapshot = await loadUserStorageWorkspace(uid);

  if (existingFolderId) {
    const found = snapshot.folders.find((f) => f.id === existingFolderId);
    if (found) {
      return { folder: found, allFolders: snapshot.folders, allFiles: snapshot.files };
    }
  }

  const trimmedName = (newFolderName || '').trim();
  if (!trimmedName) {
    throw new Error('Select an existing folder or enter a new folder name.');
  }

  // Reuse folder if same name already exists under the selected parent
  const duplicateFolder = snapshot.folders.find(
    (f) =>
      f.parentId === parentFolderId &&
      f.name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (duplicateFolder) {
    return { folder: duplicateFolder, allFolders: snapshot.folders, allFiles: snapshot.files };
  }

  const created = await createStorageFolder({
    uid,
    name: trimmedName,
    parentId: parentFolderId,
    color: 'blue',
  });

  return {
    folder: created,
    allFolders: [...snapshot.folders, created],
    allFiles: snapshot.files,
  };
}

export async function saveCandidatesToStorageFolder(params: {
  uid: string;
  folder: StorageFolder;
  allFiles: StorageFile[];
  candidates: ShortlistCandidateLike[];
  fileLookup: Map<string, File>;
  defaultStatus?: ShortlistStatus;
  tagLabel?: string;
}): Promise<{
  savedCount: number;
  skippedDuplicates: string[];
  missingBinaryCount: number;
  folderName: string;
}> {
  const {
    uid,
    folder,
    allFiles,
    candidates,
    fileLookup,
    defaultStatus = 'To Call',
    tagLabel,
  } = params;

  const folderFiles = allFiles.filter((f) => f.folderId === folder.id);
  const existingNote = folderFiles.find(
    (f) => f.fileType === 'note' && f.name.toLowerCase() === 'shortlist_notes.md'
  );
  const existingIds = extractExistingIdentifiers(existingNote?.contentText ?? '', folderFiles);

  const newEntries: string[] = [];
  const skippedDuplicates: string[] = [];
  let savedCount = 0;
  let missingBinaryCount = 0;

  const cleanTag = (tagLabel || folder.name).replace(/[,]+/g, ' ').trim().slice(0, 32);

  for (const cand of candidates) {
    const emailKeys = cand.emails.map(normalizeEmailKey).filter(Boolean);
    const phoneKeys = cand.phones.map(normalizePhoneKey).filter(Boolean);
    const isDuplicate =
      emailKeys.some((e) => existingIds.emails.has(e)) ||
      phoneKeys.some((p) => existingIds.phones.has(p));

    if (isDuplicate) {
      skippedDuplicates.push(cand.name);
      continue;
    }

    const original = findOriginalResumeFile(cand, fileLookup);
    const renamedName = buildRenamedResumeName(cand, original?.name || cand.filename);
    let savedFilenameLabel = `${renamedName} (metadata only)`;

    if (original) {
      const renamedFile = new File([original], renamedName, {
        type: original.type || 'application/octet-stream',
      });
      await uploadBinaryFileToStorage({
        uid,
        folderId: folder.id,
        file: renamedFile,
        tags: cleanTag ? ['shortlist', cleanTag] : ['shortlist'],
      });
      savedFilenameLabel = renamedName;
    } else {
      missingBinaryCount += 1;
    }

    for (const e of emailKeys) existingIds.emails.add(e);
    for (const p of phoneKeys) existingIds.phones.add(p);

    newEntries.push(formatCandidateMarkdownEntry(cand, savedFilenameLabel, defaultStatus));
    savedCount += 1;
  }

  if (newEntries.length > 0) {
    const header = `# ${folder.name}\n\nStatuses you can edit: To Call · Interviewing · Shared with Client · Rejected\n`;
    const combined = existingNote
      ? `${existingNote.contentText.trim()}\n\n${newEntries.join('\n\n')}`.slice(
          0,
          MAX_NOTE_CONTENT_LENGTH
        )
      : `${header}\n${newEntries.join('\n\n')}`.slice(0, MAX_NOTE_CONTENT_LENGTH);

    if (existingNote) {
      await updateStorageFile({
        uid,
        fileId: existingNote.id,
        contentText: combined,
      });
    } else {
      await createNoteFile({
        uid,
        folderId: folder.id,
        name: 'Shortlist_Notes.md',
        contentText: combined,
        mimeType: 'text/markdown',
        tags: cleanTag ? ['shortlist', cleanTag] : ['shortlist'],
      });
    }
  }

  return {
    savedCount,
    skippedDuplicates,
    missingBinaryCount,
    folderName: folder.name,
  };
}

// ---------- Cross-Tool Outreach Handoffs ----------

export function handoffCandidatesToEmailOutreach(
  candidates: ShortlistCandidateLike[],
  atsUid: string
): { count: number; skippedNoEmail: number } {
  const lines: string[] = [];
  const seenEmails = new Set<string>();
  let skippedNoEmail = 0;

  for (const cand of candidates) {
    const email = (cand.emails[0] || '').trim();
    if (!email) {
      skippedNoEmail += 1;
      continue;
    }
    const key = email.toLowerCase();
    if (seenEmails.has(key)) continue;
    seenEmails.add(key);
    lines.push(`${cand.name}, ${email}`);
  }

  if (lines.length > 0) {
    try {
      sessionStorage.setItem(
        `${EMAIL_OUTREACH_DRAFT_PREFIX}_${atsUid || 'anon'}`,
        lines.join('\n')
      );
    } catch {
      // Ignore storage quota error
    }
  }

  return { count: lines.length, skippedNoEmail };
}

export function handoffCandidatesToWhatsAppOutreach(
  candidates: ShortlistCandidateLike[]
): { count: number; skippedNoPhone: number } {
  const validContacts: ParsedContactCandidate[] = [];
  const seenPhones = new Set<string>();
  let skippedNoPhone = 0;

  for (const cand of candidates) {
    const rawPhone = (cand.phones[0] || '').trim();
    if (!rawPhone) {
      skippedNoPhone += 1;
      continue;
    }
    const norm = normalizePhoneNumber(rawPhone);
    if (!norm.valid || !norm.normalized) {
      skippedNoPhone += 1;
      continue;
    }
    if (seenPhones.has(norm.normalized)) continue;
    seenPhones.add(norm.normalized);

    const firstName = cand.name.trim().split(/\s+/)[0] || 'Candidate';
    validContacts.push({
      id: `jdmatch_${Date.now()}_${cand.rank}_${Math.random().toString(36).slice(2, 6)}`,
      name: cand.name.trim(),
      firstName,
      rawPhone,
      normalizedPhone: norm.normalized,
      valid: true,
      sources: ['JD to CV Matcher'],
      checked: true,
      status: 'pending',
    });
  }

  if (validContacts.length > 0) {
    try {
      sessionStorage.setItem(
        WHATSAPP_OUTREACH_CONTACTS_KEY,
        JSON.stringify({ validContacts, invalidContacts: [] })
      );
      sessionStorage.setItem(
        WHATSAPP_OUTREACH_HANDOFF_PASTE_KEY,
        validContacts.map((c) => `${c.name}, ${c.rawPhone}`).join('\n')
      );
    } catch {
      // Ignore storage quota error
    }
  }

  return { count: validContacts.length, skippedNoPhone };
}

export function handoffCandidatesToMobileContactsSync(
  candidates: ShortlistCandidateLike[],
  tagRoleName: string,
  tagRoleId: string
): { count: number; skippedNoPhone: number } {
  const lines: string[] = [];
  const seenPhones = new Set<string>();
  let skippedNoPhone = 0;

  for (const cand of candidates) {
    const rawPhone = (cand.phones[0] || '').trim();
    if (!rawPhone) {
      skippedNoPhone += 1;
      continue;
    }
    const norm = normalizePhoneNumber(rawPhone);
    const key = norm.normalized || normalizePhoneKey(rawPhone);
    if (!key) {
      skippedNoPhone += 1;
      continue;
    }
    if (seenPhones.has(key)) continue;
    seenPhones.add(key);
    lines.push(`${cand.name}, ${rawPhone}`);
  }

  if (lines.length > 0) {
    try {
      sessionStorage.setItem(MOBILE_CONTACTS_PASTE_KEY, lines.join('\n'));
      sessionStorage.setItem(
        MOBILE_CONTACTS_TAG_HANDOFF_KEY,
        JSON.stringify({
          roleName: tagRoleName.trim().slice(0, 60),
          roleId: tagRoleId.trim().slice(0, 32),
          updatedAt: Date.now(),
        })
      );
    } catch {
      // Ignore storage quota error
    }
  }

  return { count: lines.length, skippedNoPhone };
}
