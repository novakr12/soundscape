import type { TransactionSql } from "postgres";
import { artistIdFor, mainArtist, trackIdFor } from "./catalog";
import { sql } from "./postgres";

export type Resolved = { trackId: string; artistId: string };

export async function resolveTracks(
  songs: { artist: string; title: string }[],
  db: typeof sql | TransactionSql = sql,
): Promise<Resolved[]> {
  const raw = songs.map((song) => {
    const artistId = artistIdFor(song.artist);
    const trackId = trackIdFor(song.artist, song.title);
    const titleSlug = trackId.slice(artistId.length + 1);
    const primaryArtistId = artistIdFor(mainArtist(song.artist));
    return {
      trackId,
      artistId,
      titleSlug,
      primaryArtistId: primaryArtistId && primaryArtistId !== artistId ? primaryArtistId : null,
    };
  });
  if (raw.length === 0) return [];
  const allArtistIds = [
    ...new Set(raw.flatMap((r) => (r.primaryArtistId ? [r.artistId, r.primaryArtistId] : [r.artistId]))),
  ];
  const artistAliases = new Map(
    (await db`SELECT alias, artist_id FROM artist_aliases WHERE alias = ANY(${allArtistIds})`).map((row) => [
      row.alias as string,
      row.artist_id as string,
    ]),
  );
  const candidates = raw.map((r) => {
    const artistId = artistAliases.get(r.artistId) ?? r.artistId;
    const trackId = artistAliases.has(r.artistId) ? `${artistId}-${r.titleSlug}` : r.trackId;
    const primaryArtistId = r.primaryArtistId ? (artistAliases.get(r.primaryArtistId) ?? r.primaryArtistId) : null;
    const primaryTrackId = primaryArtistId && primaryArtistId !== artistId ? `${primaryArtistId}-${r.titleSlug}` : null;
    return { trackId, artistId, primaryArtistId, primaryTrackId };
  });
  const allTrackIds = [
    ...new Set(
      raw.flatMap((r, i) => {
        const ids = [r.trackId, candidates[i].trackId];
        if (candidates[i].primaryTrackId) ids.push(candidates[i].primaryTrackId);
        return ids;
      }),
    ),
  ];
  const trackAliases = new Map(
    (
      await db`
        SELECT x.alias, x.track_id, t.artist_id
        FROM track_aliases x JOIN tracks t ON t.id = x.track_id
        WHERE x.alias = ANY(${allTrackIds})`
    ).map((row) => [row.alias as string, { trackId: row.track_id as string, artistId: row.artist_id as string }]),
  );
  const primaryFallbacks = candidates.filter(
    (candidate, i) =>
      candidate.primaryTrackId && !trackAliases.has(raw[i].trackId) && !trackAliases.has(candidate.trackId),
  );
  const existingTracks =
    primaryFallbacks.length > 0
      ? new Map(
          (
            await db`
              SELECT id, artist_id
              FROM tracks
              WHERE id = ANY(${[
                ...new Set(
                  primaryFallbacks.flatMap((c) => (c.primaryTrackId ? [c.trackId, c.primaryTrackId] : [c.trackId])),
                ),
              ]})`
          ).map((row) => [row.id as string, { trackId: row.id as string, artistId: row.artist_id as string }]),
        )
      : new Map<string, Resolved>();
  const batchPrimary = new Map<string, Resolved>();
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (candidate.primaryTrackId) continue;
    const directAlias = trackAliases.get(raw[i].trackId) ?? trackAliases.get(candidate.trackId);
    batchPrimary.set(candidate.trackId, directAlias ?? { trackId: candidate.trackId, artistId: candidate.artistId });
  }

  return raw.map((r, i) => {
    const candidate = candidates[i];
    const directAlias = trackAliases.get(r.trackId) ?? trackAliases.get(candidate.trackId);
    if (directAlias) return directAlias;
    if (candidate.primaryTrackId && !existingTracks.has(candidate.trackId)) {
      const primaryAlias = trackAliases.get(candidate.primaryTrackId);
      if (primaryAlias) return primaryAlias;
      const primaryExisting = existingTracks.get(candidate.primaryTrackId);
      if (primaryExisting) return primaryExisting;
      const primaryBatch = batchPrimary.get(candidate.primaryTrackId);
      if (primaryBatch) return primaryBatch;
    }
    return { trackId: candidate.trackId, artistId: candidate.artistId };
  });
}

export async function resolveTrackId(artist: string, title: string) {
  return (await resolveTracks([{ artist, title }]))[0].trackId;
}

export async function artistAlias(alias: string): Promise<string | null> {
  const [row] = await sql`SELECT artist_id FROM artist_aliases WHERE alias = ${alias}`;
  return row?.artist_id ?? null;
}

export async function trackAlias(alias: string): Promise<string | null> {
  const [row] = await sql`SELECT track_id FROM track_aliases WHERE alias = ${alias}`;
  return row?.track_id ?? null;
}
