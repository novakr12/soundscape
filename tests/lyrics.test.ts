import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interpretLrclibResponse, lyricsCacheKey } from "../lib/lyrics";
import {
  buildLrclibQueries,
  currentLine,
  fromLrclib,
  fromNavidrome,
  fromSubsonicLyrics,
  isStrongSyncedMatch,
  parseLrc,
} from "../lib/lyrics-text";

describe("lyrics", () => {
  it("reads time-synced LRC lines, including repeated ones", () => {
    const lines = parseLrc("[ar:Band]\n[00:12.50]First line\n[01:02.3][00:05.00]Chorus\n\nno stamp\n[00:20]");
    assert.deepEqual(lines, [
      { at: 5, text: "Chorus" },
      { at: 12.5, text: "First line" },
      { at: 20, text: "" },
      { at: 62.3, text: "Chorus" },
    ]);
  });

  it("takes synced lyrics from Navidrome and applies offset per OpenSubsonic spec", () => {
    const lyrics = fromNavidrome([
      { synced: false, line: [{ value: "plain" }] },
      {
        synced: true,
        offset: 500,
        line: [
          { start: 200, value: "Clamped" },
          { start: 1000, value: "One" },
          { start: 3000, value: "Two" },
        ],
      },
    ]);
    assert.deepEqual(lyrics, {
      synced: true,
      lines: [
        { at: 0, text: "Clamped" },
        { at: 0.5, text: "One" },
        { at: 2.5, text: "Two" },
      ],
      source: "navidrome",
    });
    const delayed = fromNavidrome([
      {
        synced: true,
        offset: -500,
        line: [{ start: 1000, value: "Later" }],
      },
    ]);
    assert.deepEqual(delayed?.lines, [{ at: 1.5, text: "Later" }]);
    assert.deepEqual(fromNavidrome([{ synced: false, line: [{ value: "Just words" }] }])?.lines, [
      { text: "Just words" },
    ]);
    assert.equal(fromNavidrome([]), null);
    assert.equal(fromNavidrome([{ synced: false, line: [{ value: " " }] }]), null);
  });

  it("picks the LRCLIB match with the right length, synced first", () => {
    const lyrics = fromLrclib(
      [
        { duration: 400, syncedLyrics: "[00:01.00]Wrong version" },
        { duration: 241, plainLyrics: "Plain\nwords" },
        { duration: 239, syncedLyrics: "[00:02.00]Right" },
      ],
      240,
    );
    assert.deepEqual(lyrics, { synced: true, lines: [{ at: 2, text: "Right" }], source: "lrclib" });
    assert.deepEqual(fromLrclib([{ duration: 240, plainLyrics: "A\nB" }], 240)?.lines, [{ text: "A" }, { text: "B" }]);
    assert.equal(fromLrclib([{ duration: 240, instrumental: true }], 240)?.instrumental, true);
    assert.equal(fromLrclib([{ duration: 100, plainLyrics: "x" }], 240), null);
    assert.equal(fromLrclib([], 240), null);
  });

  it("prefers the vocal Koala release over the instrumental Original Mix", () => {
    const hits = [
      {
        id: 2303878,
        artistName: "Oliver Heldens",
        trackName: "Koala - Original Mix",
        albumName: "Koala",
        duration: 265,
        instrumental: true,
      },
      {
        id: 9453682,
        artistName: "Oliver Heldens",
        trackName: "Koala - Radio Edit",
        albumName: "Koala (Radio Edit) [feat. KStewart]",
        duration: 196,
        instrumental: false,
        syncedLyrics: "[00:08.00]We can make it last all night",
        plainLyrics: "We can make it last all night",
      },
    ];
    const base = {
      artist: "Oliver Heldens",
      title: "Koala",
      album: "Koala (Radio Edit) [feat. KStewart]",
    };
    for (const seconds of [196, 191, 201, undefined]) {
      const picked = fromLrclib(hits, { ...base, seconds });
      assert.equal(picked?.instrumental, undefined);
      assert.equal(picked?.synced, true);
      assert.equal(picked?.lines[0]?.text, "We can make it last all night");
    }
    assert.equal(isStrongSyncedMatch(hits, { ...base, seconds: 196 }), true);
    assert.equal(isStrongSyncedMatch(hits, { ...base, seconds: 190 }), false);
  });

  it("builds normalized, deduplicated LRCLIB search queries capped at 4", () => {
    const koalaQueries = buildLrclibQueries({
      artist: "Oliver Heldens",
      title: "Koala",
      album: "Koala (Radio Edit) [feat. KStewart]",
    });
    assert.ok(koalaQueries.length <= 4);
    assert.deepEqual(koalaQueries[0], {
      artist_name: "Oliver Heldens",
      track_name: "Koala",
      album_name: "Koala (Radio Edit) [feat. KStewart]",
    });
    assert.deepEqual(koalaQueries[1], {
      artist_name: "Oliver Heldens",
      track_name: "Koala",
    });
    assert.ok(koalaQueries.some((q) => q.q === "Oliver Heldens Koala KStewart"));

    const noisyQueries = buildLrclibQueries({
      artist: "Queen, David Bowie",
      title: "Under Pressure (Album Version) - 2011 Remaster",
      album: "Hot Space (Deluxe Edition)",
    });
    assert.equal(noisyQueries.length, 4);
    assert.deepEqual(noisyQueries[2], {
      artist_name: "Queen",
      track_name: "Under Pressure",
    });
    assert.deepEqual(noisyQueries[3], { q: "Queen Under Pressure" });
  });

  it("applies tiered duration tolerances and rejects mismatched artists or titles", () => {
    const syncedAndPlain = [
      {
        artistName: "Band",
        trackName: "Song",
        duration: 214,
        syncedLyrics: "[00:01.00]Synced",
        plainLyrics: "Plain fallback",
      },
    ];
    // ±6s synced succeeds
    assert.equal(fromLrclib(syncedAndPlain, { artist: "Band", title: "Song", seconds: 208 })?.synced, true);
    // ±14s downgrades synced+plain to plain
    const downgraded = fromLrclib(syncedAndPlain, { artist: "Band", title: "Song", seconds: 200 });
    assert.equal(downgraded?.synced, false);
    assert.deepEqual(downgraded?.lines, [{ text: "Plain fallback" }]);
    // plain-only at ±14s succeeds
    assert.equal(
      fromLrclib([{ artistName: "Band", trackName: "Song", duration: 214, plainLyrics: "Line" }], {
        artist: "Band",
        title: "Song",
        seconds: 200,
      })?.synced,
      false,
    );
    // 100s vs 240s returns null
    assert.equal(
      fromLrclib([{ artistName: "Band", trackName: "Song", duration: 100, plainLyrics: "x" }], {
        artist: "Band",
        title: "Song",
        seconds: 240,
      }),
      null,
    );
    // wrong artist or unrelated title rejected even with exact duration
    assert.equal(
      fromLrclib([{ artistName: "Other Artist", trackName: "Song", duration: 200, syncedLyrics: "[00:01.00]Nope" }], {
        artist: "Band",
        title: "Song",
        seconds: 200,
      }),
      null,
    );
    assert.equal(
      fromLrclib(
        [{ artistName: "Band", trackName: "Completely Different", duration: 200, syncedLyrics: "[00:01.00]Nope" }],
        {
          artist: "Band",
          title: "Song",
          seconds: 200,
        },
      ),
      null,
    );
    // instrumental only matches within ±5s
    assert.equal(
      fromLrclib([{ artistName: "Band", trackName: "Song", duration: 204, instrumental: true }], {
        artist: "Band",
        title: "Song",
        seconds: 200,
      })?.instrumental,
      true,
    );
    assert.equal(
      fromLrclib([{ artistName: "Band", trackName: "Song", duration: 206, instrumental: true }], {
        artist: "Band",
        title: "Song",
        seconds: 200,
      }),
      null,
    );
  });

  it("aligns version variants like studio vs remix, live, and karaoke", () => {
    const candidates = [
      {
        id: 1,
        artistName: "Artist",
        trackName: "Track (Remix)",
        duration: 210,
        syncedLyrics: "[00:01.00]Remix version",
      },
      {
        id: 2,
        artistName: "Artist",
        trackName: "Track (Live)",
        duration: 210,
        syncedLyrics: "[00:01.00]Live version",
      },
      {
        id: 3,
        artistName: "Artist",
        trackName: "Track (Karaoke)",
        duration: 210,
        syncedLyrics: "[00:01.00]Karaoke version",
      },
      {
        id: 4,
        artistName: "Artist",
        trackName: "Track",
        duration: 210,
        syncedLyrics: "[00:01.00]Studio version",
      },
    ];
    assert.equal(
      fromLrclib(candidates, { artist: "Artist", title: "Track", seconds: 210 })?.lines[0]?.text,
      "Studio version",
    );
    assert.equal(
      fromLrclib(candidates, { artist: "Artist", title: "Track (Remix)", seconds: 210 })?.lines[0]?.text,
      "Remix version",
    );
  });

  it("finds the line being sung", () => {
    const lines = [
      { at: 2, text: "a" },
      { at: 5, text: "b" },
      { at: 9, text: "c" },
    ];
    assert.equal(currentLine(lines, 0), -1);
    assert.equal(currentLine(lines, 2), 0);
    assert.equal(currentLine(lines, 6.5), 1);
    assert.equal(currentLine(lines, 100), 2);
  });

  it("reads classic Subsonic getLyrics responses as synced LRC or plain lines", () => {
    assert.deepEqual(fromSubsonicLyrics({ value: "[00:04.50]Line one\n[00:08.00]Line two" }), {
      synced: true,
      lines: [
        { at: 4.5, text: "Line one" },
        { at: 8, text: "Line two" },
      ],
      source: "navidrome",
    });
    assert.deepEqual(fromSubsonicLyrics({ value: "First plain line\n\nSecond plain line" }), {
      synced: false,
      lines: [{ text: "First plain line" }, { text: "Second plain line" }],
      source: "navidrome",
    });
    assert.equal(fromSubsonicLyrics({ value: "   \n " }), null);
    assert.equal(fromSubsonicLyrics(undefined), null);
  });

  it("scopes non-catalog lyrics cache keys per user and distinguishes LRCLIB outages from misses", async () => {
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1", songId: "s-1" }, false), "lyrics:v2:nd:user-1:s-1");
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1" }, true), "lyrics:v2:t-1");
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1" }, false), "lyrics:v2:u:user-1:t-1");

    const outage = await interpretLrclibResponse(new Response("upstream error", { status: 503 }));
    assert.deepEqual(outage, { lyrics: null, ok: false });

    const cleanMiss = await interpretLrclibResponse(new Response("[]", { status: 200 }));
    assert.deepEqual(cleanMiss, { lyrics: null, ok: true });
  });
});
