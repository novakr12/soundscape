"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { BRIDGE_EVENTS } from "@/lib/app-bridge";
import { audioVolume, stepVolume, VOLUME_STEP } from "@/lib/volume";
import { SpeakerIcon } from "./player-icons";

const KEY = "soundscape-volume";

function saved(): { volume: number; muted: boolean } {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (value && typeof value.volume === "number" && value.volume >= 0 && value.volume <= 1) {
      return { volume: value.volume, muted: Boolean(value.muted) };
    }
  } catch {}
  return { volume: 0.8, muted: false };
}

export function VolumeBar({
  value,
  onChange,
  onToggleMute,
  sliderLabel,
  muteLabel,
  unmuteLabel,
  peekKey = 0,
}: {
  value: number;
  onChange: (value: number) => void;
  onToggleMute: () => void;
  sliderLabel: string;
  muteLabel: string;
  unmuteLabel: string;
  peekKey?: number;
}) {
  const [dragging, setDragging] = useState(false);
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flash = useCallback(() => {
    setPeek(true);
    clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(false), 900);
  }, []);

  useEffect(() => () => clearTimeout(peekTimer.current), []);

  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, [dragging]);

  useEffect(() => {
    if (peekKey > 0) flash();
  }, [peekKey, flash]);

  const percent = Math.round(value * 100);
  const muted = value === 0;
  return (
    <div className="volume" data-active={dragging || peek || undefined}>
      <button
        type="button"
        className="icon-button"
        onClick={() => {
          flash();
          onToggleMute();
        }}
        aria-label={muted ? unmuteLabel : muteLabel}
        aria-pressed={muted}
        title={muted ? "Unmute (M)" : "Mute (M)"}
      >
        <SpeakerIcon level={value} />
      </button>
      <span className="volume-slider">
        <input
          type="range"
          min={0}
          max={1}
          step={VOLUME_STEP}
          value={value}
          aria-label={sliderLabel}
          aria-valuetext={`${percent}%`}
          style={{ "--fill": `${percent}%` } as React.CSSProperties}
          onPointerDown={() => setDragging(true)}
          onChange={(event) => {
            flash();
            onChange(Number(event.target.value));
          }}
        />
        <span className="volume-value" aria-hidden="true">
          {percent}%
        </span>
      </span>
    </div>
  );
}

export type VolumeControlState = {
  value: number;
  onChange: (value: number) => void;
  onToggleMute: () => void;
  peekKey: number;
  syncVolume: () => void;
};

export function useVolumeControl(
  audio: RefObject<HTMLAudioElement | null>,
  level: number,
  fadeGainRef?: RefObject<number>,
  activeElement?: HTMLAudioElement | null,
): VolumeControlState {
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [peekKey, setPeekKey] = useState(0);
  const stateRef = useRef({ volume, muted });
  stateRef.current = { volume, muted };
  const levelRef = useRef(level);
  levelRef.current = level;

  const syncVolume = useCallback(() => {
    const element = audio.current;
    if (!element) return;
    const gain = levelRef.current * (fadeGainRef?.current ?? 1);
    element.volume = audioVolume(stateRef.current.volume, gain);
    element.muted = stateRef.current.muted;
  }, [audio, fadeGainRef]);

  const toggleMute = useCallback(() => {
    const current = stateRef.current;
    if (current.muted || current.volume === 0) {
      setMuted(false);
      if (current.volume === 0) setVolume(0.5);
    } else {
      setMuted(true);
    }
    setPeekKey((n) => n + 1);
  }, []);

  useEffect(() => {
    const value = saved();
    setVolume(value.volume);
    setMuted(value.muted);
    setReady(true);
  }, []);

  useEffect(() => {
    const change = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail;
      if (typeof value !== "number" || value < 0 || value > 1) return;
      setVolume(value);
      setMuted(false);
    };
    const mute = () => toggleMute();
    const step = (event: Event) => {
      const delta = (event as CustomEvent<unknown>).detail;
      if (typeof delta !== "number" || !Number.isFinite(delta)) return;
      const base = stateRef.current.muted ? 0 : stateRef.current.volume;
      setVolume(stepVolume(base, delta));
      setMuted(false);
      setPeekKey((n) => n + 1);
    };
    window.addEventListener(BRIDGE_EVENTS.setVolume, change);
    window.addEventListener(BRIDGE_EVENTS.toggleMute, mute);
    window.addEventListener(BRIDGE_EVENTS.stepVolume, step);
    return () => {
      window.removeEventListener(BRIDGE_EVENTS.setVolume, change);
      window.removeEventListener(BRIDGE_EVENTS.toggleMute, mute);
      window.removeEventListener(BRIDGE_EVENTS.stepVolume, step);
    };
  }, [toggleMute]);

  useEffect(() => {
    const element = activeElement ?? audio.current;
    if (!element || !ready) return;
    const follow = () => {
      if (element.dataset.fading === "1") return;
      setMuted(element.muted);
    };
    element.addEventListener("volumechange", follow);
    return () => element.removeEventListener("volumechange", follow);
  }, [audio, activeElement, ready]);

  useEffect(() => {
    if (!ready) return;
    const element = activeElement ?? audio.current;
    if (element) {
      const gain = level * (fadeGainRef?.current ?? 1);
      element.volume = audioVolume(volume, gain);
      element.muted = muted;
    }
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ volume, muted }));
    } catch {}
  }, [audio, activeElement, volume, muted, level, fadeGainRef, ready]);

  const onChange = useCallback((next: number) => {
    setVolume(next);
    setMuted(false);
  }, []);

  return {
    value: muted ? 0 : volume,
    onChange,
    onToggleMute: toggleMute,
    peekKey,
    syncVolume,
  };
}

export default function VolumeControl({ audio, level }: { audio: RefObject<HTMLAudioElement | null>; level: number }) {
  const control = useVolumeControl(audio, level);
  return (
    <VolumeBar
      value={control.value}
      onChange={control.onChange}
      onToggleMute={control.onToggleMute}
      sliderLabel="Volume"
      muteLabel="Mute"
      unmuteLabel="Unmute"
      peekKey={control.peekKey}
    />
  );
}
