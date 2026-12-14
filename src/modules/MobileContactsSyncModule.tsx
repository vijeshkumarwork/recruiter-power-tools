import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Smartphone,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import {
  clearCachedContactsAccessToken,
  disconnectGoogleContacts,
  getCachedContactsAccessToken,
  initGoogleContactsAuth,
  mapGoogleContactsAuthError,
  signInWithGoogleContacts,
} from '../lib/googleContactsAuth';
import {
  GoogleContactsAuthError,
  pushContactsToGoogle,
  type GoogleContactsSyncProgress,
} from '../lib/googleContactsSync';
import {
  buildGoogleContactRows,
  formatMobileContactDisplayName,
  generateGoogleContactsCsv,
  generateGoogleContactsVCard,
  mergeAndDeduplicateContacts,
  parseContactsFromRawText,
  sanitizeTagSegment,
  type ContactTagNameOrder,
  type ParsedContactCandidate,
} from '../lib/whatsappOutreachCore';
import type { ModuleViewProps } from './types';

const PASSIVE_WHATSAPP_STORAGE_KEY = 'rp_wa_outreach_contacts_v1';
const STANDALONE_PASTE_STORAGE_KEY = 'rp_mobile_contacts_sync_paste_v1';
const STANDALONE_UPLOADED_STORAGE_KEY = 'rp_mobile_contacts_sync_uploaded_v1';

