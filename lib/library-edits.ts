import type { TransactionSql } from "postgres";
import { artistIdFor, titleIdFor } from "./catalog";
import { coverCacheKeys, coverUrl } from "./covers";
import { deleteValuesStartingWith } from "./kv";
import { sql } from "./postgres";

const MAX_NAME = 300;

export class LibraryEditError extends Error {}

type Tx = TransactionSql;

function cleanName(text: string) {
  const name = text.replace(/\s+/g, " ").trim();
  if (!name) throw new LibraryEditError("The name can't be empty.");
  if (name.length > MAX_NAME) throw new LibraryEditError(`Keep the name under ${MAX_NAME} characters.`);
  return name;
}

export async function moveTrack(tx: Tx, fromId: string, intoId: string, artistId: string, title?: string) {
  if (fromId === intoId) return;
  const fromCover = coverUrl(fromId);
  const intoCover = coverUrl(intoId);
  const existingRows = await tx`
    SELECT id, cover, navidrome_cover FROM tracks WHERE id = ANY(${[fromId, intoId]})`;
  const fromRow = existingRows.find((row) => row.id === fromId);
  const intoRow = existingRows.find((row) => row.id === intoId);
  const upgradeCover = Boolean(
    intoRow &&
      fromRow?.navidrome_cover &&
      fromRow.cover === fromCover &&
      (!intoRow.navidrome_cover || intoRow.cover !== intoCover),
  );
  await tx`
    INSERT INTO tracks (id, title, artist_id, album_id, album_source, track_number, duration_ms, mbid, cover,
                        deezer_id, deezer_missing, deezer_album_missing, navidrome_cover, navidrome_user,
                        navidrome_checked_at, cover_art_checked_at, cover_art_release_group, apple_preview,
                        apple_checked_at)
    SELECT ${intoId}, coalesce(${title ?? null}, title), ${artistId}, album_id, album_source, track_number,
           duration_ms, mbid, CASE WHEN cover = ${fromCover} THEN ${intoCover} ELSE cover END, deezer_id,
           deezer_missing, deezer_album_missing, navidrome_cover, navidrome_user, navidrome_checked_at,
           cover_art_checked_at, cover_art_release_group, apple_preview, apple_checked_at
    FROM tracks WHERE id = ${fromId}
    ON CONFLICT (id) DO NOTHING`;
  await tx`
    UPDATE tracks target SET
      cover = CASE
        WHEN ${upgradeCover} THEN ${intoCover}
        ELSE coalesce(target.cover, CASE WHEN other.cover = ${fromCover} THEN ${intoCover} ELSE other.cover END)
      END,
      navidrome_cover = CASE
        WHEN ${upgradeCover} THEN other.navidrome_cover
        ELSE coalesce(target.navidrome_cover, other.navidrome_cover)
      END,
      navidrome_user = CASE
        WHEN ${upgradeCover} OR target.navidrome_cover IS NULL THEN other.navidrome_user
        ELSE target.navidrome_user
      END,
      deezer_id = coalesce(target.deezer_id, other.deezer_id),
      duration_ms = coalesce(target.duration_ms, other.duration_ms),
      mbid = coalesce(target.mbid, other.mbid),
      album_id = coalesce(target.album_id, other.album_id),
      album_source = CASE WHEN target.album_id IS NULL THEN other.album_source ELSE target.album_source END,
      track_number = CASE WHEN target.album_id IS NULL THEN other.track_number ELSE target.track_number END
    FROM tracks other
    WHERE target.id = ${intoId} AND other.id = ${fromId}`;
  await tx`UPDATE plays SET track_id = ${intoId} WHERE track_id = ${fromId}`;
  await tx`
    UPDATE wanted w SET track_id = ${intoId}
    WHERE w.track_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM wanted o WHERE o.user_id = w.user_id AND o.track_id = ${intoId})`;
  await tx`DELETE FROM wanted WHERE track_id = ${fromId}`;
  await tx`
    UPDATE loved_tracks l SET track_id = ${intoId}
    WHERE l.track_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM loved_tracks o WHERE o.user_id = l.user_id AND o.track_id = ${intoId})`;
  await tx`UPDATE track_aliases SET track_id = ${intoId} WHERE track_id = ${fromId}`;
  const fromCacheKeys = coverCacheKeys(fromId);
  const intoCacheKeys = coverCacheKeys(intoId);
  if (upgradeCover) {
    await tx`DELETE FROM cover_cache WHERE track_id = ANY(${intoCacheKeys})`;
  }
  for (let i = 0; i < fromCacheKeys.length; i++) {
    await tx`
      INSERT INTO cover_cache (track_id, type, data, expires_at)
      SELECT ${intoCacheKeys[i]}, type, data, expires_at
      FROM cover_cache WHERE track_id = ${fromCacheKeys[i]}
      ON CONFLICT (track_id) DO NOTHING`;
  }
  await tx`DELETE FROM cover_cache WHERE track_id = ANY(${fromCacheKeys})`;
  await tx`DELETE FROM tracks WHERE id = ${fromId}`;
  await tx`
    INSERT INTO track_aliases (alias, track_id) VALUES (${fromId}, ${intoId})
    ON CONFLICT (alias) DO UPDATE SET track_id = excluded.track_id`;
  await tx`DELETE FROM track_aliases WHERE alias = ${intoId}`;
}

