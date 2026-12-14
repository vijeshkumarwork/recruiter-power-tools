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

let cachedContactsAccessToken: string | null = null;
let isSigningIn = false;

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

export function clearCachedContactsAccessToken(): void {
  cachedContactsAccessToken = null;
}

export function initGoogleContactsAuth(
  onConnected: (user: User, accessToken: string) => void,
  onDisconnected: () => void
): () => void {
  const contactsAuth = getContactsAuthInstance();
  return onAuthStateChanged(contactsAuth, (user: User | null) => {
    if (user && cachedContactsAccessToken) {
      onConnected(user, cachedContactsAccessToken);
    } else if (!isSigningIn) {
      cachedContactsAccessToken = null;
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

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in popup was closed before completing authorization.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Pop-up was blocked by the browser. Please allow pop-ups for this site and click Sign in with Google again.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Google Sign-In / OAuth client is not enabled yet in Firebase Authentication for this project. Enable the Google provider in Firebase Console or use the offline .csv / .vcf fallback below.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain is not yet allowlisted in Firebase Auth Authorized Domains. Add it in Firebase Console -> Authentication -> Settings, or use the offline .csv / .vcf fallback below.';
  }
  return msg || 'Failed to connect Google Contacts account. You can retry or use the offline .csv / .vcf export fallback below.';
}

export async function signInWithGoogleContacts(): Promise<{
  user: User;
  accessToken: string;
}> {
  const contactsAuth = getContactsAuthInstance();
  const provider = buildGoogleContactsProvider();

  try {
    isSigningIn = true;
    const result = await signInWithPopup(contactsAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google Contacts access token was not granted. Please grant Contacts permission on the Google consent screen.'
      );
    }
    cachedContactsAccessToken = credential.accessToken;
    return {
      user: result.user,
      accessToken: credential.accessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleContacts(): Promise<void> {
  cachedContactsAccessToken = null;
  try {
    const contactsAuth = getContactsAuthInstance();
    await signOut(contactsAuth);
  } catch {
    // Ignore isolated sign-out errors
  }
}
