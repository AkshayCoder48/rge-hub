'use client';

/**
 * RifeInterpolator.jsx — Local RIFE 2x Smoother (WebGPU)
 *
 * Standalone card for smoothing a single clip: picks any video file,
 * doubles its frame rate with the RIFE model running locally on the GPU
 * (via the shared session in src/lib/rife.ts), and offers the resulting
 * 60fps MP4 for download. No server round-trip, no upload.
 *
 * Mobile-safe by design:
 *  - Reuses the app-wide WebGPU session (single model init, ever).
 *  - Pads to multiples of 32 / crops back — vertical reels (1080×1920)
 *    would otherwise crash RIFE with shape mismatches.
 *  - Every tensor / VideoFrame / blob-URL is disposed immediately, so
 *    20–30 clips can be processed back-to-back on a phone.
 *  - Automatic source-FPS detection (24/25/30/60fps inputs handled).
 *  - "Next clip" reset clears the input and the previous blob URL.
 */

import React, { useState, useRef } from 'react';
import { Sparkles, Loader2, Download, RefreshCw, AlertCircle, Cpu } from 'lucide-react';
import { useRifePipeline } from '@/hooks/use-rife-pipeline';
import { useToast } from '@/hooks/use-toast';

export default function RifeInterpolator() {
  const { caps, isReady, loadError, isWorking, progress, status, interpolate } = useRifePipeline();
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [resultInfo, setResultInfo] = useState(null);
  const fileInputRef = useRef(null);
  const { toast } = useToast();

  const disabled = !caps.ok || !isReady || isWorking;

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Revoke the previous clip's blob URL to free mobile RAM immediately.
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    setDownloadUrl(null);
    setResultInfo(null);

    try {
      const result = await interpolate(file);
      if (result.passthrough) {
        toast({
          title: 'No interpolation needed',
          description: `Source is already ${result.inputFps}fps — nothing to smooth.`,
        });
      } else {
        const url = URL.createObjectURL(result.blob);
        setDownloadUrl(url);
        setResultInfo(result);
        toast({
          title: 'Clip smoothed',
          description: `${result.inputFps}fps → ${result.outputFps}fps · ${result.framesInterpolated} frames synthesized.`,
        });
      }
    } catch (err) {
      toast({
        title: 'RIFE interpolation failed',
        description: err?.message || String(err),
        variant: 'destructive',
      });
    }
    e.target.value = '';
  };

  /** "Next Clip" reset — clears input, download URL and forces GC. */
  const handleNextClip = () => {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    setDownloadUrl(null);
    setResultInfo(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="rounded-3xl border border-white/5 bg-white/[0.02] p-6 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-cyan-400" />
        <h3 className="font-serif-display text-lg text-white">Local RIFE 2x Smoother (WebGPU)</h3>
        <span className="ml-auto flex items-center gap-1 text-[10px] font-mono-display uppercase tracking-[0.15em] text-neutral-500">
          <Cpu className="w-3 h-3 text-cyan-400/60" />
          {caps.ok ? (isReady ? 'GPU ready' : 'Loading…') : 'Unsupported'}
        </span>
      </div>

      {/* Capability / status line */}
      <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-white/[0.02] border border-white/5">
        {loadError || !caps.ok ? (
          <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
        ) : (
          <Loader2 className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isWorking ? 'text-violet-400 animate-spin' : 'text-neutral-600'}`} />
        )}
        <p className="text-xs text-neutral-400 font-mono-display break-words">
          {loadError || (!caps.ok ? `This browser lacks ${caps.missing.join(' and ')} — use Chrome/Edge 113+ or Safari 17+.` : status)}
        </p>
      </div>

      {/* File picker */}
      <label className={`block rounded-2xl border-2 border-dashed transition-all duration-300 ease-snap p-8 text-center cursor-pointer ${
        disabled
          ? 'border-white/5 bg-transparent cursor-not-allowed opacity-50'
          : 'border-white/10 bg-white/[0.02] hover:border-cyan-500/40 hover:bg-white/[0.03]'
      }`}>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          disabled={disabled}
          onChange={handleFileChange}
          className="hidden"
        />
        <div className="flex flex-col items-center gap-2">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-cyan-400" />
          </div>
          <p className="text-sm text-neutral-300 font-medium">
            {isWorking ? 'Interpolating…' : 'Select a clip to smooth (2x FPS)'}
          </p>
          <p className="text-[10px] font-mono-display uppercase tracking-[0.2em] text-neutral-600">
            Runs locally · nothing is uploaded
          </p>
        </div>
      </label>

      {/* Progress */}
      {isWorking && (
        <div className="space-y-1.5">
          <div className="w-full h-1.5 rounded-full bg-white/5 overflow-hidden">
            <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-500 ease-snap" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-[10px] font-mono-display text-neutral-500 text-center">{progress}%</p>
        </div>
      )}

      {/* Download */}
      {downloadUrl && resultInfo && (
        <div className="space-y-2 animate-fade-in">
          <div className="flex items-center gap-2 text-[10px] font-mono-display text-neutral-500">
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400">{resultInfo.inputFps}fps → {resultInfo.outputFps}fps</span>
            <span className="px-2 py-0.5 rounded-full bg-white/5 text-neutral-500">{resultInfo.framesInterpolated} frames synthesized</span>
          </div>
          <div className="flex gap-2">
            <a
              href={downloadUrl}
              download={`smoothed_${Date.now()}.mp4`}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium bg-gradient-to-r from-violet-500 to-cyan-500 text-white hover:from-violet-400 hover:to-cyan-400 shadow-[0_0_20px_-5px_rgba(139,92,246,0.4)] transition-all duration-300 ease-snap"
            >
              <Download className="w-4 h-4" /> Download {resultInfo.outputFps}fps MP4
            </a>
            <button
              onClick={handleNextClip}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium bg-white/[0.03] text-neutral-300 border border-white/5 hover:bg-white/[0.06] transition-all duration-300 ease-snap"
            >
              <RefreshCw className="w-4 h-4" /> Next Clip
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
