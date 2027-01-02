import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { artistIdFor, trackIdFor } from "../../lib/catalog";
import {
  coverUrl,
  fillCoversAfterConnect,
  fillCoversFromNavidrome,
  forgetNavidromeCovers,
  getCover,
} from "../../lib/covers";
import { matchMissingTracks } from "../../lib/deezer";
import { importListens } from "../../lib/imports";
import { fetchCoverArt, getNavidrome, NavidromeBusy, saveNavidrome } from "../../lib/navidrome";
import { sql } from "../../lib/postgres";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

process.env.AUTH_SECRET ??= "test-only-secret";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const IMAGE = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const user = testUser();
const rare = trackIdFor(user.artist, "Rare Song");
const missing = trackIdFor(user.artist, "Not In Library");
const deezer = trackIdFor(user.artist, "On Deezer");
const requests: string[] = [];
const sizes: (string | null)[] = [];
let coverArt = "mf-1";
const trouble = { failNext: 0, delayMs: 0, now: 0, most: 0 };
let server: Server;
let url: string;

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
    requests.push(method);
    const ok = (body: object) => response.end(JSON.stringify({ "subsonic-response": { status: "ok", ...body } }));
    if (method === "ping") return ok({});
    if (method === "search3") {
      const query = (params.get("query") ?? "").toLowerCase();
      const song = query.includes("rare")
        ? [{ id: "song-1", title: "Rare Song (Remastered)", artist: user.artist, coverArt }]
        : [];
      return ok({ searchResult3: { song } });
    }
    if (method === "getCoverArt" && params.get("id")?.startsWith("mf-")) {
      sizes.push(params.get("size"));
      if (trouble.failNext > 0) {
        trouble.failNext--;
        response.statusCode = 503;
        return response.end();
      }
      trouble.now++;
      trouble.most = Math.max(trouble.most, trouble.now);
      setTimeout(() => {
        trouble.now--;
        response.setHeader("content-type", "image/png");
        response.end(IMAGE);
      }, trouble.delayMs);
      return;
    }
    response.statusCode = 404;
    response.end();
  });
}

async function cover(trackId: string): Promise<string | null> {
  const [row] = await sql`SELECT cover FROM tracks WHERE id = ${trackId}`;
  return row?.cover ?? null;
}

before(async () => {
  server = fakeNavidrome();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await createTestUser(user.userId);
  const playedAt = new Date(Date.now() - 86_400_000);
  await importListens(user.userId, [
    { artist: user.artist, title: "Rare Song", playedAt },
    { artist: user.artist, title: "Not In Library", playedAt },
    { artist: user.artist, title: "On Deezer", playedAt },
  ]);
  await sql`UPDATE tracks SET deezer_missing = true WHERE id = ANY(${[rare, missing]})`;
  await sql`UPDATE tracks SET cover = 'https://deezer.example/cover.jpg' WHERE id = ${deezer}`;
});

after(async () => {
  server.close();
  await removeTestUser(user);
  await closeConnections();
});

