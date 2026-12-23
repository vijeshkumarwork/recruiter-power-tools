import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

interface OrgRow {
  id: string;
  name: string;
  plus_tag: string;
  drive_folder_id: string;
  intake_paused: string;
  created_at: string;
}

interface SenderRow {
  id: string;
  org_id: string;
  email_or_domain: string;
  type: 'email' | 'domain';
  status: 'approved' | 'blocked';
  expires_at: string;
  created_at: string;
}

interface DocumentRow {
  id: string;
  org_id: string;
  message_id: string;
  from_email?: string;
  filename: string;
  mime_type: string;
  size_bytes: string;
  file_hash?: string;
  drive_file_id: string;
  doc_type: string;
  job_id: string;
  job_ref: string;
  bucket: string;
  status: string;
  scan_status?: string;
  scan_detail?: string;
  storage_status?: string;
  storage_error?: string;
  created_at: string;
}

interface MessageRow {
  id: string;
  gmail_message_id: string;
  plus_tag: string;
  resolved_org_id: string;
  from_email: string;
  subject: string;
  auth_status: string;
  auth_detail: string;
  decision: string;
  reason: string;
  created_at: string;
}

interface AuditRow {
  id: string;
  org_id: string;
  actor: string;
  action: string;
  target_id: string;
  reason: string;
  created_at: string;
}

interface OverviewData {
  settings: {
    global_paused: boolean;
    admin_alert_email: string;
    intake_email: string;
  };
  organizations: OrgRow[];
  allowed_senders: SenderRow[];
  documents: DocumentRow[];
  quarantine: DocumentRow[];
  storage_alerts?: DocumentRow[];
  intake_messages: MessageRow[];
  audit_logs: AuditRow[];
}

type AdminTab = 'quarantine' | 'orgs' | 'senders' | 'documents' | 'logs';

const PASS_SESSION_KEY = 'ats_intake_admin_pass';

