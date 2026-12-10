import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { NavidromeError, saveNavidrome } from "../../lib/navidrome";
import { createToken } from "../../lib/tokens";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

process.env.AUTH_SECRET ??= "test-only-secret";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const user = testUser();
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let navidrome: Server;
let elsewhere: Server;
let token = "";

function subsonic(body: Record<string, unknown> = {}) {
  return JSON.stringify({ "subsonic-response": { status: "ok", version: "1.16.1", ...body } });
}

function signedIn(params: URLSearchParams) {
  const expected = createHash("md5")
    .update(`secret${params.get("s")}`)
    .digest("hex");
  return params.get("u") === "dj" && params.get("t") === expected;
}

function address(server: Server) {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function call(path: string) {
  return fetch(`${BASE_URL}${path}`, { headers: { authorization: `Token ${token}` } });
}

before(async () => {
  elsewhere = createServer((_request, response) => {
    response.setHeader("content-type", "audio/mpeg");
    response.end("secret inside the network");
  });
  await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
  navidrome = createServer((request, response) => {
    const url = new URL(request.url ?? "", "http://localhost");
    const params = url.searchParams;
    if (!signedIn(params)) return response.end(JSON.stringify({ "subsonic-response": { status: "failed" } }));
    const method = url.pathname.replace(/^\/rest\/|\.view$/g, "");
    const id = params.get("id");
    if (method === "ping") return response.end(subsonic());
    if (method === "stream" && id === "page") {
      response.setHeader("content-type", "text/html");
      return response.end("<script>alert(document.cookie)</script>");
    }
    if (method === "stream" && id === "moved") {
      response.statusCode = 302;
      response.setHeader("location", `${address(elsewhere)}/inside`);
      return response.end();
    }
    if (method === "stream") {
      response.setHeader("content-type", "audio/mpeg");
      return response.end(Buffer.alloc(64, 1));
    }
    if (method === "getCoverArt" && id === "drawing") {
      response.setHeader("content-type", "image/svg+xml");
      return response.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    }
    if (method === "getCoverArt") {
      response.setHeader("content-type", "image/png");
      return response.end(png);
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => navidrome.listen(0, "127.0.0.1", resolve));
  await createTestUser(user.userId);
  await saveNavidrome(user.userId, address(navidrome), "dj", "secret");
  token = await createToken(user.userId, "Media test");
});

after(async () => {
  navidrome.close();
  elsewhere.close();
  await removeTestUser(user);
  await closeConnections();
});

describe("media from Navidrome", () => {
  it("plays real audio and tells the browser never to treat it as a page", async () => {
    const response = await call("/api/full-song/song-1");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.equal((await response.arrayBuffer()).byteLength, 64);
  });

  it("refuses a web page posing as a song", async () => {
    const response = await call("/api/full-song/page");
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /script/);
  });

  it("does not follow Navidrome to another address", async () => {
    const response = await call("/api/full-song/moved");
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /secret inside/);
  });

  it("shows picture covers but not drawings that can run scripts", async () => {
    const picture = await call("/api/navidrome/cover/photo");
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get("content-type"), "image/png");
    assert.match(picture.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.equal((await call("/api/navidrome/cover/drawing")).status, 404);
  });

  it("won't save a Navidrome address that sends Soundscape somewhere else", async () => {
    const forwarding = createServer((_request, response) => {
      response.statusCode = 301;
      response.setHeader("location", `${address(navidrome)}/rest/ping.view`);
      response.end();
    });
    await new Promise<void>((resolve) => forwarding.listen(0, "127.0.0.1", resolve));
    try {
      await assert.rejects(saveNavidrome(user.userId, address(forwarding), "dj", "secret"), (error: unknown) => {
        assert.ok(error instanceof NavidromeError);
        assert.match(error.message, /somewhere else/);
        return true;
      });
    } finally {
      forwarding.close();
    }
  });
});
