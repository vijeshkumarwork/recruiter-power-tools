import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
} from 'firebase/storage';
import { auth, db, storage } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';

export type FolderColor = 'blue' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'slate';
export type StorageFileType = 'upload' | 'note';
export type StoragePersistenceMode = 'note' | 'indexeddb' | 'cloud_and_local';

export const FOLDER_COLORS: FolderColor[] = [
  'blue',
  'indigo',
  'emerald',
  'amber',
  'rose',
  'slate',
];

export const MAX_FOLDER_NAME_LENGTH = 80;
export const MAX_FILE_NAME_LENGTH = 160;
export const MAX_NOTE_CONTENT_LENGTH = 25_000;
export const MAX_UPLOAD_SIZE_BYTES = 25_000_000; // 25 MB
export const MAX_TAGS_COUNT = 10;
export const MAX_TAG_LENGTH = 32;
export const MAX_FOLDERS_QUERY = 300;
export const MAX_FILES_QUERY = 500;

export interface StorageFolder {
  id: string;
  uid: string;
  name: string;
  parentId: string;
  color: FolderColor;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface StorageFile {
  id: string;
  uid: string;
  folderId: string;
  name: string;
  fileType: StorageFileType;
  mimeType: string;
  sizeBytes: number;
  contentText: string;
  storagePath: string;
  downloadUrl: string;
  storageMode: StoragePersistenceMode;
  tags: string[];
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface WorkspaceStorageSnapshot {
  folders: StorageFolder[];
  files: StorageFile[];
  localFileIds: Set<string>;
}

const IDB_NAME = 'rp_workspace_storage_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'blobs';

function isFolderColor(value: unknown): value is FolderColor {
  return typeof value === 'string' && (FOLDER_COLORS as string[]).includes(value);
}

function isStorageFileType(value: unknown): value is StorageFileType {
  return value === 'upload' || value === 'note';
}

function isStorageMode(value: unknown): value is StoragePersistenceMode {
  return value === 'note' || value === 'indexeddb' || value === 'cloud_and_local';
}

function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function generateSafeId(prefix: 'fld' | 'fil'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function sanitizeLabel(raw: string, maxLen: number): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeStorageFileName(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 100);
  return cleaned || 'file';
}

export function sanitizeTags(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of rawTags) {
    const cleaned = sanitizeLabel(tag, MAX_TAG_LENGTH);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= MAX_TAGS_COUNT) break;
  }
  return result;
}

function assertVerifiedOwner(uid: string): void {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid || !currentUser.emailVerified) {
    throw new Error('Please sign in with a verified account to manage your Storage vault.');
  }
}

function safeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return '';
  if (/^data:/i.test(trimmed)) return '';
  if (!/^https:\/\/[^\s]+$/.test(trimmed)) return '';
  return trimmed;
}

// ---------- IndexedDB Local Blob Vault ----------

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Browser storage is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local file store.'));
  });
}

function blobKey(uid: string, fileId: string): string {
  return `${uid}:${fileId}`;
}

export async function saveStorageBlob(uid: string, fileId: string, blob: Blob): Promise<void> {
  const idb = await openBlobDb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, blobKey(uid, fileId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save file locally.'));
  });
  idb.close();
}

export async function getStorageBlob(uid: string, fileId: string): Promise<Blob | null> {
  try {
    const idb = await openBlobDb();
    const result = await new Promise<Blob | null>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(blobKey(uid, fileId));
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local file.'));
    });
    idb.close();
    return result;
  } catch {
    return null;
  }
}

export async function deleteStorageBlob(uid: string, fileId: string): Promise<void> {
  try {
    const idb = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(blobKey(uid, fileId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete local file.'));
    });
    idb.close();
  } catch {
    // Ignore local cleanup failures so Firestore delete still completes cleanly.
  }
}

