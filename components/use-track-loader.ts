"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { applyTrackInfo, type PlayerTrack, savedTrack, sourceFor, type TrackInfo } from "@/lib/player-tracks";
import { serverAnswers } from "@/lib/server-answers";
import { unloadAudio } from "./use-audio-deck";
import { forgetSavedTime } from "./use-saved-queue";

const ASK_SERVER_AGAIN_MS = 3000;
const RETRY_AGAIN_AFTER_SECONDS = 10;

export type ListenState = {
  full: boolean;
  heard: number;
  last: number | null;
  counted: boolean;
};

export type UseTrackLoaderParams = {
  tracksRef: RefObject<PlayerTrack[]>;
  audioRef: RefObject<HTMLAudioElement | null>;
  standbyRef: RefObject<HTMLAudioElement | null>;
  prepared: RefObject<string | null>;
  playing: RefObject<number>;
  autoplay: RefObject<boolean>;
  listen: RefObject<ListenState>;
  audioElement: () => HTMLAudioElement | null;
  lengthOf: (audio: HTMLAudioElement | null | undefined) => number;
  watchLoading: (id: number) => void;
  scheduleSkip: (id: number) => void;
  stopCrossfade: () => void;
  stopSleepFade: (restore?: boolean) => void;
  clearTrackTimers: () => void;
  fallingAsleep: () => boolean;
  currentTrack: () => PlayerTrack | null;
  replaceTracks: (tracks: PlayerTrack[]) => void;
  describe: (track: PlayerTrack, isFull: boolean) => void;
  pause: () => void;
  stopFollowing: () => void;
  noteBlocked: (cause: unknown) => void;
};

