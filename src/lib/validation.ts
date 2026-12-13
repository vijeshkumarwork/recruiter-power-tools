export const VALIDATION_LIMITS = {
  fullNameMin: 2,
  fullNameMax: 100,
  emailMin: 3,
  emailMax: 254,
  whatsappMax: 24,
  companyMax: 100,
  linkedinMax: 300,
  noteMax: 400,
  passwordMin: 6,
  defaultApprovalDaysMin: 1,
  defaultApprovalDaysMax: 365,
  autoTrialDaysMin: 0,
  autoTrialDaysMax: 15,
  approvalDaysMin: 1,
  approvalDaysMax: 3650,
  whatsappGroupUrlMax: 300,
  whatsappLabelMin: 2,
  whatsappLabelMax: 60,
} as const;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const WHATSAPP_REGEX = /^[0-9+\-\s()]*$/;
export const LINKEDIN_REGEX = /^(|https?:\/\/[^\s]+)$/;
export const WHATSAPP_GROUP_URL_REGEX =
  /^(|https:\/\/(chat\.whatsapp\.com|whatsapp\.com\/channel|wa\.me)\/[^\s]+)$/;

export interface ProfileFormInput {
  fullName: string;
  whatsapp: string;
  company: string;
  linkedinUrl: string;
  note: string;
}

export interface PortalSettingsInput {
  defaultApprovalDays: number;
  autoTrialDays: number;
  whatsappGroupUrl: string;
  whatsappButtonLabel: string;
}

export function normalizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function validateProfileForm(
  input: ProfileFormInput
): { valid: true; data: ProfileFormInput } | { valid: false; error: string } {
  const fullName = input.fullName.trim();
  const whatsapp = input.whatsapp.trim();
  const company = input.company.trim();
  const linkedinUrl = normalizeHttpUrl(input.linkedinUrl);
  const note = input.note.trim();

  if (
    fullName.length < VALIDATION_LIMITS.fullNameMin ||
    fullName.length > VALIDATION_LIMITS.fullNameMax
  ) {
    return {
      valid: false,
      error: `Enter your full name (${VALIDATION_LIMITS.fullNameMin}–${VALIDATION_LIMITS.fullNameMax} characters).`,
    };
  }

  if (
    whatsapp.length < 7 ||
    whatsapp.length > VALIDATION_LIMITS.whatsappMax ||
    !WHATSAPP_REGEX.test(whatsapp) ||
    whatsapp.replace(/\D/g, '').length < 7
  ) {
    return {
      valid: false,
      error: 'Enter your WhatsApp / mobile number with country code (at least 7 digits).',
    };
  }

  if (company.length > VALIDATION_LIMITS.companyMax) {
    return {
      valid: false,
      error: `Company or agency name must be ${VALIDATION_LIMITS.companyMax} characters or fewer.`,
    };
  }

  if (linkedinUrl.length > VALIDATION_LIMITS.linkedinMax || !LINKEDIN_REGEX.test(linkedinUrl)) {
    return {
      valid: false,
      error: 'LinkedIn profile must be a valid http:// or https:// link.',
    };
  }

  if (note.length > VALIDATION_LIMITS.noteMax) {
    return {
      valid: false,
      error: `Note must be ${VALIDATION_LIMITS.noteMax} characters or fewer.`,
    };
  }

  return {
    valid: true,
    data: { fullName, whatsapp, company, linkedinUrl, note },
  };
}

