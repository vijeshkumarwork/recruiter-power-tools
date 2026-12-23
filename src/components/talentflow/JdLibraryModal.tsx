import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  generateNextJobRef,
  getDaysUntilAutoDelete,
  getDaysUntilExpire,
  JdRecord,
  JD_ACTIVE_TTL_DAYS,
  JD_AUTO_DELETE_DAYS,
  MAX_ACTIVE_JDS,
  MAX_TOTAL_JDS,
  sortJds,
} from '../../data/jdLibrary';

interface JdLibraryModalProps {
  open: boolean;
  onClose: () => void;
  jds: JdRecord[];
  specificJdId?: string;
  lifecycleNotice?: string;
  onDismissLifecycleNotice?: () => void;
  onChangeJds: (next: JdRecord[]) => void;
  onSelectSpecificJd: (jd: JdRecord) => void;
}

interface DraftForm {
  editingId: string | null;
  jobRef: string;
  clientProject: string;
  title: string;
  location: string;
  requiredSkills: string;
  minExperience: string;
  knockoutRule: string;
  jobBrief: string;
  jdText: string;
  sourceFileName: string;
  active: boolean;
}

type ModalTab = 'list' | 'form';

function makeEmptyForm(jds: JdRecord[]): DraftForm {
  const activeCount = jds.filter((j) => j.active && !j.needsRefresh).length;
  return {
    editingId: null,
    jobRef: generateNextJobRef(jds),
    clientProject: '',
    title: '',
    location: '',
    requiredSkills: '',
    minExperience: '0',
    knockoutRule: '',
    jobBrief: '',
    jdText: '',
    sourceFileName: '',
    active: activeCount < MAX_ACTIVE_JDS,
  };
}