export async function listLocalStorageFileIds(uid: string): Promise<Set<string>> {
  const ids = new Set<string>();
  const prefix = `${uid}:`;
  try {
    const idb = await openBlobDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAllKeys();
      req.onsuccess = () => {
        for (const key of req.result) {
          if (typeof key === 'string' && key.startsWith(prefix)) {
            ids.add(key.slice(prefix.length));
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
    idb.close();
  } catch {
    // IndexedDB unavailable — return empty set.
  }
  return ids;
}

// ---------- Optional Firebase Cloud Storage Helpers ----------

async function tryUploadCloudFile(
  uid: string,
  fileId: string,
  file: File
): Promise<{ storagePath: string; downloadUrl: string } | null> {
  try {
    const safeName = sanitizeStorageFileName(file.name);
    const path = `userStorage/${uid}/${fileId}/${safeName}`.slice(0, 300);
    const objectRef = storageRef(storage, path);
    await uploadBytes(objectRef, file, {
      contentType: file.type || 'application/octet-stream',
    });
    const url = safeHttpsUrl(await getDownloadURL(objectRef));
    if (!url) return null;
    return { storagePath: path, downloadUrl: url };
  } catch {
    // Bucket rules may not be enabled yet; caller gracefully keeps IndexedDB copy.
    return null;
  }
}

async function tryDeleteCloudFile(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(storageRef(storage, storagePath));
  } catch {
    // Ignore missing object or unavailable bucket rules.
  }
}

// ---------- Firestore Folder Tree Helpers ----------

export function getDescendantFolderIds(
  folders: StorageFolder[],
  rootFolderId: string
): Set<string> {
  const descendants = new Set<string>();
  const stack = [rootFolderId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const folder of folders) {
      if (folder.parentId === current && !descendants.has(folder.id)) {
        descendants.add(folder.id);
        stack.push(folder.id);
      }
    }
  }
  return descendants;
}

export function getFolderBreadcrumbs(
  folders: StorageFolder[],
  folderId: string
): StorageFolder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: StorageFolder[] = [];
  const visited = new Set<string>();
  let cursor = byId.get(folderId) ?? null;
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) ?? null : null;
  }
  return chain;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------- Firestore CRUD ----------

export async function loadUserStorageWorkspace(
  uid: string
): Promise<WorkspaceStorageSnapshot> {
  assertVerifiedOwner(uid);
  const foldersPath = `users/${uid}/storageFolders`;
  const filesPath = `users/${uid}/storageFiles`;

  try {
    const foldersQuery = query(
      collection(db, 'users', uid, 'storageFolders'),
      where('uid', '==', uid),
      limit(MAX_FOLDERS_QUERY)
    );
    const filesQuery = query(
      collection(db, 'users', uid, 'storageFiles'),
      where('uid', '==', uid),
      limit(MAX_FILES_QUERY)
    );

    const [foldersSnap, filesSnap, localFileIds] = await Promise.all([
      getDocs(foldersQuery),
      getDocs(filesQuery),
      listLocalStorageFileIds(uid),
    ]);

    const folders: StorageFolder[] = foldersSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: typeof data.id === 'string' ? data.id : d.id,
        uid: typeof data.uid === 'string' ? data.uid : uid,
        name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
        parentId: typeof data.parentId === 'string' ? data.parentId : '',
        color: isFolderColor(data.color) ? data.color : 'blue',
        createdAt: toDateOrNull(data.createdAt),
        updatedAt: toDateOrNull(data.updatedAt),
      };
    });

    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const files: StorageFile[] = filesSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const rawTags = Array.isArray(data.tags)
        ? data.tags.filter((t): t is string => typeof t === 'string')
        : [];
      return {
        id: typeof data.id === 'string' ? data.id : d.id,
        uid: typeof data.uid === 'string' ? data.uid : uid,
        folderId: typeof data.folderId === 'string' ? data.folderId : '',
        name: typeof data.name === 'string' ? data.name : 'Untitled File',
        fileType: isStorageFileType(data.fileType) ? data.fileType : 'upload',
        mimeType: typeof data.mimeType === 'string' ? data.mimeType : '',
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
        contentText: typeof data.contentText === 'string' ? data.contentText : '',
        storagePath: typeof data.storagePath === 'string' ? data.storagePath : '',
        downloadUrl: safeHttpsUrl(data.downloadUrl),
        storageMode: isStorageMode(data.storageMode) ? data.storageMode : 'indexeddb',
        tags: sanitizeTags(rawTags),
        createdAt: toDateOrNull(data.createdAt),
        updatedAt: toDateOrNull(data.updatedAt),
      };
    });

    files.sort((a, b) => {
      const aTime = a.updatedAt?.getTime() ?? a.createdAt?.getTime() ?? 0;
      const bTime = b.updatedAt?.getTime() ?? b.createdAt?.getTime() ?? 0;
      return bTime - aTime;
    });

    return { folders, files, localFileIds };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `${foldersPath} | ${filesPath}`
    );
  }
}

