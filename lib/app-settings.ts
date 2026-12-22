export const APP_SETTINGS_EVENT = "soundscape-app-settings";

export const APP_OPTIONS = [
  "scrobbling",
  "notifications",
  "weekly_recap",
  "streak_reminder",
  "viewpoint_notification",
  "update_notice",
  "discord",
  "autostart",
  "keep_running",
  "native_player",
  "cpu_rendering",
  "smooth_scrolling",
  "faster_scripts",
  "visualizer",
] as const;

export type AppOption = (typeof APP_OPTIONS)[number];

export type AppPlayer = { id: string; name: string; enabled: boolean; open: boolean };

export type AppSong = { artist: string; title: string };

export type AppFix = { from: string; to: string };

export const UPDATE_STATUSES = ["checking", "up-to-date", "available", "error"] as const;

export type UpdateStatus = (typeof UPDATE_STATUSES)[number];

function updateStatus(value: unknown): UpdateStatus | null {
  return typeof value === "string" && (UPDATE_STATUSES as readonly string[]).includes(value)
    ? (value as UpdateStatus)
    : null;
}

export type AppSettings = Record<AppOption, boolean> & {
  connected: boolean;
  server: string | null;
  user: string | null;
  playing: AppSong | null;
  sent_as: AppSong | null;
  fixes: AppFix[];
  discord_app_id: string | null;
  waiting: number;
  listening: string | null;
  players: AppPlayer[];
  paused_minutes: number | null;
  version: string;
  update: string | null;
  update_status: UpdateStatus | null;
  update_check_known: boolean;
  cpu_rendering_now: boolean | null;
  faster_scripts_now: boolean | null;
  smooth_scrolling_known: boolean;
  visualizer_known: boolean;
  memory_limit: number | null;
  keep_window: number | null;
};

export const MEMORY_LIMITS = [0, 400, 500, 700] as const;

export const KEEP_WINDOW_ALWAYS = -1;

export const KEEP_WINDOW_CHOICES = [0, 60, 300, 900, KEEP_WINDOW_ALWAYS] as const;

export function keepWindowLabel(seconds: number) {
  if (seconds === KEEP_WINDOW_ALWAYS) return "Always";
  if (seconds === 0) return "Close right away";
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function keepWindow(value: unknown) {
  return typeof value === "number" && (KEEP_WINDOW_CHOICES as readonly number[]).includes(value) ? value : null;
}

export type AppPush = { settings: AppSettings; error: string | null };

export type AppCommand =
  | { do: "option"; name: AppOption; value: boolean }
  | { do: "player"; id: string; value: boolean }
  | { do: "discord-app"; id: string }
  | { do: "pause" }
  | { do: "send-now" }
  | { do: "test-notification" }
  | { do: "check-update" }
  | { do: "download" }
  | { do: "window" }
  | { do: "restart" }
  | { do: "memory-limit"; mb: number }
  | { do: "keep-window"; seconds: number }
  | { do: "add-fix"; artist: string; title: string; new_artist: string; new_title: string; every_song: boolean }
  | { do: "remove-fix"; index: number }
  | { do: "change-server" }
  | { do: "sign-out" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" ? value : null;
}

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function song(value: unknown): AppSong | null {
  if (!isRecord(value) || typeof value.artist !== "string" || typeof value.title !== "string") return null;
  return { artist: value.artist, title: value.title };
}

function fix(value: unknown): AppFix | null {
  if (!isRecord(value) || typeof value.from !== "string" || typeof value.to !== "string") return null;
  return { from: value.from, to: value.to };
}

function player(value: unknown): AppPlayer | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") return null;
  return { id: value.id, name: value.name, enabled: value.enabled === true, open: value.open === true };
}

