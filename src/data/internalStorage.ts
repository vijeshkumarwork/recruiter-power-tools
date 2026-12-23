export type StoredResumeTag = 'Queue' | 'Processing' | 'Processed' | 'Duplicate';

export interface StoredResumeMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  hash: string;
  folder: string;
  addedAt: string;
  tag?: StoredResumeTag;
  queueId?: string;
}

interface StoredResumeRecord extends StoredResumeMeta {
  blob: Blob;
}

const DB_NAME = 'talentflow_internal_resumes';
const STORE_NAME = 'files';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open internal storage.'));
  });
}

async function computeFileHash(file: File): Promise<string> {
  try {
    if (!crypto?.subtle) return '';
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

export async function listStoredResumes(): Promise<StoredResumeMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const rows = (req.result as StoredResumeRecord[]) || [];
      const metas = rows
        .map(({ blob: _blob, ...meta }) => meta)
        .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
      resolve(metas);
    };
    req.onerror = () => reject(req.error || new Error('Failed to read internal storage.'));
    tx.oncomplete = () => db.close();
  });
}

export async function saveStoredResume(
  file: File,
  folder: string,
  options?: { tag?: StoredResumeTag; queueId?: string }
): Promise<{ status: 'saved'; item: StoredResumeMeta } | { status: 'duplicate'; existingName: string }> {
  const hash = await computeFileHash(file);
  const existing = await listStoredResumes();
  if (hash) {
    const dup = existing.find((item) => item.hash === hash);
    if (dup) {
      return { status: 'duplicate', existingName: dup.name };
    }
  }

  const lowerName = file.name.toLowerCase();
  const mimeType =
    file.type ||
    (lowerName.endsWith('.pdf')
      ? 'application/pdf'
      : lowerName.endsWith('.docx')
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/octet-stream');

  const record: StoredResumeRecord = {
    id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: file.name,
    mimeType,
    sizeBytes: file.size,
    hash,
    folder,
    addedAt: new Date().toISOString(),
    tag: options?.tag ?? 'Queue',
    queueId: options?.queueId,
    blob: file.slice(0, file.size, mimeType),
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save file to internal storage.'));
    };
  });

  const { blob: _blob, ...meta } = record;
  return { status: 'saved', item: meta };
}

export async function updateStoredResumeTag(
  id: string,
  tag: StoredResumeTag,
  queueId?: string
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const rec = getReq.result as StoredResumeRecord | undefined;
      if (!rec) return;
      rec.tag = tag;
      if (queueId) rec.queueId = queueId;
      store.put(rec);
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to update stored resume tag.'));
    };
  });
}

export async function syncStoredResumeTags(
  queueItems: Array<{ id: string; hash: string; tag: StoredResumeTag }>
): Promise<boolean> {
  if (queueItems.length === 0) return false;
  const byId = new Map(queueItems.map((q) => [q.id, q]));
  const byHash = new Map(
    queueItems.filter((q) => q.hash && q.tag !== 'Duplicate').map((q) => [q.hash, q])
  );
  const db = await openDb();
  let changed = false;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as StoredResumeRecord[]) || [];
      for (const rec of rows) {
        const match =
          (rec.queueId ? byId.get(rec.queueId) : undefined) ||
          (rec.hash ? byHash.get(rec.hash) : undefined);
        if (!match) continue;
        if (rec.tag !== match.tag || rec.queueId !== match.id) {
          rec.tag = match.tag;
          rec.queueId = match.id;
          store.put(rec);
          changed = true;
        }
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to sync storage tags with queue.'));
    };
  });
  return changed;
}

export async function getStoredResumeBlob(id: string): Promise<StoredResumeRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as StoredResumeRecord) || null);
    req.onerror = () => reject(req.error || new Error('Failed to read file.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteStoredResume(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to delete file.'));
    };
  });
}

export async function clearStoredResumes(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to clear internal storage.'));
    };
  });
}
