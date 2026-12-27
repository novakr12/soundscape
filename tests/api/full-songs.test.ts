import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { artistIdFor, trackIdFor } from "../../lib/catalog";
import { importListens } from "../../lib/imports";
import {
  checkFullSong,
  findFullSong,
  forgetFullSongs,
  getNavidrome,
  opusBitRate,
  saveNavidrome,
  streamSong,
} from "../../lib/navidrome";
import { sql } from "../../lib/postgres";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

process.env.AUTH_SECRET ??= "test-only-secret";

const user = testUser();
const stranger = testUser();
const collabArtist = `${user.artist} • Featured`;
const albumArtist = `${user.artist} Showcase`;
const albumName = `Lyfë Showcase ${user.run}`;
const audio = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
const opus = Buffer.from(Array.from({ length: 400 }, (_, index) => (index * 7) % 256));
const converted: string[] = [];
const library = [
  { id: "song-1", title: "Owned Song", artist: user.artist },
  { id: "song-collab", title: "Flawlëss (feat. Featured)", artist: user.artist },
  { id: "song-comp", title: "Compiled Cut", artist: "Various Artists" },
];
const albums = [
  {
    id: "album-1",
    name: albumName,
    artist: "Various Artists",
    song: [{ id: "song-comp", title: "Compiled Cut", artist: "Various Artists" }],
  },
];
let server: Server;
let url: string;

function subsonic(body: Record<string, unknown>) {
  return JSON.stringify({ "subsonic-response": { status: "ok", version: "1.16.1", ...body } });
}

function fakeNavidrome() {
  return createServer((request, response) => {
    const address = new URL(request.url ?? "", "http://localhost");
    const params = address.searchParams;
    const token = createHash("md5")
      .update(`secret${params.get("s")}`)
      .digest("hex");
    if (params.get("u") !== "dj" || params.get("t") !== token) {
      response.end(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 40 } } }));
      return;
    }
    const method = address.pathname.replace(/^\/rest\/|\.view$/g, "");
    if (method === "ping") return response.end(subsonic({}));
    if (method === "search3") {
      const words = (params.get("query") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const song =
        params.get("songCount") === "0"
          ? []
          : library.filter((s) => words.every((word) => `${s.artist} ${s.title}`.toLowerCase().includes(word)));
      const album =
        params.get("albumCount") === "0" || !params.get("albumCount")
          ? undefined
          : albums.filter((a) => words.every((word) => `${a.artist} ${a.name}`.toLowerCase().includes(word)));
      return response.end(subsonic({ searchResult3: { song, ...(album ? { album } : {}) } }));
    }
    if (method === "getAlbum") {
      const album = albums.find((candidate) => candidate.id === params.get("id"));
      if (!album) {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 70 } } }));
      }
      return response.end(subsonic({ album }));
    }
    if (method === "getSong") {
      if (params.get("id") === "song-9") {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 70 } } }));
      }
      const bitRate = params.get("id") === "small-song" ? 192 : 320;
      return response.end(subsonic({ song: { id: params.get("id"), bitRate, suffix: "flac" } }));
    }
    if (method === "stream" && params.get("format") === "opus") {
      converted.push(`${params.get("id")} ${params.get("maxBitRate")}`);
      response.setHeader("content-type", "audio/ogg");
      if (converted.length === 1 || params.get("id") === "broken-song") {
        response.setHeader("accept-ranges", "none");
        return response.end(opus);
      }
      const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
      response.setHeader("accept-ranges", "bytes");
      response.setHeader("content-range", `bytes ${start}-${opus.length - 1}/${opus.length}`);
      response.statusCode = 206;
      return response.end(opus.subarray(start));
    }
    if (method === "stream") {
      if (params.get("id") !== "song-1" && params.get("id") !== "small-song") {
        response.setHeader("content-type", "application/json");
        return response.end(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 70 } } }));
      }
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
      response.setHeader("content-type", "audio/mpeg");
      response.setHeader("accept-ranges", "bytes");
      response.setHeader("x-navidrome-secret", "do-not-pass");
      if (!range) {
        response.setHeader("content-length", audio.length);
        return response.end(audio);
      }
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : audio.length - 1;
      response.statusCode = 206;
      response.setHeader("content-range", `bytes ${start}-${end}/${audio.length}`);
      response.setHeader("content-length", end - start + 1);
      return response.end(audio.subarray(start, end + 1));
    }
    response.statusCode = 404;
    response.end();
  });
}

