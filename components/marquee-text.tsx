"use client";

import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { MARQUEE_OVERFLOW_MIN_PX, type MarqueeFrame, marqueeState } from "@/lib/marquee";

type MarqueeTag = "strong" | "span" | "h2" | "p";

type MarqueeTextProps = {
  as?: MarqueeTag;
  className?: string;
  title?: string;
  resetKey: string;
  active?: boolean;
  children: ReactNode;
};

function MarqueeInner({ as = "span", className, title, active = true, children }: Omit<MarqueeTextProps, "resetKey">) {
  const boxRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLSpanElement | null>(null);
  const setBox = useCallback((node: HTMLElement | null) => {
    boxRef.current = node;
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    const track = trackRef.current;
    if (!box || !track) return;

    const clearMotion = () => {
      track.style.transform = "";
      box.removeAttribute("data-scrolling");
      box.removeAttribute("data-edge");
    };

    clearMotion();
    if (!active) return;

    let disposed = false;
    let overflow = 0;
    let elapsed = 0;
    let hovered = false;
    let focused = false;
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motionQuery.matches;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let lastAt = 0;
    let mode: "idle" | "timer" | "frame" = "idle";

    const cancelScheduled = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      mode = "idle";
    };

    const commitElapsed = (now: number) => {
      const dt = Math.max(0, now - lastAt);
      if (mode === "timer") elapsed += dt;
      else if (mode === "frame") elapsed += Math.min(dt, 100);
      lastAt = now;
    };

    const applyFrame = (state: MarqueeFrame) => {
      box.dataset.scrolling = "true";
      box.dataset.edge = state.phase === "pause-start" ? "start" : state.phase === "pause-end" ? "end" : "middle";
      track.style.transform = state.offset > 0.01 ? `translateX(-${state.offset.toFixed(2)}px)` : "";
    };

    const shouldRun = () =>
      !disposed && overflow > MARQUEE_OVERFLOW_MIN_PX && !reduced && !hovered && !focused && !document.hidden;

    const step = () => {
      cancelScheduled();
      if (disposed) return;
      if (overflow <= MARQUEE_OVERFLOW_MIN_PX || reduced) {
        elapsed = 0;
        clearMotion();
        return;
      }

      const state = marqueeState(elapsed, overflow);
      applyFrame(state);

      if (!shouldRun()) return;

      lastAt = performance.now();
      if (state.pauseRemainingMs !== null) {
        mode = "timer";
        const wait = Math.max(1, Math.ceil(state.pauseRemainingMs) + 1);
        timer = setTimeout(() => {
          timer = undefined;
          if (mode !== "timer") return;
          commitElapsed(performance.now());
          step();
        }, wait);
      } else {
        mode = "frame";
        frame = requestAnimationFrame((now) => {
          frame = 0;
          if (mode !== "frame") return;
          commitElapsed(now);
          step();
        });
      }
    };

    const measure = () => {
      if (disposed) return;
      if (mode !== "idle") commitElapsed(performance.now());
      const boxWidth = box.getBoundingClientRect().width;
      const raw = boxWidth > 0 ? track.getBoundingClientRect().width - boxWidth : 0;
      const nextOverflow = raw > MARQUEE_OVERFLOW_MIN_PX ? Math.ceil(raw) : 0;
      if (nextOverflow === overflow && mode !== "idle") return;
      if (nextOverflow <= MARQUEE_OVERFLOW_MIN_PX) {
        overflow = 0;
        elapsed = 0;
        cancelScheduled();
        clearMotion();
        return;
      }
      const wasFit = overflow <= MARQUEE_OVERFLOW_MIN_PX;
      overflow = nextOverflow;
      if (wasFit) elapsed = 0;
      step();
    };

    const freeze = () => {
      if (mode !== "idle") {
        commitElapsed(performance.now());
        cancelScheduled();
      }
    };

    const updatePause = () => {
      if (reduced) {
        elapsed = 0;
        cancelScheduled();
        clearMotion();
        return;
      }
      if (hovered || focused || document.hidden) {
        freeze();
      } else if (overflow > MARQUEE_OVERFLOW_MIN_PX && mode === "idle") {
        step();
      }
    };

    const onPointerEnter = () => {
      hovered = true;
      updatePause();
    };
    const onPointerLeave = () => {
      hovered = false;
      updatePause();
    };
    const onFocusIn = () => {
      focused = true;
      updatePause();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!box.contains(event.relatedTarget as Node | null)) {
        focused = false;
        updatePause();
      }
    };
    const onVisibilityChange = () => updatePause();
    const onMotionChange = () => {
      reduced = motionQuery.matches;
      updatePause();
      if (!reduced) measure();
    };

    measure();

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(box);
    observer?.observe(track);
    window.addEventListener("resize", measure);
    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery.addEventListener("change", onMotionChange);
    box.addEventListener("pointerenter", onPointerEnter);
    box.addEventListener("pointerleave", onPointerLeave);
    box.addEventListener("focusin", onFocusIn);
    box.addEventListener("focusout", onFocusOut);
    document.fonts?.ready?.then(() => {
      if (!disposed) measure();
    });

    return () => {
      disposed = true;
      cancelScheduled();
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery.removeEventListener("change", onMotionChange);
      box.removeEventListener("pointerenter", onPointerEnter);
      box.removeEventListener("pointerleave", onPointerLeave);
      box.removeEventListener("focusin", onFocusIn);
      box.removeEventListener("focusout", onFocusOut);
      clearMotion();
    };
  }, [active]);

  const Tag = as;
  return (
    <Tag ref={setBox} className={className ? `marquee ${className}` : "marquee"} title={title}>
      <span ref={trackRef} className="marquee-track">
        {children}
      </span>
    </Tag>
  );
}

export default function MarqueeText({ resetKey, ...props }: MarqueeTextProps) {
  return <MarqueeInner key={resetKey} {...props} />;
}
