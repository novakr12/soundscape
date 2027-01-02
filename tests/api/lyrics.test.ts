import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { trackIdFor } from "../../lib/catalog";
import { importListens } from "../../lib/imports";
import { deleteValues } from "../../lib/kv";
import { lookupLyrics, lyricsCacheKey } from "../../lib/lyrics";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

const user = testUser();
const trackId = trackIdFor(user.artist, "Long Song");
const cacheKey = lyricsCacheKey(user.userId, { trackId }, true);
const savedUrl = process.env.LRCLIB_URL;
let server: Server;

before(async () => {
  server = createServer((_request, response) => {
    response.end(
      JSON.stringify([
        { id: 1, artistName: user.artist, trackName: "Long Song", duration: 200, syncedLyrics: "[00:01.00]Words" },
      ]),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.LRCLIB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await createTestUser(user.userId);
  await importListens(user.userId, [
    { artist: user.artist, title: "Long Song", playedAt: new Date(Date.now() - 60_000), durationMs: 200_000 },
  ]);
});

after(async () => {
  if (savedUrl === undefined) delete process.env.LRCLIB_URL;
  else process.env.LRCLIB_URL = savedUrl;
  server.close();
  await deleteValues(cacheKey);
  await removeTestUser(user);
  await closeConnections();
});

describe("lyrics lookup", () => {
  it("goes by the song's known length when the client sends the length of its preview", async () => {
    const { lyrics } = await lookupLyrics(user.userId, { trackId, duration: 30 });
    assert.deepEqual(lyrics?.lines, [{ at: 1, text: "Words" }]);
  });

  it("ignores spoofed artist and title query values for shared catalog lookups", async () => {
    await deleteValues(cacheKey);
    const { lyrics } = await lookupLyrics(user.userId, {
      trackId,
      artist: "Other Artist",
      title: "Other Song",
      duration: 30,
    });
    assert.deepEqual(lyrics?.lines, [{ at: 1, text: "Words" }]);
  });
});
