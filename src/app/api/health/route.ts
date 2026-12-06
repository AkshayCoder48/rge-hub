/**
 * GET /api/health — dependency health check.
 * Unauthenticated, always 200 (degraded states included) so monitors can
 * read component detail. Identifies WHICH dependency is unhealthy.
 */
import { NextResponse } from 'next/server';
import { newRequestId } from '@/lib/api-contract';
import { kvGet } from '@/lib/onyxbase';

export const dynamic = 'force-dynamic';

export async function GET() {
  const requestId = newRequestId();
  const t0 = Date.now();

  const onyx = await kvGet('__health_probe__', 'default')
    .then(() => ({ ok: true }))
    .catch((e) => ({ ok: false, detail: e instanceof Error ? e.message : String(e) }));

  const firebaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID &&
      process.env.NEXT_PUBLIC_FIREBASE_APP_ID
  );

  const components = {
    api: { ok: true },
    onyxbase: onyx,
    firebase: firebaseConfigured
      ? { ok: true, detail: 'client config present' }
      : { ok: false, detail: 'NEXT_PUBLIC_FIREBASE_* env vars not set — Google Sign-In disabled' },
    sessionSecret: process.env.SESSION_SECRET
      ? { ok: true }
      : { ok: false, detail: 'SESSION_SECRET not set — derived fallback in use (sessions reset per deploy)' },
  };
  const allOk = Object.values(components).every((c) => (c as { ok: boolean }).ok);

  return NextResponse.json(
    {
      success: true,
      data: {
        requestId,
        status: allOk ? 'healthy' : 'degraded',
        components,
        durationMs: Date.now() - t0,
      },
    },
    { status: 200 }
  );
}
