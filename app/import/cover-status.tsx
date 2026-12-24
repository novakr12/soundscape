"use client";

import { useEffect, useState } from "react";
import type { CoverProgress } from "@/lib/covers";
import { plural } from "@/lib/text";
import { coverProgress } from "./actions";

const POLL_MS = 2000;

export default function CoverStatus({ initial }: { initial: CoverProgress }) {
  const [progress, setProgress] = useState(initial);

  useEffect(() => setProgress(initial), [initial]);

  useEffect(() => {
    if (progress.done) return;
    const timer = setTimeout(async () => {
      const latest = await coverProgress().catch(() => null);
      setProgress((current) => latest ?? { ...current });
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [progress]);

  const share = progress.total > 0 ? (progress.checked / progress.total) * 100 : 100;

  return (
    <section className="cover-status" aria-live="polite">
      {progress.done ? (
        <p>
          Album covers: found {progress.found.toLocaleString("en")} for {plural(progress.total, "song")}.
        </p>
      ) : (
        <>
          <p>
            {progress.checked < progress.total
              ? `Finding album covers: ${progress.checked.toLocaleString("en")} of ${plural(progress.total, "song")} checked, `
              : "Checking the Cover Art Archive and Navidrome for songs Deezer couldn't find, "}
            {progress.found.toLocaleString("en")} found so far.
          </p>
          <span className="progress-bar" aria-hidden="true">
            <span style={{ width: `${share}%` }} />
          </span>
          <p className="muted">You can leave this page. Covers keep arriving in the background.</p>
        </>
      )}
    </section>
  );
}
