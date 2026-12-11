import { useCallback, useEffect, useRef, useState } from 'react';

export const LOCK_AFTER_MS = 15 * 60 * 1000;
export const LOGOUT_AFTER_MS = 60 * 60 * 1000;

const LAST_ACTIVITY_KEY = 'rp_last_activity_at';
const LOCKED_STATE_KEY = 'rp_workstation_locked';
const CHECK_INTERVAL_MS = 5000;
const ACTIVITY_THROTTLE_MS = 1000;

const OFFSET_MINUTES = 330;
const MINUTES_PER_DAY = 1440;
const WINDOW_MINUTES = 30;

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'mousemove',
  'mousedown',
  'keydown',
  'scroll',
  'touchstart',
  'pointerdown',
];

function circularMinuteDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, MINUTES_PER_DAY - diff);
}

export function verifyUnlockPin(rawPin: string, now: Date = new Date()): boolean {
  if (!/^\d{4}$/.test(rawPin)) return false;

  const hours = Number(rawPin.slice(0, 2));
  const minutes = Number(rawPin.slice(2, 4));
  if (minutes < 0 || minutes > 59) return false;

  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const referenceMinutes = (utcMinutes + OFFSET_MINUTES) % MINUTES_PER_DAY;

  const candidates: number[] = [];

  if (hours >= 0 && hours <= 23) {
    candidates.push(hours * 60 + minutes);
  }
  if (hours >= 1 && hours <= 12) {
    const baseHour = hours % 12;
    candidates.push(baseHour * 60 + minutes);
    candidates.push((baseHour + 12) * 60 + minutes);
  }

  return candidates.some(
    (candidate) => circularMinuteDistance(candidate, referenceMinutes) <= WINDOW_MINUTES,
  );
}

function readLastActivity(): number {
  try {
    const raw = window.sessionStorage.getItem(LAST_ACTIVITY_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  } catch {
    // Ignore storage read restrictions
  }
  return Date.now();
}

function writeLastActivity(timestamp: number): void {
  try {
    window.sessionStorage.setItem(LAST_ACTIVITY_KEY, String(timestamp));
  } catch {
    // Ignore storage write restrictions
  }
}

function readLockedFlag(): boolean {
  try {
    return window.sessionStorage.getItem(LOCKED_STATE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeLockedFlag(locked: boolean): void {
  try {
    if (locked) {
      window.sessionStorage.setItem(LOCKED_STATE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(LOCKED_STATE_KEY);
    }
  } catch {
    // Ignore storage write restrictions
  }
}

export function resetSessionActivity(): void {
  writeLastActivity(Date.now());
  writeLockedFlag(false);
}

export function clearSessionGuardStorage(): void {
  try {
    window.sessionStorage.removeItem(LAST_ACTIVITY_KEY);
    window.sessionStorage.removeItem(LOCKED_STATE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

interface UseInactivityGuardOptions {
  enabled: boolean;
  onAutoLogout: () => void;
}

export function useInactivityGuard({ enabled, onAutoLogout }: UseInactivityGuardOptions) {
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    if (!enabled) return false;
    const elapsed = Date.now() - readLastActivity();
    if (elapsed >= LOGOUT_AFTER_MS) return false;
    return readLockedFlag() || elapsed >= LOCK_AFTER_MS;
  });

  const lockedRef = useRef(isLocked);
  const lastActivityRef = useRef<number>(readLastActivity());
  const onAutoLogoutRef = useRef(onAutoLogout);

  useEffect(() => {
    onAutoLogoutRef.current = onAutoLogout;
  }, [onAutoLogout]);

  const setLockedState = useCallback((next: boolean) => {
    lockedRef.current = next;
    writeLockedFlag(next);
    setIsLocked(next);
  }, []);

  const lockNow = useCallback(() => {
    if (!enabled) return;
    setLockedState(true);
  }, [enabled, setLockedState]);

  const unlockSession = useCallback(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    writeLastActivity(now);
    setLockedState(false);
  }, [setLockedState]);

  useEffect(() => {
    if (!enabled) {
      lockedRef.current = false;
      setIsLocked(false);
      return;
    }

    const storedLast = readLastActivity();
    lastActivityRef.current = storedLast;
    writeLastActivity(storedLast);

    const evaluateTimers = () => {
      const elapsed = Date.now() - lastActivityRef.current;
      if (elapsed >= LOGOUT_AFTER_MS) {
        clearSessionGuardStorage();
        lockedRef.current = false;
        setIsLocked(false);
        onAutoLogoutRef.current();
        return;
      }
      if (elapsed >= LOCK_AFTER_MS && !lockedRef.current) {
        setLockedState(true);
      }
    };

    evaluateTimers();

    const handleActivity = () => {
      if (lockedRef.current) return;
      const now = Date.now();
      if (now - lastActivityRef.current >= ACTIVITY_THROTTLE_MS) {
        lastActivityRef.current = now;
        writeLastActivity(now);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        evaluateTimers();
      }
    };

    ACTIVITY_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, handleActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    const intervalId = window.setInterval(evaluateTimers, CHECK_INTERVAL_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((eventName) => {
        window.removeEventListener(eventName, handleActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [enabled, setLockedState]);

  return { isLocked, lockNow, unlockSession };
}
