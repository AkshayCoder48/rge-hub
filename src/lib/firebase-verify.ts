/**
 * Server-side Firebase ID-token verification WITHOUT the Admin SDK.
 *
 * Firebase ID tokens are signed RS256 by Google with well-known public
 * certificates (the same JWKS firebase-auth uses). Verifying them here
 * needs only `jose`-style verification via Node's built-in crypto — no
 * service account, no firebase-admin package, nothing to deploy beyond
 * the code itself.
 *
 * Checks performed (mirroring Firebase Auth's own verifyIdToken contract):
 *   1. JWT structure: three dot-separated base64url parts.
 *   2. Signature against https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com
 *      (JWKS, cached in-memory with the documented max-age).
 *   3. Header alg = RS256, kid matches a cached key.
 *   4. Claims:
 *        iss  ∈ { https://securetoken.google.com/<projectId>, securetoken.google.com/<projectId> }
 *        aud  = <projectId>
 *        exp  > now,  iat ≤ now (+60s clock skew allowance)
 *        sub / user_id present and non-empty
 *        email present, email_verified === true
 */

import crypto from 'crypto';

const JWKS_URL =
  'https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com';

/** Clock-skew allowance on time claims (seconds) — same as firebase-admin. */
const CLOCK_SKEW_S = 60;

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n?: string; // RSA modulus (base64url)
  e?: string; // RSA exponent (base64url)
  use?: string;
}

interface CachedJwks {
  keys: JwkKey[];
  fetchedAt: number;
  maxAgeMs: number;
}

let jwksCache: CachedJwks | null = null;

function b64urlToBuffer(s: string): Buffer {
  return Buffer.from(s, 'base64url');
}

async function fetchJwks(): Promise<CachedJwks> {
  const res = await fetch(JWKS_URL, {
    headers: { Accept: 'application/json' },
    // Never hang the auth route.
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed (HTTP ${res.status})`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) * 1000 : 3600_000;
  const body = (await res.json()) as { keys?: JwkKey[] };
  if (!body.keys?.length) {
    throw new Error('JWKS response contained no keys');
  }
  return { keys: body.keys, fetchedAt: Date.now(), maxAgeMs };
}

async function getJwks(): Promise<JwksKeyList> {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < jwksCache.maxAgeMs) {
    return { keys: jwksCache.keys };
  }
  const fresh = await fetchJwks();
  jwksCache = fresh;
  return { keys: fresh.keys };
}

interface JwksKeyList {
  keys: JwkKey[];
}

/** Verify an RS256 JWT signature with a JWK (n, e) using node:crypto. */
function verifyRs256Signature(jwt: string, jwk: JwkKey): boolean {
  try {
    if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) return false;
    const publicKey = crypto.createPublicKey({
      key: {
        kty: 'RSA',
        n: b64urlToBuffer(jwk.n).toString('base64url'),
        e: b64urlToBuffer(jwk.e).toString('base64url'),
      } as crypto.JsonWebKey,
      format: 'jwk',
    });
    const [headerB64, payloadB64, sigB64] = jwt.split('.');
    const signedContent = Buffer.from(`${headerB64}.${payloadB64}`);
    const signature = b64urlToBuffer(sigB64);
    return crypto.verify('RSA-SHA256', signedContent, publicKey, signature);
  } catch {
    return false;
  }
}

export interface FirebaseTokenClaims {
  sub: string; // Firebase uid
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
  issuer: string;
  audience: string;
  issuedAt: number;
  expiresAt: number;
}

export type FirebaseVerifyResult =
  | { ok: true; claims: FirebaseTokenClaims }
  | { ok: false; code: string; error: string };

/**
 * Verify a Firebase ID token. NEVER throws — all failures come back as
 * { ok:false, code, error } so routes can map them to precise HTTP codes.
 */
export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<FirebaseVerifyResult> {
  if (!token || typeof token !== 'string') {
    return { ok: false, code: 'TOKEN_MISSING', error: 'Missing Firebase ID token' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, code: 'TOKEN_MALFORMED', error: 'ID token is not a valid JWT' };
  }
  const [headerB64, payloadB64, sigB64] = parts;

  // ---- Header ----
  let header: { alg?: string; kid?: string; typ?: string };
  try {
    header = JSON.parse(b64urlToBuffer(headerB64).toString('utf8'));
  } catch {
    return { ok: false, code: 'TOKEN_MALFORMED', error: 'ID token header is not valid JSON' };
  }
  if (header.alg !== 'RS256') {
    return { ok: false, code: 'TOKEN_WRONG_ALG', error: `Unexpected algorithm ${header.alg}` };
  }
  if (!header.kid) {
    return { ok: false, code: 'TOKEN_MALFORMED', error: 'ID token header has no kid' };
  }

  // ---- Signature (JWKS) ----
  let jwks: JwksKeyList;
  try {
    jwks = await getJwks();
  } catch (err) {
    return {
      ok: false,
      code: 'JWKS_UNAVAILABLE',
      error: `Could not fetch Google signing keys: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Unknown kid — maybe rotated since our cache. One forced refresh.
    try {
      jwksCache = null;
      jwks = await getJwks();
    } catch {
      /* fall through with the old list */
    }
  }
  const finalJwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!finalJwk) {
    return { ok: false, code: 'TOKEN_UNKNOWN_KEY', error: 'ID token signed with an unknown key' };
  }
  if (!verifyRs256Signature(token, finalJwk)) {
    return { ok: false, code: 'TOKEN_BAD_SIGNATURE', error: 'ID token signature verification failed' };
  }

  // ---- Payload / claims ----
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(b64urlToBuffer(payloadB64).toString('utf8'));
  } catch {
    return { ok: false, code: 'TOKEN_MALFORMED', error: 'ID token payload is not valid JSON' };
  }

  const now = Math.floor(Date.now() / 1000);
  const validIssuers = [
    `https://securetoken.google.com/${projectId}`,
    `securetoken.google.com/${projectId}`,
  ];
  if (payload.iss !== validIssuers[0] && payload.iss !== validIssuers[1]) {
    return { ok: false, code: 'TOKEN_BAD_ISSUER', error: `Unexpected issuer ${String(payload.iss)}` };
  }
  if (payload.aud !== projectId) {
    return { ok: false, code: 'TOKEN_BAD_AUDIENCE', error: 'ID token audience does not match this project' };
  }
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  if (exp + CLOCK_SKEW_S <= now) {
    return { ok: false, code: 'TOKEN_EXPIRED', error: 'ID token has expired — sign in again' };
  }
  if (iat - CLOCK_SKEW_S > now) {
    return { ok: false, code: 'TOKEN_NOT_YET_VALID', error: 'ID token issued in the future' };
  }
  const uid = typeof payload.sub === 'string' && payload.sub ? payload.sub : typeof payload.user_id === 'string' ? payload.user_id : '';
  if (!uid || uid.length > 128) {
    return { ok: false, code: 'TOKEN_NO_SUBJECT', error: 'ID token has no user id' };
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
  if (!email || !email.includes('@')) {
    return { ok: false, code: 'TOKEN_NO_EMAIL', error: 'Google account provided no email' };
  }
  if (payload.email_verified !== true) {
    return { ok: false, code: 'TOKEN_EMAIL_UNVERIFIED', error: 'Google account email is not verified' };
  }

  return {
    ok: true,
    claims: {
      sub: uid,
      email,
      emailVerified: true,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      picture: typeof payload.picture === 'string' ? payload.picture : undefined,
      issuer: String(payload.iss),
      audience: String(payload.aud),
      issuedAt: iat,
      expiresAt: exp,
    },
  };
}
