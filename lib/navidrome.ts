import { createHash, randomBytes } from "node:crypto";
import {
  artistIdFor,
  artistParts,
  baseTitleWithoutSubtitle,
  fold,
  isPlaylistId,
  isSongId,
  mainArtist,
  slug,
  songTitle,
} from "./catalog";
import { limitedAudioStream, readResponseBytes, request } from "./http";
import { deleteValues, deleteValuesStartingWith, keys } from "./kv";
import { isPictureType, isPlayableType, withMediaSafety } from "./media-safety";
import { sql } from "./postgres";
import { encrypt, serverUrl, tryDecrypt } from "./servers";

export { isPlaylistId, isSongId };

const API_VERSION = "1.16.1";
const CLIENT = "soundscape";

export type Navidrome = {
  url: string;
  username: string;
  password: string;
};

export type LibrarySong = {
  trackId: string;
  title: string;
  artist: string;
};

export type SubsonicSong = {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
};

export class NavidromeError extends Error {}

export class NavidromeRefused extends NavidromeError {}

// Don't follow redirects automatically so a misconfigured or malicious server can't
// bounce requests with Subsonic credentials to another host.
function ask(url: string, init: Parameters<typeof request>[1] = {}) {
  return request(url, { ...init, redirect: "manual" });
}

function redirected(response: Response) {
  return response.status >= 300 && response.status < 400;
}

function normalizeServerUrl(input: string) {
  const url = serverUrl(input);
  if (!url) throw new NavidromeError("Enter the full address with http:// or https://, like http://localhost:4533.");
  return url;
}

// Subsonic auth uses a per-request random salt and md5(password + salt) instead of
// sending the raw password in the query string.
function endpoint(server: Navidrome, method: string, params: [string, string][]) {
  const salt = randomBytes(8).toString("hex");
  const query = new URLSearchParams([
    ["u", server.username],
    [
      "t",
      createHash("md5")
        .update(server.password + salt)
        .digest("hex"),
    ],
    ["s", salt],
    ["v", API_VERSION],
    ["c", CLIENT],
    ["f", "json"],
    ...params,
  ]);
  return `${server.url}/rest/${method}.view?${query}`;
}

type SubsonicResult = { status?: string; error?: { code?: number } };

export async function call<T extends object = object>(
  server: Navidrome,
  method: string,
  params: [string, string][] = [],
) {
  let response: Response;
  try {
    response = await ask(endpoint(server, method, params), {
      timeoutMs: 10_000,
    });
  } catch {
    throw new NavidromeError("Navidrome is unreachable at that address.");
  }
  if (redirected(response)) {
    await response.body?.cancel().catch(() => {});
    throw new NavidromeError(
      "That address sends Soundscape somewhere else. Enter the address Navidrome ends up at, with https:// if it uses it.",
    );
  }
  const body = (await response.json().catch(() => null)) as { "subsonic-response"?: SubsonicResult & T } | null;
  const result = body?.["subsonic-response"];
  if (!result) throw new NavidromeError("That address did not answer like a Navidrome server.");
  if (result.status !== "ok") {
    const wrongLogin = result.error?.code === 40;
    if (wrongLogin) throw new NavidromeError("Navidrome did not accept that username and password.");
    throw new NavidromeRefused("Navidrome refused the request.");
  }
  return result;
}

export async function getNavidrome(userId: string): Promise<Navidrome | null> {
  const [row] = await sql`SELECT server_url, username, password FROM navidrome_settings WHERE user_id = ${userId}`;
  const password = row && tryDecrypt(row.password, "navidrome");
  return password ? { url: row.server_url, username: row.username, password } : null;
}

async function clearUserNavidromeCaches(userId: string) {
  await Promise.all([
    deleteValues(keys.navidromeAlbums(userId)),
    deleteValuesStartingWith(`lyrics:v2:nd:${userId}:`),
    deleteValuesStartingWith(`waveform:nd:${userId}:`),
  ]);
}

