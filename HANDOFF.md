# HANDOFF — Secure Secrets Manifest

> **Rule: credentials are NEVER committed to this repository and
> NEVER pasted into chat.** This file lists the secret NAMES and where each
> one belongs. Transfer actual values through Vercel/GitHub secret
> management (or an encrypted channel), then rotate anything that was ever
> exposed in plain text.

## Where secrets live

| Secret | Where to set it | Notes |
|---|---|---|
| `GITHUB_TOKEN` | GitHub → Settings → Developer settings → PAT | Push access to `AkshayCoder48/rge-hub` + `AkshayCoder48/onyx-base`. **Rotate the one used during this handoff — it was exposed in chat.** |
| `VERCEL_TOKEN` | Vercel → Settings → Tokens | Deploy trigger for both projects. **Rotate — exposed in chat.** |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Vercel → rge-hub → Env Vars | Firebase web app config (public identifier, not a secret). From Firebase Console → Project Settings → Your apps. |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Vercel → rge-hub → Env Vars | e.g. `email-rge.firebaseapp.com` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Vercel → rge-hub → Env Vars | e.g. `email-rge` — also binds ID-token iss/aud verification server-side. |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Vercel → rge-hub → Env Vars | e.g. `email-rge.firebasestorage.app` |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Vercel → rge-hub → Env Vars | e.g. `815147835852` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Vercel → rge-hub → Env Vars | e.g. `1:815147835852:web:…` |
| `VERCEL_ORG_ID` | (identifier, not secret) | `team_cqDKL1bJHd6R2OtjoSADj2Gs` |
| `VERCEL_PROJECT_ID_RGE_HUB` | (identifier, not secret) | `prj_U38KVXrmshHwhqd19zXe0onQEnxu` → rge-hub.vercel.app |
| `VERCEL_PROJECT_ID_ONYXBASE` | (identifier, not secret) | `prj_1sDJqgh9ICKMP4GcbAGq2Gp45NmB` → onyxbase-chi.vercel.app |
| `ONYXBASE_API_KEY` | Vercel → rge-hub → Env Vars | OnyxBase master key (`kv_live_…`) for profiles/resources/follows. |
| `ONYXBASE_BASE_URL` | Vercel → rge-hub → Env Vars | `https://onyxbase-chi.vercel.app` |
| `SESSION_SECRET` | Vercel → rge-hub → Env Vars | `openssl rand -hex 32`. Signs session cookies. **Set this** — without it, sessions reset on every deploy. |
| `ADMIN_EMAIL` | Vercel → rge-hub → Env Vars | The root-admin Google account. Default in code: `k77893301@gmail.com`. |

## Firebase Console checklist (Google Sign-In)

1. **Authentication → Get started → Sign-in method**: enable **Google**.
2. **Authentication → Settings → Authorized domains**: add the Vercel
   domain (e.g. `rge-hub.vercel.app`) and `localhost` for development.
3. **Project Settings → Your apps → Web app**: copy the config values into
   the `NEXT_PUBLIC_FIREBASE_*` env vars (Vercel, Production + Preview).

## Application env templates

- RGE Hub: `.env.example` (this repo)
- OnyxBase: `.env.example` in the onyx-base repo

## Non-secret runtime endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/health` (rge-hub) | Component health: OnyxBase, Firebase config, session secret |
| `GET /api/operations/{id}` (rge-hub) | Reconcile lost/timed-out mutations (never guess "failed") |
| `GET /api/livez`, `GET /api/health/ready` (onyx-base) | Liveness / readiness probes |
