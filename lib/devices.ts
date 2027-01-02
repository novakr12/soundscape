import { ALBUM_HREF, ARTIST_HREF } from "./play-queue";
import { cleanText } from "./text";

export const DEVICE_KINDS = ["browser", "desktop", "android"] as const;

export type DeviceKind = (typeof DEVICE_KINDS)[number];

export type DeviceTrack = {
  trackId: string;
  title: string;
  artist: string;
  album: string | null;
  cover: string | null;
  songId: string | null;
  albumHref: string | null;
  artistHref: string | null;
};

export type UpNext = { trackId: string; title: string; artist: string };

export const REPEAT_MODES = ["off", "all", "one"] as const;

export type RepeatMode = (typeof REPEAT_MODES)[number];

export type DeviceSleep = { kind: "song" } | { kind: "time"; left: number } | null;

export type DeviceState = {
  track: DeviceTrack | null;
  playing: boolean;
  loading: boolean;
  time: number;
  duration: number | null;
  volume: number;
  blocked: boolean;
  shuffle: boolean | null;
  repeat: RepeatMode | null;
  sleep: DeviceSleep;
  upNext: UpNext[];
  transcoding: string | null;
};

export const MOST_UP_NEXT = 10;

export type Device = {
  id: string;
  name: string;
  kind: DeviceKind;
  state: DeviceState;
  at: number;
};

export type HandedTrack = {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  albumHref?: string;
  artistHref?: string;
  cover?: string;
  songId?: string;
  duration?: number;
  level?: number;
};

export type DeviceCommand =
  | { do: "play" | "pause" | "toggle" | "next" | "previous" }
  | { do: "seek"; time: number }
  | { do: "volume"; volume: number }
  | { do: "take"; tracks: HandedTrack[]; position: number; time: number; playing: boolean }
  | { do: "send"; to: string }
  | { do: "enqueue"; track: HandedTrack; next: boolean }
  | { do: "shuffle"; on: boolean }
  | { do: "repeat"; mode: RepeatMode }
  | { do: "sleep"; kind: "off" | "song" }
  | { do: "sleep"; kind: "time"; seconds: number }
  | { do: "jump"; ahead: number }
  | { do: "remove"; ahead: number }
  | { do: "move"; from: number; to: number };

// Devices heartbeat every 30s and are considered offline after 2.5 minutes without
// a check-in. Queued remote commands expire after 30s so stale taps don't fire later.
export const DEVICE_ONLINE_MS = 150_000;
export const DEVICE_HEARTBEAT_MS = 30_000;
export const COMMAND_KEEP_MS = 30_000;
export const MOST_HANDED_TRACKS = 500;
const LONGEST_TEXT = 300;
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, longest = LONGEST_TEXT) {
  return typeof value === "string" ? cleanText(value, longest) || null : null;
}

function finite(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === "string" && DEVICE_ID.test(value);
}

export function readDeviceTrack(value: unknown): DeviceTrack | null {
  if (!isRecord(value)) return null;
  const trackId = text(value.trackId);
  const title = text(value.title);
  const artist = text(value.artist);
  if (!trackId || !title || !artist) return null;
  const cover = text(value.cover, 1000);
  const albumHref = text(value.albumHref, 1000);
  const artistHref = text(value.artistHref, 1000);
  return {
    trackId,
    title,
    artist,
    album: text(value.album),
    cover: cover && (isOwnPath(cover) || cover.startsWith("https://")) ? cover : null,
    songId: text(value.songId, 100),
    albumHref: albumHref && isOwnPath(albumHref) && ALBUM_HREF.test(albumHref) ? albumHref : null,
    artistHref: artistHref && isOwnPath(artistHref) && ARTIST_HREF.test(artistHref) ? artistHref : null,
  };
}

function isOwnPath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\s\p{Cc}]/u.test(path)) return false;
  try {
    return new URL(path, "http://soundscape.invalid").origin === "http://soundscape.invalid";
  } catch {
    return false;
  }
}

function readUpNext(value: unknown): UpNext[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MOST_UP_NEXT * 5)
    .flatMap((item) => {
      if (!isRecord(item)) return [];
      const trackId = text(item.trackId);
      const title = text(item.title);
      const artist = text(item.artist);
      return trackId && title && artist ? [{ trackId, title, artist }] : [];
    })
    .slice(0, MOST_UP_NEXT);
}

export function readRepeat(value: unknown): RepeatMode | null {
  return REPEAT_MODES.find((mode) => mode === value) ?? null;
}

const MAX_SLEEP_SECONDS = 86_400;

function readSleep(value: unknown): DeviceSleep {
  if (!isRecord(value)) return null;
  if (value.kind === "song") return { kind: "song" };
  if (value.kind === "time") {
    const left = finite(value.left);
    return left !== null && left > 0 && left <= MAX_SLEEP_SECONDS ? { kind: "time", left } : null;
  }
  return null;
}

