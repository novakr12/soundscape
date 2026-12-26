import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  artistIdFor,
  artistParts,
  canonicalTrackKey,
  fold,
  isSongId,
  mainArtist,
  slug,
  songArtist,
  songTitle,
  titleIdFor,
} from "../lib/catalog";
import { fuzzyScore } from "../lib/fuzzy";
import {
  buildLrclibQueries,
  cleanSearchTitle,
  coreTitle,
  extractFeatured,
  fromSubsonicLyrics,
  parseLrc,
} from "../lib/lyrics-text";
import { cleanText } from "../lib/text";
import { readPeaks, resamplePeaks, WAVEFORM_BARS, WAVEFORM_MAX_PEAK } from "../lib/waveform";

const ITERATIONS = 2000;

/** Deterministic xorshift32 PRNG, so any fuzz failure reproduces from the same seed. */
function xorshift32(seed: number) {
  let state = seed >>> 0;
  if (state === 0) state = 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
}

type Rng = ReturnType<typeof xorshift32>;

function below(rng: Rng, bound: number) {
  if (bound <= 1) return 0;
  return rng() % bound;
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[below(rng, items.length)];
}

function glue(rng: Rng, items: readonly string[], min: number, max: number) {
  const count = min + below(rng, max - min + 1);
  let out = "";
  for (let i = 0; i < count; i++) out += pick(rng, items);
  return out;
}

function clip(text: string) {
  return JSON.stringify(text.length > 120 ? `${text.slice(0, 120)}…` : text);
}

const LRC_CHARS = [
  "[",
  "]",
  ".",
  ":",
  "0",
  "1",
  "9",
  "-",
  "+",
  "e",
  " ",
  "\t",
  "\r",
  "\n",
  "a",
  "Z",
  "é",
  "e\u0301",
  "\u0000",
  "\uFFFD",
  "\u202E",
  "\uD800",
  "\uDC00",
  "\u{1F3B5}",
  "日",
  "𝟘",
];

const LRC_TOKENS = [
  "[00:12.50]",
  "[01:02.3]",
  "[0:0]",
  "[00:20]",
  "[00:60.999]",
  "[000:59:999]",
  "[999:99:99]",
  "[-00:01.00]",
  "[+00:01]",
  "[00:-01]",
  "[]",
  "[::]",
  "[00:]",
  "[:]",
  "[:30]",
  "[00:00.000000]",
  "[999999:00]",
  "[1e9:00]",
  "[ar:Artist]",
  "[length: 03:24]",
  "[offset:+500]",
  "[00:12.50][00:13.50]",
  "[00:12.50][00:12.50]",
  "la la",
  "  ",
  "\n",
  "\r\n",
  "\u0000",
  "\uFFFD",
  "\uD800",
  "\u{1F3B5}",
  "日本語",
  "e\u0301",
];

function randomLrc(rng: Rng, index: number) {
  if (index % 4 === 0) return glue(rng, LRC_CHARS, 0, 80);
  return glue(rng, LRC_TOKENS, 1, 8);
}

function assertCleanTimes(text: string) {
  const lines = parseLrc(text);
  assert.ok(lines.length <= 1000, `parseLrc must cap lines for ${clip(text)}`);
  let previous = -1;
  for (const line of lines) {
    assert.equal(typeof line.text, "string", `parseLrc must return string text for ${clip(text)}`);
    const at = line.at;
    if (typeof at !== "number" || !Number.isFinite(at) || at < 0) {
      assert.fail(`parseLrc must return a finite non-negative time for ${clip(text)}, got ${String(at)}`);
    }
    assert.ok(at >= previous, `parseLrc lines must be sorted by time for ${clip(text)}`);
    previous = at;
  }
  return lines;
}

