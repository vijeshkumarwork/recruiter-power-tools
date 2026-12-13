import { useState } from 'react';
import { ChevronDown, ChevronUp, QrCode, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface WhatsAppJoinButtonProps {
  url: string;
  label: string;
  variant?: 'solid' | 'subtle';
  showQrToggle?: boolean;
  className?: string;
}

interface WhatsAppConnectPanelProps {
  url: string;
  buttonLabel: string;
  helperText?: string;
  variant?: 'solid' | 'subtle';
}

function QrScanSteps({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={
        compact
          ? 'rounded-[8px] border border-slate-200/80 bg-white px-3 py-2.5 text-left'
          : 'min-w-0 text-left'
      }
    >
      <p className="text-[12px] font-semibold text-[#131b2e]">
        How to scan with your phone
      </p>
      <ol className="mt-1 space-y-1 text-[11.5px] leading-[1.45] text-slate-600 list-decimal pl-4">
        <li>
          Open your phone&apos;s <span className="font-semibold text-[#131b2e]">regular Camera app</span> (or <span className="font-semibold text-[#131b2e]">Google Lens</span> on Android).
        </li>
        <li>
          Point at this QR code and <span className="font-semibold text-[#131b2e]">tap the WhatsApp link</span> pop-up to open the chat.
        </li>
      </ol>
      <p className="mt-1.5 text-[11px] leading-[1.4] text-slate-500">
        Do not use WhatsApp&apos;s <span className="font-medium text-slate-700">Linked Devices</span> scanner—that only works for WhatsApp Web login.
      </p>
    </div>
  );
}

export function WhatsAppGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.52 3.48A11.82 11.82 0 0 0 12.06 0C5.5 0 .16 5.33.16 11.9c0 2.1.55 4.14 1.6 5.95L0 24l6.33-1.66a11.86 11.86 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42Zm-8.45 18.31h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.86 9.86 0 0 1-1.51-5.25c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.47-4.45 9.9-9.89 9.9Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.65.08-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.18-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
    </svg>
  );
}

function isSafeWhatsAppActionUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (
      parsed.hostname === 'chat.whatsapp.com' ||
      parsed.hostname === 'wa.me' ||
      (parsed.hostname === 'whatsapp.com' && parsed.pathname.startsWith('/channel/'))
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function WhatsAppJoinButton({
  url,
  label,
  variant = 'solid',
  showQrToggle = false,
  className = '',
}: WhatsAppJoinButtonProps) {
  const [qrOpen, setQrOpen] = useState(false);
  const safeUrl = isSafeWhatsAppActionUrl(url);
  if (!safeUrl) return null;

  const baseStyles =
    'inline-flex items-center justify-center gap-2 rounded-[9px] px-4 py-2.5 text-[13.5px] font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d] focus-visible:ring-offset-2';

  const variantStyles =
    variant === 'solid'
      ? 'bg-[#16a34a] hover:bg-[#15803d] text-white shadow-[0_6px_16px_rgba(22,163,74,0.22)]'
      : 'bg-[#f0fdf4] hover:bg-[#dcfce7] text-[#166534] border border-[#bbf7d0]';

  if (!showQrToggle) {
    return (
      <a
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`${baseStyles} ${variantStyles} ${className}`}
      >
        <WhatsAppGlyph className="w-[16px] h-[16px] shrink-0" />
        <span className="truncate">{label}</span>
      </a>
    );
  }

  return (
    <div className={className}>
      <div className="flex items-stretch gap-2">
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`${baseStyles} ${variantStyles} flex-1 min-w-0`}
        >
          <WhatsAppGlyph className="w-[16px] h-[16px] shrink-0" />
          <span className="truncate">{label}</span>
        </a>

        <button
          type="button"
          aria-expanded={qrOpen}
          aria-label={qrOpen ? 'Hide WhatsApp QR code' : 'Show WhatsApp QR code for mobile'}
          title="Scan with phone camera"
          onClick={() => setQrOpen((prev) => !prev)}
          className="inline-flex items-center justify-center gap-1.5 rounded-[9px] border border-[#bbf7d0] bg-[#f0fdf4] hover:bg-[#dcfce7] px-3 text-[12.5px] font-semibold text-[#166534] transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d] focus-visible:ring-offset-2"
        >
          {qrOpen ? (
            <X className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>QR</span>
        </button>
      </div>

      {qrOpen ? (
        <div className="mt-2.5 rounded-[11px] border border-slate-200/90 bg-white p-3.5 flex items-start gap-3.5 shadow-[0_8px_22px_-12px_rgba(19,27,46,0.12)]">
          <div className="rounded-[8px] border border-slate-100 bg-white p-1.5 shrink-0">
            <QRCodeSVG value={safeUrl} size={92} level="M" bgColor="#ffffff" fgColor="#131b2e" />
          </div>
          <QrScanSteps />
        </div>
      ) : (
        <p className="mt-1.5 text-[11.5px] text-slate-500 px-0.5">
          Link opens WhatsApp Web on PC, or tap <span className="font-medium text-slate-700">QR</span> to scan with your phone&apos;s Camera app.
        </p>
      )}
    </div>
  );
}

export function WhatsAppConnectPanel({
  url,
  buttonLabel,
  helperText,
  variant = 'solid',
}: WhatsAppConnectPanelProps) {
  const [guideOpen, setGuideOpen] = useState(false);
  const safeUrl = isSafeWhatsAppActionUrl(url);
  if (!safeUrl) return null;

  const buttonStyles =
    variant === 'solid'
      ? 'bg-[#16a34a] hover:bg-[#15803d] text-white shadow-[0_6px_16px_rgba(22,163,74,0.22)]'
      : 'bg-[#f0fdf4] hover:bg-[#dcfce7] text-[#166534] border border-[#bbf7d0]';

  return (
    <div className="rounded-[12px] border border-slate-200/90 bg-slate-50/75 p-3.5 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
        <div className="flex-1 min-w-0 text-left">
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`w-full inline-flex items-center justify-center gap-2 rounded-[9px] px-4 py-2.5 text-[13.5px] font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d] focus-visible:ring-offset-2 ${buttonStyles}`}
          >
            <WhatsAppGlyph className="w-[16px] h-[16px] shrink-0" />
            <span className="truncate">{buttonLabel}</span>
          </a>
          <p className="mt-2 text-[11.5px] leading-[1.45] text-slate-500">
            {helperText || 'On PC, this button uses WhatsApp Web—or scan the QR with your regular phone Camera app.'}
          </p>
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((prev) => !prev)}
            className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#166534] hover:text-[#15803d] cursor-pointer"
          >
            <span>How to scan QR</span>
            {guideOpen ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex sm:flex-col items-center gap-2.5 sm:gap-1 shrink-0 pt-2 sm:pt-0 sm:pl-3 border-t sm:border-t-0 sm:border-l border-slate-200/80">
          <div className="rounded-[8px] border border-slate-200/80 bg-white p-1.5">
            <QRCodeSVG value={safeUrl} size={82} level="M" bgColor="#ffffff" fgColor="#131b2e" />
          </div>
          <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
            Phone Camera
          </span>
        </div>
      </div>

      {guideOpen && <QrScanSteps compact />}
    </div>
  );
}
