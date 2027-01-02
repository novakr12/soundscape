import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { durationMsOf, isValidListen, pickArtistName, validDurationMs } from "../lib/imports";
import { nextMaxTs } from "../lib/listenbrainz";

describe("duration validation", () => {
  it("accepts positive durations within Postgres 32-bit int bounds", () => {
    assert.equal(validDurationMs(1), 1);
    assert.equal(validDurationMs(210_400.6), 210_401);
    assert.equal(validDurationMs(2_147_483_647), 2_147_483_647);
    assert.equal(durationMsOf({ duration_ms: 185_000 }), 185_000);
    assert.equal(durationMsOf({ duration: 185 }), 185_000);
  });

  it("rejects zero, negative, non-finite, and overflowing durations", () => {
    for (const bad of [0, -100, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, 9_999_999_999_999, "nope"]) {
      assert.equal(validDurationMs(bad), undefined, String(bad));
    }
    assert.equal(durationMsOf({ duration_ms: 9_999_999_999_999 }), undefined);
    assert.equal(durationMsOf({ duration: 3_000_000 }), undefined);
    assert.equal(durationMsOf({ duration_ms: -5, duration: 120 }), 120_000);
  });
});

describe("pickArtistName", () => {
  it("keeps the solo artist name when a collaboration listen maps to the same artist id", () => {
    assert.equal(pickArtistName("drake", "Drake & Rihanna", "Drake"), "Drake");
    assert.equal(pickArtistName("drake", "Drake & Rihanna"), "Drake");
    assert.equal(pickArtistName("drake", "Drake", "Drake & Rihanna"), "Drake");
    assert.equal(pickArtistName("band", "Bnad"), "Bnad");
  });
});

describe("isValidListen", () => {
  it("accepts complete past listens and rejects empty or far-future ones", () => {
    const now = new Date("2026-11-15T12:00:00.000Z");
    assert.equal(isValidListen({ artist: "Band", title: "Song", playedAt: now }, now), true);
    assert.equal(isValidListen({ artist: " ", title: "Song", playedAt: now }, now), false);
    assert.equal(isValidListen({ artist: "Band", title: "", playedAt: now }, now), false);
    assert.equal(isValidListen({ artist: "Band", title: "Song", playedAt: new Date("invalid") }, now), false);
    assert.equal(
      isValidListen({ artist: "Band", title: "Song", playedAt: new Date(now.getTime() + 10 * 60_000) }, now),
      false,
    );
  });
});

describe("nextMaxTs", () => {
  it("steps to oldest + 1 across normal pages and steps past a saturated second without looping", () => {
    assert.equal(nextMaxTs([{ listened_at: 2000 }, { listened_at: 1000 }]), 1001);
    assert.equal(nextMaxTs([{ listened_at: 1000 }, { listened_at: 1000 }], 1001), 1000);
    assert.equal(nextMaxTs([{ listened_at: 1000 }, { listened_at: 1000 }]), 1000);
    assert.equal(nextMaxTs([]), undefined);
  });
});
