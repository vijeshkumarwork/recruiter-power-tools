import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import {
  validateAdminWhatsApp,
  validatePortalSettingsForm,
  validateProfileForm,
  VALIDATION_LIMITS,
  type PortalSettingsInput,
  type ProfileFormInput,
} from './validation';

export const BOOTSTRAP_ADMIN_EMAIL = 'vijeshkumar.work@gmail.com';
export const DEFAULT_WHATSAPP_LABEL = 'Join Recruiter Powertools on WhatsApp';

export type AccountStatus = 'pending' | 'approved' | 'declined' | 'revoked';
export type EffectiveAccountState = 'pending' | 'active' | 'expired' | 'declined' | 'revoked';

export interface UserAccount {
  uid: string;
  email: string;
  fullName: string;
  whatsapp: string;
  company: string;
  linkedinUrl: string;
  note: string;
  role: 'member';
  status: AccountStatus;
  neverExpires: boolean;
  approvedDays: number | null;
  expiresAt: Date | null;
  reviewedAt: Date | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface PortalSettings {
  defaultApprovalDays: number;
  autoTrialDays: number;
  whatsappGroupUrl: string;
  whatsappButtonLabel: string;
  updatedAt: Date | null;
}

export const DEFAULT_PORTAL_SETTINGS: PortalSettings = {
  defaultApprovalDays: 15,
  autoTrialDays: 15,
  whatsappGroupUrl: '',
  whatsappButtonLabel: DEFAULT_WHATSAPP_LABEL,
  updatedAt: null,
};

const DRAFT_KEY_PREFIX = 'rp_pending_profile_';

function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function parseUserAccount(id: string, data: Record<string, unknown>): UserAccount {
  const rawStatus = data.status;
  const status: AccountStatus =
    rawStatus === 'approved' || rawStatus === 'declined' || rawStatus === 'revoked'
      ? rawStatus
      : 'pending';

  return {
    uid: typeof data.uid === 'string' ? data.uid : id,
    email: typeof data.email === 'string' ? data.email : '',
    fullName: typeof data.fullName === 'string' ? data.fullName : '',
    whatsapp: typeof data.whatsapp === 'string' ? data.whatsapp : '',
    company: typeof data.company === 'string' ? data.company : '',
    linkedinUrl: typeof data.linkedinUrl === 'string' ? data.linkedinUrl : '',
    note: typeof data.note === 'string' ? data.note : '',
    role: 'member',
    status,
    neverExpires: Boolean(data.neverExpires),
    approvedDays: typeof data.approvedDays === 'number' ? data.approvedDays : null,
    expiresAt: toDateOrNull(data.expiresAt),
    reviewedAt: toDateOrNull(data.reviewedAt),
    createdAt: toDateOrNull(data.createdAt),
    updatedAt: toDateOrNull(data.updatedAt),
  };
}

export function isBootstrapAdminUser(user: User): boolean {
  return Boolean(user.emailVerified && user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL);
}

export async function checkIsAdmin(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (isBootstrapAdminUser(user)) return true;
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getPortalSettings(): Promise<PortalSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'portal'));
    if (!snap.exists()) return DEFAULT_PORTAL_SETTINGS;
    const data = snap.data();
    return {
      defaultApprovalDays:
        typeof data.defaultApprovalDays === 'number'
          ? data.defaultApprovalDays
          : DEFAULT_PORTAL_SETTINGS.defaultApprovalDays,
      autoTrialDays:
        typeof data.autoTrialDays === 'number'
          ? Math.max(0, Math.min(15, Math.trunc(data.autoTrialDays)))
          : DEFAULT_PORTAL_SETTINGS.autoTrialDays,
      whatsappGroupUrl:
        typeof data.whatsappGroupUrl === 'string' ? data.whatsappGroupUrl : '',
      whatsappButtonLabel:
        typeof data.whatsappButtonLabel === 'string' && data.whatsappButtonLabel.trim().length >= 2
          ? data.whatsappButtonLabel
          : DEFAULT_WHATSAPP_LABEL,
      updatedAt: toDateOrNull(data.updatedAt),
    };
  } catch (error) {
    console.warn('Could not load portal settings, using defaults:', error);
    return DEFAULT_PORTAL_SETTINGS;
  }
}

