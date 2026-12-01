import type { PerformanceSample } from '../core/protocol';
import type { DevPulsePlugin } from '../core/types';

export interface PerformancePluginOptions {
  sampleIntervalMs?: number;
  targetFps?: number;
}

const DEFAULT_SAMPLE_INTERVAL_MS = 1000;
const DEFAULT_TARGET_FPS = 60;
const MS_PER_SECOND = 1000;

export function performancePlugin(options?: PerformancePluginOptions): DevPulsePlugin {
  const sampleIntervalMs = options?.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS;
  const targetFps = options?.targetFps ?? DEFAULT_TARGET_FPS;

  return {
    name: 'performance',
    setup(context) {
      const raf = (globalThis as { requestAnimationFrame?: (cb: (t: number) => void) => number })
        .requestAnimationFrame;
      const cancelRaf = (globalThis as { cancelAnimationFrame?: (id: number) => void })
        .cancelAnimationFrame;

      if (typeof raf !== 'function') {
        return undefined;
      }

      let active = true;
      let frameCount = 0;
      let windowStart = Date.now();
      let rafId = 0;

      const tick = () => {
        if (!active) return;
        frameCount += 1;
        const now = Date.now();
        const elapsedMs = now - windowStart;

        if (elapsedMs >= sampleIntervalMs) {
          const fps = Math.min(targetFps, Math.round((frameCount * MS_PER_SECOND) / elapsedMs));
          const expectedFrames = Math.round((targetFps * elapsedMs) / MS_PER_SECOND);
          const droppedFrames = Math.max(0, expectedFrames - frameCount);
          const frameTimeMs = frameCount > 0 ? Math.round((elapsedMs / frameCount) * 10) / 10 : 0;

          const sample: PerformanceSample = {
            fps,
            droppedFrames,
            frameTimeMs,
          };
          context.send('performance', sample);
          frameCount = 0;
          windowStart = now;
        }

        rafId = raf(tick);
      };

      rafId = raf(tick);

      return () => {
        active = false;
        if (typeof cancelRaf === 'function' && rafId) {
          cancelRaf(rafId);
        }
      };
    },
  };
}
