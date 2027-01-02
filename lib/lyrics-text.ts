import { artistParts, fold, mainArtist, songArtist, songTitle } from "./catalog";

export type LyricLine = { at?: number; text: string };
export type Lyrics = { synced: boolean; instrumental?: boolean; lines: LyricLine[]; source: "navidrome" | "lrclib" };

const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const MOST_LINES = 1000;

export function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(STAMP)];
    if (stamps.length === 0) continue;
    const words = raw.replace(STAMP, "").trim();
    for (const stamp of stamps) {
      const seconds = Number(stamp[1]) * 60 + Number(stamp[2].replace(":", "."));
      if (Number.isFinite(seconds)) lines.push({ at: Math.round(seconds * 100) / 100, text: words });
    }
  }
  return lines.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, MOST_LINES);
}

export function plainLines(text: string): LyricLine[] {
  return text
    .split(/\r?\n/)
    .map((line) => ({ text: line.trim() }))
    .slice(0, MOST_LINES);
}

type StructuredLine = { start?: unknown; value?: unknown };
type Structured = { synced?: unknown; offset?: unknown; line?: StructuredLine[] };

export function fromNavidrome(list: Structured[] | undefined): Lyrics | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  const chosen = list.find((entry) => entry.synced === true) ?? list[0];
  const offset = typeof chosen.offset === "number" && Number.isFinite(chosen.offset) ? chosen.offset : 0;
  const lines = (chosen.line ?? []).flatMap((line): LyricLine[] => {
    const text = typeof line.value === "string" ? line.value.trim() : "";
    if (chosen.synced !== true) return [{ text }];
    if (typeof line.start !== "number") return [];
    // OpenSubsonic offset: positive means lyrics appear sooner, negative means later.
    return [{ at: Math.max(0, (line.start - offset) / 1000), text }];
  });
  if (lines.every((line) => line.text === "")) return null;
  return { synced: chosen.synced === true, lines: lines.slice(0, MOST_LINES), source: "navidrome" };
}

export function fromSubsonicLyrics(raw: { value?: unknown } | undefined): Lyrics | null {
  const value = typeof raw?.value === "string" ? raw.value.trim() : "";
  if (!value) return null;
  const timed = parseLrc(value);
  if (timed.length > 0) return { synced: true, lines: timed, source: "navidrome" };
  const lines = plainLines(value).filter((line) => line.text !== "");
  return lines.length > 0 ? { synced: false, lines, source: "navidrome" } : null;
}

