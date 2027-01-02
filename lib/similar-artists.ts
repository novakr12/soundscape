import { artistIdFor, mainArtist } from "./catalog";
import { deezerRelatedArtistsResult } from "./deezer";
import { artistFromSearch } from "./genres";
import { request } from "./http";
import { sql } from "./postgres";

const listenBrainz = () => process.env.LISTENBRAINZ_API_URL ?? "https://api.listenbrainz.org/1";
const KEPT_MS = 24 * 60 * 60 * 1000;
const MAX_KEPT = 500;
const kept = new Map<string, { names: string[]; at: number }>();

type RadioPick = { similar_artist_name?: string };

async function mbidFor(artistId: string, name: string): Promise<{ mbid: string | null; ok: boolean }> {
  const [row] = await sql`SELECT mbid FROM artists WHERE id = ${artistId}`;
  if (row?.mbid) return { mbid: row.mbid as string, ok: true };
  let failed = false;
  const mbid = await artistFromSearch(name, true).catch(() => {
    failed = true;
    return null;
  });
  if (mbid) {
    if (row) await sql`UPDATE artists SET mbid = ${mbid} WHERE id = ${artistId} AND mbid IS NULL`;
    return { mbid, ok: true };
  }
  const primary = mainArtist(name);
  if (!primary || primary === name) return { mbid: null, ok: !failed };
  const primaryMbid = await artistFromSearch(primary, true).catch(() => {
    failed = true;
    return null;
  });
  return { mbid: primaryMbid, ok: Boolean(primaryMbid) || !failed };
}

async function listenBrainzSimilarResult(mbid: string, limit: number): Promise<{ names: string[]; ok: boolean }> {
  const query = new URLSearchParams({
    mode: "easy",
    max_similar_artists: String(limit),
    max_recordings_per_artist: "1",
    pop_begin: "0",
    pop_end: "100",
  });
  let response: Response;
  try {
    response = await request(`${listenBrainz()}/lb-radio/artist/${encodeURIComponent(mbid)}?${query}`, {
      timeoutMs: 4_000,
    });
  } catch {
    return { names: [], ok: false };
  }
  if (response.status === 404) return { names: [], ok: true };
  if (!response.ok) return { names: [], ok: false };
  let body: Record<string, RadioPick[]>;
  try {
    body = (await response.json()) as Record<string, RadioPick[]>;
  } catch {
    return { names: [], ok: false };
  }
  const names = Object.entries(body)
    .filter(([id]) => id !== mbid)
    .map(([, picks]) => picks[0])
    .filter((pick): pick is RadioPick & { similar_artist_name: string } => Boolean(pick?.similar_artist_name))
    .map((pick) => pick.similar_artist_name);
  return { names, ok: true };
}

export async function listenBrainzSimilar(mbid: string, limit: number): Promise<string[]> {
  return (await listenBrainzSimilarResult(mbid, limit)).names;
}

export async function similarArtists(name: string, limit: number): Promise<string[]> {
  const artistId = artistIdFor(name);
  const known = kept.get(artistId);
  if (known) {
    if (Date.now() - known.at < KEPT_MS) return known.names;
    kept.delete(artistId);
  }
  const [fromListenBrainz, fromDeezer] = await Promise.all([
    mbidFor(artistId, name)
      .then(({ mbid, ok }) => (mbid ? listenBrainzSimilarResult(mbid, limit) : { names: [], ok }))
      .catch(() => ({ names: [], ok: false })),
    deezerRelatedArtistsResult(name, limit),
  ]);
  const seen = new Set<string>();
  const names = [...fromListenBrainz.names, ...fromDeezer.names].filter((other) => {
    const id = artistIdFor(other);
    if (!id || id === artistId || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (fromListenBrainz.ok && fromDeezer.ok) {
    if (!kept.has(artistId) && kept.size >= MAX_KEPT) {
      const oldest = kept.keys().next().value;
      if (oldest !== undefined) kept.delete(oldest);
    }
    kept.set(artistId, { names, at: Date.now() });
  }
  return names;
}
