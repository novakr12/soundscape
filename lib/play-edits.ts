import { type ImportResult, importListens } from "./imports";
import { deleteValues, keys } from "./kv";
import { sql } from "./postgres";

export const MAX_PLAYS_PER_DELETE = 1000;

export type PlayKey = { playId: string; playedAt: Date };

type StoredPlay = {
  trackId: string;
  playedAt: Date;
  playId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function deletePlay(userId: string, key: PlayKey): Promise<StoredPlay | null> {
  if (!UUID.test(key.playId) || Number.isNaN(key.playedAt.getTime())) return null;
  const [row] = await sql`
    DELETE FROM plays WHERE id = ${key.playId} AND user_id = ${userId} AND played_at = ${key.playedAt}
    RETURNING track_id, played_at`;
  if (!row) return null;
  const play: StoredPlay = { trackId: row.track_id, playedAt: row.played_at, playId: key.playId };

  await deleteValues(keys.listeningRecord(userId));
  return play;
}

export async function deletePlays(userId: string, plays: PlayKey[]): Promise<number> {
  const valid = plays
    .slice(0, MAX_PLAYS_PER_DELETE)
    .filter((play) => UUID.test(play.playId) && !Number.isNaN(play.playedAt.getTime()));
  if (valid.length === 0) return 0;
  const result = await sql`
    DELETE FROM plays p
    USING unnest(${valid.map((play) => play.playId)}::uuid[], ${valid.map((play) => play.playedAt.toISOString())}::timestamptz[])
      AS target(id, played_at)
    WHERE p.user_id = ${userId} AND p.id = target.id AND p.played_at = target.played_at`;
  if (result.count > 0) await deleteValues(keys.listeningRecord(userId));
  return result.count;
}

export async function deleteAllPlays(userId: string): Promise<number> {
  const genKey = keys.historyGeneration(userId);
  const count = await sql.begin(async (transaction) => {
    await transaction`SELECT pg_advisory_xact_lock(hashtext(${`history:${userId}`}))`;
    await transaction`
      INSERT INTO kv (key, value, expires_at) VALUES (${genKey}, '1', NULL)
      ON CONFLICT (key) DO UPDATE SET value = to_jsonb((kv.value #>> '{}')::int + 1), expires_at = NULL`;
    await transaction`DELETE FROM user_track_plays WHERE user_id = ${userId}`;
    const result = await transaction`DELETE FROM plays WHERE user_id = ${userId}`;
    await transaction`DELETE FROM import_state WHERE user_id = ${userId}`;
    return result.count;
  });

  await deleteValues(keys.listeningRecord(userId));
  return count;
}

export async function editPlay(
  userId: string,
  key: PlayKey,
  artist: string,
  title: string,
): Promise<ImportResult | null> {
  if (!UUID.test(key.playId) || Number.isNaN(key.playedAt.getTime())) return null;
  if (!artist.trim() || !title.trim()) return { imported: 0, skipped: 1, catalogNodesCreated: 0 };
  const result = await sql.begin(async (tx) => {
    const [row] = await tx`
      DELETE FROM plays WHERE id = ${key.playId} AND user_id = ${userId} AND played_at = ${key.playedAt}
      RETURNING track_id, played_at`;
    if (!row) return null;
    const imported = await importListens(userId, [{ artist, title, playedAt: row.played_at }], tx);
    if (imported.imported === 0) throw new Error("Edited play could not be saved");
    return imported;
  });
  if (result) await deleteValues(keys.listeningRecord(userId));
  return result;
}
