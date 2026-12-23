export type ToolType =
  | 'empty'
  | 'webhook'
  | 'resume'
  | 'ai'
  | 'sheets'
  | 'gmail'
  | 'outlook'
  | 'whatsapp'
  | 'storage'
  | 'sms'
  | 'linkedin'
  | 'calendar'
  | 'android';

export interface ToolMeta {
  key: ToolType;
  label: string;
  defaultName: string;
  borderColor: string;
  softBg: string;
  accentText: string;
}

export const TOOL_CATALOG: ToolMeta[] = [
  {
    key: 'empty',
    label: 'Empty Box',
    defaultName: 'Empty Node',
    borderColor: '#CBD5E1',
    softBg: '#F8FAFC',
    accentText: '#475569',
  },
  {
    key: 'webhook',
    label: 'Webhook',
    defaultName: 'Webhook',
    borderColor: '#F97316',
    softBg: '#FFF7ED',
    accentText: '#C2410C',
  },
  {
    key: 'resume',
    label: 'Resume',
    defaultName: 'Resume',
    borderColor: '#F97316',
    softBg: '#FFF7ED',
    accentText: '#C2410C',
  },
  {
    key: 'ai',
    label: 'AI',
    defaultName: 'AI Match',
    borderColor: '#6366F1',
    softBg: '#EEF2FF',
    accentText: '#4338CA',
  },
  {
    key: 'sheets',
    label: 'Google Sheets',
    defaultName: 'Google Sheets',
    borderColor: '#4ADE80',
    softBg: '#F0FDF4',
    accentText: '#15803D',
  },
  {
    key: 'gmail',
    label: 'Gmail',
    defaultName: 'Gmail',
    borderColor: '#F87171',
    softBg: '#FEF2F2',
    accentText: '#B91C1C',
  },
  {
    key: 'outlook',
    label: 'Outlook',
    defaultName: 'Outlook',
    borderColor: '#38BDF8',
    softBg: '#F0F9FF',
    accentText: '#0369A1',
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    defaultName: 'WhatsApp',
    borderColor: '#4ADE80',
    softBg: '#F0FDF4',
    accentText: '#15803D',
  },
  {
    key: 'storage',
    label: 'Storage',
    defaultName: 'Storage',
    borderColor: '#2DD4BF',
    softBg: '#F0FDFA',
    accentText: '#0F766E',
  },
  {
    key: 'sms',
    label: 'SMS',
    defaultName: 'SMS',
    borderColor: '#60A5FA',
    softBg: '#EFF6FF',
    accentText: '#1D4ED8',
  },
  {
    key: 'linkedin',
    label: 'LinkedIn',
    defaultName: 'LinkedIn',
    borderColor: '#3B82F6',
    softBg: '#EFF6FF',
    accentText: '#1D4ED8',
  },
  {
    key: 'calendar',
    label: 'Calendar',
    defaultName: 'Interview',
    borderColor: '#FBBF24',
    softBg: '#FFFBEB',
    accentText: '#B45309',
  },
  {
    key: 'android',
    label: 'Powertools App',
    defaultName: 'Powertools App',
    borderColor: '#10B981',
    softBg: '#ECFDF5',
    accentText: '#047857',
  },
];

export function getToolMeta(tool: ToolType): ToolMeta {
  return TOOL_CATALOG.find((t) => t.key === tool) ?? TOOL_CATALOG[0];
}

