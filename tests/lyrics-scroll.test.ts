import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { centeredScrollTop, LyricScrollGlide } from "../lib/lyrics-scroll";

describe("lyrics scroll", () => {
  it("centers a line within bounds and clamps at edges", () => {
    assert.equal(centeredScrollTop(500, 40, 400, 1200), 320);
    assert.equal(centeredScrollTop(20, 40, 400, 1200), 0);
    assert.equal(centeredScrollTop(1140, 40, 400, 1200), 800);
    assert.equal(centeredScrollTop(100, 40, 500, 300), 0);
  });

  it("eases in and out monotonically and lands at exact target", () => {
    const glide = new LyricScrollGlide();
    assert.equal(glide.retarget(100, 340, 0), true);
    assert.equal(glide.active(), true);

    const samples: number[] = [];
    let prev = 100;
    for (let t = 8; t <= 600; t += 8) {
      const next = glide.sample(t);
      if (next === null) break;
      assert.ok(next >= prev - 1e-6);
      prev = next;
      samples.push(next);
    }

    assert.equal(glide.active(), false);
    assert.ok(Math.abs(samples[samples.length - 1] - 340) < 1e-6);
    const firstStep = samples[0] - 100;
    const midIdx = Math.floor(samples.length / 2);
    const midStep = samples[midIdx] - samples[midIdx - 1];
    const endStep = samples[samples.length - 1] - samples[samples.length - 2];
    assert.ok(firstStep < midStep && endStep < midStep);
  });

  it("retargets smoothly mid-glide preserving forward velocity without overshooting", () => {
    const glide = new LyricScrollGlide();
    glide.retarget(0, 200, 0);
    const at160 = glide.sample(160)!;
    const at168 = glide.sample(168)!;
    const prevStep = at168 - at160;

    assert.equal(glide.retarget(at168, 460, 168), true);
    const firstAfter = glide.sample(176)!;
    assert.ok(firstAfter - at168 >= prevStep * 0.75);

    let last = firstAfter;
    for (let t = 184; t <= 1000; t += 8) {
      const next = glide.sample(t);
      if (next === null) break;
      assert.ok(next >= last - 1e-6 && next <= 460 + 1e-6);
      last = next;
    }

    assert.equal(glide.active(), false);
    assert.ok(Math.abs(last - 460) < 1e-6);
  });

  it("reverses cleanly and halts immediately on stop", () => {
    const glide = new LyricScrollGlide();
    glide.retarget(400, 100, 0);
    const mid = glide.sample(220)!;
    assert.ok(mid < 350 && mid > 100);

    // Reversing direction mid-glide moves cleanly back toward 350.
    assert.equal(glide.retarget(mid, 350, 220), true);
    let current = mid;
    for (let t = 228; t <= 1200; t += 8) {
      const next = glide.sample(t);
      if (next === null) break;
      assert.ok(next >= current - 1e-6 && next <= 350 + 1e-6);
      current = next;
    }
    assert.ok(Math.abs(current - 350) < 1e-6);

    glide.retarget(0, 200, 0);
    glide.stop();
    assert.equal(glide.active(), false);
    assert.equal(glide.sample(50), null);
  });
});
