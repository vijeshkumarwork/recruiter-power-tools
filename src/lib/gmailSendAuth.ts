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

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const GMAIL_AUTH_APP_NAME = 'gmail-outreach-workspace';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const OAUTH_USERINFO_SCOPES =
  'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';

export interface GmailSenderAccount {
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

let cachedGmailAccessToken: string | null = null;
let cachedGmailAccount: GmailSenderAccount | null = null;
let boundAtsUid: string | null = null;
let isSigningIn = false;
let gisScriptPromise: Promise<boolean> | null = null;

function getGoogleGlobal(): GoogleIdentityGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { google?: GoogleIdentityGlobal }).google;
}

function resolveGmailOAuthClientId(): string {
  const envClientId =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_GOOGLE_OAUTH_CLIENT_ID?.trim() || '';
  if (envClientId) return envClientId;
  const cfg = firebaseConfig as { oAuthClientId?: string };
  return (cfg.oAuthClientId || '').trim();
}

function preloadGoogleIdentityScript(): Promise<boolean> {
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

function getGmailAuthInstance(): Auth {
  const existing: FirebaseApp | undefined = getApps().find(
    (app) => app.name === GMAIL_AUTH_APP_NAME
  );
  const gmailApp = existing ?? initializeApp(firebaseConfig, GMAIL_AUTH_APP_NAME);
  return getAuth(gmailApp);
}

function buildGmailSendProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(GMAIL_SEND_SCOPE);
  provider.setCustomParameters({
    prompt: 'select_account consent',
  });
  return provider;
}

export function getCachedGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function getCachedGmailAccount(): GmailSenderAccount | null {
  return cachedGmailAccount;
}

export function getBoundGmailAtsUid(): string | null {
  return boundAtsUid;
}

export function clearCachedGmailAccessToken(): void {
  cachedGmailAccessToken = null;
  cachedGmailAccount = null;
}

/**
 * Ensures the Gmail Outreach sender session belongs strictly to the current ATS user.
 * When the ATS user logs out or switches to a different ATS user, clears any prior
 * user's Gmail OAuth token without touching ATS login.
 */
export async function syncGmailSessionWithAtsUser(atsUid: string | null): Promise<void> {
  if (!atsUid || (boundAtsUid !== null && boundAtsUid !== atsUid)) {
    boundAtsUid = atsUid;
    await disconnectGmailSend();
    return;
  }
  boundAtsUid = atsUid;
}

export function initGmailSendAuth(
  onConnected: (account: GmailSenderAccount, accessToken: string) => void,
  onDisconnected: () => void,
  atsUid?: string | null
): () => void {
  void preloadGoogleIdentityScript();

  if (atsUid !== undefined && boundAtsUid !== null && boundAtsUid !== atsUid) {
    cachedGmailAccessToken = null;
    cachedGmailAccount = null;
    boundAtsUid = atsUid;
    void disconnectGmailSend();
  } else if (atsUid !== undefined) {
    boundAtsUid = atsUid;
  }

  if (cachedGmailAccount && cachedGmailAccessToken) {
    onConnected(cachedGmailAccount, cachedGmailAccessToken);
  }

  const gmailAuth = getGmailAuthInstance();
  return onAuthStateChanged(gmailAuth, (user: User | null) => {
    if (cachedGmailAccessToken && cachedGmailAccount?.method === 'gis_oauth') {
      onConnected(cachedGmailAccount, cachedGmailAccessToken);
      return;
    }
    if (user && cachedGmailAccessToken) {
      const account: GmailSenderAccount = cachedGmailAccount || {
        email: user.email || user.displayName || 'Connected Gmail Account',
        displayName: user.displayName || undefined,
        method: 'firebase_popup',
      };
      cachedGmailAccount = account;
      onConnected(account, cachedGmailAccessToken);
    } else if (!isSigningIn && !cachedGmailAccessToken) {
      cachedGmailAccessToken = null;
      cachedGmailAccount = null;
      onDisconnected();
    }
  });
}