export function readAppPush(value: unknown): AppPush | null {
  if (!isRecord(value) || !isRecord(value.settings)) return null;
  const raw = value.settings;
  if (raw.app === "android") return null;
  const version = text(raw.version);
  if (!version) return null;
  const options = Object.fromEntries(APP_OPTIONS.map((name) => [name, raw[name] === true])) as Record<
    AppOption,
    boolean
  >;
  return {
    settings: {
      ...options,
      connected: raw.connected === true,
      server: text(raw.server),
      user: text(raw.user),
      playing: song(raw.playing),
      sent_as: song(raw.sent_as),
      fixes: (Array.isArray(raw.fixes) ? raw.fixes : []).flatMap((each) => fix(each) ?? []),
      discord_app_id: text(raw.discord_app_id),
      waiting: count(raw.waiting) ?? 0,
      listening: text(raw.listening),
      players: (Array.isArray(raw.players) ? raw.players : []).flatMap((each) => player(each) ?? []),
      paused_minutes: count(raw.paused_minutes),
      version,
      update: text(raw.update),
      update_status: updateStatus(raw.update_status),
      update_check_known: Object.hasOwn(raw, "update_status"),
      cpu_rendering_now: typeof raw.cpu_rendering_now === "boolean" ? raw.cpu_rendering_now : null,
      faster_scripts_now: typeof raw.faster_scripts_now === "boolean" ? raw.faster_scripts_now : null,
      smooth_scrolling_known: typeof raw.smooth_scrolling === "boolean",
      visualizer_known: typeof raw.visualizer === "boolean",
      memory_limit: count(raw.memory_limit),
      keep_window: keepWindow(raw.keep_window),
    },
    error: text(value.error),
  };
}

export function scrobblingStatus(settings: AppSettings) {
  const paused = settings.paused_minutes;
  if (!settings.scrobbling) return "Scrobbling is off.";
  if (paused)
    return `Paused for ${paused === 1 ? "1 more minute" : `${paused} more minutes`}. It turns back on by itself.`;
  if (settings.listening) return `Listening now: ${settings.listening}`;
  return "Nothing playing right now.";
}

export function waitingStatus(waiting: number) {
  if (waiting === 0) return "No plays waiting to be sent.";
  return `${waiting.toLocaleString("en")} ${waiting === 1 ? "play" : "plays"} waiting to be sent.`;
}

export const ANDROID_OPTIONS = [
  "background_playback",
  "notifications",
  "downloads_wifi_only",
  "weekly_recap",
  "streak_reminder",
  "update_notice",
  "discord",
] as const;

export type AndroidOption = (typeof ANDROID_OPTIONS)[number];

export const SOUND_QUALITIES = [0, 160, 128] as const;

export function soundQualityLabel(bitRate: number) {
  if (bitRate === 0) return "Original";
  if (bitRate === 160) return "High (Opus 160)";
  return `Data saver (Opus ${bitRate})`;
}

function soundQuality(value: unknown) {
  return typeof value === "number" && (SOUND_QUALITIES as readonly number[]).includes(value) ? value : null;
}

export type AndroidQuality = "mobile_quality" | "download_quality";

export type AndroidSettings = Record<AndroidOption, boolean> & {
  version: string;
  connected: boolean;
  user: string | null;
  notifications_allowed: boolean;
  downloads: string | null;
  mobile_quality: number | null;
  download_quality: number | null;
  update: string | null;
  update_status: UpdateStatus | null;
  update_check_known: boolean;
  extras: boolean;
  discord_known: boolean;
  discord_app_id: string | null;
};

export type AndroidPush = { settings: AndroidSettings; error: string | null };

export type AndroidCommand =
  | { do: "option"; name: AndroidOption; value: boolean }
  | { do: "quality"; name: AndroidQuality; value: number }
  | { do: "discord-app"; id: string }
  | { do: "connect" }
  | { do: "disconnect" }
  | { do: "change-server" }
  | { do: "notification-settings" }
  | { do: "open-downloads" }
  | { do: "check-update" }
  | { do: "download-update" };

