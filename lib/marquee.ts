export const MARQUEE_PAUSE_MS = 2000;
export const MARQUEE_SPEED_PX_PER_S = 28;
export const MARQUEE_OVERFLOW_MIN_PX = 1;

export type MarqueePhase = "pause-start" | "forward" | "pause-end" | "backward";

export type MarqueeFrame = {
  offset: number;
  phase: MarqueePhase;
  pauseRemainingMs: number | null;
};

export function marqueeState(elapsedMs: number, overflowPx: number): MarqueeFrame {
  if (!Number.isFinite(overflowPx) || overflowPx <= MARQUEE_OVERFLOW_MIN_PX) {
    return { offset: 0, phase: "pause-start", pauseRemainingMs: null };
  }

  const safeElapsed = Number.isFinite(elapsedMs) ? elapsedMs : 0;
  const travelMs = (overflowPx / MARQUEE_SPEED_PX_PER_S) * 1000;
  const cycleMs = 2 * MARQUEE_PAUSE_MS + 2 * travelMs;
  const t = ((safeElapsed % cycleMs) + cycleMs) % cycleMs;

  if (t < MARQUEE_PAUSE_MS) {
    return {
      offset: 0,
      phase: "pause-start",
      pauseRemainingMs: MARQUEE_PAUSE_MS - t,
    };
  }

  if (t < MARQUEE_PAUSE_MS + travelMs) {
    const progress = (t - MARQUEE_PAUSE_MS) / travelMs;
    return {
      offset: progress * overflowPx,
      phase: "forward",
      pauseRemainingMs: null,
    };
  }

  if (t < 2 * MARQUEE_PAUSE_MS + travelMs) {
    const tEnd = t - (MARQUEE_PAUSE_MS + travelMs);
    return {
      offset: overflowPx,
      phase: "pause-end",
      pauseRemainingMs: MARQUEE_PAUSE_MS - tEnd,
    };
  }

  const tBack = t - (2 * MARQUEE_PAUSE_MS + travelMs);
  const progress = tBack / travelMs;
  return {
    offset: (1 - progress) * overflowPx,
    phase: "backward",
    pauseRemainingMs: null,
  };
}
