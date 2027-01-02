import { request } from "./http";
import { getValue, setValue } from "./kv";
import {
  buildLrclibQueries,
  fromLrclib,
  fromNavidrome,
  fromSubsonicLyrics,
  isStrongSyncedMatch,
  type LrclibHit,
  type LrclibTarget,
  type Lyrics,
} from "./lyrics-text";
import { call, getNavidrome, isSongId } from "./navidrome";
import { sql } from "./postgres";

const FOUND_SECONDS = 30 * 24 * 60 * 60;
const INSTRUMENTAL_SECONDS = 7 * 24 * 60 * 60;
const MISSING_SECONDS = 24 * 60 * 60;
const lrclib = () => process.env.LRCLIB_URL ?? "https://lrclib.net";

export type LyricsQuery = {
  trackId: string;
  songId?: string;
  artist?: string;
  title?: string;
  album?: string;
  duration?: number;
};
type LookupResult = { lyrics: Lyrics | null; ok: boolean };
type SongFacts = { artist: string; title: string; album?: string; seconds?: number; inCatalog: boolean };

export function lyricsCacheKey(
  userId: string,
  query: Pick<LyricsQuery, "trackId" | "songId">,
  inCatalog: boolean,
): string {
  if (query.songId) return `lyrics:v2:nd:${userId}:${query.songId}`;
  return inCatalog ? `lyrics:v2:${query.trackId}` : `lyrics:v2:u:${userId}:${query.trackId}`;
}

export async function interpretLrclibResponse(
  response: Response,
  target?: number | LrclibTarget,
): Promise<LookupResult> {
  if (!response.ok) return { lyrics: null, ok: false };
  const hits = (await response.json()) as LrclibHit[];
  return { lyrics: Array.isArray(hits) ? fromLrclib(hits, target) : null, ok: true };
}

function hitKey(hit: LrclibHit): string {
  if (typeof hit.id === "number" && Number.isFinite(hit.id)) return `id:${hit.id}`;
  return `${hit.artistName ?? ""}\0${hit.trackName ?? ""}\0${hit.albumName ?? ""}\0${hit.duration ?? ""}`;
}

async function fromNavidromeFor(userId: string, songId: string): Promise<LookupResult> {
  const server = await getNavidrome(userId);
  if (!server) return { lyrics: null, ok: true };
  try {
    const answer = await call<{ lyricsList?: { structuredLyrics?: Parameters<typeof fromNavidrome>[0] } }>(
      server,
      "getLyricsBySongId",
      [["id", songId]],
    );
    return { lyrics: fromNavidrome(answer.lyricsList?.structuredLyrics), ok: true };
  } catch {
    return { lyrics: null, ok: false };
  }
}

async function fromClassicSubsonicFor(userId: string, facts: SongFacts | null): Promise<LookupResult> {
  const server = await getNavidrome(userId);
  if (!server || !facts) return { lyrics: null, ok: true };
  try {
    const answer = await call<{ lyrics?: { value?: unknown } }>(server, "getLyrics", [
      ["artist", facts.artist],
      ["title", facts.title],
    ]);
    return { lyrics: fromSubsonicLyrics(answer.lyrics), ok: true };
  } catch {
    return { lyrics: null, ok: false };
  }
}

async function songFacts(query: LyricsQuery): Promise<SongFacts | null> {
  const [row] = await sql`
    SELECT t.title, a.name AS artist, t.duration_ms, al.title AS album
    FROM tracks t JOIN artists a ON a.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${query.trackId}`;
  const inCatalog = Boolean(row);
  const shared = inCatalog && !query.songId;
  const dbArtist = row?.artist as string | undefined;
  const dbTitle = row?.title as string | undefined;
  const dbAlbum = (row?.album as string | null | undefined) ?? undefined;
  const artist = shared ? (dbArtist ?? query.artist) : (query.artist ?? dbArtist);
  const title = shared ? (dbTitle ?? query.title) : (query.title ?? dbTitle);
  if (!artist || !title) return null;
  const durationMs = row?.duration_ms as number | null | undefined;
  const stored = durationMs ? durationMs / 1000 : undefined;
  const queryDuration =
    typeof query.duration === "number" && Number.isFinite(query.duration) && query.duration > 0
      ? query.duration
      : undefined;
  return {
    artist,
    title,
    album: shared ? (dbAlbum ?? query.album) : (query.album ?? dbAlbum),
    // Without a songId the answer is shared by everyone, and the client may only know the length of its preview.
    seconds: query.songId ? (queryDuration ?? stored) : (stored ?? queryDuration),
    inCatalog,
  };
}

