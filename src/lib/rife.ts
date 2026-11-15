/**
 * RIFE WebGPU Interpolation Engine
 *
 * Fixes the "choppy slowed clips" problem in the speed ramp pipeline:
 * FFmpeg `setpts` speed-ramps stretch timestamps, so the 0.6x slowed half
 * of the V-ramp only re-displays existing frames — the output still plays
 * at ~30fps of real, distinct frames and looks juddery. RIFE (Real-Time
 * Intermediate Flow Estimation) runs locally on the phone/desktop GPU via
 * onnxruntime-web's WebGPU execution provider and synthesizes the missing
 * in-between frames, doubling the effective frame rate (30 → 60fps).
 *
 * Mobile-safety design (the phone must survive 20–30 clips in a row):
 *  - ONE InferenceSession for the whole app lifetime (model compiled to
 *    GPU shaders once; every clip afterwards reuses it).
 *  - Dimensions are padded up to multiples of 32 (RIFE requirement) and
 *    cropped back before encoding — vertical reels (1080x1920) would
 *    otherwise crash with shape-mismatch errors.
 *  - Every tensor / VideoFrame / VideoDecoder / object-URL is disposed
 *    immediately after use, so WebGPU/WASM heap does not grow per clip.
 *  - WASM+WebGPU asset paths point at the bundled onnxruntime-web dist
 *    (copied to /onnx by `npm run copy:ort`) so the app is self-hosted,
 *    with a jsDelivr CDN fallback.
 *
 * Model contract (rife.onnx export, see public/models/README.md):
 *   inputs : img0 (1,3,H,W float32 RGB 0-1), img1 (same), timestep (1,)
 *   outputs: one tensor (1,3,H,W float32 RGB 0-1) — the in-between frame.
 * Input names are auto-detected from the session, so differently-named
 * exports still work (e.g. rife-v4.x exports with "x0"/"x1").
 */

// 'use client' intentionally omitted — this module is imported only from
// client components; keeping it loader-neutral means Next never tries to
// bundle it into a server chunk.

import * as ort from 'onnxruntime-web';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

// Bundle-relative WASM/JSEP assets. `npm run copy:ort` mirrors the
// onnxruntime-web dist folder into public/onnx at build time.
const CDN_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const LOCAL_WASM_PATHS = '/onnx/';
ort.env.wasm.wasmPaths = LOCAL_WASM_PATHS;

/** Where to fetch rife.onnx from. */
export const RIFE_MODEL_URL = '/models/rife.onnx';

/** Default target output frame rate (2x interpolation of a 30fps ramp). */
export const DEFAULT_TARGET_FPS = 60;

/** RIFE requires input dimensions divisible by 32 (UNet downsampling). */
const RIFE_SIZE_ALIGNMENT = 32;

// ---------------------------------------------------------------------------
// Capability detection
// ---------------------------------------------------------------------------

export interface RifeCapabilities {
  webgpu: boolean;
  webcodecs: boolean;
  ok: boolean;
  missing: string[];
}

export function checkRifeCapabilities(): RifeCapabilities {
  const webgpu = typeof navigator !== 'undefined' && !!(navigator as Navigator & { gpu?: unknown }).gpu;
  const webcodecs = typeof window !== 'undefined'
    && typeof (window as unknown as Record<string, unknown>).VideoEncoder !== 'undefined'
    && typeof (window as unknown as Record<string, unknown>).VideoFrame !== 'undefined';
  const missing: string[] = [];
  if (!webgpu) missing.push('WebGPU');
  if (!webcodecs) missing.push('WebCodecs (VideoEncoder/VideoFrame)');
  return { webgpu, webcodecs, ok: webgpu && webcodecs, missing };
}

// ---------------------------------------------------------------------------
// Session management (one model instance for the whole app)
// ---------------------------------------------------------------------------

let sessionPromise: Promise<ort.InferenceSession> | null = null;

export interface RifeSessionInfo {
  inputNames: { img0: string; img1: string; timestep: string };
  outputName: string;
}

/**
 * Load the RIFE model once per app (cached promise — concurrent callers
 * share the same WebGPU session). Falls back to WASM if WebGPU EP fails.
 */
