export const LYRIC_SCROLL_MIN_MS = 380;
export const LYRIC_SCROLL_MAX_MS = 520;
export const LYRIC_SCROLL_EPSILON = 0.5;
export const MANUAL_SCROLL_PAUSE_MS = 4000;

export function centeredScrollTop(
  lineTop: number,
  lineHeight: number,
  boxHeight: number,
  scrollHeight: number,
): number {
  const maxScroll = Math.max(0, scrollHeight - boxHeight);
  const centered = lineTop - boxHeight / 2 + lineHeight / 2;
  return Math.min(maxScroll, Math.max(0, centered));
}

export class LyricScrollGlide {
  private start: number | null = null;
  private durationMs = LYRIC_SCROLL_MIN_MS;
  private from = 0;
  private total = 0;
  private lead = 0;

  active(): boolean {
    return this.start !== null;
  }

  stop(): void {
    this.start = null;
    this.total = 0;
    this.lead = 0;
  }

  private eval(u: number): number {
    const ease = u * u * (3 - 2 * u);
    const launch = u * (1 - u) * (1 - u);
    return this.from + this.total * ease + this.lead * launch;
  }

  private speed(u: number): number {
    return (this.total * 6 * u * (1 - u) + this.lead * (1 - u) * (1 - 3 * u)) / this.durationMs;
  }

  retarget(current: number, target: number, nowMs: number): boolean {
    let pos = current;
    let vel = 0;
    if (this.start !== null) {
      const u = Math.min(1, Math.max(0, (nowMs - this.start) / this.durationMs));
      pos = this.eval(u);
      vel = this.speed(u);
    }

    const total = target - pos;
    if (Math.abs(total) <= LYRIC_SCROLL_EPSILON) {
      this.stop();
      return false;
    }

    const share = Math.min(1, Math.max(0, Math.abs(total) / 480));
    const durationMs = LYRIC_SCROLL_MIN_MS + share * (LYRIC_SCROLL_MAX_MS - LYRIC_SCROLL_MIN_MS);
    let lead = 0;
    if (vel * total > 0) {
      const maxLead = 2.5 * Math.abs(total);
      lead = Math.max(-maxLead, Math.min(maxLead, vel * durationMs));
    }

    this.start = nowMs;
    this.durationMs = durationMs;
    this.from = pos;
    this.total = total;
    this.lead = lead;
    return true;
  }

  sample(nowMs: number): number | null {
    if (this.start === null) return null;
    const u = Math.min(1, Math.max(0, (nowMs - this.start) / this.durationMs));
    if (u >= 1) {
      const end = this.from + this.total;
      this.stop();
      return end;
    }
    return this.eval(u);
  }
}
