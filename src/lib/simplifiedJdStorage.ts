import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';

export const MAX_SAVED_BRIEFS = 50;
export const MAX_BRIEF_BYTES = 25_000;
export const MAX_PDF_DOWNLOADS_PER_MONTH = 50;
export const MAX_FILE_NAME_LENGTH = 120;

export interface SavedJdBrief {
  id: string;
  uid: string;
  fileName: string;
  jdText: string;
  briefMarkdown: string;
  byteSize: number;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface MonthlyPdfUsage {
  monthKey: string;
  used: number;
  remaining: number;
  limit: number;
}

function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

export function getCurrentMonthKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function computeBriefByteSize(jdText: string, briefMarkdown: string): number {
  const encoder = new TextEncoder();
  return encoder.encode(jdText).length + encoder.encode(briefMarkdown).length;
}

export function validateBriefSizeForSave(
  jdText: string,
  briefMarkdown: string
): { valid: true; byteSize: number } | { valid: false; byteSize: number; error: string } {
  const byteSize = computeBriefByteSize(jdText, briefMarkdown);
  const charSum = jdText.length + briefMarkdown.length;

  if (jdText.length < 30) {
    return {
      valid: false,
      byteSize,
      error: 'Job description must be at least 30 characters to save.',
    };
  }
  if (briefMarkdown.length < 10) {
    return {
      valid: false,
      byteSize,
      error: 'Generate the 6-stage brief before saving.',
    };
  }
  if (
    jdText.length > 18_000 ||
    briefMarkdown.length > 12_000 ||
    byteSize > MAX_BRIEF_BYTES ||
    charSum > MAX_BRIEF_BYTES
  ) {
    const kb = (byteSize / 1000).toFixed(1);
    return {
      valid: false,
      byteSize,
      error: `This stack is ${kb} KB, which exceeds the 25.0 KB per-file size limit. Trim the pasted JD slightly before saving.`,
    };
  }

  return { valid: true, byteSize };
}

export function sanitizeFileName(rawName: string): string {
  return rawName
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FILE_NAME_LENGTH);
}

