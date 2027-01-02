import { linkAlbums } from "./albums";
import { artistIdFor, fold, mainArtist } from "./catalog";
import { coverUrl } from "./cover-size";
import { request } from "./http";
import { sql } from "./postgres";

export { mainArtist };

const deezerApi = () => process.env.DEEZER_API_URL ?? "https://api.deezer.com";
const requestGapMs = () => Number(process.env.DEEZER_REQUEST_GAP_MS ?? 120);
const QUOTA_EXCEEDED = 4;
const RELATED_KEPT_MS = 24 * 60 * 60 * 1000;
const MAX_RELATED_CACHE = 500;

const globalForDeezer = globalThis as unknown as {
  soundscapeDeezerNextAt?: number;
  soundscapeDeezerRelated?: Map<string, { names: string[]; at: number }>;
};
globalForDeezer.soundscapeDeezerRelated ??= new Map();
const relatedSeen = globalForDeezer.soundscapeDeezerRelated;

async function waitForTurn() {
  const now = Date.now();
  const nextAt = globalForDeezer.soundscapeDeezerNextAt ?? 0;
  const wait = Math.max(0, nextAt - now);
  globalForDeezer.soundscapeDeezerNextAt = Math.max(now, nextAt) + requestGapMs();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

function rememberRelated(key: string, names: string[], at = Date.now()) {
  if (relatedSeen.has(key)) relatedSeen.delete(key);
  while (relatedSeen.size >= MAX_RELATED_CACHE) {
    const oldest = relatedSeen.keys().next().value;
    if (oldest === undefined) break;
    relatedSeen.delete(oldest);
  }
  relatedSeen.set(key, { names, at });
}

type DeezerSearchResult = {
  id: number;
  title: string;
  duration: number;
  artist: { name: string };
  album: { cover_medium: string; title?: string };
};

export type DeezerMatch = {
  deezerId: number;
  cover: string;
  durationMs: number;
  album?: string;
};

export function normalize(text: string) {
  return fold(text)
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function withoutFeatures(title: string) {
  return title.replace(/\s*[([]?\s*(?<=[^\p{L}\p{N}])(?:feat\.?|ft\.?|featuring|prod\.?|produced by)\s.*$/iu, "");
}

export function mainTitle(title: string) {
  const clean = withoutFeatures(title);
  return clean.split(/\s+-\s+|\s*[([]/)[0].trim() || clean;
}

async function deezerGet<T>(
  path: string,
  options: { retry?: boolean; throwOnError?: boolean } = {},
): Promise<T & { error?: { message: string; code?: number } }> {
  const { retry = true, throwOnError = false } = options;
  await waitForTurn();
  const response = await request(`${deezerApi()}${path}`, { timeoutMs: 5000 });
  if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
  const body = (await response.json()) as T & { error?: { message: string; code?: number } };
  if (body.error?.code === QUOTA_EXCEEDED && retry) {
    await new Promise((resolve) => setTimeout(resolve, 40 * requestGapMs()));
    return deezerGet<T>(path, { retry: false, throwOnError });
  }
  if (body.error && (throwOnError || body.error.code === QUOTA_EXCEEDED)) {
    throw new Error(`Deezer: ${body.error.message}`);
  }
  return body;
}

async function searchDeezer(query: string): Promise<DeezerSearchResult[]> {
  const params = new URLSearchParams({ q: query, limit: "10" });
  const body = await deezerGet<{ data?: DeezerSearchResult[] }>(`/search?${params}`, { throwOnError: true });
  return body.data ?? [];
}

function matchDeezerResults(results: DeezerSearchResult[], artist: string, title: string): DeezerMatch | null {
  const wantedTitle = normalize(withoutFeatures(title));
  const wantedMainTitle = normalize(mainTitle(title));
  const wantedArtists = [...new Set([normalize(artist), normalize(mainArtist(artist))])];
  for (const wantedArtist of wantedArtists) {
    const byArtist = results.filter((t) => normalize(t.artist.name) === wantedArtist);
    const match =
      byArtist.find((t) => normalize(t.title) === wantedTitle) ??
      byArtist.find((t) => normalize(t.title).startsWith(`${wantedTitle} `)) ??
      byArtist.find((t) => normalize(mainTitle(t.title)) === wantedMainTitle);
    if (match) {
      return {
        deezerId: match.id,
        cover: match.album.cover_medium,
        durationMs: match.duration * 1000,
        ...(match.album.title ? { album: match.album.title } : {}),
      };
    }
  }
  return null;
}

export async function findDeezerTrack(artist: string, title: string): Promise<DeezerMatch | null> {
  const cleanTitle = withoutFeatures(title);
  const queries = [...new Set([`${artist} ${cleanTitle}`, `${mainArtist(artist)} ${mainTitle(title)}`])];

  for (const query of queries) {
    const results = await searchDeezer(query);
    const match = matchDeezerResults(results, artist, title);
    if (match) return match;
  }
  return null;
}

export async function findDeezerCover(artist: string, title: string): Promise<DeezerMatch | null> {
  const direct = await findDeezerTrack(artist, title);
  if (direct) return direct;
  const artistTerm = mainArtist(artist).replace(/"/g, " ").trim();
  const titleTerm = mainTitle(title).replace(/"/g, " ").trim();
  if (!artistTerm || !titleTerm) return null;
  const results = await searchDeezer(`artist:"${artistTerm}" track:"${titleTerm}"`);
  return matchDeezerResults(results, artist, title);
}

async function deezerAlbumOf(deezerId: number): Promise<string | null> {
  const body = await deezerGet<{ album?: { title?: string } }>(`/track/${deezerId}`);
  return body.album?.title || null;
}

export type ArtistPhoto = { deezerArtistId: number; photo: string | null };

type DeezerArtist = { id: number; name: string; picture_medium?: string; nb_fan?: number };

export async function findDeezerArtist(name: string): Promise<ArtistPhoto | null> {
  const query = new URLSearchParams({ q: name, limit: "25" });
  const { data = [] } = await deezerGet<{ data?: DeezerArtist[] }>(`/search/artist?${query}`);
  for (const wanted of [...new Set([normalize(name), normalize(mainArtist(name))])]) {
    const match = data
      .filter((artist) => normalize(artist.name) === wanted)
      .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0];
    if (match) {
      const photo = match.picture_medium && !match.picture_medium.includes("/artist//") ? match.picture_medium : null;
      return { deezerArtistId: match.id, photo };
    }
  }
  return null;
}

export async function deezerRelatedArtistsResult(name: string, limit = 20): Promise<{ names: string[]; ok: boolean }> {
  const key = artistIdFor(name);
  const kept = relatedSeen.get(key);
  if (kept && Date.now() - kept.at < RELATED_KEPT_MS) return { names: kept.names, ok: true };
  try {
    const [row] = await sql`SELECT deezer_artist_id FROM artists WHERE id = ${key}`;
    const deezerId = (row?.deezer_artist_id as number | null) ?? (await findDeezerArtist(name))?.deezerArtistId;
    const names = deezerId
      ? ((await deezerGet<{ data?: DeezerArtist[] }>(`/artist/${deezerId}/related?limit=${limit}`)).data ?? []).map(
          (artist) => artist.name,
        )
      : [];
    rememberRelated(key, names);
    return { names, ok: true };
  } catch {
    return { names: [], ok: false };
  }
}

export async function deezerRelatedArtists(name: string, limit = 20): Promise<string[]> {
  return (await deezerRelatedArtistsResult(name, limit)).names;
}

export type AlbumTracklist = { deezerAlbumId: number; tracks: { title: string; number: number; disc: number }[] };

const MAX_ALBUM_TRACKS = 200;

export async function findDeezerAlbum(artist: string, album: string): Promise<AlbumTracklist | null> {
  const query = new URLSearchParams({ q: `${artist} ${album}`, limit: "25" });
  const { data = [] } = await deezerGet<{ data?: { id: number; title: string; artist: { name: string } }[] }>(
    `/search/album?${query}`,
  );
  const wantedArtists = new Set([normalize(artist), normalize(mainArtist(artist))]);
  const byArtist = data.filter((result) => wantedArtists.has(normalize(result.artist.name)));
  const match =
    byArtist.find((result) => normalize(result.title) === normalize(album)) ??
    byArtist.find((result) => normalize(mainTitle(result.title)) === normalize(mainTitle(album)));
  if (!match) return null;

  const { data: tracks = [] } = await deezerGet<{
    data?: { title: string; track_position: number; disk_number: number }[];
  }>(`/album/${match.id}/tracks?limit=${MAX_ALBUM_TRACKS}`);
  return {
    deezerAlbumId: match.id,
    tracks: tracks
      .map((track) => ({ title: track.title, number: track.track_position, disc: track.disk_number || 1 }))
      .sort((a, b) => a.disc - b.disc || a.number - b.number),
  };
}

export type AlbumSummary = { checked: number; linked: number; unreachable: boolean };

function listenedBy(userId?: string) {
  return userId
    ? sql`AND EXISTS (SELECT 1 FROM user_track_plays p WHERE p.track_id = t.id AND p.user_id = ${userId})`
    : sql``;
}

export async function fillAlbumsFromDeezer(limit = 100, userId?: string): Promise<AlbumSummary> {
  const rows = await sql`
    SELECT t.id, t.deezer_id FROM tracks t
    WHERE t.deezer_id IS NOT NULL AND NOT t.deezer_album_missing AND t.album_id IS NULL ${listenedBy(userId)}
    ORDER BY t.id
    LIMIT ${limit}`;
  const summary: AlbumSummary = { checked: 0, linked: 0, unreachable: false };
  for (const row of rows) {
    let album: string | null;
    try {
      album = await deezerAlbumOf(row.deezer_id);
    } catch {
      summary.unreachable = true;
      break;
    }
    summary.checked++;
    if (album && (await linkAlbums([{ trackId: row.id, album }], "deezer")) > 0) {
      summary.linked++;
    } else {
      await sql`UPDATE tracks SET deezer_album_missing = true WHERE id = ${row.id}`;
    }
  }
  return summary;
}

export async function getPreviewUrl(deezerId: number): Promise<string | null> {
  const body = await deezerGet<{ preview?: string }>(`/track/${deezerId}`, { throwOnError: true });
  return body.preview || null;
}

async function saveMatch(trackId: string, match: DeezerMatch) {
  const navCover = coverUrl(trackId);
  await sql`
    UPDATE tracks
    SET deezer_id = ${match.deezerId},
        cover = CASE WHEN navidrome_cover IS NOT NULL THEN ${navCover} ELSE ${match.cover || null} END,
        duration_ms = coalesce(duration_ms, ${match.durationMs}),
        deezer_missing = ${!match.cover} AND navidrome_cover IS NULL
    WHERE id = ${trackId}`;
  if (match.album) await linkAlbums([{ trackId, album: match.album }], "deezer");
}

export type MatchSummary = {
  checked: number;
  matched: number;
  missing: string[];
  unreachable: boolean;
};

export function needsDeezer() {
  return sql`(t.deezer_id IS NULL OR t.duration_ms IS NULL OR (t.cover IS NULL AND t.navidrome_cover IS NULL))
    AND NOT t.deezer_missing`;
}

export async function matchMissingTracks(limit = 200, userId?: string): Promise<MatchSummary> {
  const rows = await sql`
    SELECT t.id, t.title, a.name AS artist
    FROM tracks t JOIN artists a ON a.id = t.artist_id
    WHERE ${needsDeezer()} ${listenedBy(userId)}
    ORDER BY t.id
    LIMIT ${limit}`;

  const summary: MatchSummary = { checked: 0, matched: 0, missing: [], unreachable: false };
  for (const row of rows) {
    const title: string = row.title;
    const artist: string = row.artist;
    let match: DeezerMatch | null;
    try {
      match = await findDeezerCover(artist, title);
    } catch {
      summary.unreachable = true;
      break;
    }
    summary.checked++;
    if (match) {
      await saveMatch(row.id, match);
      summary.matched++;
    } else {
      await sql`UPDATE tracks SET deezer_missing = true WHERE id = ${row.id}`;
      summary.missing.push(`${artist} – ${title}`);
    }
  }
  return summary;
}

export async function ensureDeezerId(trackId: string): Promise<number | null> {
  const [row] = await sql`
    SELECT t.deezer_id, t.title, a.name AS artist
    FROM tracks t JOIN artists a ON a.id = t.artist_id
    WHERE t.id = ${trackId}`;
  if (!row) return null;
  if (row.deezer_id != null) return row.deezer_id;

  const match = await findDeezerTrack(row.artist, row.title);
  if (!match) {
    await sql`UPDATE tracks SET deezer_missing = true WHERE id = ${trackId}`;
    return null;
  }
  await saveMatch(trackId, match);
  return match.deezerId;
}

export type TrackDetails = { cover: string; durationMs?: number };

export async function findTrackDetails(trackId: string, artist: string, title: string): Promise<TrackDetails | null> {
  const [row] = await sql`SELECT cover, navidrome_cover, duration_ms FROM tracks WHERE id = ${trackId}`;
  if (row?.navidrome_cover) return { cover: coverUrl(trackId), durationMs: row.duration_ms ?? undefined };
  if (row?.cover) return { cover: row.cover, durationMs: row.duration_ms ?? undefined };

  const match = await findDeezerTrack(artist, title);
  if (!match) return null;
  await saveMatch(trackId, match);
  return { cover: match.cover, durationMs: match.durationMs };
}
