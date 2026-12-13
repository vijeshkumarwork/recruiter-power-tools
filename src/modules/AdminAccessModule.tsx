import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Phone,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  approveUserAccount,
  deleteUserAccount,
  extendUserAccount,
  getEffectiveAccountState,
  listUserAccounts,
  saveOnboardingAdminWhatsApp,
  savePortalSettings,
  setUserStatus,
  type EffectiveAccountState,
  type PortalSettings,
  type UserAccount,
} from '../lib/accessService';
import { toFriendlyActionError } from '../lib/firestoreErrors';
import {
  buildApprovalNotifyWhatsAppUrl,
  buildDirectWhatsAppUrl,
  buildPhoneTelUrl,
  formatRemainingDays,
  formatShortDate,
  safeExternalHttpUrl,
  validateAdminWhatsApp,
  validatePortalSettingsForm,
  VALIDATION_LIMITS,
} from '../lib/validation';
import { WhatsAppConnectPanel, WhatsAppGlyph } from '../components/WhatsAppJoinButton';

type AdminTab = 'users' | 'settings';
type UserFilter = 'pending' | 'active' | 'expired' | 'declined' | 'all';

interface DurationDraft {
  days: string;
  neverExpires: boolean;
}

interface FeedbackState {
  kind: 'success' | 'error';
  text: string;
  whatsappNotifyUrl?: string | null;
}

interface AdminAccessModuleProps {
  portalSettings: PortalSettings;
  adminWhatsApp: string;
  onPortalSettingsChange: (next: PortalSettings) => void;
  onAdminWhatsAppChange: (next: string) => void;
}

const DURATION_PRESETS = [7, 15, 30] as const;
const DEFAULT_DAY_PRESETS = [7, 15, 30, 90] as const;
const AUTO_TRIAL_PRESETS = [
  { value: 0, label: 'Manual only' },
  { value: 7, label: '7 days' },
  { value: 15, label: '15 days' },
] as const;

const STATUS_LABEL: Record<EffectiveAccountState, { text: string; className: string }> = {
  pending: { text: 'Pending', className: 'text-amber-700' },
  active: { text: 'Active', className: 'text-emerald-700' },
  expired: { text: 'Expired', className: 'text-slate-500' },
  declined: { text: 'Declined', className: 'text-red-600' },
  revoked: { text: 'Revoked', className: 'text-red-600' },
};

