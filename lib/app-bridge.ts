import {
  type Device,
  type DeviceCommand,
  type HandedTrack,
  MOST_HANDED_TRACKS,
  readDeviceReport,
  readDeviceState,
  readHandedTrack,
  timeNow,
} from "./devices";
import { type Gain, gainLevel, playingAnAlbum } from "./levelling";

export type BridgeTrackInput = {
  trackId: string;
  songId?: string;
  title: string;
  artist: string;
  album?: string;
  albumId?: string;
  disc?: number;
  trackNumber?: number;
  cover?: string;
  gain?: Gain;
  duration?: number;
};

export type BridgeTrack = {
  trackId: string;
  songId: string | null;
  title: string;
  artist: string;
  album: string | null;
  albumId?: string;
  disc?: number;
  trackNumber?: number;
  cover: string | null;
  duration: number | null;
  level: number;
};

export type BridgeCommand = "play" | "pause" | "toggle" | "next" | "previous" | "seek";

export type HandBack = {
  position: number;
  time: number;
  playing: boolean;
  tracks: HandedTrack[] | null;
  at: number | null;
};

export const BRIDGE_VERSION = 1;

export const BRIDGE_EVENTS = {
  spectrum: "soundscape-spectrum",
  spectrumBins: "soundscape-spectrum-bins",
  queueSaved: "soundscape-queue-saved",
  fullscreen: "soundscape-fullscreen",
  setVolume: "soundscape-set-volume",
  toggleMute: "soundscape-toggle-mute",
  stepVolume: "soundscape-step-volume",
  desktopReady: "soundscape-desktop-ready",
  nativeReady: "soundscape-native-ready",
  desktopHistory: "soundscape-desktop-history",
  openFinder: "soundscape-open-finder",
  android: "soundscape-android",
  appSettings: "soundscape-app-settings",
} as const;

export type SoundscapePlayerBridge = {
  version: number;
  native: boolean;
  state: () => unknown;
  command: (name: unknown, value?: unknown) => boolean;
  handBack: (value: unknown) => boolean;
  closeOverlay: () => boolean;
};

declare global {
  interface Window {
    soundscapePlayer?: SoundscapePlayerBridge;
    soundscapeNative?: NativePort;
    soundscapeNativeReport?: (value: unknown) => void;
    soundscapeNativeFullscreen?: boolean;
    soundscapeBridgeRemote?: boolean;
    soundscapeCanvasCovers?: boolean;
    soundscapeAppSettings?: unknown;
    soundscapeAppCommands?: unknown[];
  }
}

const overlayClosers: (() => boolean)[] = [];

/** Registers a LIFO overlay close callback used by native back/dismiss bridges. */
export function registerOverlayCloser(closer: () => boolean): () => void {
  overlayClosers.push(closer);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const at = overlayClosers.lastIndexOf(closer);
    if (at >= 0) overlayClosers.splice(at, 1);
  };
}

/** Invokes the most recently registered overlay closer that closes an active overlay. */
export function closeTopOverlay(): boolean {
  for (let i = overlayClosers.length - 1; i >= 0; i--) {
    if (overlayClosers[i]()) return true;
  }
  return false;
}

export function bridgeTracks(inPlayOrder: BridgeTrackInput[], levelling: boolean): BridgeTrack[] {
  return inPlayOrder.map((track, at) => ({
    trackId: track.trackId,
    songId: track.songId ?? null,
    title: track.title,
    artist: track.artist,
    album: track.album ?? null,
    ...(track.albumId ? { albumId: track.albumId } : {}),
    ...(track.disc ? { disc: track.disc } : {}),
    ...(track.trackNumber ? { trackNumber: track.trackNumber } : {}),
    cover: track.cover ?? null,
    duration: typeof track.duration === "number" && track.duration > 0 ? track.duration : null,
    level: levelling ? gainLevel(track.gain, playingAnAlbum(inPlayOrder, at)) : 1,
  }));
}