export function readAndroidPush(value: unknown): AndroidPush | null {
  if (!isRecord(value) || !isRecord(value.settings)) return null;
  const raw = value.settings;
  if (raw.app !== "android") return null;
  const version = text(raw.version);
  if (!version) return null;
  return {
    settings: {
      version,
      connected: raw.connected === true,
      user: text(raw.user),
      background_playback: raw.background_playback === true,
      notifications: raw.notifications === true,
      notifications_allowed: raw.notifications_allowed === true,
      downloads_wifi_only: raw.downloads_wifi_only === true,
      downloads: text(raw.downloads),
      mobile_quality: soundQuality(raw.mobile_quality),
      download_quality: soundQuality(raw.download_quality),
      weekly_recap: raw.weekly_recap !== false,
      streak_reminder: raw.streak_reminder === true,
      update_notice: raw.update_notice !== false,
      update: text(raw.update),
      update_status: updateStatus(raw.update_status),
      update_check_known: Object.hasOwn(raw, "update_status"),
      extras: typeof raw.weekly_recap === "boolean",
      discord: raw.discord === true,
      discord_known: typeof raw.discord === "boolean",
      discord_app_id: text(raw.discord_app_id),
    },
    error: text(value.error),
  };
}

export const DESKTOP_RELEASES_API = "https://api.github.com/repos/novakr12/soundscape-desktop/releases/latest";
export const DESKTOP_RELEASES_LIST_API =
  "https://api.github.com/repos/novakr12/soundscape-desktop/releases?per_page=10";
export const ANDROID_RELEASES_API = "https://api.github.com/repos/novakr12/soundscape-android/releases/latest";

export type FallbackUpdateResult = {
  status: "up-to-date" | "available" | "error";
  update: string | null;
};

function versionParts(version: string): number[] | null {
  const plain = version.trim().replace(/^[vV]/, "").split(/[-+]/)[0];
  if (!plain) return null;
  const segments = plain.split(".");
  const parsed: number[] = [];
  for (const segment of segments) {
    if (!/^\d+$/.test(segment)) return null;
    parsed.push(Number(segment));
  }
  return parsed;
}

export function isNewerVersion(current: string, latest: string): boolean {
  const currentParts = versionParts(current);
  const latestParts = versionParts(latest);
  if (!currentParts || !latestParts) return false;
  const length = Math.max(currentParts.length, latestParts.length);
  for (let i = 0; i < length; i++) {
    const a = currentParts[i] ?? 0;
    const b = latestParts[i] ?? 0;
    if (b > a) return true;
    if (b < a) return false;
  }
  return false;
}

export function parseLatestReleaseVersion(payload: unknown): string | null {
  if (!isRecord(payload) || payload.draft === true || payload.prerelease === true) return null;
  if (typeof payload.tag_name !== "string") return null;
  const cleaned = payload.tag_name.trim().replace(/^[vV]/, "");
  return versionParts(cleaned) ? cleaned : null;
}

export function parseWindowsReleaseVersion(payload: unknown): string | null {
  if (!Array.isArray(payload)) return null;
  let best: string | null = null;
  for (const release of payload) {
    if (!isRecord(release) || release.draft === true || typeof release.tag_name !== "string") continue;
    const tag = release.tag_name.trim();
    let candidate: string | null = null;
    if (tag.toLowerCase().startsWith("windows-v")) {
      const rest = tag.slice("windows-v".length);
      if (versionParts(rest)) candidate = rest;
    } else {
      candidate = parseLatestReleaseVersion(release);
    }
    if (candidate && (best === null || isNewerVersion(best, candidate))) {
      best = candidate;
    }
  }
  return best;
}

export async function checkAppUpdateFallback(
  kind: "desktop" | "desktop-windows" | "android",
  currentVersion: string,
  fetcher: typeof fetch = fetch,
): Promise<FallbackUpdateResult> {
  const url =
    kind === "desktop-windows"
      ? DESKTOP_RELEASES_LIST_API
      : kind === "android"
        ? ANDROID_RELEASES_API
        : DESKTOP_RELEASES_API;
  try {
    const response = await fetcher(url, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { status: "error", update: null };
    const payload: unknown = await response.json();
    const latest =
      kind === "desktop-windows" ? parseWindowsReleaseVersion(payload) : parseLatestReleaseVersion(payload);
    if (!latest) return { status: "error", update: null };
    return isNewerVersion(currentVersion, latest)
      ? { status: "available", update: latest }
      : { status: "up-to-date", update: null };
  } catch {
    return { status: "error", update: null };
  }
}
