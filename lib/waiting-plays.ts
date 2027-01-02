export type WaitingPlay = { playId: string; trackId: string; songId?: string; at: number };

// Last.fm takes no plays older than this either.
export const OLDEST_PLAY_MS = 14 * 24 * 60 * 60 * 1000;
const MOST_PLAYS = 500;

const keyFor = (username: string) => `soundscape:waiting-plays:${username}`;

export function isPlayId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

// crypto.randomUUID is missing on pages opened over plain http.
export function newPlayId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function waitingPlays(username: string, now = Date.now()): WaitingPlay[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyFor(username)) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(
      (play) =>
        isPlayId(play?.playId) &&
        typeof play.trackId === "string" &&
        typeof play.at === "number" &&
        Number.isFinite(play.at) &&
        now - play.at < OLDEST_PLAY_MS,
    );
  } catch {
    return [];
  }
}

function save(username: string, plays: WaitingPlay[]) {
  try {
    if (plays.length === 0) localStorage.removeItem(keyFor(username));
    else localStorage.setItem(keyFor(username), JSON.stringify(plays.slice(-MOST_PLAYS)));
  } catch {}
}

export function keepPlay(username: string, play: WaitingPlay) {
  save(username, [...waitingPlays(username), play]);
}

export function forgetPlay(username: string, playId: string) {
  save(
    username,
    waitingPlays(username).filter((play) => play.playId !== playId),
  );
}
