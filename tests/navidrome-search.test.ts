import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { navidromeSearchQueries, rankNavidromeSongs } from "../lib/navidrome-search";

describe("navidromeSearchQueries", () => {
  it("keeps plain queries to a single search request", () => {
    assert.deepEqual(navidromeSearchQueries("Zebra Crossing"), ["Zebra Crossing"]);
    assert.deepEqual(navidromeSearchQueries("   "), []);
  });

  it("generates folded and punctuation-relaxed fallbacks capped at 4", () => {
    const accented = navidromeSearchQueries("Café Ünique");
    assert.equal(accented[0], "Café Ünique");
    assert.ok(accented.includes("cafe unique"));

    const contraction = navidromeSearchQueries("Don’t Stop");
    assert.equal(contraction[0], "Don’t Stop");
    assert.ok(contraction.includes("don't stop"));
    assert.ok(contraction.includes("dont stop"));
    assert.ok(contraction.includes("don t stop"));
    assert.ok(contraction.length <= 4);

    const dotted = navidromeSearchQueries("B.Y.O.B.");
    assert.equal(dotted[0], "B.Y.O.B.");
    assert.ok(dotted.includes("b y o b"));
    assert.ok(dotted.includes("byob"));

    const slash = navidromeSearchQueries("5/4");
    assert.equal(slash[0], "5/4");
    assert.ok(slash.includes("5 4"));

    const plus = navidromeSearchQueries("A+");
    assert.equal(plus[0], "A+");
    assert.ok(plus.includes("a"));

    const cleaned = navidromeSearchQueries("Running Up That Hill (2011 Remaster) (feat. Kate Bush)");
    assert.ok(cleaned.length <= 4);
    assert.ok(cleaned.includes("Running Up That Hill"));
  });
});

describe("rankNavidromeSongs", () => {
  it("puts exact short and common-word titles before longer or alphabetically earlier matches", () => {
    const rankedWar = rankNavidromeSongs("WAR", [
      { title: "A War on Everything", artist: "Artist A" },
      { title: "Eternal War", artist: "Bolt Thrower" },
      { title: "War on War", artist: "Wilco" },
      { title: "WAR", artist: "Heaven Pierce Her" },
    ]);
    assert.equal(rankedWar[0]?.title, "WAR");

    const rankedOne = rankNavidromeSongs("One", [
      { title: "Another One Bites the Dust", artist: "Queen" },
      { title: "One More Time", artist: "Daft Punk" },
      { title: "One", artist: "Ghostface Killah" },
    ]);
    assert.equal(rankedOne[0]?.title, "One");

    const rankedTop = rankNavidromeSongs("The Top", [
      { title: "On the Top of the World", artist: "Someone" },
      { title: "The Top of the Mountain", artist: "Someone Else" },
      { title: "The Top", artist: "Ken Blast" },
    ]);
    assert.equal(rankedTop[0]?.title, "The Top");

    const rankedIntro = rankNavidromeSongs("Intro", [
      { title: "R4 (Intro)", artist: "Big K.R.I.T." },
      { title: "Gates to the Shadowzone (Intro)", artist: "Worm" },
      { title: "Intro", artist: "HOME" },
    ]);
    assert.equal(rankedIntro[0]?.title, "Intro");
  });

  it("matches stripped punctuation, contractions, artist+title, prefix, and contains in tier order", () => {
    assert.equal(
      rankNavidromeSongs("blood", [
        { title: "Blood and Thunder", artist: "Mastodon" },
        { title: "BLOOD.", artist: "Kendrick Lamar" },
      ])[0]?.title,
      "BLOOD.",
    );

    assert.equal(
      rankNavidromeSongs("dont you love me", [
        { title: "I Think You Love Me Too Much", artist: "Other" },
        { title: "Don’t You Love Me", artist: "Lucki" },
      ])[0]?.title,
      "Don’t You Love Me",
    );

    assert.equal(
      rankNavidromeSongs("Kanye West All Day", [
        { title: "All day", artist: "OsamaSon" },
        { title: "All Day", artist: "Kanye West" },
      ])[0]?.artist,
      "Kanye West",
    );

    const tiers = rankNavidromeSongs("Skyline", [
      { title: "Neon Over Skyline Avenue", artist: "A" },
      { title: "Skyline Avenue", artist: "B" },
      { title: "Skyline", artist: "C" },
      { title: "Clouds", artist: "Skyline Band" },
    ]);
    assert.deepEqual(
      tiers.map((song) => song.title),
      ["Skyline", "Skyline Avenue", "Neon Over Skyline Avenue", "Clouds"],
    );
  });

  it("does not let raw fuzzy score on long titles override an exact match", () => {
    const query = "Something Very Specific And Long Enough For Big Fuzzy Bonus";
    const ranked = rankNavidromeSongs(query, [
      { title: `${query} (Deluxe Remastered Bonus Track Edition)`, artist: "Band" },
      { title: query, artist: "Band" },
    ]);
    assert.equal(ranked[0]?.title, query);
  });
});