export type LrclibHit = {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

export type LrclibTarget = {
  artist?: string;
  title?: string;
  album?: string;
  seconds?: number;
};

const EXTRA_NOISE = new RegExp(
  `^(?:${[
    String.raw`(?:deluxe|expanded|special|collector'?s|anniversary|super\s+deluxe)(?:\s+(?:edition|version))?`,
    String.raw`bonus\s+track(?:\s+version)?`,
    String.raw`from\s+["“].+["”]`,
    String.raw`(?:original\s+motion\s+picture\s+)?soundtrack`,
    String.raw`(?:official|lyric|music)\s+(?:video|audio)`,
    String.raw`(?:original|extended|club)\s+mix`,
    "extended",
    "version",
  ].join("|")})$`,
  "i",
);
const TRAILING_GROUP = /\s*[([]([^()[\]]*)[)\]]\s*$/;
const TRAILING_HYPHEN = /\s+-\s+([^-]+)$/;
const ANY_GROUP = /\s*[([][^()[\]]*[)\]]/g;
const FEATURED_MARKER = /(?:^|[\s([,;:-])(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)/gi;
const FEATURED_SPLIT = /\s*(?:,|&|;|\band\b|\bwith\b|\bx\b)\s*/i;

const VARIANT_KEYWORDS = [
  "remix",
  "live",
  "acoustic",
  "karaoke",
  "dub",
  "instrumental",
  "sped up",
  "slowed",
  "radio edit",
  "extended",
  "demo",
] as const;

const DISRUPTIVE_VARIANTS = new Set<string>([
  "remix",
  "live",
  "acoustic",
  "karaoke",
  "dub",
  "sped up",
  "slowed",
  "demo",
  "instrumental",
]);

function normalizeQuotesAndDashes(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForMatch(text: string): string {
  return fold(normalizeQuotesAndDashes(text))
    .replace(/[']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokensOf(normalized: string): string[] {
  return normalized ? normalized.split(" ").filter(Boolean) : [];
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

function allTokensPresent(shorter: string[], longer: string[]): boolean {
  if (shorter.length === 0 || longer.length === 0) return false;
  const set = new Set(longer);
  return shorter.every((token) => set.has(token));
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared++;
  }
  return shared / (setA.size + setB.size - shared);
}

function stripNoiseSuffixes(title: string): string {
  let current = title;
  for (;;) {
    const match = current.match(TRAILING_GROUP) ?? current.match(TRAILING_HYPHEN);
    const label = match?.[1].trim() ?? "";
    if (!match || !EXTRA_NOISE.test(label)) return current;
    current = current.slice(0, match.index).trim();
  }
}

export function cleanSearchTitle(title: string): string {
  const normalized = normalizeQuotesAndDashes(title);
  const base = songTitle(normalized);
  const cleaned = stripNoiseSuffixes(base);
  return cleaned.trim() || normalized;
}

export function coreTitle(title: string): string {
  const cleaned = cleanSearchTitle(title);
  const stripped = cleaned.replace(ANY_GROUP, "").replace(/\s+/g, " ").trim();
  return stripped || cleaned;
}

export function extractFeatured(text: string | undefined): string[] {
  if (!text) return [];
  const normalized = normalizeQuotesAndDashes(text);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of normalized.matchAll(FEATURED_MARKER)) {
    const segment = match[1].trim();
    for (const part of segment.split(FEATURED_SPLIT)) {
      const name = part.trim();
      const key = normalizeForMatch(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      found.push(name);
    }
  }
  return found;
}

export function buildLrclibQueries(facts: { artist: string; title: string; album?: string }): Record<string, string>[] {
  const artist = facts.artist.trim();
  const title = facts.title.trim();
  const album = facts.album?.trim() || undefined;
  const primary = mainArtist(artist);
  const cleanedTitle = cleanSearchTitle(title);
  const core = coreTitle(title);

  const artistTitleNorm = normalizeForMatch(`${artist} ${title}`);
  const albumFeatured = extractFeatured(album).filter((name) => {
    const norm = normalizeForMatch(name);
    return norm && !containsWholePhrase(artistTitleNorm, norm);
  });

  const queries: Record<string, string>[] = [];
  const seen = new Set<string>();
  const add = (params: Record<string, string>) => {
    if (queries.length >= 4) return;
    const key = Object.entries(params)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${normalizeForMatch(v)}`)
      .join("&");
    if (!key || seen.has(key)) return;
    seen.add(key);
    queries.push(params);
  };

  if (album) add({ artist_name: artist, track_name: title, album_name: album });
  add({ artist_name: artist, track_name: title });
  if (
    normalizeForMatch(primary) !== normalizeForMatch(artist) ||
    normalizeForMatch(cleanedTitle) !== normalizeForMatch(title)
  ) {
    add({ artist_name: primary, track_name: cleanedTitle });
  }
  if (albumFeatured.length > 0) {
    add({ q: `${primary} ${core} ${albumFeatured.join(" ")}` });
  }
  add({ q: `${primary} ${core}` });

  return queries.slice(0, 4);
}

