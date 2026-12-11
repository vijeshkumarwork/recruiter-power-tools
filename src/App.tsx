import { useCallback, useState } from 'react';
import { CommandCenterFrame } from './components/CommandCenterFrame';
import { FeatureStrip } from './components/FeatureStrip';
import { InteractiveModals, type ActiveModal } from './components/InteractiveModals';
import { LockScreenOverlay } from './components/LockScreenOverlay';
import { Navbar } from './components/Navbar';
import { WorkspaceShell } from './components/WorkspaceShell';
import { WorkstationCard } from './components/WorkstationCard';
import {
  clearSessionGuardStorage,
  resetSessionActivity,
  useInactivityGuard,
} from './hooks/useInactivityGuard';

const SESSION_KEY = 'rp_workstation_user';

function readStoredUser(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<string | null>(() => readStoredUser());
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [loginFocusSignal, setLoginFocusSignal] = useState(0);

  const performLogout = useCallback((notice: string) => {
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore sessionStorage failures
    }
    clearSessionGuardStorage();
    setActiveModal(null);
    setCurrentUser(null);
    setLogoutNotice(notice);
    setLoginFocusSignal((count) => count + 1);
  }, []);

  const handleManualLogout = useCallback(() => {
    performLogout("You've been logged out.");
  }, [performLogout]);

  const handleAutoLogout = useCallback(() => {
    performLogout('Logged out after 1 hour of inactivity.');
  }, [performLogout]);

  const { isLocked, lockNow, unlockSession } = useInactivityGuard({
    enabled: currentUser !== null,
    onAutoLogout: handleAutoLogout,
  });

  const handleLoginSuccess = (username: string) => {
    try {
      window.sessionStorage.setItem(SESSION_KEY, username);
    } catch {
      // Ignore sessionStorage failures in restricted browsing modes
    }
    resetSessionActivity();
    setLogoutNotice(null);
    setActiveModal(null);
    setCurrentUser(username);
  };

  const handleFocusLogin = () => {
    setLoginFocusSignal((count) => count + 1);
  };

  if (currentUser) {
    return (
      <>
        <WorkspaceShell
          username={currentUser}
          isLocked={isLocked}
          onLockNow={lockNow}
          onLogout={handleManualLogout}
        />
        {isLocked && (
          <LockScreenOverlay
            username={currentUser}
            onUnlock={unlockSession}
            onLogout={handleManualLogout}
          />
        )}
      </>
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
          {/* Left side: Personal welcome paired cleanly with the Workstation login */}
          <div className="w-full max-w-[420px] lg:max-w-none lg:w-[366px] xl:w-[394px] shrink-0 mx-auto lg:mx-0">
            <p className="text-[13px] font-semibold text-[#2859c5]">
              Welcome back
            </p>
            <h1 className="mt-2 text-[34px] sm:text-[38px] xl:text-[42px] font-extrabold leading-[1.09] tracking-[-0.03em] text-[#131b2e] text-balance">
              Your workspace for{' '}
              <span className="text-[#2859c5]">smarter hiring</span>.
            </h1>
            <p className="mt-3 text-[15px] leading-[1.6] text-slate-600">
              Pick up right where you left off — run searches, review AI-matched profiles, and reach out to candidates in a click.
            </p>

            <div className="mt-6">
              <WorkstationCard
                focusSignal={loginFocusSignal}
                logoutNotice={logoutNotice}
                onClearNotice={() => setLogoutNotice(null)}
                onLoginSuccess={handleLoginSuccess}
              />
            </div>

            <p className="mt-4 text-[12.5px] text-slate-500 tabular-nums px-1">
              3 top matches found in Bengaluru <span aria-hidden="true">·</span> 2m ago
            </p>
          </div>

          {/* Right side: Large, unobstructed AI Recruiting Command Center showcase */}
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
        onFocusLogin={handleFocusLogin}
      />
    </div>
  );
}