describe("LRC parser fuzzing", () => {
  it("never throws and always returns finite, non-negative, sorted times", () => {
    const rng = xorshift32(0x1c_2b_3a_4d);
    for (let index = 0; index < ITERATIONS; index++) {
      assertCleanTimes(randomLrc(rng, index));
    }
  });

  it("keeps the lyrics transport honest for the same garbage", () => {
    const rng = xorshift32(0x50_6c_7d_8e);
    for (let index = 0; index < ITERATIONS; index++) {
      const text = randomLrc(rng, index);
      const lyrics = fromSubsonicLyrics({ value: text });
      if (!lyrics) continue;
      assert.equal(typeof lyrics.synced, "boolean");
      assert.ok(lyrics.lines.length <= 1000);
      for (const line of lyrics.lines) {
        assert.equal(typeof line.text, "string");
        if (line.at === undefined) continue;
        assert.ok(Number.isFinite(line.at) && line.at >= 0, `bad Subsonic time for ${clip(text)}`);
      }
      if (lyrics.synced) assert.ok(lyrics.lines.every((line) => line.at !== undefined));
    }
  });

  it("survives huge and hostile payloads without blowing up", () => {
    const huge = [
      `[00:01.00]${"la ".repeat(80_000)}`,
      "[".repeat(50_000),
      "[00:01.00]".repeat(20_000),
      `[${"0".repeat(50_000)}:00]`,
      `[00:${"0".repeat(50_000)}]`,
      `[00:01.00]${"\u{1F3B5}".repeat(20_000)}`,
      `[5999:99.999]${"\uD800".repeat(10_000)}`,
      `\n${"[0:0]".repeat(10_000)}\n`,
    ];
    for (const text of huge) assertCleanTimes(text);
  });
});

const ODD_VALUES: unknown[] = [
  0,
  1,
  42,
  100,
  0.5,
  99.9999,
  100.0000001,
  -0,
  -1,
  -1e9,
  1e9,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  5e-324,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  "10",
  "abc",
  "",
  "100",
  null,
  undefined,
  true,
  false,
  [],
  [1],
  {},
  { length: WAVEFORM_BARS },
  { peaks: [] },
];

const JSON_CHARS = [
  "{",
  "}",
  "[",
  "]",
  ",",
  ":",
  "0",
  "1",
  "9",
  "-",
  "+",
  ".",
  '"',
  "e",
  "a",
  "null",
  "true",
  "NaN",
  "Infinity",
  " ",
  "\n",
  "\t",
  "\u0000",
  "\uFFFD",
  "\\u0041",
];

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The strict contract `readPeaks` documents: exactly WAVEFORM_BARS finite peaks in range. */
function isAcceptablePeaks(raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== WAVEFORM_BARS) return false;
  for (let i = 0; i < WAVEFORM_BARS; i++) {
    const value = raw[i];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > WAVEFORM_MAX_PEAK) {
      return false;
    }
  }
  return true;
}

const PEAK_LENGTHS = [0, 1, 2, WAVEFORM_BARS - 1, WAVEFORM_BARS, WAVEFORM_BARS + 1, 400];

function randomPeakPayload(rng: Rng, index: number): unknown {
  if (index % 5 === 0) return safeParse(glue(rng, JSON_CHARS, 0, 60));
  if (index % 5 === 1) return pick(rng, ODD_VALUES);
  const length = index % 5 === 2 ? pick(rng, PEAK_LENGTHS) : WAVEFORM_BARS;
  const values: unknown[] = new Array(length);
  for (let i = 0; i < length; i++) {
    const wild = index % 5 === 4 && below(rng, 2) === 0;
    values[i] = wild ? pick(rng, ODD_VALUES) : below(rng, WAVEFORM_MAX_PEAK + 1);
  }
  return values;
}

