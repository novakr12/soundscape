import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dedupeSearchSongs,
  finderAction,
  finderPages,
  findPages,
  mergeAndRankFinderSongs,
  mergeFinderAlbums,
  mergeFinderArtists,
  partitionFinderAlbums,
  partitionFinderArtists,
  rankPromotedFinderEntities,
  withoutRepeats,
} from "../lib/finder";
import { fold, fuzzyScore, fuzzySort } from "../lib/fuzzy";
import { scoreFinderAlbum, scoreFinderArtist } from "../lib/navidrome-search";

describe("fuzzyScore", () => {
  it("matches letters in order, like a fuzzy finder", () => {
    assert.notEqual(fuzzyScore("stng", "Settings"), null);
    assert.notEqual(fuzzyScore("rcm", "Recommendations"), null);
    assert.equal(fuzzyScore("tsg", "Settings"), null);
    assert.equal(fuzzyScore("xyz", "Settings"), null);
  });

  it("likes the start of words and letters in a row", () => {
    const start = fuzzyScore("set", "Settings") ?? 0;
    const middle = fuzzyScore("set", "Reset the queue") ?? 0;
    assert.ok(start > middle);
    const together = fuzzyScore("stat", "Stats") ?? 0;
    const apart = fuzzyScore("stat", "Settings that matter") ?? 0;
    assert.ok(together > apart);
  });

  it("ignores case, accents and spaces", () => {
    assert.equal(fold("Björk Café"), "bjork cafe");
    assert.notEqual(fuzzyScore("bjork", "Björk"), null);
    assert.notEqual(fuzzyScore("your prof", "Your profile"), null);
    assert.equal(fuzzyScore("", "Anything"), 0);
  });
});

describe("fuzzySort", () => {
  it("puts the best match first and drops the rest", () => {
    const pages = ["Stats", "Settings", "Search", "Import"];
    assert.deepEqual(
      fuzzySort("st", pages, (page) => page),
      ["Stats", "Settings"],
    );
    assert.deepEqual(
      fuzzySort("sett", pages, (page) => page),
      ["Settings"],
    );
  });
});

describe("finderPages", () => {
  it("offers account pages only to someone logged in", () => {
    const visitor = finderPages(null, false).map((page) => page.label);
    assert.ok(visitor.includes("Log in"));
    assert.ok(!visitor.includes("Settings"));
    const member = finderPages("ana", false);
    assert.ok(member.some((page) => page.label === "Settings"));
    assert.equal(member.find((page) => page.label === "Your profile")?.href, "/u/ana");
    assert.ok(!member.some((page) => page.label === "Admin"));
    assert.ok(finderPages("ana", true).some((page) => page.label === "Admin"));
  });

  it("doesn't list a Navidrome song twice", () => {
    const songs = [{ trackId: "a-1", title: "One", artist: "A", plays: 3 }];
    const library = [
      { trackId: "a-1", title: "One", artist: "A" },
      { trackId: "a-2", title: "Two", artist: "A", newSong: true },
    ];
    assert.deepEqual(
      withoutRepeats(library, songs).map((song) => song.trackId),
      ["a-2"],
    );
  });
});

