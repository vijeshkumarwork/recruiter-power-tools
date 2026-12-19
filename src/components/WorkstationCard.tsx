import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  User,
} from 'lucide-react';
import {
  mapFirebaseAuthError,
  savePendingProfileDraft,
} from '../lib/accessService';
import { auth } from '../lib/firebase';
import {
  EMAIL_REGEX,
  validateProfileForm,
  VALIDATION_LIMITS,
} from '../lib/validation';
import { HumanSliderChallenge } from './HumanSliderChallenge';

type AuthMode = 'signin' | 'signup' | 'reset';

interface WorkstationCardProps {
  focusSignal: number;
  logoutNotice: string | null;
  autoTrialDays: number;
  onClearNotice: () => void;
  onAuthActionStart?: () => void;
}

const MIN_HUMAN_FILL_MS = 1200;

export function WorkstationCard({
  focusSignal,
  logoutNotice,
  autoTrialDays,
  onClearNotice,
  onAuthActionStart,
}: WorkstationCardProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fullName, setFullName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [humanVerified, setHumanVerified] = useState(false);
  const [sliderResetCount, setSliderResetCount] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const signupOpenedAtRef = useRef<number>(Date.now());
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (focusSignal > 0) {
      if (mode === 'signup') {
        nameInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    }
  }, [focusSignal, mode]);

  const clearFeedback = () => {
    if (error) setError(null);
    if (statusMessage) setStatusMessage(null);
    if (logoutNotice) onClearNotice();
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setStatusMessage(null);
    if (nextMode === 'signup') {
      signupOpenedAtRef.current = Date.now();
      setHumanVerified(false);
      setSliderResetCount((c) => c + 1);
    }
    if (logoutNotice) onClearNotice();
  };

  const handleSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setError('Enter a valid email address.');
      emailInputRef.current?.focus();
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsSubmitting(true);
    onAuthActionStart?.();

    try {
      await signInWithEmailAndPassword(auth, trimmedEmail, password);
      if (isMountedRef.current) {
        setPassword('');
      }
    } catch (authError) {
      if (isMountedRef.current) {
        setError(mapFirebaseAuthError(authError, 'signin'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setStatusMessage(null);
    setIsSubmitting(true);
    onAuthActionStart?.();

    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (authError) {
      if (isMountedRef.current) {
        setError(mapFirebaseAuthError(authError, 'signin'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleSignUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    // Silent anti-bot honeypot + timing guard
    if (honeypot.trim().length > 0 || Date.now() - signupOpenedAtRef.current < MIN_HUMAN_FILL_MS) {
      setHumanVerified(false);
      setSliderResetCount((c) => c + 1);
      setError('Please complete the human verification slider before submitting.');
      return;
    }

    if (!humanVerified) {
      setError('Drag the slider from left to right to verify you are human.');
      return;
    }

    const trimmedEmail = email.trim();
    const profileCheck = validateProfileForm({
      fullName,
      whatsapp,
      company: '',
      linkedinUrl: '',
      note: '',
    });

    if (!profileCheck.valid) {
      setError(profileCheck.error);
      return;
    }
    if (!EMAIL_REGEX.test(trimmedEmail) || trimmedEmail.length > VALIDATION_LIMITS.emailMax) {
      setError('Enter a valid email address.');
      emailInputRef.current?.focus();
      return;
    }
    if (password.length < VALIDATION_LIMITS.passwordMin) {
      setError(`Choose a password with at least ${VALIDATION_LIMITS.passwordMin} characters.`);
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsSubmitting(true);
    onAuthActionStart?.();

    try {
      const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
      savePendingProfileDraft(credential.user.uid, profileCheck.data);
      await updateProfile(credential.user, {
        displayName: profileCheck.data.fullName,
      });
      await sendEmailVerification(credential.user);
      if (isMountedRef.current) {
        setPassword('');
      }
    } catch (authError) {
      if (isMountedRef.current) {
        setHumanVerified(false);
        setSliderResetCount((c) => c + 1);
        setError(mapFirebaseAuthError(authError, 'signup'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handlePasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setError('Enter the email address linked to your account.');
      emailInputRef.current?.focus();
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsSubmitting(true);

    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      if (isMountedRef.current) {
        setStatusMessage('Password reset link sent. Check your inbox and spam folder.');
      }
    } catch (authError) {
      if (isMountedRef.current) {
        setError(mapFirebaseAuthError(authError, 'reset'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const trialTabLabel = autoTrialDays > 0 ? `Free Trial (${autoTrialDays}d)` : 'Register';
  const signupButtonLabel =
    autoTrialDays > 0 ? `Start ${autoTrialDays}-day free trial` : 'Register for access';

  return (
    <section
      aria-label="Workstation sign in"
      className="w-full rounded-[15px] bg-white border border-slate-200/90 shadow-[0_14px_38px_-16px_rgba(19,27,46,0.12),0_2px_8px_rgba(19,27,46,0.03)] p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15.5px] font-semibold tracking-[-0.012em] text-[#131b2e]">
            {mode === 'signin'
              ? 'Workstation sign in'
              : mode === 'signup'
                ? autoTrialDays > 0
                  ? `Start your ${autoTrialDays}-day free trial`
                  : 'Create your account'
                : 'Reset password'}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            {mode === 'signin'
              ? 'Sign in with your email and password.'
              : mode === 'signup'
                ? autoTrialDays > 0
                  ? `Instant ${autoTrialDays}-day trial after email check, then admin verification.`
                  : 'Register with your email and WhatsApp number.'
                : 'We will email you a link to set a new password.'}
          </p>
        </div>
        <Lock className="w-[16px] h-[16px] text-slate-400 stroke-[1.75] mt-0.5 shrink-0" aria-hidden="true" />
      </div>

      {mode !== 'reset' && (
        <div
          role="tablist"
          aria-label="Account mode"
          className="mt-4 grid grid-cols-2 rounded-[10px] bg-slate-100/90 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => switchMode('signin')}
            className={`h-[32px] rounded-[7px] text-[12.5px] font-semibold transition cursor-pointer ${
              mode === 'signin'
                ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                : 'text-slate-600 hover:text-[#131b2e]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => switchMode('signup')}
            className={`h-[32px] rounded-[7px] text-[12.5px] font-semibold transition cursor-pointer ${
              mode === 'signup'
                ? 'bg-white text-[#131b2e] shadow-[0_1px_2px_rgba(19,27,46,0.08)]'
                : 'text-slate-600 hover:text-[#131b2e]'
            }`}
          >
            {trialTabLabel}
          </button>
        </div>
      )}

      {logoutNotice && !error && !statusMessage && (
        <p
          role="status"
          className="mt-3.5 rounded-[8px] border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-600 inline-flex w-full items-center gap-1.5"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{logoutNotice}</span>
        </p>
      )}

      {statusMessage && (
        <p
          role="status"
          className="mt-3.5 rounded-[8px] border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[12px] font-medium text-emerald-800 inline-flex w-full items-start gap-1.5"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusMessage}</span>
        </p>
      )}

      {mode === 'signin' && (
        <form onSubmit={handleSignIn} noValidate className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="signin-email"
              className="block text-[12px] font-medium text-slate-600 mb-1"
            >
              Email
            </label>
            <div className="h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2.5 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Mail className="w-[15px] h-[15px] text-slate-400 stroke-[1.8] shrink-0" aria-hidden="true" />
              <input
                ref={emailInputRef}
                id="signin-email"
                name="email"
                type="email"
                autoComplete="email"
                maxLength={VALIDATION_LIMITS.emailMax}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFeedback();
                }}
                placeholder="you@company.com"
                className="w-full bg-transparent text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="signin-password"
                className="block text-[12px] font-medium text-slate-600"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => switchMode('reset')}
                className="text-[11.5px] font-medium text-[#2859c5] hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <div className="h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Lock className="w-[15px] h-[15px] text-slate-400 stroke-[1.8] shrink-0" aria-hidden="true" />
              <input
                id="signin-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  clearFeedback();
                }}
                placeholder="Enter your password"
                className="w-full bg-transparent text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0 p-0.5"
              >
                {showPassword ? (
                  <EyeOff className="w-[15px] h-[15px]" aria-hidden="true" />
                ) : (
                  <Eye className="w-[15px] h-[15px]" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="inline-flex items-start gap-1.5 text-[12.5px] font-medium text-red-600 leading-snug"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-[41px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] active:scale-[0.99] disabled:opacity-70 text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.28)] transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5] focus-visible:ring-offset-2"
          >
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>

          <div className="flex items-center gap-2.5 pt-0.5">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-[11px] font-medium text-slate-400">or</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleGoogleSignIn()}
            className="w-full h-[40px] rounded-[9px] border border-slate-300/90 bg-white hover:bg-slate-50 active:scale-[0.99] disabled:opacity-70 text-[#131b2e] text-[13px] font-semibold transition cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5]/40"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>
        </form>
      )}

      {mode === 'signup' && (
        <form onSubmit={handleSignUp} noValidate className="mt-4 space-y-2.5 relative">
          {/* Anti-bot honeypot field hidden off-screen */}
          <div aria-hidden="true" className="absolute -left-[9999px] opacity-0 pointer-events-none">
            <label htmlFor="signup-company-fax">Company Fax</label>
            <input
              id="signup-company-fax"
              name="company_fax"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(event) => setHoneypot(event.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="signup-name"
                className="block text-[11.5px] font-medium text-slate-600 mb-1"
              >
                Full name
              </label>
              <div className="h-[38px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-2.5 flex items-center gap-2 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
                <User className="w-[14px] h-[14px] text-slate-400 shrink-0" aria-hidden="true" />
                <input
                  ref={nameInputRef}
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  maxLength={VALIDATION_LIMITS.fullNameMax}
                  value={fullName}
                  onChange={(event) => {
                    setFullName(event.target.value);
                    clearFeedback();
                  }}
                  placeholder="Your name"
                  className="w-full min-w-0 bg-transparent text-[13px] text-[#131b2e] placeholder:text-slate-400 outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="signup-whatsapp"
                className="block text-[11.5px] font-medium text-slate-600 mb-1"
              >
                WhatsApp number
              </label>
              <div className="h-[38px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-2.5 flex items-center gap-2 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
                <Phone className="w-[14px] h-[14px] text-slate-400 shrink-0" aria-hidden="true" />
                <input
                  id="signup-whatsapp"
                  type="tel"
                  autoComplete="tel"
                  maxLength={VALIDATION_LIMITS.whatsappMax}
                  value={whatsapp}
                  onChange={(event) => {
                    setWhatsapp(event.target.value);
                    clearFeedback();
                  }}
                  placeholder="+91 98765 43210"
                  className="w-full min-w-0 bg-transparent text-[13px] text-[#131b2e] placeholder:text-slate-400 outline-none"
                />
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="block text-[11.5px] font-medium text-slate-600 mb-1"
            >
              Email
            </label>
            <div className="h-[38px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Mail className="w-[14px] h-[14px] text-slate-400 shrink-0" aria-hidden="true" />
              <input
                ref={emailInputRef}
                id="signup-email"
                type="email"
                autoComplete="email"
                maxLength={VALIDATION_LIMITS.emailMax}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFeedback();
                }}
                placeholder="you@company.com"
                className="w-full bg-transparent text-[13px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="block text-[11.5px] font-medium text-slate-600 mb-1"
            >
              Create password
            </label>
            <div className="h-[38px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Lock className="w-[14px] h-[14px] text-slate-400 shrink-0" aria-hidden="true" />
              <input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  clearFeedback();
                }}
                placeholder="At least 6 characters"
                className="w-full bg-transparent text-[13px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0 p-0.5"
              >
                {showPassword ? (
                  <EyeOff className="w-[14px] h-[14px]" aria-hidden="true" />
                ) : (
                  <Eye className="w-[14px] h-[14px]" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="pt-0.5">
            <HumanSliderChallenge
              verified={humanVerified}
              resetSignal={sliderResetCount}
              onVerifyChange={(next) => {
                setHumanVerified(next);
                if (next && error) setError(null);
              }}
            />
          </div>

          {error && (
            <p
              role="alert"
              className="inline-flex items-start gap-1.5 text-[12px] font-medium text-red-600 leading-snug pt-0.5"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !humanVerified}
            className="mt-1 w-full h-[40px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] active:scale-[0.99] disabled:opacity-55 disabled:cursor-not-allowed text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.28)] transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5] focus-visible:ring-offset-2"
          >
            {isSubmitting ? 'Creating account…' : signupButtonLabel}
          </button>
        </form>
      )}

      {mode === 'reset' && (
        <form onSubmit={handlePasswordReset} noValidate className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="reset-email"
              className="block text-[12px] font-medium text-slate-600 mb-1"
            >
              Email
            </label>
            <div className="h-[40px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2.5 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <Mail className="w-[15px] h-[15px] text-slate-400 stroke-[1.8] shrink-0" aria-hidden="true" />
              <input
                ref={emailInputRef}
                id="reset-email"
                type="email"
                autoComplete="email"
                maxLength={VALIDATION_LIMITS.emailMax}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFeedback();
                }}
                placeholder="you@company.com"
                className="w-full bg-transparent text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="inline-flex items-start gap-1.5 text-[12.5px] font-medium text-red-600 leading-snug"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-[40px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] disabled:opacity-70 text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.28)] transition cursor-pointer"
          >
            {isSubmitting ? 'Sending link…' : 'Send reset link'}
          </button>

          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="w-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-slate-600 hover:text-[#131b2e] py-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to sign in</span>
          </button>
        </form>
      )}
    </section>
  );
}