describe("waveform peak payload fuzzing", () => {
  it("never throws and only accepts strictly bounded peak arrays", () => {
    const rng = xorshift32(0x7f_4a_2b_9c);
    for (let index = 0; index < ITERATIONS; index++) {
      const payload = randomPeakPayload(rng, index);
      const parsed = readPeaks(payload);
      if (!isAcceptablePeaks(payload)) {
        assert.equal(parsed, null, `readPeaks must reject payload #${index}`);
        continue;
      }
      assert.ok(parsed, `readPeaks must accept valid payload #${index}`);
      assert.equal(parsed.length, WAVEFORM_BARS);
      for (const peak of parsed) {
        assert.ok(
          Number.isInteger(peak) && peak >= 0 && peak <= WAVEFORM_MAX_PEAK,
          `readPeaks must round peaks into range, got ${String(peak)}`,
        );
      }
    }
  });

  it("rejects a single bad peak anywhere in an otherwise valid payload", () => {
    const rng = xorshift32(0x11_22_33_44);
    const valid = Array.from({ length: WAVEFORM_BARS }, () => below(rng, WAVEFORM_MAX_PEAK + 1));
    assert.ok(readPeaks(valid));

    const badValues: unknown[] = [
      -1,
      WAVEFORM_MAX_PEAK + 0.0001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "50",
      null,
      undefined,
    ];
    for (const bad of badValues) {
      for (const slot of [0, 1, 60, WAVEFORM_BARS - 1]) {
        const broken = [...valid];
        broken[slot] = bad as number;
        assert.equal(readPeaks(broken), null, `readPeaks must reject ${String(bad)} at index ${slot}`);
      }
    }
  });

  it("resamples hostile peak arrays without leaving the bounds", () => {
    const rng = xorshift32(0x2f_9e_8d_7c);
    const oddNumbers = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      -0.5,
      150,
      0.4,
      99.6,
      1e300,
    ];
    const lengths = [0, 1, 2, 5, 60, WAVEFORM_BARS, 300];
    const targets = [0, 1, 2, 3, WAVEFORM_BARS, 240];
    for (let index = 0; index < ITERATIONS; index++) {
      const count = pick(rng, lengths);
      const peaks: number[] = new Array(count);
      for (let i = 0; i < count; i++) {
        peaks[i] = below(rng, 4) === 0 ? pick(rng, oddNumbers) : below(rng, WAVEFORM_MAX_PEAK + 1);
      }
      const target = pick(rng, targets);
      const out = resamplePeaks(peaks, target);
      assert.equal(out.length, peaks.length === 0 || target <= 0 ? 0 : target, `resamplePeaks length #${index}`);
      for (const peak of out) {
        assert.ok(
          Number.isInteger(peak) && peak >= 0 && peak <= WAVEFORM_MAX_PEAK,
          `resamplePeaks produced an out-of-range peak (${String(peak)}) on input #${index}`,
        );
      }
    }
  });
});

const TEXT_TOKENS = [
  "Song",
  "Artist",
  " ",
  "  ",
  "",
  "(",
  ")",
  "[",
  "]",
  "()",
  "[]",
  "(feat. ",
  "[feat. X]",
  " feat. ",
  "ft. ",
  "Featuring",
  " x ",
  " & ",
  ", ",
  ";",
  ":",
  "-",
  " - ",
  " – ",
  " — ",
  "•",
  "·",
  "×",
  "/",
  "Remaster",
  " (Remastered 2011)",
  "(Live)",
  "(Remix)",
  " - Radio Edit",
  "[Deluxe Edition]",
  "(Official Video)",
  "Demo",
  "Karaoke",
  "Sped Up",
  "'",
  '"',
  "“",
  "”",
  "\u2019",
  "\u2026",
  "!!!",
  "???",
  "🥁",
  "日本語",
  "Ñoño",
  "e\u0301",
  "\u0301",
  "\u0000",
  "\uFFFD",
  "\uD800",
  "\uDC00",
  "\u202E",
  "\uFEFF",
  "\u200B",
  "ℌ𝔢𝔩𝔩𝔬",
  "𝅘𝅥𝅮",
  "a\u0308",
  "\u0007",
  "%",
  "$",
  "{",
  "}",
  "<",
  ">",
  "\\",
  "|",
  "~",
  "^",
];