export function suggestDefaultFileName(jdText: string, briefMarkdown: string): string {
  const now = new Date();
  const shortDate = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  let roleTitle = '';

  const keyFactsMatch = briefMarkdown.match(/Key Facts[^\n]*:\s*([^\n]+)/i);
  if (keyFactsMatch?.[1]) {
    const firstPipeSegment = keyFactsMatch[1].split('|')[0]?.trim() || '';
    roleTitle = firstPipeSegment
      .replace(/^\*+/, '')
      .replace(/\*+$/, '')
      .replace(/^Job Title\s*:\s*/i, '')
      .trim();
  }

  if (!roleTitle) {
    const firstUsefulLine = jdText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length >= 3 && line.length <= 80 && !/^http/i.test(line));
    if (firstUsefulLine) {
      roleTitle = firstUsefulLine.replace(/^(job\s*title|role|position)\s*:\s*/i, '').trim();
    }
  }

  const cleanedTitle = roleTitle
    .replace(/[*_`#<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);

  if (cleanedTitle) {
    return `${cleanedTitle} - ${shortDate}`.slice(0, MAX_FILE_NAME_LENGTH);
  }
  return `Simplified JD - ${shortDate}`;
}

function generateBriefId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `jd_${Date.now()}_${rand}`;
}

function assertVerifiedOwner(uid: string): void {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid || !currentUser.emailVerified) {
    throw new Error('Please sign in with a verified account to save or export briefs.');
  }
}

export async function listSavedJdBriefs(uid: string): Promise<SavedJdBrief[]> {
  assertVerifiedOwner(uid);
  const path = `users/${uid}/savedJds`;
  try {
    const q = query(
      collection(db, 'users', uid, 'savedJds'),
      where('uid', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    const items: SavedJdBrief[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: typeof data.id === 'string' ? data.id : d.id,
        uid: typeof data.uid === 'string' ? data.uid : uid,
        fileName: typeof data.fileName === 'string' ? data.fileName : 'Untitled Brief',
        jdText: typeof data.jdText === 'string' ? data.jdText : '',
        briefMarkdown: typeof data.briefMarkdown === 'string' ? data.briefMarkdown : '',
        byteSize: typeof data.byteSize === 'number' ? data.byteSize : 0,
        createdAt: toDateOrNull(data.createdAt),
        updatedAt: toDateOrNull(data.updatedAt),
      };
    });

    items.sort((a, b) => {
      const aTime = a.updatedAt?.getTime() ?? a.createdAt?.getTime() ?? 0;
      const bTime = b.updatedAt?.getTime() ?? b.createdAt?.getTime() ?? 0;
      return bTime - aTime;
    });

    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function getOldestBriefsToAutoDelete(
  currentBriefs: SavedJdBrief[],
  isUpdatingExisting: boolean
): SavedJdBrief[] {
  if (isUpdatingExisting || currentBriefs.length < MAX_SAVED_BRIEFS) {
    return [];
  }
  const sortedOldestFirst = [...currentBriefs].sort((a, b) => {
    const aTime = a.updatedAt?.getTime() ?? a.createdAt?.getTime() ?? 0;
    const bTime = b.updatedAt?.getTime() ?? b.createdAt?.getTime() ?? 0;
    return aTime - bTime;
  });
  const countToRemove = currentBriefs.length - MAX_SAVED_BRIEFS + 1;
  return sortedOldestFirst.slice(0, countToRemove);
}

export async function saveJdBrief(params: {
  uid: string;
  existingBriefId?: string | null;
  fileName: string;
  jdText: string;
  briefMarkdown: string;
  currentBriefs: SavedJdBrief[];
}): Promise<{ savedBrief: SavedJdBrief; deletedBriefNames: string[] }> {
  const { uid, existingBriefId, jdText, briefMarkdown, currentBriefs } = params;
  assertVerifiedOwner(uid);

  const cleanedName = sanitizeFileName(params.fileName);
  if (!cleanedName) {
    throw new Error('Please enter a file name before saving.');
  }

  const sizeCheck = validateBriefSizeForSave(jdText, briefMarkdown);
  if (!sizeCheck.valid) {
    throw new Error(sizeCheck.error);
  }

  const existingMatch = existingBriefId
    ? currentBriefs.find((item) => item.id === existingBriefId) ?? null
    : null;

  if (existingMatch) {
    const path = `users/${uid}/savedJds/${existingMatch.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'savedJds', existingMatch.id), {
        fileName: cleanedName,
        jdText,
        briefMarkdown,
        byteSize: sizeCheck.byteSize,
        updatedAt: serverTimestamp(),
      });
      return {
        savedBrief: {
          ...existingMatch,
          fileName: cleanedName,
          jdText,
          briefMarkdown,
          byteSize: sizeCheck.byteSize,
          updatedAt: new Date(),
        },
        deletedBriefNames: [],
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  const newId = generateBriefId();
  const toDelete = getOldestBriefsToAutoDelete(currentBriefs, false);
  const path = `users/${uid}/savedJds/${newId}`;

  try {
    const batch = writeBatch(db);
    for (const oldItem of toDelete) {
      batch.delete(doc(db, 'users', uid, 'savedJds', oldItem.id));
    }
    batch.set(doc(db, 'users', uid, 'savedJds', newId), {
      id: newId,
      uid,
      fileName: cleanedName,
      jdText,
      briefMarkdown,
      byteSize: sizeCheck.byteSize,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    const now = new Date();
    return {
      savedBrief: {
        id: newId,
        uid,
        fileName: cleanedName,
        jdText,
        briefMarkdown,
        byteSize: sizeCheck.byteSize,
        createdAt: now,
        updatedAt: now,
      },
      deletedBriefNames: toDelete.map((item) => item.fileName),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function renameSavedJdBrief(
  uid: string,
  briefId: string,
  nextFileName: string
): Promise<string> {
  assertVerifiedOwner(uid);
  const cleaned = sanitizeFileName(nextFileName);
  if (!cleaned) {
    throw new Error('File name cannot be empty.');
  }
  const path = `users/${uid}/savedJds/${briefId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'savedJds', briefId), {
      fileName: cleaned,
      updatedAt: serverTimestamp(),
    });
    return cleaned;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSavedJdBrief(uid: string, briefId: string): Promise<void> {
  assertVerifiedOwner(uid);
  const path = `users/${uid}/savedJds/${briefId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'savedJds', briefId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getMonthlyPdfUsage(uid: string): Promise<MonthlyPdfUsage> {
  assertVerifiedOwner(uid);
  const monthKey = getCurrentMonthKey();
  const path = `users/${uid}/jdUsage/${monthKey}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'jdUsage', monthKey));
    const used =
      snap.exists() && typeof snap.data().count === 'number'
        ? Math.max(0, Math.min(MAX_PDF_DOWNLOADS_PER_MONTH, Math.trunc(snap.data().count)))
        : 0;
    return {
      monthKey,
      used,
      remaining: Math.max(0, MAX_PDF_DOWNLOADS_PER_MONTH - used),
      limit: MAX_PDF_DOWNLOADS_PER_MONTH,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function consumeMonthlyPdfDownload(uid: string): Promise<MonthlyPdfUsage> {
  assertVerifiedOwner(uid);
  const monthKey = getCurrentMonthKey();
  const usageRef = doc(db, 'users', uid, 'jdUsage', monthKey);
  const path = `users/${uid}/jdUsage/${monthKey}`;

  try {
    const nextUsed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      if (!snap.exists()) {
        tx.set(usageRef, {
          uid,
          monthKey,
          count: 1,
          updatedAt: serverTimestamp(),
        });
        return 1;
      }

      const rawCount = snap.data().count;
      const current = typeof rawCount === 'number' ? Math.trunc(rawCount) : 0;
      if (current >= MAX_PDF_DOWNLOADS_PER_MONTH) {
        throw new Error(
          `Monthly PDF limit reached (${MAX_PDF_DOWNLOADS_PER_MONTH}/${MAX_PDF_DOWNLOADS_PER_MONTH} used for ${monthKey}). Resets next month.`
        );
      }

      const updatedCount = current + 1;
      tx.update(usageRef, {
        count: updatedCount,
        updatedAt: serverTimestamp(),
      });
      return updatedCount;
    });

    return {
      monthKey,
      used: nextUsed,
      remaining: Math.max(0, MAX_PDF_DOWNLOADS_PER_MONTH - nextUsed),
      limit: MAX_PDF_DOWNLOADS_PER_MONTH,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Monthly PDF limit reached')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
