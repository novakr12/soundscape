import Link from "next/link";
import { artistIdFor } from "@/lib/catalog";
import { albumPage, artistPage, type PlayerTrack } from "@/lib/player-tracks";

export function SongLink({
  trackId,
  songId,
  children,
}: {
  trackId: string;
  songId?: string;
  children: React.ReactNode;
}) {
  const href = `/track/${encodeURIComponent(trackId)}${songId ? `?song=${encodeURIComponent(songId)}` : ""}`;
  return (
    <Link className="music-link" href={href} prefetch={false}>
      {children}
    </Link>
  );
}

export function ArtistLink({ name }: { name: string }) {
  return (
    <Link className="music-link" href={`/artist/${encodeURIComponent(artistIdFor(name))}`} prefetch={false}>
      {name}
    </Link>
  );
}

export function TrackTitle({ track }: { track: PlayerTrack }) {
  if (!track.newSong) return <SongLink trackId={track.trackId}>{track.title}</SongLink>;
  if (track.songId) {
    return (
      <SongLink trackId={track.trackId} songId={track.songId}>
        {track.title}
      </SongLink>
    );
  }
  if (!track.albumHref) return track.title;
  return (
    <Link className="music-link" href={track.albumHref} prefetch={false}>
      {track.title}
    </Link>
  );
}

export function TrackByline({ track }: { track: Parameters<typeof artistPage>[0] & Parameters<typeof albumPage>[0] }) {
  const albumHref = albumPage(track);
  return (
    <>
      <Link className="music-link" href={artistPage(track)} prefetch={false}>
        {track.artist}
      </Link>
      {track.album && albumHref && (
        <>
          {" · "}
          <Link className="music-link" href={albumHref} prefetch={false}>
            {track.album}
          </Link>
        </>
      )}
    </>
  );
}
