import { artistIdFor, canonicalTrackKey, isPrimaryArtistOnly, mainArtist } from "./catalog";
import { fold, fuzzySort } from "./fuzzy";
import { rankNavidromeSongs, scoreFinderAlbum, scoreFinderArtist, scoreFinderSong } from "./navidrome-search";
import type { AlbumResult, ArtistResult, SongResult } from "./search";

export type FinderLibrarySong = {
  trackId: string;
  songId?: string;
  title: string;
  artist: string;
  album?: string;
  albumHref?: string;
  cover?: string;
  newSong?: boolean;
  duration?: number;
};

export type FinderResults = {
  songs: SongResult[];
  artists: ArtistResult[];
  albums: AlbumResult[];
  library: FinderLibrarySong[];
};

export const NO_RESULTS: FinderResults = { songs: [], artists: [], albums: [], library: [] };

export type FinderPage = { label: string; href: string; words?: string };

export function finderPages(username: string | null, admin: boolean): FinderPage[] {
  return [
    { label: "Home", href: "/", words: "start week recap recently played" },
    { label: "Feed", href: "/feed", words: "friends following" },
    { label: "Music", href: "/music", words: "navidrome library albums playlists never played shuffle" },
    { label: "History", href: "/history", words: "plays scrobbles listened" },
    { label: "Charts", href: "/charts", words: "top trending" },
    { label: "Recommendations", href: "/recommendations", words: "discover new releases similar" },
    { label: "Mixes", href: "/mixes", words: "daily mix" },
    { label: "Stats", href: "/stats", words: "statistics clock streak" },
    { label: "Viewpoint", href: "/viewpoint", words: "year wrapped summary review" },
    { label: "Import", href: "/import", words: "listenbrainz lastfm spotify apple" },
    { label: "Export", href: "/export", words: "download backup" },
    { label: "Connect", href: "/connect", words: "navidrome jellyfin tokens scrobbler" },
    ...(username
      ? [
          { label: "Your profile", href: `/u/${encodeURIComponent(username)}`, words: username },
          { label: "Notifications", href: "/notifications", words: "followers milestones" },
          {
            label: "Settings",
            href: "/settings",
            words: "preferences privacy password player levelling crossfade equalizer eq app desktop",
          },
        ]
      : [
          { label: "Log in", href: "/login" },
          { label: "Sign up", href: "/signup" },
        ]),
    ...(admin ? [{ label: "Admin", href: "/admin", words: "jobs errors users" }] : []),
  ];
}

export function withoutRepeats(library: FinderLibrarySong[], songs: SongResult[]) {
  const shown = new Set(songs.map((song) => song.trackId));
  return library.filter((song) => !shown.has(song.trackId));
}

export type FinderSongItem = {
  key: string;
  kind: "Song" | "In your Navidrome";
  title: string;
  artist: string;
  album?: string;
  detail: string;
  cover?: string;
  href?: string;
  track: FinderLibrarySong;
};

function isLocalCover(cover?: string) {
  return Boolean(cover?.startsWith("/api/"));
}

function pickPreferredCover(primary?: string, secondary?: string) {
  if (isLocalCover(primary)) return primary;
  if (isLocalCover(secondary)) return secondary;
  return primary ?? secondary;
}

