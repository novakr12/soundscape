"use client";

import { useEffect, useState } from "react";
import { nativePort, watchNativeBridge } from "@/lib/app-bridge";
import { deviceKind } from "@/lib/devices";
import {
  CROSSFADE_CHOICES,
  DEFAULT_OPTIONS,
  type PlayerOptions,
  saveOptions,
  VISUALIZER_BAR_CHOICES,
  type VisualizerBarCount,
  type VisualizerBounce,
  type VisualizerStyle,
  watchOptions,
} from "@/lib/player-options";
import { canTapAudio } from "@/lib/visualizer";
import EqualizerSettings from "./equalizer-settings";

export default function PlayerSettings() {
  const [options, setOptions] = useState<PlayerOptions>(DEFAULT_OPTIONS);

  const [readable, setReadable] = useState(true);
  const [inDesktop, setInDesktop] = useState(false);
  const [playsNatively, setPlaysNatively] = useState(false);

  useEffect(() => watchOptions(setOptions), []);
  useEffect(
    () =>
      watchNativeBridge(() => {
        setReadable(nativePort(window) !== null || canTapAudio());
        setPlaysNatively(
          nativePort(window) !== null &&
            deviceKind(window as Window & { soundscapeDesktop?: unknown }, navigator.userAgent) === "android",
        );
        setInDesktop(Boolean((window as Window & { soundscapeDesktop?: unknown }).soundscapeDesktop));
      }),
    [],
  );

  function change(next: Partial<PlayerOptions>) {
    const updated = { ...options, ...next };
    setOptions(updated);
    saveOptions(updated);
  }

  return (
    <>
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.levelling}
          onChange={(event) => change({ levelling: event.target.checked })}
        />{" "}
        Level the volume between songs
      </label>
      {!playsNatively && (
        <label className="setting-select">
          <span>Crossfade between songs</span>
          <select value={options.crossfade} onChange={(event) => change({ crossfade: Number(event.target.value) })}>
            {CROSSFADE_CHOICES.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds === 0 ? "Off" : `${seconds} seconds`}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.autoplay}
          onChange={(event) => change({ autoplay: event.target.checked })}
        />{" "}
        Keep playing similar music
      </label>
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.waveform}
          onChange={(event) => change({ waveform: event.target.checked })}
        />{" "}
        Waveform seekbar
      </label>
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.visualizer}
          onChange={(event) => change({ visualizer: event.target.checked })}
        />{" "}
        Show audio visualizer
      </label>
      {options.visualizer && !readable && (
        <p className="muted" role="note">
          {inDesktop
            ? "Enable the built-in audio player and connect this app to use the visualizer."
            : "Visualizer is unavailable in this browser."}
        </p>
      )}
      {options.visualizer && (
        <div className="setting-sub">
          <label className="setting-select">
            <span>Visualizer style</span>
            <select
              value={options.visualizerStyle}
              onChange={(event) => change({ visualizerStyle: event.target.value as VisualizerStyle })}
            >
              <option value="bars">Bars</option>
              <option value="wave">Wave (mirrored)</option>
              <option value="dots">Dots</option>
            </select>
          </label>
          <label className="setting-select">
            <span>Visualizer bounciness</span>
            <select
              value={options.visualizerBounce}
              onChange={(event) => change({ visualizerBounce: event.target.value as VisualizerBounce })}
            >
              <option value="gentle">Gentle</option>
              <option value="normal">Normal</option>
              <option value="lively">Lively</option>
              <option value="extreme">Extreme</option>
            </select>
          </label>
          <label className="setting-select">
            <span>Visualizer bands</span>
            <select
              value={options.visualizerBars}
              onChange={(event) => change({ visualizerBars: Number(event.target.value) as VisualizerBarCount })}
            >
              {VISUALIZER_BAR_CHOICES.map((count) => (
                <option key={count} value={count}>
                  {count} bands
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <EqualizerSettings equalizer={options.equalizer} onChange={(equalizer) => change({ equalizer })} />
    </>
  );
}
