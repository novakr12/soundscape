import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { slug } from "../../lib/catalog";
import { importListens } from "../../lib/imports";
import { setPrivate } from "../../lib/privacy";
import { searchArtists, searchSongs, searchUsers } from "../../lib/search";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const fan = testUser();
const hidden = testUser();
const artist = fan.artist;
const other = `${artist} Tribute`;
const collective = `The ${fan.run} Collective`;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

before(async () => {
  await createTestUser(fan.userId);
  await createTestUser(hidden.userId);
  await setPrivate(hidden.userId, true);
  await importListens(fan.userId, [
    { artist, title: `Zebra Crossing ${fan.run}`, playedAt: minutesAgo(30) },
    { artist, title: `Zebra Crossing ${fan.run}`, playedAt: minutesAgo(25) },
    { artist: other, title: `Zebra Crossing ${fan.run}`, playedAt: minutesAgo(20) },
    { artist, title: `Café Ünique ${fan.run}`, playedAt: minutesAgo(10) },
    { artist, title: `Marmalade Skyline ${fan.run}`, playedAt: minutesAgo(5) },
    { artist: collective, title: `Day on the Top ${fan.run} of the Hill`, playedAt: minutesAgo(45) },
    { artist: collective, title: `Day on the Top ${fan.run} of the Hill`, playedAt: minutesAgo(44) },
    { artist: collective, title: `Day on the Top ${fan.run} of the Hill`, playedAt: minutesAgo(43) },
    { artist, title: "The Top", playedAt: minutesAgo(40) },
    { artist, title: "Eternal War", playedAt: minutesAgo(39) },
    { artist, title: "Eternal War", playedAt: minutesAgo(38) },
    { artist, title: "Eternal War", playedAt: minutesAgo(37) },
    { artist, title: "War", playedAt: minutesAgo(36) },
    { artist, title: "B.Y.O.B.", playedAt: minutesAgo(35) },
    { artist, title: "Don’t Stop Me", playedAt: minutesAgo(34) },
  ]);
});

after(async () => {
  await removeTestUser(fan);
  await removeTestUser({ ...fan, artist: other });
  await removeTestUser({ ...fan, artist: collective });
  await removeTestUser(hidden);
  await closeConnections();
});

describe("search", () => {
  it("finds songs by the start of a word", async () => {
    const songs = await searchSongs(`zebr ${fan.run}`);
    assert.ok(songs.some((s) => s.title === `Zebra Crossing ${fan.run}`));
  });

  it("finds songs whatever the word order", async () => {
    const songs = await searchSongs(`${fan.run} crossing zebra`);
    assert.ok(songs.some((s) => s.title === `Zebra Crossing ${fan.run}`));
  });

  it("ignores accents", async () => {
    const songs = await searchSongs(`cafe unique ${fan.run}`);
    assert.equal(songs[0]?.title, `Café Ünique ${fan.run}`);
  });

  it("puts the song by a matching artist first", async () => {
    const songs = await searchSongs(`${other} zebra`);
    assert.equal(songs[0]?.artist, other);
    const plain = await searchSongs(`zebra crossing ${fan.run}`);
    assert.equal(plain[0]?.artist, artist);
    assert.equal(plain[0]?.plays, 2);
  });

  it("finds artists with their listeners and plays", async () => {
    const artists = await searchArtists(fan.run);
    const found = artists.find((a) => a.artistId === slug(artist));
    assert.equal(found?.name, artist);
    assert.equal(found?.plays, 11);
    assert.equal(found?.listeners, 1);
  });

  it("finds songs and artists despite a typo", async () => {
    const songs = await searchSongs(`marmlade skylne ${fan.run}`);
    assert.equal(songs[0]?.title, `Marmalade Skyline ${fan.run}`);
    const typo = artist.slice(0, 2) + artist.slice(3);
    const artists = await searchArtists(typo);
    assert.ok(
      artists.some((a) => a.name === artist),
      `${typo} found ${artists.map((a) => a.name)}`,
    );
  });

  it("keeps exact matches above near ones", async () => {
    const songs = await searchSongs(`zebra crossing ${fan.run}`);
    assert.equal(songs[0]?.title, `Zebra Crossing ${fan.run}`);
  });

  it("ranks exact short, common-word, and punctuated titles at the top", async () => {
    const topSongs = await searchSongs("The Top", 5);
    assert.equal(topSongs[0]?.title, "The Top");

    const warSongs = await searchSongs("War", 5);
    assert.equal(warSongs[0]?.title.toLowerCase(), "war");
    const warAt = warSongs.findIndex((s) => s.title === "War");
    const eternalAt = warSongs.findIndex((s) => s.title === "Eternal War");
    assert.ok(warAt >= 0 && (eternalAt < 0 || warAt < eternalAt));

    assert.equal((await searchSongs("B.Y.O.B.", 5))[0]?.title, "B.Y.O.B.");
    assert.equal((await searchSongs("dont stop me", 5))[0]?.title, "Don’t Stop Me");
    assert.equal((await searchSongs(`${artist} byob`, 5))[0]?.title, "B.Y.O.B.");
  });

  it("leaves very short words to exact matching", async () => {
    const songs = await searchSongs("zbr");
    assert.ok(!songs.some((s) => s.title === `Zebra Crossing ${fan.run}`));
  });

  it("answers the quick finder", async () => {
    const empty = await fetch(`${BASE_URL}/api/finder?q=a`);
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { songs: [], artists: [], albums: [], library: [] });
    const found = await fetch(`${BASE_URL}/api/finder?${new URLSearchParams({ q: `marmlade ${fan.run}` })}`);
    assert.equal(found.status, 200);
    const body = await found.json();
    assert.equal(body.songs[0]?.title, `Marmalade Skyline ${fan.run}`);
    assert.deepEqual(body.library, []);
  });

  it("copes with special characters", async () => {
    for (const text of ["zebra (", '"', "a:b", "*", "\\", "-", "AND OR NOT"]) {
      await assert.doesNotReject(searchSongs(text), `failed on ${text}`);
      await assert.doesNotReject(searchArtists(text), `failed on ${text}`);
    }
    assert.deepEqual(await searchSongs("   "), []);
  });

  it("finds public users and hides private ones from everyone else", async () => {
    assert.deepEqual(await searchUsers(fan.run, null), [fan.userId]);
    assert.deepEqual(await searchUsers(hidden.run, null), []);
    assert.deepEqual(await searchUsers(hidden.run, hidden.userId), [hidden.userId]);
    assert.deepEqual(await searchUsers("x", null), []);
  });
});
