import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { artistIdFor } from "../../lib/catalog";
import { importListens } from "../../lib/imports";
import { mergeArtist } from "../../lib/library-edits";
import { checkNewReleases, newReleasesFor } from "../../lib/new-releases";
import { listNotifications, notificationMessage, pushesSent } from "../../lib/notifications";
import { sql } from "../../lib/postgres";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

const user = testUser();
const userB = testUser();
const userBoth = testUser();
const MBID = "33333333-3333-3333-3333-333333333333";
const MBID_B = "44444444-4444-4444-4444-444444444444";
const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10);
let server: Server;
const asked: string[] = [];

before(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "", "http://localhost");
    if (url.pathname !== "/ws/2/release-group") {
      response.statusCode = 404;
      return response.end();
    }
    const query = url.searchParams.get("query") ?? "";
    asked.push(query);
    if (query.includes(`arid:${MBID_B}`)) {
      return response.end(
        JSON.stringify({
          "release-groups": [
            { id: "rg-joint", title: "Joint Album", "primary-type": "Album", "first-release-date": daysAgo(1) },
          ],
        }),
      );
    }
    response.end(
      JSON.stringify({
        "release-groups": [
          { id: "rg-new", title: "Brand New Record", "primary-type": "Album", "first-release-date": daysAgo(3) },
          { id: "rg-joint", title: "Joint Album", "primary-type": "Album", "first-release-date": daysAgo(1) },
          { id: "rg-old", title: "Old Record", "primary-type": "Album", "first-release-date": daysAgo(400) },
          {
            id: "rg-live",
            title: "Live Record",
            "primary-type": "Album",
            "secondary-types": ["Live"],
            "first-release-date": daysAgo(2),
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.MUSICBRAINZ_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ws/2`;
  process.env.MUSICBRAINZ_REQUEST_GAP_MS = "0";
  await createTestUser(user.userId);
  await createTestUser(userB.userId);
  await createTestUser(userBoth.userId);
  await importListens(user.userId, [
    { artist: user.artist, title: "Favourite", playedAt: new Date(Date.now() - 120_000) },
    { artist: user.artist, title: "Favourite", playedAt: new Date(Date.now() - 60_000) },
  ]);
  await importListens(userB.userId, [
    { artist: userB.artist, title: "Co-Author Song", playedAt: new Date(Date.now() - 120_000) },
  ]);
  await importListens(userBoth.userId, [
    { artist: user.artist, title: "Favourite", playedAt: new Date(Date.now() - 180_000) },
    { artist: userB.artist, title: "Co-Author Song", playedAt: new Date(Date.now() - 120_000) },
    { artist: userB.artist, title: "Co-Author Song", playedAt: new Date(Date.now() - 60_000) },
  ]);
  await sql`UPDATE artists SET mbid = ${MBID} WHERE id = ${artistIdFor(user.artist)}`;
  await sql`UPDATE artists SET mbid = ${MBID_B} WHERE id = ${artistIdFor(userB.artist)}`;
});

after(async () => {
  server.close();
  await sql`DELETE FROM new_releases WHERE artist_id = ANY(${[artistIdFor(user.artist), artistIdFor(userB.artist)]})`;
  await removeTestUser(user);
  await removeTestUser(userB);
  await removeTestUser(userBoth);
  await closeConnections();
});

describe("new releases", () => {
  it("finds a new album by an artist you play and tells you once", async () => {
    const artistId = artistIdFor(user.artist);
    const first = await checkNewReleases(NOW, [artistId]);
    assert.deepEqual(first, { checked: 1, found: 2 });
    assert.match(asked[0], new RegExp(`arid:${MBID}`));

    const releases = await newReleasesFor(user.userId);
    assert.deepEqual(
      releases.map((release) => [release.title, release.kind, release.artist]),
      [
        ["Joint Album", "Album", user.artist],
        ["Brand New Record", "Album", user.artist],
      ],
    );

    await pushesSent();
    const notifications = (await listNotifications(user.userId)).filter((n) => n.kind === "release");
    assert.equal(notifications.length, 2);
    const soloNotification = notifications.find((n) => n.release?.mbid === "rg-new");
    assert.ok(soloNotification);
    assert.deepEqual(notificationMessage(user.userId, soloNotification), {
      title: `New album from ${user.artist}`,
      body: "Brand New Record",
      url: `/artist/${encodeURIComponent(artistId)}`,
    });

    assert.deepEqual(await checkNewReleases(NOW, [artistId]), { checked: 0, found: 0 });
    await sql`UPDATE artists SET releases_checked_at = NULL WHERE id = ${artistId}`;
    assert.deepEqual(await checkNewReleases(NOW, [artistId]), { checked: 1, found: 0 });
    assert.equal((await listNotifications(user.userId)).filter((n) => n.kind === "release").length, 2);
  });

  it("announces and shows joint albums to listeners of both artists without duplicating entries", async () => {
    const artistA = artistIdFor(user.artist);
    const artistB = artistIdFor(userB.artist);
    const second = await checkNewReleases(NOW, [artistB]);
    assert.deepEqual(second, { checked: 1, found: 1 });

    // Listener of artist B only sees the joint album and gets notified.
    const releasesForB = await newReleasesFor(userB.userId);
    assert.deepEqual(
      releasesForB.map((release) => [release.mbid, release.artist]),
      [["rg-joint", userB.artist]],
    );
    const notificationsForB = (await listNotifications(userB.userId)).filter((n) => n.kind === "release");
    assert.equal(notificationsForB.length, 1);

    // Listener of both artists sees the joint album once (attributed to the artist they play more) and gets one alert.
    const releasesForBoth = await newReleasesFor(userBoth.userId);
    assert.deepEqual(
      releasesForBoth.map((release) => [release.mbid, release.artist]),
      [
        ["rg-joint", userB.artist],
        ["rg-new", user.artist],
      ],
    );
    const jointAlertsForBoth = (await listNotifications(userBoth.userId)).filter(
      (n) => n.kind === "release" && n.release?.mbid === "rg-joint",
    );
    assert.equal(jointAlertsForBoth.length, 1);

    // Merging two artists who share a joint release must not hit a primary key conflict.
    await mergeArtist(artistB, artistA);
    const mergedRows = await sql`SELECT mbid, artist_id FROM new_releases WHERE mbid = 'rg-joint'`;
    assert.deepEqual(
      mergedRows.map((row) => [row.mbid, row.artist_id]),
      [["rg-joint", artistA]],
    );
  });
});