export function mapGmailAuthError(error: unknown): string {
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
    return 'Google sign-in popup was closed before finishing permission.';
  }
  if (code === 'auth/popup-blocked' || code === 'popup_failed_to_open') {
    return 'Pop-up was blocked by the browser. Allow pop-ups for this site and click Sign in with Google again.';
  }
  if (
    code === 'access_denied' ||
    lower.includes('access_denied') ||
    lower.includes('verification') ||
    lower.includes('testing')
  ) {
    return 'Google blocked this Gmail account because the OAuth app is in Testing mode (add the email to Test Users in Google Cloud Console) — or connect via Outlook / SMTP instead.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Google Sign-In is not enabled in Firebase Authentication for this project yet.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain is not yet allowlisted in Firebase Auth Authorized Domains.';
  }
  return msg || 'Could not connect Gmail account. Please try again.';
}

async function fetchGmailUserProfile(accessToken: string): Promise<{
  email: string;
  displayName?: string;
}> {
  try {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return { email: 'Connected Gmail Account' };
    }
    const data = (await res.json()) as { email?: string; name?: string };
    return {
      email: data.email?.trim() || data.name?.trim() || 'Connected Gmail Account',
      displayName: data.name?.trim() || undefined,
    };
  } catch {
    return { email: 'Connected Gmail Account' };
  }
}

async function signInWithDirectGmailOAuth(atsUid?: string | null): Promise<{
  account: GmailSenderAccount;
  accessToken: string;
}> {
  const clientId = resolveGmailOAuthClientId();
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
            'Google sign-in popup timed out. Allow pop-ups for this site and click Sign in with Google again.'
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
        scope: `${GMAIL_SEND_SCOPE} ${OAUTH_USERINFO_SCOPES}`,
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
                'Gmail send permission was not granted. Please allow Gmail send on the consent screen.'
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

    const profile = await fetchGmailUserProfile(token);
    const account: GmailSenderAccount = {
      email: profile.email,
      displayName: profile.displayName,
      method: 'gis_oauth',
    };
    if (atsUid !== undefined) {
      boundAtsUid = atsUid;
    }
    cachedGmailAccessToken = token;
    cachedGmailAccount = account;
    return { account, accessToken: token };
  } finally {
    isSigningIn = false;
  }
}

export async function signInWithGmailSendViaFirebase(atsUid?: string | null): Promise<{
  account: GmailSenderAccount;
  accessToken: string;
}> {
  const gmailAuth = getGmailAuthInstance();
  const provider = buildGmailSendProvider();

  let timeoutId: number | undefined;
  try {
    isSigningIn = true;
    const popupPromise = signInWithPopup(gmailAuth, provider);
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = window.setTimeout(() => {
        reject(
          new Error(
            'Google sign-in popup timed out. Allow pop-ups for this site and click Sign in with Google again.'
          )
        );
      }, 90_000);
    });

    const result = await Promise.race([popupPromise, timeoutPromise]);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Gmail send access token was not granted. Please allow Gmail send permission on the consent screen.'
      );
    }
    const account: GmailSenderAccount = {
      email: result.user.email || result.user.displayName || 'Connected Gmail Account',
      displayName: result.user.displayName || undefined,
      method: 'firebase_popup',
    };
    if (atsUid !== undefined) {
      boundAtsUid = atsUid;
    }
    cachedGmailAccessToken = credential.accessToken;
    cachedGmailAccount = account;
    return { account, accessToken: credential.accessToken };
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
    isSigningIn = false;
  }
}

export async function signInWithGmailSend(atsUid?: string | null): Promise<{
  account: GmailSenderAccount;
  accessToken: string;
}> {
  const hasGisClient = Boolean(resolveGmailOAuthClientId());
  if (hasGisClient) {
    const scriptReady = await preloadGoogleIdentityScript();
    if (scriptReady) {
      return signInWithDirectGmailOAuth(atsUid);
    }
  }
  return signInWithGmailSendViaFirebase(atsUid);
}

export async function disconnectGmailSend(): Promise<void> {
  const tokenToRevoke = cachedGmailAccessToken;
  cachedGmailAccessToken = null;
  cachedGmailAccount = null;

  try {
    const revoke = getGoogleGlobal()?.accounts?.oauth2?.revoke;
    if (tokenToRevoke && revoke) {
      revoke(tokenToRevoke);
    }
  } catch {
    // Ignore revoke errors
  }

  try {
    const gmailAuth = getGmailAuthInstance();
    await signOut(gmailAuth);
  } catch {
    // Ignore isolated sign-out errors
  }
}
