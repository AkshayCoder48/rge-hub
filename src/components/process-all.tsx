'use client';

import React, { useState, useCallback } from 'react';
import { useAppStore } from '@/lib/store';
import { PlayCircle, Loader2, CheckCircle2, AlertCircle, Film, Combine, Download, Sparkles } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { uploadInChunks, DIRECT_UPLOAD_LIMIT } from '@/lib/chunked-client';
import { shouldInterpolateConfig, checkRifeCapabilities } from '@/lib/rife';

interface ProcessAllProgress {
  clipId: string;
  clipName: string;
  status: 'pending' | 'processing' | 'interpolating' | 'done' | 'error';
  error?: string;
}

export function ProcessAll() {
  const clips = useAppStore((s) => s.clips);
  const setClipStatus = useAppStore((s) => s.setClipStatus);
  const setClipProcessedBlob = useAppStore((s) => s.setClipProcessedBlob);
  const setProcessingState = useAppStore((s) => s.setProcessingState);
  const processingState = useAppStore((s) => s.processingState);
  const { toast } = useToast();
  const [isProcessingAll, setIsProcessingAll] = useState(false);
  const [progressItems, setProgressItems] = useState<ProcessAllProgress[]>([]);

  const processableClips = clips.filter((c) => c.status === 'ready' || c.status === 'error');

  const handleProcessAll = useCallback(async () => {
    if (processableClips.length === 0) return;

    const clipsWithoutFile = processableClips.filter((c) => !c.originalFile);
    if (clipsWithoutFile.length > 0) {
      toast({
        title: 'Some clips missing original files',
        description: `${clipsWithoutFile.length} clip(s) need to be re-uploaded.`,
        variant: 'destructive',
      });
      return;
    }

    setIsProcessingAll(true);

    const items = processableClips.map((c) => ({
      clipId: c.id, clipName: c.originalName, status: 'pending' as const,
    }));
    setProgressItems(items);

    let successCount = 0;
    let failCount = 0;
    let smoothedCount = 0;

    // RIFE interpolation only works on WebGPU-capable browsers — when it is
    // unavailable the batch degrades gracefully to the plain FFmpeg ramp.
    const rifeCaps = checkRifeCapabilities();

    for (let i = 0; i < processableClips.length; i++) {
      const clip = processableClips[i];
      setProgressItems((prev) => prev.map((p) => p.clipId === clip.id ? { ...p, status: 'processing' } : p));
      setClipStatus(clip.id, 'processing');
      setProcessingState({ isProcessing: true, progress: Math.round((i / processableClips.length) * 100), currentClipId: clip.id, message: `Processing ${i + 1}/${processableClips.length}` });

      try {
        const apiConfig = {
          ...clip.config,
          trimDuration: clip.trimDuration,
        };
        // Large files go chunked (defeats the ~4.5MB Vercel request cap).
        let response: Response;
        if (clip.originalFile!.size <= DIRECT_UPLOAD_LIMIT) {
          const formData = new FormData();
          formData.append('file', clip.originalFile!);
          formData.append('config', JSON.stringify(apiConfig));

          response = await fetch('/api/speedramp', {
            method: 'POST',
            body: formData,
          });
        } else {
          const { uploadId } = await uploadInChunks(clip.originalFile!);
          response = await fetch('/api/speedramp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId, config: apiConfig }),
          });
        }

        if (!response.ok) {
          let errorMsg = 'Failed to process video';
          try {
            const errorData = await response.json();
            errorMsg = errorData.error || errorMsg;
          } catch { /* ignore */ }
          throw new Error(errorMsg);
        }

        let blob = await response.blob();

        // ---- AUTO RIFE INTERPOLATION (60fps smoothing stage) ----
        // The FFmpeg setpts ramp re-displays frames in the slowed half of
        // the ramp (<1x), which is exactly where the choppy judder the
        // user reports comes from. When the config slows any segment below
        // 1x AND the browser has WebGPU + WebCodecs, RIFE synthesizes the
        // missing in-between frames on the GPU and doubles the output to
        // 60fps. Audio is intentionally dropped in this stage (the muxer
        // only carries video; setpts-ramped audio already drifts).
        const wantsSmooth = shouldInterpolateConfig(clip.config);
        if (wantsSmooth && rifeCaps.ok) {
          setProgressItems((prev) => prev.map((p) => p.clipId === clip.id ? { ...p, status: 'interpolating' } : p));
          setProcessingState({ isProcessing: true, currentClipId: clip.id, message: `RIFE-smoothing ${i + 1}/${processableClips.length} (30→60fps)` });
          try {
            const { interpolateVideoTo60fps } = await import('@/lib/rife');
            const result = await interpolateVideoTo60fps(blob, {
              onProgress: (pct) => setProcessingState({
                isProcessing: true,
                currentClipId: clip.id,
                progress: Math.round(((i + pct / 100) / processableClips.length) * 100),
                message: `RIFE ${pct}% — ${clip.originalName}`,
              }),
            });
            if (!result.passthrough) {
              blob = result.blob;
              smoothedCount++;
            }
          } catch (rifeErr) {
            // Non-fatal: keep the 30fps ramped clip if RIFE fails mid-way.
            console.warn('[ProcessAll] RIFE interpolation failed, keeping 30fps ramped clip:', rifeErr);
            toast({
              title: 'RIFE smoothing skipped',
              description: `${clip.originalName}: ${(rifeErr as Error)?.message || 'GPU interpolation failed'} — 30fps ramped clip kept.`,
              variant: 'destructive',
            });
          }
        }

        setClipProcessedBlob(clip.id, blob);
        setClipStatus(clip.id, 'done');
        setProgressItems((prev) => prev.map((p) => p.clipId === clip.id ? { ...p, status: 'done' } : p));
        successCount++;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed';
        setClipStatus(clip.id, 'error', message);
        setProgressItems((prev) => prev.map((p) => p.clipId === clip.id ? { ...p, status: 'error', error: message } : p));
        failCount++;
      }
    }

    setProcessingState({ isProcessing: false, progress: 100, currentClipId: null, message: '' });
    setIsProcessingAll(false);
    toast({ title: 'Batch processing complete', description: `${successCount} succeeded, ${failCount} failed${smoothedCount > 0 ? `, ${smoothedCount} smoothed to 60fps via RIFE` : ''}.`, variant: failCount > 0 ? 'destructive' : 'default' });
  }, [processableClips, setClipStatus, setClipProcessedBlob, setProcessingState, toast]);

  const handleDownloadAll = useCallback(async () => {
    const doneClips = clips.filter((c) => c.status === 'done' && c.processedBlob);
    if (doneClips.length === 0) return;

    for (const clip of doneClips) {
      if (clip.processedBlob) {
        const url = URL.createObjectURL(clip.processedBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `speedramp_${clip.originalName.replace(/\.[^/.]+$/, '')}.mp4`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    }
  }, [clips]);

  if (clips.length === 0) return null;
  const doneCount = clips.filter((c) => c.status === 'done' && c.processedBlob).length;

  return (
    <div className="rounded-3xl border border-white/5 bg-white/[0.02] p-5">
      <div className="flex items-center gap-2 mb-4">
        <Film className="w-4 h-4 text-violet-400" />
        <h3 className="text-[10px] font-mono-display uppercase tracking-[0.2em] text-neutral-400">Batch Process</h3>
        <span className="text-xs font-mono-display text-neutral-500 ml-auto">{doneCount}/{clips.length}</span>
      </div>

      {progressItems.length > 0 && (
        <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto custom-scrollbar">
          {progressItems.map((item) => (
            <div key={item.clipId} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.02] border border-white/5">
              {item.status === 'pending' && <div className="w-4 h-4 rounded-full border border-white/10 shrink-0" />}
              {(item.status === 'processing' || item.status === 'interpolating') && <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />}
              {item.status === 'done' && <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />}
              {item.status === 'error' && <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />}
              {item.status === 'interpolating' ? (
                <Sparkles className="w-3 h-3 text-cyan-400 shrink-0" />
              ) : (
                <Combine className="w-3 h-3 text-neutral-600 shrink-0" />
              )}
              <span className="text-xs text-neutral-400 truncate flex-1">{item.clipName}</span>
              {(item.status === 'processing' || item.status === 'interpolating') && <span className="text-[10px] font-mono-display text-violet-400 animate-pulse">{item.status === 'interpolating' ? 'RIFE 60fps…' : 'Processing...'}</span>}
              {item.status === 'done' && <span className="text-[10px] font-mono-display text-cyan-400">Done</span>}
              {item.status === 'error' && <span className="text-[10px] font-mono-display text-red-400">Failed</span>}
            </div>
          ))}
        </div>
      )}

      {isProcessingAll && (
        <div className="w-full h-1.5 rounded-full bg-white/5 mb-4 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-500 ease-snap" style={{ width: `${processingState.progress}%` }} />
        </div>
      )}

      <button onClick={handleProcessAll} disabled={isProcessingAll || processableClips.length === 0 || processingState.isProcessing}
        className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl text-sm font-medium transition-all duration-300 ease-snap ${
          isProcessingAll || processingState.isProcessing ? 'bg-violet-500/10 text-violet-400/60 cursor-not-allowed' :
          processableClips.length === 0 ? 'bg-white/[0.03] text-neutral-600 cursor-not-allowed' :
          'bg-gradient-to-r from-violet-500 to-cyan-500 text-white hover:from-violet-400 hover:to-cyan-400 shadow-[0_0_20px_-5px_rgba(139,92,246,0.4)]'
        }`}>
        {isProcessingAll || processingState.isProcessing ? (
          <><Loader2 className="w-4 h-4 animate-spin" /> Processing {processableClips.length} clip{processableClips.length > 1 ? 's' : ''}...</>
        ) : (
          <><PlayCircle className="w-4 h-4" /> Process All ({processableClips.length})</>
        )}
      </button>

      {doneCount > 0 && (
        <button onClick={handleDownloadAll}
          className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 hover:bg-cyan-500/20 transition-all duration-300 ease-snap">
          <Download className="w-4 h-4" /> Download All ({doneCount})
        </button>
      )}

      {processableClips.length === 0 && clips.length > 0 && (
        <p className="text-[10px] font-mono-display text-neutral-600 mt-2 text-center">All clips have been processed</p>
      )}

      <p className="text-[10px] font-mono-display text-neutral-600 text-center leading-relaxed">
        Ramps with slow-motion (&lt;1x) are auto-smoothed to 60fps with RIFE on your GPU{checkRifeCapabilities().ok ? '' : ' — this browser lacks WebGPU, clips stay 30fps'}
      </p>
    </div>
  );
}
