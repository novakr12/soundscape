"use client";

import { type RefObject, useEffect } from "react";
import { LONGEST_QUEUE, type Repeat, restoreQueue } from "@/lib/play-queue";
import type { PlayerTrack } from "@/lib/player-tracks";

const SETTINGS_KEY = "soundscape:player";
const QUEUE_KEY = "soundscape:queue";
const TIME_KEY = "soundscape:player-time";
const RESUME_KEY = "soundscape:resume";
const SAVE_TIME_EVERY_MS = 5000;

export function savedPlayMode(): { shuffle: boolean; repeat: Repeat } {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as { shuffle?: unknown; repeat?: unknown };
    return {
      shuffle: saved.shuffle === true,
      repeat: saved.repeat === "all" || saved.repeat === "one" ? saved.repeat : "off",
    };
  } catch {
    return { shuffle: false, repeat: "off" };
  }
}

export function savePlayMode(shuffle: boolean, repeat: Repeat) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ shuffle, repeat }));
  } catch {}
}

export function forgetSavedTime() {
  try {
    localStorage.removeItem(TIME_KEY);
  } catch {}
}

export function takeSavedQueue() {
  try {
    const saved = restoreQueue(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "null"));
    if (!saved) return null;
    const savedTime = Number(localStorage.getItem(TIME_KEY));
    const time = Number.isFinite(savedTime) && savedTime > 0 ? savedTime : saved.time;
    const resume = sessionStorage.getItem(RESUME_KEY) === "1";
    sessionStorage.removeItem(RESUME_KEY);
    return { ...saved, time, resume };
  } catch {
    return null;
  }
}

export function useSavedQueue(
  tracks: PlayerTrack[],
  order: number[],
  position: number,
  audioRef: RefObject<HTMLAudioElement | null>,
  pendingTime: RefObject<number>,
) {
  useEffect(() => {
    if (order.length === 0) return;
    try {
      const keep = tracks.slice(0, LONGEST_QUEUE);
      const kept = order.filter((index) => index < keep.length);
      localStorage.setItem(
        QUEUE_KEY,
        JSON.stringify({ tracks: keep, order: kept, position: Math.min(position, kept.length - 1), time: 0 }),
      );
    } catch {}
  }, [tracks, order, position]);

  useEffect(() => {
    if (order.length === 0) return;
    const saveTime = () => {
      try {
        const audio = audioRef.current;
        const time = pendingTime.current || audio?.currentTime || 0;
        if (time > 0) localStorage.setItem(TIME_KEY, String(time));
      } catch {}
    };
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) saveTime();
    };
    const leave = () => {
      saveTime();
      try {
        if (audioRef.current && !audioRef.current.paused) sessionStorage.setItem(RESUME_KEY, "1");
        else sessionStorage.removeItem(RESUME_KEY);
      } catch {}
    };
    const timer = setInterval(tick, SAVE_TIME_EVERY_MS);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", leave);
    };
  }, [order.length, audioRef, pendingTime]);
}