function readPassiveCurrentListContacts(): ParsedContactCandidate[] {
  try {
    const raw = sessionStorage.getItem(PASSIVE_WHATSAPP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { validContacts?: ParsedContactCandidate[] };
    return Array.isArray(parsed.validContacts) ? parsed.validContacts : [];
  } catch {
    return [];
  }
}

function OfficialGoogleSignInButton({
  onClick,
  disabled,
  loading,
  label = 'Sign in with Google',
}: {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={onClick}
      className="inline-flex items-center gap-3 rounded-[8px] border border-[#747775]/40 bg-white hover:bg-[#f8fafd] active:bg-[#eef2f8] disabled:opacity-55 px-4 py-2.5 text-[14px] font-medium text-[#1f1f1f] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors cursor-pointer whitespace-nowrap"
    >
      {loading ? (
        <Loader2 className="w-[18px] h-[18px] animate-spin text-[#4285F4]" aria-hidden="true" />
      ) : (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 48 48"
          className="w-[18px] h-[18px] shrink-0"
          aria-hidden="true"
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
        </svg>
      )}
      <span>{loading ? 'Connecting Google Contacts…' : label}</span>
    </button>
  );
}

export function MobileContactsSyncModule(_props: Partial<ModuleViewProps>) {
  // Step 1: Candidate Source & Tagging Configuration (100% independent of WhatsApp Outreach send caps/timers)
  const [currentListContacts, setCurrentListContacts] = useState<ParsedContactCandidate[]>(() =>
    readPassiveCurrentListContacts()
  );
  const [sourceMode, setSourceMode] = useState<'all_valid' | 'checked_only' | 'paste_rows'>(() =>
    readPassiveCurrentListContacts().length > 0 ? 'all_valid' : 'paste_rows'
  );
  const [rawPasteRows, setRawPasteRows] = useState<string>(() => {
    try {
      return sessionStorage.getItem(STANDALONE_PASTE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [uploadedContacts, setUploadedContacts] = useState<ParsedContactCandidate[]>(() => {
    try {
      const raw = sessionStorage.getItem(STANDALONE_UPLOADED_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as ParsedContactCandidate[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [fileFeedback, setFileFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tagPrefix, setTagPrefix] = useState('Temp');
  const [tagRoleName, setTagRoleName] = useState('AI ML Engineer');
  const [tagRoleId, setTagRoleId] = useState('REQ-1042');
  const [tagNameOrder, setTagNameOrder] = useState<ContactTagNameOrder>('name_first');

  // Step 2: Google Contacts OAuth & People API Sync State (Token kept in-memory only)
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(() => getCachedContactsAccessToken());
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<GoogleContactsSyncProgress | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fallbackFeedback, setFallbackFeedback] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = initGoogleContactsAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STANDALONE_PASTE_STORAGE_KEY, rawPasteRows);
    } catch {
      // Ignore storage error
    }
  }, [rawPasteRows]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STANDALONE_UPLOADED_STORAGE_KEY, JSON.stringify(uploadedContacts));
    } catch {
      // Ignore storage error
    }
  }, [uploadedContacts]);

  const handleRefreshCurrentList = useCallback(() => {
    const latest = readPassiveCurrentListContacts();
    setCurrentListContacts(latest);
  }, []);

  const parsedStandaloneRows = useMemo(() => {
    const pasted = rawPasteRows.trim()
      ? parseContactsFromRawText(rawPasteRows, 'Pasted Rows').filter((c) => c.valid)
      : [];
    return mergeAndDeduplicateContacts(uploadedContacts, pasted).validContacts;
  }, [rawPasteRows, uploadedContacts]);

  const selectedSourceContacts = useMemo(() => {
    if (sourceMode === 'paste_rows') {
      return parsedStandaloneRows;
    }
    if (sourceMode === 'checked_only') {
      return currentListContacts.filter((c) => c.checked);
    }
    return currentListContacts;
  }, [sourceMode, parsedStandaloneRows, currentListContacts]);

  const tagConfig = useMemo(
    () => ({
      prefix: tagPrefix,
      roleName: tagRoleName,
      roleId: tagRoleId,
      nameOrder: tagNameOrder,
    }),
    [tagPrefix, tagRoleName, tagRoleId, tagNameOrder]
  );

  const formattedRows = useMemo(
    () => buildGoogleContactRows(selectedSourceContacts, tagConfig),
    [selectedSourceContacts, tagConfig]
  );

  const cleanRoleId = sanitizeTagSegment(tagRoleId, 'REQ');
  const samplePreviewName = formatMobileContactDisplayName(
    formattedRows[0]?.candidateName || 'Karthik Menon',
    tagConfig
  );
  const samplePreviewPhone = formattedRows[0]?.phoneValue || '+919876543210';

  const handleUploadStandaloneFiles = async (fileList: FileList | File[]) => {
    const selected = Array.from(fileList).slice(0, 50);
    if (selected.length === 0) return;

    setIsParsingFiles(true);
    setFileFeedback(null);
    setSyncError(null);

    try {
      const formData = new FormData();
      for (const file of selected) {
        formData.append('files', file);
      }

      const res = await fetch('/api/whatsapp-outreach/parse-files', {
        method: 'POST',
        body: formData,
      });

      const payload = (await res.json()) as {
        data?: {
          validContacts: ParsedContactCandidate[];
          invalidContacts: ParsedContactCandidate[];
          mergedDuplicatesCount: number;
        };
        error?: string;
      };

      if (!res.ok || !payload.data) {
        setFileFeedback(payload.error || 'Could not parse phone numbers from uploaded files.');
        return;
      }

      const merged = mergeAndDeduplicateContacts(uploadedContacts, payload.data.validContacts);
      setUploadedContacts(merged.validContacts);
      setSourceMode('paste_rows');
      setFileFeedback(
        `Loaded ${merged.validContacts.length} valid phone contact(s) from uploaded file(s) (${payload.data.invalidContacts.length} invalid skipped).`
      );
    } catch {
      setFileFeedback('Network error while reading uploaded files.');
    } finally {
      setIsParsingFiles(false);
    }
  };

  const handleGoogleSignIn = async (): Promise<string | null> => {
    setIsConnectingGoogle(true);
    setAuthError(null);
    try {
      const { user, accessToken: freshToken } = await signInWithGoogleContacts();
      setGoogleUser(user);
      setAccessToken(freshToken);
      return freshToken;
    } catch (err) {
      setAuthError(mapGoogleContactsAuthError(err));
      return null;
    } finally {
      setIsConnectingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    await disconnectGoogleContacts();
    setGoogleUser(null);
    setAccessToken(null);
    setSyncProgress(null);
    setSyncError(null);
  };

  const handlePrimarySyncClick = async () => {
    if (formattedRows.length === 0 || isPushing) return;
    setSyncError(null);

    let activeToken = accessToken || getCachedContactsAccessToken();
    if (!activeToken) {
      activeToken = await handleGoogleSignIn();
      if (!activeToken) return;
    }

    // Mandatory explicit user confirmation before mutating Google Contacts via People API
    setConfirmModalOpen(true);
  };

  const handleConfirmPushToGoogle = async () => {
    setConfirmModalOpen(false);
    const activeToken = accessToken || getCachedContactsAccessToken();
    if (!activeToken || formattedRows.length === 0) return;

    setIsPushing(true);
    setSyncError(null);
    setSyncProgress({
      total: formattedRows.length,
      processed: 0,
      synced: 0,
      created: 0,
      updated: 0,
      failed: 0,
      rowResults: [],
    });

    try {
      const finalResult = await pushContactsToGoogle({
        rows: formattedRows,
        accessToken: activeToken,
        onProgress: (progress) => setSyncProgress(progress),
      });
      setSyncProgress(finalResult);
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        clearCachedContactsAccessToken();
        setAccessToken(null);
        setSyncError(`${err.message} Click Sign in with Google to re-authorize Contacts access.`);
      } else {
        setSyncError(err instanceof Error ? err.message : 'Unexpected error syncing with Google Contacts.');
      }
    } finally {
      setIsPushing(false);
    }
  };

  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsvFallback = () => {
    if (selectedSourceContacts.length === 0) return;
    const { csvContent, rows } = generateGoogleContactsCsv(selectedSourceContacts, tagConfig);
    const safeReq = cleanRoleId.replace(/[^A-Za-z0-9_-]+/g, '-');
    const filename = `google-contacts-${safeReq}.csv`;
    triggerDownload(csvContent, filename, 'text/csv;charset=utf-8');
    setFallbackFeedback(`Downloaded ${filename} (${rows.length} formatted contact(s)).`);
  };

  const handleDownloadVCardFallback = () => {
    if (selectedSourceContacts.length === 0) return;
    const { vcfContent, rows } = generateGoogleContactsVCard(selectedSourceContacts, tagConfig);
    const safeReq = cleanRoleId.replace(/[^A-Za-z0-9_-]+/g, '-');
    const filename = `mobile-contacts-${safeReq}.vcf`;
    triggerDownload(vcfContent, filename, 'text/vcard;charset=utf-8');
    setFallbackFeedback(`Downloaded ${filename} (${rows.length} vCard contact(s)).`);
  };

  const failedRows = useMemo(
    () => syncProgress?.rowResults.filter((r) => r.action === 'failed') || [],
    [syncProgress]
  );

  const progressPct =
    syncProgress && syncProgress.total > 0
      ? Math.round((syncProgress.processed / syncProgress.total) * 100)
      : 0;

  return (
    <div className="max-w-[1140px] mx-auto space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[10px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 mt-0.5">
            <Smartphone className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              Mobile Contact Tag &amp; Google Contacts Sync
            </h1>
            <p className="mt-0.5 text-[13.5px] text-slate-500">
              Standalone 100+ candidate sync directly into Google Contacts for manual mobile outreach — zero send timers, zero cooldowns, and zero WhatsApp daily locks.
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[12px] font-semibold text-emerald-800 tabular-nums">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{formattedRows.length} contact(s) ready</span>
        </span>
      </div>

      {/* STEP 1 · Select Candidate List & Naming Rule */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#131b2e]">
              Step 1 · Select Candidate List &amp; Naming Rule
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5">
              Pull contacts from your active list or paste/upload 100+ rows independently. Indian 10-digit numbers normalize to <code className="font-mono">+91XXXXXXXXXX</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                handleRefreshCurrentList();
                setSourceMode('all_valid');
              }}
              className={`rounded-[7px] border px-2.5 py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                sourceMode === 'all_valid'
                  ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Current List · All Valid ({currentListContacts.length})
            </button>
            <button
              type="button"
              onClick={() => {
                handleRefreshCurrentList();
                setSourceMode('checked_only');
              }}
              className={`rounded-[7px] border px-2.5 py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                sourceMode === 'checked_only'
                  ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Checked Only ({currentListContacts.filter((c) => c.checked).length})
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('paste_rows')}
              className={`rounded-[7px] border px-2.5 py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                sourceMode === 'paste_rows'
                  ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Paste 100+ Rows Here ({parsedStandaloneRows.length})
            </button>
            {sourceMode !== 'paste_rows' && (
              <button
                type="button"
                onClick={handleRefreshCurrentList}
                title="Refresh list from current workspace session"
                className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-600 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {sourceMode === 'paste_rows' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-slate-700">
                Paste 100+ Candidate Rows or Upload Excel / CSV / Resumes
              </span>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".csv,.xlsx,.pdf,.docx,.txt"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleUploadStandaloneFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isParsingFiles}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12px] font-semibold text-[#131b2e] cursor-pointer"
                >
                  {isParsingFiles ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2859c5]" aria-hidden="true" />
                  ) : (
                    <UploadCloud className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
                  )}
                  <span>Upload CSV / XLSX / PDF</span>
                </button>
                {(rawPasteRows || uploadedContacts.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawPasteRows('');
                      setUploadedContacts([]);
                      setFileFeedback(null);
                    }}
                    className="text-[12px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Clear rows
                  </button>
                )}
              </div>
            </div>

            <textarea
              value={rawPasteRows}
              onChange={(e) => setRawPasteRows(e.target.value)}
              rows={5}
              placeholder="Paste large candidate lists (100+ rows) with Name & Phone per line — e.g.&#10;Karthik Menon, 9876543210&#10;Divya Krishnan | +91 91234 56789&#10;Arjun Nair, 9988776655"
              className="w-full rounded-[10px] border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[13px] leading-[1.55] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none resize-y"
            />
            {fileFeedback && (
              <p className="text-[12px] font-medium text-[#1a47a8]">{fileFeedback}</p>
            )}
          </div>
        )}

        {/* Prefix Tag, Role Name, Role / Req ID */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="sync-prefix-tag" className="block text-[12.5px] font-semibold text-slate-700">
              Prefix Tag
            </label>
            <input
              id="sync-prefix-tag"
              type="text"
              value={tagPrefix}
              onChange={(e) => setTagPrefix(e.target.value)}
              placeholder="Temp"
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sync-role-name" className="block text-[12.5px] font-semibold text-slate-700">
              Role Name
            </label>
            <input
              id="sync-role-name"
              type="text"
              value={tagRoleName}
              onChange={(e) => setTagRoleName(e.target.value)}
              placeholder="AI ML Engineer"
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sync-role-id" className="block text-[12.5px] font-semibold text-slate-700">
              Role / Req ID
            </label>
            <input
              id="sync-role-id"
              type="text"
              value={tagRoleId}
              onChange={(e) => setTagRoleId(e.target.value)}
              placeholder="REQ-1042"
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Format Toggle + Live Mobile Search Preview */}
        <div className="rounded-[10px] border border-slate-200 bg-slate-50/75 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-slate-700 flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[#2859c5]" aria-hidden="true" />
              <span>
                Mobile Search Preview when searching{' '}
                <code className="font-mono text-[#1a47a8] bg-blue-50 px-1.5 py-0.5 rounded">
                  {cleanRoleId}
                </code>{' '}
                on your phone:
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTagNameOrder('name_first')}
                className={`rounded-[6px] border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                  tagNameOrder === 'name_first'
                    ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {'{Prefix} - {Name} - {Role} - {ID}'} (Recommended)
              </button>
              <button
                type="button"
                onClick={() => setTagNameOrder('role_first')}
                className={`rounded-[6px] border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                  tagNameOrder === 'role_first'
                    ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {'{Prefix} - {Role} - {ID} - {Name}'}
              </button>
            </div>
          </div>

          {formattedRows.length === 0 ? (
            <div className="rounded-[8px] border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <span className="font-semibold text-[#131b2e]">{samplePreviewName}</span>
              <span className="font-mono text-slate-500 tabular-nums">{samplePreviewPhone}</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80 rounded-[8px] border border-slate-200 bg-white">
              {formattedRows.slice(0, 4).map((row, idx) => (
                <div
                  key={`${row.phoneValue}-${idx}`}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                >
                  <span className="font-semibold text-[#131b2e]">{row.displayName}</span>
                  <span className="font-mono text-slate-600 tabular-nums">{row.phoneValue}</span>
                </div>
              ))}
              {formattedRows.length > 4 && (
                <div className="px-3.5 py-1.5 text-[11.5px] text-slate-500">
                  + {formattedRows.length - 4} more grouped under {cleanRoleId}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* STEP 2 · Direct Google Contacts Sync (Primary) + Secondary File Fallback */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#131b2e]">
              Step 2 · Direct Google Contacts Sync
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5">
              Connect your Google account and push tagged candidates directly via Google Contacts (People API) — creating new contacts or updating existing numbers cleanly.
            </p>
          </div>

          {accessToken && googleUser && (
            <div className="flex items-center gap-2.5">
              <span className="text-[12px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-[7px] px-2.5 py-1">
                Connected: {googleUser.email || googleUser.displayName || 'Google Account'}
              </span>
              <button
                type="button"
                onClick={() => void handleDisconnectGoogle()}
                className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-slate-600 cursor-pointer"
              >
                <LogOut className="w-3 h-3" aria-hidden="true" />
                <span>Disconnect</span>
              </button>
            </div>
          )}
        </div>

        {/* Primary Google OAuth + Direct Push Card */}
        {!accessToken ? (
          <div className="rounded-[12px] border border-slate-200 bg-slate-50/70 p-5 space-y-3.5">
            <div className="space-y-1">
              <p className="text-[14px] font-bold text-[#131b2e]">
                Connect Google Contacts to push {formattedRows.length} candidate(s) directly
              </p>
              <p className="text-[12.5px] leading-[1.55] text-slate-600">
                Signing in grants permission strictly for Google Contacts so this tool can create and update tagged candidate entries in your phone-synced Google account. Tokens remain in memory only during this session.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <OfficialGoogleSignInButton
                onClick={() => void handleGoogleSignIn()}
                loading={isConnectingGoogle}
                label="Sign in with Google to Sync Contacts"
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-[9px] border border-rose-200 bg-rose-50 px-4 py-3 text-[12.5px] text-rose-800 space-y-1.5"
              >
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{authError}</span>
                </p>
                <p className="text-[12px] text-rose-700">
                  Tip: Make sure pop-ups are allowed and the Google provider + People API are enabled in your Google Cloud / Firebase project. You can also use the offline <code className="font-mono">.csv</code> or <code className="font-mono">.vcf</code> fallback below anytime.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-[12px] border border-[#2859c5]/25 bg-[#f6f9ff] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[14.5px] font-bold text-[#131b2e]">
                  Ready to Push to Google Contacts ({formattedRows.length} contact(s))
                </p>
                <p className="text-[12.5px] text-slate-600 mt-0.5">
                  Creates new entries in batches of 25 and updates existing contacts matching the same phone number.
                </p>
              </div>

              <button
                type="button"
                disabled={formattedRows.length === 0 || isPushing}
                onClick={() => void handlePrimarySyncClick()}
                className="inline-flex items-center gap-2 rounded-[9px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-45 px-5 py-2.5 text-[13.5px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                {isPushing ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {isPushing
                    ? 'Syncing with Google Contacts…'
                    : `Connect & Push ${formattedRows.length} Contact(s) to Google Contacts`}
                </span>
              </button>
            </div>

            {/* Live Batch Progress Bar */}
            {syncProgress && (
              <div className="rounded-[10px] border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="font-bold text-[#131b2e] tabular-nums">
                    {syncProgress.synced} / {syncProgress.total} synced
                  </span>
                  <span className="text-[12px] text-slate-600 tabular-nums">
                    Created: <strong className="text-emerald-700">{syncProgress.created}</strong> · Updated:{' '}
                    <strong className="text-[#1a47a8]">{syncProgress.updated}</strong> · Failed:{' '}
                    <strong className={syncProgress.failed > 0 ? 'text-rose-700' : 'text-slate-600'}>
                      {syncProgress.failed}
                    </strong>
                  </span>
                </div>

                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      syncProgress.failed > 0 && syncProgress.synced === 0
                        ? 'bg-rose-500'
                        : 'bg-[#2859c5]'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                {failedRows.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[12px] font-bold text-rose-700">
                      Per-Row Sync Errors ({failedRows.length})
                    </p>
                    <div className="max-h-[160px] overflow-y-auto divide-y divide-rose-100 rounded-[8px] border border-rose-200 bg-rose-50/40">
                      {failedRows.map((row, idx) => (
                        <div
                          key={`${row.phoneValue}-${idx}`}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                        >
                          <span className="font-medium text-slate-800">
                            {row.displayName} ({row.phoneValue})
                          </span>
                          <span className="text-rose-700 flex items-center gap-1">
                            <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{row.error || 'Sync failed'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {syncError && (
              <div
                role="alert"
                className="rounded-[9px] border border-rose-200 bg-rose-50 px-4 py-3 text-[12.5px] font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{syncError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  className="rounded-[7px] border border-rose-300 bg-white hover:bg-rose-50 px-3 py-1 text-[12px] font-semibold text-rose-800 cursor-pointer"
                >
                  Re-authorize Google Contacts
                </button>
              </div>
            )}
          </div>
        )}

        {/* Secondary / Offline Fallback Export Bar */}
        <div className="rounded-[10px] border border-slate-200 bg-slate-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[12px] text-slate-600">
            <strong className="text-slate-700">Offline / Non-OAuth Fallback:</strong> Download a Google Contacts CSV or vCard file if you prefer manual import.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={formattedRows.length === 0}
              onClick={handleDownloadCsvFallback}
              className="inline-flex items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3 py-1.5 text-[12px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              <span>Download Google Contacts (.csv)</span>
            </button>
            <button
              type="button"
              disabled={formattedRows.length === 0}
              onClick={handleDownloadVCardFallback}
              className="inline-flex items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-3 py-1.5 text-[12px] font-semibold text-[#131b2e] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              <span>Download vCard (.vcf)</span>
            </button>
          </div>
        </div>
        {fallbackFeedback && (
          <p className="text-[12px] font-medium text-emerald-700">{fallbackFeedback}</p>
        )}
      </section>

      {/* STEP 3 · Mobile Sync & Manual Outreach Checklist */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15.5px] font-bold text-[#131b2e]">
            Step 3 · Mobile Sync &amp; Manual Outreach Checklist
          </h2>
          <a
            href="https://contacts.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#2859c5] hover:underline"
          >
            <span>Open contacts.google.com</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>

        <ol className="space-y-2 text-[13.5px] leading-[1.55] text-[#131b2e] list-decimal pl-5">
          <li>
            Sign in with Google above and push your tagged candidate list directly to{' '}
            <strong>Google Contacts</strong> (or import the fallback <code className="font-mono text-[12px]">.csv</code>).
          </li>
          <li>
            Let your mobile phone sync contacts automatically with your Google account (typically completes in 30–60 seconds).
          </li>
          <li>
            Open Contacts or WhatsApp on your mobile phone and search{' '}
            <code className="font-mono text-[12.5px] font-semibold text-[#1a47a8] bg-blue-50 px-1.5 py-0.5 rounded">
              {cleanRoleId}
            </code>{' '}
            to view all matching candidates together and message them manually one by one.
          </li>
        </ol>
      </section>

      {/* Mandatory Explicit Confirmation Modal Before Mutating Google Contacts */}
      {confirmModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-google-sync-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/45 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-[480px] rounded-[14px] border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <h3 id="confirm-google-sync-title" className="text-[17px] font-bold text-[#131b2e]">
              Push {formattedRows.length} Contact(s) to Google Contacts?
            </h3>
            <p className="text-[13.5px] leading-[1.55] text-slate-600">
              This will create or update{' '}
              <strong className="text-[#131b2e]">{formattedRows.length}</strong> tagged contact entries in{' '}
              <strong className="text-[#131b2e]">
                {googleUser?.email || 'your connected Google account'}
              </strong>
              . Existing contacts sharing the same phone number will be updated with the new tag rather than duplicated.
            </p>
            <div className="rounded-[9px] border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12.5px]">
              <p className="text-slate-500">Sample contact format:</p>
              <p className="font-semibold text-[#131b2e] mt-0.5">{samplePreviewName}</p>
              <p className="font-mono text-slate-600 tabular-nums">{samplePreviewPhone}</p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 text-[13px] font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPushToGoogle()}
                className="rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
              >
                Confirm &amp; Push Contacts
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