export function AdminAccessModule({
  portalSettings,
  adminWhatsApp,
  onPortalSettingsChange,
  onAdminWhatsAppChange,
}: AdminAccessModuleProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [filter, setFilter] = useState<UserFilter>('pending');
  const [searchQuery, setSearchQuery] = useState('');

  const [accounts, setAccounts] = useState<UserAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ uid: string; type: 'revoke' | 'delete' } | null>(
    null
  );
  const [durationDrafts, setDurationDrafts] = useState<Record<string, DurationDraft>>({});
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  const [adminWhatsAppInput, setAdminWhatsAppInput] = useState(adminWhatsApp);
  const [autoTrialDaysInput, setAutoTrialDaysInput] = useState(String(portalSettings.autoTrialDays));
  const [defaultDaysInput, setDefaultDaysInput] = useState(String(portalSettings.defaultApprovalDays));
  const [whatsappUrlInput, setWhatsappUrlInput] = useState(portalSettings.whatsappGroupUrl);
  const [whatsappLabelInput, setWhatsappLabelInput] = useState(portalSettings.whatsappButtonLabel);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  useEffect(() => {
    setAdminWhatsAppInput(adminWhatsApp);
  }, [adminWhatsApp]);

  useEffect(() => {
    setAutoTrialDaysInput(String(portalSettings.autoTrialDays));
    setDefaultDaysInput(String(portalSettings.defaultApprovalDays));
    setWhatsappUrlInput(portalSettings.whatsappGroupUrl);
    setWhatsappLabelInput(portalSettings.whatsappButtonLabel);
  }, [portalSettings]);

  const loadAccounts = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await listUserAccounts(50);
      setAccounts(list);
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Could not load access requests. Check your admin sign-in.',
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const counts = useMemo(() => {
    const summary = { pending: 0, active: 0, expired: 0, declined: 0, all: accounts.length };
    for (const account of accounts) {
      const state = getEffectiveAccountState(account);
      if (state === 'pending') summary.pending += 1;
      else if (state === 'active') summary.active += 1;
      else if (state === 'expired') summary.expired += 1;
      else summary.declined += 1;
    }
    return summary;
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return accounts.filter((account) => {
      const state = getEffectiveAccountState(account);
      if (filter === 'pending' && state !== 'pending') return false;
      if (filter === 'active' && state !== 'active') return false;
      if (filter === 'expired' && state !== 'expired') return false;
      if (filter === 'declined' && state !== 'declined' && state !== 'revoked') return false;
      if (!needle) return true;
      return (
        account.fullName.toLowerCase().includes(needle) ||
        account.email.toLowerCase().includes(needle) ||
        account.company.toLowerCase().includes(needle) ||
        account.whatsapp.toLowerCase().includes(needle)
      );
    });
  }, [accounts, filter, searchQuery]);

  const getDraft = (uid: string): DurationDraft => {
    return (
      durationDrafts[uid] ?? {
        days: String(portalSettings.defaultApprovalDays),
        neverExpires: false,
      }
    );
  };

  const setDraft = (uid: string, patch: Partial<DurationDraft>) => {
    setDurationDrafts((prev) => ({
      ...prev,
      [uid]: { ...getDraft(uid), ...patch },
    }));
  };

  const handleCopyPhone = async (uid: string, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedUid(uid);
      window.setTimeout(() => {
        setCopiedUid((current) => (current === uid ? null : current));
      }, 1800);
    } catch {
      // Ignore clipboard denials in restricted browser contexts
    }
  };

  const getPortalOrigin = () =>
    typeof window !== 'undefined' ? window.location.origin : '';

  const handleApprove = async (account: UserAccount) => {
    const draft = getDraft(account.uid);
    const parsedDays = Math.trunc(Number(draft.days));
    if (
      !draft.neverExpires &&
      (!Number.isFinite(parsedDays) ||
        parsedDays < VALIDATION_LIMITS.approvalDaysMin ||
        parsedDays > VALIDATION_LIMITS.approvalDaysMax)
    ) {
      setFeedback({
        kind: 'error',
        text: `Enter an access duration between ${VALIDATION_LIMITS.approvalDaysMin} and ${VALIDATION_LIMITS.approvalDaysMax} days.`,
      });
      return;
    }

    setBusyUid(account.uid);
    setConfirmAction(null);
    setFeedback(null);
    try {
      await approveUserAccount(account.uid, parsedDays, draft.neverExpires);
      await loadAccounts();
      const summary = draft.neverExpires
        ? 'no expiry'
        : `valid until ${formatShortDate(new Date(Date.now() + parsedDays * 86_400_000))}`;
      setFeedback({
        kind: 'success',
        text: draft.neverExpires
          ? `Approved ${account.fullName || account.email} with no expiry.`
          : `Approved ${account.fullName || account.email} for ${parsedDays} ${parsedDays === 1 ? 'day' : 'days'}.`,
        whatsappNotifyUrl: buildApprovalNotifyWhatsAppUrl(
          account.whatsapp,
          account.fullName,
          summary,
          getPortalOrigin()
        ),
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: toFriendlyActionError(err, 'Could not approve request. Try again.'),
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleExtend = async (account: UserAccount, extraDays: number) => {
    setBusyUid(account.uid);
    setConfirmAction(null);
    setFeedback(null);
    try {
      await extendUserAccount(account, extraDays);
      await loadAccounts();
      const baseMs = account.expiresAt ? Math.max(Date.now(), account.expiresAt.getTime()) : Date.now();
      const newEndDate = formatShortDate(new Date(baseMs + extraDays * 86_400_000));
      setFeedback({
        kind: 'success',
        text: `Extended ${account.fullName || account.email} by ${extraDays} days.`,
        whatsappNotifyUrl: buildApprovalNotifyWhatsAppUrl(
          account.whatsapp,
          account.fullName,
          `extended until ${newEndDate}`,
          getPortalOrigin()
        ),
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: toFriendlyActionError(err, 'Could not extend access. Try again.'),
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleStatusChange = async (account: UserAccount, status: 'declined' | 'revoked') => {
    setBusyUid(account.uid);
    setConfirmAction(null);
    setFeedback(null);
    try {
      await setUserStatus(account.uid, status);
      await loadAccounts();
      setFeedback({
        kind: 'success',
        text:
          status === 'declined'
            ? `Declined ${account.fullName || account.email}.`
            : `Revoked access for ${account.fullName || account.email}.`,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'Could not update user status.' });
    } finally {
      setBusyUid(null);
    }
  };

  const handleDelete = async (account: UserAccount) => {
    setBusyUid(account.uid);
    setConfirmAction(null);
    setFeedback(null);
    try {
      await deleteUserAccount(account.uid);
      setAccounts((prev) => prev.filter((item) => item.uid !== account.uid));
      setFeedback({
        kind: 'success',
        text: `Removed ${account.fullName || account.email} from the access list.`,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'Could not remove that record.' });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checkedPhone = validateAdminWhatsApp(adminWhatsAppInput);
    if (!checkedPhone.valid) {
      setFeedback({ kind: 'error', text: checkedPhone.error });
      return;
    }
    const checked = validatePortalSettingsForm({
      defaultApprovalDays: Number(defaultDaysInput),
      autoTrialDays: Number(autoTrialDaysInput),
      whatsappGroupUrl: whatsappUrlInput,
      whatsappButtonLabel: whatsappLabelInput,
    });
    if (!checked.valid) {
      setFeedback({ kind: 'error', text: checked.error });
      return;
    }

    setIsSavingSettings(true);
    setFeedback(null);
    try {
      const [savedPortal, savedPhone] = await Promise.all([
        savePortalSettings(checked.data),
        saveOnboardingAdminWhatsApp(checkedPhone.value),
      ]);
      onPortalSettingsChange(savedPortal);
      onAdminWhatsAppChange(savedPhone);
      setFeedback({ kind: 'success', text: 'WhatsApp contact and access defaults saved.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: toFriendlyActionError(err, 'Could not save settings. Check your admin access.'),
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  return (
    <div className="max-w-[1040px] mx-auto py-2">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200/80">
        <div>
          <h1 className="text-[24px] font-bold tracking-[-0.025em] text-[#131b2e]">User Access</h1>
          <p className="mt-1 text-[14px] text-slate-500">
            Verify mobile numbers via WhatsApp, approve requests with day limits, and reach people in one click.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="User access section"
            className="inline-flex rounded-[10px] bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => {
                setActiveTab('users');
                setFeedback(null);
              }}
              className={`px-3.5 py-1.5 rounded-[7px] text-[13px] font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              Requests &amp; users
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'settings'}
              onClick={() => {
                setActiveTab('settings');
                setFeedback(null);
              }}
              className={`px-3.5 py-1.5 rounded-[7px] text-[13px] font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'settings'
                  ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                  : 'text-slate-600 hover:text-[#131b2e]'
              }`}
            >
              WhatsApp &amp; defaults
            </button>
          </div>

          {activeTab === 'users' && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setFeedback(null);
                void loadAccounts();
              }}
              aria-label="Refresh user list"
              title="Refresh list"
              className="h-[38px] w-[38px] rounded-[9px] border border-slate-200 hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {!adminWhatsApp && activeTab === 'users' && (
        <div className="mt-5 rounded-[10px] border border-[#cde0ff] bg-[#f4f8ff] px-4 py-3 text-[13px] text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            Add your WhatsApp number so new sign-ups get a 1-tap <span className="font-semibold text-[#131b2e]">Confirm number on WhatsApp</span> button proving their real mobile number.
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="text-[13px] font-semibold text-[#2859c5] hover:underline whitespace-nowrap shrink-0 text-left cursor-pointer"
          >
            Set number →
          </button>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`mt-5 rounded-[10px] border px-4 py-2.5 text-[13px] font-medium flex flex-wrap items-center justify-between gap-3 ${
            feedback.kind === 'error'
              ? 'border-red-200 bg-red-50/70 text-red-700'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </span>
          {feedback.whatsappNotifyUrl && (
            <a
              href={feedback.whatsappNotifyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#16a34a] hover:bg-[#15803d] text-white px-3 py-1.5 text-[12.5px] font-semibold transition whitespace-nowrap"
            >
              <WhatsAppGlyph className="w-3.5 h-3.5" />
              <span>Notify them on WhatsApp</span>
            </a>
          )}
        </div>
      )}

      {activeTab === 'users' ? (
        <div className="mt-6">
          {/* Quiet typographic summary metrics */}
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-6 border-b border-slate-100">
            <div>
              <dt className="text-[12.5px] font-medium text-slate-500">Pending review</dt>
              <dd className="mt-1 text-[28px] font-bold tracking-[-0.03em] text-[#131b2e] tabular-nums">
                {counts.pending}
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] font-medium text-slate-500">Active access</dt>
              <dd className="mt-1 text-[28px] font-bold tracking-[-0.03em] text-[#131b2e] tabular-nums">
                {counts.active}
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] font-medium text-slate-500">Expired</dt>
              <dd className="mt-1 text-[28px] font-bold tracking-[-0.03em] text-[#131b2e] tabular-nums">
                {counts.expired}
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] font-medium text-slate-500">Declined / revoked</dt>
              <dd className="mt-1 text-[28px] font-bold tracking-[-0.03em] text-[#131b2e] tabular-nums">
                {counts.declined}
              </dd>
            </div>
          </dl>

          {/* Filter tabs + search */}
          <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
              {(
                [
                  ['pending', `Pending (${counts.pending})`],
                  ['active', `Active (${counts.active})`],
                  ['expired', `Expired (${counts.expired})`],
                  ['declined', `Declined (${counts.declined})`],
                  ['all', `All (${counts.all})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-[8px] text-[13px] font-medium transition cursor-pointer whitespace-nowrap tabular-nums ${
                    filter === key
                      ? 'bg-[#e8f0fe] text-[#1a47a8] font-semibold'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="h-[38px] sm:w-[270px] rounded-[9px] border border-slate-200 bg-[#fcfdff] px-3 flex items-center gap-2 focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Search className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search name, mobile, or email"
                className="w-full bg-transparent text-[13px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
            </div>
          </div>

          {/* Account list */}
          <div className="mt-5 border-t border-slate-200/80 divide-y divide-slate-200/75">
            {isLoading ? (
              <p className="py-12 text-center text-[13.5px] text-slate-500">
                Loading access requests…
              </p>
            ) : filteredAccounts.length === 0 ? (
              <p className="py-12 text-center text-[13.5px] text-slate-500">
                {searchQuery.trim()
                  ? 'No accounts match that search.'
                  : filter === 'pending'
                    ? 'No pending requests right now.'
                    : `No ${filter === 'all' ? '' : `${filter} `}accounts yet.`}
              </p>
            ) : (
              filteredAccounts.map((account) => {
                const state = getEffectiveAccountState(account);
                const statusMeta = STATUS_LABEL[state];
                const draft = getDraft(account.uid);
                const isRowBusy = busyUid === account.uid;
                const directWhatsApp = buildDirectWhatsAppUrl(
                  account.whatsapp,
                  account.fullName
                );
                const activeNotifyWhatsApp =
                  state === 'active'
                    ? buildApprovalNotifyWhatsAppUrl(
                        account.whatsapp,
                        account.fullName,
                        account.neverExpires
                          ? 'no expiry'
                          : account.expiresAt
                            ? `valid until ${formatShortDate(account.expiresAt)}`
                            : 'active',
                        getPortalOrigin()
                      )
                    : null;
                const telUrl = buildPhoneTelUrl(account.whatsapp);
                const safeLinkedin = safeExternalHttpUrl(account.linkedinUrl);
                const remaining = formatRemainingDays(account.expiresAt, account.neverExpires);
                const isConfirmingRevoke =
                  confirmAction?.uid === account.uid && confirmAction.type === 'revoke';
                const isConfirmingDelete =
                  confirmAction?.uid === account.uid && confirmAction.type === 'delete';

                return (
                  <article
                    key={account.uid}
                    className="py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-[15.5px] font-semibold text-[#131b2e]">
                          {account.fullName || 'Unnamed user'}
                        </h2>
                        <span className={`text-[12.5px] font-semibold ${statusMeta.className}`}>
                          {statusMeta.text}
                        </span>
                        {state === 'active' && (
                          <span className="text-[12.5px] text-slate-500 tabular-nums">
                            {account.neverExpires
                              ? '· No expiry'
                              : account.expiresAt
                                ? `· ${account.reviewedAt ? 'Verified' : 'Auto-trial'} · Ends ${formatShortDate(account.expiresAt)} (${remaining})`
                                : ''}
                          </span>
                        )}
                        {state === 'expired' && account.expiresAt && (
                          <span className="text-[12.5px] text-slate-500 tabular-nums">
                            · Ended {formatShortDate(account.expiresAt)}
                          </span>
                        )}
                      </div>

                      {account.whatsapp && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-[#131b2e] tabular-nums">
                          <span>{account.whatsapp}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyPhone(account.uid, account.whatsapp)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 hover:text-[#131b2e] cursor-pointer"
                            aria-label={`Copy phone number ${account.whatsapp}`}
                          >
                            {copiedUid === account.uid ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                                <span className="text-emerald-700">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      <p className="mt-0.5 text-[13px] text-slate-500 break-words">
                        <span>{account.email}</span>
                        {account.company && <span> · {account.company}</span>}
                      </p>

                      {account.note && (
                        <p className="mt-1.5 text-[13px] text-slate-500 leading-relaxed max-w-[60ch]">
                          {account.note}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
                        {(activeNotifyWhatsApp || directWhatsApp) && (
                          <a
                            href={(activeNotifyWhatsApp || directWhatsApp)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 font-semibold text-[#15803d] hover:underline"
                          >
                            <WhatsAppGlyph className="w-3.5 h-3.5" />
                            <span>
                              {state === 'active' ? 'Send login link on WhatsApp' : 'Chat on WhatsApp'}
                            </span>
                          </a>
                        )}
                        {telUrl && (
                          <a
                            href={telUrl}
                            className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-[#131b2e] hover:underline"
                          >
                            <Phone className="w-3 h-3" aria-hidden="true" />
                            <span>Call</span>
                          </a>
                        )}
                        {safeLinkedin && (
                          <a
                            href={safeLinkedin}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[#2859c5] hover:underline"
                          >
                            <span>LinkedIn</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                        {account.createdAt && (
                          <span className="text-slate-400 tabular-nums">
                            Requested {formatShortDate(account.createdAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {state !== 'active' ? (
                        <>
                          <div className="inline-flex items-center rounded-[8px] border border-slate-200 bg-slate-50/70 p-0.5">
                            {DURATION_PRESETS.map((preset) => {
                              const selected =
                                !draft.neverExpires && Number(draft.days) === preset;
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() =>
                                    setDraft(account.uid, {
                                      days: String(preset),
                                      neverExpires: false,
                                    })
                                  }
                                  className={`px-2 py-1 rounded-[6px] text-[12px] font-medium tabular-nums transition cursor-pointer ${
                                    selected
                                      ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                                      : 'text-slate-600 hover:text-[#131b2e]'
                                  }`}
                                >
                                  {preset}d
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => setDraft(account.uid, { neverExpires: true })}
                              className={`px-2 py-1 rounded-[6px] text-[12px] font-medium transition cursor-pointer whitespace-nowrap ${
                                draft.neverExpires
                                  ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                                  : 'text-slate-600 hover:text-[#131b2e]'
                              }`}
                            >
                              No expiry
                            </button>
                          </div>

                          {!draft.neverExpires && (
                            <label className="inline-flex items-center gap-1 text-[12px] text-slate-500">
                              <input
                                type="number"
                                min={VALIDATION_LIMITS.approvalDaysMin}
                                max={VALIDATION_LIMITS.approvalDaysMax}
                                aria-label={`Access days for ${account.fullName || account.email}`}
                                value={draft.days}
                                onChange={(event) =>
                                  setDraft(account.uid, {
                                    days: event.target.value,
                                    neverExpires: false,
                                  })
                                }
                                className="w-[58px] h-[34px] rounded-[8px] border border-slate-300/90 bg-white px-2 text-center text-[12.5px] font-medium tabular-nums text-[#131b2e] outline-none focus:border-[#2859c5]"
                              />
                              <span>days</span>
                            </label>
                          )}

                          <button
                            type="button"
                            disabled={isRowBusy}
                            onClick={() => void handleApprove(account)}
                            className="h-[34px] rounded-[8px] bg-[#2859c5] hover:bg-[#1f4ab0] disabled:opacity-60 px-3.5 text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {isRowBusy
                                ? 'Saving…'
                                : state === 'pending'
                                  ? 'Approve'
                                  : 'Reinstate'}
                            </span>
                          </button>

                          {state === 'pending' && (
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => void handleStatusChange(account, 'declined')}
                              className="h-[34px] rounded-[8px] border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-700 disabled:opacity-60 px-3 text-[12.5px] font-medium text-slate-600 transition cursor-pointer whitespace-nowrap"
                            >
                              Decline
                            </button>
                          )}

                          {state !== 'pending' &&
                            (isConfirmingDelete ? (
                              <span className="inline-flex items-center gap-1.5 pl-1">
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => void handleDelete(account)}
                                  className="h-[32px] rounded-[7px] bg-red-600 hover:bg-red-700 px-2.5 text-[12px] font-semibold text-white cursor-pointer"
                                >
                                  Confirm remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmAction(null)}
                                  className="h-[32px] rounded-[7px] border border-slate-200 px-2.5 text-[12px] font-medium text-slate-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() =>
                                  setConfirmAction({ uid: account.uid, type: 'delete' })
                                }
                                aria-label={`Remove ${account.fullName || account.email}`}
                                title="Remove record"
                                className="h-[34px] w-[34px] rounded-[8px] border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-400 inline-flex items-center justify-center transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            ))}
                        </>
                      ) : (
                        <>
                          {!account.neverExpires && (
                            <>
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleExtend(account, 7)}
                                className="h-[34px] rounded-[8px] border border-slate-200 hover:bg-slate-50 disabled:opacity-60 px-3 text-[12.5px] font-medium text-[#131b2e] tabular-nums transition cursor-pointer"
                              >
                                +7d
                              </button>
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleExtend(account, 30)}
                                className="h-[34px] rounded-[8px] border border-slate-200 hover:bg-slate-50 disabled:opacity-60 px-3 text-[12.5px] font-medium text-[#131b2e] tabular-nums transition cursor-pointer"
                              >
                                +30d
                              </button>
                            </>
                          )}
                          {isConfirmingRevoke ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleStatusChange(account, 'revoked')}
                                className="h-[34px] rounded-[8px] bg-red-600 hover:bg-red-700 px-3 text-[12.5px] font-semibold text-white cursor-pointer"
                              >
                                Confirm revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction(null)}
                                className="h-[34px] rounded-[8px] border border-slate-200 px-3 text-[12.5px] font-medium text-slate-600 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() =>
                                setConfirmAction({ uid: account.uid, type: 'revoke' })
                              }
                              className="h-[34px] rounded-[8px] border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-700 disabled:opacity-60 px-3 text-[12.5px] font-medium text-slate-600 transition cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {accounts.length >= 50 && (
            <p className="mt-4 text-[12.5px] text-slate-400">
              Showing the 50 most recent requests.
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={handleSaveSettings} noValidate className="mt-6 max-w-[580px] space-y-6">
          <div>
            <label
              htmlFor="admin-whatsapp-number"
              className="block text-[13.5px] font-semibold text-[#131b2e]"
            >
              Your WhatsApp number for quick verification (free)
            </label>
            <p className="mt-1 text-[13px] text-slate-500">
              Hidden from public visitors — shown only after someone signs in. When they tap <span className="font-medium text-slate-700">Confirm number on WhatsApp</span>, their message lands straight in your WhatsApp from their real SIM number.
            </p>
            <input
              id="admin-whatsapp-number"
              type="tel"
              maxLength={VALIDATION_LIMITS.whatsappMax}
              value={adminWhatsAppInput}
              onChange={(event) => setAdminWhatsAppInput(event.target.value)}
              placeholder="+91 98765 43210"
              className="mt-3 w-full sm:w-[280px] h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[14px] tabular-nums text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
            />
          </div>

          <div className="pt-5 border-t border-slate-100">
            <label
              htmlFor="auto-trial-days"
              className="block text-[13.5px] font-semibold text-[#131b2e]"
            >
              Automatic new-user trial (max 15 days)
            </label>
            <p className="mt-1 text-[13px] text-slate-500">
              Verified sign-ups unlock automatically for this many days, then lock until you verify them. Set to 0 to require approval up front.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                id="auto-trial-days"
                type="number"
                min={VALIDATION_LIMITS.autoTrialDaysMin}
                max={VALIDATION_LIMITS.autoTrialDaysMax}
                value={autoTrialDaysInput}
                onChange={(event) => setAutoTrialDaysInput(event.target.value)}
                className="w-[88px] h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[14px] font-semibold tabular-nums text-[#131b2e] outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
              />
              {AUTO_TRIAL_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setAutoTrialDaysInput(String(preset.value))}
                  className={`h-[40px] px-3.5 rounded-[9px] border text-[13px] font-medium tabular-nums transition cursor-pointer ${
                    Number(autoTrialDaysInput) === preset.value
                      ? 'border-[#2859c5] bg-[#eef4ff] text-[#1a47a8]'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100">
            <label
              htmlFor="default-approval-days"
              className="block text-[13.5px] font-semibold text-[#131b2e]"
            >
              Default duration when you approve or verify (days)
            </label>
            <p className="mt-1 text-[13px] text-slate-500">
              Pre-filled whenever you approve someone. You can still pick a different limit per person.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                id="default-approval-days"
                type="number"
                min={VALIDATION_LIMITS.defaultApprovalDaysMin}
                max={VALIDATION_LIMITS.defaultApprovalDaysMax}
                value={defaultDaysInput}
                onChange={(event) => setDefaultDaysInput(event.target.value)}
                className="w-[96px] h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[14px] font-semibold tabular-nums text-[#131b2e] outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
              />
              {DEFAULT_DAY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDefaultDaysInput(String(preset))}
                  className={`h-[40px] px-3.5 rounded-[9px] border text-[13px] font-medium tabular-nums transition cursor-pointer ${
                    Number(defaultDaysInput) === preset
                      ? 'border-[#2859c5] bg-[#eef4ff] text-[#1a47a8]'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                  }`}
                >
                  {preset} days
                </button>
              ))}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100">
            <label
              htmlFor="whatsapp-group-url"
              className="block text-[13.5px] font-semibold text-[#131b2e]"
            >
              WhatsApp group invite link <span className="text-slate-400 font-normal">(optional, free)</span>
            </label>
            <p className="mt-1 text-[13px] text-slate-500">
              In WhatsApp, open your group, tap <span className="font-medium text-slate-700">Invite via link → Copy link</span>, and paste it here. Leave blank to hide the join button.
            </p>
            <input
              id="whatsapp-group-url"
              type="url"
              maxLength={VALIDATION_LIMITS.whatsappGroupUrlMax}
              value={whatsappUrlInput}
              onChange={(event) => setWhatsappUrlInput(event.target.value)}
              placeholder="https://chat.whatsapp.com/..."
              className="mt-3 w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
            />
          </div>

          <div>
            <label
              htmlFor="whatsapp-button-label"
              className="block text-[13.5px] font-semibold text-[#131b2e]"
            >
              WhatsApp group button text
            </label>
            <input
              id="whatsapp-button-label"
              type="text"
              maxLength={VALIDATION_LIMITS.whatsappLabelMax}
              value={whatsappLabelInput}
              onChange={(event) => setWhatsappLabelInput(event.target.value)}
              placeholder="Join Recruiter Powertools on WhatsApp"
              className="mt-2 w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
            />
          </div>

          {whatsappUrlInput.trim() && (
            <div className="pt-1">
              <p className="text-[12px] font-medium text-slate-500 mb-2">
                Button &amp; mobile QR preview
              </p>
              <WhatsAppConnectPanel
                url={whatsappUrlInput}
                buttonLabel={whatsappLabelInput.trim() || 'Join on WhatsApp'}
                variant="solid"
              />
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSavingSettings}
              className="h-[41px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] disabled:opacity-70 px-5 text-[13.5px] font-semibold text-white shadow-[0_6px_16px_rgba(37,88,218,0.26)] transition cursor-pointer"
            >
              {isSavingSettings ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
