export type Gain = { track?: number; album?: number; trackPeak?: number; albumPeak?: number };

const LOUDEST_GAIN_DB = 24;

function decibels(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= LOUDEST_GAIN_DB ? value : undefined;
}

function peak(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 10 ? value : undefined;
}

function tidy(gain: Gain): Gain | undefined {
  const kept = Object.fromEntries(Object.entries(gain).filter(([, value]) => value !== undefined)) as Gain;
  return kept.track === undefined && kept.album === undefined ? undefined : kept;
}

export function fromReplayGain(raw: unknown): Gain | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  return tidy({
    track: decibels(value.trackGain),
    album: decibels(value.albumGain),
    trackPeak: peak(value.trackPeak),
    albumPeak: peak(value.albumPeak),
  });
}

export function savedGain(raw: unknown): Gain | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  return tidy({
    track: decibels(value.track),
    album: decibels(value.album),
    trackPeak: peak(value.trackPeak),
    albumPeak: peak(value.albumPeak),
  });
}

export function gainLevel(gain: Gain | undefined, byAlbum: boolean) {
  if (!gain) return 1;
  const useAlbum = byAlbum && gain.album !== undefined;
  const db = useAlbum ? gain.album : (gain.track ?? gain.album);
  if (db === undefined) return 1;
  const top = useAlbum ? (gain.albumPeak ?? gain.trackPeak) : (gain.trackPeak ?? gain.albumPeak);
  const level = Math.min(10 ** (db / 20), top ? 1 / top : 1, 1);
  return Math.round(level * 1000) / 1000;
}

type AlbumTrack = {
  gain?: Gain;
  album?: string | null;
  albumId?: string | null;
  albumHref?: string | null;
  artist: string;
};

function normalizedAlbumTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\s+/g, " ").toLowerCase();
}

function canonicalAlbumHref(href: string | null | undefined): string | null {
  const trimmed = href?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/album/")) {
    const path = trimmed.split("?")[0]?.replace(/\/+$/, "");
    return path && path.length > "/album/".length ? path : null;
  }
  if (trimmed.startsWith("/music")) {
    const queryIndex = trimmed.indexOf("?");
    if (queryIndex < 0) return null;
    const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
    const album = params.get("album")?.trim();
    return album ? `/music?album=${album}` : null;
  }
  return null;
}

function artistCredits(artist: string): string[] {
  const full = artist.replace(/\s+/g, " ").trim().toLowerCase();
  if (!full) return [];
  const credits = [full];
  const segments = full.replace(/[()[\]•·;,/&×]/g, "\n").split("\n");
  for (const segment of segments) {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    let current: string[] = [];
    for (const word of words) {
      if (
        word === "feat." ||
        word === "feat" ||
        word === "ft." ||
        word === "ft" ||
        word === "featuring" ||
        word === "with" ||
        word === "x"
      ) {
        if (current.length > 0) {
          const joined = current.join(" ");
          if (!credits.includes(joined)) credits.push(joined);
          current = [];
        }
      } else {
        current.push(word);
      }
    }
    if (current.length > 0) {
      const joined = current.join(" ");
      if (!credits.includes(joined)) credits.push(joined);
    }
  }
  return credits;
}

function sameAlbum(a: AlbumTrack | undefined, b: AlbumTrack | undefined) {
  if (!a || !b) return false;
  const idA = a.albumId?.trim();
  const idB = b.albumId?.trim();
  if (idA && idB && idA === idB) return true;
  const hrefA = canonicalAlbumHref(a.albumHref);
  const hrefB = canonicalAlbumHref(b.albumHref);
  if (hrefA && hrefB && hrefA === hrefB) return true;
  const albA = normalizedAlbumTitle(a.album);
  const albB = normalizedAlbumTitle(b.album);
  if (!albA || !albB || albA !== albB) return false;
  const creditsA = artistCredits(a.artist);
  const creditsB = artistCredits(b.artist);
  return creditsA.some((credit) => creditsB.includes(credit));
}

export function playingAnAlbum(inPlayOrder: AlbumTrack[], position: number) {
  const here = inPlayOrder[position];
  return sameAlbum(here, inPlayOrder[position - 1]) || sameAlbum(here, inPlayOrder[position + 1]);
}

export function levelAt(inPlayOrder: AlbumTrack[], position: number, levelling: boolean) {
  return levelling ? gainLevel(inPlayOrder[position]?.gain, playingAnAlbum(inPlayOrder, position)) : 1;
}
