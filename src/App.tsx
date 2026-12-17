import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import { AccessGateScreen, type AccessGateMode } from './components/AccessGateScreen';
import { BrandLogo } from './components/BrandLogo';
import { CommandCenterFrame } from './components/CommandCenterFrame';
import { FeatureStrip } from './components/FeatureStrip';
import { InteractiveModals, type ActiveModal } from './components/InteractiveModals';
import { LockScreenOverlay } from './components/LockScreenOverlay';
import { Navbar } from './components/Navbar';
import { WhatsAppJoinButton } from './components/WhatsAppJoinButton';
import { WorkspaceShell } from './components/WorkspaceShell';
import { WorkstationCard } from './components/WorkstationCard';
import {
  clearSessionGuardStorage,
  resetSessionActivity,
  useInactivityGuard,
} from './hooks/useInactivityGuard';
import {
  checkIsAdmin,
  clearPendingProfileDraft,
  createSelfRegisteredUserAccount,
  DEFAULT_PORTAL_SETTINGS,
  getEffectiveAccountState,
  getOnboardingAdminWhatsApp,
  getPortalSettings,
  getUserAccount,
  readPendingProfileDraft,
  updatePendingUserProfile,
  type PortalSettings,
  type UserAccount,
} from './lib/accessService';
import { auth } from './lib/firebase';
import { disconnectGmailSend, syncGmailSessionWithAtsUser } from './lib/gmailSendAuth';
import {
  disconnectGoogleContacts,
  syncContactsSessionWithAtsUser,
} from './lib/googleContactsAuth';
import {
  formatRemainingDays,
  validateProfileForm,
  type ProfileFormInput,
} from './lib/validation';

type SessionPhase =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'gate'; mode: AccessGateMode; user: User; account: UserAccount | null }
  | { kind: 'workspace'; user: User; isAdmin: boolean; account: UserAccount | null };

function getDisplayLabel(user: User, account: UserAccount | null): string {
  return (
    account?.fullName?.trim() ||
    user.displayName?.trim() ||
    user.email?.split('@')[0] ||
    'Recruiter'
  );
}

