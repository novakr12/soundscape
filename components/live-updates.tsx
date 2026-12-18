"use client";

import { useState } from "react";
import { ArtistLink, SongLink } from "./music-links";
import { useLiveRefresh } from "./use-live-refresh";

type LivePlay = {
  userId: string | null;
  trackId: string;
  title: string;
  artist: string;
  receivedAt: number;
};

type Status = "connecting" | "live" | "reconnecting";

const LIVE_EVENTS = ["listening"] as const;

export default function LiveUpdates({ fallbackSeconds = 30 }: { fallbackSeconds?: number }) {
  const [status, setStatus] = useState<Status>("connecting");
  const [latest, setLatest] = useState<LivePlay | null>(null);

  useLiveRefresh("/api/live", {
    fallbackSeconds,
    events: LIVE_EVENTS,
    onOpen: () => setStatus("live"),
    onError: () => setStatus("reconnecting"),
    onMessage: (event) => {
      setLatest({ ...JSON.parse(event.data), receivedAt: Date.now() });
      return true;
    },
  });

  return (
    <p className="muted live">
      <span className={status === "live" ? "dot on" : "dot"} />{" "}
      {status === "live" ? "Live" : status === "connecting" ? "Connecting…" : "Reconnecting…"}
      {latest && (
        <span key={latest.receivedAt} className="live-latest">
          {" "}
          · {latest.userId ?? "Someone"} just played{" "}
          <strong>
            <SongLink trackId={latest.trackId}>{latest.title}</SongLink>
          </strong>{" "}
          · <ArtistLink name={latest.artist} />
        </span>
      )}
    </p>
  );
}
