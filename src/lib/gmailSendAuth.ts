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

let cachedGmailAccessToken: string | null = null;
let boundAtsUid: string | null = null;
let isSigningIn = false;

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

export function getBoundGmailAtsUid(): string | null {
  return boundAtsUid;
}

export function clearCachedGmailAccessToken(): void {
  cachedGmailAccessToken = null;
}

/**
 * Ensures the Gmail Outreach sender session belongs strictly to the current ATS user.
 * When the ATS user logs out or switches to a different ATS user, clears any prior
 * user's Gmail OAuth token and signs out the isolated Gmail auth app without touching ATS login.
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
  onConnected: (user: User, accessToken: string) => void,
  onDisconnected: () => void,
  atsUid?: string | null
): () => void {
  if (atsUid !== undefined && boundAtsUid !== null && boundAtsUid !== atsUid) {
    cachedGmailAccessToken = null;
    boundAtsUid = atsUid;
    void disconnectGmailSend();
  } else if (atsUid !== undefined) {
    boundAtsUid = atsUid;
  }

  const gmailAuth = getGmailAuthInstance();
  return onAuthStateChanged(gmailAuth, (user: User | null) => {
    if (user && cachedGmailAccessToken) {
      onConnected(user, cachedGmailAccessToken);
    } else if (!isSigningIn) {
      cachedGmailAccessToken = null;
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

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in popup was closed before finishing permission.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Pop-up was blocked by the browser. Allow pop-ups for this site and click Sign in with Google again.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Google Sign-In is not enabled in Firebase Authentication for this project yet.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain is not yet allowlisted in Firebase Auth Authorized Domains.';
  }
  return msg || 'Could not connect Gmail account. Please try again.';
}

export async function signInWithGmailSend(atsUid?: string | null): Promise<{
  user: User;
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
    if (atsUid !== undefined) {
      boundAtsUid = atsUid;
    }
    cachedGmailAccessToken = credential.accessToken;
    return {
      user: result.user,
      accessToken: credential.accessToken,
    };
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
    isSigningIn = false;
  }
}

export async function disconnectGmailSend(): Promise<void> {
  cachedGmailAccessToken = null;
  try {
    const gmailAuth = getGmailAuthInstance();
    await signOut(gmailAuth);
  } catch {
    // Ignore isolated sign-out errors
  }
}
