import type { TransactionSql } from "postgres";
import { linkAlbums } from "./albums";
import { resolveTracks } from "./aliases";
import { artistIdFor, mainArtist, songArtist, songTitle, validMbid } from "./catalog";
import { deleteValues, keys } from "./kv";
import { sql } from "./postgres";

export type Listen = {
  artist: string;
  title: string;
  playedAt: Date;
  mbid?: string;
  durationMs?: number;
  album?: string;
  trackNumber?: number;
};

export type ImportResult = {
  imported: number;
  skipped: number;
  catalogNodesCreated: number;
};

const PLAYS_PER_INSERT = 5000;
export const MAX_TEXT = 300;
const ALLOWED_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_DURATION_MS = 2_147_483_647;

export function validDurationMs(value: unknown): number | undefined {
  const ms = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(ms)) return undefined;
  const rounded = Math.round(ms);
  return rounded >= 1 && rounded <= MAX_DURATION_MS ? rounded : undefined;
}

export function durationMsOf(info?: { duration_ms?: unknown; duration?: unknown }): number | undefined {
  return (
    validDurationMs(info?.duration_ms) ??
    (info?.duration !== undefined ? validDurationMs(Number(info.duration) * 1000) : undefined)
  );
}

export type NewTrack = {
  trackId: string;
  title: string;
  artistId: string;
  artist: string;
  mbid?: string | null;
  durationMs?: number | null;
};

export function pickArtistName(artistId: string, candidate: string, existing?: string): string {
  const clean = songArtist(candidate);
  if (existing && artistIdFor(existing) === artistId) return existing;
  if (artistIdFor(clean) === artistId) return clean;
  const primary = mainArtist(clean);
  if (artistIdFor(primary) === artistId) return primary;
  return existing ?? primary;
}

export async function saveTracks(tracks: NewTrack[], db: typeof sql | TransactionSql = sql) {
  const artists = new Map<string, string>();
  for (const track of tracks) {
    artists.set(track.artistId, pickArtistName(track.artistId, track.artist, artists.get(track.artistId)));
  }
  const newArtists = await db`
    INSERT INTO artists (id, name)
    SELECT * FROM unnest(${[...artists.keys()]}::text[], ${[...artists.values()]}::text[])
    ON CONFLICT (id) DO NOTHING
    RETURNING id`;
  const saved = await db`
    INSERT INTO tracks (id, title, artist_id, mbid, duration_ms)
    SELECT * FROM unnest(
      ${tracks.map((track) => track.trackId)}::text[],
      ${tracks.map((track) => track.title)}::text[],
      ${tracks.map((track) => track.artistId)}::text[],
      ${tracks.map((track) => validMbid(track.mbid) ?? null)}::text[],
      ${tracks.map((track) => (track.durationMs == null ? null : (validDurationMs(track.durationMs) ?? null)))}::int[]
    )
    ON CONFLICT (id) DO UPDATE SET
      mbid = coalesce(tracks.mbid, excluded.mbid),
      duration_ms = coalesce(tracks.duration_ms, excluded.duration_ms)
    RETURNING id, xmax = 0 AS created`;
  return newArtists.length + saved.filter((row) => row.created).length;
}

export function isValidListen(listen: Listen, now = new Date()) {
  return (
    listen.artist.trim() !== "" &&
    listen.title.trim() !== "" &&
    !Number.isNaN(listen.playedAt.getTime()) &&
    listen.playedAt.getTime() <= now.getTime() + ALLOWED_CLOCK_SKEW_MS
  );
}

export async function importListens(userId: string, listens: Listen[], tx?: TransactionSql): Promise<ImportResult> {
  const db = tx ?? sql;
  const now = new Date();
  const valid = listens
    .map((listen) => ({ ...listen, artist: listen.artist.slice(0, MAX_TEXT), title: listen.title.slice(0, MAX_TEXT) }))
    .filter((listen) => isValidListen(listen, now));
  const skipped = listens.length - valid.length;
  if (valid.length === 0) return { imported: 0, skipped, catalogNodesCreated: 0 };

  const resolved = await resolveTracks(valid, db);
  const uniqueTracks = new Map<string, NewTrack>();
  for (const [i, l] of valid.entries()) {
    const { trackId, artistId } = resolved[i];
    const seen = uniqueTracks.get(trackId);
    const artist = pickArtistName(artistId, l.artist, seen?.artist);
    const keepSeenTitle =
      seen !== undefined && artistIdFor(seen.artist) === artistId && artistIdFor(songArtist(l.artist)) !== artistId;
    uniqueTracks.set(trackId, {
      trackId,
      title: keepSeenTitle ? seen.title : songTitle(l.title),
      artistId,
      artist,
      mbid: seen?.mbid ?? validMbid(l.mbid) ?? null,
      durationMs: seen?.durationMs ?? validDurationMs(l.durationMs) ?? null,
    });
  }
  const created = await saveTracks(
    [...uniqueTracks.values()].sort((a, b) => (a.trackId < b.trackId ? -1 : 1)),
    db,
  );

  const albumLinks = valid.flatMap((listen, i) =>
    listen.album ? [{ trackId: resolved[i].trackId, album: listen.album, number: listen.trackNumber }] : [],
  );
  if (albumLinks.length > 0) await linkAlbums(albumLinks, "listen", tx);

  const plays = valid.map((listen, i) => ({ trackId: resolved[i].trackId, playedAt: listen.playedAt }));

  for (let i = 0; i < plays.length; i += PLAYS_PER_INSERT) {
    const batch = plays.slice(i, i + PLAYS_PER_INSERT);
    await db`
      INSERT INTO plays (id, user_id, track_id, played_at)
      SELECT gen_random_uuid(), ${userId}, track_id, played_at
      FROM unnest(${batch.map((play) => play.trackId)}::text[], ${batch.map((play) => play.playedAt.toISOString())}::timestamptz[])
        AS play(track_id, played_at)`;
  }

  if (!tx) await deleteValues(keys.listeningRecord(userId));

  return { imported: plays.length, skipped, catalogNodesCreated: created };
}
