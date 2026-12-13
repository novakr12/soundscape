"use client";

import { type RefObject, useCallback, useEffect, useRef } from "react";
import { centeredScrollTop, LyricScrollGlide, MANUAL_SCROLL_PAUSE_MS } from "@/lib/lyrics-scroll";

export function useLyricsScroll({
  boxRef,
  listRef,
  activeLine,
  enabled = true,
  resetKey,
}: {
  boxRef: RefObject<HTMLElement | null>;
  listRef: RefObject<HTMLOListElement | null>;
  activeLine: number;
  enabled?: boolean;
  resetKey: string;
}) {
  const glideRef = useRef(new LyricScrollGlide());
  const rafRef = useRef<number | null>(null);
  const manualUntilRef = useRef(0);
  const snappedKeyRef = useRef<string | null>(null);

  const cancelAnimation = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    glideRef.current.stop();
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!enabled || !box) {
      cancelAnimation();
      return;
    }
    const pauseAutoScroll = (event: Event) => {
      if (event.type === "pointerdown" && event.target instanceof Element && event.target.closest("button")) {
        return;
      }
      cancelAnimation();
      manualUntilRef.current = performance.now() + MANUAL_SCROLL_PAUSE_MS;
    };
    box.addEventListener("wheel", pauseAutoScroll, { passive: true });
    box.addEventListener("touchstart", pauseAutoScroll, { passive: true });
    box.addEventListener("pointerdown", pauseAutoScroll, { passive: true });
    return () => {
      box.removeEventListener("wheel", pauseAutoScroll);
      box.removeEventListener("touchstart", pauseAutoScroll);
      box.removeEventListener("pointerdown", pauseAutoScroll);
      cancelAnimation();
    };
  }, [enabled, boxRef, cancelAnimation]);

  useEffect(() => {
    if (!enabled) {
      cancelAnimation();
      snappedKeyRef.current = null;
      return;
    }
    if (activeLine < 0) return;

    const box = boxRef.current;
    const line = listRef.current?.children[activeLine] as HTMLElement | undefined;
    if (!box || !line) return;

    const lineTop = box.scrollTop + (line.getBoundingClientRect().top - box.getBoundingClientRect().top);
    const target = centeredScrollTop(lineTop, line.clientHeight, box.clientHeight, box.scrollHeight);
    const reducedMotion =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (snappedKeyRef.current !== resetKey) {
      snappedKeyRef.current = resetKey;
      cancelAnimation();
      box.scrollTop = target;
      return;
    }

    const now = performance.now();
    if (now < manualUntilRef.current) return;
    if (reducedMotion) {
      cancelAnimation();
      box.scrollTop = target;
      return;
    }

    glideRef.current.retarget(box.scrollTop, target, now);
    if (rafRef.current === null && glideRef.current.active()) {
      const step = (frameNow: number) => {
        const currentBox = boxRef.current;
        const next = glideRef.current.sample(frameNow);
        if (!currentBox || next === null) {
          rafRef.current = null;
          return;
        }
        currentBox.scrollTop = next;
        if (glideRef.current.active()) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          rafRef.current = null;
        }
      };
      rafRef.current = requestAnimationFrame(step);
    }
  }, [enabled, activeLine, resetKey, boxRef, listRef, cancelAnimation]);

  return useCallback(() => {
    manualUntilRef.current = 0;
  }, []);
}