async function moveArtist(tx: Tx, fromId: string, intoId: string, name: string) {
  await tx`
    INSERT INTO artists (id, name, mbid, genres_checked_at, photo, deezer_artist_id, photo_checked_at, artist_type,
                         area, began, ended, has_ended, bio, bio_url, links, info_checked_at)
    SELECT ${intoId}, ${name}, mbid, genres_checked_at, photo, deezer_artist_id, photo_checked_at, artist_type,
           area, began, ended, has_ended, bio, bio_url, links, info_checked_at
    FROM artists WHERE id = ${fromId}
    ON CONFLICT (id) DO NOTHING`;
  await tx`
    UPDATE artists target SET
      mbid = coalesce(target.mbid, other.mbid),
      photo = coalesce(target.photo, other.photo)
    FROM artists other
    WHERE target.id = ${intoId} AND other.id = ${fromId}`;
  await tx`
    INSERT INTO artist_genres (artist_id, genre)
    SELECT ${intoId}, genre FROM artist_genres WHERE artist_id = ${fromId}
    ON CONFLICT DO NOTHING`;

  for (const album of await tx`SELECT id FROM albums WHERE artist_id = ${fromId}`) {
    const oldId: string = album.id;
    const newId = oldId.startsWith(`${fromId}-`) ? `${intoId}${oldId.slice(fromId.length)}` : oldId;
    await tx`
      INSERT INTO albums (id, title, artist_id, deezer_album_id, tracklist, tracklist_checked_at)
      SELECT ${newId}, title, ${intoId}, deezer_album_id, tracklist, tracklist_checked_at FROM albums WHERE id = ${oldId}
      ON CONFLICT (id) DO NOTHING`;
    if (newId !== oldId) {
      await tx`UPDATE tracks SET album_id = ${newId} WHERE album_id = ${oldId}`;
      await tx`DELETE FROM albums WHERE id = ${oldId}`;
    } else {
      await tx`UPDATE albums SET artist_id = ${intoId} WHERE id = ${oldId}`;
    }
  }

  for (const track of await tx`SELECT id, title FROM tracks WHERE artist_id = ${fromId}`) {
    const id: string = track.id;
    const candidateId = id.startsWith(`${fromId}-`)
      ? `${intoId}${id.slice(fromId.length)}`
      : `${intoId}-${titleIdFor(track.title)}`;
    const [aliased] = await tx`
      SELECT x.track_id, t.artist_id
      FROM track_aliases x JOIN tracks t ON t.id = x.track_id
      WHERE x.alias = ${candidateId} AND x.track_id <> ${id}`;
    await moveTrack(
      tx,
      id,
      aliased ? (aliased.track_id as string) : candidateId,
      aliased ? (aliased.artist_id as string) : intoId,
    );
  }

  await tx`
    DELETE FROM new_releases
    WHERE artist_id = ${fromId}
      AND mbid IN (SELECT mbid FROM new_releases WHERE artist_id = ${intoId})`;
  await tx`UPDATE new_releases SET artist_id = ${intoId} WHERE artist_id = ${fromId}`;
  await tx`UPDATE artist_aliases SET artist_id = ${intoId} WHERE artist_id = ${fromId}`;
  await tx`
    INSERT INTO artist_aliases (alias, artist_id) VALUES (${fromId}, ${intoId})
    ON CONFLICT (alias) DO UPDATE SET artist_id = excluded.artist_id`;
  await tx`DELETE FROM artist_aliases WHERE alias = ${intoId}`;
  await tx`DELETE FROM artists WHERE id = ${fromId}`;
}

