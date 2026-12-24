export const WAVEFORM_BARS = 120;
export const WAVEFORM_MAX_PEAK = 100;
export const WAVEFORM_MIN_BAR = 8;
export const MAX_WAVEFORM_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_WAVEFORM_PREVIEW_BYTES = 5 * 1024 * 1024;
export const LONGEST_WAVEFORM_SECONDS = 15 * 60;

function clampPeak(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(WAVEFORM_MAX_PEAK, Math.max(0, Math.round(value)));
}

export function extractPeaks(channels: readonly ArrayLike<number>[], barCount = WAVEFORM_BARS): number[] {
  const length = channels[0]?.length ?? 0;
  if (barCount <= 0 || channels.length === 0 || length === 0) return [];

  const raw = new Array<number>(barCount);
  for (let i = 0; i < barCount; i++) {
    const start = Math.floor((i * length) / barCount);
    const end = Math.max(start + 1, Math.floor(((i + 1) * length) / barCount));
    const step = Math.max(1, Math.floor((end - start) / 1500));

    let sumSq = 0;
    let count = 0;
    let maxAbs = 0;

    for (let c = 0; c < channels.length; c++) {
      const channel = channels[c];
      const limit = Math.min(end, channel.length);
      for (let s = start; s < limit; s += step) {
        const sample = channel[s];
        const abs = Math.abs(sample);
        if (abs > maxAbs) maxAbs = abs;
        sumSq += sample * sample;
        count++;
      }
    }

    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    raw[i] = rms * 0.75 + maxAbs * 0.25;
  }

  const sorted = [...raw].sort((a, b) => a - b);
  const lo = sorted[Math.floor((sorted.length - 1) * 0.05)];
  const hi = sorted[Math.floor((sorted.length - 1) * 0.98)];
  if (hi <= 1e-6) return new Array<number>(barCount).fill(0);

  const floor = Math.min(lo * 0.65, hi * 0.5);
  const span = Math.max(hi - floor, hi * 0.25, 1e-6);

  return raw.map((value) => {
    if (value <= 1e-5) return 0;
    const norm = Math.min(1, Math.max(0, (value - floor) / span));
    return Math.round(norm ** 0.85 * WAVEFORM_MAX_PEAK);
  });
}

export function resamplePeaks(peaks: readonly number[], targetCount: number): number[] {
  if (peaks.length === 0 || targetCount <= 0) return [];
  if (targetCount === peaks.length) return peaks.map(clampPeak);

  if (targetCount < peaks.length) {
    const out = new Array<number>(targetCount);
    for (let i = 0; i < targetCount; i++) {
      const start = Math.floor((i * peaks.length) / targetCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / targetCount));
      let sum = 0;
      let max = 0;
      for (let j = start; j < end; j++) {
        const peak = clampPeak(peaks[j]);
        if (peak > max) max = peak;
        sum += peak;
      }
      const avg = sum / (end - start);
      out[i] = clampPeak(0.6 * max + 0.4 * avg);
    }
    return out;
  }

  if (peaks.length === 1) return new Array<number>(targetCount).fill(clampPeak(peaks[0]));

  const out = new Array<number>(targetCount);
  for (let i = 0; i < targetCount; i++) {
    const pos = (i * (peaks.length - 1)) / (targetCount - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(peaks.length - 1, Math.ceil(pos));
    const frac = pos - lo;
    const interpolated = clampPeak(peaks[lo]) * (1 - frac) + clampPeak(peaks[hi]) * frac;
    out[i] = clampPeak(interpolated);
  }
  return out;
}

export function readPeaks(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== WAVEFORM_BARS) return null;
  const out = new Array<number>(WAVEFORM_BARS);
  for (let i = 0; i < WAVEFORM_BARS; i++) {
    const value = raw[i];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > WAVEFORM_MAX_PEAK) {
      return null;
    }
    out[i] = Math.round(value);
  }
  return out;
}

export function waveformBarHeight(peak: number): number {
  const clamped = Number.isFinite(peak) ? Math.min(WAVEFORM_MAX_PEAK, Math.max(0, peak)) : 0;
  return WAVEFORM_MIN_BAR + (clamped / WAVEFORM_MAX_PEAK) * (100 - WAVEFORM_MIN_BAR);
}

export function waveformBarCount(widthPx: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return 72;
  return Math.max(32, Math.min(WAVEFORM_BARS, Math.floor(widthPx / 5)));
}

export function waveformBarProgress(index: number, count: number, progress: number): number {
  if (count <= 0) return 0;
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const start = index / count;
  const end = (index + 1) / count;
  if (clamped <= start) return 0;
  if (clamped >= end) return 1;
  return (clamped - start) / (end - start);
}

export function waveformBarHover(
  index: number,
  count: number,
  progress: number,
  hover: number,
): "ahead" | "behind" | undefined {
  if (count <= 0 || !Number.isFinite(progress) || !Number.isFinite(hover)) return undefined;
  const center = (index + 0.5) / count;
  if (hover > progress && center > progress && center <= hover) return "ahead";
  if (hover < progress && center < progress && center >= hover) return "behind";
  return undefined;
}