export function useTrackLoader({
  tracksRef,
  audioRef,
  standbyRef,
  prepared,
  playing,
  autoplay,
  listen,
  audioElement,
  lengthOf,
  watchLoading,
  scheduleSkip,
  stopCrossfade,
  stopSleepFade,
  clearTrackTimers,
  fallingAsleep,
  currentTrack,
  replaceTracks,
  describe,
  pause,
  stopFollowing,
  noteBlocked,
}: UseTrackLoaderParams) {
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [fullKnown, setFullKnown] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const fellBack = useRef(false);
  const lookup = useRef<AbortController | null>(null);
  const lost = useRef<{ at: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const retryFrom = useRef(0);
  const pendingTime = useRef(0);

  useEffect(() => () => clearTimeout(lost.current?.timer), []);

  function stopWaiting() {
    clearTimeout(lost.current?.timer);
    lost.current = null;
    setWaiting(false);
  }

  function listenAfresh() {
    retryFrom.current = 0;
    listen.current = { full: listen.current.full, heard: 0, last: null, counted: false };
  }

  function start(track: PlayerTrack, shouldPlay = true, at = 0, again = false) {
    stopCrossfade();
    stopSleepFade();
    clearTrackTimers();
    stopWaiting();
    const audio = audioElement();
    if (!audio) return;
    const id = ++playing.current;
    if (shouldPlay) stopFollowing();
    fellBack.current = false;
    autoplay.current = shouldPlay;
    retryFrom.current = again ? listen.current.heard + RETRY_AGAIN_AFTER_SECONDS : 0;
    listen.current = again
      ? { ...listen.current, full: false, last: null }
      : { full: false, heard: 0, last: null, counted: false };
    setError(null);
    setFullKnown(Boolean(track.songId));
    describe(track, Boolean(track.songId));
    if (at === 0) forgetSavedTime();
    prepared.current = null;
    if (standbyRef.current) unloadAudio(standbyRef.current);
    audio.preload = shouldPlay || at > 0 ? "auto" : "none";
    audio.src = sourceFor(track);
    pendingTime.current = at;
    if (at > 0) {
      audio.addEventListener(
        "loadedmetadata",
        () => {
          if (id !== playing.current || fellBack.current) return;
          const length = lengthOf(audio);
          // A source that ends before `at` is a preview, not the song that was playing.
          if (length <= at) audio.currentTime = 0;
          else audio.currentTime = Number.isFinite(length) ? Math.min(at, Math.max(length - 1, 0)) : at;
          pendingTime.current = 0;
        },
        { once: true },
      );
    }
    if (shouldPlay) {
      audio.play().catch(noteBlocked);
      watchLoading(id);
    }
    learn(track, id);
  }

  function learn(track: PlayerTrack, id: number) {
    lookup.current?.abort();
    lookup.current = new AbortController();
    const { signal } = lookup.current;
    if (track.songId) {
      if (!track.album || !track.albumHref || !track.cover) learnAlbum(track, id, signal);
      return;
    }
    fetch(`${sourceFor(track)}?info`, { signal })
      .then((response) => (response.ok ? response.json() : { full: false }))
      .then((info: { full?: boolean; album?: string; albumHref?: string; cover?: string }) => {
        const known = withTrackInfo(track, info);
        if (id === playing.current) {
          if (!fellBack.current) describe(known, info.full === true);
          setFullKnown(true);
        }
      })
      .catch(() => {
        if (id === playing.current) setFullKnown(true);
      });
  }

  function learnAlbum(track: PlayerTrack, id: number, signal: AbortSignal) {
    fetch(`/api/listen/${encodeURIComponent(track.trackId)}?info`, { signal })
      .then((response) => (response.ok ? response.json() : {}))
      .then((info: { album?: string; albumHref?: string; cover?: string }) => {
        if (!info.album && !info.cover) return;
        const known = withTrackInfo(track, info);
        if (known !== track && id === playing.current && !fellBack.current) describe(known, true);
      })
      .catch(() => {});
  }

  function markSaved(track: PlayerTrack, savedTrackId: string, savedArtist?: string) {
    replaceTracks(tracksRef.current.map((each) => savedTrack(track, each, savedTrackId, savedArtist)));
  }

  function withTrackInfo(track: PlayerTrack, info: TrackInfo) {
    const updated = applyTrackInfo(track, info);
    let changed = false;
    const nextTracks = tracksRef.current.map((each) => {
      if (each.trackId !== track.trackId) return each;
      const nextTrack = applyTrackInfo(each, info);
      if (!nextTrack) return each;
      changed = true;
      return nextTrack;
    });
    if (changed) replaceTracks(nextTracks);
    return updated ?? track;
  }

  function failed() {
    const audio = audioRef.current;
    if (!audio || lost.current) return;
    const cut =
      audio.error?.code === MediaError.MEDIA_ERR_NETWORK &&
      !fellBack.current &&
      listen.current.heard >= retryFrom.current;
    lost.current = { at: fellBack.current ? 0 : pendingTime.current || audio.currentTime };
    if (fallingAsleep()) pause();
    setWaiting(autoplay.current);
    recover(playing.current, cut);
  }

  async function recover(id: number, again: boolean) {
    const answers = await serverAnswers();
    const audio = audioRef.current;
    const track = currentTrack();
    if (id !== playing.current || !lost.current || !audio || !track) return;
    if (!audio.error && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      stopWaiting();
      setError(null);
      return;
    }
    if (!answers) {
      setError("Connection lost. The song goes on when the server answers again.");
      lost.current.timer = setTimeout(() => recover(id, true), ASK_SERVER_AGAIN_MS);
      return;
    }
    if (again) {
      start(track, autoplay.current, lost.current.at, true);
      return;
    }
    stopWaiting();
    if (!fellBack.current) {
      fellBack.current = true;
      pendingTime.current = 0;
      setFullKnown(true);
      describe(track, false);
      audio.src = `/api/preview/${encodeURIComponent(track.trackId)}`;
      if (!autoplay.current) return;
      audio.play().catch(() => {});
      watchLoading(id);
      return;
    }
    setError("Can't play this song right now");
    if (!autoplay.current) return;
    audio.pause();
    scheduleSkip(id);
  }

  return {
    error,
    setError,
    full,
    setFull,
    fullKnown,
    setFullKnown,
    waiting,
    setWaiting,
    pendingTime,
    fellBack,
    lookup,
    lost,
    retryFrom,
    stopWaiting,
    listenAfresh,
    start,
    learn,
    learnAlbum,
    markSaved,
    withTrackInfo,
    failed,
    recover,
  };
}
