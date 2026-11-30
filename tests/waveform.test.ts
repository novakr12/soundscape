import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readOptions } from "../lib/player-options";
import {
  extractPeaks,
  readPeaks,
  resamplePeaks,
  WAVEFORM_BARS,
  WAVEFORM_MAX_PEAK,
  WAVEFORM_MIN_BAR,
  waveformBarCount,
  waveformBarHeight,
  waveformBarHover,
  waveformBarProgress,
} from "../lib/waveform";

describe("waveform seekbar helpers", () => {
  it("extracts normalized integer peaks and handles silence or empty buffers", () => {
    assert.deepEqual(extractPeaks([]), []);
    assert.deepEqual(extractPeaks([new Float32Array(0)]), []);
    assert.deepEqual(extractPeaks([new Float32Array(120)], 0), []);
    assert.deepEqual(extractPeaks([new Float32Array(2048)], 24), new Array(24).fill(0));

    const tone = new Float32Array(48_000);
    for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000);
    const tonePeaks = extractPeaks([tone]);
    assert.equal(tonePeaks.length, WAVEFORM_BARS);
    assert.ok(tonePeaks.every((peak) => Number.isInteger(peak) && peak > 0 && peak <= WAVEFORM_MAX_PEAK));
  });

  it("distinguishes dynamic song sections, stereo channels, and strided long buffers", () => {
    const samples = 240_000;
    const left = new Float32Array(samples);
    const right = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      if (i >= 40_000 && i < 120_000) {
        left[i] = 0.15 * Math.sin(i * 0.1);
      } else if (i >= 120_000 && i < 200_000) {
        right[i] = 0.9 * Math.sin(i * 0.1);
      }
    }

    const peaks = extractPeaks([left, right], 12);
    assert.equal(peaks.length, 12);
    assert.equal(peaks[0], 0);
    assert.equal(peaks[11], 0);
    assert.ok(peaks[3] > 0 && peaks[3] < peaks[7]);
    assert.ok(peaks[7] >= 80);
  });

  it("resamples peaks up and down while preserving bounds", () => {
    assert.deepEqual(resamplePeaks([], 10), []);
    assert.deepEqual(resamplePeaks([10, 20], 0), []);
    assert.deepEqual(resamplePeaks([-5, 42.6, 150], 3), [0, 43, 100]);
    assert.deepEqual(resamplePeaks([42], 4), [42, 42, 42, 42]);

    const up = resamplePeaks([0, 100], 5);
    assert.deepEqual(up, [0, 25, 50, 75, 100]);

    const down = resamplePeaks([10, 100, 10, 20], 2);
    assert.deepEqual(down, [82, 18]);
  });

  it("validates stored peak payloads strictly", () => {
    const valid = Array.from({ length: WAVEFORM_BARS }, (_, i) => (i % 100) + 0.4);
    const parsed = readPeaks(valid);
    assert.ok(parsed);
    assert.equal(parsed.length, WAVEFORM_BARS);
    assert.equal(parsed[1], 1);

    assert.equal(readPeaks(null), null);
    assert.equal(readPeaks(valid.slice(0, WAVEFORM_BARS - 1)), null);
    assert.equal(readPeaks([...valid, 10]), null);
    assert.equal(readPeaks([-1, ...valid.slice(1)]), null);
    assert.equal(readPeaks([101, ...valid.slice(1)]), null);
    assert.equal(readPeaks([Number.NaN, ...valid.slice(1)]), null);
    assert.equal(readPeaks([Number.POSITIVE_INFINITY, ...valid.slice(1)]), null);
    assert.equal(readPeaks(["10", ...valid.slice(1)]), null);
  });

  it("computes bar counts, heights, progress fill, and hover states", () => {
    assert.equal(waveformBarHeight(-5), WAVEFORM_MIN_BAR);
    assert.equal(waveformBarHeight(0), WAVEFORM_MIN_BAR);
    assert.equal(waveformBarHeight(50), 54);
    assert.equal(waveformBarHeight(100), 100);
    assert.equal(waveformBarHeight(150), 100);
    assert.equal(waveformBarHeight(Number.NaN), WAVEFORM_MIN_BAR);

    assert.equal(waveformBarCount(0), 72);
    assert.equal(waveformBarCount(Number.NaN), 72);
    assert.equal(waveformBarCount(100), 32);
    assert.equal(waveformBarCount(300), 60);
    assert.equal(waveformBarCount(900), WAVEFORM_BARS);

    assert.equal(waveformBarProgress(0, 4, 0.375), 1);
    assert.equal(waveformBarProgress(1, 4, 0.375), 0.5);
    assert.equal(waveformBarProgress(2, 4, 0.375), 0);

    assert.equal(waveformBarHover(2, 4, 0.25, 0.75), "ahead");
    assert.equal(waveformBarHover(0, 4, 0.25, 0.75), undefined);
    assert.equal(waveformBarHover(1, 4, 0.75, 0.25), "behind");
    assert.equal(waveformBarHover(3, 4, 0.75, 0.25), undefined);
    assert.equal(waveformBarHover(1, 4, 0.5, Number.NaN), undefined);
  });

  it("defaults waveform to enabled and persists boolean overrides", () => {
    assert.equal(readOptions(null).waveform, true);
    assert.equal(readOptions({ waveform: false }).waveform, false);
    assert.equal(readOptions({ waveform: true }).waveform, true);
    assert.equal(readOptions({ waveform: "no" }).waveform, true);
  });
});
