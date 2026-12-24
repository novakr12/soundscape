"use client";

import { useState, useTransition } from "react";
import { loveAction } from "@/app/track/actions";
import { shareLove } from "./player-love";

export default function LoveButton({
  trackId,
  artist,
  title,
  loved,
}: {
  trackId: string;
  artist: string;
  title: string;
  loved: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    startTransition(async () => {
      const problem = await loveAction(trackId, !loved);
      setError(problem);
      if (!problem) shareLove(artist, title, !loved);
    });
  }

  return (
    <>
      <button
        type="button"
        className={loved ? "follow-button following" : "follow-button"}
        aria-pressed={loved}
        disabled={pending}
        onClick={toggle}
      >
        {loved ? "♥ Loved" : "♡ Love"}
      </button>
      {error && <small className="error">{error}</small>}
    </>
  );
}
