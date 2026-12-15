"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import {
  type DuplicateSongsResult,
  type DuplicatesResult,
  findDuplicateSongsAction,
  findDuplicates,
  mergeDuplicateSongsAction,
  type NavidromeCoversResult,
  refreshNavidromeCoversAction,
  removeDuplicates,
} from "./actions";

const SONG_PREVIEW_LIMIT = 20;

function count(value: number, word: string) {
  return `${value.toLocaleString("en")} ${word}${value === 1 ? "" : "s"}`;
}

export default function Maintenance() {
  const [duplicates, setDuplicates] = useState<DuplicatesResult | null>(null);
  const [duplicateSongs, setDuplicateSongs] = useState<DuplicateSongsResult | null>(null);
  const [navidromeCovers, setNavidromeCovers] = useState<NavidromeCoversResult | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [confirm, dialog] = useConfirm();

  function run<T>(name: string, action: () => Promise<T>, done: (result: T) => void) {
    setRunning(name);
    startTransition(async () => {
      done(await action());
      setRunning(null);
    });
  }

  const totalDuplicates = duplicates?.users?.reduce((sum, user) => sum + user.duplicates, 0) ?? 0;
  const totalSongDuplicates = duplicateSongs?.duplicates?.length ?? 0;

  return (
    <>
      {dialog}
      <div className="stack">
        <h3>Duplicate plays</h3>
        <p className="muted">Plays of the same song within a minute of each other, for example from two imports.</p>
        <button type="button" disabled={running !== null} onClick={() => run("find", findDuplicates, setDuplicates)}>
          {running === "find" ? "Looking…" : "Find duplicate plays"}
        </button>
        {duplicates?.error && <p className="error">{duplicates.error}</p>}
        {duplicates?.removed !== undefined && <p>Removed {count(duplicates.removed, "duplicate play")}.</p>}
        {duplicates?.users && duplicates.removed === undefined && (
          <>
            {duplicates.users.length === 0 ? (
              <p>No duplicate plays.</p>
            ) : (
              <ul>
                {duplicates.users.map((user) => (
                  <li key={user.username}>
                    {user.username}: {count(user.duplicates, "duplicate")}
                  </li>
                ))}
              </ul>
            )}
            {totalDuplicates > 0 && (
              <button
                type="button"
                className="danger-button"
                disabled={running !== null}
                onClick={async () => {
                  const label = `Remove ${count(totalDuplicates, "duplicate")}`;
                  if (!(await confirm(`${label}?`, { message: "The first play of each stays.", confirmLabel: label })))
                    return;
                  run("remove", removeDuplicates, setDuplicates);
                }}
              >
                {running === "remove" ? "Removing…" : `Remove ${count(totalDuplicates, "duplicate")}`}
              </button>
            )}
          </>
        )}
      </div>
      <div className="stack">
        <h3>Duplicate songs</h3>
        <p className="muted">
          Same song split across featured or multi-artist credits, for example Artist and Artist • Guest.
        </p>
        <button
          type="button"
          disabled={running !== null}
          onClick={() => run("find-songs", findDuplicateSongsAction, setDuplicateSongs)}
        >
          {running === "find-songs" ? "Looking…" : "Find duplicate songs"}
        </button>
        {duplicateSongs?.error && <p className="error">{duplicateSongs.error}</p>}
        {duplicateSongs?.merged !== undefined && <p>Merged {count(duplicateSongs.merged, "duplicate song")}.</p>}
        {duplicateSongs?.duplicates && duplicateSongs.merged === undefined && (
          <>
            {totalSongDuplicates === 0 ? (
              <p>No duplicate songs.</p>
            ) : (
              <ul>
                {duplicateSongs.duplicates.slice(0, SONG_PREVIEW_LIMIT).map((item) => (
                  <li key={item.fromId}>
                    {item.fromTitle} · {item.fromArtist} ({count(item.fromPlays, "play")}) → {item.intoArtist} (
                    {count(item.intoPlays, "play")})
                  </li>
                ))}
                {totalSongDuplicates > SONG_PREVIEW_LIMIT && (
                  <li className="muted">…and {totalSongDuplicates - SONG_PREVIEW_LIMIT} more</li>
                )}
              </ul>
            )}
            {totalSongDuplicates > 0 && (
              <button
                type="button"
                className="danger-button"
                disabled={running !== null}
                onClick={async () => {
                  const label = `Merge ${count(totalSongDuplicates, "duplicate song")}`;
                  if (
                    !(await confirm(`${label}?`, {
                      message: "Plays, likes, aliases, and covers are combined onto one song.",
                      confirmLabel: label,
                    }))
                  )
                    return;
                  run("merge-songs", mergeDuplicateSongsAction, setDuplicateSongs);
                }}
              >
                {running === "merge-songs" ? "Merging…" : `Merge ${count(totalSongDuplicates, "duplicate song")}`}
              </button>
            )}
          </>
        )}
      </div>
      <div className="stack">
        <h3>Navidrome covers</h3>
        <p className="muted">Replace external covers with the album art from connected Navidrome libraries.</p>
        <button
          type="button"
          disabled={running !== null}
          onClick={() => run("navidrome-covers", refreshNavidromeCoversAction, setNavidromeCovers)}
        >
          {running === "navidrome-covers" ? "Refreshing…" : "Refresh covers from Navidrome"}
        </button>
        {navidromeCovers?.error && <p className="error">{navidromeCovers.error}</p>}
        {navidromeCovers?.updated !== undefined && (
          <p>
            {navidromeCovers.updated === 0
              ? "No covers needed updating."
              : `Updated ${count(navidromeCovers.updated, "cover")} from Navidrome.`}
          </p>
        )}
      </div>
    </>
  );
}