export function readDeviceState(value: unknown): DeviceState {
  const raw = isRecord(value) ? value : {};
  const time = finite(raw.time);
  const duration = finite(raw.duration);
  const volume = finite(raw.volume);
  const track = readDeviceTrack(raw.track);
  const playing = track !== null && raw.playing === true;
  return {
    track,
    playing,
    loading: playing && raw.loading === true,
    time: time !== null && time > 0 ? time : 0,
    duration: duration !== null && duration > 0 ? duration : null,
    volume: volume !== null ? Math.min(Math.max(volume, 0), 1) : 0.8,
    blocked: raw.blocked === true,
    shuffle: typeof raw.shuffle === "boolean" ? raw.shuffle : null,
    repeat: readRepeat(raw.repeat),
    sleep: readSleep(raw.sleep),
    upNext: readUpNext(raw.upNext),
    transcoding: track && text(raw.transcoding, 80),
  };
}

export function readDeviceReport(
  value: unknown,
): { id: string; name: string; kind: DeviceKind; state: DeviceState } | null {
  if (!isRecord(value) || !isDeviceId(value.id)) return null;
  const name = text(value.name, 60);
  const kind = DEVICE_KINDS.find((each) => each === value.kind);
  if (!name || !kind) return null;
  return { id: value.id, name, kind, state: readDeviceState(value.state) };
}

export function readHandedTrack(value: unknown): HandedTrack | null {
  const track = readDeviceTrack(value);
  if (!track || !isRecord(value)) return null;
  const duration = finite(value.duration);
  const level = finite(value.level);
  return {
    trackId: track.trackId,
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(track.albumHref ? { albumHref: track.albumHref } : {}),
    ...(track.artistHref ? { artistHref: track.artistHref } : {}),
    ...(track.cover ? { cover: track.cover } : {}),
    ...(track.songId ? { songId: track.songId } : {}),
    ...(duration !== null && duration > 0 ? { duration } : {}),
    ...(level !== null && level > 0 && level < 1 ? { level } : {}),
  };
}

export function readDeviceCommand(value: unknown): DeviceCommand | null {
  if (!isRecord(value)) return null;
  const name = value.do;
  if (name === "play" || name === "pause" || name === "toggle" || name === "next" || name === "previous") {
    return { do: name };
  }
  if (name === "seek") {
    const time = finite(value.time);
    return time !== null && time >= 0 ? { do: "seek", time } : null;
  }
  if (name === "volume") {
    const volume = finite(value.volume);
    return volume !== null && volume >= 0 && volume <= 1 ? { do: "volume", volume } : null;
  }
  if (name === "enqueue") {
    const track = readHandedTrack(value.track);
    return track ? { do: "enqueue", track, next: value.next === true } : null;
  }
  if (name === "send") {
    return isDeviceId(value.to) ? { do: "send", to: value.to } : null;
  }
  if (name === "shuffle") {
    return typeof value.on === "boolean" ? { do: "shuffle", on: value.on } : null;
  }
  if (name === "repeat") {
    const mode = readRepeat(value.mode);
    return mode ? { do: "repeat", mode } : null;
  }
  if (name === "sleep") {
    if (value.kind === "off" || value.kind === "song") return { do: "sleep", kind: value.kind };
    if (value.kind === "time") {
      const seconds = finite(value.seconds);
      return seconds !== null && seconds >= 1 && seconds <= MAX_SLEEP_SECONDS
        ? { do: "sleep", kind: "time", seconds }
        : null;
    }
    return null;
  }
  if (name === "jump") {
    const ahead = finite(value.ahead);
    return ahead !== null && Number.isInteger(ahead) && ahead >= 1 && ahead <= MOST_UP_NEXT
      ? { do: "jump", ahead }
      : null;
  }
  if (name === "remove") {
    const ahead = finite(value.ahead);
    return ahead !== null && Number.isInteger(ahead) && ahead >= 1 && ahead <= MOST_UP_NEXT
      ? { do: "remove", ahead }
      : null;
  }
  if (name === "move") {
    const from = finite(value.from);
    const to = finite(value.to);
    return from !== null &&
      to !== null &&
      Number.isInteger(from) &&
      Number.isInteger(to) &&
      from >= 1 &&
      to >= 1 &&
      from <= MOST_UP_NEXT &&
      to <= MOST_UP_NEXT &&
      from !== to
      ? { do: "move", from, to }
      : null;
  }
  if (name === "take") {
    if (!Array.isArray(value.tracks)) return null;
    const read = value.tracks.slice(0, MOST_HANDED_TRACKS).map(readHandedTrack);
    const kept = (track: HandedTrack | null): track is HandedTrack => track !== null;
    const tracks = read.filter(kept);
    const asked = finite(value.position);
    if (asked === null || !Number.isInteger(asked) || asked < 0 || asked >= read.length) return null;
    const position = read.slice(0, asked).filter(kept).length;
    if (position >= tracks.length) return null;
    const time = finite(value.time);
    return {
      do: "take",
      tracks,
      position,
      time: time !== null && time > 0 ? time : 0,
      playing: value.playing !== false,
    };
  }
  return null;
}

