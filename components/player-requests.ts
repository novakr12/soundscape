import { BRIDGE_EVENTS } from "@/lib/app-bridge";
import { type PlayerTrack, trackIds } from "@/lib/player-tracks";
import type { QueueSaveResult } from "@/lib/queue-playlist";
import type { RadioMore, RadioSeed } from "@/lib/radio";
import { forgetPlay, keepPlay, newPlayId, type WaitingPlay, waitingPlays } from "@/lib/waiting-plays";

const NATIVE_SAVE_TIMEOUT_MS = 30_000;

function postJson(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function announceNowPlaying(track: PlayerTrack) {
  postJson("/api/now-playing", trackIds(track)).catch(() => {});
}

async function sendPlay({ at, ...play }: WaitingPlay) {
  const response = await postJson("/api/play", { ...play, agoMs: Math.max(0, Date.now() - at) });
  if (response.status >= 500) throw new Error(`The play wasn't saved (${response.status})`);
  return response.ok ? ((await response.json()) as { trackId?: string; artist?: string }) : null;
}

export async function countPlay(track: PlayerTrack, username: string | null) {
  const play = { ...trackIds(track), playId: newPlayId(), at: Date.now() };
  // Kept before it is sent, so closing the page or losing the server now doesn't lose the play.
  if (username) keepPlay(username, play);
  const saved = await sendPlay(play);
  if (username) forgetPlay(username, play.playId);
  return saved;
}

export async function sendWaitingPlays(username: string) {
  for (const play of waitingPlays(username)) {
    try {
      await sendPlay(play);
    } catch {
      return;
    }
    forgetPlay(username, play.playId);
  }
}

export async function radioBatch(seed: RadioSeed, exclude: string[], more: RadioMore = {}) {
  const response = await postJson("/api/radio", { ...seed, ...more, exclude });
  const answer = (await response.json().catch(() => null)) as { songs?: PlayerTrack[]; error?: string } | null;
  if (!response.ok) throw new Error(answer?.error ?? "The radio couldn't start");
  return answer?.songs ?? [];
}

export async function saveQueuePlaylist(name: string, list: PlayerTrack[]): Promise<QueueSaveResult> {
  const response = await postJson("/api/music/queue-playlist", {
    name,
    tracks: list.map(({ trackId, title, artist, songId }) => ({
      trackId,
      title,
      artist,
      ...(songId ? { songId } : {}),
    })),
  });
  const answer = (await response.json().catch(() => null)) as (QueueSaveResult & { error?: string }) | null;
  if (!response.ok || !answer) throw new Error(answer?.error ?? "Navidrome didn't answer");
  return answer;
}

export function saveNativeQueue(name: string, tellNative: (message: unknown) => boolean): Promise<QueueSaveResult> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener(BRIDGE_EVENTS.queueSaved, onSaved);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out saving playlist"));
    }, NATIVE_SAVE_TIMEOUT_MS);
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, unknown> | undefined>).detail;
      if (!detail || detail.id !== id) return;
      cleanup();
      if (detail.ok === true) {
        resolve({
          name: typeof detail.name === "string" ? detail.name : name,
          saved: typeof detail.saved === "number" ? detail.saved : 0,
          total: typeof detail.total === "number" ? detail.total : 0,
          missing: typeof detail.missing === "number" ? detail.missing : 0,
        });
      } else {
        reject(new Error(typeof detail.error === "string" ? detail.error : "Could not save playlist"));
      }
    };
    window.addEventListener(BRIDGE_EVENTS.queueSaved, onSaved);
    if (!tellNative({ do: "savequeue", id, name })) {
      cleanup();
      reject(new Error("The built-in player can't be reached."));
    }
  });
}
