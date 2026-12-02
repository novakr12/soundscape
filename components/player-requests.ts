import { BRIDGE_EVENTS } from "@/lib/app-bridge";
import { type PlayerTrack, trackIds } from "@/lib/player-tracks";
import type { QueueSaveResult } from "@/lib/queue-playlist";
import type { RadioMore, RadioSeed } from "@/lib/radio";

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

export async function countPlay(track: PlayerTrack) {
  const response = await postJson("/api/play", trackIds(track));
  return response.ok ? ((await response.json()) as { trackId?: string; artist?: string }) : null;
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
