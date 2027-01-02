import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { matchAlbumSongs } from "../lib/music";
import { findLibrarySong, savePlaylist } from "../lib/navidrome";
import {
  byDiscAndTrack,
  createPlaylistWithSongs,
  dedupeAlbumCards,
  extractPlaylistId,
  getAllLibrarySongs,
  getLibrarySongs,
  getPlaylistSongs,
  getPlaylists,
  parseTrackNumber,
  searchLibraryFinder,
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
  it("accepts valid playlist ids including Gonic padded base64url ids and rejects invalid values", () => {
    assert.equal(extractPlaylistId("pl-1"), "pl-1");
    assert.equal(extractPlaylistId("MS9teS1wbGF5bGlzdC5tM3U="), "MS9teS1wbGF5bGlzdC5tM3U=");
    assert.equal(extractPlaylistId("a".repeat(120)), "a".repeat(120));
    assert.equal(extractPlaylistId(42), null);
    assert.equal(extractPlaylistId("../bad"), null);
    assert.equal(extractPlaylistId(""), null);
  });
});

describe("Gonic playlists", () => {
  it("lists, reads, and creates playlists with padded and long base64url IDs", async () => {
    const gonicId = `${Buffer.from("1/deep-folder-for-user-playlists/late-night-ambient-mix.m3u").toString("base64url")}==`;
    const calls: { method: string; id: string | null }[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://localhost");
      const method = url.pathname.replace(/^\/rest\/|\.view$/g, "");
      calls.push({ method, id: url.searchParams.get("id") ?? url.searchParams.get("playlistId") });
      if (method === "getPlaylists") {
        res.end(
          JSON.stringify({
            "subsonic-response": {
              status: "ok",
              playlists: { playlist: [{ id: gonicId, name: "Late Night", songCount: 1, duration: 200 }] },
            },
          }),
        );
        return;
      }
      if (method === "getPlaylist") {
        res.end(
          JSON.stringify({
            "subsonic-response": {
              status: "ok",
              playlist: { name: "Late Night", entry: [{ id: "tr:1", title: "Drift", artist: "Artist" }] },
            },
          }),
        );
        return;
      }
      if (method === "createPlaylist") {
        res.end(JSON.stringify({ "subsonic-response": { status: "ok", playlist: { id: gonicId } } }));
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
      const lists = await getPlaylists(target);
      assert.deepEqual(
        lists.map((item) => item.id),
        [gonicId],
      );
      const playlist = await getPlaylistSongs(target, gonicId);
      assert.equal(playlist?.songs.length, 1);
      const songIds = Array.from({ length: 55 }, (_, i) => `tr:${i}`);
      const createdId = await createPlaylistWithSongs(target, "Big Queue", songIds);
      assert.equal(createdId, gonicId);
      assert.ok(calls.some((call) => call.method === "updatePlaylist" && call.id === gonicId));
    } finally {
      server.close();
    }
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

describe("getAllLibrarySongs", () => {
  it("paginates past 10 batches with default maxBatches", async () => {
    const catalog = Array.from({ length: 24 }, (_, idx) => ({
      id: `tr:${idx + 1}`,
      title: `Track ${idx + 1}`,
      artist: "Artist",
    }));
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://localhost");
      const offset = Number(url.searchParams.get("songOffset") ?? "0");
      const count = Number(url.searchParams.get("songCount") ?? "500");
      const slice = catalog.slice(offset, offset + count);
      res.end(JSON.stringify({ "subsonic-response": { status: "ok", searchResult3: { song: slice } } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const songs = await getAllLibrarySongs({ url: baseUrl, username: "dj", password: "secret" }, "lib:1", {
        batchSize: 2,
      });
      assert.equal(songs.length, 24);
      assert.equal(songs[0]?.id, "tr:1");
      assert.equal(songs[23]?.id, "tr:24");
    } finally {
      server.close();
    }
  });

  it("stops immediately when a server repeats the same batch across offsets", async () => {
    let calls = 0;
    const repeated = [
      { id: "tr:1", title: "One", artist: "Artist" },
      { id: "tr:2", title: "Two", artist: "Artist" },
    ];
    const server = createServer((_req, res) => {
      calls += 1;
      res.end(JSON.stringify({ "subsonic-response": { status: "ok", searchResult3: { song: repeated } } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const songs = await getAllLibrarySongs({ url: baseUrl, username: "dj", password: "secret" }, "lib:1", {
        batchSize: 2,
      });
      assert.equal(songs.length, 2);
      assert.equal(calls, 2);
    } finally {
      server.close();
    }
  });

  it("paginates album list fallback when search3 returns no songs", async () => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.includes("/rest/search3")) {
        return res.end(JSON.stringify({ "subsonic-response": { status: "ok", searchResult3: {} } }));
      }
      if (url.pathname.includes("/rest/getAlbumList2")) {
        const offset = Number(url.searchParams.get("offset") ?? "0");
        const albums =
          offset === 0
            ? [
                { id: "al:1", name: "A", artist: "Art" },
                { id: "al:2", name: "B", artist: "Art" },
              ]
            : offset === 2
              ? [{ id: "al:3", name: "C", artist: "Art" }]
              : [];
        return res.end(JSON.stringify({ "subsonic-response": { status: "ok", albumList2: { album: albums } } }));
      }
      if (url.pathname.includes("/rest/getAlbum")) {
        const id = url.searchParams.get("id") ?? "al:0";
        return res.end(
          JSON.stringify({
            "subsonic-response": {
              status: "ok",
              album: { id, song: [{ id: `tr-${id}`, title: `Song ${id}`, artist: "Art" }] },
            },
          }),
        );
      }
      res.end(JSON.stringify({ "subsonic-response": { status: "ok" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const songs = await getAllLibrarySongs({ url: baseUrl, username: "dj", password: "secret" }, "lib:1", {
        batchSize: 2,
      });
      assert.deepEqual(songs.map((s) => s.id).sort(), ["tr-al:1", "tr-al:2", "tr-al:3"]);
    } finally {
      server.close();
    }
  });
});

describe("searchLibraryFinder", () => {
  it("returns matching artists alongside ranked songs from search3", async () => {
    const server = createServer((_req, res) => {
      res.end(
        JSON.stringify({
          "subsonic-response": {
            status: "ok",
            searchResult3: {
              artist: [{ id: "ar:1", name: "Conway the Machine", coverArt: "cv:1" }],
              album: [{ id: "al:1", name: "God Don't Make Mistakes", artist: "Conway the Machine", coverArt: "cv:2" }],
              song: [
                { id: "tr:2", title: "Scatter Brain", artist: "Conway the Machine" },
                { id: "tr:1", title: "Conway Intro", artist: "Conway the Machine" },
              ],
            },
          },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const result = await searchLibraryFinder(
        { url: baseUrl, username: "dj", password: "secret" },
        "conway the machine",
        { songSize: 12, artistSize: 6, albumSize: 6 },
      );
      assert.deepEqual(result.artists, [{ id: "ar:1", name: "Conway the Machine", coverArt: "cv:1" }]);
      assert.deepEqual(result.albums, [
        { id: "al:1", name: "God Don't Make Mistakes", artist: "Conway the Machine", coverArt: "cv:2" },
      ]);
      assert.equal(result.songs.length, 2);
      assert.equal(result.songs[0]?.title, "Conway Intro");
    } finally {
      server.close();
    }
  });
});

describe("Navidrome appended subtitles", () => {
  it("finds library songs whose titles carry Navidrome AppendSubtitle labels", async () => {
    const catalog = [
      { id: "s1", title: "Kumomi (Kumomi)", artist: "Nujabes" },
      { id: "s2", title: "Lady Brown (Lady Brown)", artist: "Nujabes feat. Cise Star" },
      {
        id: "s3",
        title: "Blessing It (remix) (Blessing It {remix})",
        artist: "Nujabes feat. Substantial & Pase Rock",
      },
      { id: "s4", title: "Dip (www.AudioCastle.net)", artist: "Danny Brown" },
      { id: "s5", title: "Creep (Acoustic)", artist: "Radiohead" },
    ];
    const server = createServer((_req, res) => {
      res.end(JSON.stringify({ "subsonic-response": { status: "ok", searchResult3: { song: catalog } } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const target = {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        username: "dj",
        password: "secret",
      };
      const found = async (artist: string, title: string) => {
        const song = await findLibrarySong(target, { trackId: `${artist}-${title}`, artist, title });
        return song?.id ?? null;
      };
      assert.equal(await found("Nujabes", "Kumomi"), "s1");
      assert.equal(await found("Nujabes", "Lady Brown"), "s2");
      assert.equal(await found("Nujabes", "Blessing It -remix"), "s3");
      assert.equal(await found("Danny Brown", "Dip"), "s4");
      assert.equal(await found("Radiohead", "Creep"), null);
    } finally {
      server.close();
    }
  });

  it("matches album tracklists against appended subtitles without confusing distinct versions", () => {
    const songs = [
      { id: "s1", title: "Kumomi (Kumomi)", artist: "Nujabes" },
      {
        id: "s2",
        title: "Blessing It (remix) (Blessing It {remix})",
        artist: "Nujabes feat. Substantial & Pase Rock",
      },
      { id: "s3", title: "Latitude (remix) (Latitude (remix))", artist: "Nujabes feat. Five Deez" },
      { id: "s4", title: "Dip (www.AudioCastle.net)", artist: "Danny Brown" },
      { id: "s5", title: "Aruarian Dance (SoundCloud Rip)", artist: "Nujabes" },
      { id: "s6", title: "Aruarian Dance", artist: "Nujabes" },
      { id: "s7", title: "Creep (Acoustic)", artist: "Radiohead" },
    ];
    const tracks = ["Kumomi", "Blessing It -remix", "Latitude (remix)", "Dip", "Aruarian Dance", "Creep"].map(
      (title) => ({ title }),
    );
    const { matched, extra } = matchAlbumSongs(tracks, songs);
    // Duplicated subtitles still match their base titles, while junk subtitles only match as a fallback.
    assert.equal(matched[0]?.id, "s1");
    assert.equal(matched[1]?.id, "s2");
    assert.equal(matched[2]?.id, "s3");
    assert.equal(matched[3]?.id, "s4");
    // The exact title wins over the subtitle variant, even though the junk copy is listed first.
    assert.equal(matched[4]?.id, "s6");
    // "Creep (Acoustic)" is a different recording, so it stays unmatched.
    assert.equal(matched[5], undefined);
    assert.deepEqual(
      extra.map((song) => song.id),
      ["s5", "s7"],
    );
  });
});
