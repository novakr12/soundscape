import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { sql } from "../../lib/postgres";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

process.env.AUTH_SECRET ??= "test-only-secret";

const user = testUser();
const other = testUser();
const received: { auth?: string; body: unknown }[] = [];
let submitStatus = 200;
let submitHandler: ((body: { payload?: { track_metadata?: { track_name?: string } }[] }) => number) | null = null;
let server: Server;
let relay: typeof import("../../lib/relay");

before(async () => {
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      if (request.url?.endsWith("/validate-token")) {
        response.end(JSON.stringify({ valid: true, user_name: "lb-user" }));
        return;
      }
      const parsed = JSON.parse(text);
      received.push({ auth: request.headers.authorization, body: parsed });
      const status = submitHandler ? submitHandler(parsed) : submitStatus;
      response.statusCode = status;
      response.end(JSON.stringify({ status: status === 200 ? "ok" : "error" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.LISTENBRAINZ_RELAY_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/1/`;
  relay = await import("../../lib/relay");
  await createTestUser(user.userId);
  await createTestUser(other.userId);
  await relay.saveRelay(user.userId, "lb-token");
});

after(async () => {
  server.close();
  await relay.removeRelay(user.userId);
  await removeTestUser(user);
  await removeTestUser(other);
  await closeConnections();
});

describe("ListenBrainz relay for songs played in Soundscape", () => {
  it("sends a full song played in Soundscape like any other scrobble", async () => {
    received.length = 0;
    await relay.relayPlay(user.userId, {
      artist: "In Flames",
      title: "Bullet Ride",
      playedAt: "2026-11-15T12:00:00.000Z",
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].auth, "Token lb-token");
    assert.deepEqual(received[0].body, {
      listen_type: "single",
      payload: [
        {
          listened_at: 1_794_744_000,
          track_metadata: {
            artist_name: "In Flames",
            track_name: "Bullet Ride",
            additional_info: { media_player: "Soundscape", submission_client: "Soundscape" },
          },
        },
      ],
    });
  });

  it("sends nothing for someone who hasn't set up the relay", async () => {
    received.length = 0;
    await relay.relayPlay(other.userId, { artist: "In Flames", title: "Bullet Ride", playedAt: new Date() });
    assert.equal(received.length, 0);
  });

  it("keeps the queue of someone whose token can't be read, and still sends the others", async () => {
    received.length = 0;
    const secret = process.env.AUTH_SECRET;
    await relay.saveRelay(other.userId, "other-token");
    process.env.AUTH_SECRET = "another-secret";
    await relay.saveRelay(user.userId, "lb-token");
    process.env.AUTH_SECRET = secret;
    for (const userId of [user.userId, other.userId]) {
      await sql`INSERT INTO relay_queue (user_id, body) VALUES (${userId}, ${sql.json({ listen_type: "single" })})`;
    }
    assert.equal(await relay.getRelay(user.userId), null);
    await relay.flushRelayQueue();
    assert.deepEqual(
      received.map((each) => each.auth),
      ["Token other-token"],
    );
    assert.equal(await relay.queuedForUser(user.userId), 1);
    assert.equal(await relay.queuedForUser(other.userId), 0);
  });

  it("queues listens and preserves the queue when ListenBrainz rejects a token with 401", async () => {
    await relay.saveRelay(other.userId, "expired-token");
    received.length = 0;
    submitStatus = 401;
    try {
      await relay.relayPlay(other.userId, {
        artist: "In Flames",
        title: "Pinball Map",
        playedAt: "2026-11-16T12:00:00.000Z",
      });
      assert.equal(await relay.queuedForUser(other.userId), 1);
      await relay.flushRelayQueue();
      assert.equal(await relay.queuedForUser(other.userId), 1);
    } finally {
      submitStatus = 200;
    }
    await relay.flushRelayQueue();
    assert.equal(await relay.queuedForUser(other.userId), 0);
  });

  it("bisects a batch on HTTP 400 to deliver valid listens and strips invalid recording_mbid", async () => {
    await relay.saveRelay(user.userId, "lb-token");
    await sql`DELETE FROM relay_queue WHERE user_id = ${user.userId}`;
    received.length = 0;
    const accepted: string[] = [];
    submitHandler = (body) => {
      const names = (body.payload ?? []).map((item) => item.track_metadata?.track_name ?? "");
      if (names.includes("Poison")) return 400;
      accepted.push(...names);
      return 200;
    };
    try {
      await relay.relaySubmission(user.userId, {
        listen_type: "import",
        payload: [
          {
            listened_at: 1_794_744_001,
            track_metadata: {
              artist_name: "Band",
              track_name: "Good 1",
              additional_info: { recording_mbid: "not-a-uuid", media_player: "app" },
            },
          },
          {
            listened_at: 1_794_744_002,
            track_metadata: { artist_name: "Band", track_name: "Poison" },
          },
          {
            listened_at: 1_794_744_003,
            track_metadata: { artist_name: "Band", track_name: "Good 2" },
          },
          {
            listened_at: 1_794_744_004,
            track_metadata: { artist_name: "Band", track_name: "Good 3" },
          },
        ],
      });
    } finally {
      submitHandler = null;
    }
    assert.deepEqual(accepted, ["Good 1", "Good 2", "Good 3"]);
    const firstBatch = received[0].body as {
      payload: { track_metadata: { additional_info?: Record<string, unknown> } }[];
    };
    assert.deepEqual(firstBatch.payload[0].track_metadata.additional_info, { media_player: "app" });
    assert.equal(await relay.queuedForUser(user.userId), 0);
  });

  it("queues only remaining unsent listens if a 503 happens while splitting a batch", async () => {
    received.length = 0;
    const accepted: string[] = [];
    submitHandler = (body) => {
      const names = (body.payload ?? []).map((item) => item.track_metadata?.track_name ?? "");
      if (names.includes("Poison")) return 400;
      if (names.includes("Later")) return 503;
      accepted.push(...names);
      return 200;
    };
    try {
      await relay.relaySubmission(user.userId, {
        listen_type: "import",
        payload: [
          { listened_at: 1_794_745_001, track_metadata: { artist_name: "Band", track_name: "Sent" } },
          { listened_at: 1_794_745_002, track_metadata: { artist_name: "Band", track_name: "Poison" } },
          { listened_at: 1_794_745_003, track_metadata: { artist_name: "Band", track_name: "Later" } },
        ],
      });
    } finally {
      submitHandler = null;
    }
    assert.deepEqual(accepted, ["Sent"]);
    assert.equal(await relay.queuedForUser(user.userId), 1);

    received.length = 0;
    await relay.flushRelayQueue();
    assert.equal(await relay.queuedForUser(user.userId), 0);
    const flushed = received[0].body as { payload: { track_metadata: { track_name: string } }[] };
    assert.deepEqual(
      flushed.payload.map((item) => item.track_metadata.track_name),
      ["Later"],
    );
  });
});