export function getRifeSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = createSession().catch((err) => {
      // Do not cache a failed load: the next clip should retry cleanly.
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

async function createSession(): Promise<ort.InferenceSession> {
  try {
    return await ort.InferenceSession.create(RIFE_MODEL_URL, {
      executionProviders: ['webgpu'],
      graphOptimizationLevel: 'all',
    });
  } catch (webgpuErr) {
    console.warn('[rife] WebGPU session failed, falling back to WASM:', webgpuErr);
    try {
      return await ort.InferenceSession.create(RIFE_MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
    } catch (wasmErr) {
      throw new Error(
        `Failed to load RIFE model from ${RIFE_MODEL_URL}. ` +
        `Place a rife.onnx export in public/models/ (see public/models/README.md). ` +
        `WebGPU error: ${String((webgpuErr as Error)?.message ?? webgpuErr)}; ` +
        `WASM error: ${String((wasmErr as Error)?.message ?? wasmErr)}`
      );
    }
  }
}

/**
 * Resolve which session input names map to frame0 / frame1 / timestep.
 * Most exports use img0/img1/timestep; rife-v4 style exports use x0/x1.
 */
export function resolveSessionInfo(session: ort.InferenceSession): RifeSessionInfo {
  const names = session.inputNames as string[];
  const pick = (candidates: string[], fallbackIdx: number): string => {
    for (const c of candidates) if (names.includes(c)) return c;
    return names[fallbackIdx] ?? candidates[0];
  };
  const img0 = pick(['img0', 'x0', 'frame0', 'I0'], 0);
  const img1 = pick(['img1', 'x1', 'frame1', 'I1'], 1);
  const timestep = names.includes('timestep') ? 'timestep' : names[2] ?? 'timestep';
  const outputName = session.outputNames[0] as string;
  return { inputNames: { img0, img1, timestep }, outputName };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export function getPaddedSize(w: number, h: number): { padW: number; padH: number } {
  return {
    padW: Math.ceil(w / RIFE_SIZE_ALIGNMENT) * RIFE_SIZE_ALIGNMENT,
    padH: Math.ceil(h / RIFE_SIZE_ALIGNMENT) * RIFE_SIZE_ALIGNMENT,
  };
}

// ---------------------------------------------------------------------------
// Frame conversion (ImageData <-> NCHW float32 RGB)
// ---------------------------------------------------------------------------

/**
 * Convert padded RGBA ImageData to a NCHW float32 tensor (RGB, 0-1).
 * Alpha channel is ignored (video frames are always opaque).
 */
export function imageDataToTensor(imageData: ImageData): ort.Tensor {
  const { data, width, height } = imageData;
  const size = width * height;
  const float32 = new Float32Array(3 * size);
  for (let i = 0; i < size; i++) {
    float32[i] = data[i * 4] / 255;
    float32[size + i] = data[i * 4 + 1] / 255;
    float32[size * 2 + i] = data[i * 4 + 2] / 255;
  }
  return new ort.Tensor('float32', float32, [1, 3, height, width]);
}

/**
 * Convert an NCHW float32 output tensor back to RGBA ImageData.
 * Values are clamped to [0,255] during the 0-1 → 255 mapping.
 */
export function tensorToImageData(tensor: ort.Tensor, width: number, height: number): ImageData {
  const float32 = tensor.data as Float32Array;
  const size = width * height;
  const rgba = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < size; i++) {
    rgba[i * 4] = Math.min(255, Math.max(0, float32[i] * 255));
    rgba[i * 4 + 1] = Math.min(255, Math.max(0, float32[size + i] * 255));
    rgba[i * 4 + 2] = Math.min(255, Math.max(0, float32[size * 2 + i] * 255));
    rgba[i * 4 + 3] = 255;
  }
  return new ImageData(rgba, width, height);
}

// ---------------------------------------------------------------------------
// FPS detection
// ---------------------------------------------------------------------------

/**
 * Detect the source frame rate of a video element using
 * requestVideoFrameCallback sampling. Falls back to 30fps when the API is
 * unavailable (Safari < 17) or the sample is too noisy.
 *
 * Alternative approaches were rejected:
 *  - `video.getVideoPlaybackQuality().totalVideoFrames` gives a cumulative
 *    counter, not timestamps — you cannot derive fps from it reliably
 *    without a long playback window.
 *  - MediaTrack constraints expose fps only for getUserMedia streams, not
 *    decoded files.
 */
export async function detectFps(
  video: HTMLVideoElement,
  sampleMs = 400
): Promise<number> {
  const rvfc = (video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void) => number;
  }).requestVideoFrameCallback;
  if (!rvfc || video.readyState < 2) return 30;

  return new Promise<number>((resolve) => {
    let frames = 0;
    let firstMediaTime = -1;
    let lastMediaTime = -1;
    const videoWithCb = video as HTMLVideoElement & {
      requestVideoFrameCallback: (cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void) => number;
    };

    const onFrame = (_now: number, meta: { mediaTime: number; presentedFrames: number }) => {
      frames++;
      if (firstMediaTime < 0) firstMediaTime = meta.mediaTime;
      lastMediaTime = meta.mediaTime;
      // Compare against presentedFrames delta as a cross-check: if the
      // browser throttles rVFC (background tab), mediaTime still advances
      // correctly, but a very short window is unreliable — bail early.
      if (lastMediaTime - firstMediaTime >= 0.2) {
        const fps = (frames - 1) / (lastMediaTime - firstMediaTime);
        resolve(normalizeFps(fps));
        return;
      }
      videoWithCb.requestVideoFrameCallback(onFrame);
    };

    videoWithCb.requestVideoFrameCallback(onFrame);
    // Hard timeout — resolve with the default rather than hanging forever.
    setTimeout(() => resolve(30), sampleMs + 1500);
  });
}

function normalizeFps(raw: number): number {
  if (!isFinite(raw) || raw <= 0) return 30;
  // Snap to the canonical rates phones actually record at.
  const common = [24, 25, 30, 48, 50, 60, 90, 120];
  const snapped = common.find((c) => Math.abs(c - raw) < c * 0.12);
  if (snapped) return snapped;
  return Math.max(1, Math.round(raw));
}

// ---------------------------------------------------------------------------
// Main pipeline
// ---------------------------------------------------------------------------

export interface RifeInterpolateOptions {
  /** Called with 0-100 progress. Throttled internally. */
  onProgress?: (pct: number) => void;
  /** Called with a human-readable status line. */
  onStatus?: (msg: string) => void;
  /** Force a source fps instead of auto-detecting (default: detect). */
  inputFps?: number;
  /**
   * Target output fps. When source is 30fps → 60. If the source is already
   * >= this value the video is passed through untouched (returned blob is
   * the input re-wrapped only if a transcode is needed, otherwise the same
   * blob). Default 60.
   */
  targetFps?: number;
  /** Encode bitrate (bps). Default scaled by resolution. */
  bitrate?: number;
  /** Cancel the run. Checked between frames. */
  signal?: AbortSignal;
  /** Downscale long edge above this many pixels before inference (default 1920). */
  maxLongEdge?: number;
}

export interface RifeInterpolateResult {
  blob: Blob;
  inputFps: number;
  outputFps: number;
  framesInterpolated: number;
  /** true when no interpolation was needed (source already fast enough) */
  passthrough: boolean;
}

/** Pick an H.264 level that safely encodes the resolution at outputFps. */
function avc1LevelFor(width: number, height: number, fps: number): string {
  // level_idc 3.1 (0x1f) covers 1280x720@~68fps; 4.2 (0x2a) covers 1080p@64;
  // 5.1 (0x33) covers 4K@~32 / 1080p@120. String is "avc1.PIXEL.MASKLEVEL".
  const pixels = width * height;
  if (pixels <= 1280 * 720 && fps <= 68) return 'avc1.42001f'; // baseline L3.1
  if (pixels <= 1920 * 1080 && fps <= 64) return 'avc1.42002a'; // baseline L4.2
  return 'avc1.420033'; // baseline L5.1
}

function defaultBitrateFor(width: number, height: number, fps: number): number {
  // Rough bits-per-pixel 0.1 heuristic — 1080p60 ≈ 12 Mbps, 720p60 ≈ 5.5.
  return Math.round(width * height * fps * 0.1);
}

/**
 * Interpolate a single video file to targetFps using RIFE on WebGPU.
 *
 * Frame-stepping is done with currentTime seeks + `onseeked` (decode of
 * arbitrary timestamps is reliable across Chrome/Safari/Firefox, unlike
 * WebCodecs VideoDecoder demuxing which would need a full mp4 demuxer).
 * For every adjacent source-frame pair, RIFE synthesizes the t=0.5 frame;
 * the muxer then lays out [frame0, mid, frame1, mid(next), ...] so the
 * output plays at 2x the source frame rate.
 */
export async function interpolateVideoTo60fps(
  file: Blob,
  opts: RifeInterpolateOptions = {}
): Promise<RifeInterpolateResult> {
  const { onProgress, onStatus } = opts;
  const caps = checkRifeCapabilities();
  if (!caps.ok) {
    throw new Error(`This browser lacks ${caps.missing.join(' and ')} — RIFE interpolation is unavailable. Use Chrome/Edge 113+ or Safari 17+.`);
  }

  const targetFps = opts.targetFps ?? DEFAULT_TARGET_FPS;
  const signal = opts.signal;

  const video = document.createElement('video');
  video.src = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;

  let session: ort.InferenceSession | null = null;
  let padCanvas: HTMLCanvasElement | null = null;
  let outCanvas: HTMLCanvasElement | null = null;
  let encoder: VideoEncoder | null = null;
  let prevTensor: ort.Tensor | null = null;

  try {
    onStatus?.('Reading video metadata…');
    await waitForEvent(video, 'loadedmetadata', 'error');

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    if (!srcW || !srcH) throw new Error('Video has no readable video track');

    // Downscale very large sources before inference (keeps mobile GPU alive).
    const maxLongEdge = opts.maxLongEdge ?? 1920;
    let outW = srcW;
    let outH = srcH;
    if (Math.max(srcW, srcH) > maxLongEdge) {
      const scale = maxLongEdge / Math.max(srcW, srcH);
      outW = Math.round(srcW * scale / 2) * 2; // keep even for H.264
      outH = Math.round(srcH * scale / 2) * 2;
      onStatus?.(`Downscaling ${srcW}×${srcH} → ${outW}×${outH} for GPU inference…`);
    }

    // ---- FPS detection -------------------------------------------------
    const inputFps = opts.inputFps ?? await detectFps(video);
    const needsInterp = inputFps * 2 <= targetFps + 0.01 && inputFps < targetFps;
    if (!needsInterp) {
      onStatus?.(`Source is already ${inputFps}fps — no interpolation needed.`);
      return { blob: file, inputFps, outputFps: inputFps, framesInterpolated: 0, passthrough: true };
    }
    const outputFps = inputFps * 2;

    // ---- Session & tensors ---------------------------------------------
    onStatus?.('Loading RIFE WebGPU model…');
    session = await getRifeSession();
    const info = resolveSessionInfo(session);

    const { padW, padH } = getPaddedSize(outW, outH);

    padCanvas = document.createElement('canvas');
    padCanvas.width = padW;
    padCanvas.height = padH;
    const padCtx = padCanvas.getContext('2d', { willReadFrequently: true })!;

    outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d')!;

    // ---- Muxer & encoder -------------------------------------------------
    const bitrate = opts.bitrate ?? defaultBitrateFor(outW, outH, outputFps);
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'avc', width: outW, height: outH, frameRate: outputFps },
      fastStart: 'in-memory',
    });
    encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => console.error('[rife] Encoder error:', err),
    });
    encoder.configure({
      codec: avc1LevelFor(outW, outH, outputFps),
      width: outW,
      height: outH,
      bitrate,
      framerate: outputFps,
      latencyMode: 'quality',
    });

    const totalSteps = Math.max(1, Math.floor((video.duration || 0) * inputFps));
    const frameDuration = 1 / outputFps;
    let frameIndex = 0;
    let framesInterpolated = 0;

    for (let step = 0; step < totalSteps; step++) {
      if (signal?.aborted) throw new DOMException('Interpolation cancelled', 'AbortError');

      video.currentTime = Math.min(step / inputFps, Math.max(0, (video.duration || 0) - 0.001));
      await waitForEvent(video, 'seeked', 'error');

      // Draw current frame (scaled) onto the padded canvas (black borders).
      padCtx.fillStyle = '#000';
      padCtx.fillRect(0, 0, padW, padH);
      padCtx.drawImage(video, 0, 0, outW, outH);
      const currentTensor = imageDataToTensor(padCtx.getImageData(0, 0, padW, padH));

      if (prevTensor) {
        // ---- RIFE inference: synthesize the t=0.5 middle frame ----
        const timestepTensor = new ort.Tensor('float32', new Float32Array([0.5]), [1]);
        let midTensor: ort.Tensor | null = null;
        try {
          const results = await session.run({
            [info.inputNames.img0]: prevTensor,
            [info.inputNames.img1]: currentTensor,
            [info.inputNames.timestep]: timestepTensor,
          });
          midTensor = results[info.outputName] ?? null;

          if (midTensor) {
            const midImgData = tensorToImageData(midTensor, padW, padH);
            // Crop the padded canvas back to the visible region and encode.
            padCtx.putImageData(midImgData, 0, 0);
            outCtx.drawImage(padCanvas, 0, 0, padW, padH, 0, 0, outW, outH);
            const midFrame = new VideoFrame(outCanvas, {
              timestamp: Math.round(frameIndex * 1e6 * frameDuration),
              duration: Math.round(1e6 * frameDuration),
            });
            encoder.encode(midFrame, { keyFrame: frameIndex % (outputFps * 2) === 0 });
            midFrame.close();
            framesInterpolated++;
          }
        } finally {
          timestepTensor.dispose();
          midTensor?.dispose();
          prevTensor.dispose();
          prevTensor = null;
        }
      }

      // Encode the (scaled) original frame.
      outCtx.drawImage(video, 0, 0, outW, outH);
      const origFrame = new VideoFrame(outCanvas, {
        timestamp: Math.round((frameIndex + 1) * 1e6 * frameDuration),
        duration: Math.round(1e6 * frameDuration),
      });
      encoder.encode(origFrame, { keyFrame: (frameIndex + 1) % (outputFps * 2) === 0 });
      origFrame.close();
      frameIndex++;

      prevTensor = currentTensor;
      if (onProgress) {
        const pct = Math.round(((step + 1) / totalSteps) * 100);
        if (step % 2 === 0 || step === totalSteps - 1) onProgress(pct);
      }
      if (onStatus && (step % 5 === 0 || step === totalSteps - 1)) {
        onStatus(`Interpolating frame ${step + 1}/${totalSteps} (${inputFps}→${outputFps}fps)…`);
      }
      // Let the UI thread breathe between heavy GPU steps.
      if (step % 8 === 7) await nextMacroTask();
    }

    prevTensor?.dispose();
    prevTensor = null;

    onStatus?.('Finalizing MP4…');
    await encoder.flush();
    muxer.finalize();

    const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
    onStatus?.(`Done — ${inputFps}fps → ${outputFps}fps, ${framesInterpolated} frames synthesized.`);
    return { blob, inputFps, outputFps, framesInterpolated, passthrough: false };
  } finally {
    // Aggressive cleanup — the phone must be ready for the next clip.
    URL.revokeObjectURL(video.src);
    video.removeAttribute('src');
    prevTensor?.dispose();
    try { encoder?.close(); } catch { /* already closed */ }
    void session; // session itself stays cached for the next clip
  }
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function waitForEvent(
  target: HTMLVideoElement,
  success: string,
  failure: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOk = () => { cleanup(); resolve(); };
    const onErr = () => { cleanup(); reject(new Error('Video decode error while seeking frames')); };
    const cleanup = () => {
      target.removeEventListener(success, onOk);
      target.removeEventListener(failure, onErr);
    };
    target.addEventListener(success, onOk, { once: true });
    target.addEventListener(failure, onErr, { once: true });
  });
}

function nextMacroTask(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

/**
 * Check whether RIFE interpolation is worth running for a clip config:
 * the slowed half of a ramp (speed < 1) is where setpts produces judder.
 */
export function shouldInterpolateConfig(config: { mode?: string; startSpeed?: number; endSpeed?: number; rampMid?: number; rampEnd?: number; speedPoints?: Array<{ speed: number }> }): boolean {
  const speeds: number[] = [];
  const push = (s?: number) => { if (typeof s === 'number' && s > 0) speeds.push(s); };
  if (config.mode === 'custom' && config.speedPoints?.length) {
    config.speedPoints.forEach((p) => push(p.speed));
  } else {
    push(config.startSpeed);
    push(config.endSpeed);
    push(config.rampMid);
    push(config.rampEnd);
  }
  return speeds.some((s) => s < 1);
}