describe("mergeAndRankFinderSongs", () => {
  it("ranks an exact unplayed track above a looser played track", () => {
    const songs = [{ trackId: "p-1", title: "Eternal War", artist: "Bolt Thrower", plays: 50 }];
    const library = [{ trackId: "u-1", songId: "nav-1", title: "War", artist: "Heaven Pierce Her", newSong: true }];
    const ranked = mergeAndRankFinderSongs("war", songs, library);
    assert.deepEqual(
      ranked.map((item) => item.track.trackId),
      ["u-1", "p-1"],
    );
  });

  it("breaks equal-score ties neutrally instead of preferring played tracks", () => {
    const songs = [{ trackId: "p-1", title: "Zebra", artist: "Artist B", plays: 99 }];
    const library = [{ trackId: "u-1", songId: "nav-1", title: "Zebra", artist: "Artist A", newSong: true }];
    const ranked = mergeAndRankFinderSongs("zebra", songs, library);
    assert.deepEqual(
      ranked.map((item) => item.track.trackId),
      ["u-1", "p-1"],
    );
  });

  it("deduplicates tracks present in both played songs and Navidrome library", () => {
    const songs = [{ trackId: "a-1", title: "One", artist: "Artist", plays: 4 }];
    const library = [{ trackId: "a-1", songId: "nav-1", title: "One", artist: "Artist", album: "Debut" }];
    const ranked = mergeAndRankFinderSongs("one", songs, library);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0]?.kind, "Song");
    assert.equal(ranked[0]?.track.songId, "nav-1");
    assert.equal(ranked[0]?.detail, "Artist · Debut");
  });

  it("collapses primary and featured/multi-artist variants while keeping remixes separate", () => {
    const songs = [
      { trackId: "pendulum-in-flames-self-vs-self", title: "Self vs. Self", artist: "Pendulum • In Flames", plays: 2 },
      { trackId: "pendulum-self-vs-self", title: "Self vs. Self", artist: "Pendulum", plays: 5 },
      { trackId: "pendulum-self-vs-self-remix", title: "Self vs. Self (Remix)", artist: "Pendulum", plays: 1 },
    ];
    const library = [
      {
        trackId: "pendulum-in-flames-self-vs-self",
        songId: "nav-self",
        title: "Self vs. Self (feat. In Flames)",
        artist: "Pendulum • In Flames",
        album: "Immersion",
        cover: "/covers/immersion.jpg",
      },
    ];
    const ranked = mergeAndRankFinderSongs("self vs self", songs, library);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0]?.artist, "Pendulum");
    assert.equal(ranked[0]?.title, "Self vs. Self");
    assert.equal(ranked[0]?.track.songId, "nav-self");
    assert.equal(ranked[0]?.detail, "Pendulum · Immersion");
    assert.equal(ranked[1]?.title, "Self vs. Self (Remix)");
  });

  it("prefers Navidrome and local covers over stale external covers", () => {
    const songs = [
      {
        trackId: "pendulum-self-vs-self",
        title: "Self vs. Self",
        artist: "Pendulum",
        cover: "https://cdn.example/rock-defiance.jpg",
        plays: 2,
      },
      {
        trackId: "pendulum-in-flames-self-vs-self",
        title: "Self vs. Self",
        artist: "Pendulum • In Flames",
        cover: "/api/cover/pendulum-in-flames-self-vs-self",
        plays: 7,
      },
    ];
    const songOnly = mergeAndRankFinderSongs("self vs self", songs, []);
    assert.equal(songOnly.length, 1);
    assert.equal(songOnly[0]?.artist, "Pendulum");
    assert.equal(songOnly[0]?.cover, "/api/cover/pendulum-in-flames-self-vs-self");

    const withNavidrome = mergeAndRankFinderSongs("self vs self", songs, [
      {
        trackId: "pendulum-self-vs-self",
        songId: "nav-self",
        title: "Self vs. Self",
        artist: "Pendulum",
        album: "Immersion",
        cover: "/api/music/cover/immersion",
      },
    ]);
    assert.equal(withNavidrome.length, 1);
    assert.equal(withNavidrome[0]?.cover, "/api/music/cover/immersion");
    assert.equal(withNavidrome[0]?.track.cover, "/api/music/cover/immersion");
  });
});

describe("dedupeSearchSongs", () => {
  it("collapses featured variants, sums plays, keeps remixes separate, and prefers Navidrome covers", () => {
    const songs = [
      {
        trackId: "pendulum-self-vs-self",
        title: "Self vs. Self",
        artist: "Pendulum",
        cover: "https://cdn.example/rock-defiance.jpg",
        plays: 2,
      },
      {
        trackId: "pendulum-in-flames-self-vs-self",
        title: "Self vs. Self",
        artist: "Pendulum • In Flames",
        cover: "/api/cover/pendulum-in-flames-self-vs-self",
        plays: 7,
      },
      {
        trackId: "pendulum-self-vs-self-remix",
        title: "Self vs. Self (Remix)",
        artist: "Pendulum",
        cover: "https://cdn.example/remix.jpg",
        plays: 1,
      },
    ];
    const dedupedWithoutLib = dedupeSearchSongs(songs);
    assert.equal(dedupedWithoutLib.length, 2);
    assert.deepEqual(dedupedWithoutLib[0], {
      trackId: "pendulum-self-vs-self",
      title: "Self vs. Self",
      artist: "Pendulum",
      cover: "/api/cover/pendulum-in-flames-self-vs-self",
      plays: 9,
    });
    assert.equal(dedupedWithoutLib[1]?.title, "Self vs. Self (Remix)");

    const dedupedWithLib = dedupeSearchSongs(songs, [
      {
        trackId: "pendulum-self-vs-self",
        songId: "nav-self",
        title: "Self vs. Self",
        artist: "Pendulum",
        album: "Immersion",
        cover: "/api/music/cover/immersion",
      },
    ]);
    assert.equal(dedupedWithLib[0]?.cover, "/api/music/cover/immersion");
    assert.equal(dedupedWithLib[0]?.plays, 9);
    assert.equal(dedupedWithLib[1]?.cover, "https://cdn.example/remix.jpg");
  });
});

