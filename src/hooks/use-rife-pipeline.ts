'use client';

/**
 * useRifePipeline — shared React glue around src/lib/rife.ts.
 *
 * One component (the RifeInterpolator card or the studio pipeline) mounts
 * this hook; every other consumer imports the same singleton session via
 * getRifeSession(), so the model is compiled onto the GPU exactly once
 * per app, no matter how many clips follow.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkRifeCapabilities,
  getRifeSession,
  interpolateVideoTo60fps,
  RifeCapabilities,
  RifeInterpolateResult,
} from '@/lib/rife';

export interface RifePipelineState {
  /** Model + browser capabilities. */
  caps: RifeCapabilities;
  /** true once the WebGPU session is live (or failed and fell back). */
  isReady: boolean;
  /** Load error string, if any. */
  loadError: string | null;
  /** true while a clip is being interpolated. */
  isWorking: boolean;
  /** 0-100 for the current clip. */
  progress: number;
  /** Human-readable status line. */
  status: string;
}

const IDLE_STATE: RifePipelineState = {
  caps: { webgpu: false, webcodecs: false, ok: false, missing: [] },
  isReady: false,
  loadError: null,
  isWorking: false,
  progress: 0,
  status: 'Idle',
};

export function useRifePipeline() {
  // Capability detection is synchronous, so the initial state derives
  // from it directly — no setState-in-effect for the caps branch.
  const [state, setState] = useState<RifePipelineState>(() => {
    const caps = checkRifeCapabilities();
    if (!caps.ok) {
      return { ...IDLE_STATE, caps, status: `Unavailable on this browser (missing ${caps.missing.join(', ')})` };
    }
    return { ...IDLE_STATE, caps, status: 'Loading RIFE WebGPU model…' };
  });
  const mounted = useRef(true);

  // Warm the session on first mount so the first clip does not pay the
  // model-download + shader-compile cost mid-pipeline.
  useEffect(() => {
    mounted.current = true;
    if (checkRifeCapabilities().ok) {
      getRifeSession()
        .then(() => {
          if (!mounted.current) return;
          setState((s) => ({ ...s, isReady: true, status: 'Ready — RIFE loaded on GPU' }));
        })
        .catch((err: unknown) => {
          if (!mounted.current) return;
          setState((s) => ({
            ...s,
            isReady: false,
            loadError: err instanceof Error ? err.message : String(err),
            status: 'RIFE model unavailable — slow-down smoothing disabled',
          }));
        });
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  const interpolate = useCallback(
    async (file: Blob, opts: { onStatus?: (m: string) => void } = {}): Promise<RifeInterpolateResult> => {
      setState((s) => ({ ...s, isWorking: true, progress: 0, status: 'Preparing…' }));
      try {
        const result = await interpolateVideoTo60fps(file, {
          onProgress: (pct) => { if (mounted.current) setState((s) => ({ ...s, progress: pct })); },
          onStatus: (msg) => {
            opts.onStatus?.(msg);
            if (mounted.current) setState((s) => ({ ...s, status: msg }));
          },
        });
        setState((s) => ({ ...s, isWorking: false, progress: 100 }));
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setState((s) => ({ ...s, isWorking: false, progress: 0, status: `Error: ${message}` }));
        throw err;
      }
    },
    []
  );

  return { ...state, interpolate };
}
