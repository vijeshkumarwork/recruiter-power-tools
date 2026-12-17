import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { GOOGLE_CONTACTS_SCOPE } from './googleContactsSync';

const CONTACTS_AUTH_APP_NAME = 'google-contacts-workspace';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const OAUTH_USERINFO_SCOPES =
  'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';

export interface ContactsGoogleAccount {
  email: string;
  displayName?: string;
  method: 'gis_oauth' | 'firebase_popup';
}

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisErrorCallbackPayload {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        prompt?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: GisErrorCallbackPayload) => void;
      }) => GisTokenClient;
      revoke?: (token: string, done?: () => void) => void;
    };
  };
}

let cachedContactsAccessToken: string | null = null;
let cachedContactsAccount: ContactsGoogleAccount | null = null;
let boundContactsAtsUid: string | null = null;
let isSigningIn = false;
let gisScriptPromise: Promise<boolean> | null = null;

function getGoogleGlobal(): GoogleIdentityGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { google?: GoogleIdentityGlobal }).google;
}

const CUSTOM_GOOGLE_CLIENT_ID_STORAGE_KEY = 'rp_custom_google_oauth_client_id_v1';

export function getCustomGoogleContactsClientId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(CUSTOM_GOOGLE_CLIENT_ID_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomGoogleContactsClientId(clientId: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = clientId.trim();
  try {
    if (trimmed) {
      window.localStorage.setItem(CUSTOM_GOOGLE_CLIENT_ID_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(CUSTOM_GOOGLE_CLIENT_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveGoogleContactsOAuthClientId(): string {
  const customClientId = getCustomGoogleContactsClientId();
  if (customClientId) return customClientId;
  const envClientId =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_GOOGLE_OAUTH_CLIENT_ID?.trim() || '';
  if (envClientId) return envClientId;
  const cfg = firebaseConfig as { oAuthClientId?: string };
  return (cfg.oAuthClientId || '').trim();
}

export function preloadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (getGoogleGlobal()?.accounts?.oauth2) {
    return Promise.resolve(true);
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }

  gisScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (getGoogleGlobal()?.accounts?.oauth2) {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(Boolean(getGoogleGlobal()?.accounts?.oauth2)), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(getGoogleGlobal()?.accounts?.oauth2));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

function getContactsAuthInstance(): Auth {
  const existing: FirebaseApp | undefined = getApps().find(
    (app) => app.name === CONTACTS_AUTH_APP_NAME
  );
  const contactsApp = existing ?? initializeApp(firebaseConfig, CONTACTS_AUTH_APP_NAME);
  return getAuth(contactsApp);
}

function buildGoogleContactsProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(GOOGLE_CONTACTS_SCOPE);
  provider.setCustomParameters({
    prompt: 'select_account consent',
  });
  return provider;
}

export function getCachedContactsAccessToken(): string | null {
  return cachedContactsAccessToken;
}

export function getCachedContactsAccount(): ContactsGoogleAccount | null {
  return cachedContactsAccount;
}

export function clearCachedContactsAccessToken(): void {
  cachedContactsAccessToken = null;
  cachedContactsAccount = null;
}

/**
 * Ensures any cached Google Contacts OAuth session is cleared when the ATS user logs out
 * or switches ATS accounts, while allowing the current ATS user to connect a DIFFERENT
 * Google account for phone Contacts sync without touching Firebase Auth.
 */
export async function syncContactsSessionWithAtsUser(atsUid: string | null): Promise<void> {
  if (!atsUid || (boundContactsAtsUid !== null && boundContactsAtsUid !== atsUid)) {
    boundContactsAtsUid = atsUid;
    await disconnectGoogleContacts();
    return;
  }
  boundContactsAtsUid = atsUid;
}

export function initGoogleContactsAuth(
  onConnected: (account: ContactsGoogleAccount, accessToken: string) => void,
  onDisconnected: () => void,
  atsUid?: string | null
): () => void {
  void preloadGoogleIdentityScript();

  if (atsUid !== undefined && boundContactsAtsUid !== null && boundContactsAtsUid !== atsUid) {
    cachedContactsAccessToken = null;
    cachedContactsAccount = null;
    boundContactsAtsUid = atsUid;
    void disconnectGoogleContacts();
  } else if (atsUid !== undefined) {
    boundContactsAtsUid = atsUid;
  }

  if (cachedContactsAccount && cachedContactsAccessToken) {
    onConnected(cachedContactsAccount, cachedContactsAccessToken);
  }

  const contactsAuth = getContactsAuthInstance();
  return onAuthStateChanged(contactsAuth, (user: User | null) => {
    if (cachedContactsAccessToken && cachedContactsAccount?.method === 'gis_oauth') {
      onConnected(cachedContactsAccount, cachedContactsAccessToken);
      return;
    }
    if (user && cachedContactsAccessToken) {
      const account: ContactsGoogleAccount = cachedContactsAccount || {
        email: user.email || user.displayName || 'Connected Google Account',
        displayName: user.displayName || undefined,
        method: 'firebase_popup',
      };
      cachedContactsAccount = account;
      onConnected(account, cachedContactsAccessToken);
    } else if (!isSigningIn && !cachedContactsAccessToken) {
      cachedContactsAccessToken = null;
      cachedContactsAccount = null;
      onDisconnected();
    }
  });
}

export function mapGoogleContactsAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'popup_closed'
  ) {
    return 'Google sign-in popup was closed before completing authorization.';
  }
  if (code === 'auth/popup-blocked' || code === 'popup_failed_to_open') {
    return 'Pop-up was blocked by the browser. Please allow pop-ups for this site and try again.';
  }
  if (
    code === 'access_denied' ||
    lower.includes('access_denied') ||
    lower.includes('verification') ||
    lower.includes('testing')
  ) {
    return 'Google blocked access for this account (access_denied). If the Google Cloud OAuth consent screen is in Testing mode, add this Google account under Test Users or publish the app — or use the .csv / .vcf download below.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Firebase blocked this second account because that email already exists with a different login method. Direct Google Contacts OAuth bypasses this — use the primary Connect Google Contacts button (and ensure this domain is added to your OAuth Client Authorized JavaScript Origins).';
  }
  if (code === 'auth/user-disabled') {
    return 'This account is disabled in Firebase Auth. Use Direct Google Contacts OAuth or enable the account, or export .csv / .vcf below.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Google Sign-In / OAuth client is not enabled yet in Firebase Authentication for this project. Use Direct Google OAuth or the offline .csv / .vcf fallback below.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not yet allowlisted in Firebase Auth Authorized Domains. Add it in Firebase Console -> Authentication -> Settings, or use the offline .csv / .vcf fallback below.';
  }
  return (
    msg ||
    'Failed to connect Google Contacts account. You can retry or use the offline .csv / .vcf export fallback below.'
  );
}

async function fetchGoogleUserProfile(accessToken: string): Promise<{
  email: string;
  displayName?: string;
}> {
  try {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return { email: 'Google Contacts Connected' };
    }
    const data = (await res.json()) as { email?: string; name?: string };
    return {
      email: data.email?.trim() || data.name?.trim() || 'Google Contacts Connected',
      displayName: data.name?.trim() || undefined,
    };
  } catch {
    return { email: 'Google Contacts Connected' };
  }
}

/**
 * Primary flow: Direct Google Identity Services (GIS) OAuth2 Token Client.
 * Intentionally bypasses Firebase Authentication so logging into the ATS with Account A
 * never blocks or collides with syncing Google Contacts on Account B.
 */
async function signInWithDirectGoogleOAuth(atsUid?: string | null): Promise<{
  account: ContactsGoogleAccount;
  accessToken: string;
}> {
  const clientId = resolveGoogleContactsOAuthClientId();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is missing.');
  }

  const loaded = await preloadGoogleIdentityScript();
  const oauth2 = getGoogleGlobal()?.accounts?.oauth2;
  if (!loaded || !oauth2) {
    throw new Error('Google Identity Services script could not be loaded in this browser.');
  }

  isSigningIn = true;
  try {
    const token = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const timeoutId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(
          new Error(
            'Google Contacts authorization timed out. Allow pop-ups for this site and click Connect Google Contacts again.'
          )
        );
      }, 90_000);

      const finishResolve = (accessToken: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        resolve(accessToken);
      };

      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        reject(err);
      };

      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: `${GOOGLE_CONTACTS_SCOPE} ${OAUTH_USERINFO_SCOPES}`,
        prompt: 'select_account consent',
        callback: (response) => {
          if (response.error) {
            const err = new Error(response.error_description || response.error) as Error & {
              code?: string;
            };
            err.code = response.error;
            finishReject(err);
            return;
          }
          if (!response.access_token) {
            finishReject(
              new Error(
                'Google Contacts permission was not granted. Please allow Contacts access on the consent screen.'
              )
            );
            return;
          }
          finishResolve(response.access_token);
        },
        error_callback: (errPayload) => {
          const err = new Error(errPayload.message || errPayload.type || 'popup_error') as Error & {
            code?: string;
          };
          err.code = errPayload.type || 'popup_error';
          finishReject(err);
        },
      });

      tokenClient.requestAccessToken({ prompt: 'select_account consent' });
    });

    const profile = await fetchGoogleUserProfile(token);
    const account: ContactsGoogleAccount = {
      email: profile.email,
      displayName: profile.displayName,
      method: 'gis_oauth',
    };

    if (atsUid !== undefined) {
      boundContactsAtsUid = atsUid;
    }
    cachedContactsAccessToken = token;
    cachedContactsAccount = account;
    return { account, accessToken: token };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Secondary fallback flow via isolated Firebase Auth popup (useful when a custom domain
 * hasn't been added to Google Cloud OAuth Authorized JavaScript Origins yet).
 */
export async function signInWithGoogleContactsViaFirebase(atsUid?: string | null): Promise<{
  account: ContactsGoogleAccount;
  accessToken: string;
}> {
  const contactsAuth = getContactsAuthInstance();
  const provider = buildGoogleContactsProvider();

  let timeoutId: number | undefined;
  try {
    isSigningIn = true;
    const popupPromise = signInWithPopup(contactsAuth, provider);
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = window.setTimeout(() => {
        reject(
          new Error(
            'Google sign-in popup timed out. Allow pop-ups for this site and try again.'
          )
        );
      }, 90_000);
    });

    const result = await Promise.race([popupPromise, timeoutPromise]);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google Contacts access token was not granted. Please grant Contacts permission on the Google consent screen.'
      );
    }

    const account: ContactsGoogleAccount = {
      email: result.user.email || result.user.displayName || 'Connected Google Account',
      displayName: result.user.displayName || undefined,
      method: 'firebase_popup',
    };

    if (atsUid !== undefined) {
      boundContactsAtsUid = atsUid;
    }
    cachedContactsAccessToken = credential.accessToken;
    cachedContactsAccount = account;
    return { account, accessToken: credential.accessToken };
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
    isSigningIn = false;
  }
}

