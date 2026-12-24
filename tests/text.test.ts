import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plural, songClock } from "../lib/text";

describe("text", () => {
  it("counts things in words", () => {
    assert.equal(plural(1, "play"), "1 play");
    assert.equal(plural(1234, "play"), "1,234 plays");
    assert.equal(plural(2, "entry", "entries"), "2 entries");
  });

  it("writes a song's length, with hours for long ones", () => {
    assert.equal(songClock(0), "0:00");
    assert.equal(songClock(65.9), "1:05");
    assert.equal(songClock(3725), "1:02:05");
    assert.equal(songClock(Number.NaN), "0:00");
    assert.equal(songClock(-1), "0:00");
  });
});