export async function saveNavidrome(userId: string, url: string, username: string, password: string) {
  const server = { url: normalizeServerUrl(url), username, password };
  await call(server, "ping");
  const [previous] = await sql`SELECT server_url, username FROM navidrome_settings WHERE user_id = ${userId}`;
  const changed = Boolean(previous && (previous.server_url !== server.url || previous.username !== username));
  await sql`
    INSERT INTO navidrome_settings (user_id, server_url, username, password)
    VALUES (${userId}, ${server.url}, ${username}, ${encrypt(password, "navidrome")})
    ON CONFLICT (user_id) DO UPDATE SET server_url = excluded.server_url, username = excluded.username,
      password = excluded.password, created_at = now()`;
  restingServers.delete(server.url);
  forgetFullSongs();
  if (changed) await clearUserNavidromeCaches(userId);
  else await deleteValues(keys.navidromeAlbums(userId));
  return { ...server, changed };
}

export async function removeNavidrome(userId: string) {
  await sql`DELETE FROM navidrome_settings WHERE user_id = ${userId}`;
  forgetFullSongs();
  await clearUserNavidromeCaches(userId);
}

function primaryArtistIds(artist: string) {
  return new Set([artist, mainArtist(artist)].map(artistIdFor).filter(Boolean));
}

function allArtistIds(artist: string) {
  return new Set([artist, ...artistParts(artist)].map(artistIdFor).filter(Boolean));
}

function sameTitle(song: LibrarySong, candidate: SubsonicSong) {
  const wanted = slug(songTitle(song.title));
  return Boolean(candidate.title && candidate.artist && wanted && slug(songTitle(candidate.title)) === wanted);
}

function isPrimaryMatch(song: LibrarySong, candidate: SubsonicSong) {
  if (!sameTitle(song, candidate) || !candidate.artist) return false;
  const wanted = primaryArtistIds(song.artist);
  return [...primaryArtistIds(candidate.artist)].some((id) => wanted.has(id));
}

function isCollaboratorMatch(song: LibrarySong, candidate: SubsonicSong) {
  if (!sameTitle(song, candidate) || !candidate.artist) return false;
  const wanted = allArtistIds(song.artist);
  return [...allArtistIds(candidate.artist)].some((id) => wanted.has(id));
}

function sameTitleWithoutSubtitle(song: LibrarySong, candidate: SubsonicSong) {
  if (!candidate.title || !candidate.artist) return false;
  const wanted = slug(songTitle(song.title));
  const base = baseTitleWithoutSubtitle(candidate.title);
  return Boolean(base && wanted && slug(base) === wanted);
}

function isSubtitlePrimaryMatch(song: LibrarySong, candidate: SubsonicSong) {
  if (!sameTitleWithoutSubtitle(song, candidate) || !candidate.artist) return false;
  const wanted = primaryArtistIds(song.artist);
  return [...primaryArtistIds(candidate.artist)].some((id) => wanted.has(id));
}

function isSubtitleCollaboratorMatch(song: LibrarySong, candidate: SubsonicSong) {
  if (!sameTitleWithoutSubtitle(song, candidate) || !candidate.artist) return false;
  const wanted = allArtistIds(song.artist);
  return [...allArtistIds(candidate.artist)].some((id) => wanted.has(id));
}

export type LibrarySearch = { match: SubsonicSong | null; queries: string[]; seen: SubsonicSong[] };

