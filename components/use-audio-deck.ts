"use client";

import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { playingAnAlbum } from "@/lib/levelling";
import { nextPosition, type Repeat, songLength } from "@/lib/play-queue";
import type { PlayerOptions } from "@/lib/player-options";
import { type PlayerTrack, sourceFor } from "@/lib/player-tracks";
import type { Sleep } from "./sleep-timer";

const FADE_OUT_MS = 10_000;
const FADE_STEPS = 40;
const FADE_TICK_MS = 100;
const SKIP_BROKEN_AFTER_MS = 1500;
const GIVE_UP_LOADING_AFTER_MS = 12_000;
const PREPARE_NEXT_SECONDS = 10;
const LOAD_BEFORE_FADE_SECONDS = 5;
const WATCH_END_SECONDS = 1.5;
const START_NEXT_EARLY_MS = 13;
const CLOSE_TO_END_SECONDS = 0.25;

export function unloadAudio(audio: HTMLAudioElement) {
  audio.pause();
  audio.preload = "none";
  audio.removeAttribute("src");
  audio.load();
}

export type AudioDeckCallbacks = {
  onListened: () => void;
  onSeeking: () => void;
  onPlay: () => void;
  onEnded: () => void;
  onFailed: () => void;
  onNext: () => void;
  onFinishEarly: (id: number) => void;
  onClearSleep: () => void;
  onHandOver: (track: PlayerTrack, index: number) => void;
  onFadeChange?: () => void;
};

