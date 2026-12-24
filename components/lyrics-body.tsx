"use client";

import type { Ref } from "react";
import type { useLyrics } from "./use-lyrics";

type LyricsBodyProps = ReturnType<typeof useLyrics> & {
  listRef: Ref<HTMLOListElement>;
  onSeek: (seconds: number) => void;
};

export default function LyricsBody({ loading, failed, lyrics, activeLine, listRef, onSeek }: LyricsBodyProps) {
  if (loading) return <p className="muted">Looking for lyrics…</p>;
  if (failed) return <p className="muted">Lyrics couldn&apos;t be loaded right now.</p>;
  if (!lyrics) return <p className="muted">No lyrics found for this song.</p>;
  if (lyrics.instrumental) return <p className="muted">Instrumental</p>;
  return (
    <ol ref={listRef} className={lyrics.synced ? "lyrics synced" : "lyrics"}>
      {lyrics.lines.map((line, i) => (
        <li
          key={`${i}-${line.at ?? ""}`}
          className={i === activeLine ? "current" : i < activeLine ? "sung" : undefined}
        >
          {lyrics.synced ? (
            <button type="button" onClick={() => line.at !== undefined && onSeek(line.at)}>
              {line.text || "♪"}
            </button>
          ) : (
            line.text || "\u00a0"
          )}
        </li>
      ))}
    </ol>
  );
}