async function searchLibrary(server: Navidrome, song: LibrarySong): Promise<LibrarySearch> {
  const queries: string[] = [];
  const seen = new Map<string, SubsonicSong>();
  const title = songTitle(song.title);
  const primary = mainArtist(song.artist);
  const foldedTitle = fold(title);
  const foldedPrimary = fold(primary);
  const attempts = [`${song.artist} ${title}`, `${primary} ${title}`, title];
  if (foldedTitle !== title.toLowerCase() || foldedPrimary !== primary.toLowerCase()) {
    attempts.push(`${foldedPrimary} ${foldedTitle}`, foldedTitle);
  }
  let fallbackMatch: SubsonicSong | null = null;
  let subtitlePrimary: SubsonicSong | null = null;
  let subtitleCollab: SubsonicSong | null = null;
  for (const query of new Set(attempts)) {
    queries.push(query);
    const result = await call<{ searchResult3?: { song?: SubsonicSong[] } }>(server, "search3", [
      ["query", query],
      ["songCount", "50"],
      ["artistCount", "0"],
      ["albumCount", "0"],
    ]);
    const songs = result.searchResult3?.song ?? [];
    for (const candidate of songs) seen.set(candidate.id, candidate);
    const match = songs.find((candidate) => isPrimaryMatch(song, candidate));
    if (match) return { match, queries, seen: [...seen.values()] };
    fallbackMatch ??= songs.find((candidate) => isCollaboratorMatch(song, candidate)) ?? null;
    subtitlePrimary ??= songs.find((candidate) => isSubtitlePrimaryMatch(song, candidate)) ?? null;
    subtitleCollab ??= songs.find((candidate) => isSubtitleCollaboratorMatch(song, candidate)) ?? null;
  }
  return { match: fallbackMatch ?? subtitlePrimary ?? subtitleCollab, queries, seen: [...seen.values()] };
}

export async function findLibrarySong(server: Navidrome, song: LibrarySong): Promise<SubsonicSong | null> {
  return (await searchLibrary(server, song)).match;
}

async function findInLibrary(server: Navidrome, song: LibrarySong): Promise<string | null> {
  return (await findLibrarySong(server, song))?.id ?? null;
}

const PASSED_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges"];

const REMEMBER_FOUND_MS = 10 * 60_000;
const REMEMBER_MISSING_MS = 2 * 60_000;
const REMEMBER_AT_MOST = 500;
const globalForFullSongs = globalThis as unknown as {
  soundscapeFullSongs?: Map<string, { songId: string | null; until: number }>;
};
globalForFullSongs.soundscapeFullSongs ??= new Map();
const remembered = globalForFullSongs.soundscapeFullSongs;

export function forgetFullSongs() {
  remembered.clear();
}

export type FullSongCheck = {
  full: boolean;
  reason: "found" | "navidrome-not-connected" | "unknown-song" | "not-found-in-navidrome" | "navidrome-error";
  detail?: string;
  lookedFor?: { artist: string; title: string };
  searched?: string[];
  navidromeAnswered?: { title?: string; artist?: string }[];
  songId?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
};

function remember(userId: string, trackId: string, songId: string | null, now: number) {
  if (remembered.size >= REMEMBER_AT_MOST) remembered.delete(remembered.keys().next().value as string);
  remembered.set(`${userId}\n${trackId}`, {
    songId,
    until: now + (songId ? REMEMBER_FOUND_MS : REMEMBER_MISSING_MS),
  });
}

export async function findFullSong(userId: string, trackId: string, now = Date.now()): Promise<string | null> {
  const known = remembered.get(`${userId}\n${trackId}`);
  if (known && known.until > now) return known.songId;
  return (await checkFullSong(userId, trackId, now)).songId ?? null;
}