export function useAudioDeck({
  tracksRef,
  orderRef,
  positionRef,
  repeatRef,
  optionsRef,
  sleepRef,
  playing,
  autoplay,
  blocked,
  callbacksRef,
}: {
  tracksRef: RefObject<PlayerTrack[]>;
  orderRef: RefObject<number[]>;
  positionRef: RefObject<number>;
  repeatRef: RefObject<Repeat>;
  optionsRef: RefObject<PlayerOptions>;
  sleepRef: RefObject<Sleep>;
  playing: RefObject<number>;
  autoplay: RefObject<boolean>;
  blocked: RefObject<boolean>;
  callbacksRef: RefObject<AudioDeckCallbacks>;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const standbyRef = useRef<HTMLAudioElement | null>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const prepared = useRef<string | null>(null);
  const early = useRef<number | null>(null);
  const [active, setActive] = useState<HTMLAudioElement | null>(null);
  const activeAudio = useMemo(() => ({ current: active }), [active]);
  const fadeInRef = useRef(1);
  const fading = useRef(false);
  const crossfadeTimer = useRef<{ timer: ReturnType<typeof setInterval>; old: HTMLAudioElement } | null>(null);
  const sleepFadeTimer = useRef<{
    timer: ReturnType<typeof setInterval>;
    audio: HTMLAudioElement;
    from: number;
  } | null>(null);
  const earlyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function bind(element: HTMLAudioElement) {
    const mine = () => element === audioRef.current;
    const session = "mediaSession" in navigator ? navigator.mediaSession : null;
    element.addEventListener("timeupdate", () => {
      if (mine()) callbacksRef.current.onListened();
    });
    element.addEventListener("seeking", () => {
      if (mine()) callbacksRef.current.onSeeking();
    });
    element.addEventListener("play", () => {
      if (!mine()) return;
      autoplay.current = true;
      blocked.current = false;
      if (session) session.playbackState = "playing";
      callbacksRef.current.onPlay();
    });
    element.addEventListener("pause", () => {
      if (!mine()) return;
      if (element.paused && !element.ended && !element.error) autoplay.current = false;
      if (session) session.playbackState = "paused";
    });
    element.addEventListener("ended", () => {
      if (!mine()) return;
      if (session) session.playbackState = "paused";
      callbacksRef.current.onEnded();
    });
    element.addEventListener("error", () => {
      if (mine()) callbacksRef.current.onFailed();
    });
  }

  function audioElement() {
    if (audioRef.current) return audioRef.current;
    const holder = holderRef.current;
    if (!holder) return null;
    const first = document.createElement("audio");
    const second = document.createElement("audio");
    first.preload = "none";
    second.preload = "none";
    bind(first);
    bind(second);
    holder.appendChild(first);
    audioRef.current = first;
    standbyRef.current = second;
    setActive(first);
    return first;
  }

  function preparedKey(index: number) {
    const track = tracksRef.current[orderRef.current[index]];
    return track ? `${index}|${track.trackId}|${track.songId ?? ""}|${sourceFor(track)}` : null;
  }

  function lengthOf(audio: HTMLAudioElement | null | undefined) {
    const track = tracksRef.current[orderRef.current[positionRef.current]];
    return songLength(audio?.duration ?? Number.NaN, track?.duration);
  }

  function prepareNext() {
    const audio = audioRef.current;
    const standby = standbyRef.current;
    const length = lengthOf(audio);
    if (!audio || !standby || fading.current || repeatRef.current === "one" || !Number.isFinite(length)) return;
    const ahead = Math.max(PREPARE_NEXT_SECONDS, optionsRef.current.crossfade + LOAD_BEFORE_FADE_SECONDS);
    if (length - audio.currentTime > ahead) return;
    const index = nextPosition(positionRef.current, orderRef.current.length, repeatRef.current);
    if (index === null || index === positionRef.current) return;
    const key = preparedKey(index);
    if (!key || key === prepared.current) return;
    prepared.current = key;
    standby.preload = "auto";
    standby.src = sourceFor(tracksRef.current[orderRef.current[index]]);
    standby.load();
  }

  function clearTrackTimers() {
    if (earlyTimer.current) {
      clearTimeout(earlyTimer.current);
      earlyTimer.current = null;
    }
    early.current = null;
    if (loadTimer.current) {
      clearTimeout(loadTimer.current);
      loadTimer.current = null;
    }
    if (skipTimer.current) {
      clearTimeout(skipTimer.current);
      skipTimer.current = null;
    }
  }

  function applyFadeIn(value: number) {
    fadeInRef.current = value;
    callbacksRef.current.onFadeChange?.();
  }

  function stopCrossfade() {
    const activeFade = crossfadeTimer.current;
    if (!activeFade) return;
    clearInterval(activeFade.timer);
    crossfadeTimer.current = null;
    fading.current = false;
    delete activeFade.old.dataset.fading;
    if (audioRef.current) delete audioRef.current.dataset.fading;
    applyFadeIn(1);
    if (activeFade.old === standbyRef.current) {
      activeFade.old.remove();
      unloadAudio(activeFade.old);
    }
  }

  function stopSleepFade(restore = true) {
    const activeSleep = sleepFadeTimer.current;
    if (!activeSleep) return;
    clearInterval(activeSleep.timer);
    sleepFadeTimer.current = null;
    delete activeSleep.audio.dataset.fading;
    if (restore) activeSleep.audio.volume = activeSleep.from;
  }

  function crossfade(old: HTMLAudioElement, seconds: number) {
    stopCrossfade();
    const from = old.volume;
    const began = performance.now();
    fading.current = true;
    old.dataset.fading = "1";
    if (audioRef.current) audioRef.current.dataset.fading = "1";
    applyFadeIn(0);
    const timer = setInterval(() => {
      if (audioRef.current?.paused) {
        stopCrossfade();
        return;
      }
      if (old !== standbyRef.current) {
        clearInterval(timer);
        if (crossfadeTimer.current?.timer === timer) crossfadeTimer.current = null;
        fading.current = false;
        delete old.dataset.fading;
        if (audioRef.current) delete audioRef.current.dataset.fading;
        applyFadeIn(1);
        return;
      }
      const done = Math.min(1, (performance.now() - began) / (seconds * 1000));
      old.volume = from * (1 - done);
      applyFadeIn(done);
      if (done < 1) return;
      clearInterval(timer);
      if (crossfadeTimer.current?.timer === timer) crossfadeTimer.current = null;
      fading.current = false;
      delete old.dataset.fading;
      if (audioRef.current) delete audioRef.current.dataset.fading;
      old.remove();
      unloadAudio(old);
    }, FADE_TICK_MS);
    crossfadeTimer.current = { timer, old };
  }

  function handOver(index: number, fadeSeconds = 0) {
    const old = audioRef.current;
    const standby = standbyRef.current;
    const key = preparedKey(index);
    if (!old || !standby || !key || key !== prepared.current) return false;
    if (standby.error || standby.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    clearTrackTimers();
    stopSleepFade();
    const track = tracksRef.current[orderRef.current[index]];
    prepared.current = null;
    standby.volume = fadeSeconds > 0 ? 0 : old.volume;
    standby.muted = old.muted;
    standby.currentTime = 0;
    audioRef.current = standby;
    standbyRef.current = old;
    if (fadeSeconds > 0) old.before(standby);
    else old.replaceWith(standby);
    standby.play().catch(() => {});
    if (fadeSeconds > 0) crossfade(old, fadeSeconds);
    else unloadAudio(old);
    setActive(standby);
    callbacksRef.current.onHandOver(track, index);
    return true;
  }

  function crossfadeSeconds(index: number) {
    const seconds = optionsRef.current.crossfade;
    if (seconds <= 0 || repeatRef.current === "one") return 0;
    const here = tracksRef.current[orderRef.current[positionRef.current]] ?? null;
    const next = tracksRef.current[orderRef.current[index]];
    return here && next && playingAnAlbum([here, next], 0) ? 0 : seconds;
  }

  function fallingAsleep() {
    return sleepFadeTimer.current !== null;
  }

  function startCrossfade() {
    const audio = audioRef.current;
    if (fallingAsleep() || !audio || audio.paused || fading.current || !prepared.current) return;
    if (sleepRef.current?.kind === "song" || !Number.isFinite(lengthOf(audio))) return;
    const index = nextPosition(positionRef.current, orderRef.current.length, repeatRef.current);
    if (index === null || index === positionRef.current) return;
    const seconds = crossfadeSeconds(index);
    if (seconds <= 0 || lengthOf(audio) < seconds * 3) return;
    const left = (lengthOf(audio) - audio.currentTime) / audio.playbackRate;
    if (left > seconds) return;
    handOver(index, Math.max(left, 0));
  }

  function finishEarly(id: number) {
    earlyTimer.current = null;
    const audio = audioRef.current;
    if (id !== playing.current || !audio || audio.paused || fallingAsleep()) {
      early.current = null;
      return;
    }
    if ((lengthOf(audio) - audio.currentTime) / audio.playbackRate > CLOSE_TO_END_SECONDS) {
      early.current = null;
      return;
    }
    const index = nextPosition(positionRef.current, orderRef.current.length, repeatRef.current);
    if (index !== null) handOver(index);
  }

  function startNextOnTime() {
    const audio = audioRef.current;
    if (fallingAsleep() || !audio || audio.paused || !prepared.current || repeatRef.current === "one") return;
    if (sleepRef.current?.kind === "song") return;
    if (!Number.isFinite(lengthOf(audio)) || audio.playbackRate <= 0) return;
    const left = (lengthOf(audio) - audio.currentTime) / audio.playbackRate;
    const id = playing.current;
    if (left > WATCH_END_SECONDS || early.current === id) return;
    early.current = id;
    if (earlyTimer.current) clearTimeout(earlyTimer.current);
    earlyTimer.current = setTimeout(
      () => callbacksRef.current.onFinishEarly(id),
      Math.max(0, left * 1000 - START_NEXT_EARLY_MS),
    );
  }

  function fallAsleep() {
    const audio = audioRef.current;
    callbacksRef.current.onClearSleep();
    if (!audio || audio.paused) return;
    const level = audio.volume;
    stopCrossfade();
    const from = audio.volume;
    audio.dataset.fading = "1";
    audio.volume = level;
    let step = 0;
    const timer = setInterval(() => {
      step++;
      if (audio !== audioRef.current || audio.paused || step >= FADE_STEPS) {
        clearInterval(timer);
        if (sleepFadeTimer.current?.timer === timer) sleepFadeTimer.current = null;
        delete audio.dataset.fading;
        audio.pause();
        audio.volume = from;
        return;
      }
      audio.volume = level * (1 - step / FADE_STEPS);
    }, FADE_OUT_MS / FADE_STEPS);
    sleepFadeTimer.current = { timer, audio, from };
  }

  function watchLoading(id: number) {
    if (loadTimer.current) clearTimeout(loadTimer.current);
    loadTimer.current = setTimeout(() => {
      loadTimer.current = null;
      const audio = audioRef.current;
      if (!audio || id !== playing.current || audio.paused) return;
      if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;
      callbacksRef.current.onFailed();
    }, GIVE_UP_LOADING_AFTER_MS);
  }

  function scheduleSkip(id: number) {
    if (skipTimer.current) clearTimeout(skipTimer.current);
    skipTimer.current = setTimeout(() => {
      skipTimer.current = null;
      if (id === playing.current) callbacksRef.current.onNext();
    }, SKIP_BROKEN_AFTER_MS);
  }

  useEffect(
    () => () => {
      if (crossfadeTimer.current) {
        clearInterval(crossfadeTimer.current.timer);
        crossfadeTimer.current = null;
      }
      if (sleepFadeTimer.current) {
        clearInterval(sleepFadeTimer.current.timer);
        sleepFadeTimer.current = null;
      }
      if (earlyTimer.current) clearTimeout(earlyTimer.current);
      if (loadTimer.current) clearTimeout(loadTimer.current);
      if (skipTimer.current) clearTimeout(skipTimer.current);
      if (audioRef.current) unloadAudio(audioRef.current);
      if (standbyRef.current) unloadAudio(standbyRef.current);
    },
    [],
  );

  return {
    audioRef,
    standbyRef,
    holderRef,
    prepared,
    active,
    activeAudio,
    fadeInRef,
    audioElement,
    lengthOf,
    prepareNext,
    clearTrackTimers,
    stopCrossfade,
    stopSleepFade,
    handOver,
    startCrossfade,
    finishEarly,
    startNextOnTime,
    fallAsleep,
    fallingAsleep,
    watchLoading,
    scheduleSkip,
  };
}
