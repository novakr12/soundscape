"use client";

import { type CSSProperties, useEffect, useState } from "react";
import { watchNativeBridge } from "@/lib/app-bridge";
import {
  type CustomEqPreset,
  clampBandGain,
  deleteCustomEqPreset,
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  EQ_PRESETS,
  EQ_STEP_DB,
  type EqBands,
  type EqualizerOptions,
  eqCurvePoints,
  FLAT_BANDS,
  formatDb,
  loadCustomEqPresets,
  MAX_CUSTOM_EQ_PRESETS,
  MAX_EQ_PRESET_NAME,
  presetForBands,
  saveCustomEqPreset,
  storeCustomEqPresets,
} from "@/lib/equalizer";

export default function EqualizerSettings({
  equalizer,
  onChange,
}: {
  equalizer: EqualizerOptions;
  onChange: (next: EqualizerOptions) => void;
}) {
  const [nativeEq, setNativeEq] = useState(false);
  const [customPresets, setCustomPresets] = useState<CustomEqPreset[]>([]);
  const [presetName, setPresetName] = useState("");
  const [presetError, setPresetError] = useState<string | null>(null);

  useEffect(() => {
    setCustomPresets(loadCustomEqPresets());
  }, []);

  useEffect(
    () =>
      watchNativeBridge(() =>
        setNativeEq(Boolean((window as Window & { soundscapeNativeEq?: boolean }).soundscapeNativeEq)),
      ),
    [],
  );

  const activePreset = presetForBands(equalizer.bands, customPresets);
  const activeCustomName = activePreset.startsWith("custom:") ? activePreset.slice("custom:".length) : null;
  const curvePoints = eqCurvePoints(equalizer.bands);

  function setBand(index: number, raw: number) {
    const nextBands = [...equalizer.bands] as EqBands;
    nextBands[index] = clampBandGain(raw);
    onChange({ ...equalizer, bands: nextBands });
  }

  function applyPreset(id: string) {
    if (id.startsWith("custom:")) {
      const targetName = id.slice("custom:".length);
      const saved = customPresets.find((candidate) => candidate.name === targetName);
      if (!saved) return;
      onChange({ ...equalizer, bands: [...saved.bands] as EqBands });
      return;
    }
    const preset = EQ_PRESETS.find((candidate) => candidate.id === id);
    if (!preset) return;
    onChange({ ...equalizer, bands: [...preset.bands] as EqBands });
  }

  function savePreset() {
    const trimmed = presetName.trim().slice(0, MAX_EQ_PRESET_NAME);
    if (!trimmed) return;
    const exists = customPresets.some((preset) => preset.name.toLowerCase() === trimmed.toLowerCase());
    if (!exists && customPresets.length >= MAX_CUSTOM_EQ_PRESETS) {
      setPresetError(`You can save up to ${MAX_CUSTOM_EQ_PRESETS} presets. Delete one before saving a new one.`);
      return;
    }
    const next = saveCustomEqPreset(customPresets, trimmed, equalizer.bands);
    setCustomPresets(next);
    storeCustomEqPresets(next);
    setPresetName("");
    setPresetError(null);
  }

  function deleteActivePreset() {
    if (!activeCustomName) return;
    const next = deleteCustomEqPreset(customPresets, activeCustomName);
    setCustomPresets(next);
    storeCustomEqPresets(next);
    setPresetError(null);
  }

  function resetFlat() {
    onChange({ ...equalizer, bands: [...FLAT_BANDS] as EqBands });
  }

  return (
    <div className="eq-section">
      <label className="app-toggle">
        <input
          type="checkbox"
          checked={equalizer.enabled}
          onChange={(event) => onChange({ ...equalizer, enabled: event.target.checked })}
        />{" "}
        Enable 10-band equalizer
      </label>
      {!nativeEq && (
        <p className="muted" role="note">
          Applies in the desktop and Android apps.
        </p>
      )}
      {equalizer.enabled && (
        <div className="eq-panel">
          <div className="eq-toolbar">
            <label>
              Preset{" "}
              <select
                aria-label="Equalizer preset"
                value={activePreset}
                onChange={(event) => applyPreset(event.target.value)}
              >
                <optgroup label="Built-in">
                  {EQ_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </optgroup>
                {customPresets.length > 0 && (
                  <optgroup label="Saved">
                    {customPresets.map((preset) => (
                      <option key={`custom:${preset.name}`} value={`custom:${preset.name}`}>
                        {preset.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {activePreset === "custom" && (
                  <option value="custom" disabled>
                    Custom
                  </option>
                )}
              </select>
            </label>
            <div className="eq-toolbar-actions">
              {activeCustomName && (
                <button type="button" className="secondary" onClick={deleteActivePreset}>
                  Delete
                </button>
              )}
              <button type="button" className="secondary" disabled={activePreset === "flat"} onClick={resetFlat}>
                Reset
              </button>
            </div>
          </div>
          <div className="eq-save-row">
            <input
              type="text"
              maxLength={MAX_EQ_PRESET_NAME}
              placeholder="Save preset as…"
              aria-label="Equalizer preset name"
              value={presetName}
              onChange={(event) => {
                setPresetName(event.target.value);
                if (presetError) setPresetError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  savePreset();
                }
              }}
            />
            <button type="button" className="secondary" disabled={!presetName.trim()} onClick={savePreset}>
              Save preset
            </button>
          </div>
          {presetError && <p className="error">{presetError}</p>}
          <svg className="eq-curve" viewBox="0 0 200 44" aria-hidden="true" preserveAspectRatio="none">
            <line x1="5" y1="22" x2="195" y2="22" className="eq-zero-line" />
            <polygon points={`5,22 ${curvePoints} 195,22`} className="eq-curve-fill" />
            <polyline points={curvePoints} className="eq-curve-line" />
          </svg>
          <div className="eq-rack" role="group" aria-label="Frequency bands">
            {EQ_BANDS.map((band, index) => {
              const gain = equalizer.bands[index] ?? 0;
              const pct = ((gain - EQ_MIN_DB) / (EQ_MAX_DB - EQ_MIN_DB)) * 100;
              const lo = gain >= 0 ? 50 : pct;
              const hi = gain >= 0 ? pct : 50;
              return (
                <div key={band.hz} className="eq-band">
                  <span className="eq-freq">{band.label}</span>
                  <div className="eq-slider-wrap">
                    <span className="eq-center-tick" aria-hidden="true" />
                    <input
                      type="range"
                      min={EQ_MIN_DB}
                      max={EQ_MAX_DB}
                      step={EQ_STEP_DB}
                      value={gain}
                      aria-label={`${band.label} equalizer band`}
                      aria-valuetext={formatDb(gain)}
                      style={{ "--fill": `${pct}%`, "--eq-lo": `${lo}%`, "--eq-hi": `${hi}%` } as CSSProperties}
                      onChange={(event) => setBand(index, Number(event.target.value))}
                    />
                  </div>
                  <button
                    type="button"
                    className="eq-gain"
                    title="Reset band to 0 dB"
                    aria-label={`Reset ${band.label} band to 0 dB`}
                    disabled={gain === 0}
                    onClick={() => setBand(index, 0)}
                  >
                    {formatDb(gain)}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
