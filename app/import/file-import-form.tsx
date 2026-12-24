"use client";

import { useState } from "react";
import { readAppleMusicFiles } from "@/lib/apple-music";
import { FILE_BATCH, type FileListen } from "@/lib/file-import";
import { readSpotifyHistory } from "@/lib/spotify";
import { plural } from "@/lib/text";
import { finishFileImport, importFileBatch } from "./actions";

type Source = "spotify" | "apple";
type Read = { listens: FileListen[]; leftOut: string[] };

type Status =
  | { phase: "idle" }
  | { phase: "reading"; file: string }
  | { phase: "importing"; done: number; total: number; imported: number }
  | { phase: "done"; imported: number; skipped: number; leftOut: string[] }
  | { phase: "error"; message: string };

function listOf(parts: string[]) {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

async function readSpotify(files: File[], reading: (name: string) => void): Promise<Read> {
  const listens: FileListen[] = [];
  const ignored = { podcasts: 0, short: 0, private: 0 };
  for (const file of files) {
    reading(file.name);
    let history: ReturnType<typeof readSpotifyHistory>;
    try {
      history = readSpotifyHistory(JSON.parse(await file.text()));
    } catch {
      throw new Error(`${file.name} isn't a Spotify streaming history file.`);
    }
    listens.push(...history.listens);
    ignored.podcasts += history.podcasts;
    ignored.short += history.short;
    ignored.private += history.private;
  }
  return {
    listens,
    leftOut: [
      `${plural(ignored.short, "play")} under 30 seconds`,
      plural(ignored.podcasts, "podcast or audiobook episode"),
      ...(ignored.private > 0 ? [`${plural(ignored.private, "play")} from private sessions`] : []),
    ],
  };
}

async function* textOf(file: File, reading: (name: string) => void) {
  reading(file.name);
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

async function readApple(files: File[], reading: (name: string) => void): Promise<Read> {
  const history = await readAppleMusicFiles(files.map((file) => ({ name: file.name, chunks: textOf(file, reading) })));
  return {
    listens: history.listens,
    leftOut: [
      `${plural(history.short, "play")} under 30 seconds`,
      ...(history.videos > 0 ? [plural(history.videos, "video")] : []),
      ...(history.noArtist > 0 ? [`${plural(history.noArtist, "play")} whose artist wasn't in the export`] : []),
    ],
  };
}

const SOURCES = {
  spotify: {
    label: "Streaming history files",
    accept: ".json,application/json",
    button: "Import from Spotify",
    read: readSpotify,
  },
  apple: { label: "Apple Music files", accept: ".csv,text/csv", button: "Import from Apple Music", read: readApple },
};

export default function FileImportForm({ source }: { source: Source }) {
  const [status, setStatus] = useState<Status>({ phase: "idle" });
  const busy = status.phase === "reading" || status.phase === "importing";
  const { label, accept, button, read } = SOURCES[source];

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const files = [...((event.currentTarget.elements.namedItem("files") as HTMLInputElement).files ?? [])];
    if (files.length === 0) return;

    let result: Read;
    try {
      result = await read(files, (file) => setStatus({ phase: "reading", file }));
    } catch (error) {
      setStatus({ phase: "error", message: error instanceof Error ? error.message : String(error) });
      return;
    }
    const leftOut = result.leftOut;
    const listens = result.listens.sort((a, b) => a.playedAt - b.playedAt);
    result.listens = [];
    const total = listens.length;

    let imported = 0;
    let skipped = 0;
    try {
      for (let start = 0; start < total; start += FILE_BATCH) {
        const end = Math.min(start + FILE_BATCH, total);
        setStatus({ phase: "importing", done: start, total, imported });
        const chunk = listens.slice(start, end);
        for (let i = start; i < end; i++) listens[i] = undefined as never;
        const batch = await importFileBatch(chunk);
        if (batch.error) {
          setStatus({
            phase: "error",
            message: `${batch.error} ${plural(imported, "play")} were imported before that.`,
          });
          return;
        }
        imported += batch.imported;
        skipped += batch.skipped;
      }
    } catch {
      setStatus({
        phase: "error",
        message: `The server stopped answering. ${plural(imported, "play")} were imported before that. Import the same files again to get the rest: plays you already have are skipped. If it says another import is running, wait 5 minutes.`,
      });
      return;
    }
    listens.length = 0;
    await finishFileImport().catch(() => {});
    setStatus({ phase: "done", imported, skipped, leftOut });
  }

  return (
    <form onSubmit={upload} className="stack">
      <label>
        {label}
        <input name="files" type="file" accept={accept} multiple required disabled={busy} />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Importing…" : button}
      </button>
      <div aria-live="polite">
        {status.phase === "reading" && <p>Reading {status.file}…</p>}
        {status.phase === "importing" && (
          <div className="cover-status">
            <p>
              Importing {plural(status.total, "play")}: {status.done.toLocaleString("en")} done,{" "}
              {status.imported.toLocaleString("en")} new so far.
            </p>
            <span className="progress-bar" aria-hidden="true">
              <span style={{ width: `${(status.done / Math.max(1, status.total)) * 100}%` }} />
            </span>
            <p className="muted">Keep this page open until it finishes.</p>
          </div>
        )}
        {status.phase === "done" && (
          <>
            <p>
              Imported {plural(status.imported, "play")}.
              {status.skipped > 0 && ` Skipped ${plural(status.skipped, "play")} you already had.`}
            </p>
            <p className="muted">Left out: {listOf(status.leftOut)}.</p>
          </>
        )}
        {status.phase === "error" && <p className="error">{status.message}</p>}
      </div>
    </form>
  );
}
