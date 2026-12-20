import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { auth } from '../lib/firebase';
import {
  createNoteFile,
  createStorageFolder,
  deleteStorageFile,
  deleteStorageFolder,
  FOLDER_COLORS,
  formatBytes,
  getDescendantFolderIds,
  getFolderBreadcrumbs,
  loadUserStorageWorkspace,
  MAX_FILE_NAME_LENGTH,
  MAX_FOLDER_NAME_LENGTH,
  MAX_NOTE_CONTENT_LENGTH,
  resolveFileBlobForAction,
  triggerBlobDownload,
  updateStorageFile,
  updateStorageFolder,
  uploadBinaryFileToStorage,
  type FolderColor,
  type StorageFile,
  type StorageFolder,
} from '../lib/workspaceStorageVault';
import type { ModuleViewProps } from './types';

type NavScope =
  | { kind: 'recent' }
  | { kind: 'root' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'notes' }
  | { kind: 'uploads' };

type ViewMode = 'list' | 'grid';
type SortField = 'name' | 'size' | 'date';
type SortDir = 'asc' | 'desc';

type SelectedItem =
  | { type: 'folder'; id: string }
  | { type: 'file'; id: string }
  | null;

type ContextMenuTarget =
  | { type: 'empty' }
  | { type: 'folder'; folder: StorageFolder }
  | { type: 'file'; file: StorageFile };

interface ContextMenuState {
  x: number;
  y: number;
  target: ContextMenuTarget;
}

const FOLDER_COLOR_MAP: Record<FolderColor, { fill: string; dot: string; label: string }> = {
  blue: { fill: 'text-[#1a73e8]', dot: 'bg-[#1a73e8]', label: 'Blue' },
  indigo: { fill: 'text-indigo-600', dot: 'bg-indigo-600', label: 'Indigo' },
  emerald: { fill: 'text-emerald-600', dot: 'bg-emerald-600', label: 'Green' },
  amber: { fill: 'text-amber-600', dot: 'bg-amber-500', label: 'Amber' },
  rose: { fill: 'text-rose-600', dot: 'bg-rose-500', label: 'Rose' },
  slate: { fill: 'text-slate-600', dot: 'bg-slate-600', label: 'Slate' },
};

function formatModifiedDate(date: Date | null): string {
  if (!date) return 'Just now';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function getFileTypeLabel(file: StorageFile): string {
  if (file.fileType === 'note') {
    return file.name.toLowerCase().endsWith('.md') ? 'Markdown note' : 'Text note';
  }
  const lower = file.name.toLowerCase();
  const mime = file.mimeType.toLowerCase();
  if (mime.includes('pdf') || lower.endsWith('.pdf')) return 'PDF document';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return 'Image';
  if (mime.includes('spreadsheet') || mime.includes('excel') || /\.(xlsx?|csv)$/.test(lower)) {
    return lower.endsWith('.csv') ? 'CSV file' : 'Spreadsheet';
  }
  if (mime.includes('word') || /\.(docx?|rtf)$/.test(lower)) return 'Word document';
  if (mime.startsWith('text/') || /\.(txt|md|json|log)$/.test(lower)) return 'Text file';
  const ext = lower.includes('.') ? lower.split('.').pop()?.toUpperCase() : '';
  return ext ? `${ext} file` : 'File';
}

function getSyncLabel(file: StorageFile, localFileIds: Set<string>): string {
  if (file.fileType === 'note') return 'Synced';
  if (file.storageMode === 'cloud_and_local') return 'Synced';
  if (!localFileIds.has(file.id) && !file.downloadUrl) return 'Other browser';
  return 'This browser';
}

function FileGlyph({ file, size = 'sm' }: { file: StorageFile; size?: 'sm' | 'lg' }) {
  const cls = size === 'lg' ? 'w-10 h-10 stroke-[1.5]' : 'w-[18px] h-[18px] stroke-[1.8]';
  if (file.fileType === 'note') {
    return <FileText className={`${cls} text-[#1a73e8] shrink-0`} aria-hidden="true" />;
  }
  const lower = file.name.toLowerCase();
  const mime = file.mimeType.toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/.test(lower)) {
    return <ImageIcon className={`${cls} text-emerald-600 shrink-0`} aria-hidden="true" />;
  }
  if (mime.includes('spreadsheet') || mime.includes('excel') || /\.(xlsx?|csv)$/.test(lower)) {
    return <FileSpreadsheet className={`${cls} text-green-700 shrink-0`} aria-hidden="true" />;
  }
  if (mime.includes('pdf') || lower.endsWith('.pdf')) {
    return <FileText className={`${cls} text-rose-600 shrink-0`} aria-hidden="true" />;
  }
  if (mime.includes('word') || /\.(docx?|rtf)$/.test(lower)) {
    return <FileText className={`${cls} text-indigo-600 shrink-0`} aria-hidden="true" />;
  }
  return <File className={`${cls} text-slate-500 shrink-0`} aria-hidden="true" />;
}