export function JdLibraryModal({
  open,
  onClose,
  jds,
  specificJdId,
  lifecycleNotice,
  onDismissLifecycleNotice,
  onChangeJds,
  onSelectSpecificJd,
}: JdLibraryModalProps) {
  const [tab, setTab] = useState<ModalTab>('list');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState<DraftForm>(() => makeEmptyForm(jds));
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const activeCount = useMemo(
    () => jds.filter((j) => j.active && !j.needsRefresh).length,
    [jds]
  );

  const needsRefreshCount = useMemo(
    () => jds.filter((j) => j.needsRefresh).length,
    [jds]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = sortJds(jds);
    if (!q) return sorted;
    return sorted.filter(
      (j) =>
        j.jobRef.toLowerCase().includes(q) ||
        j.clientProject.toLowerCase().includes(q) ||
        j.title.toLowerCase().includes(q) ||
        j.location.toLowerCase().includes(q)
    );
  }, [jds, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const openNewForm = () => {
    if (jds.length >= MAX_TOTAL_JDS) {
      setNotice({
        tone: 'error',
        text: `Limit reached (${MAX_TOTAL_JDS} JDs max). Delete an old JD before adding a new one.`,
      });
      return;
    }
    setNotice(null);
    setForm(makeEmptyForm(jds));
    setTab('form');
  };

  const openEditForm = (jd: JdRecord) => {
    setNotice(null);
    setForm({
      editingId: jd.id,
      jobRef: jd.jobRef,
      clientProject: jd.clientProject,
      title: jd.title,
      location: jd.location,
      requiredSkills: jd.requiredSkills,
      minExperience: String(jd.minExperience ?? 0),
      knockoutRule: jd.knockoutRule,
      jobBrief: jd.jobBrief || '',
      jdText: jd.jdText,
      sourceFileName: jd.sourceFileName || '',
      active: jd.active && !jd.needsRefresh,
    });
    setTab('form');
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const baseTitle = file.name
      .replace(/\.(txt|md|pdf|docx)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();

    if (lower.endsWith('.txt') || lower.endsWith('.md')) {
      try {
        const text = await file.text();
        setForm((prev) => ({
          ...prev,
          title: prev.title || baseTitle,
          jdText: text.slice(0, 20000),
          sourceFileName: file.name,
        }));
        setNotice({ tone: 'info', text: `Loaded text from ${file.name}. Review details and save.` });
      } catch {
        setNotice({ tone: 'error', text: `Could not read ${file.name}.` });
      }
      return;
    }

    if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
      setForm((prev) => ({
        ...prev,
        title: prev.title || baseTitle,
        sourceFileName: file.name,
      }));
      setNotice({
        tone: 'info',
        text: `Attached ${file.name}. Fill Title/Client/Location and paste the JD text if needed.`,
      });
      return;
    }

    setNotice({ tone: 'error', text: 'Upload a PDF, DOCX, TXT, or MD file.' });
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    const clientProject = form.clientProject.trim();
    const location = form.location.trim();
    const jobRef = (form.jobRef.trim() || generateNextJobRef(jds)).toUpperCase();

    const jobBrief = form.jobBrief.trim();
    if (!title) {
      setNotice({ tone: 'error', text: 'Title name is required.' });
      return;
    }

    if (form.active && !jobBrief) {
      setNotice({
        tone: 'error',
        text: 'Add a Job Brief (your pre-set expectations for AI) inside this JD before activating it — or uncheck Active to save as a draft.',
      });
      return;
    }

    const duplicateRef = jds.find(
      (j) => j.jobRef.toUpperCase() === jobRef && j.id !== form.editingId
    );
    if (duplicateRef) {
      setNotice({ tone: 'error', text: `JD ID ${jobRef} already exists. Use a unique ID.` });
      return;
    }

    const otherActiveCount = jds.filter(
      (j) => j.id !== form.editingId && j.active && !j.needsRefresh
    ).length;

    let wantActive = form.active;
    let savedAsPausedNote = '';
    if (wantActive && otherActiveCount >= MAX_ACTIVE_JDS) {
      wantActive = false;
      savedAsPausedNote = ` (saved OFF — max ${MAX_ACTIVE_JDS} active JDs already ON)`;
    }

    const nowIso = new Date().toISOString();

    if (form.editingId) {
      const next = sortJds(
        jds.map((j) =>
          j.id === form.editingId
            ? {
                ...j,
                jobRef,
                clientProject: clientProject || 'General',
                title,
                location: location || 'Not specified',
                requiredSkills: form.requiredSkills.trim(),
                minExperience: Math.max(0, Number(form.minExperience) || 0),
                knockoutRule: form.knockoutRule.trim(),
                jobBrief,
                jdText: form.jdText.trim(),
                sourceFileName: form.sourceFileName || undefined,
                active: wantActive,
                needsRefresh: wantActive ? false : j.needsRefresh,
                refreshedAt: wantActive && !j.active ? nowIso : j.refreshedAt,
              }
            : j
        )
      );
      onChangeJds(next);
      setNotice({ tone: 'info', text: `Updated ${jobRef}${savedAsPausedNote}.` });
      setTab('list');
      return;
    }

    if (jds.length >= MAX_TOTAL_JDS) {
      setNotice({ tone: 'error', text: `Cannot exceed ${MAX_TOTAL_JDS} JDs. Delete one first.` });
      return;
    }

    const created: JdRecord = {
      id: `jd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      jobRef,
      clientProject: clientProject || 'General',
      title,
      location: location || 'Not specified',
      requiredSkills: form.requiredSkills.trim(),
      minExperience: Math.max(0, Number(form.minExperience) || 0),
      knockoutRule: form.knockoutRule.trim(),
      jobBrief,
      jdText: form.jdText.trim(),
      sourceFileName: form.sourceFileName || undefined,
      active: wantActive,
      needsRefresh: false,
      createdAt: nowIso,
      refreshedAt: nowIso,
    };

    const next = sortJds([created, ...jds]);
    onChangeJds(next);
    setNotice({ tone: 'info', text: `Saved ${jobRef} · ${title}${savedAsPausedNote}.` });
    setTab('list');
  };

  const handleToggleActive = (jd: JdRecord) => {
    // If expired (15 days), force Refresh instead of silently flipping ON
    if (!jd.active && jd.needsRefresh) {
      handleRefresh(jd);
      return;
    }
    const nextActive = !jd.active;
    if (nextActive && !(jd.jobBrief || '').trim()) {
      setNotice({
        tone: 'error',
        text: `Add a Job Brief inside ${jd.jobRef} first so AI knows your expectations before turning it ON.`,
      });
      openEditForm(jd);
      return;
    }
    if (nextActive && activeCount >= MAX_ACTIVE_JDS) {
      setNotice({
        tone: 'error',
        text: `Max ${MAX_ACTIVE_JDS} active JDs allowed. Pause an active JD first.`,
      });
      return;
    }
    setNotice(null);
    const next = sortJds(
      jds.map((item) => (item.id === jd.id ? { ...item, active: nextActive } : item))
    );
    onChangeJds(next);
  };

  const handleRefresh = (jd: JdRecord) => {
    if (!(jd.jobBrief || '').trim()) {
      setNotice({
        tone: 'error',
        text: `Add a Job Brief inside ${jd.jobRef} first so AI knows your expectations before reactivating it.`,
      });
      openEditForm(jd);
      return;
    }
    if (!jd.active && activeCount >= MAX_ACTIVE_JDS) {
      setNotice({
        tone: 'error',
        text: `Max ${MAX_ACTIVE_JDS} active JDs allowed. Pause another JD before refreshing ${jd.jobRef} ON.`,
      });
      return;
    }
    const nowIso = new Date().toISOString();
    const next = sortJds(
      jds.map((item) =>
        item.id === jd.id
          ? { ...item, active: true, needsRefresh: false, refreshedAt: nowIso }
          : item
      )
    );
    onChangeJds(next);
    setNotice({
      tone: 'info',
      text: `Refreshed ${jd.jobRef} — active for another ${JD_ACTIVE_TTL_DAYS} days.`,
    });
  };

  const handleDelete = (jd: JdRecord) => {
    const next = sortJds(jds.filter((item) => item.id !== jd.id));
    onChangeJds(next);
    setNotice({ tone: 'info', text: `Deleted ${jd.jobRef}.` });
  };

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Job Descriptions Library"
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Briefcase className="h-4 w-4 shrink-0 text-blue-600" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Job Descriptions
              </h2>
              <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-slate-500">
                <span>
                  Active {activeCount}/{MAX_ACTIVE_JDS}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Total {jds.length}/{MAX_TOTAL_JDS}
                </span>
                <span aria-hidden="true">·</span>
                <span>{JD_ACTIVE_TTL_DAYS}d active</span>
                <span aria-hidden="true">·</span>
                <span>{JD_AUTO_DELETE_DAYS}d auto-delete</span>
                {needsRefreshCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-amber-700">
                      {needsRefreshCount} need refresh
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Segmented tabs */}
            <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setTab('list');
                }}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  tab === 'list'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All JDs
              </button>
              <button
                type="button"
                onClick={openNewForm}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  tab === 'form'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plus className="h-3 w-3" />
                <span>Add / Upload</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close JD Library"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Notices */}
        {lifecycleNotice && (
          <div className="flex items-center justify-between gap-3 border-b border-amber-100 bg-amber-50 px-5 py-2 text-xs text-amber-800">
            <span>{lifecycleNotice}</span>
            {onDismissLifecycleNotice && (
              <button
                type="button"
                onClick={onDismissLifecycleNotice}
                aria-label="Dismiss lifecycle notice"
                className="rounded p-0.5 hover:bg-white/60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
        {notice && (
          <div
            className={`flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-2 text-xs ${
              notice.tone === 'error'
                ? 'bg-rose-50/70 text-rose-700'
                : 'bg-blue-50/70 text-blue-800'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="rounded p-0.5 hover:bg-white/70"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: ALL JDs LIST */}
        {tab === 'list' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ID, Client / Project, Title, Location..."
                  aria-label="Search JDs"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:bg-white"
                />
              </div>
              <span className="text-[11px] text-slate-500">
                Active JDs pinned at top · Click row to use as Specific JD
              </span>
            </div>

            <div className="flex-1 overflow-auto">
              {jds.length === 0 ? (
                <div className="px-5 py-14 text-center">
                  <p className="text-sm font-medium text-slate-700">No job descriptions yet</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Upload or paste your first JD (max {MAX_ACTIVE_JDS} active, {MAX_TOTAL_JDS} total).
                  </p>
                  <button
                    type="button"
                    onClick={openNewForm}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add / Upload JD</span>
                  </button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  No JDs match &ldquo;{query}&rdquo;.
                </div>
              ) : (
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50/95 backdrop-blur">
                    <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 pl-5 pr-2">ID</th>
                      <th className="px-2 py-2.5">Client / Project</th>
                      <th className="px-2 py-2.5">Title</th>
                      <th className="px-2 py-2.5">Location</th>
                      <th className="px-2 py-2.5">Status / Timer</th>
                      <th className="py-2.5 pl-2 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((jd) => {
                      const daysLeft = getDaysUntilExpire(jd);
                      const deleteIn = getDaysUntilAutoDelete(jd);
                      const isSpecific = jd.id === specificJdId;
                      return (
                        <tr
                          key={jd.id}
                          onClick={() => {
                            if (jd.active && !jd.needsRefresh) {
                              onSelectSpecificJd(jd);
                              setNotice({
                                tone: 'info',
                                text: `Set ${jd.jobRef} (${jd.title}) as Specific JD.`,
                              });
                            } else {
                              setNotice({
                                tone: 'error',
                                text: `Turn ON or refresh ${jd.jobRef} first to use it as Specific JD.`,
                              });
                            }
                          }}
                          className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                            isSpecific ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td className="whitespace-nowrap py-2.5 pl-5 pr-2 font-mono text-[11px] font-semibold tabular-nums text-slate-800">
                            {jd.jobRef}
                          </td>
                          <td className="max-w-[160px] truncate px-2 py-2.5 text-slate-600">
                            {jd.clientProject}
                          </td>
                          <td className="max-w-[200px] truncate px-2 py-2.5 font-medium text-slate-900">
                            <div>
                              {jd.title}
                              {isSpecific && (
                                <span className="ml-1.5 text-[10px] font-semibold text-blue-600">
                                  · Specific
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[10px] font-medium">
                              {(jd.jobBrief || '').trim() ? (
                                <span className="text-emerald-700">Job Brief ready</span>
                              ) : (
                                <span className="text-amber-700">Job Brief needed</span>
                              )}
                            </div>
                          </td>
                          <td className="max-w-[130px] truncate px-2 py-2.5 text-slate-600">
                            {jd.location}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2.5 text-[11px] tabular-nums">
                            {jd.needsRefresh ? (
                              <span className="font-medium text-amber-700">
                                Expired · Del {deleteIn}d
                              </span>
                            ) : jd.active ? (
                              <span className="font-medium text-emerald-700">
                                Active · {daysLeft}d left
                              </span>
                            ) : (
                              <span className="text-slate-500">
                                Off · Del {deleteIn}d
                              </span>
                            )}
                          </td>
                          <td
                            onClick={(e) => e.stopPropagation()}
                            className="whitespace-nowrap py-2 pl-2 pr-5 text-right"
                          >
                            <div className="inline-flex items-center gap-1.5">
                              {jd.needsRefresh ? (
                                <button
                                  type="button"
                                  onClick={() => handleRefresh(jd)}
                                  title="Refresh 15-day active window"
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  <span>Refresh</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={jd.active}
                                  aria-label={`Toggle ${jd.jobRef}`}
                                  onClick={() => handleToggleActive(jd)}
                                  className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                                    jd.active ? 'bg-emerald-600' : 'bg-slate-300'
                                  }`}
                                >
                                  <span
                                    className={`h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                                      jd.active ? 'translate-x-3.5' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRefresh(jd)}
                                title="Refresh 15-day timer"
                                aria-label={`Refresh ${jd.jobRef}`}
                                className={`rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${
                                  jd.needsRefresh ? 'hidden' : ''
                                }`}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditForm(jd)}
                                title="Edit JD"
                                aria-label={`Edit ${jd.jobRef}`}
                                className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(jd)}
                                title="Delete JD"
                                aria-label={`Delete ${jd.jobRef}`}
                                className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {/* TAB 2: ADD / UPLOAD / EDIT JD */}
        {tab === 'form' && (
          <form onSubmit={handleSaveForm} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800">Upload JD file (optional)</p>
                <p className="text-[11px] text-slate-500">
                  {form.sourceFileName
                    ? `Attached: ${form.sourceFileName}`
                    : 'TXT/MD auto-fills text below; PDF/DOCX attaches reference filename.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => uploadRef.current?.click()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload JD</span>
              </button>
              <input
                ref={uploadRef}
                type="file"
                accept=".txt,.md,.pdf,.docx"
                className="hidden"
                onChange={(e) => {
                  void handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] font-medium text-slate-600">ID</label>
                <input
                  type="text"
                  value={form.jobRef}
                  onChange={(e) => setForm((p) => ({ ...p, jobRef: e.target.value }))}
                  placeholder="JOB-1001"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600">Client / Project name</label>
                <input
                  type="text"
                  value={form.clientProject}
                  onChange={(e) => setForm((p) => ({ ...p, clientProject: e.target.value }))}
                  placeholder="e.g. Acme Payments"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600">Title name *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  placeholder="e.g. Senior React Engineer"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600">Location</label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                  placeholder="e.g. Bengaluru / Remote"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-600">
                  Required skills (comma-separated)
                </label>
                <input
                  type="text"
                  value={form.requiredSkills}
                  onChange={(e) => setForm((p) => ({ ...p, requiredSkills: e.target.value }))}
                  placeholder="React, TypeScript, Node.js"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Min exp (yrs)</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={form.minExperience}
                    onChange={(e) => setForm((p) => ({ ...p, minExperience: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs tabular-nums text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div className="flex flex-col justify-end pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.active}
                      onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>Active ({JD_ACTIVE_TTL_DAYS}d)</span>
                  </label>
                </div>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600">Knockout rule</label>
              <input
                type="text"
                value={form.knockoutRule}
                onChange={(e) => setForm((p) => ({ ...p, knockoutRule: e.target.value }))}
                placeholder="e.g. Must match location or remote policy"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label
                  htmlFor="jd-job-brief"
                  className="text-[11px] font-semibold text-blue-900"
                >
                  Job Brief (JD subset · required to activate) {form.active ? '*' : ''}
                </label>
                <span className="text-[10px] font-medium text-blue-700">
                  Sent directly to AI with this JD
                </span>
              </div>
              <textarea
                id="jd-job-brief"
                rows={4}
                required={form.active}
                value={form.jobBrief}
                onChange={(e) => setForm((p) => ({ ...p, jobBrief: e.target.value }))}
                placeholder="Tell AI your pre-set expectations for this role: exact hands-on depth, target industry/company type, must-have vs nice-to-have trade-offs, deal-breakers, and what to flag or verify on a call..."
                className="mt-1.5 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-800 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600">Paste JD text</label>
              <textarea
                rows={5}
                value={form.jdText}
                onChange={(e) => setForm((p) => ({ ...p, jdText: e.target.value }))}
                placeholder="Paste the full job description here..."
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-800 outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setTab('list');
                }}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                {form.editingId ? 'Save Changes' : 'Save JD'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
