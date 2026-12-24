import type { TransactionSql } from "postgres";
import { resolveTracks } from "./aliases";
import { importListens, type Listen } from "./imports";
import { deleteValues, keys } from "./kv";
import { deletePlays, MAX_PLAYS_PER_DELETE } from "./play-edits";
import { sql } from "./postgres";

const SAME_PLAY_MS = 60 * 1000;

export type DuplicatePlay = {
  playId: string;
  playedAt: Date;
  keptAt: Date;
  trackId: string;
  title: string;
  artist: string;
};

export async function usersWithPlays(): Promise<string[]> {
  const rows = await sql`SELECT DISTINCT user_id FROM user_track_plays ORDER BY user_id`;
  return rows.map((row) => row.user_id as string);
}

export async function findDuplicatePlays(userId: string): Promise<DuplicatePlay[]> {
  const cursor = sql`
    SELECT p.id, p.played_at, p.track_id, t.title, a.name AS artist
    FROM user_track_plays utp
    JOIN plays p ON p.user_id = utp.user_id AND p.track_id = utp.track_id
    JOIN tracks t ON t.id = p.track_id
    JOIN artists a ON a.id = t.artist_id
    WHERE utp.user_id = ${userId} AND utp.plays > 1
    ORDER BY p.track_id, p.played_at, p.id`.cursor(2000);

  const duplicates: DuplicatePlay[] = [];
  let kept: { id: string; played_at: Date; track_id: string; title: string; artist: string } | null = null;
  for await (const batch of cursor) {
    for (const row of batch) {
      const play = row as { id: string; played_at: Date; track_id: string; title: string; artist: string };
      if (
        kept &&
        play.track_id === kept.track_id &&
        play.played_at.getTime() - kept.played_at.getTime() <= SAME_PLAY_MS
      ) {
        duplicates.push({
          playId: play.id,
          playedAt: play.played_at,
          keptAt: kept.played_at,
          trackId: play.track_id,
          title: play.title,
          artist: play.artist,
        });
      } else {
        kept = play;
      }
    }
  }
  return duplicates.sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime());
}

export async function removeDuplicatePlays(userId: string, duplicates: DuplicatePlay[]): Promise<number> {
  let removed = 0;
  for (let i = 0; i < duplicates.length; i += MAX_PLAYS_PER_DELETE) {
    const chunk = duplicates.slice(i, i + MAX_PLAYS_PER_DELETE);
    removed += await deletePlays(userId, chunk);
  }
  return removed;
}

export async function withoutKnownPlays(
  userId: string,
  listens: Listen[],
  within = SAME_PLAY_MS,
  db: typeof sql | TransactionSql = sql,
): Promise<Listen[]> {
  const times = listens.map((listen) => listen.playedAt.getTime()).filter((time) => !Number.isNaN(time));
  if (times.length === 0) return listens;
  const from = new Date(Math.min(...times) - within);
  const to = new Date(Math.max(...times) + within);
  const resolved = await resolveTracks(listens, db);
  const trackIds = [...new Set(resolved.map((track) => track.trackId))];

  const known = new Map<string, number[]>();
  const rows =
    trackIds.length > 0
      ? await db`
          SELECT played_at, track_id FROM plays
          WHERE user_id = ${userId} AND played_at >= ${from} AND played_at <= ${to} AND track_id = ANY(${trackIds})`
      : [];
  for (const row of rows) {
    let seen = known.get(row.track_id);
    if (!seen) {
      seen = [];
      known.set(row.track_id, seen);
    }
    seen.push(row.played_at.getTime());
  }
  return listens.filter((listen, i) => {
    const trackId = resolved[i].trackId;
    const at = listen.playedAt.getTime();
    let plays = known.get(trackId);
    if (plays?.some((time) => Math.abs(time - at) <= within)) return false;
    if (!plays) {
      plays = [];
      known.set(trackId, plays);
    }
    plays.push(at);
    return true;
  });
}

export async function importOnce(userId: string, timed: Listen[], untimed: Listen[]) {
  const done = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`submit:${userId}`}, 0))`;
    const fresh = [...(await withoutKnownPlays(userId, timed, 0, tx)), ...untimed];
    return { fresh, result: await importListens(userId, fresh, tx) };
  });
  if (done.result.imported > 0) await deleteValues(keys.listeningRecord(userId));
  return done;
}
