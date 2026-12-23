import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Eye,
  Folder,
  FolderOpen,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  clearStoredResumes,
  deleteStoredResume,
  getStoredResumeBlob,
  listStoredResumes,
  saveStoredResume,
  syncStoredResumeTags,
  updateStoredResumeTag,
  StoredResumeMeta,
  StoredResumeTag,
} from '../../data/internalStorage';

interface InternalStoragePanelProps {
  storageEnabled: boolean;
  storageFolder: string;
  queueEnabled?: boolean;
  queueVersion?: number;
  onQueueUpdated?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fileExtLabel(name: string): string {
  const ext = name.split('.').pop()?.toUpperCase() || 'FILE';
  return ext.slice(0, 5);
}

export function InternalStoragePanel({
  storageEnabled,
  storageFolder,
  queueEnabled = true,
  queueVersion = 0,
  onQueueUpdated,
}: InternalStoragePanelProps) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<StoredResumeMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<'all' | StoredResumeTag>('all');
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [preview, setPreview] = useState<{ name: string; url: string; mimeType: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const items = await listStoredResumes();
      setFiles(items);
    } catch {
      setMessage({ tone: 'error', text: 'Internal storage could not be loaded.' });
    } finally {
      setLoading(false);
    }
  }, []);

  const syncWithQueue = useCallback(async () => {
    try {
      const res = await fetch('/api/queue/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        items?: Array<{ id: string; hash: string; tag: StoredResumeTag }>;
      };
      if (Array.isArray(data.items) && data.items.length > 0) {
        const changed = await syncStoredResumeTags(data.items);
        if (changed) await refresh();
      }
    } catch {
      // Ignore transient offline errors; local IndexedDB state stays safe.
    }
  }, [refresh]);

  useEffect(() => {
    void refresh().then(() => syncWithQueue());
  }, [refresh, syncWithQueue, queueVersion]);

  useEffect(() => {
    const hasActive = files.some((f) => (f.tag ?? 'Queue') === 'Processing' || (queueEnabled && (f.tag ?? 'Queue') === 'Queue'));
    if (!open && !hasActive) return;
    const id = window.setInterval(() => {
      void syncWithQueue();
    }, 1500);
    return () => window.clearInterval(id);
  }, [open, files, queueEnabled, syncWithQueue]);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (preview) {
        URL.revokeObjectURL(preview.url);
        setPreview(null);
      } else {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, preview]);

  const handleFiles = async (selected: FileList | null) => {
    if (!selected || selected.length === 0) return;
    if (!storageEnabled) {
      setOpen(true);
      setMessage({ tone: 'error', text: 'Turn on Store File above to save new resumes.' });
      return;
    }

    let savedCount = 0;
    let dupCount = 0;
    let skippedCount = 0;
    const savedNames: string[] = [];

    for (const file of Array.from(selected)) {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.pdf') && !lower.endsWith('.docx')) {
        skippedCount += 1;
        continue;
      }
      try {
        const res = await saveStoredResume(file, storageFolder || '/Resumes/Incoming', {
          tag: 'Queue',
        });
        if (res.status === 'saved') {
          savedCount += 1;
          savedNames.push(file.name);
          // Hand off to backend FIFO Queue & Load Balancer
          try {
            const qRes = await fetch('/api/queue/enqueue', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fileName: file.name,
                mimeType: res.item.mimeType,
                sizeBytes: res.item.sizeBytes,
                hash: res.item.hash,
                folder: storageFolder || '/Resumes/Incoming',
                source: 'storage_upload',
              }),
            });
            if (qRes.ok) {
              const qData = (await qRes.json()) as {
                item?: { id?: string; tag?: StoredResumeTag };
              };
              if (qData.item?.id && qData.item?.tag) {
                await updateStoredResumeTag(res.item.id, qData.item.tag, qData.item.id);
              }
            }
          } catch {
            // Keep safely tagged "Queue" in local Storage if backend queue is unreachable.
          }
        } else {
          dupCount += 1;
        }
      } catch {
        skippedCount += 1;
      }
    }

    await refresh();
    onQueueUpdated?.();
    setOpen(true);

    const parts: string[] = [];
    if (savedCount > 0) {
      parts.push(
        queueEnabled
          ? `Saved ${savedCount} resume${savedCount === 1 ? '' : 's'} · queued for load balancer${
              savedCount === 1 ? ` (${savedNames[0]})` : ''
            }`
          : `Saved ${savedCount} resume${savedCount === 1 ? '' : 's'} tagged "Queue" (flow paused)`
      );
    }
    if (dupCount > 0) parts.push(`${dupCount} duplicate skipped`);
    if (skippedCount > 0) parts.push(`${skippedCount} skipped (PDF/DOCX only)`);
    if (parts.length > 0) {
      setMessage({
        tone: savedCount > 0 ? 'info' : 'error',
        text: parts.join(' · '),
      });
    }
  };

  const handlePreview = async (item: StoredResumeMeta) => {
    try {
      const rec = await getStoredResumeBlob(item.id);
      if (!rec) {
        setMessage({ tone: 'error', text: 'File is no longer available in storage.' });
        await refresh();
        return;
      }
      if (preview?.url) URL.revokeObjectURL(preview.url);
      const url = URL.createObjectURL(rec.blob);
      setPreview({ name: rec.name, url, mimeType: rec.mimeType });
    } catch {
      setMessage({ tone: 'error', text: 'Could not open this file.' });
    }
  };

  const handleDownload = async (item: StoredResumeMeta) => {
    try {
      const rec = await getStoredResumeBlob(item.id);
      if (!rec) {
        setMessage({ tone: 'error', text: 'File is no longer available in storage.' });
        await refresh();
        return;
      }
      const url = URL.createObjectURL(rec.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = rec.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setMessage({ tone: 'error', text: 'Could not download this file.' });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteStoredResume(id);
      setFiles((prev) => prev.filter((f) => f.id !== id));
      setMessage(null);
    } catch {
      setMessage({ tone: 'error', text: 'Failed to delete file.' });
    }
  };

  const handleClearAll = async () => {
    try {
      await clearStoredResumes();
      setFiles([]);
      setConfirmClear(false);
      setMessage({ tone: 'info', text: 'Cleared folder.' });
    } catch {
      setMessage({ tone: 'error', text: 'Failed to clear folder.' });
    }
  };

  const closeModal = () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
    setConfirmClear(false);
    setOpen(false);
  };

  const totalBytes = useMemo(
    () => files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0),
    [files]
  );

  const tagCounts = useMemo(() => {
    let queue = 0;
    let processing = 0;
    let processed = 0;
    for (const f of files) {
      const t = f.tag ?? 'Queue';
      if (t === 'Queue') queue += 1;
      else if (t === 'Processing') processing += 1;
      else if (t === 'Processed') processed += 1;
    }
    return { queue, processing, processed };
  }, [files]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      const t = f.tag ?? 'Queue';
      if (tagFilter !== 'all' && t !== tagFilter) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || t.toLowerCase().includes(q);
    });
  }, [files, query, tagFilter]);

  const activeFolder = storageFolder || '/Resumes/Incoming';

  return (
    <>
      {/* Compact single Storage box (~60% smaller than Store File node) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (storageEnabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        title={`Open ${activeFolder} (${files.length} stored${tagCounts.queue > 0 ? ` · ${tagCounts.queue} tagged Queue` : ''})`}
        className={`inline-flex h-[38px] w-[132px] shrink-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] transition-all duration-150 ${
          dragging
            ? 'border-teal-500 bg-teal-50 text-teal-800 ring-2 ring-teal-200'
            : storageEnabled
            ? 'border-teal-500/80 bg-white text-slate-800 shadow-[0_2px_8px_rgba(15,23,42,0.05)] hover:border-teal-600 hover:bg-teal-50/40'
            : 'border-dashed border-slate-300 bg-slate-50 text-slate-500 hover:border-slate-400'
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5 font-display text-[13px] font-semibold">
          <Folder className={`h-4 w-4 shrink-0 ${storageEnabled ? 'text-teal-600' : 'text-slate-400'}`} />
          <span className="truncate">Storage</span>
        </span>
        <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-500">
          {loading ? '–' : files.length}
        </span>
      </button>

      {/* In-page Popup Modal (never leaves workflow page) */}
      {open && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            closeModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onDragOver={(e) => {
              e.preventDefault();
              if (!preview && storageEnabled) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!preview) void handleFiles(e.dataTransfer.files);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Storage Folder"
            className={`flex max-h-[82vh] w-full flex-col overflow-hidden rounded-2xl border bg-white shadow-2xl transition-colors ${
              preview ? 'max-w-4xl h-[82vh]' : 'max-w-2xl'
            } ${dragging ? 'border-teal-500' : 'border-slate-200'}`}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                {preview ? (
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(preview.url);
                      setPreview(null);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                ) : (
                  <FolderOpen className="h-4 w-4 shrink-0 text-teal-600" />
                )}
                <div className="min-w-0">
                  <h2 className="truncate font-display text-sm font-semibold text-slate-900">
                    {preview ? preview.name : 'Storage'}
                  </h2>
                  {!preview && (
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
                      <span className="font-mono text-slate-600">{activeFolder}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {files.length} {files.length === 1 ? 'file' : 'files'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatBytes(totalBytes)}</span>
                      {tagCounts.queue > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold tabular-nums text-amber-700">
                            {tagCounts.queue} Queue
                          </span>
                        </>
                      )}
                      {!storageEnabled && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-700">Paused</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!preview && (
                  <>
                    <button
                      type="button"
                      disabled={!storageEnabled}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Add Resume</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close storage popup"
                  className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Preview Mode */}
            {preview ? (
              <iframe
                src={preview.url}
                title={preview.name}
                className="w-full flex-1 bg-slate-100"
              />
            ) : (
              <>
                {/* Notice Bar */}
                {message && (
                  <div
                    className={`flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-2 text-xs ${
                      message.tone === 'error'
                        ? 'bg-rose-50/70 text-rose-700'
                        : 'bg-teal-50/70 text-teal-800'
                    }`}
                  >
                    <span>{message.text}</span>
                    <button
                      type="button"
                      onClick={() => setMessage(null)}
                      aria-label="Dismiss notice"
                      className="rounded p-0.5 hover:bg-white/70"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Search + Tag Filter + Clear Row */}
                {files.length > 0 && (
                  <div className="space-y-2 border-b border-slate-100 px-5 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Search files or tag..."
                          aria-label="Search stored resumes"
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-teal-500 focus:bg-white"
                        />
                      </div>
                      {!confirmClear ? (
                        <button
                          type="button"
                          onClick={() => setConfirmClear(true)}
                          className="whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-rose-600"
                        >
                          Clear all
                        </button>
                      ) : (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleClearAll()}
                            className="whitespace-nowrap rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClear(false)}
                            className="whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { key: 'all', label: `All (${files.length})` },
                          { key: 'Queue', label: `Queue (${tagCounts.queue})` },
                          { key: 'Processing', label: `Processing (${tagCounts.processing})` },
                          { key: 'Processed', label: `Processed (${tagCounts.processed})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setTagFilter(tab.key)}
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors ${
                            tagFilter === tab.key
                              ? 'border-teal-600 bg-teal-50 text-teal-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* File List */}
                <div className="flex-1 overflow-y-auto">
                  {loading ? (
                    <div className="px-5 py-10 text-center text-xs text-slate-400">
                      Loading files...
                    </div>
                  ) : files.length === 0 ? (
                    <div className="px-5 py-12 text-center">
                      <p className="text-sm font-medium text-slate-700">
                        {storageEnabled ? 'Folder is empty' : 'Storage is paused'}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {storageEnabled
                          ? 'Drop PDF or DOCX resumes here or click Add Resume. All uploads default to the Queue tag.'
                          : 'Switch Store File ON in the workflow to save resumes here.'}
                      </p>
                    </div>
                  ) : filtered.length === 0 ? (
                    <div className="px-5 py-10 text-center text-xs text-slate-500">
                      No matching files in this view.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {filtered.map((item) => {
                        const tag: StoredResumeTag = item.tag ?? 'Queue';
                        const tagCls =
                          tag === 'Processed'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : tag === 'Processing'
                            ? 'border-blue-200 bg-blue-50 text-blue-700'
                            : tag === 'Duplicate'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800';
                        return (
                          <li
                            key={item.id}
                            className="flex items-center justify-between gap-3 px-5 py-2.5 transition-colors hover:bg-slate-50"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="truncate text-xs font-medium text-slate-800">
                                  {item.name}
                                </p>
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${tagCls}`}
                                >
                                  {tag}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                                {fileExtLabel(item.name)} · {formatBytes(item.sizeBytes)} ·{' '}
                                {formatDate(item.addedAt)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              {item.mimeType === 'application/pdf' && (
                                <button
                                  type="button"
                                  onClick={() => void handlePreview(item)}
                                  title="Preview PDF"
                                  aria-label={`Preview ${item.name}`}
                                  className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleDownload(item)}
                                title="Download"
                                aria-label={`Download ${item.name}`}
                                className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(item.id)}
                                title="Delete"
                                aria-label={`Delete ${item.name}`}
                                className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