export function readHandBack(value: unknown, length: number): HandBack | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const position = raw.position;
  const time = raw.time;
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks
        .slice(0, MOST_HANDED_TRACKS)
        .map(readHandedTrack)
        .filter((track): track is HandedTrack => track !== null)
    : null;
  if (tracks !== null && tracks.length === 0) return null;
  const size = tracks?.length ?? length;
  if (typeof position !== "number" || !Number.isInteger(position) || position < 0 || position >= size) return null;
  return {
    position,
    time: typeof time === "number" && Number.isFinite(time) && time > 0 ? time : 0,
    playing: raw.playing === true,
    tracks,
    at: typeof raw.at === "number" && Number.isFinite(raw.at) && raw.at > 0 ? raw.at : null,
  };
}

export function readCommand(name: unknown): BridgeCommand | null {
  return name === "play" ||
    name === "pause" ||
    name === "toggle" ||
    name === "next" ||
    name === "previous" ||
    name === "seek"
    ? name
    : null;
}

export function wantsRemote(view: { soundscapeBridgeRemote?: unknown }) {
  return view.soundscapeBridgeRemote === true;
}

export function remoteBridgeState(device: Device, serverNow: number) {
  const track = device.state.track;
  if (!track) return null;
  return {
    tracks: [
      {
        trackId: track.trackId,
        songId: track.songId,
        title: track.title,
        artist: track.artist,
        album: track.album,
        cover: track.cover,
        duration: device.state.duration,
        level: 1,
      },
    ],
    position: 0,
    time: timeNow(device.state, device.at, serverNow),
    duration: device.state.duration,
    playing: device.state.playing,
    volume: device.state.volume,
    repeat: device.state.repeat ?? "off",
    remote: { id: device.id, name: device.name },
  };
}

export function remoteCommand(command: BridgeCommand, value: unknown, playing: boolean): DeviceCommand | null {
  if (command === "toggle") return { do: playing ? "pause" : "play" };
  if (command === "seek") {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? { do: "seek", time: value } : null;
  }
  return { do: command };
}

export function savedVolume(text: string | null) {
  try {
    const saved = JSON.parse(text ?? "null") as { volume?: unknown; muted?: unknown } | null;
    if (saved?.muted === true) return 0;
    return typeof saved?.volume === "number" && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 0.8;
  } catch {
    return 0.8;
  }
}

export type NativePort = { postMessage: (message: string) => void };

export function nativePort(view: { soundscapeNative?: unknown }): NativePort | null {
  const port = view.soundscapeNative;
  if (typeof port !== "object" || port === null) return null;
  return typeof (port as { postMessage?: unknown }).postMessage === "function" ? (port as NativePort) : null;
}

export function watchNativeBridge(onChange: () => void): () => void {
  onChange();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onReady = () => onChange();
  const onDesktopReady = () => {
    onChange();
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, 0);
  };
  window.addEventListener(BRIDGE_EVENTS.nativeReady, onReady);
  window.addEventListener(BRIDGE_EVENTS.desktopReady, onDesktopReady);
  window.addEventListener(BRIDGE_EVENTS.appSettings, onReady);
  return () => {
    if (timer !== null) clearTimeout(timer);
    window.removeEventListener(BRIDGE_EVENTS.nativeReady, onReady);
    window.removeEventListener(BRIDGE_EVENTS.desktopReady, onDesktopReady);
    window.removeEventListener(BRIDGE_EVENTS.appSettings, onReady);
  };
}

export function nativeDevice(value: unknown, now: number): Device | null {
  let raw = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const report = readDeviceReport(raw);
  return report ? { ...report, at: now } : null;
}

export function idleNative(given: { id: string | null; name: string | null }, now: number): Device {
  return {
    id: given.id ?? "this-phone",
    name: given.name ?? "this phone",
    kind: "android",
    state: readDeviceState(null),
    at: now,
  };
}
