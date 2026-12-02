"use client";

import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { HandBack } from "@/lib/app-bridge";
import { HAND_BACK_STEP_MS, HAND_BACK_WITHIN_MS, handBackStep, phoneTime } from "@/lib/hand-back";

type Handing = {
  audio: HTMLAudioElement;
  time: number;
  at: number;
  started: number;
  settledSince: number | null;
  timer: ReturnType<typeof setInterval>;
};

export function useHandBack(audioRef: RefObject<HTMLAudioElement | null>, pendingTime: RefObject<number>) {
  const handing = useRef<Handing | null>(null);

  const endHandBack = useCallback(() => {
    const held = handing.current;
    if (!held) return;
    clearInterval(held.timer);
    handing.current = null;
    held.audio.playbackRate = 1;
    held.audio.muted = false;
  }, []);

  const followHandBack = useCallback(() => {
    const held = handing.current;
    if (!held) return;
    const audio = held.audio;
    const now = Date.now();
    if (audioRef.current !== audio) return endHandBack();
    if (audio.paused || audio.readyState < 3 || pendingTime.current > 0) {
      if (now - held.started > HAND_BACK_WITHIN_MS) endHandBack();
      return;
    }
    const step = handBackStep({
      expected: phoneTime(held.time, held.at, now),
      current: audio.currentTime,
      rate: audio.playbackRate,
      settledFor: held.settledSince === null ? null : now - held.settledSince,
      waited: now - held.started,
    });
    if (step.kind === "jump") {
      audio.currentTime = step.to;
      held.settledSince = null;
    } else if (step.kind === "rate") {
      audio.playbackRate = step.rate;
      held.settledSince = null;
    } else if (step.kind === "settle") {
      if (audio.playbackRate !== 1) {
        audio.playbackRate = 1;
        held.settledSince = now;
      } else if (held.settledSince === null) {
        held.settledSince = now;
      }
    } else {
      endHandBack();
    }
  }, [audioRef, endHandBack, pendingTime]);

  const quietly = useCallback(
    (back: HandBack) => {
      endHandBack();
      const audio = audioRef.current;
      if (!audio || !back.playing || back.at === null) return;
      audio.muted = true;
      handing.current = {
        audio,
        time: back.time,
        at: back.at,
        started: Date.now(),
        settledSince: null,
        timer: setInterval(followHandBack, HAND_BACK_STEP_MS),
      };
    },
    [audioRef, endHandBack, followHandBack],
  );

  useEffect(() => endHandBack, [endHandBack]);

  return { handing, quietly, endHandBack };
}