export function mergeAndRankFinderSongs(
  query: string,
  songs: readonly SongResult[],
  library: readonly FinderLibrarySong[],
  limit = 8,
): FinderSongItem[] {
  const candidates: FinderSongItem[] = [];
  const byTrackId = new Map<string, number>();
  const byMeta = new Map<string, number>();
  const byCanonical = new Map<string, number>();

  for (const song of songs) {
    const metaKey = `${fold(song.artist)}\0${fold(song.title)}`;
    const canonKey = canonicalTrackKey(song.artist, song.title);
    const existingIdx =
      byTrackId.get(song.trackId) ?? byMeta.get(metaKey) ?? (canonKey ? byCanonical.get(canonKey) : undefined);
    if (existingIdx !== undefined) {
      const existing = candidates[existingIdx];
      if (!isPrimaryArtistOnly(existing.artist) && isPrimaryArtistOnly(song.artist)) {
        const cover = pickPreferredCover(song.cover, existing.cover);
        candidates[existingIdx] = {
          key: `song:${song.trackId}`,
          kind: "Song",
          title: song.title,
          artist: song.artist,
          detail: song.artist,
          cover,
          href: `/track/${encodeURIComponent(song.trackId)}`,
          track: { trackId: song.trackId, title: song.title, artist: song.artist, cover },
        };
      } else {
        const cover = pickPreferredCover(existing.cover, song.cover);
        if (cover !== existing.cover) {
          candidates[existingIdx] = {
            ...existing,
            cover,
            track: { ...existing.track, cover },
          };
        }
      }
      byTrackId.set(song.trackId, existingIdx);
      byMeta.set(metaKey, existingIdx);
      if (canonKey) byCanonical.set(canonKey, existingIdx);
      continue;
    }
    const idx = candidates.length;
    byTrackId.set(song.trackId, idx);
    byMeta.set(metaKey, idx);
    if (canonKey) byCanonical.set(canonKey, idx);
    candidates.push({
      key: `song:${song.trackId}`,
      kind: "Song",
      title: song.title,
      artist: song.artist,
      detail: song.artist,
      cover: song.cover,
      href: `/track/${encodeURIComponent(song.trackId)}`,
      track: { trackId: song.trackId, title: song.title, artist: song.artist, cover: song.cover },
    });
  }

  for (const song of library) {
    const metaKey = `${fold(song.artist)}\0${fold(song.title)}`;
    const canonKey = canonicalTrackKey(song.artist, song.title);
    const existingIdx =
      byTrackId.get(song.trackId) ?? byMeta.get(metaKey) ?? (canonKey ? byCanonical.get(canonKey) : undefined);
    if (existingIdx !== undefined) {
      const existing = candidates[existingIdx];
      const cover = song.cover ?? existing.cover;
      const mergedTrack: FinderLibrarySong = {
        ...existing.track,
        songId: existing.track.songId ?? song.songId,
        album: existing.track.album ?? song.album,
        duration: existing.track.duration ?? song.duration,
        cover,
      };
      candidates[existingIdx] = {
        ...existing,
        album: existing.album ?? song.album,
        cover,
        detail: [existing.artist, mergedTrack.album].filter(Boolean).join(" · "),
        track: mergedTrack,
      };
      byTrackId.set(song.trackId, existingIdx);
      byMeta.set(metaKey, existingIdx);
      if (canonKey) byCanonical.set(canonKey, existingIdx);
      continue;
    }
    const idx = candidates.length;
    byTrackId.set(song.trackId, idx);
    byMeta.set(metaKey, idx);
    if (canonKey) byCanonical.set(canonKey, idx);
    candidates.push({
      key: `library:${song.songId ?? song.trackId}`,
      kind: "In your Navidrome",
      title: song.title,
      artist: song.artist,
      album: song.album,
      detail: [song.artist, song.album].filter(Boolean).join(" · "),
      cover: song.cover,
      href: song.newSong ? song.albumHref : `/track/${encodeURIComponent(song.trackId)}`,
      track: song,
    });
  }

  candidates.sort(
    (a, b) =>
      fold(a.title).localeCompare(fold(b.title)) ||
      fold(a.artist).localeCompare(fold(b.artist)) ||
      a.track.trackId.localeCompare(b.track.trackId),
  );

  return rankNavidromeSongs(query, candidates).slice(0, limit);
}