describe("title and artist helper fuzzing", () => {
  it("never throws on weird Unicode, punctuation storms, or empty strings", () => {
    const rng = xorshift32(0x5a_6b_7c_8d);
    for (let index = 0; index < ITERATIONS; index++) {
      const text = glue(rng, TEXT_TOKENS, 0, 12);
      const other = glue(rng, TEXT_TOKENS, 0, 12);

      assert.equal(typeof fold(text), "string");
      const slugged = slug(text);
      assert.equal(typeof slugged, "string");
      assert.ok(!slugged.startsWith("-") && !slugged.endsWith("-"), `slug left a dash on ${clip(text)}`);

      const title = songTitle(text);
      const artist = songArtist(text);
      assert.equal(typeof title, "string");
      assert.equal(typeof artist, "string");
      if (text.trim() !== "") {
        assert.ok(title.length > 0, `songTitle emptied ${clip(text)}`);
        assert.ok(artist.length > 0, `songArtist emptied ${clip(text)}`);
        assert.ok(mainArtist(text).length > 0, `mainArtist emptied ${clip(text)}`);
        assert.ok(cleanSearchTitle(text).length > 0, `cleanSearchTitle emptied ${clip(text)}`);
        assert.ok(coreTitle(text).length > 0, `coreTitle emptied ${clip(text)}`);
      }
      for (const part of artistParts(text)) {
        assert.equal(typeof part, "string");
        assert.ok(part.length > 0, `artistParts kept an empty part for ${clip(text)}`);
      }
      assert.equal(typeof artistIdFor(text), "string");
      assert.equal(typeof titleIdFor(text), "string");
      assert.equal(typeof isSongId(text), "boolean");

      const key = canonicalTrackKey(text, other);
      assert.ok(key === null || typeof key === "string");

      for (const name of extractFeatured(text)) {
        assert.equal(typeof name, "string");
        assert.ok(name.length > 0, `extractFeatured kept an empty name for ${clip(text)}`);
      }

      const queries = buildLrclibQueries({ artist: text, title: other, album: other || undefined });
      assert.ok(queries.length <= 4, "buildLrclibQueries must cap the query list");
      for (const query of queries) {
        for (const [name, value] of Object.entries(query)) {
          assert.equal(typeof value, "string", `query param ${name} must be a string for ${clip(text)}`);
        }
      }

      const score = fuzzyScore(text, other);
      assert.ok(score === null || (typeof score === "number" && Number.isFinite(score)));

      const cleaned = cleanText(text, 60);
      assert.equal(typeof cleaned, "string");
      assert.ok(cleaned.length <= 60, `cleanText lengthened ${clip(text)}`);
      assert.ok(!cleaned.includes("\u0000"), `cleanText kept a NUL in ${clip(text)}`);
      assert.equal(cleanText(text, 0), "");
    }
  });

  it("keeps huge and pathological titles finite", () => {
    const huge = [
      "a".repeat(50_000),
      "(".repeat(5_000),
      "[".repeat(5_000),
      "(feat. ".repeat(400),
      " - ".repeat(4_000),
      `${"Thé ".repeat(5_000)}${"🎵".repeat(2_000)}`,
      "\u0000".repeat(5_000),
      "\uD800".repeat(5_000),
    ];
    for (const text of huge) {
      assert.equal(typeof fold(text), "string");
      assert.equal(typeof slug(text), "string");
      assert.equal(typeof songTitle(text), "string");
      assert.equal(typeof songArtist(text), "string");
      assert.equal(typeof cleanSearchTitle(text), "string");
      assert.equal(typeof coreTitle(text), "string");
      assert.ok(buildLrclibQueries({ artist: text, title: text }).length <= 4);
      assert.ok(cleanText(text, 200).length <= 200);
      const score = fuzzyScore(text, text);
      assert.ok(score === null || Number.isFinite(score));
    }
  });
});
