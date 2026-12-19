import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupOnThisDayRows } from "../lib/stats";

describe("groupOnThisDayRows", () => {
  it("returns an empty array when there are no plays", () => {
    assert.deepEqual(groupOnThisDayRows([]), []);
  });

  it("groups by year descending, sums all plays, and keeps top songs with deterministic tie-breaking", () => {
    const result = groupOnThisDayRows([
      { year: 2023, trackId: "t1", title: "Zeta", artist: "A", plays: 2 },
      { year: 2025, trackId: "t2", title: "Beta", artist: "B", plays: 4 },
      { year: 2025, trackId: "t3", title: "Alpha", artist: "C", plays: 4 },
      { year: 2025, trackId: "t4", title: "Gamma", artist: "D", plays: 5 },
      { year: 2025, trackId: "t5", title: "Delta", artist: "E", plays: 1 },
    ]);

    assert.equal(result.length, 2);
    assert.equal(result[0].year, 2025);
    assert.equal(result[0].plays, 14);
    assert.deepEqual(
      result[0].topSongs.map((s) => s.title),
      ["Gamma", "Alpha", "Beta"],
    );
    assert.equal(result[1].year, 2023);
    assert.equal(result[1].plays, 2);
    assert.deepEqual(
      result[1].topSongs.map((s) => s.title),
      ["Zeta"],
    );
  });
});
