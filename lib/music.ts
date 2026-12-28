import { cleanAlbum, linkAlbums } from "./albums";
import { resolveTracks } from "./aliases";
import { albumIdFor, artistIdFor, baseTitleWithoutSubtitle, mainArtist, slug, songArtist, songTitle } from "./catalog";
import { coverCacheKeys, coverUrl } from "./covers";
import { saveTracks } from "./imports";
import { getNavidrome } from "./navidrome";
import {
  findNavidromeAlbum,
  findNavidromeArtist,
  getSong,
  type NavidromeSong,
  searchLibraryFinder,
  searchLibrarySongs,
} from "./navidrome-library";
import type { PlayerTrack } from "./player-tracks";
import { sql } from "./postgres";
import type { AlbumResult, ArtistResult } from "./search";

export type MusicSong = PlayerTrack & {
  album?: string;
  albumId?: string;
  disc?: number;
  trackNumber?: number;
  duration?: number;
  artistHref?: string;
  albumHref?: string;
};

export function navidromeCover(coverArt: string | undefined) {
  return coverArt ? `/api/navidrome/cover/${encodeURIComponent(coverArt)}` : undefined;
}

function musicAddress(params: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return `/music?${query}`;
}

export async function toMusicSongs(songs: NavidromeSong[], from: { library?: string } = {}): Promise<MusicSong[]> {
  if (songs.length === 0) return [];
  const resolved = await resolveTracks(songs);
  const ids = [...new Set(resolved.map((song) => song.trackId))];
  const albumIds = songs.map((song, i) => (song.album ? albumKey(resolved[i].artistId, song.album) : null));
  const primaryAlbumIds = songs.map((song, i) => {
    if (!song.album) return null;
    const primaryArtistId = artistIdFor(mainArtist(song.artist));
    return primaryArtistId && primaryArtistId !== resolved[i].artistId ? albumKey(primaryArtistId, song.album) : null;
  });
  const uniqueAlbumIds = [...new Set([...albumIds, ...primaryAlbumIds].filter((id): id is string => Boolean(id)))];
  const [tracks, artists, albums] = await Promise.all([
    sql`SELECT id FROM tracks WHERE id = ANY(${ids})`,
    sql`SELECT id FROM artists WHERE id = ANY(${[...new Set(resolved.map((song) => song.artistId))]})`,
    sql`SELECT id FROM albums WHERE id = ANY(${uniqueAlbumIds})`,
  ]);
  const known = new Set(tracks.map((row) => row.id as string));
  const knownArtists = new Set(artists.map((row) => row.id as string));
  const knownAlbums = new Set(albums.map((row) => row.id as string));
  return songs.map((song, i) => {
    const trackId = resolved[i].trackId;
    const artistId = resolved[i].artistId;
    const albumId = albumIds[i];
    const primaryAlbumId = primaryAlbumIds[i];
    const resolvedAlbumId =
      albumId && knownAlbums.has(albumId)
        ? albumId
        : primaryAlbumId && knownAlbums.has(primaryAlbumId)
          ? primaryAlbumId
          : null;
    const cover = navidromeCover(song.coverArt);
    const artistHref = knownArtists.has(artistId)
      ? `/artist/${encodeURIComponent(artistId)}`
      : song.artistId
        ? musicAddress({ artist: song.artistId, library: from.library })
        : musicAddress({ q: song.artist, library: from.library });
    const albumHref = resolvedAlbumId
      ? `/album/${encodeURIComponent(resolvedAlbumId)}`
      : song.albumId
        ? `/music?album=${encodeURIComponent(song.albumId)}`
        : undefined;
    return {
      trackId,
      songId: song.id,
      title: song.title,
      artist: song.artist,
      ...(cover ? { cover } : {}),
      ...(known.has(trackId) ? {} : { newSong: true }),
      ...(song.album ? { album: song.album } : {}),
      ...(song.albumId ? { albumId: song.albumId } : {}),
      ...(song.disc ? { disc: song.disc } : {}),
      ...(song.track ? { trackNumber: song.track } : {}),
      ...(song.duration ? { duration: song.duration } : {}),
      artistHref,
      ...(albumHref ? { albumHref } : {}),
      ...(song.gain ? { gain: song.gain } : {}),
    };
  });
}

export function albumKey(artistId: string, album: string) {
  const title = slug(cleanAlbum(album));
  return title ? `${artistId}-${title}` : null;
}

function titleKey(title: string) {
  return slug(songTitle(title));
}

