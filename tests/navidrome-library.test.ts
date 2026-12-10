import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { savePlaylist } from "../lib/navidrome";
import {
  byDiscAndTrack,
  dedupeAlbumCards,
  extractPlaylistId,
  getLibrarySongs,
  parseTrackNumber,
} from "../lib/navidrome-library";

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

describe("OpenSubsonic compatibility", () => {
  it("falls back to empty query when server rejects literal double-quote search3", async () => {
    const queries: string[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://localhost");
      const query = url.searchParams.get("query") ?? "";
      queries.push(query);
      const song = query === "" ? [{ id: "tr:1", title: "OpenSubsonic Track", artist: "Gonic User" }] : [];
      res.end(JSON.stringify({ "subsonic-response": { status: "ok", searchResult3: { song } } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const songs = await getLibrarySongs(
        { url: baseUrl, username: "dj", password: "secret" },
        { offset: 0, size: 10 },
      );
      assert.deepEqual(queries, ['""', ""]);
      assert.equal(songs.length, 1);
      assert.equal(songs[0]?.id, "tr:1");
    } finally {
      server.close();
    }
  });

  it("matches existing playlists when owner is omitted or differs in case", async () => {
    const calls: { method: string; params: URLSearchParams }[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://localhost");
      const method = url.pathname.replace(/^\/rest\/|\.view$/g, "");
      calls.push({ method, params: url.searchParams });
      if (method === "getPlaylists") {
        res.end(
          JSON.stringify({
            "subsonic-response": {
              status: "ok",
              playlists: {
                playlist: [
                  { id: "pl:omitted", name: "Evening" },
                  { id: "pl:case", name: "Morning", owner: "DJ" },
                ],
              },
            },
          }),
        );
        return;
      }
      res.end(JSON.stringify({ "subsonic-response": { status: "ok" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const target = {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        username: "dj",
        password: "secret",
      };
      await savePlaylist(target, "Evening", ["tr:1"]);
      await savePlaylist(target, "Morning", ["tr:2"]);
      const creates = calls.filter((c) => c.method === "createPlaylist");
      assert.equal(creates[0]?.params.get("playlistId"), "pl:omitted");
      assert.equal(creates[1]?.params.get("playlistId"), "pl:case");
    } finally {
      server.close();
    }
  });
});
