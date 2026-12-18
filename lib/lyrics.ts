import { request } from "./http";
import { getValue, setValue } from "./kv";
import { fromLrclib, fromNavidrome, fromSubsonicLyrics, type LrclibHit, type Lyrics } from "./lyrics-text";
import { call, getNavidrome, isSongId } from "./navidrome";
import { sql } from "./postgres";

const FOUND_SECONDS = 30 * 24 * 60 * 60;
const MISSING_SECONDS = 24 * 60 * 60;
const lrclib = () => process.env.LRCLIB_URL ?? "https://lrclib.net";

export type LyricsQuery = { trackId: string; songId?: string; artist?: string; title?: string; album?: string };
type LookupResult = { lyrics: Lyrics | null; ok: boolean };
type SongFacts = { artist: string; title: string; album?: string; seconds?: number; inCatalog: boolean };

export function lyricsCacheKey(
  userId: string,
  query: Pick<LyricsQuery, "trackId" | "songId">,
  inCatalog: boolean,
): string {
  if (query.songId) return `lyrics:nd:${userId}:${query.songId}`;
  return inCatalog ? `lyrics:${query.trackId}` : `lyrics:u:${userId}:${query.trackId}`;
}

export async function interpretLrclibResponse(response: Response, seconds?: number): Promise<LookupResult> {
  if (!response.ok) return { lyrics: null, ok: false };
  const hits = (await response.json()) as LrclibHit[];
  return { lyrics: Array.isArray(hits) ? fromLrclib(hits, seconds) : null, ok: true };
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
  const artist = (row?.artist as string | undefined) ?? query.artist;
  const title = (row?.title as string | undefined) ?? query.title;
  if (!artist || !title) return null;
  const durationMs = row?.duration_ms as number | null | undefined;
  return {
    artist,
    title,
    album: (row?.album as string | null | undefined) ?? query.album,
    seconds: durationMs ? durationMs / 1000 : undefined,
    inCatalog: Boolean(row),
  };
}

async function fromLrclibFor(facts: SongFacts | null): Promise<LookupResult> {
  if (!facts) return { lyrics: null, ok: true };
  const url = new URL("/api/search", lrclib());
  url.searchParams.set("artist_name", facts.artist);
  url.searchParams.set("track_name", facts.title);
  if (facts.album) url.searchParams.set("album_name", facts.album);
  try {
    const first = await interpretLrclibResponse(await request(url, { timeoutMs: 8000 }), facts.seconds);
    if (!first.ok) return first;
    if (first.lyrics || !facts.album) return first;
    url.searchParams.delete("album_name");
    return await interpretLrclibResponse(await request(url, { timeoutMs: 8000 }), facts.seconds);
  } catch {
    return { lyrics: null, ok: false };
  }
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
    await setValue(key, { lyrics: lrclibResult.lyrics }, FOUND_SECONDS);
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
