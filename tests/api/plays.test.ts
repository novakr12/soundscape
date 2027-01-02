import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { trackIdFor } from "../../lib/catalog";
import { importListens } from "../../lib/imports";
import { mergeSong } from "../../lib/library-edits";
import { clearListening, getListening } from "../../lib/live";
import { recordPlay } from "../../lib/plays";
import { sql } from "../../lib/postgres";
import { startSession } from "../../lib/sessions";
import { newPlayId } from "../../lib/waiting-plays";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const user = testUser();
const trackId = trackIdFor(user.artist, "Once");
const mergedFromId = trackIdFor(user.artist, "Old Queued Title");
const mergedIntoId = trackIdFor(user.artist, "Canonical Title");

before(async () => {
  await createTestUser(user.userId);
  await importListens(user.userId, [
    { artist: user.artist, title: "Once", playedAt: new Date(Date.now() - 86_400_000) },
    { artist: user.artist, title: "Old Queued Title", playedAt: new Date(Date.now() - 72_000_000) },
    { artist: user.artist, title: "Canonical Title", playedAt: new Date(Date.now() - 60_000_000) },
  ]);
});

after(async () => {
  await clearListening(user.userId);
  await removeTestUser(user);
  await closeConnections();
});

describe("recordPlay", () => {
  it("counts a play that is sent twice only once, at the time it was heard", async () => {
    const play = { playId: newPlayId(), playedAt: new Date(Date.now() - 3_600_000) };
    const first = await recordPlay(user.userId, trackId, play);
    const again = await recordPlay(user.userId, trackId, play);
    assert.deepEqual([first?.repeated, first?.count], [false, 2]);
    assert.deepEqual([again?.repeated, again?.count], [true, 2]);
    const rows =
      await sql`SELECT played_at FROM plays WHERE user_id = ${user.userId} AND track_id = ${trackId} ORDER BY played_at DESC`;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].played_at.getTime(), play.playedAt.getTime());
  });

  it("resolves track aliases when counting plays and reporting now playing for merged tracks", async () => {
    await mergeSong(mergedFromId, mergedIntoId);

    const play = await recordPlay(user.userId, mergedFromId);
    assert.ok(play);
    assert.equal(play.trackId, mergedIntoId);
    assert.equal(play.title, "Canonical Title");
    assert.equal(play.count, 3);

    const cookie = `soundscape_session=${await startSession(user.userId)}`;
    const response = await fetch(`${BASE_URL}/api/now-playing`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ trackId: mergedFromId }),
    });
    assert.equal(response.status, 200);
    const live = await getListening(user.userId);
    assert.equal(live?.trackId, mergedIntoId);
    assert.equal(live?.title, "Canonical Title");
  });
});
