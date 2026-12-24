import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { trackIdFor } from "../../lib/catalog";
import { coverUrl, fillCoversFromNavidrome, forgetNavidromeCovers, getCover } from "../../lib/covers";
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
        ? [{ id: "song-1", title: "Rare Song (Remastered)", artist: user.artist, coverArt: "mf-1" }]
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
