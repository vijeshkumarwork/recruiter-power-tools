import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { AlertCircle, Lock, LogOut } from 'lucide-react';
import { verifyUnlockPin } from '../hooks/useInactivityGuard';

const UNLOCK_PIN_LENGTH = 4;
const ERROR_TEXT = 'Contact Vijesh';

interface LockScreenOverlayProps {
  username: string;
  onUnlock: () => void;
  onLogout: () => void;
}

export function LockScreenOverlay({ username, onUnlock, onLogout }: LockScreenOverlayProps) {
  const [digits, setDigits] = useState<string[]>(Array(UNLOCK_PIN_LENGTH).fill(''));
  const [error, setError] = useState<string | null>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRefs.current[0]?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, []);

  const attemptUnlock = (candidate: string) => {
    if (candidate.length < UNLOCK_PIN_LENGTH) {
      setError(ERROR_TEXT);
      const firstEmpty = digits.findIndex((d) => !d);
      inputRefs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus();
      return;
    }

    if (verifyUnlockPin(candidate)) {
      setDigits(Array(UNLOCK_PIN_LENGTH).fill(''));
      setError(null);
      onUnlock();
      return;
    }

    setDigits(Array(UNLOCK_PIN_LENGTH).fill(''));
    setError(ERROR_TEXT);
    window.setTimeout(() => inputRefs.current[0]?.focus(), 0);
  };

  const handleChange = (index: number, rawValue: string) => {
    const numeric = rawValue.replace(/\D/g, '');
    if (error) setError(null);

    if (!numeric) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    const next = [...digits];
    const chars = numeric.slice(0, UNLOCK_PIN_LENGTH - index).split('');
    chars.forEach((char, offset) => {
      next[index + offset] = char;
    });
    setDigits(next);

    const nextFocus = Math.min(index + chars.length, UNLOCK_PIN_LENGTH - 1);
    inputRefs.current[nextFocus]?.focus();
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
        if (error) setError(null);
      } else if (index > 0) {
        event.preventDefault();
        const next = [...digits];
        next[index - 1] = '';
        setDigits(next);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < UNLOCK_PIN_LENGTH - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, UNLOCK_PIN_LENGTH);
    if (!pasted) return;
    event.preventDefault();
    const next = Array(UNLOCK_PIN_LENGTH).fill('');
    pasted.split('').forEach((char, idx) => {
      next[idx] = char;
    });
    setDigits(next);
    setError(null);
    inputRefs.current[Math.min(pasted.length, UNLOCK_PIN_LENGTH - 1)]?.focus();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    attemptUnlock(digits.join(''));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-screen-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-[#0f2650]/42 backdrop-blur-xl"
    >
      <div className="w-full max-w-[356px] rounded-[18px] bg-white/95 border border-white/80 shadow-[0_32px_80px_-20px_rgba(10,25,58,0.45)] p-6 sm:p-7 text-center">
        <div className="mx-auto w-12 h-12 rounded-full bg-[#e8f0fe] text-[#2859c5] flex items-center justify-center">
          <Lock className="w-5 h-5 stroke-[1.9]" aria-hidden="true" />
        </div>

        <h2
          id="lock-screen-title"
          className="mt-4 text-[19px] font-bold tracking-[-0.02em] text-[#131b2e]"
        >
          Screen locked
        </h2>
        <p className="mt-1 text-[13px] text-slate-500">
          {username} <span aria-hidden="true">·</span> Enter your 4-digit PIN to resume
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-6">
          <fieldset>
            <legend className="sr-only">4-digit unlock PIN</legend>
            <div className="grid grid-cols-4 gap-2.5">
              {digits.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={1}
                  aria-label={`Unlock PIN digit ${index + 1}`}
                  value={digit}
                  onChange={(event) => handleChange(index, event.target.value)}
                  onKeyDown={(event) => handleKeyDown(index, event)}
                  onPaste={handlePaste}
                  className="h-[48px] w-full rounded-[10px] border border-slate-300/90 bg-[#fcfdff] text-center text-[19px] font-semibold tabular-nums text-[#131b2e] outline-none transition focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/15"
                />
              ))}
            </div>
          </fieldset>

          {error && (
            <p
              role="alert"
              className="mt-3.5 inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-red-600"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            type="submit"
            className="mt-5 w-full h-[42px] rounded-[10px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] active:scale-[0.99] text-white text-[14px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.28)] transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5] focus-visible:ring-offset-2"
          >
            Unlock
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="mt-2.5 w-full h-[38px] rounded-[10px] border border-slate-200 hover:bg-slate-50 text-slate-600 text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </form>
      </div>
    </div>
  );
}