export default function App() {
  const [phase, setPhase] = useState<SessionPhase>({ kind: 'loading' });
  const [portalSettings, setPortalSettings] = useState<PortalSettings>(DEFAULT_PORTAL_SETTINGS);
  const [adminWhatsApp, setAdminWhatsApp] = useState('');
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [loginFocusSignal, setLoginFocusSignal] = useState(0);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const wasInWorkspaceRef = useRef(false);
  const resolveSeqRef = useRef(0);

  if (fatalError) {
    throw fatalError;
  }

  useEffect(() => {
    let active = true;
    void getPortalSettings().then((settings) => {
      if (active) setPortalSettings(settings);
    });
    return () => {
      active = false;
    };
  }, []);

  const resolveUserAccess = useCallback(async (user: User | null) => {
    const seq = ++resolveSeqRef.current;

    void syncGmailSessionWithAtsUser(user?.uid ?? null);
    void syncContactsSessionWithAtsUser(user?.uid ?? null);

    if (!user) {
      wasInWorkspaceRef.current = false;
      setAdminWhatsApp('');
      setPhase({ kind: 'signed-out' });
      return;
    }

    if (!user.emailVerified) {
      wasInWorkspaceRef.current = false;
      setAdminWhatsApp('');
      setPhase({ kind: 'gate', mode: 'verify-email', user, account: null });
      return;
    }

    setPhase({ kind: 'loading' });
    try {
      const [isAdmin, contactPhone] = await Promise.all([
        checkIsAdmin(user),
        getOnboardingAdminWhatsApp(),
      ]);
      if (seq !== resolveSeqRef.current) return;
      setAdminWhatsApp(contactPhone);

      if (isAdmin) {
        if (!wasInWorkspaceRef.current) {
          resetSessionActivity();
          wasInWorkspaceRef.current = true;
        }
        setLogoutNotice(null);
        setActiveModal(null);
        setPhase({ kind: 'workspace', user, isAdmin: true, account: null });
        return;
      }

      let account = await getUserAccount(user.uid);
      if (seq !== resolveSeqRef.current) return;

      if (!account) {
        const draft = readPendingProfileDraft(user.uid);
        if (draft) {
          const checked = validateProfileForm(draft);
          if (checked.valid) {
            const latestSettings = await getPortalSettings();
            setPortalSettings(latestSettings);
            account = await createSelfRegisteredUserAccount(
              user,
              checked.data,
              latestSettings.autoTrialDays
            );
            clearPendingProfileDraft(user.uid);
            if (seq !== resolveSeqRef.current) return;
          }
        }
      }

      if (!account) {
        wasInWorkspaceRef.current = false;
        setPhase({ kind: 'gate', mode: 'complete-profile', user, account: null });
        return;
      }

      const effective = getEffectiveAccountState(account);
      if (effective === 'active') {
        if (!wasInWorkspaceRef.current) {
          resetSessionActivity();
          wasInWorkspaceRef.current = true;
        }
        setLogoutNotice(null);
        setActiveModal(null);
        setPhase({ kind: 'workspace', user, isAdmin: false, account });
        return;
      }

      wasInWorkspaceRef.current = false;
      setPhase({ kind: 'gate', mode: effective, user, account });
    } catch (error) {
      if (seq !== resolveSeqRef.current) return;
      setFatalError(error instanceof Error ? error : new Error(String(error)));
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      void resolveUserAccess(user);
    });
    return () => unsubscribe();
  }, [resolveUserAccess]);

  const performLogout = useCallback((notice: string) => {
    clearSessionGuardStorage();
    wasInWorkspaceRef.current = false;
    setActiveModal(null);
    setLogoutNotice(notice);
    setLoginFocusSignal((count) => count + 1);
    void disconnectGmailSend();
    void disconnectGoogleContacts();
    void signOut(auth);
  }, []);

  const handleManualLogout = useCallback(() => {
    performLogout("You've been logged out.");
  }, [performLogout]);

  const handleAutoLogout = useCallback(() => {
    performLogout('Logged out after 1 hour of inactivity.');
  }, [performLogout]);

  const { isLocked, lockNow, unlockSession } = useInactivityGuard({
    enabled: phase.kind === 'workspace',
    onAutoLogout: handleAutoLogout,
  });

  const handleResendVerification = async () => {
    const user = auth.currentUser;
    if (!user) return;
    await sendEmailVerification(user);
  };

  const handleCheckVerification = async (): Promise<boolean> => {
    const user = auth.currentUser;
    if (!user) return false;
    await user.reload();
    if (!user.emailVerified) return false;
    await user.getIdToken(true);
    await resolveUserAccess(user);
    return true;
  };

  const handleSubmitProfile = async (form: ProfileFormInput) => {
    const user = auth.currentUser;
    if (!user) return;
    const latestSettings = await getPortalSettings();
    setPortalSettings(latestSettings);
    const created = await createSelfRegisteredUserAccount(
      user,
      form,
      latestSettings.autoTrialDays
    );
    clearPendingProfileDraft(user.uid);
    const effective = getEffectiveAccountState(created);
    if (effective === 'active') {
      resetSessionActivity();
      wasInWorkspaceRef.current = true;
      setLogoutNotice(null);
      setActiveModal(null);
      setPhase({ kind: 'workspace', user, isAdmin: false, account: created });
      return;
    }
    setPhase({ kind: 'gate', mode: effective, user, account: created });
  };

  const handleUpdatePendingProfile = async (form: ProfileFormInput) => {
    const user = auth.currentUser;
    if (!user || phase.kind !== 'gate' || !phase.account) return;
    const updatedFields = await updatePendingUserProfile(user.uid, form);
    setPhase({
      kind: 'gate',
      mode: 'pending',
      user,
      account: { ...phase.account, ...updatedFields, updatedAt: new Date() },
    });
  };

  const handleRefreshStatus = async () => {
    const user = auth.currentUser;
    if (!user) return;
    const freshSettings = await getPortalSettings();
    setPortalSettings(freshSettings);
    await resolveUserAccess(user);
  };

  if (phase.kind === 'loading') {
    return (
      <div className="min-h-screen rp-canvas flex items-center justify-center px-5 text-[#131b2e]">
        <div className="inline-flex items-center gap-2.5 text-[14px] font-medium text-slate-600">
          <BrandLogo className="w-[26px] h-[26px]" />
          <span>Loading workspace…</span>
        </div>
      </div>
    );
  }

  if (phase.kind === 'workspace') {
    const displayName = getDisplayLabel(phase.user, phase.account);
    const accessSubtitle = phase.isAdmin
      ? 'Admin'
      : phase.account
        ? formatRemainingDays(phase.account.expiresAt, phase.account.neverExpires)
        : null;

    return (
      <>
        <WorkspaceShell
          username={displayName}
          userEmail={phase.user.email || ''}
          isAdmin={phase.isAdmin}
          accessSubtitle={accessSubtitle}
          portalSettings={portalSettings}
          adminWhatsApp={adminWhatsApp}
          onPortalSettingsChange={setPortalSettings}
          onAdminWhatsAppChange={setAdminWhatsApp}
          isLocked={isLocked}
          onLockNow={lockNow}
          onLogout={handleManualLogout}
        />
        {isLocked && (
          <LockScreenOverlay
            username={displayName}
            onUnlock={unlockSession}
            onLogout={handleManualLogout}
          />
        )}
      </>
    );
  }

  if (phase.kind === 'gate') {
    return (
      <AccessGateScreen
        mode={phase.mode}
        email={phase.user.email || ''}
        initialDisplayName={phase.user.displayName || ''}
        initialDraft={readPendingProfileDraft(phase.user.uid)}
        account={phase.account}
        portalSettings={portalSettings}
        adminWhatsApp={adminWhatsApp}
        onResendVerification={handleResendVerification}
        onCheckVerification={handleCheckVerification}
        onSubmitProfile={handleSubmitProfile}
        onUpdatePendingProfile={handleUpdatePendingProfile}
        onRefreshStatus={handleRefreshStatus}
        onLogout={handleManualLogout}
      />
    );
  }

  return (
    <div id="top" className="min-h-screen flex flex-col rp-canvas text-[#131b2e]">
      <Navbar
        onSelectNav={(key) => setActiveModal({ type: 'nav', key })}
        onContactSales={() => setActiveModal({ type: 'contact' })}
        onResetHome={() => setActiveModal(null)}
      />

      <main className="flex-1 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-10 xl:px-12 py-8 lg:py-10 flex items-center">
        <div className="w-full flex flex-col lg:flex-row lg:items-center gap-9 lg:gap-10 xl:gap-14">
          {/* Left side: Personal welcome paired cleanly with Workstation sign in */}
          <div className="w-full max-w-[420px] lg:max-w-none lg:w-[376px] xl:w-[404px] shrink-0 mx-auto lg:mx-0">
            <p className="text-[13px] font-semibold text-[#2859c5]">Welcome back</p>
            <h1 className="mt-2 text-[34px] sm:text-[38px] xl:text-[42px] font-extrabold leading-[1.09] tracking-[-0.03em] text-[#131b2e] text-balance">
              Your workspace for{' '}
              <span className="text-[#2859c5]">smarter hiring</span>.
            </h1>
            <p className="mt-3 text-[15px] leading-[1.6] text-slate-600">
              Pick up right where you left off — run searches, review AI-matched profiles, and reach out to candidates in a click.
            </p>

            <div className="mt-5">
              <WorkstationCard
                focusSignal={loginFocusSignal}
                logoutNotice={logoutNotice}
                autoTrialDays={portalSettings.autoTrialDays}
                onClearNotice={() => setLogoutNotice(null)}
              />
            </div>

            {portalSettings.whatsappGroupUrl && (
              <div className="mt-3">
                <WhatsAppJoinButton
                  url={portalSettings.whatsappGroupUrl}
                  label={portalSettings.whatsappButtonLabel}
                  variant="subtle"
                  showQrToggle
                  className="w-full"
                />
              </div>
            )}

            <p className="mt-3.5 text-[12.5px] text-slate-500 tabular-nums px-1">
              3 top matches found in Bengaluru <span aria-hidden="true">·</span> 2m ago
            </p>
          </div>

          {/* Right side: Large, unobstructed showcase */}
          <div className="w-full lg:flex-1 min-w-0">
            <CommandCenterFrame onExpand={() => setActiveModal({ type: 'demo' })} />
          </div>
        </div>
      </main>

      <FeatureStrip onSelectFeature={(key) => setActiveModal({ type: 'feature', key })} />

      <InteractiveModals
        modal={activeModal}
        isAuthenticated={false}
        onClose={() => setActiveModal(null)}
        onOpenModal={setActiveModal}
        onFocusLogin={() => setLoginFocusSignal((count) => count + 1)}
      />
    </div>
  );
}