async function findAlbumSong(
  server: Navidrome,
  artist: string,
  album: string,
  title: string,
): Promise<SubsonicSong | null> {
  const wantedAlbum = slug(album);
  const wantedTitle = slug(songTitle(title));
  if (!wantedAlbum || !wantedTitle) return null;
  const search = await call<{ searchResult3?: { album?: { id?: unknown; name?: unknown; artist?: unknown }[] } }>(
    server,
    "search3",
    [
      ["query", album],
      ["albumCount", "20"],
      ["artistCount", "0"],
      ["songCount", "0"],
    ],
  );
  const candidates = (search.searchResult3?.album ?? []).flatMap((candidate) =>
    typeof candidate.id === "string" &&
    isSongId(candidate.id) &&
    typeof candidate.name === "string" &&
    slug(candidate.name) === wantedAlbum
      ? [
          {
            id: candidate.id,
            name: candidate.name,
            artist: typeof candidate.artist === "string" ? candidate.artist : "",
          },
        ]
      : [],
  );
  const exactArtist = artistIdFor(artist);
  const wantedPrimary = primaryArtistIds(artist);
  const wantedAll = allArtistIds(artist);
  const match =
    candidates.find((candidate) => artistIdFor(candidate.artist) === exactArtist) ??
    candidates.find((candidate) => [...primaryArtistIds(candidate.artist)].some((id) => wantedPrimary.has(id))) ??
    candidates.find((candidate) => [...allArtistIds(candidate.artist)].some((id) => wantedAll.has(id))) ??
    (candidates.length === 1 ? candidates[0] : undefined);
  if (!match) return null;
  const result = await call<{ album?: { song?: SubsonicSong[] } }>(server, "getAlbum", [["id", match.id]]);
  const albumSongs = result.album?.song ?? [];
  const found =
    albumSongs.find(
      (song) =>
        typeof song.id === "string" &&
        isSongId(song.id) &&
        typeof song.title === "string" &&
        slug(songTitle(song.title)) === wantedTitle,
    ) ??
    albumSongs.find((song) => {
      if (typeof song.id !== "string" || !isSongId(song.id) || typeof song.title !== "string") return false;
      const base = baseTitleWithoutSubtitle(song.title);
      return Boolean(base && slug(base) === wantedTitle);
    });
  return found ? { ...found, album: found.album ?? match.name, albumId: found.albumId ?? match.id } : null;
}

export async function checkFullSong(userId: string, trackId: string, now = Date.now()): Promise<FullSongCheck> {
  const server = await getNavidrome(userId);
  if (!server) {
    remember(userId, trackId, null, now);
    return { full: false, reason: "navidrome-not-connected" };
  }
  const [track] = await sql`
    SELECT t.title, a.name AS artist, al.title AS album
    FROM tracks t
    JOIN artists a ON a.id = t.artist_id
    LEFT JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${trackId}`;
  if (!track) return { full: false, reason: "unknown-song" };
  const lookedFor = { artist: track.artist as string, title: track.title as string };
  let search: LibrarySearch;
  try {
    search = await searchLibrary(server, { trackId, ...lookedFor });
    if (!search.match && track.album) {
      const albumMatch = await findAlbumSong(server, lookedFor.artist, track.album as string, lookedFor.title).catch(
        () => null,
      );
      if (albumMatch) search = { ...search, match: albumMatch };
    }
  } catch (error) {
    remember(userId, trackId, null, now);
    return {
      full: false,
      reason: "navidrome-error",
      detail: error instanceof Error ? error.message : String(error),
      lookedFor,
    };
  }
  const songId = search.match && isSongId(search.match.id) ? search.match.id : null;
  remember(userId, trackId, songId, now);
  if (songId) {
    const { album, albumId, coverArt } = search.match ?? {};
    return {
      full: true,
      reason: "found",
      lookedFor,
      songId,
      ...(typeof album === "string" ? { album } : {}),
      ...(typeof albumId === "string" ? { albumId } : {}),
      ...(typeof coverArt === "string" && isSongId(coverArt) ? { coverArt } : {}),
    };
  }
  return {
    full: false,
    reason: "not-found-in-navidrome",
    lookedFor,
    searched: search.queries,
    navidromeAnswered: search.seen.slice(0, 10).map((song) => ({ title: song.title, artist: song.artist })),
  };
}

const MAX_COVER_BYTES = 5 * 1024 * 1024;

const OPUS_BIT_RATES = ["160", "128"];
const WORTH_CONVERTING = 1.5;
const CONVERT_WITHIN_MS = 60_000;

