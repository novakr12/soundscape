import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planDuplicateSongMerges } from "../lib/dedupe-tracks";

describe("planDuplicateSongMerges", () => {
  it("merges multi-artist variant into primary artist track even when variant has more plays", () => {
    const merges = planDuplicateSongMerges([
      {
        id: "pendulum-self-vs-self",
        title: "Self vs. Self",
        artistId: "pendulum",
        artist: "Pendulum",
        plays: 2,
      },
      {
        id: "pendulum-in-flames-self-vs-self",
        title: "Self vs. Self",
        artistId: "pendulum-in-flames",
        artist: "Pendulum • In Flames",
        plays: 7,
      },
    ]);
    assert.deepEqual(merges, [
      {
        fromId: "pendulum-in-flames-self-vs-self",
        fromTitle: "Self vs. Self",
        fromArtist: "Pendulum • In Flames",
        fromArtistId: "pendulum-in-flames",
        fromPlays: 7,
        intoId: "pendulum-self-vs-self",
        intoTitle: "Self vs. Self",
        intoArtist: "Pendulum",
        intoArtistId: "pendulum",
        intoPlays: 2,
      },
    ]);
  });

  it("leaves standalone multi-artist tracks and remixes untouched", () => {
    const merges = planDuplicateSongMerges([
      {
        id: "yeat-lil-uzi-vert-flawless",
        title: "Flawlëss",
        artistId: "yeat-lil-uzi-vert",
        artist: "Yeat • Lil Uzi Vert",
        plays: 4,
      },
      {
        id: "pendulum-self-vs-self",
        title: "Self vs. Self",
        artistId: "pendulum",
        artist: "Pendulum",
        plays: 2,
      },
      {
        id: "pendulum-self-vs-self-remix",
        title: "Self vs. Self (Remix)",
        artistId: "pendulum",
        artist: "Pendulum",
        plays: 1,
      },
    ]);
    assert.deepEqual(merges, []);
  });

  it("prefers cleaner title when artist is the same and higher plays across multi-artist spellings", () => {
    const merges = planDuplicateSongMerges([
      {
        id: "pendulum-self-vs-self-feat-in-flames",
        title: "Self vs. Self (feat. In Flames)",
        artistId: "pendulum",
        artist: "Pendulum",
        plays: 10,
      },
      {
        id: "pendulum-self-vs-self",
        title: "Self vs. Self",
        artistId: "pendulum",
        artist: "Pendulum",
        plays: 2,
      },
      {
        id: "yeat-lil-uzi-a",
        title: "Split",
        artistId: "yeat-lil-uzi",
        artist: "Yeat, Lil Uzi Vert",
        plays: 3,
      },
      {
        id: "yeat-lil-uzi-b",
        title: "Split",
        artistId: "yeat-lil-uzi-2",
        artist: "Yeat • Lil Uzi Vert",
        plays: 8,
      },
    ]);
    assert.equal(merges.length, 2);
    assert.equal(merges[0]?.fromId, "pendulum-self-vs-self-feat-in-flames");
    assert.equal(merges[0]?.intoId, "pendulum-self-vs-self");
    assert.equal(merges[1]?.fromId, "yeat-lil-uzi-a");
    assert.equal(merges[1]?.intoId, "yeat-lil-uzi-b");
  });
});