export async function nameSymbolIds() {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(4206918)`;
    const [nameless] = await tx`SELECT name FROM artists WHERE id = ''`;
    const artistId = nameless && artistIdFor(nameless.name);
    if (artistId) await moveArtist(tx, "", artistId, nameless.name);
    for (const track of await tx`SELECT id, title, artist_id FROM tracks WHERE id = artist_id || '-'`) {
      const titleId = titleIdFor(track.title);
      if (titleId) await moveTrack(tx, track.id, `${track.id}${titleId}`, track.artist_id);
    }
  });
}

async function artistExists(id: string) {
  return (await sql`SELECT 1 FROM artists WHERE id = ${id}`).length > 0;
}

export async function renameArtist(artistId: string, newName: string): Promise<string> {
  const name = cleanName(newName);
  const newId = artistIdFor(name);
  if (!(await artistExists(artistId))) throw new LibraryEditError("That artist doesn't exist any more.");
  if (newId === artistId) {
    await sql`UPDATE artists SET name = ${name} WHERE id = ${artistId}`;
    await deleteValuesStartingWith("viewpoint:");
    return artistId;
  }
  if (await artistExists(newId)) {
    throw new LibraryEditError(`There is already an artist called ${name}. Merge into it instead.`);
  }
  await sql.begin((tx) => moveArtist(tx, artistId, newId, name));
  return newId;
}

export async function mergeArtist(artistId: string, into: string): Promise<string> {
  const target = cleanName(into);
  const [row] = await sql`
    SELECT a.id, a.name FROM artists a
    WHERE a.id = ${artistIdFor(target)} OR a.id = ${target}
       OR a.id = (SELECT artist_id FROM artist_aliases WHERE alias = ${artistIdFor(target)})
    LIMIT 1`;
  if (!row) throw new LibraryEditError(`There is no artist called ${target}.`);
  if (row.id === artistId) throw new LibraryEditError("That's the same artist.");
  if (!(await artistExists(artistId))) throw new LibraryEditError("That artist doesn't exist any more.");
  await sql.begin((tx) => moveArtist(tx, artistId, row.id, row.name));
  return row.id;
}

export async function renameSong(trackId: string, newTitle: string): Promise<string> {
  const title = cleanName(newTitle);
  const [track] = await sql`SELECT artist_id FROM tracks WHERE id = ${trackId}`;
  if (!track) throw new LibraryEditError("That song doesn't exist any more.");
  const newId = `${track.artist_id}-${titleIdFor(title)}`;
  if (newId === trackId) {
    await sql`UPDATE tracks SET title = ${title} WHERE id = ${trackId}`;
    await deleteValuesStartingWith("viewpoint:");
    return trackId;
  }
  if ((await sql`SELECT 1 FROM tracks WHERE id = ${newId}`).length > 0) {
    throw new LibraryEditError(`This artist already has a song called ${title}. Merge into it instead.`);
  }
  await sql.begin((tx) => moveTrack(tx, trackId, newId, track.artist_id, title));
  return newId;
}

export async function mergeSong(trackId: string, intoId: string): Promise<string> {
  if (trackId === intoId) throw new LibraryEditError("That's the same song.");
  const [from] = await sql`SELECT artist_id FROM tracks WHERE id = ${trackId}`;
  const [into] = await sql`SELECT artist_id FROM tracks WHERE id = ${intoId}`;
  if (!from || !into) throw new LibraryEditError("One of those songs doesn't exist any more.");
  await sql.begin((tx) => moveTrack(tx, trackId, intoId, into.artist_id));
  return intoId;
}

export async function otherSongsBy(trackId: string) {
  const rows = await sql`
    SELECT t.id, t.title FROM tracks t
    WHERE t.artist_id = (SELECT artist_id FROM tracks WHERE id = ${trackId}) AND t.id <> ${trackId}
    ORDER BY t.title`;
  return rows.map((row) => ({ trackId: row.id as string, title: row.title as string }));
}
