import { randomUUID } from "node:crypto";
import { deleteValues, keys } from "./kv";
import { publishPlay } from "./live";
import { sql } from "./postgres";

export type Play = {
  playId: string;
  userId: string;
  trackId: string;
  title: string;
  artist: string;
  cover?: string;
  playedAt: string;
  count: number;
};

export async function recordPlay(
  userId: string,
  trackId: string,
  { playId = randomUUID(), playedAt = new Date() }: { playId?: string; playedAt?: Date } = {},
): Promise<(Play & { repeated: boolean }) | null> {
  let [found] = await sql`
    SELECT t.id, t.title, a.name AS artist, t.cover
    FROM tracks t JOIN artists a ON a.id = t.artist_id
    WHERE t.id = ${trackId}`;
  if (!found) {
    [found] = await sql`
      SELECT t.id, t.title, a.name AS artist, t.cover
      FROM track_aliases x
      JOIN tracks t ON t.id = x.track_id
      JOIN artists a ON a.id = t.artist_id
      WHERE x.alias = ${trackId}`;
  }
  if (!found) return null;

  const resolvedId: string = found.id;
  const title: string = found.title;
  const artist: string = found.artist;
  const cover: string | undefined = found.cover ?? undefined;

  const { repeated, count } = await sql.begin(async (transaction) => {
    const inserted = await transaction`
      INSERT INTO plays (id, user_id, track_id, played_at) VALUES (${playId}, ${userId}, ${resolvedId}, ${playedAt})
      ON CONFLICT (id) DO NOTHING RETURNING id`;
    const [counted] = await transaction`
      SELECT plays FROM user_track_plays WHERE user_id = ${userId} AND track_id = ${resolvedId}`;
    return { repeated: inserted.length === 0, count: (counted?.plays as number | undefined) ?? 0 };
  });

  const track = { trackId: resolvedId, title, artist, cover };
  if (!repeated) {
    await deleteValues(keys.listeningRecord(userId));
    await publishPlay({ userId, ...track, playedAt: playedAt.toISOString() });
  }

  return {
    playId,
    userId,
    ...track,
    playedAt: playedAt.toISOString(),
    count,
    repeated,
  };
}
