"use client";

import { useEffect, useState } from "react";
import { ACCENT_PRESETS } from "@/lib/accent";
import { nativePort, watchNativeBridge } from "@/lib/app-bridge";
import { DEFAULT_OPTIONS, type PlayerOptions, saveOptions, watchOptions } from "@/lib/player-options";

export default function AccentSettings() {
  const [options, setOptions] = useState<PlayerOptions>(DEFAULT_OPTIONS);

  const [inApp, setInApp] = useState(false);

  useEffect(() => watchOptions(setOptions), []);
  useEffect(
    () => watchNativeBridge(() => setInApp(nativePort(window as Window & { soundscapeNative?: unknown }) !== null)),
    [],
  );

  function change(next: Partial<PlayerOptions>) {
    const updated = { ...options, ...next };
    setOptions(updated);
    saveOptions(updated);
  }

  return (
    <>
      <div className="accent-choices" role="radiogroup" aria-label="Accent color">
        {ACCENT_PRESETS.map((preset) => (
          <button
            key={preset.color}
            type="button"
            role="radio"
            aria-checked={options.accent === preset.color}
            aria-label={preset.name}
            title={preset.name}
            className="accent-swatch"
            style={{ background: preset.color }}
            onClick={() => change({ accent: preset.color })}
          />
        ))}
        <label className="accent-custom">
          <input
            type="color"
            value={options.accent}
            onChange={(event) => change({ accent: event.target.value.toLowerCase() })}
          />{" "}
          Custom
        </label>
      </div>
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.accentFromCover}
          onChange={(event) => change({ accentFromCover: event.target.checked })}
        />{" "}
        Match album cover color
      </label>
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={options.accentTheme}
          onChange={(event) => change({ accentTheme: event.target.checked })}
        />{" "}
        Tint theme to accent
      </label>
      {inApp && (
        <label className="app-toggle">
          <input
            type="checkbox"
            checked={options.accentIcon}
            onChange={(event) => change({ accentIcon: event.target.checked })}
          />{" "}
          Color the app icon too
        </label>
      )}
    </>
  );
}