function artistMatchScore(targetArtist: string, hitArtist: string): number | null {
  const normTarget = normalizeForMatch(targetArtist);
  const normHit = normalizeForMatch(hitArtist);
  if (!normTarget || !normHit) return 0;
  if (normTarget === normHit) return 80;
  if (containsWholePhrase(normTarget, normHit) || containsWholePhrase(normHit, normTarget)) return 50;

  const targetParts = artistParts(targetArtist).map(normalizeForMatch).filter(Boolean);
  const hitParts = artistParts(hitArtist).map(normalizeForMatch).filter(Boolean);
  if (targetParts.some((tp) => hitParts.some((hp) => tp === hp))) return 50;

  const targetClean = normalizeForMatch(songArtist(targetArtist));
  const hitClean = normalizeForMatch(songArtist(hitArtist));
  if (targetClean && hitClean && targetClean === hitClean) return 60;

  const tTokens = tokensOf(targetClean || normTarget);
  const hTokens = tokensOf(hitClean || normHit);
  const [shorter, longer] = tTokens.length <= hTokens.length ? [tTokens, hTokens] : [hTokens, tTokens];
  if (allTokensPresent(shorter, longer)) return 50;

  return null;
}

function titleMatchScore(targetTitle: string, hitTitle: string): number | null {
  const tRaw = normalizeForMatch(targetTitle);
  const hRaw = normalizeForMatch(hitTitle);
  if (!tRaw || !hRaw) return 0;
  if (tRaw === hRaw) return 120;

  const tClean = normalizeForMatch(cleanSearchTitle(targetTitle));
  const hClean = normalizeForMatch(cleanSearchTitle(hitTitle));
  if (tClean && hClean && tClean === hClean) return 100;

  const tCore = normalizeForMatch(coreTitle(targetTitle));
  const hCore = normalizeForMatch(coreTitle(hitTitle));
  if (tCore && hCore && tCore === hCore) return 80;

  if (containsWholePhrase(tCore, hCore) || containsWholePhrase(hCore, tCore)) return 40;

  const tTokens = tokensOf(tCore || tClean || tRaw);
  const hTokens = tokensOf(hCore || hClean || hRaw);
  const [shorter, longer] = tTokens.length <= hTokens.length ? [tTokens, hTokens] : [hTokens, tTokens];
  if (allTokensPresent(shorter, longer) || jaccard(tTokens, hTokens) >= 0.5) return 40;

  return null;
}

function albumMatchScore(targetAlbum: string | undefined, hitAlbum: string | undefined): number {
  if (!targetAlbum || !hitAlbum) return 0;
  const tNorm = normalizeForMatch(targetAlbum);
  const hNorm = normalizeForMatch(hitAlbum);
  if (!tNorm || !hNorm) return 0;
  if (tNorm === hNorm) return 80;
  const tCore = normalizeForMatch(coreTitle(targetAlbum));
  const hCore = normalizeForMatch(coreTitle(hitAlbum));
  if (
    (tCore && hCore && tCore === hCore) ||
    containsWholePhrase(tNorm, hNorm) ||
    containsWholePhrase(hNorm, tNorm) ||
    containsWholePhrase(tCore, hCore) ||
    containsWholePhrase(hCore, tCore)
  ) {
    return 40;
  }
  return 0;
}

function variantsIn(text: string): Set<string> {
  const norm = normalizeForMatch(text);
  const found = new Set<string>();
  for (const keyword of VARIANT_KEYWORDS) {
    if (containsWholePhrase(norm, keyword)) found.add(keyword);
  }
  return found;
}

function featuredAlignmentScore(target: LrclibTarget, hit: LrclibHit): number {
  const featured = new Set<string>();
  for (const source of [target.artist, target.title, target.album]) {
    for (const name of extractFeatured(source)) {
      const norm = normalizeForMatch(name);
      if (norm) featured.add(norm);
    }
  }
  if (featured.size === 0) return 0;
  const hitText = normalizeForMatch([hit.artistName, hit.trackName, hit.albumName].filter(Boolean).join(" "));
  for (const norm of featured) {
    if (containsWholePhrase(hitText, norm)) return 120;
  }
  return 0;
}

