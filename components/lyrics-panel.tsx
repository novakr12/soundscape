"use client";

import { type RefObject, useEffect, useRef } from "react";
import LyricsBody from "./lyrics-body";
import type { PlayerTrack } from "./player";
import { useLyrics } from "./use-lyrics";
import { useLyricsScroll } from "./use-lyrics-scroll";

export default function LyricsPanel({
  track,
  time,
  playing,
  audio,
  full,
  onSeek,
  onClose,
}: {
  track: PlayerTrack;
  time: () => number;
  playing?: boolean;
  audio?: RefObject<HTMLAudioElement | null>;
  full?: boolean;
  onSeek: (seconds: number) => void;
  onClose: () => void;
}) {
  const answer = useLyrics({ track, time, playing, audio, full });
  const { lyrics } = answer;
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const body = document.body;
    const bar = document.querySelector<HTMLElement>(".player:not([hidden])");
    const measure = () => body.style.setProperty("--player-height", `${bar?.offsetHeight ?? 0}px`);
    measure();
    const watcher = bar ? new ResizeObserver(measure) : null;
    if (bar) watcher?.observe(bar);
    body.classList.add("lyrics-open");
    return () => {
      watcher?.disconnect();
      body.classList.remove("lyrics-open");
      body.style.removeProperty("--player-height");
    };
  }, []);

  const resumeAutoScroll = useLyricsScroll({
    boxRef: panel,
    listRef: list,
    activeLine: answer.activeLine,
    enabled: Boolean(lyrics?.synced),
    resetKey: `${track.trackId}|${track.songId ?? ""}`,
  });

  function seek(seconds: number) {
    resumeAutoScroll();
    onSeek(seconds);
  }

  return (
    <section ref={panel} className="queue-panel lyrics-panel" aria-label="Lyrics">
      <div className="section-head">
        <h2>Lyrics</h2>
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <LyricsBody {...answer} listRef={list} onSeek={seek} />
      {lyrics && (
        <p className="muted lyrics-source">{lyrics.source === "navidrome" ? "From your Navidrome" : "From LRCLIB"}</p>
      )}
    </section>
  );
}
