import { canonicalTrackKey, isPrimaryArtistOnly, songTitle } from "./catalog";
import { moveTrack } from "./library-edits";
import { sql } from "./postgres";

export type TrackSummary = {
  id: string;
  title: string;
  artistId: string;
  artist: string;
  plays: number;
};

export type DuplicateSongMerge = {
  fromId: string;
  fromTitle: string;
  fromArtist: string;
  fromArtistId: string;
  fromPlays: number;
  intoId: string;
  intoTitle: string;
  intoArtist: string;
  intoArtistId: string;
  intoPlays: number;
};

function compareCanonicalCandidates(a: TrackSummary, b: TrackSummary) {
  const aPrimary = isPrimaryArtistOnly(a.artist);
  const bPrimary = isPrimaryArtistOnly(b.artist);
  if (aPrimary !== bPrimary) return aPrimary ? -1 : 1;

  const aClean = a.title.trim() === songTitle(a.title);
  const bClean = b.title.trim() === songTitle(b.title);
  if (aClean !== bClean) return aClean ? -1 : 1;

  if (b.plays !== a.plays) return b.plays - a.plays;
  return a.id.localeCompare(b.id);
}

/** Plans merges for tracks that resolve to the same primary artist and base song title. */
export function planDuplicateSongMerges(tracks: readonly TrackSummary[]): DuplicateSongMerge[] {
  const groups = new Map<string, TrackSummary[]>();
  for (const track of tracks) {
    const key = canonicalTrackKey(track.artist, track.title);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(track);
  }

  const merges: DuplicateSongMerge[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort(compareCanonicalCandidates);
    const target = sorted[0];
    for (const from of sorted.slice(1)) {
      if (from.id === target.id) continue;
      merges.push({
        fromId: from.id,
        fromTitle: from.title,
        fromArtist: from.artist,
        fromArtistId: from.artistId,
        fromPlays: from.plays,
        intoId: target.id,
        intoTitle: target.title,
        intoArtist: target.artist,
        intoArtistId: target.artistId,
        intoPlays: target.plays,
      });
    }
  }

  return merges.sort(
    (a, b) =>
      a.intoArtist.localeCompare(b.intoArtist) ||
      a.intoTitle.localeCompare(b.intoTitle) ||
      a.fromId.localeCompare(b.fromId),
  );
}

export async function findDuplicateSongs(): Promise<DuplicateSongMerge[]> {
  const rows = await sql`
    SELECT t.id, t.title, t.artist_id, a.name AS artist, coalesce(sum(p.plays), 0) AS plays
    FROM tracks t
    JOIN artists a ON a.id = t.artist_id
    LEFT JOIN user_track_plays p ON p.track_id = t.id
    GROUP BY t.id, t.title, t.artist_id, a.name`;
  const summaries: TrackSummary[] = rows.map((row) => ({
    id: row.id as string,
    title: row.title as string,
    artistId: row.artist_id as string,
    artist: row.artist as string,
    plays: Number(row.plays),
  }));
  return planDuplicateSongMerges(summaries);
}

export async function mergeDuplicateSongs(merges: readonly DuplicateSongMerge[]): Promise<number> {
  let merged = 0;
  for (const merge of merges) {
    const didMerge = await sql.begin(async (tx) => {
      const existing = await tx`
        SELECT id FROM tracks WHERE id = ANY(${[merge.fromId, merge.intoId]})`;
      if (existing.length < 2) return false;
      await moveTrack(tx, merge.fromId, merge.intoId, merge.intoArtistId);
      if (merge.fromArtistId !== merge.intoArtistId) {
        await tx`
          DELETE FROM artists a
          WHERE a.id = ${merge.fromArtistId}
            AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = a.id)
            AND NOT EXISTS (
              SELECT 1 FROM albums al
              JOIN tracks t ON t.album_id = al.id
              WHERE al.artist_id = a.id
            )`;
      }
      return true;
    });
    if (didMerge) merged++;
  }
  return merged;
}
