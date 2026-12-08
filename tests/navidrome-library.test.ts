import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { byDiscAndTrack, dedupeAlbumCards, extractPlaylistId, parseTrackNumber } from "../lib/navidrome-library";

describe("parseTrackNumber", () => {
  it("extracts positive integers from numbers and numeric or slash strings", () => {
    assert.equal(parseTrackNumber(3), 3);
    assert.equal(parseTrackNumber(3.9), 3);
    assert.equal(parseTrackNumber("03"), 3);
    assert.equal(parseTrackNumber("4/12"), 4);
    assert.equal(parseTrackNumber(0), undefined);
    assert.equal(parseTrackNumber("0"), undefined);
    assert.equal(parseTrackNumber("abc"), undefined);
    assert.equal(parseTrackNumber(undefined), undefined);
  });
});

describe("dedupeAlbumCards", () => {
  it("flattens batches in order and drops duplicate album ids", () => {
    const result = dedupeAlbumCards([
      [
        { id: "a1", name: "First", artist: "Artist 1" },
        { id: "a2", name: "Second", artist: "Artist 2" },
      ],
      [
        { id: "a2", name: "Second", artist: "Artist 2" },
        { id: "a3", name: "Third", artist: "Artist 3", coverArt: "c3" },
      ],
    ]);
    assert.deepEqual(
      result.map((album) => album.id),
      ["a1", "a2", "a3"],
    );
    assert.equal(result[2]?.coverArt, "c3");
  });
});

describe("byDiscAndTrack", () => {
  it("orders multi-disc albums by disc then track and pushes untagged tracks after numbered ones", () => {
    const unordered = [
      { title: "Bonus Untagged", disc: 1 },
      { title: "Disc 2 Opener", disc: 2, track: 1 },
      { title: "Track Ten", disc: 1, track: 10 },
      { title: "Track Two", disc: 1, track: 2 },
      { title: "Alpha Untagged", disc: 1 },
      { title: "Track One", disc: 1, track: 1 },
    ];
    assert.deepEqual(
      unordered.sort(byDiscAndTrack).map((song) => song.title),
      ["Track One", "Track Two", "Track Ten", "Alpha Untagged", "Bonus Untagged", "Disc 2 Opener"],
    );
  });
});

describe("extractPlaylistId", () => {
  it("accepts valid playlist ids and rejects invalid values", () => {
    assert.equal(extractPlaylistId("pl-1"), "pl-1");
    assert.equal(extractPlaylistId(42), null);
    assert.equal(extractPlaylistId("../bad"), null);
    assert.equal(extractPlaylistId(""), null);
  });
});
