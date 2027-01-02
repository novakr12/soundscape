import { cleanAlbum } from "./albums";
import { artistIdFor, artistParts, slug } from "./catalog";
import { getValue, keys, setValue } from "./kv";
import { albumKey } from "./music";
import type { Navidrome } from "./navidrome";
import { type AlbumSummary, getAlbumSummaries } from "./navidrome-library";
import { sql } from "./postgres";

const BATCH = 500;
const MOST_BATCHES = 20;
const CACHE_SECONDS = 60 * 60;
const COMPILATION_ARTISTS = new Set([
  "various-artists",
  "various",
  "va",
  "v-a",
  "soundtrack",
  "original-soundtrack",
  "original-motion-picture-soundtrack",
  "original-cast-recording",
  "compilation",
  "unknown-artist",
]);

export function seededShuffle<T>(items: T[], seed: string) {
  let state = 0;
  for (const char of seed) state = (state * 31 + char.charCodeAt(0)) >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function artistCandidates(artist: string) {
  const ids = new Set<string>();
  const raw = artistIdFor(artist);
  if (raw) ids.add(raw);
  for (const part of artistParts(artist)) {
    const id = artistIdFor(part);
    if (id) ids.add(id);
  }
  return [...ids];
}

export function unplayedOf(
  albums: AlbumSummary[],
  played: Set<string>,
  options: { aliases?: Map<string, string>; playedTitles?: Set<string> } = {},
) {
  const { aliases, playedTitles } = options;
  let playedArray: string[] | null = null;
  const hasPlayedTitle = (titleSlug: string) => {
    if (playedTitles) return playedTitles.has(titleSlug);
    playedArray ??= [...played];
    const suffix = `-${titleSlug}`;
    return playedArray.some((id) => id.endsWith(suffix));
  };

  return albums.filter((album) => {
    const titleSlug = slug(cleanAlbum(album.name));
    if (!titleSlug) return false;
    const rawArtistId = artistIdFor(album.artist);
    if (!rawArtistId || COMPILATION_ARTISTS.has(rawArtistId)) {
      if (hasPlayedTitle(titleSlug)) return false;
    }
    const candidates = artistCandidates(album.artist);
    if (candidates.length === 0) return false;
    for (const candidate of candidates) {
      const resolved = aliases?.get(candidate);
      if (played.has(`${candidate}-${titleSlug}`)) return false;
      if (resolved && played.has(`${resolved}-${titleSlug}`)) return false;
    }
    return albumKey(aliases?.get(rawArtistId) ?? rawArtistId, album.name) !== null;
  });
}

async function playedAlbums(userId: string) {
  const rows = await sql`
    SELECT DISTINCT t.album_id, al.title
    FROM user_track_plays p
    JOIN tracks t ON t.id = p.track_id
    LEFT JOIN albums al ON al.id = t.album_id
    WHERE p.user_id = ${userId} AND t.album_id IS NOT NULL`;
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (const row of rows) {
    ids.add(row.album_id as string);
    if (typeof row.title === "string") {
      const titleSlug = slug(cleanAlbum(row.title));
      if (titleSlug) titles.add(titleSlug);
    }
  }
  return { ids, titles };
}

async function artistAliasesFor(albums: AlbumSummary[]) {
  const ids = [...new Set(albums.flatMap((album) => artistCandidates(album.artist)))];
  if (ids.length === 0) return new Map<string, string>();
  const rows = await sql`SELECT alias, artist_id FROM artist_aliases WHERE alias = ANY(${ids})`;
  return new Map(rows.map((row) => [row.alias as string, row.artist_id as string]));
}

async function libraryAlbums(server: Navidrome) {
  const albums: AlbumSummary[] = [];
  for (let batch = 0; batch < MOST_BATCHES; batch++) {
    const found = await getAlbumSummaries(server, batch * BATCH, BATCH);
    albums.push(...found);
    if (found.length < BATCH) break;
  }
  return albums;
}

export async function unplayedAlbums(userId: string, server: Navidrome, today: string) {
  const key = keys.navidromeAlbums(userId);
  let albums = await getValue<AlbumSummary[]>(key);
  if (!albums) {
    albums = await libraryAlbums(server);
    await setValue(key, albums, CACHE_SECONDS);
  }
  const [played, aliases] = await Promise.all([playedAlbums(userId), artistAliasesFor(albums)]);
  return seededShuffle(
    unplayedOf(albums, played.ids, { aliases, playedTitles: played.titles }),
    `${userId}:${today}`,
  ).map((album) => album.id);
}