export function isOnline(device: { at: number }, now: number) {
  return now - device.at < DEVICE_ONLINE_MS;
}

export function keepNewerDevice<T extends { at: number }>(current: T | undefined, incoming: T): T {
  return current && current.at > incoming.at ? current : incoming;
}

export function isConfirmedBy(deviceAt: number, sentAt?: number) {
  return deviceAt > 0 && (sentAt === undefined || deviceAt >= sentAt);
}

export type AskedSleep = { kind: "song" } | { kind: "time"; until: number } | null;

export type Asked = {
  shuffle?: boolean;
  repeat?: RepeatMode;
  sleep?: AskedSleep;
  since: number;
  sentAt?: number;
};

function sleepMatches(reported: DeviceSleep, asked: AskedSleep): boolean {
  if (asked === null) return reported === null;
  if (asked.kind === "song") return reported?.kind === "song";
  return reported?.kind === "time";
}

export function reconcileAsked(asked: Asked | null, device: Pick<Device, "at" | "state">): Asked | null {
  if (!asked || !isConfirmedBy(device.at, asked.sentAt)) return asked;
  const shuffle = asked.shuffle !== undefined && device.state.shuffle !== asked.shuffle ? asked.shuffle : undefined;
  const repeat = asked.repeat !== undefined && device.state.repeat !== asked.repeat ? asked.repeat : undefined;
  const sleep = asked.sleep !== undefined && !sleepMatches(device.state.sleep, asked.sleep) ? asked.sleep : undefined;
  if (shuffle === undefined && repeat === undefined && sleep === undefined) return null;
  return {
    ...(shuffle !== undefined ? { shuffle } : {}),
    ...(repeat !== undefined ? { repeat } : {}),
    ...(sleep !== undefined ? { sleep } : {}),
    since: asked.since,
    sentAt: asked.sentAt,
  };
}

export function timeNow(state: DeviceState, at: number, now: number) {
  const moved = state.playing && !state.loading ? Math.max(0, now - at) / 1000 : 0;
  const time = state.time + moved;
  return state.duration ? Math.min(time, state.duration) : time;
}

export function deviceKind(view: { soundscapeDesktop?: unknown }, userAgent: string): DeviceKind {
  if (view.soundscapeDesktop) return "desktop";
  if (userAgent.includes("SoundscapeAndroid/")) return "android";
  return "browser";
}

function browserName(userAgent: string) {
  if (/Edg\//.test(userAgent)) return "Edge";
  if (/OPR\//.test(userAgent)) return "Opera";
  if (/Firefox\//.test(userAgent)) return "Firefox";
  if (/Chrome\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Browser";
}

function systemName(userAgent: string) {
  if (/Android/.test(userAgent)) return "Android";
  if (/iPhone|iPad|iPod/.test(userAgent)) return "iPhone";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Mac OS X|Macintosh/.test(userAgent)) return "Mac";
  if (/CrOS/.test(userAgent)) return "ChromeOS";
  if (/Linux/.test(userAgent)) return "Linux";
  return null;
}

export function deviceName(kind: DeviceKind, userAgent: string) {
  if (kind === "desktop") return "Soundscape desktop";
  if (kind === "android") return "Soundscape on Android";
  const system = systemName(userAgent);
  return system ? `${browserName(userAgent)} on ${system}` : browserName(userAgent);
}

export type Guess = { playing?: boolean; loading?: boolean; time?: number; since: number; sentAt?: number };

export const GUESS_KEEP_MS = 4000;

export function shownPlayback(device: Device, serverNow: number, guess: Guess | null, now: number) {
  const fresh = guess && now - guess.since < GUESS_KEEP_MS ? guess : null;
  const playing = fresh?.playing ?? device.state.playing;
  const loading = playing && (fresh?.loading ?? (fresh?.playing === false ? false : device.state.loading));
  if (fresh?.time === undefined) {
    const time = timeNow({ ...device.state, playing, loading }, device.at, serverNow);
    return { playing, loading, time };
  }
  const moved = playing && !loading ? Math.max(0, now - fresh.since) / 1000 : 0;
  const time = fresh.time + moved;
  return { playing, loading, time: device.state.duration ? Math.min(time, device.state.duration) : time };
}

export type AppView = { soundscapeDeviceId?: unknown; soundscapeDeviceName?: unknown; soundscapeDeviceHeld?: unknown };

export function givenDevice(view: AppView) {
  return {
    id: isDeviceId(view.soundscapeDeviceId) ? view.soundscapeDeviceId : null,
    name: text(view.soundscapeDeviceName, 60),
  };
}

export function isHeld(view: AppView) {
  return view.soundscapeDeviceHeld === true;
}

export function newDeviceId(random: () => number = Math.random) {
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 20 }, () => letters[Math.floor(random() * letters.length)]).join("");
}

export function nowPlayingLine(device: Device) {
  const track = device.state.track;
  if (!track) return "Nothing playing";
  return `${track.title} · ${track.artist}`;
}
