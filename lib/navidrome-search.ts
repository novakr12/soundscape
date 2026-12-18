import { fold, slug, songTitle } from "./catalog";
import { fuzzyScore } from "./fuzzy";

const MAX_SEARCH_QUERIES = 4;

function normalize(text: string) {
  return fold(text)
    .replace(/[‘’`]/g, "'")
    .replace(/[‐‑–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function stripPunctuation(text: string) {
  return normalize(text)
    .replace(/[^\p{L}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string) {
  return normalize(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function squashFuzzy(score: number | null) {
  return score !== null && score > 0 ? (10 * score) / (score + 20) : 0;
}

function allTokensMatch(queryTokens: readonly string[], targetTokens: readonly string[]) {
  if (queryTokens.length === 0) return { exact: false, prefix: false };
  const exact = queryTokens.every((qt) => targetTokens.includes(qt));
  if (exact) return { exact: true, prefix: true };
  const prefix = queryTokens.every((qt) => targetTokens.some((tt) => tt.startsWith(qt)));
  return { exact: false, prefix };
}

/** Builds normalized and punctuation-relaxed fallback queries for Subsonic `search3`. */
export function navidromeSearchQueries(query: string): string[] {
  const trimmed = query.trim().replace(/\s+/g, " ");
  if (!trimmed) return [];

  const folded = fold(trimmed);
  const candidates = [
    trimmed,
    folded
      .replace(/["“”]/g, "")
      .replace(/[‘’`]/g, "'")
      .replace(/[‐‑–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim(),
    folded
      .replace(/['‘’`]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
    folded
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
    folded
      .replace(/['‘’`.]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
    songTitle(trimmed).trim(),
  ];

  const seen = new Set<string>();
  const queries: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push(candidate);
    if (queries.length >= MAX_SEARCH_QUERIES) break;
  }
  return queries;
}

type FinderSongQueryContext = {
  qNorm: string;
  qStrip: string;
  qSlug: string;
  qTokens: string[];
};

function songQueryContext(query: string): FinderSongQueryContext | null {
  const qNorm = normalize(query);
  if (!qNorm) return null;
  return {
    qNorm,
    qStrip: stripPunctuation(query),
    qSlug: slug(query),
    qTokens: tokenize(query),
  };
}

function scoreSongWithContext(
  query: string,
  ctx: FinderSongQueryContext,
  song: { title: string; artist: string },
): number {
  const titleNorm = normalize(song.title);
  const titleStrip = stripPunctuation(song.title);
  const titleSlug = slug(song.title);
  const cleanTitleSlug = slug(songTitle(song.title));
  const artistTitleNorm = normalize(`${song.artist} ${song.title}`);
  const titleArtistNorm = normalize(`${song.title} ${song.artist}`);
  const artistTitleStrip = stripPunctuation(`${song.artist} ${song.title}`);
  const titleArtistStrip = stripPunctuation(`${song.title} ${song.artist}`);

  let score = 0;
  if (titleNorm === ctx.qNorm) {
    score += 1000;
  } else if (
    (ctx.qStrip !== "" && titleStrip === ctx.qStrip) ||
    (ctx.qSlug !== "" && (titleSlug === ctx.qSlug || cleanTitleSlug === ctx.qSlug))
  ) {
    score += 800;
  } else if (
    artistTitleNorm === ctx.qNorm ||
    titleArtistNorm === ctx.qNorm ||
    (ctx.qStrip !== "" && (artistTitleStrip === ctx.qStrip || titleArtistStrip === ctx.qStrip))
  ) {
    score += 700;
  } else if (titleNorm.startsWith(ctx.qNorm) || (ctx.qStrip !== "" && titleStrip.startsWith(ctx.qStrip))) {
    score += 500;
  } else if (titleNorm.includes(ctx.qNorm) || (ctx.qStrip !== "" && titleStrip.includes(ctx.qStrip))) {
    score += 350;
  } else {
    const titleTokens = tokenize(song.title);
    const inTitle = allTokensMatch(ctx.qTokens, titleTokens);
    if (inTitle.exact) {
      score += 300;
    } else if (inTitle.prefix) {
      score += 200;
    } else {
      const combinedTokens = [...titleTokens, ...tokenize(song.artist)];
      const inBoth = allTokensMatch(ctx.qTokens, combinedTokens);
      if (inBoth.exact) score += 180;
      else if (inBoth.prefix) score += 120;
    }
  }

  return (
    score +
    squashFuzzy(fuzzyScore(query, song.title)) +
    0.25 * squashFuzzy(fuzzyScore(query, `${song.artist} ${song.title}`)) -
    Math.min(5, titleNorm.length * 0.04)
  );
}

/** Scores a finder song candidate on title and artist match quality. */
export function scoreFinderSong(query: string, song: { title: string; artist: string }): number {
  const ctx = songQueryContext(query);
  return ctx ? scoreSongWithContext(query, ctx, song) : 0;
}

/** Scores a finder artist candidate on the same tier scale as song titles. */
export function scoreFinderArtist(query: string, name: string): number {
  const qNorm = normalize(query);
  const nameNorm = normalize(name);
  if (!qNorm || !nameNorm) return 0;

  const qStrip = stripPunctuation(query);
  const nameStrip = stripPunctuation(name);
  const qSlug = slug(query);
  const nameSlug = slug(name);

  let tier = 0;
  if (nameNorm === qNorm) {
    tier = 1000;
  } else if ((qStrip !== "" && nameStrip === qStrip) || (qSlug !== "" && nameSlug === qSlug)) {
    tier = 800;
  } else if (nameNorm.startsWith(qNorm) || (qStrip !== "" && nameStrip.startsWith(qStrip))) {
    tier = 500;
  } else if (nameNorm.includes(qNorm) || (qStrip !== "" && nameStrip.includes(qStrip))) {
    tier = 350;
  } else {
    const inName = allTokensMatch(tokenize(query), tokenize(name));
    if (inName.exact) tier = 300;
    else if (inName.prefix) tier = 200;
    else if (fuzzyScore(query, name) !== null) tier = 100;
  }

  if (tier === 0) return 0;
  return tier + squashFuzzy(fuzzyScore(query, name)) - Math.min(5, nameNorm.length * 0.04);
}

function albumBaseTitle(title: string) {
  return title
    .trim()
    .replace(/\s*(?:\([^)]*\)|\[[^\]]*\])\s*$/g, "")
    .replace(/\s+:\s+.*$/, "")
    .trim();
}

/** Scores a finder album candidate on title and artist match quality without promoting artist-only hits. */
export function scoreFinderAlbum(query: string, album: { title: string; artist: string }): number {
  const ctx = songQueryContext(query);
  if (!ctx) return 0;

  const titleNorm = normalize(album.title);
  if (!titleNorm) return 0;
  const titleStrip = stripPunctuation(album.title);
  const titleSlug = slug(album.title);
  const cleanTitleSlug = slug(songTitle(album.title));
  const baseTitle = albumBaseTitle(album.title);
  const baseTitleNorm = normalize(baseTitle);
  const baseTitleStrip = stripPunctuation(baseTitle);
  const artistTitleNorm = normalize(`${album.artist} ${album.title}`);
  const titleArtistNorm = normalize(`${album.title} ${album.artist}`);
  const artistTitleStrip = stripPunctuation(`${album.artist} ${album.title}`);
  const titleArtistStrip = stripPunctuation(`${album.title} ${album.artist}`);

  let tier = 0;
  if (titleNorm === ctx.qNorm) {
    tier = 1000;
  } else if (
    (baseTitleNorm !== "" && baseTitleNorm === ctx.qNorm) ||
    (ctx.qStrip !== "" && baseTitleStrip === ctx.qStrip)
  ) {
    tier = 990;
  } else if (
    (ctx.qStrip !== "" && titleStrip === ctx.qStrip) ||
    (ctx.qSlug !== "" && (titleSlug === ctx.qSlug || cleanTitleSlug === ctx.qSlug))
  ) {
    tier = 800;
  } else if (
    artistTitleNorm === ctx.qNorm ||
    titleArtistNorm === ctx.qNorm ||
    (ctx.qStrip !== "" && (artistTitleStrip === ctx.qStrip || titleArtistStrip === ctx.qStrip))
  ) {
    tier = 700;
  } else if (titleNorm.startsWith(ctx.qNorm) || (ctx.qStrip !== "" && titleStrip.startsWith(ctx.qStrip))) {
    tier = 500;
  } else if (titleNorm.includes(` ${ctx.qNorm}`) || (ctx.qStrip !== "" && titleStrip.includes(` ${ctx.qStrip}`))) {
    tier = 350;
  } else {
    const titleTokens = tokenize(album.title);
    const inTitle = allTokensMatch(ctx.qTokens, titleTokens);
    if (inTitle.exact) {
      tier = 300;
    } else if (inTitle.prefix) {
      tier = 200;
    } else {
      const anyTitleTokenMatch = ctx.qTokens.some((qt) => titleTokens.some((tt) => tt.startsWith(qt)));
      if (anyTitleTokenMatch) {
        const combinedTokens = [...titleTokens, ...tokenize(album.artist)];
        const inBoth = allTokensMatch(ctx.qTokens, combinedTokens);
        if (inBoth.exact) tier = 180;
        else if (inBoth.prefix) tier = 120;
      }
      if (tier === 0 && fuzzyScore(query, album.title) !== null) {
        tier = 50;
      }
    }
  }

  if (tier === 0) return 0;
  const combinedBoost = tier < 800 ? 0.25 * squashFuzzy(fuzzyScore(query, `${album.artist} ${album.title}`)) : 0;
  return tier + squashFuzzy(fuzzyScore(query, album.title)) + combinedBoost - Math.min(5, titleNorm.length * 0.04);
}

/** Ranks Navidrome candidate songs so exact, stripped-punctuation, and prefix title matches lead. */
export function rankNavidromeSongs<T extends { title: string; artist: string; album?: string }>(
  query: string,
  songs: readonly T[],
): T[] {
  if (songs.length <= 1) return [...songs];
  const ctx = songQueryContext(query);
  if (!ctx) return [...songs];

  const scored = songs.map((song, index) => ({
    song,
    index,
    score: scoreSongWithContext(query, ctx, song),
  }));

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.song);
}
