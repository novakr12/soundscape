"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { DEFAULT_OPTIONS, type PlayerOptions, watchOptions } from "@/lib/player-options";
import {
  resamplePeaks,
  waveformBarCount,
  waveformBarHeight,
  waveformBarHover,
  waveformBarProgress,
} from "@/lib/waveform";
import { useWaveform, type WaveformTrack } from "./use-waveform";

export function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

export function SeekControl({
  at,
  length,
  label,
  onSeek,
  track,
  active = true,
  waveformReady = true,
}: {
  at: number;
  length: number;
  label: string;
  onSeek: (seconds: number) => void;
  track?: WaveformTrack | null;
  active?: boolean;
  waveformReady?: boolean;
}) {
  const [options, setOptions] = useState<PlayerOptions>(DEFAULT_OPTIONS);
  const trackRef = useRef<HTMLDivElement>(null);
  const [barCount, setBarCount] = useState(() => waveformBarCount(0));
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => watchOptions(setOptions), []);

  const wantWaveform = options.waveform && Boolean(track);
  const waveform = useWaveform(track, wantWaveform && active && waveformReady);
  const showWaveform = wantWaveform && waveform.status !== "unavailable";

  useEffect(() => {
    if (!showWaveform || !active) return;
    const node = trackRef.current;
    if (!node) return;
    const update = (width: number) => {
      if (width <= 0) return;
      const next = waveformBarCount(width);
      setBarCount((current) => (current === next ? current : next));
    };
    update(node.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      update(width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [showWaveform, active]);

  useEffect(() => {
    if (length === 0 || !showWaveform) setHover(null);
  }, [length, showWaveform]);

  const progress = length > 0 ? Math.min(1, Math.max(0, at / length)) : 0;
  const valueText = `${formatClock(at)} of ${formatClock(length)}`;

  if (!showWaveform) {
    return (
      <div className="player-seek">
        <span className="player-time">{formatClock(at)}</span>
        <input
          type="range"
          min={0}
          max={length || 1}
          step="any"
          value={at}
          disabled={length === 0}
          aria-label={label}
          aria-valuetext={valueText}
          style={{ "--fill": `${progress * 100}%` } as CSSProperties}
          onChange={(event) => onSeek(Number(event.target.value))}
        />
        <span className="player-time">{formatClock(length)}</span>
      </div>
    );
  }

  const heights = waveform.peaks ? resamplePeaks(waveform.peaks, barCount).map(waveformBarHeight) : null;

  return (
    <div className="player-seek player-seek-waveform" data-waveform={waveform.status}>
      <span className="player-time">{formatClock(at)}</span>
      <div
        ref={trackRef}
        className="waveform-track"
        data-disabled={length === 0 || undefined}
        data-loading={waveform.status === "loading" || undefined}
        onPointerMove={(event) => {
          if (event.pointerType !== "mouse" || length === 0) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          setHover(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
        }}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => setHover(null)}
      >
        <div className="waveform-bars" aria-hidden="true">
          {Array.from({ length: barCount }, (_, index) => {
            const fill = waveformBarProgress(index, barCount, progress);
            const height = heights ? `${heights[index].toFixed(1)}%` : "22%";
            const hoverState = hover !== null ? waveformBarHover(index, barCount, progress, hover) : undefined;
            const pct = (fill * 100).toFixed(1);
            const style: CSSProperties =
              fill > 0 && fill < 1
                ? {
                    height,
                    backgroundImage: `linear-gradient(to right, var(--waveform-fill) ${pct}%, var(--waveform-empty) ${pct}%)`,
                  }
                : { height };
            return (
              <span
                key={index}
                className="waveform-bar"
                data-played={fill >= 1 || undefined}
                data-hover={hoverState}
                style={style}
              />
            );
          })}
        </div>
        {hover !== null && length > 0 && (
          <>
            <span className="waveform-cursor" style={{ left: `${(hover * 100).toFixed(2)}%` }} aria-hidden="true" />
            <span
              className="waveform-tip"
              style={{ left: `${Math.min(94, Math.max(6, hover * 100)).toFixed(2)}%` }}
              aria-hidden="true"
            >
              {formatClock(hover * length)}
            </span>
          </>
        )}
        <input
          type="range"
          className="waveform-input"
          min={0}
          max={length || 1}
          step="any"
          value={at}
          disabled={length === 0}
          aria-label={label}
          aria-valuetext={valueText}
          onChange={(event) => onSeek(Number(event.target.value))}
        />
      </div>
      <span className="player-time">{formatClock(length)}</span>
    </div>
  );
}