describe("covers from Navidrome", () => {
  it("does nothing without a Navidrome connection", async () => {
    assert.equal(await fillCoversFromNavidrome(user.userId), 0);
    assert.equal(await cover(rare), null);
  });

  it("fills in covers Deezer could not find, and leaves Deezer covers alone", async () => {
    await saveNavidrome(user.userId, url, "dj", "secret");
    requests.length = 0;
    assert.equal(await fillCoversFromNavidrome(user.userId), 1);
    assert.equal(await cover(rare), coverUrl(rare));
    assert.equal(await cover(missing), null);
    assert.equal(await cover(deezer), "https://deezer.example/cover.jpg");

    requests.length = 0;
    assert.equal(await fillCoversFromNavidrome(user.userId), 0);
    assert.deepEqual(requests, []);
  });

  it("goes on with the songs checked longest ago when it can't look at all of them", async () => {
    await sql`UPDATE tracks SET navidrome_checked_at = NULL WHERE id = ANY(${[missing, deezer]})`;
    const asked = async (now: number) => {
      await fillCoversFromNavidrome(user.userId, 1, now, { replaceExternal: true });
      const rows = await sql`SELECT id FROM tracks WHERE navidrome_checked_at = ${new Date(now)}`;
      return rows.map((row) => row.id as string);
    };
    const now = Date.now();
    const [first] = await asked(now - 2000);
    const [second] = await asked(now - 1000);
    assert.deepEqual([first, second].sort(), [missing, deezer].sort());
    assert.deepEqual(await asked(now), [first]);
  });

  it("serves the cover through Soundscape and keeps a copy", async () => {
    requests.length = 0;
    const first = await getCover(rare);
    assert.equal(first?.type, "image/png");
    assert.deepEqual(first?.data, IMAGE);
    assert.deepEqual(requests, ["getCoverArt"]);

    requests.length = 0;
    const response = await fetch(`${BASE_URL}${coverUrl(rare)}`);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), IMAGE);
    assert.deepEqual(requests, []);
  });

  it("asks Navidrome for a smaller picture when the page shows a small one", async () => {
    requests.length = 0;
    sizes.length = 0;
    const small = await fetch(`${BASE_URL}${coverUrl(rare)}?size=96`);
    assert.equal(small.headers.get("content-type"), "image/png");
    assert.deepEqual(requests, ["getCoverArt"]);
    assert.deepEqual(sizes, ["96"]);

    requests.length = 0;
    sizes.length = 0;
    const odd = await fetch(`${BASE_URL}${coverUrl(rare)}?size=97`);
    assert.equal(odd.headers.get("content-type"), "image/png");
    assert.deepEqual(requests, []);
  });

  it("answers with the fallback note when there is no cover", async () => {
    const response = await fetch(`${BASE_URL}${coverUrl(missing)}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.match(await response.text(), /<svg/);
  });

  it("tries Navidrome once more when it stumbles", async () => {
    await sql`DELETE FROM cover_cache WHERE track_id = ${rare}`;
    trouble.failNext = 1;
    requests.length = 0;
    const found = await getCover(rare);
    assert.deepEqual(found?.data, IMAGE);
    assert.deepEqual(requests, ["getCoverArt", "getCoverArt"]);
  });

  it("doesn't let the browser keep the placeholder while Navidrome is down", async () => {
    await sql`DELETE FROM cover_cache WHERE track_id = ${rare}`;
    trouble.failNext = 2;
    const response = await fetch(`${BASE_URL}${coverUrl(rare)}`);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const missingOne = await fetch(`${BASE_URL}${coverUrl(missing)}`);
    assert.equal(missingOne.headers.get("cache-control"), "public, max-age=300");
    trouble.failNext = 0;
  });

  it("asks Navidrome for a few covers at a time and shares identical requests", async () => {
    const navidrome = await getNavidrome(user.userId);
    assert.ok(navidrome);
    trouble.delayMs = 100;
    trouble.most = 0;
    requests.length = 0;
    const ids = Array.from({ length: 12 }, (_, i) => `mf-${i + 10}`);
    const covers = await Promise.all([...ids, "mf-10", "mf-10", "mf-11"].map((id) => fetchCoverArt(navidrome, id)));
    trouble.delayMs = 0;
    assert.ok(covers.every((each) => each?.type === "image/png"));
    assert.equal(requests.filter((method) => method === "getCoverArt").length, 12);
    assert.ok(trouble.most <= 6, `Navidrome had ${trouble.most} at once`);
    assert.ok(trouble.most >= 2);
  });

  it("doesn't let a silent Navidrome hold up other servers, and leaves it alone for a while", async () => {
    const navidrome = await getNavidrome(user.userId);
    assert.ok(navidrome);
    let asked = 0;
    const silent = createServer(() => {
      asked++;
    });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const sleeping = { ...navidrome, url: `http://127.0.0.1:${(silent.address() as AddressInfo).port}` };
    try {
      const waiting = Promise.allSettled(Array.from({ length: 10 }, (_, i) => fetchCoverArt(sleeping, `mf-${i + 50}`)));
      const started = Date.now();
      assert.equal((await fetchCoverArt(navidrome, "mf-60"))?.type, "image/png");
      assert.ok(Date.now() - started < 5_000);
      assert.ok((await waiting).every((cover) => cover.status === "rejected"));
      assert.equal(asked, 6);
      await assert.rejects(fetchCoverArt(sleeping, "mf-61"), NavidromeBusy);
      assert.equal(asked, 6);
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  });

  it("treats a login saved with another AUTH_SECRET as not connected", async () => {
    const secret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "another-secret";
    try {
      assert.equal(await getNavidrome(user.userId), null);
    } finally {
      process.env.AUTH_SECRET = secret;
    }
    assert.ok(await getNavidrome(user.userId));
  });

  it("tells a missing cover apart from a busy Navidrome", async () => {
    const navidrome = await getNavidrome(user.userId);
    assert.ok(navidrome);
    requests.length = 0;
    assert.equal(await fetchCoverArt(navidrome, "no-such-cover"), null);
    assert.deepEqual(requests, ["getCoverArt"]);
    trouble.failNext = 2;
    await assert.rejects(fetchCoverArt(navidrome, "mf-99"), NavidromeBusy);
    trouble.failNext = 0;
  });

  it("asks a changed server for every cover again, and Deezer for those it doesn't have", async () => {
    const artistId = artistIdFor(user.artist);
    await sql`
      INSERT INTO tracks (id, title, artist_id, deezer_missing)
      SELECT ${artistId} || '-rare-song-take-' || n, 'Rare Song', ${artistId}, true
      FROM generate_series(1, 520) n`;
    await sql`
      INSERT INTO plays (id, user_id, track_id, played_at)
      SELECT gen_random_uuid(), ${user.userId}, id, now() FROM tracks WHERE id LIKE ${`${artistId}-rare-song-take-%`}`;
    await sql`
      UPDATE tracks SET cover = '/api/cover/' || id, navidrome_cover = 'mf-old', navidrome_user = ${user.userId}
      WHERE artist_id = ${artistId}`;
    await sql`
      UPDATE tracks SET deezer_id = NULL, deezer_missing = false WHERE id = ${missing}`;
    const api = createServer((_request, response) => {
      const album = { cover_medium: "https://deezer.example/again.jpg" };
      const song = { id: 8, title: "Not In Library", duration: 200, artist: { name: user.artist }, album };
      response.end(JSON.stringify({ data: [song] }));
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const before = process.env.DEEZER_API_URL;
    process.env.DEEZER_API_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    coverArt = "mf-2";
    try {
      const { changed } = await saveNavidrome(user.userId, url.replace("127.0.0.1", "localhost"), "dj", "secret");
      assert.equal(changed, true);
      await forgetNavidromeCovers(user.userId);
      await fillCoversAfterConnect(user.userId, changed);
      const rows = await sql`
        SELECT navidrome_cover, count(*)::int AS songs FROM tracks WHERE artist_id = ${artistId}
        GROUP BY navidrome_cover ORDER BY navidrome_cover`;
      assert.deepEqual(
        rows.map((row) => [row.navidrome_cover, row.songs]),
        [
          ["mf-2", 521],
          [null, 2],
        ],
      );
      assert.equal(await cover(missing), "https://deezer.example/again.jpg");
    } finally {
      coverArt = "mf-1";
      if (before === undefined) delete process.env.DEEZER_API_URL;
      else process.env.DEEZER_API_URL = before;
      api.close();
    }
  });

  it("forgets the covers when Navidrome is disconnected", async () => {
    await forgetNavidromeCovers(user.userId);
    assert.equal(await cover(rare), null);
    assert.equal((await sql`SELECT 1 FROM cover_cache WHERE track_id = ${rare}`).length, 0);
    assert.equal(await getCover(rare), null);
  });

  it("looks for a new cover of a song Deezer already matched once its cover is gone", async () => {
    const api = createServer((_request, response) => {
      const album = { cover_medium: "https://deezer.example/new.jpg" };
      const song = { id: 7, title: "Rare Song", duration: 200, artist: { name: user.artist }, album };
      response.end(JSON.stringify({ data: [song] }));
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const before = process.env.DEEZER_API_URL;
    process.env.DEEZER_API_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    try {
      await sql`
        UPDATE tracks SET deezer_id = 7, duration_ms = 200000, deezer_missing = false, cover = NULL WHERE id = ${rare}`;
      await matchMissingTracks(50, user.userId);
      assert.equal(await cover(rare), "https://deezer.example/new.jpg");
      assert.equal((await matchMissingTracks(50, user.userId)).checked, 0);
    } finally {
      if (before === undefined) delete process.env.DEEZER_API_URL;
      else process.env.DEEZER_API_URL = before;
      api.close();
    }
  });
});