function formatBytes(raw: string): string {
  const n = Number(raw) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function EmailIntakeAdmin({ onBack }: { onBack: () => void }) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [missingEnv, setMissingEnv] = useState<string[]>([]);

  const [passcode, setPasscode] = useState(() => {
    try {
      return sessionStorage.getItem(PASS_SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [unlocked, setUnlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [data, setData] = useState<OverviewData | null>(null);
  const [tab, setTab] = useState<AdminTab>('quarantine');
  const [copiedId, setCopiedId] = useState('');

  // Inline forms
  const [alertDraft, setAlertDraft] = useState('');
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgTag, setNewOrgTag] = useState('');
  const [newSenderOrg, setNewSenderOrg] = useState('');
  const [newSenderVal, setNewSenderVal] = useState('');
  const [newSenderExpiry, setNewSenderExpiry] = useState('');
  const [docOrgFilter, setDocOrgFilter] = useState('all');
  const [docBucketFilter, setDocBucketFilter] = useState('all');

  // Per-quarantine row selections
  const [qDraft, setQDraft] = useState<Record<string, { orgId: string; docType: string; jobRef: string }>>({});

  useEffect(() => {
    fetch('/api/intake/status')
      .then((r) => r.json())
      .then((json: { configured?: boolean; missing?: string[] }) => {
        setConfigured(Boolean(json.configured));
        setMissingEnv(Array.isArray(json.missing) ? json.missing : []);
      })
      .catch(() => {
        setError('Could not check server configuration.');
      })
      .finally(() => setStatusLoading(false));
  }, []);

  const callRpc = useCallback(
    async (action: string, payload: Record<string, unknown> = {}, overridePass?: string) => {
      const res = await fetch('/api/intake/rpc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Passcode': (overridePass ?? passcode).trim(),
        },
        body: JSON.stringify({ action, payload }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string } & Record<string, unknown>;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Request failed (${res.status})`);
      }
      return json;
    },
    [passcode]
  );

  const loadOverview = useCallback(
    async (overridePass?: string) => {
      setLoading(true);
      setError('');
      try {
        const res = (await callRpc('listOverview', {}, overridePass)) as unknown as OverviewData;
        setData(res);
        setAlertDraft(res.settings.admin_alert_email);
        if (!newSenderOrg && res.organizations.length > 0) {
          setNewSenderOrg(res.organizations[0].id);
        }
        setUnlocked(true);
        try {
          sessionStorage.setItem(PASS_SESSION_KEY, (overridePass ?? passcode).trim());
        } catch {
          // ignore
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load intake data.');
        setUnlocked(false);
      } finally {
        setLoading(false);
      }
    },
    [callRpc, newSenderOrg, passcode]
  );

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2800);
  };

  const handleOpenFile = async (doc: DocumentRow, download: boolean) => {
    setError('');
    try {
      const res = await fetch(`/api/intake/files/${encodeURIComponent(doc.id)}${download ? '?download=1' : ''}`, {
        headers: { 'X-Admin-Passcode': passcode.trim() },
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Could not open file (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      if (download) {
        a.download = doc.filename;
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File access failed.');
    }
  };

  const orgNameById = (id: string) => data?.organizations.find((o) => o.id === id)?.name || 'Unassigned';

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1800);
    } catch {
      // ignore
    }
  };

  const intakeEmail = data?.settings.intake_email || '';
  const filteredDocs = (data?.documents || []).filter((d) => {
    if (docOrgFilter !== 'all' && d.org_id !== docOrgFilter) return false;
    if (docBucketFilter !== 'all' && d.bucket !== docBucketFilter) return false;
    return true;
  });

  return (
    <div className="min-h-screen w-full bg-[#f8fafc] text-slate-800">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Flowchart</span>
          </button>
          <div>
            <h1 className="font-display text-lg font-semibold text-slate-900">Email Intake Admin</h1>
            <p className="text-xs text-slate-500">
              {unlocked && intakeEmail
                ? `${intakeEmail} · Backend intake controls`
                : 'Restricted backend administration'}
            </p>
          </div>
        </div>
        {unlocked && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  sessionStorage.removeItem(PASS_SESSION_KEY);
                } catch {
                  // ignore
                }
                setPasscode('');
                setData(null);
                setUnlocked(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Lock</span>
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            {notice}
          </div>
        )}

        {statusLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Checking intake configuration...
          </div>
        ) : !configured ? (
          <div className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="space-y-3">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Connect Google Apps Script to activate Email Intake
                </h2>
                <p className="text-sm text-slate-600">
                  The Apps Script file and setup checklist are ready at <span className="font-mono text-xs">apps-script/Code.gs</span> and <span className="font-mono text-xs">apps-script/SETUP.md</span>.
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <div className="font-semibold text-slate-900">Missing server environment variables:</div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 font-mono">
                    {missingEnv.map((k) => (
                      <li key={k}>{k}</li>
                    ))}
                  </ul>
                </div>
                <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-600">
                  <li>Open <span className="font-medium">script.google.com</span> in your intake Google account and paste <span className="font-mono">apps-script/Code.gs</span>.</li>
                  <li>Add <span className="font-mono">INTAKE_SECRET</span> in Script Properties, run <span className="font-mono">setupIntake()</span> once, and add a 5-min trigger for <span className="font-mono">pollGmailIntake</span>.</li>
                  <li>Deploy as Web App (<em>Execute as: Me</em>, <em>Who has access: Anyone</em>) and add the three env vars above in Secrets / Vercel.</li>
                </ol>
              </div>
            </div>
          </div>
        ) : !unlocked ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadOverview(passcode);
            }}
            className="mx-auto mt-10 max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="flex items-center gap-2 text-slate-900">
              <Lock className="h-4 w-4 text-blue-600" />
              <h2 className="font-display text-base font-semibold">Admin Unlock</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Enter your server <span className="font-mono">ADMIN_PASSCODE</span> to manage organizations, senders, quarantine, and private files.
            </p>
            <input
              type="password"
              required
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Admin passcode"
              className="mt-4 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={loading}
              className="mt-3 w-full rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loading ? 'Connecting...' : 'Unlock Admin'}
            </button>
          </form>
        ) : data ? (
          <div className="space-y-5">
            {/* Non-blocking Google Drive Backup Sync Alert */}
            {data.storage_alerts && data.storage_alerts.length > 0 && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Google Drive backup sync failed for {data.storage_alerts.length} file(s)
                    </div>
                    <p className="text-[11px] text-rose-800">
                      Main email processing kept running normally. Check your Google Drive quota or folder permissions, then re-sync:
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4 font-mono text-[11px]">
                      {data.storage_alerts.slice(0, 5).map((d) => (
                        <li key={d.id}>
                          {d.filename} — {d.storage_error || 'Drive unavailable'}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
            {/* Global Controls */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={!data.settings.global_paused}
                  onClick={async () => {
                    const nextPaused = !data.settings.global_paused;
                    await callRpc('saveSettings', { global_paused: nextPaused });
                    flash(nextPaused ? 'Global intake paused.' : 'Global intake resumed.');
                    loadOverview();
                  }}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                    !data.settings.global_paused ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                      !data.settings.global_paused ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {data.settings.global_paused ? 'Global Intake Paused' : 'Global Intake Active'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {data.organizations.length} orgs · {data.quarantine.length} quarantined · {data.documents.length} docs
                  </div>
                </div>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await callRpc('saveSettings', { admin_alert_email: alertDraft });
                  flash('Alert email updated.');
                  loadOverview();
                }}
                className="flex items-center gap-2"
              >
                <label className="text-xs font-medium text-slate-600">Quarantine alerts:</label>
                <input
                  type="email"
                  value={alertDraft}
                  onChange={(e) => setAlertDraft(e.target.value)}
                  className="w-56 rounded-xl border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Save
                </button>
              </form>
            </div>

            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
              {(
                [
                  { id: 'quarantine', label: `Quarantine (${data.quarantine.length})` },
                  { id: 'orgs', label: `Organizations (${data.organizations.length})` },
                  { id: 'senders', label: `Allowed Senders (${data.allowed_senders.length})` },
                  { id: 'documents', label: `Documents (${data.documents.length})` },
                  { id: 'logs', label: 'Audit Log' },
                ] as Array<{ id: AdminTab; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    tab === t.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Quarantine Tab */}
            {tab === 'quarantine' && (
              <div className="space-y-3">
                {data.quarantine.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    Quarantine is empty.
                  </div>
                ) : (
                  data.quarantine.map((doc) => {
                    const msg = data.intake_messages.find((m) => m.id === doc.message_id);
                    const draft = qDraft[doc.id] || {
                      orgId: doc.org_id || data.organizations[0]?.id || '',
                      docType: doc.doc_type === 'jd' ? 'jd' : 'resume',
                      jobRef: doc.job_ref || '',
                    };
                    return (
                      <div key={doc.id} className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900">{doc.filename}</div>
                            <div className="mt-0.5 text-xs text-slate-600">
                              From: <span className="font-mono">{msg?.from_email || 'unknown'}</span> · Subject: {msg?.subject || '-'}
                            </div>
                            <div className="mt-1 text-xs font-medium text-amber-800">
                              Reason: {msg?.reason || 'Needs review'} ({formatBytes(doc.size_bytes)})
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenFile(doc, false)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenFile(doc, true)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                          <select
                            value={draft.orgId}
                            onChange={(e) => setQDraft((p) => ({ ...p, [doc.id]: { ...draft, orgId: e.target.value } }))}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="">Select org...</option>
                            {data.organizations.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={draft.docType}
                            onChange={(e) => setQDraft((p) => ({ ...p, [doc.id]: { ...draft, docType: e.target.value } }))}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="resume">Resume</option>
                            <option value="jd">JD</option>
                          </select>
                          <input
                            type="text"
                            placeholder="Optional JOB-1042"
                            value={draft.jobRef}
                            onChange={(e) => setQDraft((p) => ({ ...p, [doc.id]: { ...draft, jobRef: e.target.value } }))}
                            className="w-36 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await callRpc('reviewQuarantine', {
                                doc_id: doc.id,
                                decision: 'approve',
                                org_id: draft.orgId,
                                doc_type: draft.docType,
                                job_ref: draft.jobRef,
                              });
                              flash('Approved and filed.');
                              loadOverview();
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Approve &amp; File
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await callRpc('reviewQuarantine', { doc_id: doc.id, decision: 'reject' });
                              flash('Rejected.');
                              loadOverview();
                            }}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Organizations Tab */}
            {tab === 'orgs' && (
              <div className="space-y-4">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newOrgName.trim()) return;
                    await callRpc('upsertOrg', { name: newOrgName.trim(), plus_tag: newOrgTag.trim() || undefined });
                    setNewOrgName('');
                    setNewOrgTag('');
                    flash('Organization created with Drive folders.');
                    loadOverview();
                  }}
                  className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <input
                    type="text"
                    required
                    placeholder="Organization name (e.g., Acme Corp)"
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    placeholder="Optional tag (auto if blank)"
                    value={newOrgTag}
                    onChange={(e) => setNewOrgTag(e.target.value)}
                    className="w-44 rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Org
                  </button>
                </form>

                <div className="grid gap-3 md:grid-cols-2">
                  {data.organizations.map((org) => {
                    const addr = `${intakeEmail.split('@')[0]}+${org.plus_tag}@${intakeEmail.split('@')[1] || 'gmail.com'}`;
                    const paused = String(org.intake_paused) === 'true';
                    return (
                      <div key={org.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-display text-sm font-semibold text-slate-900">{org.name}</div>
                            <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-blue-700">
                              <span className="truncate">{addr}</span>
                              <button
                                type="button"
                                onClick={() => copyText(org.id, addr)}
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                title="Copy plus-address"
                              >
                                {copiedId === org.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await callRpc('toggleOrgPause', { id: org.id, intake_paused: !paused });
                                flash(paused ? `Resumed ${org.name}.` : `Paused ${org.name}.`);
                                loadOverview();
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                                paused
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-amber-200 bg-amber-50 text-amber-800'
                              }`}
                            >
                              {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                              {paused ? 'Resume' : 'Pause'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await callRpc('deleteOrg', { id: org.id });
                                flash('Organization removed.');
                                loadOverview();
                              }}
                              className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50"
                              title="Delete organization"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Approved Senders Tab */}
            {tab === 'senders' && (
              <div className="space-y-4">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newSenderOrg || !newSenderVal.trim()) return;
                    await callRpc('upsertSender', {
                      org_id: newSenderOrg,
                      email_or_domain: newSenderVal.trim(),
                      status: 'approved',
                      expires_at: newSenderExpiry,
                    });
                    setNewSenderVal('');
                    setNewSenderExpiry('');
                    flash('Sender approved.');
                    loadOverview();
                  }}
                  className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <select
                    value={newSenderOrg}
                    onChange={(e) => setNewSenderOrg(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">Select org...</option>
                    {data.organizations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="recruiter@acme.com or acme.com"
                    value={newSenderVal}
                    onChange={(e) => setNewSenderVal(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-blue-500"
                  />
                  <input
                    type="date"
                    title="Optional expiry date"
                    value={newSenderExpiry}
                    onChange={(e) => setNewSenderExpiry(e.target.value)}
                    className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Approve Sender
                  </button>
                </form>

                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Sender / Domain</th>
                        <th className="px-4 py-2.5">Organization</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Expires</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.allowed_senders.map((snd) => (
                        <tr key={snd.id}>
                          <td className="px-4 py-2.5 font-mono text-slate-800">{snd.email_or_domain}</td>
                          <td className="px-4 py-2.5 text-slate-600">{orgNameById(snd.org_id)}</td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                snd.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {snd.status}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">{snd.expires_at || 'Never'}</td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                const next = snd.status === 'approved' ? 'blocked' : 'approved';
                                await callRpc('updateSenderStatus', { id: snd.id, status: next });
                                flash(`Sender marked ${next}.`);
                                loadOverview();
                              }}
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              {snd.status === 'approved' ? 'Block' : 'Approve'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Documents Tab */}
            {tab === 'documents' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={docOrgFilter}
                    onChange={(e) => setDocOrgFilter(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="all">All Organizations</option>
                    {data.organizations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={docBucketFilter}
                    onChange={(e) => setDocBucketFilter(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="all">All Buckets</option>
                    <option value="jds">JDs</option>
                    <option value="job">Job-matched Resumes</option>
                    <option value="unassigned">Unassigned</option>
                    <option value="quarantine">Quarantine</option>
                  </select>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">File</th>
                        <th className="px-4 py-2.5">Org / Sent By</th>
                        <th className="px-4 py-2.5">Type / Bucket</th>
                        <th className="px-4 py-2.5">Scan / Backup</th>
                        <th className="px-4 py-2.5">Job Ref</th>
                        <th className="px-4 py-2.5 text-right">Open</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDocs.map((doc) => (
                        <tr key={doc.id}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {doc.filename}
                            <span className="ml-2 text-[10px] text-slate-400">{formatBytes(doc.size_bytes)}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="text-slate-700">{orgNameById(doc.org_id)}</div>
                            {doc.from_email && (
                              <div className="font-mono text-[10px] text-slate-400">{doc.from_email}</div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">
                            {doc.doc_type.toUpperCase()} · {doc.bucket}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {doc.scan_status && (
                                <span
                                  title={doc.scan_detail || ''}
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    doc.scan_status === 'clean'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : doc.scan_status === 'flagged'
                                      ? 'bg-rose-50 text-rose-700'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {doc.scan_status}
                                </span>
                              )}
                              {doc.storage_status === 'failed' ? (
                                <span
                                  title={doc.storage_error || 'Drive backup failed'}
                                  className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rose-700"
                                >
                                  Drive failed
                                </span>
                              ) : (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  Backed up
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-600">{doc.job_ref || '—'}</td>
                          <td className="px-4 py-2.5 text-right">
                            {doc.drive_file_id ? (
                              <div className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenFile(doc, false)}
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                                  title="View privately"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenFile(doc, true)}
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                                  title="Download"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-rose-600">Not in Drive</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Audit Log Tab */}
            {tab === 'logs' && (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Time</th>
                      <th className="px-4 py-2.5">Actor</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Reason / Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.audit_logs.map((log) => (
                      <tr key={log.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{log.actor}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-800">{log.action}</td>
                        <td className="px-4 py-2.5 text-slate-600">{log.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