export function matchAlbumSongs<T extends { title: string }>(tracks: T[], songs: NavidromeSong[]) {
  const byTitle = new Map<string, number[]>();
  const cursors = new Map<string, number>();
  const used = new Uint8Array(songs.length);
  for (let i = 0; i < songs.length; i++) {
    const key = titleKey(songs[i].title);
    const list = byTitle.get(key);
    if (list) list.push(i);
    else byTitle.set(key, [i]);
  }
  const matched = tracks.map((track) => {
    const key = titleKey(track.title);
    const list = byTitle.get(key);
    if (!list) return undefined;
    let cursor = cursors.get(key) ?? 0;
    while (cursor < list.length && used[list[cursor]]) cursor++;
    cursors.set(key, cursor + 1);
    if (cursor >= list.length) return undefined;
    const idx = list[cursor];
    used[idx] = 1;
    return songs[idx];
  });
  const byBase = new Map<string, number[]>();
  for (let i = 0; i < songs.length; i++) {
    if (used[i]) continue;
    const base = baseTitleWithoutSubtitle(songs[i].title);
    const key = base ? slug(base) : "";
    if (!key) continue;
    const list = byBase.get(key);
    if (list) list.push(i);
    else byBase.set(key, [i]);
  }
  tracks.forEach((track, i) => {
    if (matched[i]) return;
    const idx = byBase.get(titleKey(track.title))?.find((j) => used[j] === 0);
    if (idx === undefined) return;
    used[idx] = 1;
    matched[i] = songs[idx];
  });
  const extra = songs.filter((_, i) => used[i] === 0);
  return { matched, extra };
}

export async function navidromeSongsFor(userId: string, query: string, size: number) {
  const server = await getNavidrome(userId);
  if (!server) return null;
  try {
    return await toMusicSongs(await searchLibrarySongs(server, query, size));
  } catch {
    return null;
  }
}

export async function navidromeFinderFor(
  userId: string,
  query: string,
  songSize: number,
  artistSize = 6,
  albumSize = 6,
) {
  const server = await getNavidrome(userId);
  if (!server) return null;
  try {
    const found = await searchLibraryFinder(server, query, { songSize, artistSize, albumSize });
    const mappedSongs = await toMusicSongs(found.songs);
    const seenArtists = new Set<string>();
    const mappedArtists: ArtistResult[] = [];
    for (const artist of found.artists) {
      const artistId = artistIdFor(artist.name);
      if (!artistId || seenArtists.has(artistId)) continue;
      seenArtists.add(artistId);
      const cover = navidromeCover(artist.coverArt);
      mappedArtists.push({
        artistId,
        name: artist.name,
        ...(cover ? { cover } : {}),
        photo: false,
        plays: 0,
        listeners: 0,
      });
    }
    const seenAlbums = new Set<string>();
    const mappedAlbums: AlbumResult[] = [];
    for (const album of found.albums) {
      const albumId = albumIdFor(album.artist, album.name) ?? album.id;
      if (!albumId || seenAlbums.has(albumId)) continue;
      seenAlbums.add(albumId);
      const cover = navidromeCover(album.coverArt);
      mappedAlbums.push({
        albumId,
        title: album.name,
        artist: album.artist,
        ...(cover ? { cover } : {}),
        plays: 0,
        href: `/music?album=${encodeURIComponent(album.id)}`,
      });
    }
    return { songs: mappedSongs, artists: mappedArtists, albums: mappedAlbums };
  } catch {
    return null;
  }
}

export async function navidromeAlbumFor(userId: string, artist: string, title: string) {
  const server = await getNavidrome(userId);
  if (!server) return null;
  try {
    return await findNavidromeAlbum(server, artist, title);
  } catch {
    return null;
  }
}

export async function navidromeArtistFor(userId: string, artist: string) {
  const server = await getNavidrome(userId);
  if (!server) return null;
  try {
    return await findNavidromeArtist(server, artist);
  } catch {
    return null;
  }
}

export function guessTrackId(artistId: string, title: string) {
  return `${artistId}-${titleKey(title)}`;
}

export async function saveNavidromeSong(userId: string, songId: string): Promise<string | null> {
  const server = await getNavidrome(userId);
  if (!server) return null;
  const song = await getSong(server, songId);
  if (!song) return null;
  const [{ trackId, artistId }] = await resolveTracks([song]);
  await saveTracks([
    {
      trackId,
      title: songTitle(song.title),
      artistId,
      artist: songArtist(song.artist),
      durationMs: song.duration ? Math.round(song.duration * 1000) : null,
    },
  ]);
  if (song.coverArt) {
    const [existing] = await sql`SELECT navidrome_cover FROM tracks WHERE id = ${trackId}`;
    await sql`
      UPDATE tracks
      SET cover = ${coverUrl(trackId)},
          navidrome_cover = ${song.coverArt},
          navidrome_user = ${userId},
          navidrome_checked_at = NULL
      WHERE id = ${trackId}`;
    if (existing?.navidrome_cover && existing.navidrome_cover !== song.coverArt) {
      await sql`DELETE FROM cover_cache WHERE track_id = ANY(${coverCacheKeys(trackId)})`;
    }
  }
  if (song.album) await linkAlbums([{ trackId, album: song.album, number: song.track }]);
  return trackId;
}
