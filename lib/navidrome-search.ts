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

/** Ranks Navidrome candidate songs so exact, stripped-punctuation, and prefix title matches lead. */
export function rankNavidromeSongs<T extends { title: string; artist: string; album?: string }>(
  query: string,
  songs: readonly T[],
): T[] {
  if (songs.length <= 1) return [...songs];
  const qNorm = normalize(query);
  if (!qNorm) return [...songs];

  const qStrip = stripPunctuation(query);
  const qSlug = slug(query);
  const qTokens = tokenize(query);

  const scored = songs.map((song, index) => {
    const titleNorm = normalize(song.title);
    const titleStrip = stripPunctuation(song.title);
    const titleSlug = slug(song.title);
    const cleanTitleSlug = slug(songTitle(song.title));
    const artistTitleNorm = normalize(`${song.artist} ${song.title}`);
    const titleArtistNorm = normalize(`${song.title} ${song.artist}`);
    const artistTitleStrip = stripPunctuation(`${song.artist} ${song.title}`);
    const titleArtistStrip = stripPunctuation(`${song.title} ${song.artist}`);

    let score = 0;
    if (titleNorm === qNorm) {
      score += 1000;
    } else if (
      (qStrip !== "" && titleStrip === qStrip) ||
      (qSlug !== "" && (titleSlug === qSlug || cleanTitleSlug === qSlug))
    ) {
      score += 800;
    } else if (
      artistTitleNorm === qNorm ||
      titleArtistNorm === qNorm ||
      (qStrip !== "" && (artistTitleStrip === qStrip || titleArtistStrip === qStrip))
    ) {
      score += 700;
    } else if (titleNorm.startsWith(qNorm) || (qStrip !== "" && titleStrip.startsWith(qStrip))) {
      score += 500;
    } else if (titleNorm.includes(qNorm) || (qStrip !== "" && titleStrip.includes(qStrip))) {
      score += 350;
    } else {
      const titleTokens = tokenize(song.title);
      const inTitle = allTokensMatch(qTokens, titleTokens);
      if (inTitle.exact) {
        score += 300;
      } else if (inTitle.prefix) {
        score += 200;
      } else {
        const combinedTokens = [...titleTokens, ...tokenize(song.artist)];
        const inBoth = allTokensMatch(qTokens, combinedTokens);
        if (inBoth.exact) score += 180;
        else if (inBoth.prefix) score += 120;
      }
    }

    score +=
      squashFuzzy(fuzzyScore(query, song.title)) +
      0.25 * squashFuzzy(fuzzyScore(query, `${song.artist} ${song.title}`)) -
      Math.min(5, titleNorm.length * 0.04);

    return { song, index, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.song);
}
