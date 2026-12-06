import { isServo } from "./cover-canvas";
import type { VisualizerBounce, VisualizerStyle } from "./player-options";

export const REST = 0.15;
export const SPECTRUM_BINS = 128;
export const WEB_SPECTRUM_BINS = 512;
export const MIN_DECIBELS = -65;
export const MAX_DECIBELS = -14;

export const BOUNCE_PROFILES: Record<
  VisualizerBounce,
  {
    smoothing: number;
    exponent: number;
    gain: number;
    decay: number;
    boost: number;
    carve: number;
    punch: number;
    riseMs: number;
    fallMs: number;
  }
> = {
  gentle: {
    smoothing: 0.65,
    exponent: 1.85,
    gain: 0.94,
    decay: 0.68,
    boost: 0.22,
    carve: 0.55,
    punch: 0.15,
    riseMs: 28,
    fallMs: 52,
  },
  normal: {
    smoothing: 0.45,
    exponent: 1.65,
    gain: 1.01,
    decay: 0.54,
    boost: 0.32,
    carve: 0.75,
    punch: 0.28,
    riseMs: 20,
    fallMs: 44,
  },
  lively: {
    smoothing: 0.28,
    exponent: 1.48,
    gain: 1.08,
    decay: 0.38,
    boost: 0.44,
    carve: 0.95,
    punch: 0.42,
    riseMs: 14,
    fallMs: 36,
  },
  extreme: {
    smoothing: 0.12,
    exponent: 1.32,
    gain: 1.15,
    decay: 0.22,
    boost: 0.56,
    carve: 1.15,
    punch: 0.58,
    riseMs: 10,
    fallMs: 28,
  },
};

export function bandEdges(barCount: number, binCount = SPECTRUM_BINS): number[] {
  const minBin = binCount >= 256 ? 1 : 0;
  const maxBin = Math.max(minBin + barCount, Math.min(binCount, Math.round(binCount * 0.74)));
  const span = maxBin - minBin;
  const edges = [minBin];
  for (let i = 1; i < barCount; i++) {
    const target =
      minBin >= 1
        ? Math.round(minBin * (maxBin / minBin) ** (i / barCount))
        : Math.round((span + 1) ** (i / barCount) - 1);
    edges.push(Math.max(edges[i - 1] + 1, Math.min(maxBin - (barCount - i), target)));
  }
  edges.push(maxBin);
  return edges;
}

export function shapeSpectrum(
  bins: ArrayLike<number>,
  previous: number[],
  barCount: number,
  bounce: VisualizerBounce,
): number[] {
  const edges = bandEdges(barCount, bins.length || SPECTRUM_BINS);
  const { exponent, gain, decay, boost, carve, punch } = BOUNCE_PROFILES[bounce];
  const raw = Array.from({ length: barCount }, (_, bar) => {
    let peak = 0;
    let sum = 0;
    for (let i = edges[bar]; i < edges[bar + 1]; i++) {
      const value = bins[i] ?? 0;
      peak = Math.max(peak, value);
      sum += value;
    }
    const heard = (peak * 0.8 + (sum / (edges[bar + 1] - edges[bar])) * 0.2) / 255;
    const share = barCount > 1 ? bar / (barCount - 1) : 0;
    const tilt = 0.82 + 0.62 * share;
    return Math.min(1, heard * gain * tilt);
  });

  const mean = raw.reduce((total, value) => total + value, 0) / barCount;
  const hasPrev = previous.length > 0;

  return raw.map((value, bar) => {
    const neighbors =
      barCount === 1
        ? value
        : bar === 0
          ? raw[1]
          : bar === barCount - 1
            ? raw[barCount - 2]
            : (raw[bar - 1] + raw[bar + 1]) * 0.5;
    const ref = neighbors * 0.65 + mean * 0.35;
    const contrast = value - ref;
    const floorPresence = Math.min(1, ref * 2.5);
    const separated = Math.min(
      1,
      Math.max(0, value + (contrast >= 0 ? contrast * boost * floorPresence : contrast * carve)),
    );
    const target = REST + (1 - REST) * separated ** exponent;
    const before = previous[bar] ?? REST;
    const next =
      target >= before
        ? hasPrev
          ? Math.min(1, target + (target - before) * punch)
          : target
        : before * decay + target * (1 - decay);
    return next < REST + 0.015 ? REST : Number(next.toFixed(3));
  });
}

export function glide(
  shown: number[],
  target: readonly number[],
  elapsedMs: number,
  bounce: VisualizerBounce = "lively",
): boolean {
  const { riseMs, fallMs } = BOUNCE_PROFILES[bounce];
  let moving = false;
  for (let at = 0; at < shown.length; at++) {
    const goal = target[at] ?? REST;
    const now = shown[at];
    const pull = 1 - Math.exp(-elapsedMs / (goal > now ? riseMs : fallMs));
    const next = now + (goal - now) * pull;
    if (Math.abs(goal - next) < 0.002) shown[at] = goal;
    else {
      shown[at] = next;
      moving = true;
    }
  }
  return moving;
}

export function barTransform(style: VisualizerStyle, level: number, dotLift = 14) {
  const value = Number.isFinite(level) ? Math.min(1, Math.max(REST, level)) : REST;
  if (style !== "dots") return `scaleY(${value})`;
  const lift = value - REST;
  return `translateY(${(-lift * dotLift).toFixed(1)}px) scale(${(0.85 + lift * 0.5).toFixed(2)})`;
}

export function canTapAudio(
  mediaProto: object | undefined = typeof HTMLMediaElement !== "undefined" ? HTMLMediaElement.prototype : undefined,
  audioContextCtor: { prototype?: object } | undefined = typeof AudioContext !== "undefined" ? AudioContext : undefined,
  userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
): boolean {
  if (!audioContextCtor) return false;
  if (mediaProto && "captureStream" in mediaProto) return true;
  if (isServo(userAgent)) return false;
  return Boolean(audioContextCtor.prototype && "createMediaElementSource" in audioContextCtor.prototype);
}