function parseTagsInput(raw: string): string[] {
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function buildFolderDepthOptions(
  folders: StorageFolder[],
  excludeIds: Set<string> = new Set()
): Array<{ id: string; label: string }> {
  const byParent = new Map<string, StorageFolder[]>();
  for (const f of folders) {
    if (excludeIds.has(f.id)) continue;
    const key = f.parentId && !excludeIds.has(f.parentId) ? f.parentId : '';
    const list = byParent.get(key) ?? [];
    list.push(f);
    byParent.set(key, list);
  }
  const options: Array<{ id: string; label: string }> = [];
  const walk = (parentId: string, depth: number) => {
    const children = (byParent.get(parentId) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
    for (const child of children) {
      options.push({
        id: child.id,
        label: `${depth > 0 ? `${'  '.repeat(depth)}└ ` : ''}${child.name}`,
      });
      walk(child.id, depth + 1);
    }
  };
  walk('', 0);
  return options;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function StorageModule(_props: ModuleViewProps) {
  const [uid, setUid] = useState<string>(() => auth.currentUser?.uid ?? '');
  const [folders, setFolders] = useState<StorageFolder[]>([]);
  const [files, setFiles] = useState<StorageFile[]>([]);
  const [localFileIds, setLocalFileIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [snackbar, setSnackbar] = useState<string>('');

  const [scope, setScope] = useState<NavScope>({ kind: 'root' });
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [myFilesExpanded, setMyFilesExpanded] = useState<boolean>(true);
  const [newMenuOpen, setNewMenuOpen] = useState<boolean>(false);

  const [selected, setSelected] = useState<SelectedItem>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [isDraggingUpload, setIsDraggingUpload] = useState<boolean>(false);
  const [draggedFileId, setDraggedFileId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);

  // Dialog states
  const [folderModal, setFolderModal] = useState<
    | null
    | {
        mode: 'create' | 'edit';
        folderId?: string;
        name: string;
        parentId: string;
        color: FolderColor;
      }
  >(null);

  const [deleteFolderTarget, setDeleteFolderTarget] = useState<StorageFolder | null>(null);
  const [deleteFolderMode, setDeleteFolderMode] = useState<'move_to_parent' | 'delete_contents'>(
    'move_to_parent'
  );

  const [noteModal, setNoteModal] = useState<
    | null
    | {
        name: string;
        folderId: string;
        format: 'txt' | 'md';
        tagsInput: string;
        contentText: string;
      }
  >(null);

  const [editFileModal, setEditFileModal] = useState<
    | null
    | {
        file: StorageFile;
        name: string;
        folderId: string;
        tagsInput: string;
      }
  >(null);

  const [deleteFileTarget, setDeleteFileTarget] = useState<StorageFile | null>(null);

  // Preview / Editor dialog
  const [activeFile, setActiveFile] = useState<StorageFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewText, setPreviewText] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewMissing, setPreviewMissing] = useState<boolean>(false);
  const [noteDraftName, setNoteDraftName] = useState<string>('');
  const [noteDraftText, setNoteDraftText] = useState<string>('');
  const [noteDraftTags, setNoteDraftTags] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);
  const objectUrlRef = useRef<string>('');

  const showSnackbar = useCallback((message: string) => {
    setSnackbar(message);
    window.setTimeout(() => {
      setSnackbar((prev) => (prev === message ? '' : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setUid(user?.uid ?? '');
    });
    return () => unsub();
  }, []);

  const refreshWorkspace = useCallback(async (activeUid: string) => {
    if (!activeUid) {
      setFolders([]);
      setFiles([]);
      setLocalFileIds(new Set());
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const snapshot = await loadUserStorageWorkspace(activeUid);
      setFolders(snapshot.folders);
      setFiles(snapshot.files);
      setLocalFileIds(snapshot.localFileIds);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load your files right now.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace(uid);
  }, [uid, refreshWorkspace]);

  // Close popovers on outside click / scroll
  useEffect(() => {
    const handleGlobalClick = (event: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(event.target as Node)) {
        setNewMenuOpen(false);
      }
      setContextMenu(null);
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = '';
      }
    };
  }, []);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const fileById = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);

  const childFoldersMap = useMemo(() => {
    const map = new Map<string, StorageFolder[]>();
    for (const folder of folders) {
      const parentKey = folder.parentId && folderById.has(folder.parentId) ? folder.parentId : '';
      const list = map.get(parentKey) ?? [];
      list.push(folder);
      map.set(parentKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }
    return map;
  }, [folders, folderById]);

  const totalSizeBytes = useMemo(
    () => files.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [files]
  );

  const currentFolderId = scope.kind === 'folder' ? scope.folderId : '';
  const currentFolder = scope.kind === 'folder' ? folderById.get(scope.folderId) ?? null : null;

  const breadcrumbs = useMemo(
    () => (scope.kind === 'folder' ? getFolderBreadcrumbs(folders, scope.folderId) : []),
    [folders, scope]
  );

  const openFilePreview = useCallback(
    async (file: StorageFile) => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = '';
      }
      setActiveFile(file);
      setPreviewUrl('');
      setPreviewText('');
      setPreviewMissing(false);
      setNoteDraftName(file.name);
      setNoteDraftText(file.contentText);
      setNoteDraftTags(file.tags.join(', '));
      if (file.fileType === 'note') return;

      setPreviewLoading(true);
      try {
        const { blob, remoteUrl } = await resolveFileBlobForAction(uid, file);
        const lower = file.name.toLowerCase();
        const mime = file.mimeType.toLowerCase();
        const isTextLike =
          mime.startsWith('text/') ||
          mime.includes('json') ||
          /\.(txt|md|csv|json|log)$/.test(lower);

        if (blob) {
          if (isTextLike && blob.size <= 500_000) {
            setPreviewText(await blob.text());
          }
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          setPreviewUrl(url);
        } else if (remoteUrl) {
          setPreviewUrl(remoteUrl);
        } else {
          setPreviewMissing(true);
        }
      } catch {
        setPreviewMissing(true);
      } finally {
        setPreviewLoading(false);
      }
    },
    [uid]
  );

  const closePreview = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = '';
    }
    setActiveFile(null);
    setPreviewUrl('');
    setPreviewText('');
    setPreviewMissing(false);
  }, []);

  const navigateIntoFolder = useCallback(
    (folderId: string) => {
      setScope({ kind: 'folder', folderId });
      setSelected(null);
      setSearchQuery('');
      const target = folderById.get(folderId);
      if (target?.parentId) {
        setExpandedIds((prev) => new Set(prev).add(target.parentId));
      }
      setMyFilesExpanded(true);
    },
    [folderById]
  );

  const handleGoUp = () => {
    if (scope.kind !== 'folder') return;
    if (currentFolder?.parentId && folderById.has(currentFolder.parentId)) {
      setScope({ kind: 'folder', folderId: currentFolder.parentId });
    } else {
      setScope({ kind: 'root' });
    }
    setSelected(null);
  };

  // Keyboard shortcuts like ChromeOS Files
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) return;
      if (folderModal || deleteFolderTarget || noteModal || editFileModal || deleteFileTarget) {
        if (event.key === 'Escape') {
          setFolderModal(null);
          setDeleteFolderTarget(null);
          setNoteModal(null);
          setEditFileModal(null);
          setDeleteFileTarget(null);
        }
        return;
      }
      if (activeFile) {
        if (event.key === 'Escape') closePreview();
        return;
      }
      if (event.key === 'Escape') {
        setSelected(null);
        setContextMenu(null);
        setNewMenuOpen(false);
        return;
      }
      if (event.key === 'Enter' && selected) {
        event.preventDefault();
        if (selected.type === 'folder') {
          navigateIntoFolder(selected.id);
        } else {
          const file = fileById.get(selected.id);
          if (file) void openFilePreview(file);
        }
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
        event.preventDefault();
        if (selected.type === 'folder') {
          const folder = folderById.get(selected.id);
          if (folder) {
            setDeleteFolderMode('move_to_parent');
            setDeleteFolderTarget(folder);
          }
        } else {
          const file = fileById.get(selected.id);
          if (file) setDeleteFileTarget(file);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selected,
    folderById,
    fileById,
    folderModal,
    deleteFolderTarget,
    noteModal,
    editFileModal,
    deleteFileTarget,
    activeFile,
    closePreview,
    navigateIntoFolder,
    openFilePreview,
  ]);

  const trimmedSearch = searchQuery.trim().toLowerCase();

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'date' ? 'desc' : 'asc');
    }
  };

  const visibleFolders = useMemo(() => {
    let list: StorageFolder[] = [];
    if (trimmedSearch) {
      list = folders.filter((f) => f.name.toLowerCase().includes(trimmedSearch));
    } else if (scope.kind === 'root') {
      list = childFoldersMap.get('') ?? [];
    } else if (scope.kind === 'folder') {
      list = childFoldersMap.get(scope.folderId) ?? [];
    } else {
      return [];
    }

    return [...list].sort((a, b) => {
      if (sortField === 'date') {
        const diff = (a.updatedAt?.getTime() ?? 0) - (b.updatedAt?.getTime() ?? 0);
        return sortDir === 'asc' ? diff : -diff;
      }
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [folders, childFoldersMap, scope, trimmedSearch, sortField, sortDir]);

  const visibleFiles = useMemo(() => {
    const filtered = files.filter((file) => {
      if (trimmedSearch) {
        const haystack = [
          file.name,
          file.contentText,
          ...file.tags,
          folderById.get(file.folderId)?.name ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(trimmedSearch);
      }
      if (scope.kind === 'recent') return true;
      if (scope.kind === 'notes') return file.fileType === 'note';
      if (scope.kind === 'uploads') return file.fileType === 'upload';
      if (scope.kind === 'root') return !file.folderId || !folderById.has(file.folderId);
      return file.folderId === scope.folderId;
    });

    const effectiveField = scope.kind === 'recent' && sortField === 'name' && !trimmedSearch ? 'date' : sortField;
    const effectiveDir = scope.kind === 'recent' && sortField === 'name' && !trimmedSearch ? 'desc' : sortDir;

    return [...filtered].sort((a, b) => {
      if (effectiveField === 'size') {
        const diff = (a.sizeBytes || 0) - (b.sizeBytes || 0);
        return effectiveDir === 'asc' ? diff : -diff;
      }
      if (effectiveField === 'date') {
        const aTime = (a.updatedAt ?? a.createdAt)?.getTime() ?? 0;
        const bTime = (b.updatedAt ?? b.createdAt)?.getTime() ?? 0;
        const diff = aTime - bTime;
        return effectiveDir === 'asc' ? diff : -diff;
      }
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      return effectiveDir === 'asc' ? cmp : -cmp;
    });
  }, [files, folderById, scope, trimmedSearch, sortField, sortDir]);

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!uid) {
        setError('Please sign in to upload files.');
        return;
      }
      const list = Array.from(fileList);
      if (list.length === 0) return;

      setUploading(true);
      setError('');
      const targetFolderId =
        scope.kind === 'folder' ? scope.folderId : '';
      const added: StorageFile[] = [];
      const failures: string[] = [];

      for (const file of list) {
        try {
          const saved = await uploadBinaryFileToStorage({
            uid,
            folderId: targetFolderId,
            file,
          });
          added.push(saved);
        } catch (err) {
          failures.push(err instanceof Error ? err.message : `Failed to upload ${file.name}`);
        }
      }

      if (added.length > 0) {
        setFiles((prev) => [...added, ...prev]);
        setLocalFileIds((prev) => {
          const next = new Set(prev);
          for (const item of added) next.add(item.id);
          return next;
        });
        showSnackbar(
          added.length === 1 ? `Uploaded ${added[0].name}` : `Uploaded ${added.length} files`
        );
      }

      if (failures.length > 0) setError(failures.join(' '));
      setUploading(false);
    },
    [uid, scope, showSnackbar]
  );

  const handleMoveFileDrop = useCallback(
    async (fileId: string, destinationFolderId: string) => {
      if (!uid) return;
      const file = fileById.get(fileId);
      if (!file || file.folderId === destinationFolderId) return;
      try {
        const patch = await updateStorageFile({
          uid,
          fileId,
          folderId: destinationFolderId,
        });
        setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, ...patch } : f)));
        const destName = destinationFolderId
          ? folderById.get(destinationFolderId)?.name ?? 'folder'
          : 'My files';
        showSnackbar(`Moved "${file.name}" to ${destName}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not move file.');
      }
    },
    [uid, fileById, folderById, showSnackbar]
  );

  const handleSaveFolderModal = async () => {
    if (!uid || !folderModal) return;
    if (!folderModal.name.trim()) {
      setError('Enter a folder name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (folderModal.mode === 'create') {
        const created = await createStorageFolder({
          uid,
          name: folderModal.name,
          parentId: folderModal.parentId,
          color: folderModal.color,
        });
        setFolders((prev) =>
          [...prev, created].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          )
        );
        if (created.parentId) {
          setExpandedIds((prev) => new Set(prev).add(created.parentId));
        }
        setMyFilesExpanded(true);
        setSelected({ type: 'folder', id: created.id });
        setFolderModal(null);
        showSnackbar(`Created folder "${created.name}"`);
      } else if (folderModal.folderId) {
        await updateStorageFolder({
          uid,
          folderId: folderModal.folderId,
          name: folderModal.name,
          parentId: folderModal.parentId,
          color: folderModal.color,
          allFolders: folders,
        });
        setFolders((prev) =>
          prev
            .map((f) =>
              f.id === folderModal.folderId
                ? {
                    ...f,
                    name: folderModal.name.trim().slice(0, MAX_FOLDER_NAME_LENGTH),
                    parentId: folderModal.parentId,
                    color: folderModal.color,
                    updatedAt: new Date(),
                  }
                : f
            )
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        );
        setFolderModal(null);
        showSnackbar('Folder updated');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save folder.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!uid || !deleteFolderTarget) return;
    setSaving(true);
    setError('');
    try {
      const { deletedFolderIds, deletedFileIds } = await deleteStorageFolder({
        uid,
        folder: deleteFolderTarget,
        allFolders: folders,
        allFiles: files,
        mode: deleteFolderMode,
      });
      const deletedFolderSet = new Set(deletedFolderIds);
      const deletedFileSet = new Set(deletedFileIds);

      if (deleteFolderMode === 'move_to_parent') {
        const targetParent = deleteFolderTarget.parentId || '';
        setFolders((prev) =>
          prev
            .filter((f) => f.id !== deleteFolderTarget.id)
            .map((f) =>
              f.parentId === deleteFolderTarget.id ? { ...f, parentId: targetParent } : f
            )
        );
        setFiles((prev) =>
          prev.map((f) =>
            f.folderId === deleteFolderTarget.id ? { ...f, folderId: targetParent } : f
          )
        );
        if (scope.kind === 'folder' && scope.folderId === deleteFolderTarget.id) {
          setScope(targetParent ? { kind: 'folder', folderId: targetParent } : { kind: 'root' });
        }
        showSnackbar(`Deleted "${deleteFolderTarget.name}"`);
      } else {
        setFolders((prev) => prev.filter((f) => !deletedFolderSet.has(f.id)));
        setFiles((prev) => prev.filter((f) => !deletedFileSet.has(f.id)));
        if (activeFile && deletedFileSet.has(activeFile.id)) closePreview();
        if (scope.kind === 'folder' && deletedFolderSet.has(scope.folderId)) {
          setScope(
            deleteFolderTarget.parentId
              ? { kind: 'folder', folderId: deleteFolderTarget.parentId }
              : { kind: 'root' }
          );
        }
        showSnackbar(`Deleted "${deleteFolderTarget.name}" and contents`);
      }
      setSelected(null);
      setDeleteFolderTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete folder.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNote = async () => {
    if (!uid || !noteModal) return;
    const rawName = noteModal.name.trim();
    if (!rawName) {
      setError('Enter a file name.');
      return;
    }
    const ext = `.${noteModal.format}`;
    const finalName = /\.(txt|md)$/i.test(rawName) ? rawName : `${rawName}${ext}`;
    setSaving(true);
    setError('');
    try {
      const created = await createNoteFile({
        uid,
        folderId: noteModal.folderId,
        name: finalName,
        contentText: noteModal.contentText,
        mimeType: noteModal.format === 'md' ? 'text/markdown' : 'text/plain',
        tags: parseTagsInput(noteModal.tagsInput),
      });
      setFiles((prev) => [created, ...prev]);
      setSelected({ type: 'file', id: created.id });
      setNoteModal(null);
      showSnackbar(`Created ${created.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create file.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditFileModal = async () => {
    if (!uid || !editFileModal) return;
    if (!editFileModal.name.trim()) {
      setError('File name cannot be empty.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const patch = await updateStorageFile({
        uid,
        fileId: editFileModal.file.id,
        name: editFileModal.name,
        folderId: editFileModal.folderId,
        tags: parseTagsInput(editFileModal.tagsInput),
      });
      setFiles((prev) =>
        prev.map((f) => (f.id === editFileModal.file.id ? { ...f, ...patch } : f))
      );
      if (activeFile?.id === editFileModal.file.id) {
        setActiveFile((prev) => (prev ? { ...prev, ...patch } : prev));
      }
      setEditFileModal(null);
      showSnackbar('File updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update file.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveActiveNote = async () => {
    if (!uid || !activeFile || activeFile.fileType !== 'note') return;
    if (!noteDraftName.trim()) {
      setError('File name cannot be empty.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const patch = await updateStorageFile({
        uid,
        fileId: activeFile.id,
        name: noteDraftName,
        contentText: noteDraftText,
        tags: parseTagsInput(noteDraftTags),
      });
      const updated = { ...activeFile, ...patch };
      setActiveFile(updated);
      setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      showSnackbar('Saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!uid || !deleteFileTarget) return;
    setSaving(true);
    setError('');
    try {
      await deleteStorageFile({ uid, file: deleteFileTarget });
      setFiles((prev) => prev.filter((f) => f.id !== deleteFileTarget.id));
      setLocalFileIds((prev) => {
        const next = new Set(prev);
        next.delete(deleteFileTarget.id);
        return next;
      });
      if (activeFile?.id === deleteFileTarget.id) closePreview();
      setSelected(null);
      showSnackbar(`Deleted ${deleteFileTarget.name}`);
      setDeleteFileTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete file.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFile = async (file: StorageFile) => {
    setError('');
    try {
      const { blob, remoteUrl } = await resolveFileBlobForAction(uid, file);
      if (blob) {
        triggerBlobDownload(blob, file.name);
        return;
      }
      if (remoteUrl) {
        const response = await fetch(remoteUrl);
        if (!response.ok) throw new Error('Download failed.');
        triggerBlobDownload(await response.blob(), file.name);
        return;
      }
      setError(`"${file.name}" is only stored in the original browser where it was uploaded.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download file.');
    }
  };

  const handleWindowDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.dataTransfer.types.includes('Files') && !draggedFileId) {
      setIsDraggingUpload(true);
    }
  };

  const handleWindowDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDraggingUpload(false);
  };

  const handleWindowDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDraggingUpload(false);
    setDropTargetFolderId(null);
    if (draggedFileId) {
      setDraggedFileId(null);
      return;
    }
    if (event.dataTransfer.files?.length) {
      void handleUploadFiles(event.dataTransfer.files);
    }
  };

  const openContextMenu = (
    event: ReactMouseEvent,
    target: ContextMenuState['target']
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const menuWidth = 200;
    const menuHeight = 220;
    const x = Math.min(event.clientX, window.innerWidth - menuWidth - 12);
    const y = Math.min(event.clientY, window.innerHeight - menuHeight - 12);
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), target });
    if (target.type === 'folder') {
      setSelected({ type: 'folder', id: target.folder.id });
    } else if (target.type === 'file') {
      setSelected({ type: 'file', id: target.file.id });
    }
  };

  const selectedFolder = selected?.type === 'folder' ? folderById.get(selected.id) ?? null : null;
  const selectedFile = selected?.type === 'file' ? fileById.get(selected.id) ?? null : null;

  const folderOptionsForMove = useMemo(() => {
    if (folderModal?.mode === 'edit' && folderModal.folderId) {
      const excluded = new Set<string>([
        folderModal.folderId,
        ...getDescendantFolderIds(folders, folderModal.folderId),
      ]);
      return buildFolderDepthOptions(folders, excluded);
    }
    return buildFolderDepthOptions(folders);
  }, [folders, folderModal]);

  const allFolderOptions = useMemo(() => buildFolderDepthOptions(folders), [folders]);

  const renderSidebarFolderTree = (parentId: string, depth: number) => {
    const items = childFoldersMap.get(parentId) ?? [];
    if (items.length === 0) return null;

    return items.map((folder) => {
      const children = childFoldersMap.get(folder.id) ?? [];
      const hasChildren = children.length > 0;
      const isExpanded = expandedIds.has(folder.id);
      const isActive = scope.kind === 'folder' && scope.folderId === folder.id;
      const isDropTarget = dropTargetFolderId === folder.id;
      const colorStyle = FOLDER_COLOR_MAP[folder.color];

      return (
        <div key={folder.id}>
          <div
            onDragOver={(e) => {
              if (!draggedFileId) return;
              e.preventDefault();
              e.stopPropagation();
              setDropTargetFolderId(folder.id);
            }}
            onDragLeave={() => {
              if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
            }}
            onDrop={(e) => {
              if (!draggedFileId) return;
              e.preventDefault();
              e.stopPropagation();
              const fid = draggedFileId;
              setDraggedFileId(null);
              setDropTargetFolderId(null);
              void handleMoveFileDrop(fid, folder.id);
            }}
            onContextMenu={(e) => openContextMenu(e, { type: 'folder', folder })}
            style={{ paddingLeft: `${depth * 14 + 10}px` }}
            className={`flex items-center gap-1 pr-2 h-8 rounded-r-full mr-2 text-[13px] transition-colors select-none cursor-pointer ${
              isDropTarget
                ? 'bg-[#d2e3fc] text-[#174ea6] font-medium'
                : isActive
                  ? 'bg-[#e8f0fe] text-[#1967d2] font-medium'
                  : 'text-[#3c4043] hover:bg-[#ebeff4]'
            }`}
            onClick={() => navigateIntoFolder(folder.id)}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!hasChildren) return;
                setExpandedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(folder.id)) next.delete(folder.id);
                  else next.add(folder.id);
                  return next;
                });
              }}
              aria-label={hasChildren ? (isExpanded ? 'Collapse folder' : 'Expand folder') : undefined}
              className={`w-4 h-4 flex items-center justify-center shrink-0 text-slate-500 ${
                hasChildren ? 'cursor-pointer hover:text-slate-800' : 'opacity-0 pointer-events-none'
              }`}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {isActive ? (
              <FolderOpen className={`w-4 h-4 shrink-0 ${colorStyle.fill}`} aria-hidden="true" />
            ) : (
              <Folder className={`w-4 h-4 shrink-0 ${colorStyle.fill}`} aria-hidden="true" />
            )}
            <span className="truncate ml-1.5">{folder.name}</span>
          </div>
          {hasChildren && isExpanded && renderSidebarFolderTree(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-slate-600" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-slate-600" aria-hidden="true" />
    );
  };

  const scopeTitle =
    scope.kind === 'recent'
      ? 'Recent'
      : scope.kind === 'notes'
        ? 'Notes'
        : scope.kind === 'uploads'
          ? 'Uploaded'
          : 'My files';

  return (
    <div
      className="h-[calc(100vh-112px)] min-h-[560px] rounded-[16px] bg-white border border-slate-200/90 flex flex-col overflow-hidden relative select-none"
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          if (event.target.files?.length) {
            void handleUploadFiles(event.target.files);
          }
          event.target.value = '';
        }}
      />

      {/* Top ChromeOS Files Toolbar */}
      <div className="h-[56px] px-4 border-b border-slate-200/80 bg-white flex items-center justify-between gap-3 shrink-0">
        {/* Left: Breadcrumbs OR Selection Actions */}
        {selected ? (
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSelected(null)}
              title="Clear selection"
              aria-label="Clear selection"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
            <span className="text-[13.5px] font-medium text-[#202124] truncate max-w-[260px]">
              {selectedFolder?.name ?? selectedFile?.name ?? '1 selected'}
            </span>
            <span className="text-slate-300 hidden sm:inline">|</span>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title={selectedFolder ? 'Open folder' : 'Open file'}
                onClick={() => {
                  if (selectedFolder) navigateIntoFolder(selectedFolder.id);
                  else if (selectedFile) void openFilePreview(selectedFile);
                }}
                className="h-8 px-2.5 rounded-full text-[12.5px] font-medium text-[#1a73e8] hover:bg-[#e8f0fe] cursor-pointer whitespace-nowrap"
              >
                Open
              </button>
              {selectedFile && (
                <button
                  type="button"
                  title="Download"
                  aria-label="Download"
                  onClick={() => void handleDownloadFile(selectedFile)}
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                title={selectedFolder ? 'Rename folder' : 'Rename or move'}
                aria-label={selectedFolder ? 'Rename folder' : 'Rename or move'}
                onClick={() => {
                  if (selectedFolder) {
                    setFolderModal({
                      mode: 'edit',
                      folderId: selectedFolder.id,
                      name: selectedFolder.name,
                      parentId: selectedFolder.parentId,
                      color: selectedFolder.color,
                    });
                  } else if (selectedFile) {
                    setEditFileModal({
                      file: selectedFile,
                      name: selectedFile.name,
                      folderId: selectedFile.folderId,
                      tagsInput: selectedFile.tags.join(', '),
                    });
                  }
                }}
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Delete"
                aria-label="Delete"
                onClick={() => {
                  if (selectedFolder) {
                    setDeleteFolderMode('move_to_parent');
                    setDeleteFolderTarget(selectedFolder);
                  } else if (selectedFile) {
                    setDeleteFileTarget(selectedFile);
                  }
                }}
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-600 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1 min-w-0">
            {scope.kind === 'folder' && (
              <button
                type="button"
                onClick={handleGoUp}
                title="Back"
                aria-label="Back to parent folder"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0 mr-0.5"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <nav aria-label="Folder path" className="flex items-center gap-1 min-w-0 text-[14px]">
              <button
                type="button"
                onClick={() => {
                  setScope(
                    scope.kind === 'recent' || scope.kind === 'notes' || scope.kind === 'uploads'
                      ? scope
                      : { kind: 'root' }
                  );
                  setSelected(null);
                  setSearchQuery('');
                }}
                className={`px-2 py-1 rounded-md truncate cursor-pointer whitespace-nowrap transition-colors ${
                  scope.kind === 'folder'
                    ? 'text-[#5f6368] hover:bg-slate-100 font-medium'
                    : 'text-[#202124] font-semibold'
                }`}
              >
                {scopeTitle}
              </button>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.id} className="inline-flex items-center gap-1 min-w-0">
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => navigateIntoFolder(crumb.id)}
                    className={`px-2 py-1 rounded-md truncate max-w-[180px] cursor-pointer whitespace-nowrap transition-colors ${
                      idx === breadcrumbs.length - 1
                        ? 'text-[#202124] font-semibold'
                        : 'text-[#5f6368] hover:bg-slate-100 font-medium'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>
          </div>
        )}

        {/* Right: Search, View, Refresh, + New */}
        <div className="flex items-center gap-1.5 shrink-0">
          {searchOpen || searchQuery ? (
            <div className="flex items-center h-9 px-3 rounded-full bg-[#f1f3f4] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#1a73e8]/30 w-[180px] sm:w-[240px] transition-all">
              <Search className="w-4 h-4 text-[#5f6368] shrink-0 mr-2" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onBlur={() => {
                  if (!searchQuery) setSearchOpen(false);
                }}
                placeholder="Search files"
                className="w-full bg-transparent text-[13px] text-[#202124] placeholder:text-[#5f6368] focus:outline-none select-text"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  aria-label="Clear search"
                  className="text-slate-500 hover:text-slate-800 cursor-pointer ml-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              title="Search"
              aria-label="Search files"
              onClick={() => {
                setSearchOpen(true);
                window.setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[#5f6368] hover:bg-[#f1f3f4] cursor-pointer transition-colors"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          )}

          <button
            type="button"
            title={viewMode === 'list' ? 'Switch to grid view' : 'Switch to list view'}
            aria-label={viewMode === 'list' ? 'Switch to grid view' : 'Switch to list view'}
            onClick={() => setViewMode((prev) => (prev === 'list' ? 'grid' : 'list'))}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[#5f6368] hover:bg-[#f1f3f4] cursor-pointer transition-colors"
          >
            {viewMode === 'list' ? (
              <LayoutGrid className="w-[18px] h-[18px]" />
            ) : (
              <List className="w-[18px] h-[18px]" />
            )}
          </button>

          <button
            type="button"
            title="Refresh"
            aria-label="Refresh files"
            disabled={loading}
            onClick={() => void refreshWorkspace(uid)}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[#5f6368] hover:bg-[#f1f3f4] cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-[17px] h-[17px] ${loading ? 'animate-spin' : ''}`} />
          </button>

          <div className="relative ml-1" ref={newMenuRef}>
            <button
              type="button"
              disabled={uploading}
              onClick={(e) => {
                e.stopPropagation();
                setNewMenuOpen((prev) => !prev);
              }}
              className="h-9 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{uploading ? 'Uploading...' : 'New'}</span>
            </button>

            {newMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 mt-1.5 w-48 rounded-[12px] bg-white border border-slate-200 shadow-lg py-1.5 z-40"
              >
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setFolderModal({
                      mode: 'create',
                      name: '',
                      parentId: currentFolderId,
                      color: 'blue',
                    });
                  }}
                  className="w-full px-3.5 py-2 text-left text-[13px] text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-3 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4 text-[#5f6368]" />
                  New folder
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setNoteModal({
                      name: '',
                      folderId: currentFolderId,
                      format: 'txt',
                      tagsInput: '',
                      contentText: '',
                    });
                  }}
                  className="w-full px-3.5 py-2 text-left text-[13px] text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-3 cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-[#5f6368]" />
                  New text file
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full px-3.5 py-2 text-left text-[13px] text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-3 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[#5f6368]" />
                  Upload files
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Window: Quiet Left Rail + Files Canvas */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        {/* Left Navigation Rail (ChromeOS style) */}
        <aside className="w-full md:w-[232px] shrink-0 bg-[#f7f9fc] border-b md:border-b-0 md:border-r border-slate-200/80 flex flex-col justify-between py-2.5 overflow-y-auto">
          <nav aria-label="Storage navigation" className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setScope({ kind: 'recent' });
                setSelected(null);
              }}
              className={`w-[calc(100%-8px)] h-9 pl-4 pr-3 mr-2 rounded-r-full flex items-center gap-3 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                scope.kind === 'recent'
                  ? 'bg-[#e8f0fe] text-[#1967d2] font-medium'
                  : 'text-[#3c4043] hover:bg-[#ebeff4]'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Recent</span>
            </button>

            <div className="pt-1">
              <div
                onDragOver={(e) => {
                  if (!draggedFileId) return;
                  e.preventDefault();
                  setDropTargetFolderId('__root__');
                }}
                onDragLeave={() => {
                  if (dropTargetFolderId === '__root__') setDropTargetFolderId(null);
                }}
                onDrop={(e) => {
                  if (!draggedFileId) return;
                  e.preventDefault();
                  const fid = draggedFileId;
                  setDraggedFileId(null);
                  setDropTargetFolderId(null);
                  void handleMoveFileDrop(fid, '');
                }}
                onClick={() => {
                  setScope({ kind: 'root' });
                  setSelected(null);
                }}
                className={`w-[calc(100%-8px)] h-9 pl-2 pr-3 mr-2 rounded-r-full flex items-center gap-1 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                  dropTargetFolderId === '__root__'
                    ? 'bg-[#d2e3fc] text-[#174ea6] font-medium'
                    : scope.kind === 'root'
                      ? 'bg-[#e8f0fe] text-[#1967d2] font-medium'
                      : 'text-[#3c4043] hover:bg-[#ebeff4]'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMyFilesExpanded((prev) => !prev);
                  }}
                  aria-label={myFilesExpanded ? 'Collapse My files' : 'Expand My files'}
                  className="w-4 h-4 flex items-center justify-center shrink-0 text-slate-500 cursor-pointer"
                >
                  {myFilesExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                <Folder className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
                <span className="ml-1.5">My files</span>
              </div>

              {myFilesExpanded && folders.length > 0 && (
                <div className="mt-0.5 space-y-0.5">{renderSidebarFolderTree('', 1)}</div>
              )}
            </div>

            <div className="pt-2 mt-2 border-t border-slate-200/70 space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  setScope({ kind: 'notes' });
                  setSelected(null);
                }}
                className={`w-[calc(100%-8px)] h-9 pl-4 pr-3 mr-2 rounded-r-full flex items-center gap-3 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                  scope.kind === 'notes'
                    ? 'bg-[#e8f0fe] text-[#1967d2] font-medium'
                    : 'text-[#3c4043] hover:bg-[#ebeff4]'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Notes</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope({ kind: 'uploads' });
                  setSelected(null);
                }}
                className={`w-[calc(100%-8px)] h-9 pl-4 pr-3 mr-2 rounded-r-full flex items-center gap-3 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                  scope.kind === 'uploads'
                    ? 'bg-[#e8f0fe] text-[#1967d2] font-medium'
                    : 'text-[#3c4043] hover:bg-[#ebeff4]'
                }`}
              >
                <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Uploaded</span>
              </button>
            </div>
          </nav>

          <div className="hidden md:block px-4 pt-4 text-[12px] text-[#5f6368] tabular-nums">
            <span>
              {folders.length} {folders.length === 1 ? 'folder' : 'folders'}
            </span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
            <div className="mt-0.5 text-[#70757a]">{formatBytes(totalSizeBytes)} used</div>
          </div>
        </aside>

        {/* Right File Canvas */}
        <div
          className="flex-1 min-w-0 overflow-y-auto relative bg-white"
          onClick={() => {
            setSelected(null);
            setContextMenu(null);
          }}
          onContextMenu={(e) => openContextMenu(e, { type: 'empty' })}
        >
          {isDraggingUpload && (
            <div className="pointer-events-none absolute inset-3 z-20 rounded-[12px] border-2 border-dashed border-[#1a73e8] bg-[#e8f0fe]/90 flex flex-col items-center justify-center gap-2 text-center">
              <Upload className="w-8 h-8 text-[#1a73e8]" />
              <p className="text-[14px] font-medium text-[#174ea6]">
                Drop files to save into {currentFolder ? `"${currentFolder.name}"` : 'My files'}
              </p>
            </div>
          )}

          {error && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mx-4 mt-3 px-3.5 py-2 rounded-[8px] bg-rose-50 border border-rose-200 text-[12.5px] text-rose-700 flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="text-rose-500 hover:text-rose-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="h-full min-h-[300px] flex items-center justify-center text-[#5f6368] text-[13px] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#1a73e8]" />
              <span>Loading files...</span>
            </div>
          ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center px-6 text-center">
              <FolderOpen className="w-12 h-12 text-slate-300 stroke-[1.3] mb-3" aria-hidden="true" />
              <p className="text-[14.5px] font-medium text-[#202124]">
                {trimmedSearch ? 'No matching items' : 'This folder is empty'}
              </p>
              <p className="text-[13px] text-[#5f6368] mt-1 max-w-sm">
                {trimmedSearch
                  ? 'Try another search term.'
                  : 'Drop files here, or click New to add a folder or text file.'}
              </p>
              {!trimmedSearch && (
                <div className="flex items-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFolderModal({
                        mode: 'create',
                        name: '',
                        parentId: currentFolderId,
                        color: 'blue',
                      });
                    }}
                    className="h-9 px-4 rounded-full border border-slate-300 hover:bg-slate-50 text-[13px] font-medium text-[#202124] cursor-pointer whitespace-nowrap"
                  >
                    New folder
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="h-9 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium cursor-pointer whitespace-nowrap"
                  >
                    Upload files
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'list' ? (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-white border-b border-slate-200/80">
                <tr className="text-[12px] font-medium text-[#5f6368] h-9">
                  <th className="pl-5 pr-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-[#202124] cursor-pointer"
                    >
                      Name {renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="px-3 font-medium w-[108px] text-right hidden sm:table-cell">
                    <button
                      type="button"
                      onClick={() => toggleSort('size')}
                      className="inline-flex items-center gap-1 hover:text-[#202124] cursor-pointer"
                    >
                      Size {renderSortIcon('size')}
                    </button>
                  </th>
                  <th className="px-3 font-medium w-[180px] hidden lg:table-cell">Type</th>
                  <th className="px-3 font-medium w-[140px] hidden md:table-cell">
                    <button
                      type="button"
                      onClick={() => toggleSort('date')}
                      className="inline-flex items-center gap-1 hover:text-[#202124] cursor-pointer"
                    >
                      Date modified {renderSortIcon('date')}
                    </button>
                  </th>
                  <th className="w-11 pr-2" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {visibleFolders.map((folder) => {
                  const isSelected = selected?.type === 'folder' && selected.id === folder.id;
                  const isDropTarget = dropTargetFolderId === folder.id;
                  const colorStyle = FOLDER_COLOR_MAP[folder.color];
                  return (
                    <tr
                      key={folder.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelected({ type: 'folder', id: folder.id });
                      }}
                      onDoubleClick={() => navigateIntoFolder(folder.id)}
                      onContextMenu={(e) => openContextMenu(e, { type: 'folder', folder })}
                      onDragOver={(e) => {
                        if (!draggedFileId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetFolderId(folder.id);
                      }}
                      onDragLeave={() => {
                        if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
                      }}
                      onDrop={(e) => {
                        if (!draggedFileId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const fid = draggedFileId;
                        setDraggedFileId(null);
                        setDropTargetFolderId(null);
                        void handleMoveFileDrop(fid, folder.id);
                      }}
                      className={`h-[42px] cursor-pointer transition-colors ${
                        isDropTarget
                          ? 'bg-[#d2e3fc]'
                          : isSelected
                            ? 'bg-[#e8f0fe]'
                            : 'hover:bg-[#f5f7fa]'
                      }`}
                    >
                      <td className="pl-5 pr-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Folder className={`w-[18px] h-[18px] shrink-0 ${colorStyle.fill}`} aria-hidden="true" />
                          <span className="font-medium text-[#202124] truncate">{folder.name}</span>
                        </div>
                      </td>
                      <td className="px-3 text-right text-[#5f6368] hidden sm:table-cell">—</td>
                      <td className="px-3 text-[#5f6368] hidden lg:table-cell">Folder</td>
                      <td className="px-3 text-[#5f6368] tabular-nums hidden md:table-cell">
                        {formatModifiedDate(folder.updatedAt ?? folder.createdAt)}
                      </td>
                      <td className="pr-2 text-right">
                        <button
                          type="button"
                          aria-label={`More actions for ${folder.name}`}
                          onClick={(e) => openContextMenu(e, { type: 'folder', folder })}
                          className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-black/5 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {visibleFiles.map((file) => {
                  const isSelected = selected?.type === 'file' && selected.id === file.id;
                  const typeText = getFileTypeLabel(file);
                  const syncText = getSyncLabel(file, localFileIds);
                  return (
                    <tr
                      key={file.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggedFileId(file.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => {
                        setDraggedFileId(null);
                        setDropTargetFolderId(null);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelected({ type: 'file', id: file.id });
                      }}
                      onDoubleClick={() => void openFilePreview(file)}
                      onContextMenu={(e) => openContextMenu(e, { type: 'file', file })}
                      className={`h-[42px] cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#e8f0fe]' : 'hover:bg-[#f5f7fa]'
                      }`}
                    >
                      <td className="pl-5 pr-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <FileGlyph file={file} size="sm" />
                          <span className="text-[#202124] truncate">{file.name}</span>
                        </div>
                      </td>
                      <td className="px-3 text-right text-[#5f6368] tabular-nums whitespace-nowrap hidden sm:table-cell">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="px-3 text-[#5f6368] truncate hidden lg:table-cell">
                        {typeText}
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                        <span className={syncText === 'Other browser' ? 'text-amber-700' : ''}>
                          {syncText}
                        </span>
                      </td>
                      <td className="px-3 text-[#5f6368] tabular-nums whitespace-nowrap hidden md:table-cell">
                        {formatModifiedDate(file.updatedAt ?? file.createdAt)}
                      </td>
                      <td className="pr-2 text-right">
                        <button
                          type="button"
                          aria-label={`More actions for ${file.name}`}
                          onClick={(e) => openContextMenu(e, { type: 'file', file })}
                          className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-black/5 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-5 space-y-6">
              {visibleFolders.length > 0 && (
                <div>
                  <h2 className="text-[12px] font-medium text-[#5f6368] mb-2.5">Folders</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {visibleFolders.map((folder) => {
                      const isSelected = selected?.type === 'folder' && selected.id === folder.id;
                      const isDropTarget = dropTargetFolderId === folder.id;
                      const colorStyle = FOLDER_COLOR_MAP[folder.color];
                      return (
                        <div
                          key={folder.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected({ type: 'folder', id: folder.id });
                          }}
                          onDoubleClick={() => navigateIntoFolder(folder.id)}
                          onContextMenu={(e) => openContextMenu(e, { type: 'folder', folder })}
                          onDragOver={(e) => {
                            if (!draggedFileId) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setDropTargetFolderId(folder.id);
                          }}
                          onDragLeave={() => {
                            if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
                          }}
                          onDrop={(e) => {
                            if (!draggedFileId) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const fid = draggedFileId;
                            setDraggedFileId(null);
                            setDropTargetFolderId(null);
                            void handleMoveFileDrop(fid, folder.id);
                          }}
                          className={`h-12 px-3 rounded-[10px] border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isDropTarget
                              ? 'bg-[#d2e3fc] border-[#1a73e8]'
                              : isSelected
                                ? 'bg-[#e8f0fe] border-[#1a73e8]/40'
                                : 'bg-white border-slate-200 hover:bg-[#f5f7fa]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Folder className={`w-5 h-5 shrink-0 ${colorStyle.fill}`} aria-hidden="true" />
                            <span className="text-[13px] font-medium text-[#202124] truncate">
                              {folder.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={`More actions for ${folder.name}`}
                            onClick={(e) => openContextMenu(e, { type: 'folder', folder })}
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-black/5 cursor-pointer shrink-0"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {visibleFiles.length > 0 && (
                <div>
                  <h2 className="text-[12px] font-medium text-[#5f6368] mb-2.5">Files</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                    {visibleFiles.map((file) => {
                      const isSelected = selected?.type === 'file' && selected.id === file.id;
                      return (
                        <div
                          key={file.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedFileId(file.id);
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => {
                            setDraggedFileId(null);
                            setDropTargetFolderId(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected({ type: 'file', id: file.id });
                          }}
                          onDoubleClick={() => void openFilePreview(file)}
                          onContextMenu={(e) => openContextMenu(e, { type: 'file', file })}
                          className={`rounded-[10px] border overflow-hidden cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#e8f0fe] border-[#1a73e8]/45'
                              : 'bg-white border-slate-200 hover:bg-[#f5f7fa]'
                          }`}
                        >
                          <div className="h-[100px] bg-[#f8f9fa] flex items-center justify-center border-b border-slate-100">
                            <FileGlyph file={file} size="lg" />
                          </div>
                          <div className="h-10 px-2.5 flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileGlyph file={file} size="sm" />
                              <span className="text-[12.5px] text-[#202124] truncate">
                                {file.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={`More actions for ${file.name}`}
                              onClick={(e) => openContextMenu(e, { type: 'file', file })}
                              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-black/5 cursor-pointer shrink-0"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Subtle ChromeOS Snackbar */}
      {snackbar && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-[8px] bg-[#202124] text-white text-[13px] shadow-lg flex items-center gap-3"
        >
          <span>{snackbar}</span>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded-[10px] bg-white border border-slate-200 shadow-xl py-1.5 text-[13px]"
        >
          {contextMenu.target.type === 'empty' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setFolderModal({
                    mode: 'create',
                    name: '',
                    parentId: currentFolderId,
                    color: 'blue',
                  });
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#5f6368]" />
                New folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setNoteModal({
                    name: '',
                    folderId: currentFolderId,
                    format: 'txt',
                    tagsInput: '',
                    contentText: '',
                  });
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#5f6368]" />
                New text file
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  fileInputRef.current?.click();
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#5f6368]" />
                Upload files
              </button>
            </>
          )}

          {contextMenu.target.type === 'folder' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'folder' ? contextMenu.target.folder : null;
                  setContextMenu(null);
                  if (f) navigateIntoFolder(f.id);
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4 text-[#5f6368]" />
                Open
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'folder' ? contextMenu.target.folder : null;
                  setContextMenu(null);
                  if (f) {
                    setFolderModal({
                      mode: 'create',
                      name: '',
                      parentId: f.id,
                      color: f.color,
                    });
                  }
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4 text-[#5f6368]" />
                New subfolder
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'folder' ? contextMenu.target.folder : null;
                  setContextMenu(null);
                  if (f) {
                    setFolderModal({
                      mode: 'edit',
                      folderId: f.id,
                      name: f.name,
                      parentId: f.parentId,
                      color: f.color,
                    });
                  }
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-[#5f6368]" />
                Rename / color
              </button>
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'folder' ? contextMenu.target.folder : null;
                  setContextMenu(null);
                  if (f) {
                    setDeleteFolderMode('move_to_parent');
                    setDeleteFolderTarget(f);
                  }
                }}
                className="w-full px-3.5 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            </>
          )}

          {contextMenu.target.type === 'file' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'file' ? contextMenu.target.file : null;
                  setContextMenu(null);
                  if (f) void openFilePreview(f);
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#5f6368]" />
                Open
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'file' ? contextMenu.target.file : null;
                  setContextMenu(null);
                  if (f) void handleDownloadFile(f);
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#5f6368]" />
                Download
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'file' ? contextMenu.target.file : null;
                  setContextMenu(null);
                  if (f) {
                    setEditFileModal({
                      file: f,
                      name: f.name,
                      folderId: f.folderId,
                      tagsInput: f.tags.join(', '),
                    });
                  }
                }}
                className="w-full px-3.5 py-2 text-left text-[#202124] hover:bg-[#f1f3f4] flex items-center gap-2.5 cursor-pointer"
              >
                <FolderInput className="w-4 h-4 text-[#5f6368]" />
                Rename / move
              </button>
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.target.type === 'file' ? contextMenu.target.file : null;
                  setContextMenu(null);
                  if (f) setDeleteFileTarget(f);
                }}
                className="w-full px-3.5 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            </>
          )}
        </div>
      )}

      {/* Create / Edit Folder Dialog */}
      {folderModal && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setFolderModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[380px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4 select-text"
          >
            <h3 className="text-[17px] font-medium text-[#202124]">
              {folderModal.mode === 'create' ? 'New folder' : 'Edit folder'}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Name
                </label>
                <input
                  type="text"
                  maxLength={MAX_FOLDER_NAME_LENGTH}
                  value={folderModal.name}
                  onChange={(e) => setFolderModal({ ...folderModal, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveFolderModal();
                  }}
                  placeholder="Untitled folder"
                  autoFocus
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:outline-none text-[13.5px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Location
                </label>
                <select
                  value={folderModal.parentId}
                  onChange={(e) => setFolderModal({ ...folderModal, parentId: e.target.value })}
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                >
                  <option value="">My files</option>
                  {folderOptionsForMove.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1.5">
                  Color
                </label>
                <div className="flex items-center gap-2">
                  {FOLDER_COLORS.map((color) => {
                    const style = FOLDER_COLOR_MAP[color];
                    const active = folderModal.color === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        title={style.label}
                        aria-label={style.label}
                        onClick={() => setFolderModal({ ...folderModal, color })}
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                          active ? 'ring-2 ring-offset-2 ring-[#1a73e8] scale-105' : 'hover:scale-105'
                        }`}
                      >
                        <span className={`w-5 h-5 rounded-full ${style.dot}`} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFolderModal(null)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#1a73e8] hover:bg-[#e8f0fe] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveFolderModal()}
                className="h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {folderModal.mode === 'create' ? 'Create' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Folder Dialog */}
      {deleteFolderTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setDeleteFolderTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4 select-text"
          >
            <h3 className="text-[17px] font-medium text-[#202124]">
              Delete &ldquo;{deleteFolderTarget.name}&rdquo;?
            </h3>
            <div className="space-y-2 text-[13px]">
              <label className="flex items-start gap-2.5 p-3 rounded-[10px] border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="deleteFolderMode"
                  checked={deleteFolderMode === 'move_to_parent'}
                  onChange={() => setDeleteFolderMode('move_to_parent')}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium text-[#202124]">
                    Keep contents in {deleteFolderTarget.parentId ? 'parent folder' : 'My files'}
                  </span>
                  <span className="block text-[12px] text-[#5f6368]">
                    Removes only this folder.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 p-3 rounded-[10px] border border-rose-200 hover:bg-rose-50/50 cursor-pointer">
                <input
                  type="radio"
                  name="deleteFolderMode"
                  checked={deleteFolderMode === 'delete_contents'}
                  onChange={() => setDeleteFolderMode('delete_contents')}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium text-rose-700">
                    Delete folder and everything inside
                  </span>
                  <span className="block text-[12px] text-rose-600">
                    This cannot be undone.
                  </span>
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteFolderTarget(null)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#5f6368] hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmDeleteFolder()}
                className="h-9 px-5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Text File Dialog */}
      {noteModal && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setNoteModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[600px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto select-text"
          >
            <h3 className="text-[17px] font-medium text-[#202124]">New text file</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  File name
                </label>
                <input
                  type="text"
                  maxLength={MAX_FILE_NAME_LENGTH}
                  value={noteModal.name}
                  onChange={(e) => setNoteModal({ ...noteModal, name: e.target.value })}
                  placeholder="Call notes"
                  autoFocus
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13.5px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Format
                </label>
                <select
                  value={noteModal.format}
                  onChange={(e) =>
                    setNoteModal({
                      ...noteModal,
                      format: e.target.value === 'md' ? 'md' : 'txt',
                    })
                  }
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                >
                  <option value="txt">.txt</option>
                  <option value="md">.md</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Save in
                </label>
                <select
                  value={noteModal.folderId}
                  onChange={(e) => setNoteModal({ ...noteModal, folderId: e.target.value })}
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                >
                  <option value="">My files</option>
                  {allFolderOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Tags (optional)
                </label>
                <input
                  type="text"
                  value={noteModal.tagsInput}
                  onChange={(e) => setNoteModal({ ...noteModal, tagsInput: e.target.value })}
                  placeholder="jd, template"
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13px]"
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[12px] font-medium text-[#5f6368]">Content</label>
                <span className="text-[11px] text-[#5f6368] tabular-nums">
                  {noteModal.contentText.length.toLocaleString()} /{' '}
                  {MAX_NOTE_CONTENT_LENGTH.toLocaleString()}
                </span>
              </div>
              <textarea
                rows={9}
                maxLength={MAX_NOTE_CONTENT_LENGTH}
                value={noteModal.contentText}
                onChange={(e) => setNoteModal({ ...noteModal, contentText: e.target.value })}
                placeholder="Type here..."
                className="w-full rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none p-3 text-[13px] font-mono leading-relaxed"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNoteModal(null)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#1a73e8] hover:bg-[#e8f0fe] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNote()}
                className="h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename / Move File Dialog */}
      {editFileModal && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setEditFileModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4 select-text"
          >
            <h3 className="text-[17px] font-medium text-[#202124]">Rename or move</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  File name
                </label>
                <input
                  type="text"
                  maxLength={MAX_FILE_NAME_LENGTH}
                  value={editFileModal.name}
                  onChange={(e) => setEditFileModal({ ...editFileModal, name: e.target.value })}
                  autoFocus
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13.5px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Folder
                </label>
                <select
                  value={editFileModal.folderId}
                  onChange={(e) => setEditFileModal({ ...editFileModal, folderId: e.target.value })}
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 bg-white focus:border-[#1a73e8] focus:outline-none text-[13px]"
                >
                  <option value="">My files</option>
                  {allFolderOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#5f6368] mb-1">
                  Tags (optional)
                </label>
                <input
                  type="text"
                  value={editFileModal.tagsInput}
                  onChange={(e) =>
                    setEditFileModal({ ...editFileModal, tagsInput: e.target.value })
                  }
                  placeholder="resume, backend"
                  className="w-full h-10 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13px]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditFileModal(null)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#1a73e8] hover:bg-[#e8f0fe] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEditFileModal()}
                className="h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete File Confirmation Dialog */}
      {deleteFileTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setDeleteFileTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[360px] rounded-[20px] bg-white shadow-2xl p-6 space-y-4 select-text"
          >
            <h3 className="text-[17px] font-medium text-[#202124]">Delete file?</h3>
            <p className="text-[13px] text-[#5f6368]">
              <span className="font-medium text-[#202124]">{deleteFileTarget.name}</span> will be
              permanently deleted.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteFileTarget(null)}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-[#5f6368] hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmDeleteFile()}
                className="h-9 px-5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preview / Edit File Viewer */}
      {activeFile && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={closePreview}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] rounded-[16px] bg-white shadow-2xl flex flex-col overflow-hidden select-text"
          >
            <div className="h-[56px] px-5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileGlyph file={activeFile} size="sm" />
                <div className="min-w-0">
                  <h3 className="text-[14.5px] font-medium text-[#202124] truncate">
                    {activeFile.name}
                  </h3>
                  <p className="text-[11.5px] text-[#5f6368] tabular-nums">
                    {formatBytes(activeFile.sizeBytes)}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {getSyncLabel(activeFile, localFileIds)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(activeFile)}
                  className="h-8 px-3.5 rounded-full border border-slate-300 hover:bg-slate-50 text-[12.5px] font-medium text-[#202124] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="Close preview"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#5f6368] hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 bg-[#f8f9fa]">
              {activeFile.fileType === 'note' ? (
                <div className="space-y-3 bg-white rounded-[12px] border border-slate-200 p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#5f6368] mb-1">
                        File name
                      </label>
                      <input
                        type="text"
                        maxLength={MAX_FILE_NAME_LENGTH}
                        value={noteDraftName}
                        onChange={(e) => setNoteDraftName(e.target.value)}
                        className="w-full h-9 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#5f6368] mb-1">
                        Tags (comma separated)
                      </label>
                      <input
                        type="text"
                        value={noteDraftTags}
                        onChange={(e) => setNoteDraftTags(e.target.value)}
                        className="w-full h-9 px-3 rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none text-[13px]"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11.5px] font-medium text-[#5f6368]">Content</label>
                      <span className="text-[11px] text-[#5f6368] tabular-nums">
                        {noteDraftText.length.toLocaleString()} /{' '}
                        {MAX_NOTE_CONTENT_LENGTH.toLocaleString()}
                      </span>
                    </div>
                    <textarea
                      rows={15}
                      maxLength={MAX_NOTE_CONTENT_LENGTH}
                      value={noteDraftText}
                      onChange={(e) => setNoteDraftText(e.target.value)}
                      className="w-full rounded-[8px] border border-slate-300 focus:border-[#1a73e8] focus:outline-none p-3 text-[13px] font-mono leading-relaxed"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveActiveNote()}
                      className="h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {saving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      Save
                    </button>
                  </div>
                </div>
              ) : previewLoading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-[#5f6368] text-[13px]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#1a73e8]" />
                  <span>Loading preview...</span>
                </div>
              ) : previewMissing ? (
                <div className="bg-white rounded-[12px] border border-slate-200 p-10 text-center">
                  <File className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <p className="text-[14px] font-medium text-[#202124]">
                    Preview unavailable in this browser
                  </p>
                  <p className="text-[12.5px] text-[#5f6368] mt-1">
                    This file is stored in the browser where it was originally uploaded.
                  </p>
                </div>
              ) : previewText ? (
                <pre className="bg-white rounded-[12px] border border-slate-200 p-4 text-[12.5px] font-mono text-[#202124] overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-[65vh]">
                  {previewText}
                </pre>
              ) : activeFile.mimeType.startsWith('image/') ||
                /\.(png|jpe?g|gif|webp|svg)$/i.test(activeFile.name) ? (
                <div className="bg-white rounded-[12px] border border-slate-200 p-4 flex items-center justify-center">
                  <img
                    src={previewUrl}
                    alt={activeFile.name}
                    referrerPolicy="no-referrer"
                    className="max-h-[65vh] max-w-full rounded-[6px] object-contain"
                  />
                </div>
              ) : activeFile.mimeType.includes('pdf') ||
                activeFile.name.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  title={activeFile.name}
                  src={previewUrl}
                  className="w-full h-[65vh] rounded-[12px] border border-slate-200 bg-white"
                />
              ) : (
                <div className="bg-white rounded-[12px] border border-slate-200 p-10 text-center">
                  <FileGlyph file={activeFile} size="lg" />
                  <p className="text-[14px] font-medium text-[#202124] mt-3">
                    No preview available
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDownloadFile(activeFile)}
                    className="mt-4 h-9 px-5 rounded-full bg-[#1a73e8] hover:bg-[#1765cc] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