/** Collapses duplicate featured/multi-artist variants in Search results and prefers Navidrome covers. */
export function dedupeSearchSongs(
  songs: readonly SongResult[],
  library?: readonly FinderLibrarySong[] | null,
): SongResult[] {
  const libByTrackId = new Map<string, string>();
  const libByMeta = new Map<string, string>();
  const libByCanon = new Map<string, string>();
  if (library) {
    for (const item of library) {
      if (!item.cover) continue;
      if (!libByTrackId.has(item.trackId)) libByTrackId.set(item.trackId, item.cover);
      const metaKey = `${fold(item.artist)}\0${fold(item.title)}`;
      if (!libByMeta.has(metaKey)) libByMeta.set(metaKey, item.cover);
      const canonKey = canonicalTrackKey(item.artist, item.title);
      if (canonKey && !libByCanon.has(canonKey)) libByCanon.set(canonKey, item.cover);
    }
  }

  const collapsed: SongResult[] = [];
  const byTrackId = new Map<string, number>();
  const byMeta = new Map<string, number>();
  const byCanonical = new Map<string, number>();

  for (const song of songs) {
    const metaKey = `${fold(song.artist)}\0${fold(song.title)}`;
    const canonKey = canonicalTrackKey(song.artist, song.title);
    const existingIdx =
      byTrackId.get(song.trackId) ?? byMeta.get(metaKey) ?? (canonKey ? byCanonical.get(canonKey) : undefined);
    if (existingIdx !== undefined) {
      const existing = collapsed[existingIdx];
      const plays = existing.plays + song.plays;
      if (!isPrimaryArtistOnly(existing.artist) && isPrimaryArtistOnly(song.artist)) {
        collapsed[existingIdx] = {
          trackId: song.trackId,
          title: song.title,
          artist: song.artist,
          cover: pickPreferredCover(song.cover, existing.cover),
          plays,
        };
      } else {
        collapsed[existingIdx] = {
          ...existing,
          cover: pickPreferredCover(existing.cover, song.cover),
          plays,
        };
      }
      byTrackId.set(song.trackId, existingIdx);
      byMeta.set(metaKey, existingIdx);
      if (canonKey) byCanonical.set(canonKey, existingIdx);
      continue;
    }
    const idx = collapsed.length;
    byTrackId.set(song.trackId, idx);
    byMeta.set(metaKey, idx);
    if (canonKey) byCanonical.set(canonKey, idx);
    collapsed.push({ ...song });
  }

  if (libByTrackId.size === 0 && libByMeta.size === 0 && libByCanon.size === 0) {
    return collapsed;
  }

  return collapsed.map((song) => {
    const metaKey = `${fold(song.artist)}\0${fold(song.title)}`;
    const canonKey = canonicalTrackKey(song.artist, song.title);
    const navCover =
      libByTrackId.get(song.trackId) ?? libByMeta.get(metaKey) ?? (canonKey ? libByCanon.get(canonKey) : undefined);
    return navCover ? { ...song, cover: navCover } : song;
  });
}

export const ARTIST_TIE_BONUS = 20;
export const ALBUM_TIE_BONUS = 20;

