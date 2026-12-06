import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VISUALIZER_BAR_CHOICES, VISUALIZER_BOUNCES } from "../lib/player-options";
import {
  bandEdges,
  barTransform,
  canTapAudio,
  glide,
  REST,
  SPECTRUM_BINS,
  shapeSpectrum,
  WEB_SPECTRUM_BINS,
} from "../lib/visualizer";

describe("visualizer", () => {
  it("covers active frequency bins cleanly for each band choice", () => {
    for (const bins of [SPECTRUM_BINS, WEB_SPECTRUM_BINS]) {
      for (const count of VISUALIZER_BAR_CHOICES) {
        const edges = bandEdges(count, bins);
        assert.equal(edges.length, count + 1);
        assert.equal(edges[0], bins >= 256 ? 1 : 0);
        assert.ok((edges.at(-1) ?? 0) <= bins && (edges.at(-1) ?? 0) >= count);
        for (let i = 1; i < edges.length; i++) assert.ok(edges[i] > edges[i - 1], `${bins}/${count} bands: ${edges}`);
      }
    }
  });

  it("rests in silence and raises only the band that is heard", () => {
    const bins = new Uint8Array(SPECTRUM_BINS);
    assert.deepEqual(shapeSpectrum(bins, [], 8, "lively"), Array(8).fill(REST));
    bins.fill(255, 0, bandEdges(8)[1]);
    const bars = shapeSpectrum(bins, [], 8, "lively");
    assert.ok(bars[0] > 0.85);
    assert.deepEqual(bars.slice(1), Array(7).fill(REST));
  });

  it("jumps higher and falls faster the bouncier it is", () => {
    const some = new Uint8Array(SPECTRUM_BINS).fill(120);
    const silent = new Uint8Array(SPECTRUM_BINS);
    const rises = VISUALIZER_BOUNCES.map((bounce) => shapeSpectrum(some, [], 6, bounce)[2]);
    const falls = VISUALIZER_BOUNCES.map((bounce) => shapeSpectrum(silent, Array(6).fill(1), 6, bounce)[2]);
    assert.deepEqual(
      rises,
      [...new Set(rises)].sort((a, b) => a - b),
    );
    assert.deepEqual(
      falls,
      [...new Set(falls)].sort((a, b) => b - a),
    );
  });

  it("leaves headroom above loud bass", () => {
    const loud = new Uint8Array(SPECTRUM_BINS);
    loud.fill(225, 0, bandEdges(8)[1]);
    for (const bounce of VISUALIZER_BOUNCES) assert.ok(shapeSpectrum(loud, [], 8, bounce)[0] < 0.97, bounce);
  });

  it("separates frequency peaks from valleys and punches sudden transients", () => {
    const edges = bandEdges(8, WEB_SPECTRUM_BINS);
    const mix = new Uint8Array(WEB_SPECTRUM_BINS).fill(70);
    mix.fill(195, edges[2], edges[3]);
    mix.fill(110, edges[3], edges[4]);
    mix.fill(190, edges[4], edges[5]);

    const gentleMix = shapeSpectrum(mix, [], 8, "gentle");
    const extremeMix = shapeSpectrum(mix, [], 8, "extreme");
    assert.ok(extremeMix[2] > extremeMix[3]);
    assert.ok(extremeMix[4] > extremeMix[3]);
    assert.ok(extremeMix[2] - extremeMix[3] > gentleMix[2] - gentleMix[3]);

    const hit = new Uint8Array(WEB_SPECTRUM_BINS);
    hit.fill(120, edges[4], edges[5]);
    const steady = shapeSpectrum(hit, [], 8, "extreme")[4];
    const punched = shapeSpectrum(hit, Array(8).fill(REST), 8, "extreme")[4];
    assert.ok(steady > REST && steady < 1);
    assert.ok(punched > steady);
  });

  it("glides toward the levels, rising faster than it falls, and settles", () => {
    const up = [REST];
    assert.equal(glide(up, [1], 16), true);
    const down = [1];
    glide(down, [REST], 16);
    assert.ok(up[0] - REST > 1 - down[0]);

    const gentleMove = [REST];
    const extremeMove = [REST];
    glide(gentleMove, [1], 10, "gentle");
    glide(extremeMove, [1], 10, "extreme");
    assert.ok(extremeMove[0] > gentleMove[0]);

    const settled = [0.5];
    for (let i = 0; i < 60 && glide(settled, [0.8], 8); i++);
    assert.deepEqual(settled, [0.8]);
    assert.equal(glide(settled, [0.8], 8), false);
  });

  it("moves dots, stretches the others and never passes on a bad number", () => {
    assert.equal(barTransform("bars", 0.5), "scaleY(0.5)");
    assert.equal(barTransform("wave", 4), "scaleY(1)");
    assert.match(barTransform("dots", 1), /^translateY\(-11\.9px\)/);
    assert.match(barTransform("dots", 1, 24), /^translateY\(-20\.4px\)/);
    assert.equal(barTransform("bars", Number.NaN), `scaleY(${REST})`);
  });

  it("detects audio tapping support via captureStream or createMediaElementSource", () => {
    const withCaptureStream = { captureStream() {} };
    const withElementSource = { prototype: { createMediaElementSource() {} } };
    const withoutElementSource = { prototype: {} };
    const chromeUa = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";
    const servoUa = "Mozilla/5.0 (X11; Linux x86_64) Servo/0.8";

    assert.equal(canTapAudio(withCaptureStream, withoutElementSource, chromeUa), true);
    assert.equal(canTapAudio(withCaptureStream, withoutElementSource, servoUa), true);
    assert.equal(canTapAudio({}, withElementSource, chromeUa), true);
    assert.equal(canTapAudio(undefined, withElementSource, chromeUa), true);
    assert.equal(canTapAudio({}, withElementSource, servoUa), false);
    assert.equal(canTapAudio(undefined, withElementSource, servoUa), false);
    assert.equal(canTapAudio({}, withoutElementSource, chromeUa), false);
    assert.equal(canTapAudio(withCaptureStream, undefined, chromeUa), false);
  });
});