export async function createStorageFolder(params: {
  uid: string;
  name: string;
  parentId?: string;
  color?: FolderColor;
}): Promise<StorageFolder> {
  const { uid, parentId = '', color = 'blue' } = params;
  assertVerifiedOwner(uid);
  const cleanedName = sanitizeLabel(params.name, MAX_FOLDER_NAME_LENGTH);
  if (!cleanedName) {
    throw new Error('Folder name cannot be empty.');
  }

  const folderId = generateSafeId('fld');
  const safeParentId = /^[a-zA-Z0-9_\-]{1,128}$/.test(parentId) ? parentId : '';
  const safeColor: FolderColor = isFolderColor(color) ? color : 'blue';
  const path = `users/${uid}/storageFolders/${folderId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'storageFolders', folderId), {
      id: folderId,
      uid,
      name: cleanedName,
      parentId: safeParentId,
      color: safeColor,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id: folderId,
      uid,
      name: cleanedName,
      parentId: safeParentId,
      color: safeColor,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStorageFolder(params: {
  uid: string;
  folderId: string;
  name?: string;
  color?: FolderColor;
  parentId?: string;
  allFolders?: StorageFolder[];
}): Promise<void> {
  const { uid, folderId, name, color, parentId, allFolders } = params;
  assertVerifiedOwner(uid);

  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof name === 'string') {
    const cleaned = sanitizeLabel(name, MAX_FOLDER_NAME_LENGTH);
    if (!cleaned) {
      throw new Error('Folder name cannot be empty.');
    }
    updates.name = cleaned;
  }

  if (color !== undefined && isFolderColor(color)) {
    updates.color = color;
  }

  if (typeof parentId === 'string') {
    const safeParentId = /^[a-zA-Z0-9_\-]{1,128}$/.test(parentId) ? parentId : '';
    if (safeParentId === folderId) {
      throw new Error('A folder cannot be moved inside itself.');
    }
    if (safeParentId && allFolders) {
      const descendants = getDescendantFolderIds(allFolders, folderId);
      if (descendants.has(safeParentId)) {
        throw new Error('A folder cannot be moved into one of its subfolders.');
      }
    }
    updates.parentId = safeParentId;
  }

  const path = `users/${uid}/storageFolders/${folderId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'storageFolders', folderId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStorageFolder(params: {
  uid: string;
  folder: StorageFolder;
  allFolders: StorageFolder[];
  allFiles: StorageFile[];
  mode: 'move_to_parent' | 'delete_contents';
}): Promise<{ deletedFolderIds: string[]; deletedFileIds: string[] }> {
  const { uid, folder, allFolders, allFiles, mode } = params;
  assertVerifiedOwner(uid);

  const path = `users/${uid}/storageFolders/${folder.id}`;
  const deletedFolderIds: string[] = [folder.id];
  const deletedFileIds: string[] = [];
  const cloudPathsToDelete: string[] = [];

  try {
    const batch = writeBatch(db);

    if (mode === 'move_to_parent') {
      const targetParent = folder.parentId || '';
      for (const child of allFolders) {
        if (child.parentId === folder.id) {
          batch.update(doc(db, 'users', uid, 'storageFolders', child.id), {
            parentId: targetParent,
            updatedAt: serverTimestamp(),
          });
        }
      }
      for (const file of allFiles) {
        if (file.folderId === folder.id) {
          batch.update(doc(db, 'users', uid, 'storageFiles', file.id), {
            folderId: targetParent,
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.delete(doc(db, 'users', uid, 'storageFolders', folder.id));
    } else {
      const descendants = getDescendantFolderIds(allFolders, folder.id);
      const folderSet = new Set<string>([folder.id, ...descendants]);
      for (const id of descendants) {
        deletedFolderIds.push(id);
      }

      for (const file of allFiles) {
        if (folderSet.has(file.folderId)) {
          deletedFileIds.push(file.id);
          if (file.storagePath) {
            cloudPathsToDelete.push(file.storagePath);
          }
          batch.delete(doc(db, 'users', uid, 'storageFiles', file.id));
        }
      }

      for (const id of folderSet) {
        batch.delete(doc(db, 'users', uid, 'storageFolders', id));
      }
    }

    await batch.commit();

    // Clean up local blobs & optional Cloud Storage objects asynchronously after commit.
    await Promise.all([
      ...deletedFileIds.map((fileId) => deleteStorageBlob(uid, fileId)),
      ...cloudPathsToDelete.map((storagePath) => tryDeleteCloudFile(storagePath)),
    ]);

    return { deletedFolderIds, deletedFileIds };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createNoteFile(params: {
  uid: string;
  folderId?: string;
  name: string;
  contentText: string;
  mimeType?: string;
  tags?: string[];
}): Promise<StorageFile> {
  const { uid, folderId = '', mimeType = 'text/plain', tags = [] } = params;
  assertVerifiedOwner(uid);

  const cleanedName = sanitizeLabel(params.name, MAX_FILE_NAME_LENGTH);
  if (!cleanedName) {
    throw new Error('File name cannot be empty.');
  }

  const trimmedContent = params.contentText.slice(0, MAX_NOTE_CONTENT_LENGTH);
  const sizeBytes = new TextEncoder().encode(trimmedContent).length;
  const safeFolderId = /^[a-zA-Z0-9_\-]{1,128}$/.test(folderId) ? folderId : '';
  const safeTags = sanitizeTags(tags);
  const safeMime = sanitizeLabel(mimeType || 'text/plain', 120) || 'text/plain';
  const fileId = generateSafeId('fil');
  const path = `users/${uid}/storageFiles/${fileId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'storageFiles', fileId), {
      id: fileId,
      uid,
      folderId: safeFolderId,
      name: cleanedName,
      fileType: 'note',
      mimeType: safeMime,
      sizeBytes,
      contentText: trimmedContent,
      storagePath: '',
      downloadUrl: '',
      storageMode: 'note',
      tags: safeTags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id: fileId,
      uid,
      folderId: safeFolderId,
      name: cleanedName,
      fileType: 'note',
      mimeType: safeMime,
      sizeBytes,
      contentText: trimmedContent,
      storagePath: '',
      downloadUrl: '',
      storageMode: 'note',
      tags: safeTags,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadBinaryFileToStorage(params: {
  uid: string;
  folderId?: string;
  file: File;
  tags?: string[];
}): Promise<StorageFile> {
  const { uid, folderId = '', file, tags = [] } = params;
  assertVerifiedOwner(uid);

  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    throw new Error(`"${file.name}" exceeds the 25 MB per-file upload limit.`);
  }

  const cleanedName = sanitizeLabel(file.name, MAX_FILE_NAME_LENGTH) || 'Uploaded file';
  const safeFolderId = /^[a-zA-Z0-9_\-]{1,128}$/.test(folderId) ? folderId : '';
  const safeMime = sanitizeLabel(file.type || 'application/octet-stream', 120);
  const safeTags = sanitizeTags(tags);
  const fileId = generateSafeId('fil');

  // Always save locally in IndexedDB for instant offline/preview reliability.
  await saveStorageBlob(uid, fileId, file);

  // Attempt optional Cloud Storage upload for cross-device sync.
  const cloudResult = await tryUploadCloudFile(uid, fileId, file);
  const storageMode: StoragePersistenceMode = cloudResult ? 'cloud_and_local' : 'indexeddb';

  const path = `users/${uid}/storageFiles/${fileId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'storageFiles', fileId), {
      id: fileId,
      uid,
      folderId: safeFolderId,
      name: cleanedName,
      fileType: 'upload',
      mimeType: safeMime,
      sizeBytes: Math.max(0, Math.min(MAX_UPLOAD_SIZE_BYTES, Math.trunc(file.size))),
      contentText: '',
      storagePath: cloudResult?.storagePath ?? '',
      downloadUrl: cloudResult?.downloadUrl ?? '',
      storageMode,
      tags: safeTags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id: fileId,
      uid,
      folderId: safeFolderId,
      name: cleanedName,
      fileType: 'upload',
      mimeType: safeMime,
      sizeBytes: Math.max(0, Math.min(MAX_UPLOAD_SIZE_BYTES, Math.trunc(file.size))),
      contentText: '',
      storagePath: cloudResult?.storagePath ?? '',
      downloadUrl: cloudResult?.downloadUrl ?? '',
      storageMode,
      tags: safeTags,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    await deleteStorageBlob(uid, fileId);
    if (cloudResult?.storagePath) {
      await tryDeleteCloudFile(cloudResult.storagePath);
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStorageFile(params: {
  uid: string;
  fileId: string;
  name?: string;
  folderId?: string;
  contentText?: string;
  tags?: string[];
}): Promise<Partial<StorageFile>> {
  const { uid, fileId, name, folderId, contentText, tags } = params;
  assertVerifiedOwner(uid);

  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const localPatch: Partial<StorageFile> = {
    updatedAt: new Date(),
  };

  if (typeof name === 'string') {
    const cleaned = sanitizeLabel(name, MAX_FILE_NAME_LENGTH);
    if (!cleaned) {
      throw new Error('File name cannot be empty.');
    }
    updates.name = cleaned;
    localPatch.name = cleaned;
  }

  if (typeof folderId === 'string') {
    const safeFolderId = /^[a-zA-Z0-9_\-]{1,128}$/.test(folderId) ? folderId : '';
    updates.folderId = safeFolderId;
    localPatch.folderId = safeFolderId;
  }

  if (typeof contentText === 'string') {
    const trimmed = contentText.slice(0, MAX_NOTE_CONTENT_LENGTH);
    const bytes = new TextEncoder().encode(trimmed).length;
    updates.contentText = trimmed;
    updates.sizeBytes = bytes;
    localPatch.contentText = trimmed;
    localPatch.sizeBytes = bytes;
  }

  if (Array.isArray(tags)) {
    const safeTags = sanitizeTags(tags);
    updates.tags = safeTags;
    localPatch.tags = safeTags;
  }

  const path = `users/${uid}/storageFiles/${fileId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'storageFiles', fileId), updates);
    return localPatch;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStorageFile(params: {
  uid: string;
  file: StorageFile;
}): Promise<void> {
  const { uid, file } = params;
  assertVerifiedOwner(uid);
  const path = `users/${uid}/storageFiles/${file.id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'storageFiles', file.id));
    await deleteStorageBlob(uid, file.id);
    if (file.storagePath) {
      await tryDeleteCloudFile(file.storagePath);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function resolveFileBlobForAction(
  uid: string,
  file: StorageFile
): Promise<{ blob: Blob | null; remoteUrl: string }> {
  if (file.fileType === 'note') {
    return {
      blob: new Blob([file.contentText], { type: file.mimeType || 'text/plain;charset=utf-8' }),
      remoteUrl: '',
    };
  }
  const local = await getStorageBlob(uid, file.id);
  if (local) {
    return { blob: local, remoteUrl: file.downloadUrl };
  }
  return { blob: null, remoteUrl: file.downloadUrl };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
