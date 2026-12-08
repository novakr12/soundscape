"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type SearchTrack = {
  trackId: string;
  songId?: string;
  title: string;
  artist: string;
  album?: string;
};

export default function PlaylistAddSongs({ playlistId, playlistName }: { playlistId: string; playlistName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !trimmed) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/app/library?search=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const answer = (await response.json().catch(() => null)) as {
          error?: string;
          items?: { kind?: string; track?: SearchTrack }[];
        } | null;
        if (!response.ok) throw new Error(answer?.error ?? "Search failed");
        const tracks = (answer?.items ?? [])
          .filter((item) => item.kind === "song" && item.track)
          .map((item) => item.track as SearchTrack);
        setResults(tracks);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Search failed");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, query]);

  async function addSong(track: SearchTrack) {
    const key = track.songId ?? track.trackId;
    if (addingId) return;
    setAddingId(key);
    setError(null);
    try {
      const response = await fetch("/api/music/playlist-songs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          playlistId,
          trackId: track.trackId,
          ...(track.songId ? { songId: track.songId } : {}),
        }),
      });
      const answer = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(answer?.error ?? "Couldn't add song");
      setAdded((prev) => ({ ...prev, [key]: true }));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add song");
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="playlist-add-panel">
      <div className="playlist-add-bar">
        <button
          type="button"
          className={open ? "ghost" : "playlist-add-toggle"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Done adding" : "+ Add songs"}
        </button>
      </div>
      {open && (
        <div className="playlist-add-box">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search Navidrome songs to add to ${playlistName}`}
            aria-label={`Search songs to add to ${playlistName}`}
          />
          {error && <p className="error">{error}</p>}
          {loading && <p className="muted">Searching…</p>}
          {!loading && query.trim() && results.length === 0 && !error && (
            <p className="muted">No matching songs in Navidrome.</p>
          )}
          {results.length > 0 && (
            <ul className="playlist-add-results">
              {results.map((track) => {
                const key = track.songId ?? track.trackId;
                const isAdded = Boolean(added[key]);
                return (
                  <li key={key}>
                    <span className="playlist-add-meta">
                      <strong>{track.title}</strong>
                      <span className="muted">
                        {track.artist}
                        {track.album ? ` · ${track.album}` : ""}
                      </span>
                    </span>
                    <button type="button" disabled={Boolean(addingId) || isAdded} onClick={() => addSong(track)}>
                      {isAdded ? "Added" : addingId === key ? "Adding…" : "+ Add"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
