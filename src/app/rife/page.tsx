'use client';

/**
 * /rife — standalone page for the Local RIFE 2x Smoother card.
 *
 * Reachable directly (deep-linkable) and linked from the Speed Ramp Studio
 * header so users can smooth pre-existing ramped clips by hand.
 */

import React from 'react';
import dynamic from 'next/dynamic';
import { Sparkles, Zap, Cpu, ArrowLeft } from 'lucide-react';
import Link from 'next/link';

// WebGPU/VideoEncoder APIs only exist in the browser — load the card
// client-side only, with a skeleton while the chunk streams in.
const RifeInterpolator = dynamic(
  () => import('@/components/RifeInterpolator'),
  { ssr: false, loading: () => (
    <div className="rounded-3xl border border-white/5 bg-white/[0.02] p-8 text-center text-sm text-neutral-500">
      Loading RIFE smoother…
    </div>
  )}
);

export default function RifePage() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="rounded-3xl border border-white/5 bg-white/[0.02] p-6 lg:p-8 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-violet-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-violet-500/20 border border-cyan-500/20 flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-cyan-400" />
            </div>
            <div>
              <h1 className="font-serif-display text-2xl lg:text-3xl text-white leading-tight">
                RIFE Frame Interpolation
              </h1>
              <p className="text-[10px] font-mono-display uppercase tracking-[0.2em] text-neutral-500 mt-1">
                30fps → 60fps, locally on your GPU
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/5">
              <Cpu className="w-3 h-3 text-cyan-400" />
              <span className="text-[10px] font-mono-display uppercase tracking-[0.2em] text-neutral-400">
                WebGPU · No upload
              </span>
            </div>
            <Link href="/" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/5 text-[10px] font-mono-display uppercase tracking-[0.2em] text-neutral-400 hover:text-white transition-colors">
              <ArrowLeft className="w-3 h-3" /> Studio
            </Link>
          </div>
        </div>
      </section>

      {/* Tool card */}
      <div className="rounded-3xl border border-white/5 bg-white/[0.02] p-4 lg:p-6">
        <RifeInterpolator />
      </div>

      {/* Explainer */}
      <section className="rounded-3xl border border-white/5 bg-white/[0.02] p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-violet-400" />
          <h2 className="font-serif-display text-lg text-white">Why interpolate?</h2>
        </div>
        <p className="text-sm text-neutral-400 leading-relaxed">
          The speed-ramp engine stretches timestamps with FFmpeg <code className="font-mono-display text-cyan-400/80">setpts</code>, so the slowed half of every V-ramp simply re-displays the frames that already exist — a 0.6x section plays ~18 real frames per second and looks choppy. RIFE (Real-Time Intermediate Flow Estimation) estimates the motion between each pair of adjacent frames and synthesizes the missing in-between frame, doubling the effective frame rate to 60fps so slow-motion stays smooth.
        </p>
        <p className="text-sm text-neutral-400 leading-relaxed">
          Everything runs on your device: the ONNX model is executed by <code className="font-mono-display text-cyan-400/80">onnxruntime-web</code> on WebGPU, frames are encoded to H.264 with WebCodecs, and the MP4 is packaged by <code className="font-mono-display text-cyan-400/80">mp4-muxer</code> — no server round-trip, no upload. This is the same engine the Speed Ramp Studio now applies automatically to slowed ramp sections.
        </p>
      </section>
    </div>
  );
}
