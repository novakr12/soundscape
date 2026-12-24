"use client";

import { type RefObject, useEffect } from "react";
import { SEEK_STEP_SECONDS, type Shortcut, seekTarget, shortcutFor } from "@/lib/play-queue";
import { VOLUME_KEY_STEP } from "@/lib/volume";

const KEEPS_ITS_KEYS =
  "input, textarea, select, audio, video, [contenteditable]:not([contenteditable='false']), [role='slider'], [role='textbox'], [role='menuitem']";

const PRESSED_WITH_SPACE = "button, summary";

function within(target: EventTarget | null, selector: string) {
  return target instanceof Element ? target.closest<HTMLElement>(selector) : null;
}

export type PlayerKeyHandlers = {
  toggle: () => void;
  next: () => void;
  previous: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleQueue: () => void;
  toggleLyrics: () => void;
  toggleTheater: () => void;
  toggleMute: () => void;
  stepVolume: (delta: number) => void;
  openHelp: () => void;
};

export function usePlayerKeys(
  audioRef: RefObject<HTMLAudioElement | null>,
  tracksRef: RefObject<unknown[]>,
  handlers: RefObject<PlayerKeyHandlers>,
  remote: RefObject<(shortcut: Shortcut) => boolean>,
) {
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        within(event.target, KEEPS_ITS_KEYS) ||
        document.querySelector("dialog[open]") !== null
      ) {
        return;
      }
      const wanted = shortcutFor(event.key, {
        shift: event.shiftKey,
        other: event.ctrlKey || event.metaKey || event.altKey,
        repeat: event.repeat,
      });
      if (!wanted || (wanted === "toggle" && within(event.target, PRESSED_WITH_SPACE))) return;
      if (wanted === "help") {
        event.preventDefault();
        handlers.current.openHelp();
        return;
      }
      if (remote.current(wanted)) {
        event.preventDefault();
        return;
      }
      const audio = audioRef.current;
      if (!audio?.currentSrc || tracksRef.current.length === 0) return;
      event.preventDefault();
      if (wanted === "toggle") {
        handlers.current.toggle();
      } else if (wanted === "back" || wanted === "forward") {
        const step = wanted === "back" ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS;
        audio.currentTime = seekTarget(audio.currentTime, step, audio.duration);
      } else if (wanted === "next") {
        handlers.current.next();
      } else if (wanted === "previous") {
        handlers.current.previous();
      } else if (wanted === "mute") {
        handlers.current.toggleMute();
      } else if (wanted === "volume-up" || wanted === "volume-down") {
        handlers.current.stepVolume(wanted === "volume-up" ? VOLUME_KEY_STEP : -VOLUME_KEY_STEP);
      } else if (wanted === "shuffle") {
        handlers.current.toggleShuffle();
      } else if (wanted === "repeat") {
        handlers.current.cycleRepeat();
      } else if (wanted === "queue") {
        handlers.current.toggleQueue();
      } else if (wanted === "lyrics") {
        handlers.current.toggleLyrics();
      } else if (wanted === "theater") {
        handlers.current.toggleTheater();
      }
    };
    const clicked = (event: MouseEvent) => {
      if (event.detail > 0 && within(event.target, ".player, .theater")) {
        within(event.target, PRESSED_WITH_SPACE)?.blur();
      }
    };
    window.addEventListener("keydown", pressed);
    window.addEventListener("click", clicked, true);
    return () => {
      window.removeEventListener("keydown", pressed);
      window.removeEventListener("click", clicked, true);
    };
  }, [audioRef, tracksRef, handlers, remote]);
}