function durationScore(diff: number): number {
  const bonus = diff <= 1 ? 250 : diff <= 3 ? 200 : diff <= 5 ? 140 : diff <= 8 ? 80 : diff <= 12 ? 30 : 0;
  return bonus - diff * 5;
}

type SelectedMatch = { lyrics: Lyrics; score: number; durationDiff?: number };

function selectLrclibMatch(hits: LrclibHit[], targetOrSeconds?: number | LrclibTarget): SelectedMatch | null {
  const target: LrclibTarget =
    typeof targetOrSeconds === "number" ? { seconds: targetOrSeconds } : (targetOrSeconds ?? {});
  const targetSeconds =
    typeof target.seconds === "number" && Number.isFinite(target.seconds) && target.seconds > 0
      ? target.seconds
      : undefined;
  const targetVariants = variantsIn([target.title, target.album].filter(Boolean).join(" "));

  let best: SelectedMatch | null = null;

  for (const hit of hits) {
    let artistScore = 0;
    if (target.artist?.trim() && hit.artistName?.trim()) {
      const scored = artistMatchScore(target.artist, hit.artistName);
      if (scored === null) continue;
      artistScore = scored;
    }

    let titleScore = 0;
    if (target.title?.trim() && hit.trackName?.trim()) {
      const scored = titleMatchScore(target.title, hit.trackName);
      if (scored === null) continue;
      titleScore = scored;
    }

    const diff =
      targetSeconds !== undefined &&
      typeof hit.duration === "number" &&
      Number.isFinite(hit.duration) &&
      hit.duration > 0
        ? Math.abs(hit.duration - targetSeconds)
        : undefined;

    let lyrics: Lyrics | null = null;
    let modeBase = 0;

    if (hit.syncedLyrics && (diff === undefined || diff <= 12)) {
      const lines = parseLrc(hit.syncedLyrics);
      if (lines.length > 0) {
        lyrics = { synced: true, lines, source: "lrclib" };
        modeBase = 1000;
      }
    }

    if (!lyrics && hit.plainLyrics && (diff === undefined || diff <= 15)) {
      const lines = plainLines(hit.plainLyrics);
      if (lines.some((line) => line.text !== "")) {
        lyrics = { synced: false, lines, source: "lrclib" };
        modeBase = 600;
      }
    }

    if (!lyrics && hit.instrumental && (diff === undefined || diff <= 5)) {
      lyrics = { synced: false, instrumental: true, lines: [], source: "lrclib" };
      modeBase = 100;
    }

    if (!lyrics) continue;

    let variantScore = 0;
    const hitVariants = variantsIn([hit.trackName, hit.albumName].filter(Boolean).join(" "));
    for (const kw of hitVariants) {
      if (targetVariants.has(kw)) variantScore += 60;
      else if (DISRUPTIVE_VARIANTS.has(kw)) variantScore -= 150;
    }

    const score =
      modeBase +
      (diff !== undefined ? durationScore(diff) : 0) +
      titleScore +
      artistScore +
      albumMatchScore(target.album, hit.albumName) +
      featuredAlignmentScore(target, hit) +
      variantScore;

    if (!best || score > best.score) {
      best = { lyrics, score, durationDiff: diff };
    }
  }

  return best;
}

export function fromLrclib(hits: LrclibHit[], targetOrSeconds?: number | LrclibTarget): Lyrics | null {
  return selectLrclibMatch(hits, targetOrSeconds)?.lyrics ?? null;
}

export function isStrongSyncedMatch(hits: LrclibHit[], target: LrclibTarget): boolean {
  const match = selectLrclibMatch(hits, target);
  if (!match?.lyrics.synced || match.lyrics.instrumental) return false;
  return match.durationDiff === undefined || match.durationDiff <= 5;
}

export function currentLine(lines: LyricLine[], seconds: number) {
  let found = -1;
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i].at;
    if (at === undefined || at > seconds) break;
    found = i;
  }
  return found;
}
