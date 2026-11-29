import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MARQUEE_PAUSE_MS, MARQUEE_SPEED_PX_PER_S, marqueeState } from "../lib/marquee";

describe("marqueeState", () => {
  it("stays stationary at offset 0 when text fits or overflow is invalid", () => {
    for (const overflow of [0, 0.5, 1, -12, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(marqueeState(3500, overflow), {
        offset: 0,
        phase: "pause-start",
        pauseRemainingMs: null,
      });
    }
  });

  it("pauses at the front, scrolls forward, pauses at the back, and scrolls back", () => {
    const overflow = MARQUEE_SPEED_PX_PER_S * 5; // 140px => 5000ms travel each way, 14000ms cycle
    const travelMs = 5000;

    assert.deepEqual(marqueeState(0, overflow), {
      offset: 0,
      phase: "pause-start",
      pauseRemainingMs: MARQUEE_PAUSE_MS,
    });
    assert.deepEqual(marqueeState(500, overflow), {
      offset: 0,
      phase: "pause-start",
      pauseRemainingMs: MARQUEE_PAUSE_MS - 500,
    });

    assert.deepEqual(marqueeState(MARQUEE_PAUSE_MS, overflow), {
      offset: 0,
      phase: "forward",
      pauseRemainingMs: null,
    });
    assert.deepEqual(marqueeState(MARQUEE_PAUSE_MS + travelMs / 2, overflow), {
      offset: overflow / 2,
      phase: "forward",
      pauseRemainingMs: null,
    });

    const endPauseStart = MARQUEE_PAUSE_MS + travelMs;
    assert.deepEqual(marqueeState(endPauseStart, overflow), {
      offset: overflow,
      phase: "pause-end",
      pauseRemainingMs: MARQUEE_PAUSE_MS,
    });
    assert.deepEqual(marqueeState(endPauseStart + 1250, overflow), {
      offset: overflow,
      phase: "pause-end",
      pauseRemainingMs: MARQUEE_PAUSE_MS - 1250,
    });

    const backStart = endPauseStart + MARQUEE_PAUSE_MS;
    assert.deepEqual(marqueeState(backStart, overflow), {
      offset: overflow,
      phase: "backward",
      pauseRemainingMs: null,
    });
    assert.deepEqual(marqueeState(backStart + travelMs / 2, overflow), {
      offset: overflow / 2,
      phase: "backward",
      pauseRemainingMs: null,
    });
  });

  it("wraps across multiple cycles and negative elapsed times", () => {
    const overflow = MARQUEE_SPEED_PX_PER_S * 5;
    const cycleMs = MARQUEE_PAUSE_MS * 2 + 10000;

    assert.deepEqual(marqueeState(cycleMs, overflow), {
      offset: 0,
      phase: "pause-start",
      pauseRemainingMs: MARQUEE_PAUSE_MS,
    });
    assert.deepEqual(marqueeState(cycleMs * 3 + MARQUEE_PAUSE_MS + 2500, overflow), {
      offset: overflow / 2,
      phase: "forward",
      pauseRemainingMs: null,
    });
    assert.deepEqual(marqueeState(-2500, overflow), {
      offset: overflow / 2,
      phase: "backward",
      pauseRemainingMs: null,
    });
  });
});
