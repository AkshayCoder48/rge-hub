/**
 * Firebase client initialization (Google Sign-In only).
 *
 * All config comes from NEXT_PUBLIC_FIREBASE_* env vars — set them in
 * Vercel → Project → Settings → Environment Variables (they are public
 * client identifiers, not secrets; Firebase security is enforced by
 * Authorized Domains + server-side ID-token verification in
 * /api/auth/google).
 *
 * Auth is CLIENT-SIDE ONLY: the browser opens the Google popup, gets a
 * Firebase ID token, and posts it to /api/auth/google, which verifies it
 * with the Firebase Admin-free REST API (Google's public JWKS) and mints
 * the app's own HMAC session cookie. The server never needs a service
 * account.
 */

import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

/** True when every required Firebase env var is present. */
export function firebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId
  );
}

/** Get the shared Firebase app (idempotent across HMR / remounts). */
export function getFirebaseApp(): FirebaseApp {
  return getApps().length ? getApp() : initializeApp(firebaseConfig);
}

/** Get the shared Firebase Auth instance. */
export function getFirebaseAuth(): Auth {
  return getAuth(getFirebaseApp());
}

/** Pre-configured Google provider (popup + redirect flows). */
export function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  // Ask for the profile scopes explicitly so displayName/photoURL are
  // always present on first sign-in.
  provider.addScope('profile');
  provider.addScope('email');
  return provider;
}