export async function savePortalSettings(input: PortalSettingsInput): Promise<PortalSettings> {
  const checked = validatePortalSettingsForm(input);
  if (!checked.valid) {
    throw new Error(checked.error);
  }
  const path = 'settings/portal';
  try {
    await setDoc(doc(db, 'settings', 'portal'), {
      defaultApprovalDays: checked.data.defaultApprovalDays,
      autoTrialDays: checked.data.autoTrialDays,
      whatsappGroupUrl: checked.data.whatsappGroupUrl,
      whatsappButtonLabel: checked.data.whatsappButtonLabel,
      updatedAt: serverTimestamp(),
    });
    return {
      ...checked.data,
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getOnboardingAdminWhatsApp(): Promise<string> {
  try {
    const snap = await getDoc(doc(db, 'onboarding', 'contact'));
    if (!snap.exists()) return '';
    const raw = snap.data().adminWhatsApp;
    return typeof raw === 'string' ? raw : '';
  } catch (error) {
    console.warn('Could not load onboarding contact, hiding direct verify CTA:', error);
    return '';
  }
}

export async function saveOnboardingAdminWhatsApp(rawPhone: string): Promise<string> {
  const checked = validateAdminWhatsApp(rawPhone);
  if (!checked.valid) {
    throw new Error(checked.error);
  }
  const path = 'onboarding/contact';
  try {
    await setDoc(doc(db, 'onboarding', 'contact'), {
      adminWhatsApp: checked.value,
      updatedAt: serverTimestamp(),
    });
    return checked.value;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getUserAccount(uid: string): Promise<UserAccount | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return parseUserAccount(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createSelfRegisteredUserAccount(
  user: User,
  form: ProfileFormInput,
  autoTrialDays: number
): Promise<UserAccount> {
  if (!user.email) {
    throw new Error('Your account does not have an email address associated with it.');
  }
  const checked = validateProfileForm(form);
  if (!checked.valid) {
    throw new Error(checked.error);
  }

  const trialDays = Math.max(0, Math.min(15, Math.trunc(autoTrialDays)));
  const isAutoTrial = trialDays >= 1;
  const expiresDate = isAutoTrial ? new Date(Date.now() + trialDays * 86_400_000) : null;
  const path = `users/${user.uid}`;

  try {
    const payload: Record<string, unknown> = {
      uid: user.uid,
      email: user.email,
      fullName: checked.data.fullName,
      whatsapp: checked.data.whatsapp,
      company: checked.data.company,
      linkedinUrl: checked.data.linkedinUrl,
      note: checked.data.note,
      role: 'member',
      status: isAutoTrial ? 'approved' : 'pending',
      neverExpires: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (isAutoTrial && expiresDate) {
      payload.approvedDays = trialDays;
      payload.expiresAt = Timestamp.fromDate(expiresDate);
    }

    await setDoc(doc(db, 'users', user.uid), payload);
    const now = new Date();
    return {
      uid: user.uid,
      email: user.email,
      ...checked.data,
      role: 'member',
      status: isAutoTrial ? 'approved' : 'pending',
      neverExpires: false,
      approvedDays: isAutoTrial ? trialDays : null,
      expiresAt: expiresDate,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePendingUserProfile(
  uid: string,
  form: ProfileFormInput
): Promise<ProfileFormInput> {
  const checked = validateProfileForm(form);
  if (!checked.valid) {
    throw new Error(checked.error);
  }
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      fullName: checked.data.fullName,
      whatsapp: checked.data.whatsapp,
      company: checked.data.company,
      linkedinUrl: checked.data.linkedinUrl,
      note: checked.data.note,
      updatedAt: serverTimestamp(),
    });
    return checked.data;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUserAccounts(maxCount = 50): Promise<UserAccount[]> {
  const path = 'users';
  try {
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((item) => parseUserAccount(item.id, item.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function approveUserAccount(
  uid: string,
  days: number,
  neverExpires: boolean
): Promise<void> {
  const cleanDays = neverExpires ? 0 : Math.trunc(Number(days));
  if (
    !neverExpires &&
    (!Number.isInteger(cleanDays) ||
      cleanDays < VALIDATION_LIMITS.approvalDaysMin ||
      cleanDays > VALIDATION_LIMITS.approvalDaysMax)
  ) {
    throw new Error(
      `Approval duration must be between ${VALIDATION_LIMITS.approvalDaysMin} and ${VALIDATION_LIMITS.approvalDaysMax} days.`
    );
  }

  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      status: 'approved',
      neverExpires,
      approvedDays: cleanDays,
      expiresAt: neverExpires ? deleteField() : Timestamp.fromMillis(Date.now() + cleanDays * 86_400_000),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function extendUserAccount(account: UserAccount, extraDays: number): Promise<void> {
  const cleanExtra = Math.trunc(Number(extraDays));
  if (!Number.isInteger(cleanExtra) || cleanExtra < 1 || cleanExtra > 365) {
    throw new Error('Extension must be between 1 and 365 days.');
  }
  const now = Date.now();
  const baseMs = account.expiresAt ? Math.max(now, account.expiresAt.getTime()) : now;
  const nextExpiresMs = baseMs + cleanExtra * 86_400_000;
  const totalDays = Math.min(
    VALIDATION_LIMITS.approvalDaysMax,
    Math.max(1, (account.approvedDays ?? 0) + cleanExtra)
  );
  const path = `users/${account.uid}`;
  try {
    await updateDoc(doc(db, 'users', account.uid), {
      status: 'approved',
      neverExpires: false,
      approvedDays: totalDays,
      expiresAt: Timestamp.fromMillis(nextExpiresMs),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setUserStatus(uid: string, status: 'declined' | 'revoked'): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      status,
      neverExpires: false,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserAccount(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function getEffectiveAccountState(account: UserAccount): EffectiveAccountState {
  if (account.status === 'pending') return 'pending';
  if (account.status === 'declined') return 'declined';
  if (account.status === 'revoked') return 'revoked';
  if (account.neverExpires) return 'active';
  if (account.expiresAt && account.expiresAt.getTime() > Date.now()) return 'active';
  return 'expired';
}

export function savePendingProfileDraft(uid: string, draft: ProfileFormInput): void {
  try {
    window.localStorage.setItem(`${DRAFT_KEY_PREFIX}${uid}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function readPendingProfileDraft(uid: string): ProfileFormInput | null {
  try {
    const raw = window.localStorage.getItem(`${DRAFT_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProfileFormInput>;
    return {
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
      whatsapp: typeof parsed.whatsapp === 'string' ? parsed.whatsapp : '',
      company: typeof parsed.company === 'string' ? parsed.company : '',
      linkedinUrl: typeof parsed.linkedinUrl === 'string' ? parsed.linkedinUrl : '',
      note: typeof parsed.note === 'string' ? parsed.note : '',
    };
  } catch {
    return null;
  }
}

export function clearPendingProfileDraft(uid: string): void {
  try {
    window.localStorage.removeItem(`${DRAFT_KEY_PREFIX}${uid}`);
  } catch {
    // Ignore storage failures
  }
}

export function mapFirebaseAuthError(
  error: unknown,
  mode: 'signin' | 'signup' | 'reset'
): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return mode === 'reset'
        ? 'No account was found with that email address.'
        : 'Incorrect email or password. Use "Forgot password?" to reset, or continue with Google below.';
    case 'auth/account-exists-with-different-credential':
      return 'This email is already linked to another sign-in method. Try Continue with Google or Reset password.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign in instead.';
    case 'auth/weak-password':
      return 'Choose a password with at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts right now. Wait a moment and try again.';
    case 'auth/user-disabled':
      return 'This account is disabled. Contact Vijesh.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not turned on yet in Firebase Console. Enable it under Authentication → Sign-in method.';
    case 'auth/network-request-failed':
      return 'Network error. Check your internet connection and try again.';
    default:
      return 'Could not complete that request. Try again or contact Vijesh.';
  }
}
