/**
 * POST /api/auth/google — Google Sign-In (Firebase) session mint.
 *
 * The ONLY sign-in route. The browser opens the Firebase Google popup,
 * gets a Firebase ID token, and posts { idToken } here. Flow:
 *
 *   1. Verify the ID token against Google's public JWKS (no Admin SDK,
 *      no service account) — iss/aud bound to NEXT_PUBLIC_FIREBASE_PROJECT_ID.
 *   2. Load the OnyxBase profile for that email (get-or-create).
 *      - username is derived deterministically from the Google email
 *        local-part (collision → numbered suffix), so the first Google
 *        sign-in IS the registration — no separate signup flow.
 *   3. Mint the app's own HMAC session cookie (same as the old flow).
 *
 * Admin: the email in ADMIN_EMAIL (default k77893301@gmail.com) resolves
 * to root admin via session.ts isAdminUser() — exactly one Google account
 * owns the platform.
 *
 * Body: { idToken: string }
 * Success: 200 { ok, status:'authenticated', user, created }
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyFirebaseIdToken } from '@/lib/firebase-verify';
import { createSession, isAdminUser } from '@/lib/session';
import {
  getProfileByEmail,
  getProfileByUsername,
  upsertProfile,
  type Profile,
} from '@/lib/resources';
import { isReservedUsername } from '@/lib/reserved';

export const maxDuration = 30;
export const dynamic = 'force-dynamic';

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '';

/** Sanitize a Google email local-part into a valid RGE username (3-20, [a-z0-9_]). */
function baseUsernameFromEmail(email: string): string {
  const local = email.split('@')[0] || 'user';
  let cleaned = local.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (cleaned.length < 3) cleaned = `${cleaned || 'user'}${Math.floor(Math.random() * 900 + 100)}`;
  return cleaned.slice(0, 20);
}

/** First available username: base, base2, base3… (reserved names skipped). */
async function availableUsername(base: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 18)}${i + 1}`;
    if (isReservedUsername(candidate)) continue;
    const taken = await getProfileByUsername(candidate);
    if (!taken) return candidate;
  }
  // Extremely unlikely — fall back to a random suffix.
  return `${base.slice(0, 12)}_${Math.floor(Math.random() * 100000)}`;
}

export async function POST(request: NextRequest) {
  try {
    if (!PROJECT_ID) {
      return NextResponse.json(
        { ok: false, code: 'FIREBASE_NOT_CONFIGURED', error: 'Server is missing FIREBASE_PROJECT_ID.' },
        { status: 500 }
      );
    }

    const body = await request.json().catch(() => null);
    const idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : '';
    if (!idToken) {
      return NextResponse.json(
        { ok: false, code: 'TOKEN_MISSING', error: 'Missing Firebase ID token.' },
        { status: 400 }
      );
    }

    // ─── 1. Verify the Google/Firebase identity ───────────────────────────
    const verified = await verifyFirebaseIdToken(idToken, PROJECT_ID);
    if (!verified.ok) {
      const status =
        verified.code === 'TOKEN_EXPIRED' || verified.code === 'TOKEN_BAD_SIGNATURE'
          ? 401
          : 400;
      return NextResponse.json(
        { ok: false, code: verified.code, error: verified.error },
        { status }
      );
    }
    const { email, name, picture } = verified.claims;

    // ─── 2. Get-or-create the OnyxBase profile ───────────────────────────
    let profile = await getProfileByEmail(email).catch(() => null);
    let created = false;
    const now = new Date().toISOString();

    if (!profile) {
      const username = await availableUsername(baseUsernameFromEmail(email));
      const displayName = name?.trim() || email.split('@')[0];
      profile = {
        userId: `g_${verified.claims.sub}`,
        username,
        displayName,
        avatar: picture || '',
        bio: '',
        email,
        // Google users have no OnyxBase apiKey — the session apiKey field
        // carries a deterministic per-user marker instead (the public v1
        // API keys are issued from OnyxBase V5 accounts; Google-only users
        // simply don't use that surface unless an account is linked later).
        apiKey: `google:${verified.claims.sub}`,
        createdAt: now,
        updatedAt: now,
      } as Profile;
      const profileOk = await upsertProfile(profile).catch(() => false);
      if (!profileOk) {
        // Non-fatal: /api/auth/me heals stranded profiles from the session.
        console.warn('[auth/google] profile write pending for:', email);
      }
      created = true;
    } else {
      // Keep the profile fresh from the Google identity (photo/name updates).
      let dirty = false;
      if (picture && profile.avatar !== picture) { profile.avatar = picture; dirty = true; }
      if (name?.trim() && profile.displayName !== name.trim()) { profile.displayName = name.trim(); dirty = true; }
      if (dirty) await upsertProfile(profile).catch(() => false);
    }

    // ─── 3. Mint the session cookie ──────────────────────────────────────
    const isAdmin = isAdminUser({
      userId: profile.userId,
      email,
      username: profile.username,
      displayName: profile.displayName,
    });
    await createSession({
      userId: profile.userId,
      username: profile.username,
      displayName: profile.displayName,
      email,
      avatar: profile.avatar,
      bio: profile.bio,
      apiKey: profile.apiKey,
      isAdmin,
    });

    return NextResponse.json({
      ok: true,
      status: 'authenticated',
      created,
      user: {
        userId: profile.userId,
        username: profile.username,
        displayName: profile.displayName,
        avatar: profile.avatar,
        bio: profile.bio,
        isAdmin,
      },
    });
  } catch (err) {
    console.error('[auth/google] error:', err);
    return NextResponse.json(
      { ok: false, code: 'UNKNOWN_ERROR', error: 'Sign-in failed. Please try again.' },
      { status: 500 }
    );
  }
}

