import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyTrackInfo, radioExclusions, savedTrack, sourceFor, trackIds } from "../lib/player-tracks";

const song = { trackId: "t1", title: "Song", artist: "Artist" };

describe("player tracks", () => {
  it("streams full songs when a Navidrome id is known", () => {
    assert.equal(sourceFor(song), "/api/listen/t1");
    assert.equal(sourceFor({ ...song, songId: "s 1" }), "/api/full-song/s%201");
    assert.deepEqual(trackIds({ ...song, songId: "s1" }), { trackId: "t1", songId: "s1" });
  });

  it("fills only missing album details", () => {
    assert.equal(applyTrackInfo({ ...song, album: "A", cover: "c" }, { album: "B", cover: "d" }), null);
    assert.deepEqual(applyTrackInfo(song, { album: "B" }), { ...song, album: "B" });
  });

  it("excludes every queued song and track from the next radio batch", () => {
    assert.deepEqual(radioExclusions([song, { trackId: "t2", songId: "s2" }, { trackId: "t2", songId: "s2" }]), {
      exclude: ["s2"],
      skipTracks: ["t1", "t2"],
    });
  });

  it("swaps a new song for its saved library id and leaves others alone", () => {
    const fresh = { ...song, newSong: true };
    const saved = savedTrack(fresh, fresh, "t9");
    assert.equal(saved.trackId, "t9");
    assert.equal(saved.newSong, undefined);
    const other = { ...song, trackId: "t5" };
    assert.equal(savedTrack(fresh, other, "t9"), other);
  });
});