describe("findPages", () => {
  const pages = finderPages("ana", false);
  const labels = (query: string) => findPages(query, pages).map((page) => page.label);

  it("matches page names loosely", () => {
    assert.deepEqual(labels("set"), ["Settings"]);
    assert.equal(labels("stng")[0], "Settings");
    assert.equal(labels("rec")[0], "Recommendations");
  });

  it("finds a page by what's on it", () => {
    assert.deepEqual(labels("levelling"), ["Settings"]);
    assert.deepEqual(labels("lastfm"), ["Import"]);
    assert.deepEqual(labels("wrapped"), ["Viewpoint"]);
    assert.deepEqual(labels("coer band"), []);
  });
});

describe("finderAction", () => {
  it("maps modifier keys to open, play, play next and add to queue", () => {
    assert.equal(finderAction({ shift: false, alt: false, ctrlOrMeta: false }), "open");
    assert.equal(finderAction({ shift: true, alt: false, ctrlOrMeta: false }), "play");
    assert.equal(finderAction({ shift: false, alt: true, ctrlOrMeta: false }), "next");
    assert.equal(finderAction({ shift: false, alt: false, ctrlOrMeta: true }), "queue");
  });
});

describe("artist ranking and promotion", () => {
  it("scores matching artists strongly and rejects unrelated partial-word hits", () => {
    assert.ok(scoreFinderArtist("conway the machine", "Conway the Machine") >= 1000);
    assert.ok(scoreFinderArtist("conway", "Conway the Machine") >= 500);
    assert.equal(scoreFinderArtist("conway the machine", "Machine Girl"), 0);
  });

  it("merges played and unplayed Navidrome artists cleanly with neutral ties", () => {
    const merged = mergeFinderArtists(
      "alpha",
      [
        { artistId: "alpha-b", name: "Alpha B", photo: true, plays: 80, listeners: 4 },
        { artistId: "conway", name: "Conway the Machine", photo: false, plays: 5, listeners: 1 },
      ],
      [
        { artistId: "alpha-a", name: "Alpha A", cover: "/c/a", photo: false, plays: 0, listeners: 0 },
        { artistId: "conway", name: "Conway the Machine", cover: "/c/conway", photo: false, plays: 0, listeners: 0 },
      ],
    );
    assert.equal(merged[0]?.name, "Alpha A");
    assert.equal(merged[1]?.name, "Alpha B");
    const conway = merged.find((artist) => artist.artistId === "conway");
    assert.equal(conway?.plays, 5);
    assert.equal(conway?.cover, "/c/conway");
  });

  it("pushes matching artists ahead of songs while keeping exact song hits above prefix artists", () => {
    const conwaySongs = mergeAndRankFinderSongs(
      "conway the machine",
      [{ trackId: "t1", title: "Conway Intro", artist: "Conway the Machine", plays: 10 }],
      [{ trackId: "t2", songId: "s2", title: "Scatter Brain", artist: "Conway the Machine", newSong: true }],
    );
    const conwayPartition = partitionFinderArtists(
      "conway the machine",
      [
        { artistId: "machine-girl", name: "Machine Girl", photo: false, plays: 20, listeners: 1 },
        { artistId: "conway-the-machine", name: "Conway the Machine", photo: false, plays: 0, listeners: 0 },
      ],
      conwaySongs,
    );
    assert.deepEqual(
      conwayPartition.promoted.map((artist) => artist.name),
      ["Conway the Machine"],
    );
    assert.deepEqual(
      conwayPartition.rest.map((artist) => artist.name),
      ["Machine Girl"],
    );

    const warSongs = mergeAndRankFinderSongs("war", [{ trackId: "w1", title: "War", artist: "IDLES", plays: 3 }], []);
    const warPrefixPartition = partitionFinderArtists(
      "war",
      [{ artistId: "warlock", name: "Warlock", photo: false, plays: 15, listeners: 2 }],
      warSongs,
    );
    assert.deepEqual(warPrefixPartition.promoted, []);
    assert.deepEqual(
      warPrefixPartition.rest.map((artist) => artist.name),
      ["Warlock"],
    );

    const warExactPartition = partitionFinderArtists(
      "war",
      [{ artistId: "war", name: "War", photo: false, plays: 15, listeners: 2 }],
      warSongs,
    );
    assert.deepEqual(
      warExactPartition.promoted.map((artist) => artist.name),
      ["War"],
    );
  });
});

