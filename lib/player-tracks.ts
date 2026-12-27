import { albumIdFor, artistIdFor } from "./catalog";
import type { DeviceState } from "./devices";
import type { Gain } from "./levelling";

export type PlayerTrack = {
  trackId: string;
  title: string;
  artist: string;
  cover?: string;
  songId?: string;
  newSong?: boolean;
  album?: string;
  albumHref?: string;
  artistHref?: string;
  gain?: Gain;
  duration?: number;
};

export type TrackInfo = { album?: string; albumHref?: string; cover?: string };

export function artistPage(track: { artist: string; artistHref?: string | null }) {
  if (track.artistHref) return track.artistHref;
  const id = artistIdFor(track.artist);
  return id
    ? `/artist/${encodeURIComponent(id)}?name=${encodeURIComponent(track.artist)}`
    : `/music?q=${encodeURIComponent(track.artist)}`;
}

export function albumPage(track: { artist: string; album?: string | null; albumHref?: string | null }) {
  if (track.albumHref) return track.albumHref;
  if (!track.album) return null;
  const id = albumIdFor(track.artist, track.album);
  return id
    ? `/album/${encodeURIComponent(id)}?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.album)}`
    : `/music?q=${encodeURIComponent(track.album)}`;
}

export function remoteTrack(track: {
  trackId: string;
  title: string;
  artist: string;
  album?: string | null;
  albumHref?: string | null;
  artistHref?: string | null;
  songId?: string | null;
}): PlayerTrack {
  return {
    trackId: track.trackId,
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(track.albumHref ? { albumHref: track.albumHref } : {}),
    ...(track.artistHref ? { artistHref: track.artistHref } : {}),
    ...(track.songId ? { songId: track.songId } : {}),
  };
}

export function handed(track: PlayerTrack, level: number) {
  return {
    trackId: track.trackId,
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(track.albumHref ? { albumHref: track.albumHref } : {}),
    ...(track.artistHref ? { artistHref: track.artistHref } : {}),
    ...(track.cover ? { cover: track.cover } : {}),
    ...(track.songId ? { songId: track.songId } : {}),
    ...(track.duration ? { duration: track.duration } : {}),
    ...(level > 0 && level < 1 ? { level } : {}),
  };
}

export function idleState(): DeviceState {
  return {
    track: null,
    playing: false,
    loading: false,
    time: 0,
    duration: null,
    volume: 0.8,
    blocked: false,
    shuffle: null,
    repeat: null,
    sleep: null,
    upNext: [],
    transcoding: null,
  };
}

export function sourceFor(track: PlayerTrack) {
  return track.songId
    ? `/api/full-song/${encodeURIComponent(track.songId)}`
    : `/api/listen/${encodeURIComponent(track.trackId)}`;
}

export function trackIds(track: PlayerTrack) {
  return track.songId ? { trackId: track.trackId, songId: track.songId } : { trackId: track.trackId };
}

export function applyTrackInfo(track: PlayerTrack, info: TrackInfo): PlayerTrack | null {
  const album = info.album && !track.album ? info.album : undefined;
  const albumHref = info.albumHref && !track.albumHref ? info.albumHref : undefined;
  const cover = info.cover && !track.cover ? info.cover : undefined;
  if (!album && !albumHref && !cover) return null;
  return {
    ...track,
    ...(album ? { album } : {}),
    ...(albumHref ? { albumHref } : {}),
    ...(cover ? { cover } : {}),
  };
}

export function radioExclusions(queued: Array<{ trackId: string; songId?: string }>) {
  const exclude = new Set<string>();
  const skipTracks = new Set<string>();
  for (const track of queued) {
    if (track.songId) exclude.add(track.songId);
    skipTracks.add(track.trackId);
  }
  return { exclude: [...exclude], skipTracks: [...skipTracks] };
}

export function savedTrack(
  track: PlayerTrack,
  each: PlayerTrack,
  savedTrackId: string,
  savedArtist?: string,
): PlayerTrack {
  const same = track.songId ? each.songId === track.songId : each.trackId === track.trackId;
  if (!same || !each.newSong) return each;
  const { newSong: _, ...rest } = each;
  const savedArtistId = artistIdFor(savedArtist ?? track.artist);
  const savedArtistHref = savedArtistId ? `/artist/${encodeURIComponent(savedArtistId)}` : undefined;
  const refreshArtist =
    savedArtistHref && (!each.artistHref || each.artistHref.startsWith("/music") || each.artistHref.includes("?name="));
  const savedAlbumId = each.album ? albumIdFor(savedArtist ?? each.artist, each.album) : null;
  const refreshAlbum =
    savedAlbumId && (!each.albumHref || each.albumHref.startsWith("/music") || each.albumHref.includes("?"));
  return {
    ...rest,
    trackId: savedTrackId,
    ...(refreshArtist ? { artistHref: savedArtistHref } : {}),
    ...(refreshAlbum ? { albumHref: `/album/${encodeURIComponent(savedAlbumId)}` } : {}),
  };
}
