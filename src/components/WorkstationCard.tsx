import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { AlertCircle, CheckCircle2, Lock, User } from 'lucide-react';

const PIN_LENGTH = 6;
const AUTH_NAMESPACE = 'rp-v1';
const DEFAULT_ACCESS_DIGEST =
  'cb4afae3d51772963dc43c8a12c0b727df746fa1c1fe30e3a71549fa647a350e';
const ERROR_MESSAGE = 'Contact Vijesh';

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function fallbackSha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

async function computeDigest(loginCode: string, passcode: string): Promise<string> {
  const payload = `${AUTH_NAMESPACE}::${loginCode}::${passcode}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const buffer = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(buffer))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  return fallbackSha256Hex(payload);
}

interface WorkstationCardProps {
  focusSignal: number;
  signedOutNotice: boolean;
  onClearNotice: () => void;
  onLoginSuccess: (username: string) => void;
}

export function WorkstationCard({
  focusSignal,
  signedOutNotice,
  onClearNotice,
  onLoginSuccess,
}: WorkstationCardProps) {
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState<string[]>(Array(PIN_LENGTH).fill(''));
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const idInputRef = useRef<HTMLInputElement>(null);
  const pinRefs = useRef<Array<HTMLInputElement | null>>([]);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (focusSignal > 0) {
      idInputRef.current?.focus();
    }
  }, [focusSignal]);

  const handlePinChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '');
    setError(null);
    if (signedOutNotice) onClearNotice();

    if (!digitsOnly) {
      const next = [...pin];
      next[index] = '';
      setPin(next);
      return;
    }

    const next = [...pin];
    const chars = digitsOnly.slice(0, PIN_LENGTH - index).split('');
    chars.forEach((char, offset) => {
      next[index + offset] = char;
    });
    setPin(next);

    const nextFocusIndex = Math.min(index + chars.length, PIN_LENGTH - 1);
    pinRefs.current[nextFocusIndex]?.focus();
  };

  const handlePinKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      if (pin[index]) {
        const next = [...pin];
        next[index] = '';
        setPin(next);
        setError(null);
      } else if (index > 0) {
        event.preventDefault();
        const next = [...pin];
        next[index - 1] = '';
        setPin(next);
        pinRefs.current[index - 1]?.focus();
      }
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      pinRefs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < PIN_LENGTH - 1) {
      event.preventDefault();
      pinRefs.current[index + 1]?.focus();
    }
  };

  const handlePinPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, PIN_LENGTH);
    if (!pasted) return;
    event.preventDefault();
    const next = Array(PIN_LENGTH).fill('');
    pasted.split('').forEach((digit, idx) => {
      next[idx] = digit;
    });
    setPin(next);
    setError(null);
    const focusIndex = Math.min(pasted.length, PIN_LENGTH - 1);
    pinRefs.current[focusIndex]?.focus();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedId = identifier.trim();

    if (!trimmedId) {
      setError(ERROR_MESSAGE);
      idInputRef.current?.focus();
      return;
    }

    const firstEmpty = pin.findIndex((digit) => !digit);
    if (firstEmpty !== -1) {
      setError(ERROR_MESSAGE);
      pinRefs.current[firstEmpty]?.focus();
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const expectedDigest = (import.meta.env.VITE_ACCESS_DIGEST || DEFAULT_ACCESS_DIGEST).trim();
      const submittedDigest = await computeDigest(trimmedId, pin.join(''));

      if (!isMountedRef.current) return;

      if (submittedDigest === expectedDigest) {
        setPin(Array(PIN_LENGTH).fill(''));
        onLoginSuccess(trimmedId);
      } else {
        setPin(Array(PIN_LENGTH).fill(''));
        setError(ERROR_MESSAGE);
        window.setTimeout(() => pinRefs.current[0]?.focus(), 0);
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <section
      aria-label="Workstation sign in"
      className="w-full rounded-[15px] bg-white border border-slate-200/90 shadow-[0_14px_38px_-16px_rgba(19,27,46,0.12),0_2px_8px_rgba(19,27,46,0.03)] p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15.5px] font-semibold tracking-[-0.012em] text-[#131b2e]">
            Workstation sign in
          </h2>
          <p className="mt-0.5 text-[12.5px] text-slate-500">
            Use your recruiter code and 6-digit PIN to continue.
          </p>
        </div>
        <Lock className="w-[16px] h-[16px] text-slate-400 stroke-[1.75] mt-0.5 shrink-0" aria-hidden="true" />
      </div>

      {signedOutNotice && !error && (
        <p
          role="status"
          className="mt-3.5 rounded-[8px] border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-600 inline-flex w-full items-center gap-1.5"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>You&apos;ve been logged out.</span>
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-4.5">
          <div>
            <label
              htmlFor="recruiter-identifier"
              className="block text-[12px] font-medium text-slate-600 mb-1.5"
            >
              Recruiter ID
            </label>
            <div className="h-[42px] rounded-[9px] border border-slate-300/90 bg-[#fcfdff] px-3 flex items-center gap-2.5 transition focus-within:bg-white focus-within:border-[#2859c5] focus-within:ring-3 focus-within:ring-[#2859c5]/12">
              <User className="w-[15px] h-[15px] text-slate-400 stroke-[1.8] shrink-0" aria-hidden="true" />
              <input
                ref={idInputRef}
                id="recruiter-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(event) => {
                  setIdentifier(event.target.value);
                  if (error) setError(null);
                  if (signedOutNotice) onClearNotice();
                }}
                placeholder="Enter your ID or email"
                className="w-full bg-transparent text-[13.5px] text-[#131b2e] placeholder:text-slate-400 outline-none"
              />
            </div>
          </div>

          <fieldset className="mt-3.5">
            <legend className="block text-[12px] font-medium text-slate-600 mb-1.5">
              Access PIN
            </legend>
            <div className="grid grid-cols-6 gap-2">
              {pin.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    pinRefs.current[index] = el;
                  }}
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  maxLength={1}
                  aria-label={`Password digit ${index + 1}`}
                  value={digit}
                  onChange={(event) => handlePinChange(index, event.target.value)}
                  onKeyDown={(event) => handlePinKeyDown(index, event)}
                  onPaste={handlePinPaste}
                  className="h-[42px] w-full min-w-0 rounded-[9px] border border-slate-300/90 bg-[#fcfdff] text-center text-[16px] font-semibold tabular-nums text-[#131b2e] outline-none transition focus:bg-white focus:border-[#2859c5] focus:ring-3 focus:ring-[#2859c5]/12"
                />
              ))}
            </div>
          </fieldset>

          {error && (
            <p
              role="alert"
              className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-red-600 leading-tight"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="mt-4 w-full h-[42px] rounded-[9px] bg-gradient-to-b from-[#2f66ec] to-[#2354d6] hover:from-[#265ce0] hover:to-[#1d49c2] active:scale-[0.99] disabled:opacity-70 text-white text-[14px] font-semibold shadow-[0_6px_16px_rgba(37,88,218,0.28)] transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2859c5] focus-visible:ring-offset-2"
          >
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
    </section>
  );
}
