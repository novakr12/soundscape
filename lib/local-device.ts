import { type DeviceState, MOST_UP_NEXT } from "./devices";
import { levelAt } from "./levelling";
import { type Repeat, songLength } from "./play-queue";
import { albumPage, artistPage, handed, idleState, type PlayerTrack } from "./player-tracks";

export const HAND_BACK_BEFORE = 50;
export const MOST_HANDED = 500;

type AudioReading = {
  duration: number;
  currentTime: number;
  currentSrc: string;
  paused: boolean;
  ended: boolean;
  readyState: number;
};

type SleepSetting = { kind: "song" } | { kind: "time"; until: number } | null;

export type LocalPlayback = {
  audio: AudioReading | null;
  tracks: PlayerTrack[];
  order: number[];
  position: number;
  pendingTime: number;
  blocked: boolean;
  shuffle: boolean;
  repeat: Repeat;
  sleep: SleepSetting;
  volume: number;
  now: number;
};

const HAVE_CURRENT_DATA = 2;

export function handedWindow(inPlayOrder: PlayerTrack[], index: number, levelling: boolean) {
  const from = Math.max(0, index - HAND_BACK_BEFORE);
  return {
    tracks: inPlayOrder
      .slice(from, from + MOST_HANDED)
      .map((track, at) => handed(track, levelAt(inPlayOrder, from + at, levelling))),
    position: index - from,
  };
}

export function localDeviceState(local: LocalPlayback): DeviceState {
  const { audio } = local;
  const track = local.tracks[local.order[local.position]];
  if (!audio || !track) return { ...idleState(), blocked: local.blocked };
  const length = songLength(audio.duration, track.duration);
  const playing = Boolean(audio.currentSrc) && !audio.paused && !audio.ended;
  return {
    track: {
      trackId: track.trackId,
      title: track.title,
      artist: track.artist,
      album: track.album ?? null,
      cover: track.cover ?? null,
      songId: track.songId ?? null,
      albumHref: albumPage(track),
      artistHref: artistPage(track),
    },
    playing,
    loading: playing && audio.readyState < HAVE_CURRENT_DATA,
    time: local.pendingTime || (Number.isFinite(audio.currentTime) ? audio.currentTime : 0),
    duration: Number.isFinite(length) && length > 0 ? length : null,
    volume: local.volume,
    blocked: local.blocked,
    shuffle: local.shuffle,
    repeat: local.repeat,
    sleep:
      local.sleep?.kind === "song"
        ? { kind: "song" }
        : local.sleep?.kind === "time"
          ? { kind: "time", left: Math.max(0, (local.sleep.until - local.now) / 1000) }
          : null,
    upNext: local.order
      .slice(local.position + 1, local.position + 1 + MOST_UP_NEXT)
      .map((index) => local.tracks[index])
      .filter(Boolean)
      .map((next) => ({ trackId: next.trackId, title: next.title, artist: next.artist })),
    transcoding: null,
  };
}

export function handOffQueue(
  local: Pick<LocalPlayback, "tracks" | "order" | "position">,
  time: number,
  levelling: boolean,
) {
  const inPlayOrder = local.order.map((index) => local.tracks[index]).filter(Boolean);
  if (inPlayOrder.length === 0) return null;
  return { ...handedWindow(inPlayOrder, local.position, levelling), time, playing: true };
}