export function ToolGraphic({ tool, size = 58 }: { tool: ToolType; size?: number }) {
  switch (tool) {
    case 'empty':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M32 18v28M18 32h28"
            stroke="#94A3B8"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'webhook':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M27.5 18.5a8 8 0 1 1 9 0L44 33"
            stroke="#EE6C5B"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M22.5 34.5 30 20"
            stroke="#EE6C5B"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M41 44H24"
            stroke="#3B4F63"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M31 24.5 40 39"
            stroke="#3B4F63"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <circle cx="32" cy="14" r="6" fill="#FFFFFF" stroke="#EE6C5B" strokeWidth="4.5" />
          <circle cx="17" cy="44" r="7" fill="#FFFFFF" stroke="#EE6C5B" strokeWidth="4.5" />
          <circle cx="47" cy="44" r="7" fill="#FFFFFF" stroke="#3B4F63" strokeWidth="4.5" />
        </svg>
      );

    case 'resume':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="14" y="8" width="36" height="48" rx="6" fill="#FFF7ED" stroke="#EA580C" strokeWidth="3.5" />
          <circle cx="26" cy="22" r="5" fill="#F97316" />
          <rect x="34" y="19" width="10" height="3" rx="1.5" fill="#FB923C" />
          <rect x="34" y="24" width="7" height="2.5" rx="1.25" fill="#FDBA74" />
          <rect x="20" y="34" width="24" height="3.2" rx="1.6" fill="#F97316" />
          <rect x="20" y="41" width="20" height="3.2" rx="1.6" fill="#FB923C" />
          <rect x="20" y="48" width="14" height="3.2" rx="1.6" fill="#FDBA74" />
        </svg>
      );

    case 'ai':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M32 8 37.8 25.2 55 31 37.8 36.8 32 54 26.2 36.8 9 31 26.2 25.2 32 8Z"
            fill="#6366F1"
          />
          <path
            d="M49 11 51.2 17.8 58 20 51.2 22.2 49 29 46.8 22.2 40 20 46.8 17.8 49 11Z"
            fill="#A5B4FC"
          />
          <circle cx="32" cy="31" r="4.5" fill="#EEF2FF" />
        </svg>
      );

    case 'sheets':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M15 8h23l13 13v33a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z"
            fill="#0F9D58"
          />
          <path d="M38 8l13 13H41a3 3 0 0 1-3-3V8Z" fill="#87CEAC" />
          <rect x="19" y="30" width="24" height="17" rx="1.5" fill="none" stroke="#FFFFFF" strokeWidth="3.2" />
          <line x1="19" y1="38.5" x2="43" y2="38.5" stroke="#FFFFFF" strokeWidth="3.2" />
          <line x1="31" y1="30" x2="31" y2="47" stroke="#FFFFFF" strokeWidth="3.2" />
        </svg>
      );

    case 'gmail':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="7" y="14" width="50" height="36" rx="5" fill="#F1F5F9" />
          <path d="M7 19a5 5 0 0 1 5-5h40a5 5 0 0 1 5 5v2L32 38 7 21v-2Z" fill="#FFFFFF" />
          <path
            d="M11 49V21l21 15 21-15v28"
            fill="none"
            stroke="#EA4335"
            strokeWidth="7.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M7 18.5a4.5 4.5 0 0 1 7.2-3.6L32 28.5 49.8 14.9A4.5 4.5 0 0 1 57 18.5V45a5 5 0 0 1-5 5H47V26L32 37.5 17 26v24h-5a5 5 0 0 1-5-5V18.5Z" fill="#DC2626" opacity="0.12" />
        </svg>
      );

    case 'outlook':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="26" y="16" width="31" height="32" rx="4" fill="#28A8EA" />
          <path d="M26 21l15.5 11L57 21" stroke="#E0F2FE" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="7" y="13" width="28" height="38" rx="5" fill="#0078D4" />
          <circle cx="21" cy="32" r="8.5" stroke="#FFFFFF" strokeWidth="4.2" fill="none" />
        </svg>
      );

    case 'whatsapp':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M32 9C19.3 9 9 19.1 9 31.6c0 4.5 1.3 8.8 3.6 12.4L9.5 55l11.5-3a23.3 23.3 0 0 0 11 2.7c12.7 0 23-10.1 23-22.6S44.7 9 32 9Z"
            fill="#25D366"
          />
          <path
            d="M25.6 21.8c-.5-1.1-1-1.1-1.6-1.1h-1.3c-.5 0-1.2.2-1.8.8s-2.3 2.2-2.3 5.4 2.3 6.3 2.7 6.8c.3.5 4.5 7.2 11.2 9.8 5.5 2.2 6.7 1.7 7.9 1.6s3.8-1.5 4.3-3 .5-2.7.4-3-.5-.4-1.1-.8l-3.9-1.9c-.6-.2-1-.3-1.4.3l-1.9 2.3c-.3.4-.7.4-1.3.1-1.8-.9-3.9-1.9-5.8-3.8-1.5-1.5-2.5-3.2-2.9-3.9-.3-.6 0-.9.3-1.2l1.2-1.4c.3-.4.4-.7.6-1.1.2-.4.1-.8-.1-1.1l-1.8-4.2Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'storage':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M8 20a5 5 0 0 1 5-5h12l5 6h21a5 5 0 0 1 5 5v22a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V20Z"
            fill="#0D9488"
          />
          <rect x="8" y="25" width="48" height="28" rx="5" fill="#14B8A6" />
          <rect x="20" y="36" width="24" height="4" rx="2" fill="#CCFBF1" />
        </svg>
      );

    case 'sms':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M10 18a6 6 0 0 1 6-6h32a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6H25l-11 8v-8h-0a4 4 0 0 1-4-4V18Z"
            fill="#2563EB"
          />
          <circle cx="22" cy="29" r="3.5" fill="#FFFFFF" />
          <circle cx="32" cy="29" r="3.5" fill="#FFFFFF" />
          <circle cx="42" cy="29" r="3.5" fill="#FFFFFF" />
        </svg>
      );

    case 'linkedin':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="9" y="9" width="46" height="46" rx="9" fill="#0A66C2" />
          <circle cx="22" cy="22" r="3.5" fill="#FFFFFF" />
          <rect x="19" y="29" width="6" height="17" rx="1.5" fill="#FFFFFF" />
          <path
            d="M31 29h5.6v2.5c1.1-1.7 3.1-3 6-3 5.1 0 7.4 3.2 7.4 8.3V46h-6v-8.1c0-2.4-.9-4.1-3.2-4.1-2.2 0-3.8 1.5-3.8 4.2V46h-6V29Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'calendar':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="10" y="14" width="44" height="40" rx="6" fill="#FFFFFF" stroke="#D97706" strokeWidth="3.5" />
          <path d="M10 25h44" stroke="#D97706" strokeWidth="3.5" />
          <path d="M10 20a6 6 0 0 1 6-6h32a6 6 0 0 1 6 6v5H10v-5Z" fill="#F59E0B" />
          <rect x="21" y="9" width="4" height="9" rx="2" fill="#B45309" />
          <rect x="39" y="9" width="4" height="9" rx="2" fill="#B45309" />
          <rect x="19" y="33" width="7" height="7" rx="1.5" fill="#FDE68A" />
          <rect x="29" y="33" width="7" height="7" rx="1.5" fill="#F59E0B" />
          <rect x="39" y="33" width="7" height="7" rx="1.5" fill="#FDE68A" />
          <rect x="19" y="43" width="7" height="5" rx="1.5" fill="#FEF3C7" />
        </svg>
      );

    case 'android':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="15" y="7" width="34" height="50" rx="7" fill="#059669" />
          <rect x="20" y="14" width="24" height="33" rx="3" fill="#ECFDF5" />
          <circle cx="32" cy="52" r="2.2" fill="#A7F3D0" />
          <path d="M26 24.5a6 6 0 0 1 12 0v3.5l2 2.5H24l2-2.5v-3.5Z" fill="#10B981" />
          <circle cx="32" cy="32.5" r="1.7" fill="#059669" />
          <rect x="24" y="37" width="16" height="2.6" rx="1.3" fill="#6EE7B7" />
          <rect x="26" y="41.5" width="12" height="2.6" rx="1.3" fill="#34D399" />
        </svg>
      );
  }
}