/**
 * Connects any Google account for Contacts Sync independently of the current ATS login.
 * Prefers direct Google OAuth2 (GIS Token Client) so Firebase Auth never blocks secondary accounts;
 * automatically falls back to Firebase popup only if GIS script/client ID is unavailable.
 */
export async function signInWithGoogleContacts(atsUid?: string | null): Promise<{
  account: ContactsGoogleAccount;
  accessToken: string;
}> {
  const hasGisClient = Boolean(resolveGoogleContactsOAuthClientId());
  if (hasGisClient) {
    const scriptReady = await preloadGoogleIdentityScript();
    if (scriptReady) {
      return signInWithDirectGoogleOAuth(atsUid);
    }
  }
  return signInWithGoogleContactsViaFirebase(atsUid);
}

export async function disconnectGoogleContacts(): Promise<void> {
  const tokenToRevoke = cachedContactsAccessToken;
  cachedContactsAccessToken = null;
  cachedContactsAccount = null;

  try {
    const revoke = getGoogleGlobal()?.accounts?.oauth2?.revoke;
    if (tokenToRevoke && revoke) {
      revoke(tokenToRevoke);
    }
  } catch {
    // Ignore revoke errors
  }

  try {
    const contactsAuth = getContactsAuthInstance();
    await signOut(contactsAuth);
  } catch {
    // Ignore isolated sign-out errors
  }
}
