import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderCog,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  clearCachedContactsAccessToken,
  disconnectGoogleContacts,
  getCachedContactsAccessToken,
  getCachedContactsAccount,
  getCustomGoogleContactsClientId,
  initGoogleContactsAuth,
  mapGoogleContactsAuthError,
  setCustomGoogleContactsClientId,
  signInWithGoogleContacts,
  signInWithGoogleContactsViaFirebase,
  type ContactsGoogleAccount,
} from '../lib/googleContactsAuth';
import {
  deleteGoogleContacts,
  GoogleContactsAuthError,
  listGoogleContacts,
  pushContactsToGoogle,
  renameGoogleContacts,
  type GoogleContactListItem,
  type GoogleContactsSyncProgress,
} from '../lib/googleContactsSync';
import {
  buildGoogleContactRows,
  formatMobileContactDisplayName,
  formatTodayContactTag,
  generateGoogleContactsCsv,
  generateGoogleContactsVCard,
  generateUniqueContactTagId,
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
const CV_MATCHER_TAG_HANDOFF_KEY = 'rp_cv_matcher_mobile_tag_v1';

function consumeMatcherTagHandoff(): { roleName?: string; roleId?: string } | null {
  try {
    const raw = sessionStorage.getItem(CV_MATCHER_TAG_HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(CV_MATCHER_TAG_HANDOFF_KEY);
    const parsed = JSON.parse(raw) as { roleName?: string; roleId?: string };
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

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
  label = 'Sign in with Google to Sync Contacts',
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
  // Candidate Source State
  const [currentListContacts, setCurrentListContacts] = useState<ParsedContactCandidate[]>(() =>
    readPassiveCurrentListContacts()
  );
  const [matcherTagHandoff] = useState(() => consumeMatcherTagHandoff());
  const [sourceMode, setSourceMode] = useState<'paste_rows' | 'all_valid' | 'checked_only'>(() =>
    matcherTagHandoff
      ? 'paste_rows'
      : readPassiveCurrentListContacts().length > 0
        ? 'all_valid'
        : 'paste_rows'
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

  // Naming Rule State: clean 3-part default "Name - Position Title - ID"
  const [tagRoleName, setTagRoleName] = useState(
    () => matcherTagHandoff?.roleName?.trim() || 'AI ML Engineer'
  );
  const [tagRoleId, setTagRoleId] = useState(
    () => matcherTagHandoff?.roleId?.trim() || formatTodayContactTag()
  );
  const [usePrefix, setUsePrefix] = useState(false);
  const [tagPrefix, setTagPrefix] = useState('Temp');
  const [tagNameOrder, setTagNameOrder] = useState<ContactTagNameOrder>('name_first');

  // Google Contacts OAuth & Sync State (token kept strictly in-memory, independent of ATS login)
  const [atsUid, setAtsUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [googleUser, setGoogleUser] = useState<ContactsGoogleAccount | null>(() =>
    getCachedContactsAccount()
  );
  const [accessToken, setAccessToken] = useState<string | null>(() => getCachedContactsAccessToken());
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [customClientOpen, setCustomClientOpen] = useState(false);
  const [customClientInput, setCustomClientInput] = useState(() => getCustomGoogleContactsClientId());
  const [customClientSaved, setCustomClientSaved] = useState(() =>
    Boolean(getCustomGoogleContactsClientId())
  );

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<GoogleContactsSyncProgress | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fallbackFeedback, setFallbackFeedback] = useState<string | null>(null);

  // Hidden-by-default Google Contacts Organizer Modal State
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [orgSearchQuery, setOrgSearchQuery] = useState('');
  const [orgContacts, setOrgContacts] = useState<GoogleContactListItem[]>([]);
  const [orgLoading, setOrgLoading] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);
  const [orgNotice, setOrgNotice] = useState<string | null>(null);
  const [selectedResources, setSelectedResources] = useState<Set<string>>(() => new Set());
  const [editingResource, setEditingResource] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [bulkRenameOpen, setBulkRenameOpen] = useState(false);
  const [bulkFindText, setBulkFindText] = useState('');
  const [bulkReplaceText, setBulkReplaceText] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [orgMutating, setOrgMutating] = useState(false);

  useEffect(() => {
    const unsubAts = onAuthStateChanged(auth, (user) => {
      setAtsUid(user?.uid ?? null);
    });
    return unsubAts;
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleContactsAuth(
      (account, token) => {
        setGoogleUser(account);
        setAccessToken(token);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
      },
      atsUid
    );
    return unsubscribe;
  }, [atsUid]);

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
    setCurrentListContacts(readPassiveCurrentListContacts());
  }, []);

  const parsedStandaloneRows = useMemo(() => {
    const pasted = rawPasteRows.trim()
      ? parseContactsFromRawText(rawPasteRows, 'Pasted Rows').filter((c) => c.valid)
      : [];
    return mergeAndDeduplicateContacts(uploadedContacts, pasted).validContacts;
  }, [rawPasteRows, uploadedContacts]);

  const selectedSourceContacts = useMemo(() => {
    if (sourceMode === 'paste_rows') return parsedStandaloneRows;
    if (sourceMode === 'checked_only') return currentListContacts.filter((c) => c.checked);
    return currentListContacts;
  }, [sourceMode, parsedStandaloneRows, currentListContacts]);

  const tagConfig = useMemo(
    () => ({
      prefix: tagPrefix,
      roleName: tagRoleName,
      roleId: tagRoleId,
      nameOrder: tagNameOrder,
      omitPrefix: !usePrefix,
    }),
    [tagPrefix, tagRoleName, tagRoleId, tagNameOrder, usePrefix]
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
        `Loaded ${merged.validContacts.length} contact(s) (${payload.data.invalidContacts.length} invalid skipped).`
      );
    } catch {
      setFileFeedback('Network error while reading uploaded files.');
    } finally {
      setIsParsingFiles(false);
    }
  };

  const handleGoogleSignIn = async (viaFirebaseFallback = false): Promise<string | null> => {
    setIsConnectingGoogle(true);
    setAuthError(null);
    try {
      const { account, accessToken: freshToken } = viaFirebaseFallback
        ? await signInWithGoogleContactsViaFirebase(atsUid)
        : await signInWithGoogleContacts(atsUid);
      setGoogleUser(account);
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
    setOrganizerOpen(false);
  };

  const handlePrimarySyncClick = async () => {
    if (formattedRows.length === 0 || isPushing) return;
    setSyncError(null);

    let activeToken = accessToken || getCachedContactsAccessToken();
    if (!activeToken) {
      activeToken = await handleGoogleSignIn();
      if (!activeToken) return;
    }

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
        setSyncError(`${err.message} Click Sign in with Google to re-authorize.`);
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
    setFallbackFeedback(`Downloaded ${filename} (${rows.length} contact(s)).`);
  };

  const handleDownloadVCardFallback = () => {
    if (selectedSourceContacts.length === 0) return;
    const { vcfContent, rows } = generateGoogleContactsVCard(selectedSourceContacts, tagConfig);
    const safeReq = cleanRoleId.replace(/[^A-Za-z0-9_-]+/g, '-');
    const filename = `mobile-contacts-${safeReq}.vcf`;
    triggerDownload(vcfContent, filename, 'text/vcard;charset=utf-8');
    setFallbackFeedback(`Downloaded ${filename} (${rows.length} contact(s)).`);
  };

  // ============================================================================
  // HIDDEN GOOGLE CONTACTS ORGANIZER (OPEN ON DEMAND -> SEARCH / RENAME / DELETE)
  // ============================================================================
  const fetchOrganizerContacts = useCallback(
    async (queryToRun: string, tokenOverride?: string) => {
      const tokenToUse = tokenOverride || accessToken || getCachedContactsAccessToken();
      if (!tokenToUse) return;

      setOrgLoading(true);
      setOrgError(null);
      setOrgNotice(null);
      setConfirmDeleteOpen(false);
      setEditingResource(null);

      try {
        const list = await listGoogleContacts({
          accessToken: tokenToUse,
          query: queryToRun,
        });
        setOrgContacts(list);
        setSelectedResources(new Set());
      } catch (err) {
        if (err instanceof GoogleContactsAuthError) {
          clearCachedContactsAccessToken();
          setAccessToken(null);
          setOrgError(`${err.message} Re-authorize Google Contacts to continue.`);
        } else {
          setOrgError(err instanceof Error ? err.message : 'Failed to load Google Contacts.');
        }
      } finally {
        setOrgLoading(false);
      }
    },
    [accessToken]
  );

  const handleOpenOrganizer = async () => {
    let activeToken = accessToken || getCachedContactsAccessToken();
    if (!activeToken) {
      activeToken = await handleGoogleSignIn();
      if (!activeToken) return;
    }

    const defaultQuery = cleanRoleId === 'REQ' ? '' : cleanRoleId;
    setOrgSearchQuery(defaultQuery);
    setBulkFindText(defaultQuery);
    setBulkReplaceText('');
    setBulkRenameOpen(false);
    setConfirmDeleteOpen(false);
    setOrganizerOpen(true);
    void fetchOrganizerContacts(defaultQuery, activeToken);
  };

  const handleToggleSelectAll = () => {
    if (orgContacts.length === 0) return;
    if (selectedResources.size === orgContacts.length) {
      setSelectedResources(new Set());
    } else {
      setSelectedResources(new Set(orgContacts.map((c) => c.resourceName)));
    }
  };

  const handleToggleSelectOne = (resourceName: string) => {
    setSelectedResources((prev) => {
      const next = new Set(prev);
      if (next.has(resourceName)) {
        next.delete(resourceName);
      } else {
        next.add(resourceName);
      }
      return next;
    });
  };

  const handleSaveSingleRename = async (contact: GoogleContactListItem) => {
    const trimmed = editingNameValue.trim();
    if (!trimmed || trimmed === contact.displayName) {
      setEditingResource(null);
      return;
    }
    const tokenToUse = accessToken || getCachedContactsAccessToken();
    if (!tokenToUse) return;

    setOrgMutating(true);
    setOrgError(null);
    setOrgNotice(null);
    try {
      const res = await renameGoogleContacts({
        updates: [
          {
            resourceName: contact.resourceName,
            etag: contact.etag,
            newDisplayName: trimmed,
          },
        ],
        accessToken: tokenToUse,
      });
      if (res.failed > 0) {
        setOrgError(res.errors[0]?.error || 'Rename failed.');
      } else {
        setEditingResource(null);
        setOrgNotice('Contact renamed.');
        await fetchOrganizerContacts(orgSearchQuery, tokenToUse);
      }
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        clearCachedContactsAccessToken();
        setAccessToken(null);
        setOrgError(`${err.message} Re-authorize Google Contacts to continue.`);
      } else {
        setOrgError(err instanceof Error ? err.message : 'Rename failed.');
      }
    } finally {
      setOrgMutating(false);
    }
  };

  const handleApplyBulkRename = async () => {
    if (selectedResources.size === 0) return;
    const findStr = bulkFindText;
    if (!findStr.trim()) {
      setOrgError('Enter the text or ID you want to replace.');
      return;
    }

    const tokenToUse = accessToken || getCachedContactsAccessToken();
    if (!tokenToUse) return;

    const updates = orgContacts
      .filter((c) => selectedResources.has(c.resourceName))
      .map((c) => ({
        resourceName: c.resourceName,
        etag: c.etag,
        newDisplayName: c.displayName.split(findStr).join(bulkReplaceText).replace(/\s+/g, ' ').trim(),
      }))
      .filter((u, idx) => {
        const orig = orgContacts.find((c) => c.resourceName === u.resourceName);
        return Boolean(u.newDisplayName) && orig && u.newDisplayName !== orig.displayName && idx >= 0;
      });

    if (updates.length === 0) {
      setOrgNotice('No selected contacts matched that text.');
      return;
    }

    setOrgMutating(true);
    setOrgError(null);
    setOrgNotice(null);
    try {
      const res = await renameGoogleContacts({ updates, accessToken: tokenToUse });
      setOrgNotice(
        `Renamed ${res.updated} contact(s)${res.failed > 0 ? ` (${res.failed} failed)` : ''}.`
      );
      setBulkRenameOpen(false);
      await fetchOrganizerContacts(orgSearchQuery, tokenToUse);
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        clearCachedContactsAccessToken();
        setAccessToken(null);
        setOrgError(`${err.message} Re-authorize Google Contacts to continue.`);
      } else {
        setOrgError(err instanceof Error ? err.message : 'Bulk rename failed.');
      }
    } finally {
      setOrgMutating(false);
    }
  };

  const handleConfirmBatchDelete = async () => {
    if (selectedResources.size === 0) return;
    const tokenToUse = accessToken || getCachedContactsAccessToken();
    if (!tokenToUse) return;

    setOrgMutating(true);
    setOrgError(null);
    setOrgNotice(null);

    try {
      const res = await deleteGoogleContacts({
        resourceNames: Array.from(selectedResources),
        accessToken: tokenToUse,
      });
      setConfirmDeleteOpen(false);
      if (res.error) {
        setOrgError(res.error);
      }
      if (res.deleted > 0) {
        setOrgNotice(`Deleted ${res.deleted} contact(s) from Google Contacts.`);
        await fetchOrganizerContacts(orgSearchQuery, tokenToUse);
      }
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        clearCachedContactsAccessToken();
        setAccessToken(null);
        setOrgError(`${err.message} Re-authorize Google Contacts to continue.`);
      } else {
        setOrgError(err instanceof Error ? err.message : 'Delete failed.');
      }
    } finally {
      setOrgMutating(false);
    }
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
    <div className="max-w-[960px] mx-auto space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[10px] bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 mt-0.5">
            <Smartphone className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[#131b2e]">
              Mobile Contact Sync
            </h1>
            <p className="mt-0.5 text-[13.5px] text-slate-500">
              Standalone 100+ candidate sync directly into Google Contacts for manual mobile outreach for calls and WhatsApp messages.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[12px] font-semibold tabular-nums ${
            formattedRows.length > 0
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{formattedRows.length} ready</span>
        </span>
      </div>

      {/* Main Compact Workspace */}
      <section className="rounded-[14px] border border-slate-200/90 bg-white p-5 space-y-4">
        {/* Source Switcher — shown only if WhatsApp Outreach active list already has contacts */}
        {currentListContacts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSourceMode('paste_rows')}
                className={`rounded-[7px] border px-2.5 py-1 text-[12px] font-medium cursor-pointer transition-colors ${
                  sourceMode === 'paste_rows'
                    ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Paste / Upload ({parsedStandaloneRows.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  handleRefreshCurrentList();
                  setSourceMode('all_valid');
                }}
                className={`rounded-[7px] border px-2.5 py-1 text-[12px] font-medium cursor-pointer transition-colors ${
                  sourceMode === 'all_valid'
                    ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                WhatsApp List ({currentListContacts.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  handleRefreshCurrentList();
                  setSourceMode('checked_only');
                }}
                className={`rounded-[7px] border px-2.5 py-1 text-[12px] font-medium cursor-pointer transition-colors ${
                  sourceMode === 'checked_only'
                    ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Checked ({currentListContacts.filter((c) => c.checked).length})
              </button>
            </div>
            {sourceMode !== 'paste_rows' && (
              <button
                type="button"
                onClick={handleRefreshCurrentList}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            )}
          </div>
        )}

        {/* Quick Candidate Name & Number Input Box */}
        {sourceMode === 'paste_rows' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="sync-candidate-box" className="text-[13px] font-semibold text-[#131b2e]">
                Candidates (Name &amp; Mobile Number)
              </label>
              <div className="flex items-center gap-2.5">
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
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-[#131b2e] cursor-pointer"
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
                    Clear
                  </button>
                )}
              </div>
            </div>

            <textarea
              id="sync-candidate-box"
              value={rawPasteRows}
              onChange={(e) => setRawPasteRows(e.target.value)}
              rows={4}
              placeholder="Paste Name & Mobile Number (100+ supported) — e.g.&#10;Karthik Menon, 9876543210&#10;Divya Krishnan | +91 91234 56789"
              className="w-full rounded-[10px] border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-[13px] leading-[1.55] text-[#131b2e] placeholder:text-slate-400 focus:border-[#2859c5] focus:bg-white focus:outline-none resize-y"
            />
            {fileFeedback && (
              <p className="text-[12px] font-medium text-[#1a47a8]">{fileFeedback}</p>
            )}
          </div>
        )}

        {/* Requirement Tag: Name - Position Title - ID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1">
            <label htmlFor="sync-role-name" className="block text-[12.5px] font-semibold text-slate-700">
              Position Title
            </label>
            <input
              id="sync-role-name"
              type="text"
              value={tagRoleName}
              onChange={(e) => setTagRoleName(e.target.value)}
              placeholder="AI ML Engineer"
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/60 px-3 py-2 text-[13px] text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="sync-role-id" className="block text-[12.5px] font-semibold text-slate-700">
                Req ID / Date / Unique ID
              </label>
              <div className="flex items-center gap-2 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setTagRoleId(formatTodayContactTag())}
                  className="font-medium text-[#2859c5] hover:underline cursor-pointer"
                >
                  Today&apos;s Date
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setTagRoleId(generateUniqueContactTagId())}
                  className="font-medium text-[#2859c5] hover:underline cursor-pointer"
                >
                  Unique ID
                </button>
              </div>
            </div>
            <input
              id="sync-role-id"
              type="text"
              value={tagRoleId}
              onChange={(e) => setTagRoleId(e.target.value)}
              placeholder="REQ-1042 or 16Dec2026 or ID-4821"
              className="w-full rounded-[9px] border border-slate-200 bg-slate-50/60 px-3 py-2 text-[13px] font-mono text-[#131b2e] focus:border-[#2859c5] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Saved Format + Why ID Helper (compact single strip) */}
        <div className="rounded-[10px] border border-slate-200/90 bg-slate-50/70 px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-500 font-medium">Format:</span>
              <span className="font-semibold text-[#131b2e]">{samplePreviewName}</span>
              <span className="font-mono text-slate-500 tabular-nums">{samplePreviewPhone}</span>
              {formattedRows.length > 1 && (
                <span className="text-slate-500">+{formattedRows.length - 1} more</span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={usePrefix}
                  onChange={(e) => setUsePrefix(e.target.checked)}
                  className="rounded border-slate-300 text-[#2859c5] focus:ring-0"
                />
                <span>Prefix</span>
              </label>

              {usePrefix && (
                <input
                  type="text"
                  aria-label="Optional Prefix"
                  value={tagPrefix}
                  onChange={(e) => setTagPrefix(e.target.value)}
                  placeholder="Temp"
                  className="w-[82px] rounded-[6px] border border-slate-200 bg-white px-2 py-0.5 text-[11.5px] text-[#131b2e] focus:border-[#2859c5] focus:outline-none"
                />
              )}

              <button
                type="button"
                onClick={() =>
                  setTagNameOrder((prev) => (prev === 'name_first' ? 'role_first' : 'name_first'))
                }
                title="Switch Name vs Position order"
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#2859c5] hover:underline cursor-pointer"
              >
                <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                <span>{tagNameOrder === 'name_first' ? 'Name - Position - ID' : 'Position - ID - Name'}</span>
              </button>
            </div>
          </div>

          <p className="text-[12px] text-slate-600 leading-[1.45]">
            <strong className="text-[#131b2e]">Why ID?</strong> Search{' '}
            <code className="font-mono font-semibold text-[#1a47a8] bg-blue-50 px-1.5 py-0.5 rounded">
              {cleanRoleId}
            </code>{' '}
            in <strong>WhatsApp</strong> or Phone Contacts to filter every candidate for this role at once — making it easy to start a <strong>WhatsApp Broadcast</strong> or manual follow-up.
          </p>
        </div>

        {/* Cloud Sync Action Row */}
        <div className="pt-1 space-y-3">
          {!accessToken ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <OfficialGoogleSignInButton
                  onClick={() => void handleGoogleSignIn(false)}
                  loading={isConnectingGoogle}
                  label="Connect Google Contacts (Any Account)"
                />
                <button
                  type="button"
                  onClick={() => setCustomClientOpen((v) => !v)}
                  className="text-[12px] font-medium text-slate-500 hover:text-[#2859c5] hover:underline cursor-pointer"
                >
                  {customClientSaved ? 'Using custom Google Client ID (Edit)' : 'Use my own Google Client ID'}
                </button>
              </div>
              {customClientOpen && (
                <div className="rounded-[9px] border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-[12px]">
                  <p className="text-slate-600">
                    Optional: paste your own Google Cloud Web OAuth Client ID (<code className="font-mono">...apps.googleusercontent.com</code>) to connect under your own Google project.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={customClientInput}
                      onChange={(e) => setCustomClientInput(e.target.value)}
                      placeholder="1234567890-abc.apps.googleusercontent.com"
                      className="flex-1 min-w-[220px] rounded-[7px] border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[12px] text-[#131b2e] focus:border-[#2859c5] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomGoogleContactsClientId(customClientInput);
                        setCustomClientSaved(Boolean(customClientInput.trim()));
                        setCustomClientOpen(false);
                        setAuthError(null);
                      }}
                      className="rounded-[7px] bg-[#2859c5] hover:bg-[#1e4ab0] px-3 py-1.5 font-semibold text-white cursor-pointer"
                    >
                      Save
                    </button>
                    {customClientSaved && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomGoogleContactsClientId('');
                          setCustomClientInput('');
                          setCustomClientSaved(false);
                          setCustomClientOpen(false);
                        }}
                        className="rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 font-medium text-slate-600 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )}
              {authError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="flex items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{authError}</span>
                  </span>
                  <button
                    type="button"
                    disabled={isConnectingGoogle}
                    onClick={() => void handleGoogleSignIn(true)}
                    className="rounded-[6px] border border-rose-300 bg-white hover:bg-rose-50 px-2.5 py-1 text-[11.5px] font-semibold text-rose-800 cursor-pointer shrink-0"
                  >
                    Retry via Firebase Popup
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={formattedRows.length === 0 || isPushing}
                  onClick={() => void handlePrimarySyncClick()}
                  className="inline-flex items-center gap-2 rounded-[9px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-45 px-4 py-2.5 text-[13.5px] font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                >
                  {isPushing ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Smartphone className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {isPushing
                      ? 'Syncing to Google Contacts…'
                      : `Push ${formattedRows.length} Contact(s) to Google Contacts`}
                  </span>
                </button>

                {googleUser && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-[7px] px-2.5 py-1">
                      {googleUser.email || googleUser.displayName || 'Google Connected'}
                    </span>
                    <button
                      type="button"
                      disabled={isConnectingGoogle || isPushing}
                      onClick={() => void handleGoogleSignIn(false)}
                      className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-[#2859c5] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      <span>Switch Account</span>
                    </button>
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

              {syncProgress && (
                <div className="rounded-[9px] border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <span className="font-bold text-[#131b2e] tabular-nums">
                      {syncProgress.synced} / {syncProgress.total} synced
                    </span>
                    <span className="text-slate-600 tabular-nums">
                      Created: <strong className="text-emerald-700">{syncProgress.created}</strong> · Updated:{' '}
                      <strong className="text-[#1a47a8]">{syncProgress.updated}</strong> · Failed:{' '}
                      <strong className={syncProgress.failed > 0 ? 'text-rose-700' : 'text-slate-600'}>
                        {syncProgress.failed}
                      </strong>
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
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
                    <div className="max-h-[120px] overflow-y-auto divide-y divide-rose-100 rounded-[7px] border border-rose-200 bg-rose-50/50">
                      {failedRows.map((row, idx) => (
                        <div
                          key={`${row.phoneValue}-${idx}`}
                          className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="font-medium text-slate-800">
                            {row.displayName} ({row.phoneValue})
                          </span>
                          <span className="text-rose-700 flex items-center gap-1">
                            <XCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{row.error || 'Failed'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {syncError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-rose-200 bg-rose-50 px-3.5 py-2 text-[12.5px] text-rose-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{syncError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleGoogleSignIn()}
                    className="rounded-[6px] border border-rose-300 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-rose-800 cursor-pointer"
                  >
                    Re-authorize
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Compact Utility Links + Hidden-By-Default Organizer Trigger */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[12px]">
            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              <button
                type="button"
                disabled={formattedRows.length === 0}
                onClick={handleDownloadCsvFallback}
                className="inline-flex items-center gap-1 hover:text-[#131b2e] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download .csv</span>
              </button>
              <button
                type="button"
                disabled={formattedRows.length === 0}
                onClick={handleDownloadVCardFallback}
                className="inline-flex items-center gap-1 hover:text-[#131b2e] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download .vcf</span>
              </button>
              <a
                href="https://contacts.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#2859c5] hover:underline font-medium"
              >
                <span>Open contacts.google.com</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>

            <button
              type="button"
              onClick={() => void handleOpenOrganizer()}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#2859c5] hover:text-[#1a47a8] hover:underline cursor-pointer"
            >
              <FolderCog className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Organize / Rename / Delete Contacts</span>
            </button>
          </div>

          {fallbackFeedback && (
            <p className="text-[12px] font-medium text-emerald-700">{fallbackFeedback}</p>
          )}
        </div>
      </section>

      {/* Confirmation Modal Before Pushing to Google Contacts */}
      {confirmModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-google-sync-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/45 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-[460px] rounded-[14px] border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <h3 id="confirm-google-sync-title" className="text-[17px] font-bold text-[#131b2e]">
              Push {formattedRows.length} Contact(s) to Google Contacts?
            </h3>
            <p className="text-[13.5px] leading-[1.55] text-slate-600">
              Creates or updates{' '}
              <strong className="text-[#131b2e]">{formattedRows.length}</strong> contact(s) in{' '}
              <strong className="text-[#131b2e]">
                {googleUser?.email || 'your Google account'}
              </strong>
              . Matching phone numbers update in place without creating duplicates.
            </p>
            <div className="rounded-[9px] border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12.5px]">
              <p className="font-semibold text-[#131b2e]">{samplePreviewName}</p>
              <p className="font-mono text-slate-600 tabular-nums">{samplePreviewPhone}</p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-1">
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
                Confirm &amp; Push
              </button>
            </div>
          </div>
        </div>
      )}

      {/* On-Demand Google Contacts Organizer Modal (Rename & Delete via Browser) */}
      {organizerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="org-contacts-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/45 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-[740px] max-h-[85vh] flex flex-col rounded-[14px] border border-slate-200 bg-white shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
              <div>
                <h3 id="org-contacts-title" className="text-[16px] font-bold text-[#131b2e]">
                  Organize Google Contacts
                </h3>
                <p className="text-[12px] text-slate-500">
                  Search by Req ID, Date, Unique ID, or name to rename or delete synced contacts directly.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close organizer"
                onClick={() => setOrganizerOpen(false)}
                className="rounded-[8px] p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Search & Action Bar */}
            <div className="p-4 border-b border-slate-100 space-y-3 bg-slate-50/50">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchOrganizerContacts(orgSearchQuery);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <div className="relative flex-1 min-w-[200px]">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={orgSearchQuery}
                    onChange={(e) => setOrgSearchQuery(e.target.value)}
                    placeholder="Filter by Req ID / Date / Unique ID or name — leave blank for all"
                    className="w-full rounded-[8px] border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-[13px] text-[#131b2e] focus:border-[#2859c5] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={orgLoading}
                  className="rounded-[8px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-50 px-3.5 py-1.5 text-[12.5px] font-semibold text-white cursor-pointer"
                >
                  {orgLoading ? 'Searching…' : 'Search'}
                </button>
                {orgSearchQuery && (
                  <button
                    type="button"
                    disabled={orgLoading}
                    onClick={() => {
                      setOrgSearchQuery('');
                      void fetchOrganizerContacts('');
                    }}
                    className="rounded-[8px] border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 cursor-pointer"
                  >
                    Show All
                  </button>
                )}
              </form>

              {orgContacts.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={selectedResources.size > 0 && selectedResources.size === orgContacts.length}
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300 text-[#2859c5] focus:ring-0"
                    />
                    <span>
                      Select All ({orgContacts.length})
                      {selectedResources.size > 0 ? ` · ${selectedResources.size} selected` : ''}
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={selectedResources.size === 0 || orgMutating}
                      onClick={() => {
                        setBulkRenameOpen((v) => !v);
                        setConfirmDeleteOpen(false);
                      }}
                      className="inline-flex items-center gap-1 rounded-[7px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 px-2.5 py-1 font-semibold text-[#131b2e] cursor-pointer"
                    >
                      <Pencil className="w-3 h-3 text-[#2859c5]" aria-hidden="true" />
                      <span>Bulk Rename</span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedResources.size === 0 || orgMutating}
                      onClick={() => {
                        setConfirmDeleteOpen(true);
                        setBulkRenameOpen(false);
                      }}
                      className="inline-flex items-center gap-1 rounded-[7px] border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-45 px-2.5 py-1 font-semibold text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Delete ({selectedResources.size})</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Bulk Rename Strip */}
              {bulkRenameOpen && selectedResources.size > 0 && (
                <div className="rounded-[9px] border border-blue-200 bg-blue-50/60 p-3 flex flex-wrap items-center gap-2 text-[12px]">
                  <input
                    type="text"
                    value={bulkFindText}
                    onChange={(e) => setBulkFindText(e.target.value)}
                    placeholder="Find text (e.g. REQ-1042)"
                    className="flex-1 min-w-[140px] rounded-[7px] border border-slate-200 bg-white px-2.5 py-1.5 text-[#131b2e] focus:border-[#2859c5] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={bulkReplaceText}
                    onChange={(e) => setBulkReplaceText(e.target.value)}
                    placeholder="Replace with (e.g. REQ-1042-Closed)"
                    className="flex-1 min-w-[160px] rounded-[7px] border border-slate-200 bg-white px-2.5 py-1.5 text-[#131b2e] focus:border-[#2859c5] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={orgMutating}
                    onClick={() => void handleApplyBulkRename()}
                    className="rounded-[7px] bg-[#2859c5] hover:bg-[#1e4ab0] disabled:opacity-50 px-3 py-1.5 font-semibold text-white cursor-pointer"
                  >
                    {orgMutating ? 'Updating…' : `Rename ${selectedResources.size}`}
                  </button>
                </div>
              )}

              {/* Explicit Delete Confirmation Strip */}
              {confirmDeleteOpen && selectedResources.size > 0 && (
                <div className="rounded-[9px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-medium text-rose-900">
                    Permanently delete <strong>{selectedResources.size}</strong> selected contact(s) from Google Contacts?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={orgMutating}
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="rounded-[7px] border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={orgMutating}
                      onClick={() => void handleConfirmBatchDelete()}
                      className="rounded-[7px] bg-rose-600 hover:bg-rose-700 disabled:opacity-50 px-3 py-1 text-[12px] font-semibold text-white cursor-pointer"
                    >
                      {orgMutating ? 'Deleting…' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}

              {orgError && (
                <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800 flex items-center justify-between gap-2">
                  <span>{orgError}</span>
                  {!accessToken && (
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      className="rounded-[6px] border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-800 cursor-pointer"
                    >
                      Sign in with Google
                    </button>
                  )}
                </div>
              )}

              {orgNotice && (
                <p className="text-[12px] font-medium text-emerald-700">{orgNotice}</p>
              )}
            </div>

            {/* Contacts List Body */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-4 py-2">
              {orgLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-[13px] text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2859c5]" aria-hidden="true" />
                  <span>Loading Google Contacts…</span>
                </div>
              ) : orgContacts.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-slate-500">
                  No matching Google Contacts found{orgSearchQuery ? ` for "${orgSearchQuery}"` : ''}.
                </div>
              ) : (
                orgContacts.map((contact) => {
                  const isEditing = editingResource === contact.resourceName;
                  return (
                    <div
                      key={contact.resourceName}
                      className="py-2.5 flex items-center justify-between gap-3 text-[13px]"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={selectedResources.has(contact.resourceName)}
                          onChange={() => handleToggleSelectOne(contact.resourceName)}
                          className="rounded border-slate-300 text-[#2859c5] focus:ring-0 shrink-0"
                        />
                        {isEditing ? (
                          <div className="flex items-center gap-1.5 flex-1">
                            <input
                              type="text"
                              value={editingNameValue}
                              onChange={(e) => setEditingNameValue(e.target.value)}
                              className="flex-1 rounded-[7px] border border-[#2859c5] bg-white px-2.5 py-1 text-[12.5px] text-[#131b2e] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={orgMutating}
                              onClick={() => void handleSaveSingleRename(contact)}
                              aria-label="Save name"
                              className="rounded-[6px] bg-emerald-600 hover:bg-emerald-700 p-1.5 text-white cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={orgMutating}
                              onClick={() => setEditingResource(null)}
                              aria-label="Cancel rename"
                              className="rounded-[6px] border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[#131b2e] truncate">
                              {contact.displayName}
                            </p>
                            {contact.phoneValue && (
                              <p className="text-[11.5px] font-mono text-slate-500 tabular-nums">
                                {contact.phoneValue}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingResource(contact.resourceName);
                            setEditingNameValue(contact.displayName);
                          }}
                          title="Rename contact"
                          className="rounded-[6px] p-1.5 text-slate-400 hover:text-[#2859c5] hover:bg-slate-100 cursor-pointer shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