export function validatePortalSettingsForm(
  input: PortalSettingsInput
): { valid: true; data: PortalSettingsInput } | { valid: false; error: string } {
  const defaultApprovalDays = Math.trunc(Number(input.defaultApprovalDays));
  const autoTrialDays = Math.trunc(Number(input.autoTrialDays));
  const whatsappGroupUrl = input.whatsappGroupUrl.trim();
  const whatsappButtonLabel = input.whatsappButtonLabel.trim();

  if (
    !Number.isFinite(defaultApprovalDays) ||
    !Number.isInteger(defaultApprovalDays) ||
    defaultApprovalDays < VALIDATION_LIMITS.defaultApprovalDaysMin ||
    defaultApprovalDays > VALIDATION_LIMITS.defaultApprovalDaysMax
  ) {
    return {
      valid: false,
      error: `Admin approval duration must be between ${VALIDATION_LIMITS.defaultApprovalDaysMin} and ${VALIDATION_LIMITS.defaultApprovalDaysMax} days.`,
    };
  }

  if (
    !Number.isFinite(autoTrialDays) ||
    !Number.isInteger(autoTrialDays) ||
    autoTrialDays < VALIDATION_LIMITS.autoTrialDaysMin ||
    autoTrialDays > VALIDATION_LIMITS.autoTrialDaysMax
  ) {
    return {
      valid: false,
      error: `Automatic free trial must be between ${VALIDATION_LIMITS.autoTrialDaysMin} and ${VALIDATION_LIMITS.autoTrialDaysMax} days.`,
    };
  }

  if (
    whatsappGroupUrl.length > VALIDATION_LIMITS.whatsappGroupUrlMax ||
    !WHATSAPP_GROUP_URL_REGEX.test(whatsappGroupUrl)
  ) {
    return {
      valid: false,
      error:
        'Use a valid https:// WhatsApp link starting with chat.whatsapp.com/, whatsapp.com/channel/, or wa.me/.',
    };
  }

  if (
    whatsappButtonLabel.length < VALIDATION_LIMITS.whatsappLabelMin ||
    whatsappButtonLabel.length > VALIDATION_LIMITS.whatsappLabelMax
  ) {
    return {
      valid: false,
      error: `Button label must be ${VALIDATION_LIMITS.whatsappLabelMin}–${VALIDATION_LIMITS.whatsappLabelMax} characters.`,
    };
  }

  return {
    valid: true,
    data: {
      defaultApprovalDays,
      autoTrialDays,
      whatsappGroupUrl,
      whatsappButtonLabel,
    },
  };
}

export function safeWhatsAppGroupUrl(url: string): string | null {
  const trimmed = url.trim();
  if (
    !trimmed ||
    trimmed.length > VALIDATION_LIMITS.whatsappGroupUrlMax ||
    !WHATSAPP_GROUP_URL_REGEX.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function safeExternalHttpUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function validateAdminWhatsApp(
  raw: string
): { valid: true; value: string } | { valid: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, value: '' };
  if (trimmed.length > VALIDATION_LIMITS.whatsappMax || !WHATSAPP_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Enter a valid WhatsApp number using digits, +, spaces, hyphens, or parentheses.',
    };
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return {
      valid: false,
      error: 'Include your country code (for example, +91 98765 43210).',
    };
  }
  return { valid: true, value: trimmed };
}

export function buildPhoneTelUrl(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return trimmed.startsWith('+') ? `tel:+${digits}` : `tel:${digits}`;
}

export function buildDirectWhatsAppUrl(phone: string, recipientName: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  const firstName = recipientName.trim().split(/\s+/)[0] || 'there';
  const greeting = `Hi ${firstName}, this is Vijesh from Recruiter Powertools connecting regarding your access request.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(greeting)}`;
}

export function buildRequesterVerificationWhatsAppUrl(
  adminPhone: string,
  details: {
    fullName: string;
    email: string;
    whatsapp: string;
    kind: 'activate' | 'renew';
  }
): string | null {
  const digits = adminPhone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  const lines =
    details.kind === 'activate'
      ? [
          'Hi Vijesh, please activate my Recruiter Powertools access.',
          `Name: ${details.fullName || 'Not provided'}`,
          `Mobile: ${details.whatsapp || 'Not provided'}`,
          `Email: ${details.email}`,
        ]
      : [
          'Hi Vijesh, my Recruiter Powertools access ended. Could you please extend it?',
          `Name: ${details.fullName || 'Not provided'}`,
          `Email: ${details.email}`,
        ];
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildApprovalNotifyWhatsAppUrl(
  userPhone: string,
  recipientName: string,
  durationSummary: string,
  portalUrl: string
): string | null {
  const digits = userPhone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  const firstName = recipientName.trim().split(/\s+/)[0] || 'there';
  const suffix = portalUrl ? ` Sign in here: ${portalUrl}` : '';
  const message = `Hi ${firstName}, your Recruiter Powertools access is now approved (${durationSummary}).${suffix}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatRemainingDays(expiresAt: Date | null, neverExpires: boolean): string | null {
  if (neverExpires || !expiresAt) return null;
  const diffMs = expiresAt.getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const days = Math.ceil(diffMs / 86_400_000);
  if (days === 1) return '1 day left';
  return `${days} days left`;
}