before(async () => {
  server = fakeNavidrome();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await createTestUser(user.userId);
  await createTestUser(stranger.userId);
  await importListens(user.userId, [
    { artist: user.artist, title: "Owned Song", playedAt: new Date(Date.now() - 3_600_000) },
    { artist: user.artist, title: "Missing Song", playedAt: new Date(Date.now() - 7_200_000) },
    { artist: collabArtist, title: "Flawlëss", playedAt: new Date(Date.now() - 5_400_000) },
    { artist: albumArtist, title: "Compiled Cut", album: albumName, playedAt: new Date(Date.now() - 10_800_000) },
  ]);
  await saveNavidrome(user.userId, url, "dj", "secret");
});

after(async () => {
  server.close();
  await removeTestUser(user);
  await removeTestUser(stranger);
  await sql`DELETE FROM artists WHERE id = ANY(${[artistIdFor(collabArtist), artistIdFor(albumArtist)]})`;
  await closeConnections();
});

describe("Full songs from Navidrome", () => {
  it("finds the song in your own Navidrome only", async () => {
    forgetFullSongs();
    assert.equal(await findFullSong(user.userId, trackIdFor(user.artist, "Owned Song")), "song-1");
    assert.equal(await findFullSong(user.userId, trackIdFor(user.artist, "Missing Song")), null);
    assert.equal(await findFullSong(user.userId, "no-such-track"), null);
    assert.equal(await findFullSong(stranger.userId, trackIdFor(user.artist, "Owned Song")), null);
  });

  it("matches multi-artist bullet credits and falls back to the album when artist tags differ", async () => {
    forgetFullSongs();
    assert.equal(await findFullSong(user.userId, trackIdFor(collabArtist, "Flawlëss")), "song-collab");
    const viaAlbum = await checkFullSong(user.userId, trackIdFor(albumArtist, "Compiled Cut"));
    assert.equal(viaAlbum.full, true);
    assert.equal(viaAlbum.songId, "song-comp");
    assert.equal(viaAlbum.album, albumName);
    assert.equal(viaAlbum.albumId, "album-1");
  });

  it("explains why a song isn't played in full", async () => {
    assert.deepEqual(await checkFullSong(stranger.userId, trackIdFor(user.artist, "Owned Song")), {
      full: false,
      reason: "navidrome-not-connected",
    });
    assert.deepEqual(await checkFullSong(user.userId, "no-such-track"), { full: false, reason: "unknown-song" });
    const found = await checkFullSong(user.userId, trackIdFor(user.artist, "Owned Song"));
    assert.equal(found.reason, "found");
    const missing = await checkFullSong(user.userId, trackIdFor(user.artist, "Missing Song"));
    assert.equal(missing.reason, "not-found-in-navidrome");
    assert.deepEqual(missing.lookedFor, { artist: user.artist, title: "Missing Song" });
    assert.deepEqual(missing.searched, [`${user.artist} Missing Song`, "Missing Song"]);
    assert.deepEqual(missing.navidromeAnswered, []);
  });

  it("remembers what it found for a while", async () => {
    forgetFullSongs();
    const trackId = trackIdFor(user.artist, "Missing Song");
    const now = Date.now();
    assert.equal(await findFullSong(user.userId, trackId, now), null);
    library.push({ id: "song-2", title: "Missing Song", artist: user.artist });
    assert.equal(await findFullSong(user.userId, trackId, now + 60_000), null);
    assert.equal(await findFullSong(user.userId, trackId, now + 3 * 60_000), "song-2");
    library.pop();
    assert.equal(await findFullSong(user.userId, trackId, now + 9 * 60_000), "song-2");
    assert.equal(await findFullSong(user.userId, trackId, now + 14 * 60_000), null);
    library.push({ id: "song-2", title: "Missing Song", artist: user.artist });
    library.pop();
  });

  it("streams the whole song, or the part the player asks for", async () => {
    const navidrome = (await getNavidrome(user.userId))!;
    const whole = await streamSong(navidrome, "song-1", null);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get("content-type"), "audio/mpeg");
    assert.equal(whole.headers.get("cache-control"), "private, no-store");
    assert.equal(whole.headers.get("x-navidrome-secret"), null);
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), audio);

    const part = await streamSong(navidrome, "song-1", "bytes=100-199");
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), "bytes 100-199/1000");
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), audio.subarray(100, 200));
  });

  it("converts big songs to Opus and waits until they can be skipped through", async () => {
    const navidrome = (await getNavidrome(user.userId))!;
    converted.length = 0;
    const first = await streamSong(navidrome, "song-1", "bytes=0-", undefined, 160);
    assert.equal(first.status, 206);
    assert.equal(first.headers.get("content-type"), "audio/ogg");
    assert.equal(first.headers.get("accept-ranges"), "bytes");
    assert.equal(first.headers.get("x-soundscape-transcoding"), "FLAC 320 to Opus 160 kbps");
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), opus);
    assert.deepEqual(converted, ["song-1 160", "song-1 160"]);

    converted.length = 0;
    const live = await streamSong(navidrome, "song-1", "bytes=0-", undefined, 160, true);
    assert.equal(live.status, 200);
    assert.equal(live.headers.get("accept-ranges"), "none");
    assert.equal(live.headers.get("x-soundscape-transcoding"), "FLAC 320 to Opus 160 kbps");
    assert.deepEqual(Buffer.from(await live.arrayBuffer()), opus);
    assert.deepEqual(converted, ["song-1 160"]);
    converted.push("song-1 160");

    const later = await streamSong(navidrome, "song-1", "bytes=100-", undefined, 160);
    assert.deepEqual(Buffer.from(await later.arrayBuffer()), opus.subarray(100));

    const small = await streamSong(navidrome, "small-song", null, undefined, 160);
    assert.equal(small.headers.get("content-type"), "audio/mpeg");
    assert.equal(small.headers.get("x-soundscape-transcoding"), null);
    assert.deepEqual(Buffer.from(await small.arrayBuffer()), audio);
    assert.equal(converted.length, 3);

    assert.equal((await streamSong(navidrome, "broken-song", "bytes=100-", undefined, 160)).status, 404);
  });

  it("takes only the bitrates it knows", () => {
    assert.equal(opusBitRate("http://localhost/api/full-song/1?bitrate=128"), 128);
    assert.equal(opusBitRate("http://localhost/api/full-song/1?bitrate=64"), null);
    assert.equal(opusBitRate("http://localhost/api/full-song/1"), null);
  });

  it("refuses odd song ids and songs Navidrome can't play", async () => {
    const navidrome = (await getNavidrome(user.userId))!;
    assert.equal((await streamSong(navidrome, "../../rest/ping", null)).status, 404);
    assert.equal((await streamSong(navidrome, "song-9", null)).status, 404);
    assert.equal((await streamSong(navidrome, "song-9", null, undefined, 160)).status, 404);
    assert.equal((await streamSong({ ...navidrome, url: "http://127.0.0.1:9" }, "song-1", null)).status, 502);
    assert.equal(
      (await streamSong({ ...navidrome, url: "http://127.0.0.1:9" }, "song-1", null, undefined, 160)).status,
      502,
    );
  });
});
