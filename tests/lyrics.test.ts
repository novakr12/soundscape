import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interpretLrclibResponse, lyricsCacheKey } from "../lib/lyrics";
import { currentLine, fromLrclib, fromNavidrome, fromSubsonicLyrics, parseLrc } from "../lib/lyrics-text";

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

  it("takes synced lyrics from Navidrome when it has them", () => {
    const lyrics = fromNavidrome([
      { synced: false, line: [{ value: "plain" }] },
      {
        synced: true,
        offset: 500,
        line: [
          { start: 1000, value: "One" },
          { start: 3000, value: "Two" },
        ],
      },
    ]);
    assert.deepEqual(lyrics, {
      synced: true,
      lines: [
        { at: 1.5, text: "One" },
        { at: 3.5, text: "Two" },
      ],
      source: "navidrome",
    });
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
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1", songId: "s-1" }, false), "lyrics:nd:user-1:s-1");
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1" }, true), "lyrics:t-1");
    assert.equal(lyricsCacheKey("user-1", { trackId: "t-1" }, false), "lyrics:u:user-1:t-1");

    const outage = await interpretLrclibResponse(new Response("upstream error", { status: 503 }));
    assert.deepEqual(outage, { lyrics: null, ok: false });

    const cleanMiss = await interpretLrclibResponse(new Response("[]", { status: 200 }));
    assert.deepEqual(cleanMiss, { lyrics: null, ok: true });
  });
});
