'use client';

/**
 * AuthScreen — Google Sign-In only (Firebase).
 *
 * The single sign-in surface: one button, the Firebase Google popup
 * (redirect fallback when popups are blocked), then POST the resulting
 * ID token to /api/auth/google which verifies it server-side and mints
 * the app session cookie. No passwords, no OTP, no registration step —
 * the first Google sign-in creates the profile automatically.
 */

import React, { useState, useCallback, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { Logo } from '@/components/logo';
import { Loader2, ShieldCheck, AlertTriangle, RotateCcw } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  firebaseConfigured,
  getFirebaseAuth,
  googleProvider,
} from '@/lib/firebase';
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  type UserCredential,
} from 'firebase/auth';

/** Inline error panel for a failed sign-in. */
function SignInError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
        <span className="text-sm font-manrope font-semibold text-red-400">Couldn&apos;t sign in</span>
      </div>
      <p className="text-xs text-zinc-400 font-inter leading-relaxed">{message}</p>
      <button onClick={onRetry} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-white/5 border border-white/10 text-zinc-200 text-xs font-bold hover:bg-white/10 hover:text-white transition-all">
        <RotateCcw className="w-3.5 h-3.5" /> Try again
      </button>
    </div>
  );
}

export function AuthScreen() {
  const { refresh } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configReady = firebaseConfigured();

  /** Map popup/redirect failures to honest, actionable copy. */
  function describeFirebaseError(err: unknown): { message: string; retry: boolean } {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-blocked') {
      return { message: 'The sign-in popup was blocked by your browser — we will redirect you to Google instead.', retry: false };
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { message: 'The Google window was closed before finishing. Tap the button to try again.', retry: true };
    }
    if (code === 'auth/unauthorized-domain') {
      return { message: 'This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized Domains, then retry.', retry: true };
    }
    if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
      return { message: 'Google Sign-In is not enabled for this Firebase project. Enable it in Firebase Console → Authentication → Sign-in method.', retry: true };
    }
    if (code === 'auth/network-request-failed') {
      return { message: "Couldn't reach Google — check your connection and try again.", retry: true };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { message: msg || 'Sign-in failed. Please try again.', retry: true };
  }

  /** Complete the sign-in: POST the ID token, refresh the session. */
  const completeSignIn = useCallback(async (credential: UserCredential) => {
    const idToken = await credential.user.getIdToken();
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'The server could not verify your Google sign-in.');
    }
    await refresh();
    toast({
      title: data.created ? 'Welcome!' : 'Welcome back!',
      description: data.created ? `Signed in as ${credential.user.email}` : 'Signed in with Google',
    });
  }, [refresh, toast]);

  const handleGoogleSignIn = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!configReady) {
        throw new Error('Firebase is not configured — set the NEXT_PUBLIC_FIREBASE_* environment variables.');
      }
      const auth = getFirebaseAuth();
      try {
        const credential = await signInWithPopup(auth, googleProvider());
        await completeSignIn(credential);
      } catch (popupErr) {
        const { message, retry } = describeFirebaseError(popupErr);
        if ((popupErr as { code?: string }).code === 'auth/popup-blocked') {
          // Full-page redirect — the result lands on next mount.
          await signInWithRedirect(auth, googleProvider());
          return;
        }
        if (retry) setError(message);
        else setError(message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, configReady, completeSignIn]);

  // Redirect fallback completion: when the page reloads after
  // signInWithRedirect, collect the result once and finish the sign-in.
  useEffect(() => {
    if (!configReady) return;
    let cancelled = false;
    (async () => {
      try {
        const auth = getFirebaseAuth();
        const result = await getRedirectResult(auth);
        if (result && !cancelled) {
          setBusy(true);
          await completeSignIn(result);
        }
      } catch (err) {
        if (!cancelled) setError(describeFirebaseError(err).message);
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => { cancelled = true; };
    // Run once on mount — completeSignIn is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12 relative z-10">
      {/* Red Noir background */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div className="absolute inset-0 bg-gradient-to-b from-[#1a0505] to-black" />
        <div className="absolute top-0 left-0 w-[1px] h-[1px] bg-transparent stars-1 animate-stars-1" />
        <div className="absolute top-0 left-0 w-[2px] h-[2px] bg-transparent stars-2 animate-stars-2" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-red-600/5 rounded-full blur-[120px]" />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)`,
            backgroundSize: '40px 40px',
            maskImage: 'radial-gradient(circle at center, black 40%, transparent 80%)',
            WebkitMaskImage: 'radial-gradient(circle at center, black 40%, transparent 80%)',
          }}
        />
      </div>

      <div className="w-full max-w-md relative z-10">
        {/* Logo / Brand */}
        <div className="text-center mb-10 animate-fade-up">
          <div className="inline-flex items-center gap-2 mb-6">
            <Logo size={40} />
            <span className="font-manrope font-bold text-2xl text-white">
              RGE <span className="text-[#ef233c]">Hub</span>
            </span>
          </div>
          <p className="text-sm text-zinc-400 font-inter">
            The editing-focused community &amp; resource platform for Indian railway editors.
          </p>
        </div>

        {/* Card */}
        <div className="bg-black/60 backdrop-blur-xl border border-white/10 rounded-2xl p-8 animate-fade-up stagger-1">
          <div className="space-y-6">
            <div className="text-center">
              <h1 className="text-3xl font-manrope font-semibold text-white mb-2">Welcome</h1>
              <p className="text-sm text-zinc-400 font-inter">Sign in with your Google account to continue.</p>
            </div>

            {error && <SignInError message={error} onRetry={() => { setError(null); void handleGoogleSignIn(); }} />}

            {!configReady && !error && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-xs text-zinc-400 font-inter leading-relaxed">
                    Firebase is not configured on this deployment. Set the NEXT_PUBLIC_FIREBASE_* environment variables (see README) and redeploy.
                  </p>
                </div>
              </div>
            )}

            <button
              onClick={handleGoogleSignIn}
              disabled={busy || !configReady}
              className="w-full flex items-center justify-center gap-3 px-6 py-3 rounded-full bg-white hover:bg-zinc-100 text-zinc-900 font-bold text-sm transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Signing in…</>
              ) : (
                <>
                  {/* Google "G" logo — official multi-color mark, inline SVG */}
                  <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  Continue with Google
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-600">
              <ShieldCheck className="w-3 h-3" />
              <span>Verified by Google · your email is never shared</span>
            </div>
          </div>
        </div>

        <p className="text-center text-[10px] text-zinc-700 font-inter mt-6">
          First time here? Signing in with Google creates your account automatically.
        </p>
      </div>
    </div>
  );
}
