"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function CreatePlaylistForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/music/playlist-songs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const answer = (await response.json().catch(() => null)) as {
        error?: string;
        playlist?: { id?: string };
      } | null;
      if (!response.ok) throw new Error(answer?.error ?? "Couldn't create that playlist");
      setName("");
      setOpen(false);
      if (answer?.playlist?.id) {
        router.push(`/music?playlist=${encodeURIComponent(answer.playlist.id)}`);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create that playlist");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="playlist-create">
        <button type="button" className="playlist-create-trigger" onClick={() => setOpen(true)}>
          + New playlist
        </button>
      </div>
    );
  }

  return (
    <form className="playlist-create playlist-create-form" onSubmit={submit}>
      <input
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Playlist name"
        aria-label="New playlist name"
        maxLength={100}
        disabled={busy}
      />
      <div className="playlist-create-actions">
        <button type="submit" disabled={busy || !name.trim()}>
          {busy ? "Creating…" : "Create"}
        </button>
        <button
          type="button"
          className="ghost"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
