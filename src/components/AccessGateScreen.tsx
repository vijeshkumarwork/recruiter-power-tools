import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LogOut,
  MailCheck,
  Pencil,
  Phone,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { PortalSettings, UserAccount } from '../lib/accessService';
import { toFriendlyActionError } from '../lib/firestoreErrors';
import {
  buildRequesterVerificationWhatsAppUrl,
  formatShortDate,
  safeWhatsAppGroupUrl,
  validateProfileForm,
  VALIDATION_LIMITS,
  type ProfileFormInput,
} from '../lib/validation';
import { BrandLogo } from './BrandLogo';
import { WhatsAppConnectPanel } from './WhatsAppJoinButton';

export type AccessGateMode =
  | 'verify-email'
  | 'complete-profile'
  | 'pending'
  | 'declined'
  | 'revoked'
  | 'expired';

interface AccessGateScreenProps {
  mode: AccessGateMode;
  email: string;
  initialDisplayName: string;
  initialDraft: ProfileFormInput | null;
  account: UserAccount | null;
  portalSettings: PortalSettings;
  adminWhatsApp: string;
  onResendVerification: () => Promise<void>;
  onCheckVerification: () => Promise<boolean>;
  onSubmitProfile: (form: ProfileFormInput) => Promise<void>;
  onUpdatePendingProfile: (form: ProfileFormInput) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onLogout: () => void;
}