async function fromLrclibFor(facts: SongFacts | null): Promise<LookupResult> {
  if (!facts) return { lyrics: null, ok: true };
  const target: LrclibTarget = {
    artist: facts.artist,
    title: facts.title,
    album: facts.album,
    seconds: facts.seconds,
  };
  const collected: LrclibHit[] = [];
  const seen = new Set<string>();
  let anyError = false;

  for (const params of buildLrclibQueries(facts)) {
    const url = new URL("/api/search", lrclib());
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    try {
      const response = await request(url, { timeoutMs: 8000 });
      if (!response.ok) {
        anyError = true;
        continue;
      }
      const hits = (await response.json()) as LrclibHit[];
      if (Array.isArray(hits)) {
        for (const hit of hits) {
          const key = hitKey(hit);
          if (seen.has(key)) continue;
          seen.add(key);
          collected.push(hit);
        }
      }
      if (isStrongSyncedMatch(collected, target)) {
        const lyrics = fromLrclib(collected, target);
        if (lyrics) return { lyrics, ok: true };
      }
    } catch {
      anyError = true;
    }
  }

  const finalLyrics = fromLrclib(collected, target);
  if (finalLyrics) return { lyrics: finalLyrics, ok: true };
  return { lyrics: null, ok: !anyError };
}

export async function lookupLyrics(
  userId: string,
  query: LyricsQuery,
): Promise<{ lyrics: Lyrics | null; transientError: boolean }> {
  const facts = query.songId ? null : await songFacts(query);
  const key = lyricsCacheKey(userId, query, facts?.inCatalog ?? false);
  const cached = await getValue<{ lyrics: Lyrics | null }>(key);
  if (cached) return { lyrics: cached.lyrics, transientError: false };

  let transientError = false;
  if (query.songId && isSongId(query.songId)) {
    const navidrome = await fromNavidromeFor(userId, query.songId);
    if (navidrome.lyrics) {
      await setValue(key, { lyrics: navidrome.lyrics }, FOUND_SECONDS);
      return { lyrics: navidrome.lyrics, transientError: false };
    }
    if (!navidrome.ok) transientError = true;
  }

  const resolvedFacts = facts ?? (await songFacts(query));
  const lrclibResult = await fromLrclibFor(resolvedFacts);
  if (lrclibResult.lyrics) {
    const ttl = lrclibResult.lyrics.instrumental ? INSTRUMENTAL_SECONDS : FOUND_SECONDS;
    await setValue(key, { lyrics: lrclibResult.lyrics }, ttl);
    return { lyrics: lrclibResult.lyrics, transientError: false };
  }
  if (!lrclibResult.ok) transientError = true;

  const subsonicResult = await fromClassicSubsonicFor(userId, resolvedFacts);
  if (subsonicResult.lyrics) {
    await setValue(key, { lyrics: subsonicResult.lyrics }, FOUND_SECONDS);
    return { lyrics: subsonicResult.lyrics, transientError: false };
  }
  if (!subsonicResult.ok) transientError = true;

  if (!transientError) {
    await setValue(key, { lyrics: null }, MISSING_SECONDS);
  }
  return { lyrics: null, transientError };
}

export async function findLyrics(userId: string, query: LyricsQuery): Promise<Lyrics | null> {
  return (await lookupLyrics(userId, query)).lyrics;
}
