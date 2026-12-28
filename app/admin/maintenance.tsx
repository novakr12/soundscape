"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { plural } from "@/lib/text";
import {
  type DuplicateSongsResult,
  type DuplicatesResult,
  findDuplicateSongsAction,
  findDuplicates,
  findUnmatchedNavidromeAction,
  mergeDuplicateSongsAction,
  type NavidromeCoversResult,
  type RetryUnmatchedNavidromeResult,
  refreshNavidromeCoversAction,
  removeDuplicates,
  retryUnmatchedNavidromeAction,
  type UnmatchedNavidromeResult,
} from "./actions";

const SONG_PREVIEW_LIMIT = 20;
const UNMATCHED_PREVIEW_LIMIT = 20;

export default function Maintenance() {
  const [duplicates, setDuplicates] = useState<DuplicatesResult | null>(null);
  const [duplicateSongs, setDuplicateSongs] = useState<DuplicateSongsResult | null>(null);
  const [navidromeCovers, setNavidromeCovers] = useState<NavidromeCoversResult | null>(null);
  const [unmatchedNavidrome, setUnmatchedNavidrome] = useState<UnmatchedNavidromeResult | null>(null);
  const [navidromeRetry, setNavidromeRetry] = useState<RetryUnmatchedNavidromeResult | null>(null);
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
  const unmatchedPreview = (unmatchedNavidrome?.items ?? []).slice(0, UNMATCHED_PREVIEW_LIMIT);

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
        {duplicates?.removed !== undefined && <p>Removed {plural(duplicates.removed, "duplicate play")}.</p>}
        {duplicates?.users && duplicates.removed === undefined && (
          <>
            {duplicates.users.length === 0 ? (
              <p>No duplicate plays.</p>
            ) : (
              <ul>
                {duplicates.users.map((user) => (
                  <li key={user.username}>
                    {user.username}: {plural(user.duplicates, "duplicate")}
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
                  const label = `Remove ${plural(totalDuplicates, "duplicate")}`;
                  if (!(await confirm(`${label}?`, { message: "The first play of each stays.", confirmLabel: label })))
                    return;
                  run("remove", removeDuplicates, setDuplicates);
                }}
              >
                {running === "remove" ? "Removing…" : `Remove ${plural(totalDuplicates, "duplicate")}`}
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
        {duplicateSongs?.merged !== undefined && <p>Merged {plural(duplicateSongs.merged, "duplicate song")}.</p>}
        {duplicateSongs?.duplicates && duplicateSongs.merged === undefined && (
          <>
            {totalSongDuplicates === 0 ? (
              <p>No duplicate songs.</p>
            ) : (
              <ul>
                {duplicateSongs.duplicates.slice(0, SONG_PREVIEW_LIMIT).map((item) => (
                  <li key={item.fromId}>
                    {item.fromTitle} · {item.fromArtist} ({plural(item.fromPlays, "play")}) → {item.intoArtist} (
                    {plural(item.intoPlays, "play")})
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
                  const label = `Merge ${plural(totalSongDuplicates, "duplicate song")}`;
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
                {running === "merge-songs" ? "Merging…" : `Merge ${plural(totalSongDuplicates, "duplicate song")}`}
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
              : `Updated ${plural(navidromeCovers.updated, "cover")} from Navidrome.`}
          </p>
        )}
      </div>
      <div className="stack">
        <h3>Unmatched Navidrome items</h3>
        <p className="muted">
          Songs already checked against Navidrome that still have no album art from it, most played first. Clearing them
          makes the next pass ask Navidrome again.
        </p>
        <button
          type="button"
          disabled={running !== null}
          onClick={() => run("find-unmatched", findUnmatchedNavidromeAction, setUnmatchedNavidrome)}
        >
          {running === "find-unmatched" ? "Looking…" : "Find unmatched"}
        </button>
        {unmatchedNavidrome?.error && <p className="error">{unmatchedNavidrome.error}</p>}
        {unmatchedNavidrome?.total !== undefined &&
          (unmatchedNavidrome.total === 0 ? (
            <p>No unmatched Navidrome items.</p>
          ) : (
            <>
              <p>{plural(unmatchedNavidrome.total, "unmatched item")}.</p>
              <ul>
                {unmatchedPreview.map((item) => (
                  <li key={item.id}>
                    {item.title} · {item.artist}
                  </li>
                ))}
                {unmatchedNavidrome.total > unmatchedPreview.length && (
                  <li className="muted">…and {unmatchedNavidrome.total - unmatchedPreview.length} more</li>
                )}
              </ul>
            </>
          ))}
        <button
          type="button"
          className="danger-button"
          disabled={running !== null}
          onClick={() =>
            run("retry-unmatched", retryUnmatchedNavidromeAction, (result) => {
              setNavidromeRetry(result);
              if (!result.error) setUnmatchedNavidrome(null);
            })
          }
        >
          {running === "retry-unmatched" ? "Retrying…" : "Clear & retry matching"}
        </button>
        {navidromeRetry?.error && <p className="error">{navidromeRetry.error}</p>}
        {navidromeRetry?.cleared !== undefined && navidromeRetry.updated !== undefined && (
          <p>
            Cleared {plural(navidromeRetry.cleared, "checked item")}, updated {plural(navidromeRetry.updated, "cover")}.
          </p>
        )}
      </div>
    </>
  );
}