export function AccessGateScreen({
  mode,
  email,
  initialDisplayName,
  initialDraft,
  account,
  portalSettings,
  adminWhatsApp,
  onResendVerification,
  onCheckVerification,
  onSubmitProfile,
  onUpdatePendingProfile,
  onRefreshStatus,
  onLogout,
}: AccessGateScreenProps) {
  const [fullName, setFullName] = useState(
    account?.fullName || initialDraft?.fullName || initialDisplayName || ''
  );
  const [whatsapp, setWhatsapp] = useState(account?.whatsapp || initialDraft?.whatsapp || '');
  const [company, setCompany] = useState(account?.company || initialDraft?.company || '');
  const [linkedinUrl, setLinkedinUrl] = useState(
    account?.linkedinUrl || initialDraft?.linkedinUrl || ''
  );
  const [note, setNote] = useState(account?.note || initialDraft?.note || '');
  const [isEditingPending, setIsEditingPending] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const phoneInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === 'complete-profile' && (initialDisplayName || initialDraft?.fullName)) {
      phoneInputRef.current?.focus();
    }
  }, [mode, initialDisplayName, initialDraft]);

  const startEditPending = () => {
    setFullName(account?.fullName || '');
    setWhatsapp(account?.whatsapp || '');
    setCompany(account?.company || '');
    setLinkedinUrl(account?.linkedinUrl || '');
    setNote(account?.note || '');
    setError(null);
    setNotice(null);
    setIsEditingPending(true);
  };

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    setBusyAction('resend');
    try {
      await onResendVerification();
      setNotice('Verification link sent again. Check your inbox and spam folder.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Wait a moment before requesting another email.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckVerified = async () => {
    setError(null);
    setNotice(null);
    setBusyAction('verify');
    try {
      const verified = await onCheckVerification();
      if (!verified) {
        setNotice('Not verified yet. Open the link in your email, then click continue again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify status right now.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckStatus = async () => {
    setError(null);
    setNotice(null);
    setBusyAction('refresh');
    try {
      await onRefreshStatus();
      setNotice('Status refreshed.');
    } catch {
      setError('Could not refresh status right now. Try again in a moment.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleProfileSubmit = async (
    event: FormEvent<HTMLFormElement>,
    target: 'create' | 'update'
  ) => {
    event.preventDefault();
    const checked = validateProfileForm({ fullName, whatsapp, company, linkedinUrl, note });
    if (!checked.valid) {
      setError(checked.error);
      return;
    }
    if (!checked.data.whatsapp) {
      setError('Enter your mobile / WhatsApp number with country code so Vijesh can reach you.');
      phoneInputRef.current?.focus();
      return;
    }

    setError(null);
    setNotice(null);
    setBusyAction('save');
    try {
      if (target === 'create') {
        await onSubmitProfile(checked.data);
      } else {
        await onUpdatePendingProfile(checked.data);
        setIsEditingPending(false);
        setNotice('Details updated.');
      }
    } catch (err) {
      setError(
        toFriendlyActionError(err, 'Could not save your details right now. Try again in a moment.')
      );
    } finally {
      setBusyAction(null);
    }
  };

  const hasWhatsAppGroup = Boolean(safeWhatsAppGroupUrl(portalSettings.whatsappGroupUrl));
  const activateWhatsAppUrl = buildRequesterVerificationWhatsAppUrl(adminWhatsApp, {
    fullName: account?.fullName || initialDisplayName,
    email: account?.email || email,
    whatsapp: account?.whatsapp || '',
    kind: 'activate',
  });
  const renewWhatsAppUrl = buildRequesterVerificationWhatsAppUrl(adminWhatsApp, {
    fullName: account?.fullName || initialDisplayName,
    email: account?.email || email,
    whatsapp: account?.whatsapp || '',
    kind: 'renew',
  });

  const renderProfileForm = (target: 'create' | 'update') => (
    <form
      onSubmit={(event) => handleProfileSubmit(event, target)}
      noValidate
      className="mt-5 space-y-3 text-left"
    >
      <div>
        <label
          htmlFor="gate-whatsapp"
          className="block text-[12px] font-semibold text-[#131b2e] mb-1"
        >
          Mobile / WhatsApp number
        </label>
        <div className="h-[42px] rounded-[9px] border border-slate-300 bg-[#fcfdff] px-3 flex items-center gap-2.5 focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
          <Phone className="w-[15px] h-[15px] text-slate-400 shrink-0" aria-hidden="true" />
          <input
            ref={phoneInputRef}
            id="gate-whatsapp"
            type="tel"
            autoComplete="tel"
            maxLength={VALIDATION_LIMITS.whatsappMax}
            value={whatsapp}
            onChange={(event) => {
              setWhatsapp(event.target.value);
              if (error) setError(null);
            }}
            placeholder="+91 98765 43210"
            className="w-full bg-transparent text-[14px] text-[#131b2e] placeholder:text-slate-400 outline-none tabular-nums"
          />
        </div>
        <p className="mt-1 text-[11.5px] text-slate-500">
          Include country code. Used only by Vijesh to approve and coordinate with you.
        </p>
      </div>

      <div>
        <label htmlFor="gate-name" className="block text-[12px] font-medium text-slate-600 mb-1">
          Full name
        </label>
        <input
          id="gate-name"
          type="text"
          autoComplete="name"
          maxLength={VALIDATION_LIMITS.fullNameMax}
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
            if (error) setError(null);
          }}
          placeholder="Your full name"
          className="w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
        />
      </div>

      <div>
        <label
          htmlFor="gate-company"
          className="block text-[12px] font-medium text-slate-600 mb-1"
        >
          Role or company <span className="text-slate-400 font-normal">(optional)</span>
        </label>
        <input
          id="gate-company"
          type="text"
          maxLength={VALIDATION_LIMITS.companyMax}
          value={company}
          onChange={(event) => {
            setCompany(event.target.value);
            if (error) setError(null);
          }}
          placeholder="e.g. Recruiter, Job seeker, or Company name"
          className="w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
        />
      </div>

      {target === 'update' && (
        <>
          <div>
            <label
              htmlFor="gate-linkedin"
              className="block text-[12px] font-medium text-slate-600 mb-1"
            >
              LinkedIn profile <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <input
              id="gate-linkedin"
              type="url"
              maxLength={VALIDATION_LIMITS.linkedinMax}
              value={linkedinUrl}
              onChange={(event) => {
                setLinkedinUrl(event.target.value);
                if (error) setError(null);
              }}
              placeholder="https://linkedin.com/in/yourprofile"
              className="w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
            />
          </div>

          <div>
            <label htmlFor="gate-note" className="block text-[12px] font-medium text-slate-600 mb-1">
              Short note <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <textarea
              id="gate-note"
              rows={2}
              maxLength={VALIDATION_LIMITS.noteMax}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                if (error) setError(null);
              }}
              placeholder="Anything helpful Vijesh should know..."
              className="w-full rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 py-2 text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12 resize-none"
            />
          </div>
        </>
      )}

      <div className="flex items-center gap-2.5 pt-1">
        <button
          type="submit"
          disabled={busyAction !== null}
          className="flex-1 h-[42px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] disabled:opacity-70 text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.26)] transition cursor-pointer"
        >
          {busyAction === 'save'
            ? 'Saving…'
            : target === 'create'
              ? 'Continue & request access'
              : 'Save changes'}
        </button>
        {target === 'update' && (
          <button
            type="button"
            onClick={() => {
              setIsEditingPending(false);
              setError(null);
            }}
            className="h-[42px] rounded-[9px] border border-slate-200 hover:bg-slate-50 px-4 text-[13px] font-medium text-slate-600 cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div className="min-h-screen flex flex-col rp-canvas text-[#131b2e]">
      <header className="h-[68px] bg-white/95 backdrop-blur-sm border-b border-slate-200/75 px-5 sm:px-8">
        <div className="h-full max-w-[1160px] mx-auto flex items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2.5 min-w-0">
            <BrandLogo className="w-[28px] h-[28px] shrink-0" />
            <div className="min-w-0 leading-tight">
              <span className="block text-[16px] font-bold tracking-[-0.02em] text-[#131b2e] truncate">
                Recruiter Powertools
              </span>
              <span className="block text-[11px] font-medium text-slate-500">by Vijesh</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 hover:border-slate-300 hover:bg-slate-50 px-4 py-2 text-[13px] font-medium text-[#131b2e] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 py-10">
        <section className="w-full max-w-[468px] rounded-[16px] bg-white border border-slate-200/90 shadow-[0_16px_42px_-18px_rgba(19,27,46,0.14)] p-6 sm:p-8">
          {mode === 'verify-email' && (
            <div>
              <div className="w-11 h-11 rounded-full bg-[#eef4ff] text-[#2859c5] inline-flex items-center justify-center">
                <MailCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-[21px] font-bold tracking-[-0.02em] text-[#131b2e]">
                Confirm your email once
              </h1>
              <p className="mt-2 text-[14px] leading-[1.6] text-slate-600">
                Open the link we sent to <span className="font-semibold text-[#131b2e]">{email}</span> (check Spam or Promotions if needed), then tap continue to {portalSettings.autoTrialDays > 0 ? `activate your ${portalSettings.autoTrialDays}-day free trial` : 'submit your request'}.
              </p>

              <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleCheckVerified}
                  className="flex-1 h-[41px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] disabled:opacity-70 text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.26)] transition cursor-pointer"
                >
                  {busyAction === 'verify' ? 'Checking…' : "I've confirmed — continue"}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleResend}
                  className="h-[41px] rounded-[9px] border border-slate-200 hover:bg-slate-50 disabled:opacity-70 px-4 text-[13px] font-medium text-[#131b2e] transition cursor-pointer whitespace-nowrap"
                >
                  {busyAction === 'resend' ? 'Sending…' : 'Resend link'}
                </button>
              </div>
            </div>
          )}

          {mode === 'complete-profile' && (
            <div>
              <h1 className="text-[21px] font-bold tracking-[-0.02em] text-[#131b2e]">
                Add your WhatsApp number
              </h1>
              <p className="mt-1.5 text-[13.5px] leading-[1.6] text-slate-600">
                One quick step for <span className="font-medium text-[#131b2e]">{email}</span> so Vijesh can verify and reach you directly.
              </p>
              {renderProfileForm('create')}
            </div>
          )}

          {mode === 'pending' && (
            <div>
              <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-700 inline-flex items-center justify-center">
                <Clock className="w-5 h-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-[21px] font-bold tracking-[-0.02em] text-[#131b2e]">
                {activateWhatsAppUrl ? 'One last tap to verify' : 'Request pending approval'}
              </h1>
              <p className="mt-2 text-[14px] leading-[1.6] text-slate-600">
                {activateWhatsAppUrl
                  ? 'Tap below to send a pre-filled WhatsApp message from your number. This confirms it is really you so Vijesh can activate your access fast.'
                  : `Thanks${account?.fullName ? `, ${account.fullName.split(/\s+/)[0]}` : ''}. Vijesh reviews each request personally and activates access directly.`}
              </p>

              {!isEditingPending && account && (
                <div className="mt-4 rounded-[11px] border border-slate-200/85 bg-slate-50/70 px-4 py-3 text-[13px]">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                    <span className="font-semibold text-[#131b2e]">{account.fullName}</span>
                    <button
                      type="button"
                      onClick={startEditPending}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#2859c5] hover:underline cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                  </div>
                  <dl className="mt-2 space-y-1 text-slate-600">
                    {account.whatsapp && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Mobile / WhatsApp</dt>
                        <dd className="tabular-nums font-medium text-[#131b2e]">{account.whatsapp}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500">Email</dt>
                      <dd className="truncate text-[#131b2e]">{account.email}</dd>
                    </div>
                    {account.company && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Role / Company</dt>
                        <dd className="truncate text-[#131b2e]">{account.company}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}

              {isEditingPending && renderProfileForm('update')}

              {!isEditingPending && (
                <div className="mt-5 flex flex-col gap-2.5">
                  {activateWhatsAppUrl && (
                    <WhatsAppConnectPanel
                      url={activateWhatsAppUrl}
                      buttonLabel="Confirm number on WhatsApp"
                      variant="solid"
                    />
                  )}
                  {hasWhatsAppGroup && (
                    <WhatsAppConnectPanel
                      url={portalSettings.whatsappGroupUrl}
                      buttonLabel={portalSettings.whatsappButtonLabel}
                      variant={activateWhatsAppUrl ? 'subtle' : 'solid'}
                    />
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleCheckStatus}
                    className="w-full h-[40px] rounded-[9px] border border-slate-200 hover:bg-slate-50 disabled:opacity-70 text-[13.5px] font-medium text-[#131b2e] inline-flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-slate-500 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{busyAction === 'refresh' ? 'Checking…' : 'Check approval status'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === 'expired' && (
            <div>
              <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                <Clock className="w-5 h-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-[21px] font-bold tracking-[-0.02em] text-[#131b2e]">
                {account?.reviewedAt ? 'Access period ended' : 'Your free trial has ended'}
              </h1>
              <p className="mt-2 text-[14px] leading-[1.6] text-slate-600">
                {account?.expiresAt
                  ? `Your access ended on ${formatShortDate(account.expiresAt)}. `
                  : 'Your trial period has ended. '}
                <span className="font-semibold text-[#131b2e]">Contact Vijesh</span> for verification and continued access.
              </p>

              <div className="mt-5 flex flex-col gap-2.5">
                {renewWhatsAppUrl && (
                  <WhatsAppConnectPanel
                    url={renewWhatsAppUrl}
                    buttonLabel="Message Vijesh on WhatsApp"
                    variant="solid"
                  />
                )}
                {hasWhatsAppGroup && (
                  <WhatsAppConnectPanel
                    url={portalSettings.whatsappGroupUrl}
                    buttonLabel={portalSettings.whatsappButtonLabel}
                    variant={renewWhatsAppUrl ? 'subtle' : 'solid'}
                  />
                )}
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleCheckStatus}
                  className="w-full h-[40px] rounded-[9px] border border-slate-200 hover:bg-slate-50 disabled:opacity-70 text-[13.5px] font-medium text-[#131b2e] inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-slate-500 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{busyAction === 'refresh' ? 'Checking…' : 'Check status'}</span>
                </button>
              </div>
            </div>
          )}

          {(mode === 'declined' || mode === 'revoked') && (
            <div>
              <div className="w-11 h-11 rounded-full bg-red-50 text-red-600 inline-flex items-center justify-center">
                <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-[21px] font-bold tracking-[-0.02em] text-[#131b2e]">
                Access not available
              </h1>
              <p className="mt-2 text-[14px] leading-[1.6] text-slate-600">
                {mode === 'declined'
                  ? 'Your access request was not approved at this time. '
                  : 'Your workspace access has been paused. '}
                <span className="font-semibold text-[#131b2e]">Contact Vijesh</span> if you think this is a mistake.
              </p>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="mt-4 inline-flex items-start gap-1.5 text-[12.5px] font-medium text-red-600 leading-snug"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          {notice && !error && (
            <p
              role="status"
              className="mt-4 rounded-[8px] border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[12.5px] font-medium text-emerald-800 inline-flex w-full items-start gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{notice}</span>
            </p>
          )}

          {hasWhatsAppGroup && (mode === 'verify-email' || mode === 'declined' || mode === 'revoked') && (
            <div className="mt-5 pt-4 border-t border-slate-100">
              <WhatsAppConnectPanel
                url={portalSettings.whatsappGroupUrl}
                buttonLabel={portalSettings.whatsappButtonLabel}
                variant="subtle"
              />
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