export function opusBitRate(address: string): number | null {
  const wanted = new URL(address).searchParams.get("bitrate");
  return wanted && OPUS_BIT_RATES.includes(wanted) ? Number(wanted) : null;
}

export function wantsLive(address: string) {
  return new URL(address).searchParams.get("live") === "1";
}

async function openSong(
  server: Navidrome,
  songId: string,
  params: [string, string][],
  range: string | null,
  signal?: AbortSignal,
): Promise<Response> {
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), 10_000);
  const stop = signal ? AbortSignal.any([waiting.signal, signal]) : waiting.signal;
  try {
    return await ask(endpoint(server, "stream", [["id", songId], ...params]), {
      headers: range ? { range } : {},
      signal: stop,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function openOpus(
  server: Navidrome,
  songId: string,
  bitRate: number,
  range: string | null,
  signal?: AbortSignal,
  live = false,
): Promise<{ response: Response; transcoding: string } | null> {
  const { song } = await call<{ song?: { bitRate?: number; suffix?: unknown } }>(server, "getSong", [["id", songId]]);
  if (!song || !((song.bitRate ?? 0) >= bitRate * WORTH_CONVERTING)) return null;
  const format =
    typeof song.suffix === "string" && /^\w{1,8}$/.test(song.suffix) ? song.suffix.toUpperCase() : "original";
  const transcoding = `${format} ${song.bitRate} to Opus ${bitRate} kbps`;
  const params: [string, string][] = [
    ["format", "opus"],
    ["maxBitRate", String(bitRate)],
  ];
  const isReady = (response: Response) => response.headers.get("accept-ranges") !== "none";
  const isOpus = (response: Response) =>
    response.status === 416 || (response.ok && /ogg|opus/.test(response.headers.get("content-type") ?? ""));
  const first = await openSong(server, songId, params, range, signal);
  if (isOpus(first) && isReady(first)) return { response: first, transcoding };
  if (!isOpus(first)) {
    await first.body?.cancel();
    return null;
  }
  if (live && (!range || range === "bytes=0-")) return { response: first, transcoding };
  await first.body?.pipeTo(new WritableStream(), { signal: AbortSignal.timeout(CONVERT_WITHIN_MS) });
  const converted = await openSong(server, songId, params, range, signal);
  if (isOpus(converted) && isReady(converted)) return { response: converted, transcoding };
  await converted.body?.cancel();
  throw new NavidromeRefused("Navidrome couldn't convert that song.");
}

export async function streamSong(
  server: Navidrome,
  songId: string,
  range: string | null,
  signal?: AbortSignal,
  bitRate: number | null = null,
  live = false,
): Promise<Response> {
  if (!isSongId(songId)) return Response.json({ error: "Unknown song." }, { status: 404 });
  if (signal?.aborted) return new Response(null, { status: 499 });
  let upstream: Response;
  let transcoding: string | undefined;
  try {
    const opus = bitRate ? await openOpus(server, songId, bitRate, range, signal, live) : null;
    transcoding = opus?.transcoding;
    upstream = opus?.response ?? (await openSong(server, songId, [["format", "raw"]], range, signal));
  } catch (error) {
    if (error instanceof NavidromeRefused) return Response.json({ error: error.message }, { status: 404 });
    return Response.json({ error: "Navidrome is unreachable." }, { status: 502 });
  }
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !isPlayableType(type)) {
    await upstream.body?.cancel();
    return Response.json(
      { error: "Navidrome couldn't play that song." },
      { status: upstream.status === 416 ? 416 : 404 },
    );
  }
  const headers = withMediaSafety(new Headers({ "cache-control": "private, no-store" }));
  for (const name of PASSED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (transcoding) headers.set("x-soundscape-transcoding", transcoding);
  return new Response(upstream.body, { status: upstream.status, headers });
}

export class NavidromeBusy extends NavidromeError {}

class NavidromeSilent extends NavidromeBusy {
  constructor(readonly timedOut: boolean) {
    super("Navidrome didn't answer in time.");
  }
}

export type CoverImage = { type: string; data: Buffer };

const COVERS_AT_ONCE = 6;
const ALL_COVERS_AT_ONCE = 24;
const REST_MS = 60_000;
const WAVEFORM_AT_ONCE = 3;
const COVER_RETRY_MS = 500;
type TurnGate = { active: number; waiting: (() => void)[] };
const globalForCovers = globalThis as unknown as {
  soundscapeCoverGate?: TurnGate;
  soundscapeCoverGates?: Map<string, TurnGate>;
  soundscapeRestingServers?: Map<string, number>;
  soundscapeCoverRequests?: Map<string, Promise<CoverImage | null>>;
  soundscapeWaveformGate?: TurnGate;
};
globalForCovers.soundscapeCoverGate ??= { active: 0, waiting: [] };
globalForCovers.soundscapeCoverGates ??= new Map();
globalForCovers.soundscapeRestingServers ??= new Map();
globalForCovers.soundscapeCoverRequests ??= new Map();
globalForCovers.soundscapeWaveformGate ??= { active: 0, waiting: [] };
const coverGate = globalForCovers.soundscapeCoverGate;
const coverGates = globalForCovers.soundscapeCoverGates;
const restingServers = globalForCovers.soundscapeRestingServers;
const coverRequests = globalForCovers.soundscapeCoverRequests;
const waveformGate = globalForCovers.soundscapeWaveformGate;

async function takeTurn(gate: TurnGate, limit: number) {
  if (gate.active < limit) {
    gate.active++;
    return;
  }
  await new Promise<void>((resolve) => gate.waiting.push(resolve));
}

function endTurn(gate: TurnGate) {
  const next = gate.waiting.shift();
  if (next) next();
  else gate.active--;
}

async function openWaveformStream(
  server: Navidrome,
  songId: string,
  params: [string, string][],
  signal?: AbortSignal,
): Promise<Response | null> {
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), 15_000);
  const stop = signal ? AbortSignal.any([waiting.signal, signal]) : waiting.signal;
  try {
    const upstream = await ask(endpoint(server, "stream", [["id", songId], ...params]), { signal: stop });
    if (!upstream.ok || !isPlayableType(upstream.headers.get("content-type")) || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      return null;
    }
    return upstream;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function streamWaveformSong(
  server: Navidrome,
  songId: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Response> {
  if (!isSongId(songId)) return Response.json({ error: "Unknown song." }, { status: 404 });
  if (signal?.aborted) return new Response(null, { status: 499 });
  await takeTurn(waveformGate, WAVEFORM_AT_ONCE);
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    endTurn(waveformGate);
  };
  try {
    if (signal?.aborted) {
      releaseOnce();
      return new Response(null, { status: 499 });
    }
    let upstream = await openWaveformStream(
      server,
      songId,
      [
        ["format", "mp3"],
        ["maxBitRate", "32"],
      ],
      signal,
    );
    if (!upstream && !signal?.aborted) {
      upstream = await openWaveformStream(server, songId, [["format", "raw"]], signal);
    }
    if (signal?.aborted) {
      await upstream?.body?.cancel().catch(() => {});
      releaseOnce();
      return new Response(null, { status: 499 });
    }
    if (!upstream?.body) {
      releaseOnce();
      return Response.json({ error: "Navidrome couldn't stream that song." }, { status: 404 });
    }
    const contentLength = Number(upstream.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await upstream.body.cancel().catch(() => {});
      releaseOnce();
      return Response.json({ error: "Audio is too large for waveform extraction." }, { status: 413 });
    }
    const headers = withMediaSafety(new Headers({ "cache-control": "private, no-store" }));
    for (const name of ["content-type", "content-length"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    const stream = limitedAudioStream(upstream.body, maxBytes, { signal, onDone: releaseOnce });
    return new Response(stream, { status: 200, headers });
  } catch (error) {
    releaseOnce();
    throw error;
  }
}

async function askForCover(server: Navidrome, coverArtId: string, size: number): Promise<CoverImage | null> {
  let response: Response;
  try {
    response = await ask(
      endpoint(server, "getCoverArt", [
        ["id", coverArtId],
        ["size", String(size)],
      ]),
      { timeoutMs: 10_000 },
    );
  } catch (error) {
    throw new NavidromeSilent(error instanceof Error && error.name === "TimeoutError");
  }
  if (response.status >= 500 || response.status === 429) {
    await response.body?.cancel().catch(() => {});
    throw new NavidromeBusy("Navidrome is busy.");
  }
  const type = response.headers.get("content-type") ?? "";
  const contentLength = Number(response.headers.get("content-length"));
  if (!response.ok || !isPictureType(type) || (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES)) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const bytes = await readResponseBytes(response, MAX_COVER_BYTES);
  if (!bytes) return null;
  return { type, data: bytes };
}

function isResting(url: string) {
  const until = restingServers.get(url);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  restingServers.delete(url);
  return false;
}

async function askTwiceForCover(server: Navidrome, coverArtId: string, size: number): Promise<CoverImage | null> {
  for (let attempt = 1; ; attempt++) {
    if (isResting(server.url)) throw new NavidromeBusy("Navidrome didn't answer a moment ago.");
    try {
      return await askForCover(server, coverArtId, size);
    } catch (error) {
      if (!(error instanceof NavidromeBusy)) throw error;
      if (error instanceof NavidromeSilent && (error.timedOut || attempt > 1)) {
        restingServers.set(server.url, Date.now() + REST_MS);
      }
      if (attempt > 1 || isResting(server.url)) throw error;
      await new Promise((resolve) => setTimeout(resolve, COVER_RETRY_MS));
    }
  }
}

export function fetchCoverArt(server: Navidrome, coverArtId: string, size = 300): Promise<CoverImage | null> {
  const key = `${server.url}\n${server.username}\n${coverArtId}\n${size}`;
  const pending = coverRequests.get(key);
  if (pending) return pending;
  const work = (async () => {
    const serverGate = coverGates.get(server.url) ?? { active: 0, waiting: [] };
    coverGates.set(server.url, serverGate);
    await takeTurn(serverGate, COVERS_AT_ONCE);
    try {
      await takeTurn(coverGate, ALL_COVERS_AT_ONCE);
      try {
        return await askTwiceForCover(server, coverArtId, size);
      } finally {
        endTurn(coverGate);
      }
    } finally {
      endTurn(serverGate);
      if (serverGate.active === 0) coverGates.delete(server.url);
    }
  })();
  coverRequests.set(key, work);
  const forget = () => {
    if (coverRequests.get(key) === work) coverRequests.delete(key);
  };
  work.then(forget, forget);
  return work;
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

export async function findAllInLibrary(server: Navidrome, songs: LibrarySong[], concurrency = 5) {
  const found = new Map<string, string>();
  const ids = await mapWithConcurrency(songs, concurrency, (song) => findInLibrary(server, song));
  songs.forEach((song, index) => {
    const id = ids[index];
    if (id) found.set(song.trackId, id);
  });
  return found;
}

export async function savePlaylist(server: Navidrome, name: string, songIds: string[]) {
  const result = await call<{ playlists?: { playlist?: { id: string; name: string; owner?: string }[] } }>(
    server,
    "getPlaylists",
  );
  const playlists = result.playlists?.playlist ?? [];
  const existing = playlists.find(
    (playlist) =>
      playlist.name === name && (!playlist.owner || playlist.owner.toLowerCase() === server.username.toLowerCase()),
  );
  const target: [string, string] = existing ? ["playlistId", existing.id] : ["name", name];
  await call(server, "createPlaylist", [target, ...songIds.map((id): [string, string] => ["songId", id])]);
}
