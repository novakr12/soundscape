"use client";

import { useEffect, useState } from "react";
import { songClock } from "@/lib/text";
import { useNow } from "./use-now";

type Props = {
  startedAt: number;
  durationMs?: number;
  pausedAt?: number;
  serverNow: number;
};

export default function SongProgress({ startedAt, durationMs, pausedAt, serverNow }: Props) {
  const [clockOffset] = useState(() => Date.now() - serverNow);
  const ticked = useNow(1000, !pausedAt);
  const [started, setStarted] = useState(false);
  useEffect(() => setStarted(true), []);
  const now = started ? ticked - clockOffset : serverNow;

  const elapsed = Math.max(0, (pausedAt ?? now) - startedAt);
  const equalizer = (
    <span className={pausedAt ? "equalizer paused" : "equalizer"} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
  if (!durationMs) {
    return (
      <small className="muted progress">
        {equalizer}
        <span>{pausedAt ? `paused at ${songClock(elapsed / 1000)}` : `playing for ${songClock(elapsed / 1000)}`}</span>
      </small>
    );
  }

  const shown = Math.min(elapsed, durationMs);
  return (
    <small className="muted progress">
      {equalizer}
      <span>
        {songClock(shown / 1000)} / {songClock(durationMs / 1000)}
        {pausedAt && " · paused"}
      </span>
      <span className="progress-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${shown / durationMs})` }} />
      </span>
    </small>
  );
}