describe("album ranking and promotion", () => {
  it("merges played and unplayed Navidrome albums cleanly and prefers local covers", () => {
    const merged = mergeFinderAlbums(
      "immersion",
      [
        {
          albumId: "pendulum-immersion",
          title: "Immersion",
          artist: "Pendulum",
          cover: "https://cdn.example/external.jpg",
          plays: 4,
        },
      ],
      [
        {
          albumId: "pendulum-immersion",
          title: "Immersion",
          artist: "Pendulum",
          cover: "/api/navidrome/cover/al-1",
          plays: 0,
          href: "/music?album=al-1",
        },
        {
          albumId: "other-immersion-remix",
          title: "Immersion Remixes",
          artist: "Pendulum",
          plays: 0,
          href: "/music?album=al-2",
        },
      ],
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.title, "Immersion");
    assert.equal(merged[0]?.plays, 4);
    assert.equal(merged[0]?.cover, "/api/navidrome/cover/al-1");
    assert.equal(merged[1]?.title, "Immersion Remixes");
  });

  it("promotes matching albums ahead of songs while ignoring artist-only queries", () => {
    const albumSongs = mergeAndRankFinderSongs(
      "taking tiger mountain",
      [{ trackId: "eno-1", title: "Taking Tiger Mountain", artist: "Brian Eno", plays: 3 }],
      [
        {
          trackId: "eno-2",
          songId: "s-2",
          title: "Burning Airlines Give You So Much More",
          artist: "Brian Eno",
          album: "Taking Tiger Mountain (by Strategy)",
          newSong: true,
        },
      ],
    );
    const tigerAlbum = {
      albumId: "brian-eno-taking-tiger-mountain-by-strategy",
      title: "Taking Tiger Mountain (by Strategy)",
      artist: "Brian Eno",
      plays: 1,
    };
    const partition = partitionFinderAlbums("taking tiger mountain", [tigerAlbum], albumSongs);
    assert.deepEqual(
      partition.promoted.map((album) => album.title),
      ["Taking Tiger Mountain (by Strategy)"],
    );

    const exactAlbumSongs = mergeAndRankFinderSongs(
      "immersion",
      [{ trackId: "p-1", title: "Immersion", artist: "Pendulum", plays: 5 }],
      [],
    );
    const exactPartition = partitionFinderAlbums(
      "immersion",
      [{ albumId: "pendulum-immersion", title: "Immersion", artist: "Pendulum", plays: 0 }],
      exactAlbumSongs,
    );
    assert.deepEqual(
      exactPartition.promoted.map((album) => album.title),
      ["Immersion"],
    );

    // Pure artist query scores 0 for albums whose title doesn't match, keeping Artist first.
    assert.equal(scoreFinderAlbum("pendulum", { title: "Immersion", artist: "Pendulum" }), 0);
    const artistOnlySongs = mergeAndRankFinderSongs(
      "pendulum",
      [{ trackId: "p-2", title: "Watercolour", artist: "Pendulum", plays: 2 }],
      [],
    );
    const artistOnlyPartition = partitionFinderAlbums(
      "pendulum",
      [{ albumId: "pendulum-immersion", title: "Immersion", artist: "Pendulum", plays: 2 }],
      artistOnlySongs,
    );
    assert.deepEqual(artistOnlyPartition.promoted, []);

    // On an equal exact score between an Artist and self-titled Album, Artist still leads.
    const ranked = rankPromotedFinderEntities(
      "weezer",
      [{ artistId: "weezer", name: "Weezer", photo: false, plays: 10, listeners: 2 }],
      [{ albumId: "weezer-weezer", title: "Weezer", artist: "Weezer", plays: 5 }],
    );
    assert.deepEqual(
      ranked.map((entry) => entry.kind),
      ["artist", "album"],
    );
  });
});