/** Merges played and library artists without duplicates, ranked by query match quality. */
export function mergeFinderArtists(
  query: string,
  played: readonly ArtistResult[],
  library: readonly ArtistResult[],
  limit = 6,
): ArtistResult[] {
  const merged: ArtistResult[] = [];
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();

  const add = (artist: ArtistResult) => {
    const nameKey = fold(artist.name);
    const existingIdx = byId.get(artist.artistId) ?? byName.get(nameKey);
    if (existingIdx !== undefined) {
      const existing = merged[existingIdx];
      if (!existing.cover && artist.cover) {
        merged[existingIdx] = { ...existing, cover: artist.cover };
      }
      byId.set(artist.artistId, existingIdx);
      byName.set(nameKey, existingIdx);
      return;
    }
    const idx = merged.length;
    byId.set(artist.artistId, idx);
    byName.set(nameKey, idx);
    merged.push(artist);
  };

  for (const artist of played) add(artist);
  for (const artist of library) add(artist);

  return merged
    .map((artist) => ({ artist, score: scoreFinderArtist(query, artist.name) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        fold(a.artist.name).localeCompare(fold(b.artist.name)) ||
        a.artist.artistId.localeCompare(b.artist.artistId),
    )
    .slice(0, limit)
    .map((entry) => entry.artist);
}

/** Splits finder artists into matches that outrank the top song (promoted first) and the rest. */
export function partitionFinderArtists(
  query: string,
  artists: readonly ArtistResult[],
  rankedSongs: readonly FinderSongItem[],
): { promoted: ArtistResult[]; rest: ArtistResult[] } {
  const topSongScore = rankedSongs.length > 0 ? scoreFinderSong(query, rankedSongs[0]) : 0;
  const scored = artists
    .map((artist) => ({ artist, score: scoreFinderArtist(query, artist.name) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        fold(a.artist.name).localeCompare(fold(b.artist.name)) ||
        a.artist.artistId.localeCompare(b.artist.artistId),
    );
  const promoted: ArtistResult[] = [];
  const rest: ArtistResult[] = [];
  for (const entry of scored) {
    if (entry.score > 0 && entry.score + ARTIST_TIE_BONUS >= topSongScore) {
      promoted.push(entry.artist);
    } else {
      rest.push(entry.artist);
    }
  }
  return { promoted, rest };
}

function canonicalAlbumKey(artist: string, title: string): string | null {
  const artistKey = artistIdFor(mainArtist(artist)) || fold(artist.trim());
  const titleKey = fold(title.replace(/\s+/g, " ").trim());
  return artistKey && titleKey ? `${artistKey}\0${titleKey}` : null;
}

/** Merges played and library albums without duplicates, preferring local/Navidrome covers. */
export function mergeFinderAlbums(
  query: string,
  played: readonly AlbumResult[],
  library: readonly AlbumResult[],
  limit = 6,
): AlbumResult[] {
  const merged: AlbumResult[] = [];
  const byId = new Map<string, number>();
  const byMeta = new Map<string, number>();

  const add = (album: AlbumResult) => {
    const metaKey = canonicalAlbumKey(album.artist, album.title);
    const existingIdx = byId.get(album.albumId) ?? (metaKey ? byMeta.get(metaKey) : undefined);
    if (existingIdx !== undefined) {
      const existing = merged[existingIdx];
      const cover = pickPreferredCover(existing.cover, album.cover);
      merged[existingIdx] = {
        ...existing,
        ...(cover ? { cover } : {}),
        ...(existing.href ? {} : album.href ? { href: album.href } : {}),
      };
      byId.set(album.albumId, existingIdx);
      if (metaKey) byMeta.set(metaKey, existingIdx);
      return;
    }
    const idx = merged.length;
    byId.set(album.albumId, idx);
    if (metaKey) byMeta.set(metaKey, idx);
    merged.push(album);
  };

  for (const album of played) add(album);
  for (const album of library) add(album);

  return merged
    .map((album) => ({ album, score: scoreFinderAlbum(query, album) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        fold(a.album.title).localeCompare(fold(b.album.title)) ||
        fold(a.album.artist).localeCompare(fold(b.album.artist)) ||
        a.album.albumId.localeCompare(b.album.albumId),
    )
    .slice(0, limit)
    .map((entry) => entry.album);
}

/** Splits finder albums into matches promoted ahead of songs and remaining matches. */
export function partitionFinderAlbums(
  query: string,
  albums: readonly AlbumResult[],
  rankedSongs: readonly FinderSongItem[],
): { promoted: AlbumResult[]; rest: AlbumResult[] } {
  const topSongScore = rankedSongs.length > 0 ? scoreFinderSong(query, rankedSongs[0]) : 0;
  const scored = albums
    .map((album) => ({ album, score: scoreFinderAlbum(query, album) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        fold(a.album.title).localeCompare(fold(b.album.title)) ||
        fold(a.album.artist).localeCompare(fold(b.album.artist)) ||
        a.album.albumId.localeCompare(b.album.albumId),
    );
  const promoted: AlbumResult[] = [];
  const rest: AlbumResult[] = [];
  for (const entry of scored) {
    if (entry.score > 0 && entry.score + ALBUM_TIE_BONUS >= topSongScore) {
      promoted.push(entry.album);
    } else {
      rest.push(entry.album);
    }
  }
  return { promoted, rest };
}

export type PromotedFinderEntity =
  | { kind: "artist"; artist: ArtistResult; score: number }
  | { kind: "album"; album: AlbumResult; score: number };

/** Ranks promoted artists and albums together before songs, breaking ties toward artists. */
export function rankPromotedFinderEntities(
  query: string,
  artists: readonly ArtistResult[],
  albums: readonly AlbumResult[],
): PromotedFinderEntity[] {
  const entities: PromotedFinderEntity[] = [
    ...artists.map((artist) => ({
      kind: "artist" as const,
      artist,
      score: scoreFinderArtist(query, artist.name),
    })),
    ...albums.map((album) => ({
      kind: "album" as const,
      album,
      score: scoreFinderAlbum(query, album),
    })),
  ];
  return entities.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.kind !== b.kind) return a.kind === "artist" ? -1 : 1;
    const labelA = a.kind === "artist" ? a.artist.name : a.album.title;
    const labelB = b.kind === "artist" ? b.artist.name : b.album.title;
    return fold(labelA).localeCompare(fold(labelB));
  });
}

const PAGES_SHOWN = 4;
const KEYWORD_FROM = 3;

export type FinderAction = "open" | "play" | "next" | "queue";

export function finderAction(keys: { shift: boolean; alt: boolean; ctrlOrMeta: boolean }): FinderAction {
  if (keys.ctrlOrMeta) return "queue";
  if (keys.alt) return "next";
  if (keys.shift) return "play";
  return "open";
}

export function findPages(query: string, pages: FinderPage[]) {
  const wanted = fold(query.trim());
  const byName = fuzzySort(wanted, pages, (page) => page.label);
  const byKeyword =
    wanted.length >= KEYWORD_FROM ? pages.filter((page) => fold(page.words ?? "").includes(wanted)) : [];
  return [...byName, ...byKeyword.filter((page) => !byName.includes(page))].slice(0, PAGES_SHOWN);
}
