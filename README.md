# Reverse Speed Ramp — V-Shaped Video Speed Control

A Next.js web application that transforms ordinary videos into dramatic **reverse speed ramp clips** — the signature V-shaped speed effect popular in action cinematography, sports reels, and social media content.

> **Forward**: 4x → 0.6x (fast to slow — decelerate)
> **Reversed**: 0.6x → 4x (slow to fast — accelerate)
> **Combined**: One seamless V-ramp clip

---

## Performance & Reliability Architecture (2026 overhaul)

This app was re-architected to eliminate the systemic "every operation takes ~2 minutes / says *server busy* but actually succeeded" failures. Key design:

- **Email OTP without OnyxBase** — OTP state (hashed, 10-min expiry, 5 attempts) lives in
  [AI SENSE temporary storage](https://aisenseapi.com/services/v1/storage) (24h object TTL, unguessable UUID refs),
  and email delivery goes **directly to MCPEmails** from the server (`MCPEMAILS_API_KEY`) with OnyxBase's
  connected credential as fallback. The API key is server-side only; the backend IP is what MCPEmails sees —
  no client-IP spoofing. Wrong-code retries rotate the temp record (the new ref rides the error response).
- **No false failures** — mutations answer `{ success, data, requestId, durationMs }`, or `202
  { status: "processing", operationId }` for background work. Clients reconcile via `GET /api/operations/{id}`
  and show *Verifying…* instead of a failure. A client timeout is never treated as an operation failure.
- **Idempotency** — mutations accept an `Idempotency-Key` header (replayed results, 409 while in-flight);
  resource ids derive from the uploader's `clientId`; follow edges are one-record-per-relationship.
- **Fast listings** — collection reads are single export calls + tombstone filtering + short server caches
  (`listResourcesFast`), replacing the per-record quorum fan-outs. `/api/follows/list` resolves profiles in
  parallel with server-side pagination (`?page=&limit=`); admin stats are cached aggregates.
- **Follow consistency** — counts derive from the canonical rel-record graph (cached 30s, mutated in place on
  confirmed writes — read-your-write, no `following=1/followers=0` splits).
- **Password reset (fixed)** — a verified reset OTP issues a signed, 10-minute reset token; the reset route
  verifies the token instead of re-reading a consumed OTP record (the old check could never pass).
- **Observability** — every response carries `x-request-id` + `durationMs`; OTPs/passwords/keys are never
  logged. `GET /api/health` reports per-dependency status.

Secrets are documented in [`HANDOFF.md`](./HANDOFF.md) and `.env.example` — never committed.

---

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38B2AC?logo=tailwindcss)
![FFmpeg](https://img.shields.io/badge/FFmpeg-Powered-green?logo=ffmpeg)

---

## Features

- **3 Speed Ramp Modes**:
  - **V-Ramp** — V-shaped decelerate-then-accelerate (4x→0.6x→4x), the classic reverse speed ramp
  - **Linear** — Simple A→B speed transition (e.g. 4x→0.6x)
  - **Custom** — User-defined speed curve with arbitrary control points

- **Video Processing**:
  - FFmpeg-powered server-side processing with continuous speed interpolation
  - Supports MP4, MOV, AVI, WebM, MKV input formats
  - Output formats: MP4 (H.264), MOV, WebM (VP9)
  - Adjustable quality (CRF 0–51), FPS (1–120), encoding presets (ultrafast→veryslow)
  - Audio handling: auto-preserve + adjust, strip, or match speed

- **Full API Access**:
  - REST API with 15+ configurable parameters
  - `GET /api/speedramp` returns complete API documentation
  - `POST /api/speedramp` processes videos and returns binary output
  - `POST /api/analyze` probes video metadata

- **Batch Processing**:
  - Upload multiple videos simultaneously
  - Process all clips at once with progress tracking
  - Download all processed clips in sequence

- **Auto RIFE Frame Interpolation (60fps)**:
  - The slowed (<1x) half of every ramp is automatically smoothed to 60fps by a RIFE model running locally on the user's GPU via WebGPU (onnxruntime-web)
  - Works in the browser — zero server cost, nothing is uploaded, audio-free silent smoothing pass
  - Mobile-safe: one model init per session, 32px auto-padding (vertical reels safe), aggressive tensor/VideoFrame disposal so 20–30 clips run back-to-back
  - Standalone `/rife` page for smoothing any clip by hand, plus automatic FPS detection (24/25/30/60fps sources)

- **Polished UI**:
  - Dark theme with orange/cyan gradient accents
  - Interactive V-ramp visualization with SVG speed graph
  - Video preview with play/pause, mute, fullscreen, original/processed toggle
  - Configurable trim duration with preset shortcuts
  - Real-time processing progress bar
  - Toast notifications for upload/process status

---

## Quick Start

### Prerequisites

- Node.js 20+ (or Bun)
- FFmpeg (optional — `ffmpeg-static` npm package is bundled for serverless deployment)

### Installation

```bash
# Clone and install
git clone <your-repo-url>
cd reverse-speed-ramp
bun install

# Start development server
bun run dev
```

The app runs on **http://localhost:3000**.

### Upload & Process

1. Open the app in your browser
2. Drag & drop or click to upload a video
3. Adjust trim duration and speed config (optional)
4. Click **Process V-Ramp** (or **Process All** for batch)
5. Preview the result with original/processed toggle
6. Download the processed clip

---

## API Reference

### POST /api/analyze

Upload and probe a video file for metadata.

```bash
curl -X POST /api/analyze -F "file=@video.mp4"
```

**Response**:
```json
{
  "id": "uuid",
  "fileName": "uuid.mp4",
  "originalName": "video.mp4",
  "duration": 3.0,
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "codec": "h264",
  "hasAudio": true,
  "audioCodec": "aac"
}
```

### POST /api/speedramp

Process a video with configurable speed ramping. Returns the processed video as a binary file.

```bash
# V-Ramp (default)
curl -X POST /api/speedramp \
  -F "file=@video.mp4" \
  -F 'config={"mode":"vramp","trimDuration":1.0}' \
  -o output.mp4

# Linear 2x→0.5x
curl -X POST /api/speedramp \
  -F "file=@video.mp4" \
  -F 'config={"mode":"linear","startSpeed":2.0,"endSpeed":0.5}' \
  -o output.mp4

# Custom speed curve
curl -X POST /api/speedramp \
  -F "file=@video.mp4" \
  -F 'config={"mode":"custom","speedPoints":[{"time":0,"speed":4},{"time":0.5,"speed":1},{"time":1,"speed":0.6}]}' \
  -o output.mp4
```

### GET /api/speedramp

Returns complete API documentation with all parameters, examples, and processing tips.

```bash
curl /api/speedramp
```

### Configuration Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `mode` | `string` | `"vramp"` | Processing mode: `vramp`, `linear`, or `custom` |
| `trimDuration` | `number` | `1.0` | Source video duration to use (seconds) |
| `trimStart` | `number` | `0` | Start offset for trimming (seconds) |
| `startSpeed` | `number` | `4.0` | Starting speed multiplier |
| `endSpeed` | `number` | `0.6` | Ending speed (linear mode) |
| `rampMid` | `number` | `0.6` | V-bottom speed (vramp mode) |
| `rampEnd` | `number` | `4.0` | End speed for reversed segment |
| `speedPoints` | `array` | `[]` | Custom control points `{time, speed}` |
| `reverse` | `boolean` | `true` | Add reversed + concatenate |
| `outputFps` | `number` | `30` | Output frame rate (1–120) |
| `crf` | `number` | `23` | Quality: 0=lossless, 23=good, 28=acceptable |
| `preset` | `string` | `"ultrafast"` | Encoding speed: ultrafast→veryslow |
| `audioMode` | `string` | `"auto"` | Audio: `auto`, `strip`, or `adjust` |
| `outputFormat` | `string` | `"mp4"` | Format: `mp4`, `mov`, or `webm` |
| `outputScale` | `string` | `null` | Scale e.g. `"1280x720"`, null=original |
| `codec` | `string` | `"libx264"` | Encoder: `libx264`, `libx265`, `libvpx-vp9` |

---

## How It Works

### Speed Ramp Mathematics

The speed ramp uses **continuous logarithmic interpolation** — not step-wise constant speeds. This creates smooth, cinematic transitions:

**setpts formula** (continuous speed change from s₀ to s₁ over duration D):

```
setpts = (D / (Δs · TB)) · log(max(0.0001, 1 + Δs · (PTS - STARTPTS) · TB / (s₀ · D)))
```

where `Δs = s₁ - s₀`, `TB = timebase`, and `PTS = presentation timestamp`.

**Output duration** (integral of 1/s(t)):

```
T_out = (D / Δs) · ln(1 + Δs/s₀)
```

For constant speed (`Δs ≈ 0`): `T_out ≈ D / s₀`

### Processing Pipeline

**V-Ramp mode (optimized)**:

| Step | Operation | FFmpeg Calls |
|------|-----------|--------------|
| 1 | Trim + Forward ramp (4x→0.6x) | 1 |
| 2 | Trim + Reverse (0.6x frame order) | 1 |
| 3 | Reverse speed ramp (0.6x→4x) | 1 |
| 4 | Concatenate forward + reversed | 1 (stream copy) |

**Linear mode (no reverse)**: 1 FFmpeg call — trim + ramp combined

**Linear mode (with reverse)**: 3 calls — ramp, reverse, concat


### Auto RIFE Interpolation Stage (browser-side, post-ramp)

The FFmpeg `setpts` ramp stretches timestamps instead of synthesizing frames, so the slowed half of the ramp (<1x) re-displays existing frames at ~18fps of real content — this is the choppiness users see on ramped slow-motion. Every ramped clip whose config slows below 1x now passes through a second, client-side stage after the server responds:

| Concern | Approach |
|---------|----------|
| Model | RIFE ONNX export at `public/models/rife.onnx`, executed by `onnxruntime-web` on the **WebGPU** execution provider (WASM fallback) |
| Trigger | `shouldInterpolateConfig()` — any vramp/linear/custom ramp whose speeds dip below 1x |
| Frame synthesis | For each adjacent source-frame pair, RIFE predicts the t=0.5 in-between frame → output frame rate doubles (30→60fps) |
| Encoding | WebCodecs `VideoEncoder` (H.264, bitrate scaled to resolution) → `mp4-muxer` packages the MP4 in memory |
| Mobile safety | Single shared `InferenceSession` per app; auto 32px padding for non-divisible resolutions (1080×1920 reels); every tensor/VideoFrame/object-URL disposed immediately after use; >1080p sources downscaled before inference |
| Failure policy | Non-fatal — if WebGPU is missing or inference fails mid-way, the 30fps ramped clip is kept and a toast explains |

Requirements: Chrome/Edge 113+ or Safari 17+ (WebGPU + WebCodecs). The stage is skipped (not an error) on browsers without either. See `public/models/README.md` for the model file contract and where to drop `rife.onnx`.

---

## Project Architecture

```
src/
├── app/
│   ├── page.tsx              # Main UI — upload, preview, config, export
│   └── api/
│       ├── analyze/route.ts  # Video upload + metadata probe
│       └── speedramp/route.ts # Speed ramp processing engine
│       └── process/route.ts  # Deprecated → redirects to /api/speedramp
├── components/
│   ├── upload-zone.tsx       # Drag & drop video upload
│   ├── clip-list.tsx         # Video clip list + management
│   ├── video-preview.tsx     # Video player with controls
│   ├── trim-duration-control.tsx # Trim duration slider + presets
│   ├── export-panel.tsx      # Process/download + full config panel
│   ├── processing-status.tsx # Processing progress indicator
│   ├── process-all.tsx       # Batch processing + download all
│   └── ui/                   # shadcn/ui component library
├── lib/
│   ├── store.ts              # Zustand state management
│   ├── types.ts              # TypeScript interfaces
│   ├── paths.ts              # Platform-aware FFmpeg path resolution
│   └── db.ts                 # Prisma database client
└── hooks/
    └── use-toast.ts          # Toast notification hook
```

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 4 + shadcn/ui |
| State | Zustand (client) |
| Processing | FFmpeg via `ffmpeg-static` npm package |
| Database | Prisma ORM (SQLite — available but unused) |
| Deployment | Vercel, Render/Docker, or local |

---

## Deployment

### Vercel (Serverless)

The project is configured for Vercel deployment using `ffmpeg-static` as a bundled native binary:

1. Push to a git repository connected to Vercel
2. Vercel runs `prisma generate && next build` automatically
3. `ffmpeg-static` is included in `serverExternalPackages` for proper bundling
4. On Vercel, ffprobe is unavailable — the app uses FFmpeg itself for video probing

**Vercel plan limitations**:

| Plan | Max Upload | Timeout | Notes |
|------|-----------|---------|-------|
| Hobby | 4.5 MB | 10s | Too restrictive for most videos |
| Pro | 50 MB | 60s (up to 300s) | Recommended for video processing |

### Render (Docker)

For unrestricted video processing, deploy on Render with the included Dockerfile:

```bash
# Render detects render.yaml automatically
# Uses Docker runtime with system FFmpeg installed
```

**Render free tier**: No body size limits, no timeout constraints for Docker deployments.

### Local Development

```bash
bun run dev    # Start dev server on port 3000
bun run lint   # Check code quality
bun run build  # Production build (not needed for Vercel)
```

---

## Processing Performance

| Video | Duration | V-Ramp Processing | Output Size |
|-------|----------|-------------------|-------------|
| 320×240 3s | 1s trim | 271ms | 174 KB |
| 1920×1080 4s | 1s trim | 2.7s | 2.6 MB |

**Tips for fast processing**:
- Use `ultrafast` preset, 30 FPS, CRF 23
- Keep trim duration short (1–5 seconds for best speed)
- Avoid `slow`/`veryslow` presets for long clips

---

## Environment Configuration

```env
# FFmpeg path (optional — auto-detected)
FFMPEG_PATH=/usr/bin/ffmpeg

# FFprobe path (optional — auto-detected)
FFPROBE_PATH=/usr/bin/ffprobe

# Vercel auto-sets these:
VERCEL=1

# Database (optional — app doesn't require it)
DATABASE_URL=file:./dev.db
```

---

## RGE Hub Platform — Admin Access

The community platform (images / clips / XMLs / profiles) has one admin role.
Admin rights come **only from the admin email address** — usernames and display
names never grant admin, and staff-like names (`railguyedits`, `admin`, …) are
reserved and cannot be registered by anyone.

### How to open the Admin panel (phone or desktop)

1. Open the site: `https://rge-hub.vercel.app` (in any mobile browser on your phone).
2. Log in with the **admin email** (`railguyedits@gmail.com`) + its password.
   - This is the normal login screen — no separate admin URL.
3. After login, an **Admin** entry appears in the sidebar under a **Staff** section.
   - On phone: tap the red floating button (bottom-right) to open the sidebar, then tap **Admin**.
4. The Admin panel shows platform stats, admin XMLs, and recent resources.

> After updating the app, log out and log back in once on your phone so your
> session picks up the latest security rules.

### Changing the admin email

1. Vercel Dashboard → project `rge-hub` → Settings → Environment Variables.
2. Set `ADMIN_EMAIL` to the new admin email (Production + Preview).
3. Redeploy (Deployments → ⋯ → Redeploy) so serverless functions pick it up.
4. Log in with that email — Admin appears automatically.

Optional: `ADMIN_USER_IDS` (comma-separated userIds) allowlists extra admins
without changing the email.

### Admin-only capabilities

- View platform stats (`/api/admin/stats`) and the Admin dashboard.
- Create/manage `admin` XMLs (completely hidden from non-admins).
- Delete any resource; feature resources.

---

## License

MIT
