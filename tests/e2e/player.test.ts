import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { type Browser, chromium, type Page, type Route } from "playwright";
import { volumeGain } from "../../lib/volume";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const USERNAME = `e2eplayer${Date.now().toString(36)}`;
const PASSWORD = "player-test-password";
const SONG_SECONDS = 40;
const RATE = 8000;

const SONGS = ["First Light", "Second Wind", "Third Rail"].map((title, index) => ({
  id: `e2e-song-${index + 1}`,
  title,
  artist: "Player Test Band",
  album: "Player Test Album",
  albumId: "e2e-album",
  coverArt: "e2e-album",
  track: index + 1,
  duration: SONG_SECONDS,
  genre: "Test Rock",
  replayGain: { trackGain: -6 - index, albumGain: -4, trackPeak: 0.9, albumPeak: 0.95 },
}));

function tone(seconds: number) {
  const samples = seconds * RATE;
  const audio = Buffer.alloc(44 + samples * 2);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(36 + samples * 2, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(RATE, 24);
  audio.writeUInt32LE(RATE * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    audio.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / RATE)), 44 + i * 2);
  return audio;
}

const AUDIO = tone(SONG_SECONDS);
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f80f0000010101005d5b0e8a0000000049454e44ae426082",
  "hex",
);

function answers(method: string, query: URLSearchParams): object {
  if (method === "getSong") {
    const song = SONGS.find((candidate) => candidate.id === query.get("id"));
    return song ? { song } : { status: "failed", error: { code: 70, message: "Not found" } };
  }
  if (method === "getLyricsBySongId" && query.get("id") === "e2e-song-1") {
    const line = Array.from({ length: 8 }, (_, i) => ({ start: i * 5000, value: `First Light line ${i + 1}` }));
    return { lyricsList: { structuredLyrics: [{ synced: true, offset: 0, line }] } };
  }
  if (method === "getLyricsBySongId") return { lyricsList: { structuredLyrics: [] } };
  if (method === "getAlbum")
    return { album: { id: "e2e-album", name: "Player Test Album", artist: "Player Test Band", song: SONGS } };
  if (method === "getRandomSongs") return { randomSongs: { song: [...SONGS].reverse() } };
  if (method === "getMusicFolders") return { musicFolders: { musicFolder: [{ id: 1, name: "music" }] } };
  if (method === "getPlaylists")
    return { playlists: { playlist: [{ id: "e2e-trip", name: "Road Trip", songCount: 0 }] } };
  if (method === "getPlaylist") {
    return { playlist: { id: "e2e-trip", name: "Road Trip", entry: tripSongs } };
  }
  if (method === "updatePlaylist" || method === "createPlaylist") {
    playlistCalls.push(
      `${method} ${query.get("playlistId") ?? query.get("name")} ${query.get("songIdToAdd") ?? query.get("songId")}`,
    );
  }
  if (method === "getAlbumList2") {
    return { albumList2: { album: [{ id: "e2e-album", name: "Player Test Album", artist: "Player Test Band" }] } };
  }
  if (method === "search3") {
    const words = (query.get("query") ?? "").toLowerCase().replaceAll('"', "").trim();
    const song = words
      ? SONGS.filter((candidate) => `${candidate.artist} ${candidate.title}`.toLowerCase().includes(words))
      : [];
    return { searchResult3: Number(query.get("songCount") ?? "0") > 0 ? { song } : {} };
  }
  return {};
}

function fakeNavidrome() {
  return createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://navidrome");
    const method = url.pathname.replace("/rest/", "").replace(".view", "");
    if (method === "getCoverArt") {
      response.writeHead(200, { "content-type": "image/png", "content-length": PNG.length });
      response.end(PNG);
      return;
    }
    if (method === "stream") {
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : AUDIO.length - 1;
        response.writeHead(206, {
          "content-type": "audio/wav",
          "accept-ranges": "bytes",
          "content-range": `bytes ${start}-${end}/${AUDIO.length}`,
          "content-length": end - start + 1,
        });
        response.end(AUDIO.subarray(start, end + 1));
        return;
      }
      response.writeHead(200, {
        "content-type": "audio/wav",
        "accept-ranges": "bytes",
        "content-length": AUDIO.length,
      });
      response.end(AUDIO);
      return;
    }
    const body = { status: "ok", version: "1.16.1", ...answers(method, url.searchParams) };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ "subsonic-response": body }));
  });
}

const playlistCalls: string[] = [];
let tripSongs = [SONGS[0], SONGS[1]];
let navidrome: Server;
let browser: Browser;
let page: Page;
const problems: string[] = [];

function title() {
  return page.locator(".player .now-playing strong").textContent();
}

function audioState() {
  return page.evaluate(() => {
    const audio = document.querySelector<HTMLAudioElement>(".player audio");
    return audio ? { paused: audio.paused, time: audio.currentTime, duration: audio.duration } : null;
  });
}

async function waitForSong(name: string) {
  await page.waitForFunction(
    (expected) => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      const shown = document.querySelector(".player .now-playing strong")?.textContent ?? "";
      return shown.includes(expected) && audio && !audio.paused && audio.currentTime > 0;
    },
    name,
    { timeout: 30_000 },
  );
}

async function logIn(target: Page) {
  await target.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await target.fill('input[name="username"]', USERNAME);
  await target.fill('input[name="password"]', PASSWORD);
  await target.click('button[type="submit"]');
  await target.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function until(happened: () => boolean, what: string) {
  const deadline = Date.now() + 15_000;
  while (!happened()) {
    assert.ok(Date.now() < deadline, what);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForSongs(target: Page) {
  await target.waitForFunction(() =>
    [...document.querySelectorAll(".music-songs li .play-controls > button")].some((button) =>
      Object.keys(button).some((key) => key.startsWith("__reactProps")),
    ),
  );
}

async function nearTheEnd(seconds: number) {
  await page.waitForFunction(
    (left) => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      return Boolean(audio && !audio.paused && Number.isFinite(audio.duration) && audio.duration > left);
    },
    seconds,
    { timeout: 15_000 },
  );
  await page.evaluate((left) => {
    const audio = document.querySelector<HTMLAudioElement>(".player audio");
    if (audio && Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, audio.duration - left);
  }, seconds);
}

async function cut() {
  await page.route("**/health", (route) => route.abort());
  await page.route("**/api/full-song/**", (route) => route.abort());
}

function mend() {
  return page.unrouteAll({ behavior: "ignoreErrors" });
}

function breakStream() {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const audio = document.querySelector<HTMLAudioElement>(".player audio");
        if (!audio) throw new Error("There is no player");
        Object.defineProperty(audio, "error", {
          configurable: true,
          value: { code: MediaError.MEDIA_ERR_NETWORK },
        });
        audio.addEventListener(
          "emptied",
          () => {
            Reflect.deleteProperty(audio, "error");
            resolve();
          },
          { once: true },
        );
        audio.dispatchEvent(new Event("error"));
      }),
  );
}

async function sleepAlmostNow() {
  await page.evaluate(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, wait?: number) =>
      real(run, wait && wait > 600_000 ? 200 : wait)) as typeof window.setTimeout;
  });
  await page.locator('[data-player="sleep"]').click();
  await page.getByRole("button", { name: "In 15 minutes" }).click();
}

before(async () => {
  navidrome = fakeNavidrome();
  await new Promise<void>((resolve) => navidrome.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({
    args: ["--autoplay-policy=no-user-gesture-required"],
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
  page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
});

after(async () => {
  await browser?.close();
  navidrome?.close();
});

describe("player", () => {
  it("signs up and connects Navidrome", async () => {
    await page.goto(`${BASE_URL}/signup`, { waitUntil: "domcontentloaded" });
    await page.fill('input[name="username"]', USERNAME);
    await page.fill('input[name="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
    await page.fill('input[name="username"]', USERNAME);
    await page.fill('input[name="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
    await page.goto(`${BASE_URL}/connect#navidrome-library`, { waitUntil: "domcontentloaded" });
    const form = page.locator("#navidrome-library form");
    await form.locator('input[name="url"]').fill(`http://127.0.0.1:${(navidrome.address() as AddressInfo).port}`);
    await form.locator('input[name="username"]').fill("e2e");
    await form.locator('input[name="password"]').fill("e2e");
    await form.locator('button[type="submit"]').click();
    await page.getByText("Disconnect Navidrome").waitFor({ timeout: 30_000 });
  });

  it("lists the album under never played before anything is played", async () => {
    await page.goto(`${BASE_URL}/music?unplayed=1`, { waitUntil: "domcontentloaded" });
    await page.getByText("1 album in your Navidrome you haven't played a song from yet").waitFor();
    assert.equal(await page.locator(".music-songs li").count(), SONGS.length);
  });

  it("plays a full song from an album and keeps the time moving", async () => {
    await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
    await waitForSongs(page);
    const listening = page.waitForResponse((response) => response.url().endsWith("/api/now-playing"), {
      timeout: 30_000,
    });
    await page.locator(".music-songs li").first().getByRole("button", { name: "▶ Play" }).click();
    await waitForSong("First Light");
    assert.equal((await listening).status(), 200);
    assert.doesNotMatch((await page.locator(".player .now-playing").textContent()) ?? "", /preview/i);
    await page.waitForFunction(
      () => {
        const shown = document.querySelector(".player-time")?.textContent;
        const seek = Number(document.querySelector<HTMLInputElement>(".player-seek input")?.value);
        return shown !== "0:00" && seek >= 2;
      },
      null,
      { timeout: 15_000 },
    );
  });

  it("tells the lock screen how far into the song it is", async () => {
    await page.evaluate(() => {
      const view = window as Window & { lockScreen?: MediaPositionState };
      navigator.mediaSession.setPositionState = (state) => {
        view.lockScreen = state;
      };
    });
    const state = await page.waitForFunction(
      () => {
        const shown = (window as Window & { lockScreen?: MediaPositionState }).lockScreen;
        return shown && (shown.position ?? 0) > 0 ? shown : null;
      },
      null,
      { timeout: 10_000 },
    );
    const told = (await state.jsonValue()) as MediaPositionState;
    assert.equal(Math.round(told.duration ?? 0), SONG_SECONDS);
    assert.equal(told.playbackRate, 1);
  });

  it("lets the Android app read and steer the player", async () => {
    type Bridge = {
      version: number;
      state: () => {
        tracks: { title: string; level: number }[];
        position: number;
        time: number;
        playing: boolean;
      } | null;
      command: (name: string, value?: number) => boolean;
    };
    const state = await page.evaluate(() =>
      (window as unknown as { soundscapePlayer: Bridge }).soundscapePlayer.state(),
    );
    assert.ok(state);
    assert.deepEqual(
      state.tracks.map((track) => track.title),
      SONGS.map((song) => song.title),
    );
    assert.equal(state.tracks[state.position].title, "First Light");
    assert.ok(state.playing);
    assert.ok(state.tracks.every((track) => track.level > 0 && track.level <= 1));
    assert.equal(
      await page.evaluate(() => (window as unknown as { soundscapePlayer: Bridge }).soundscapePlayer.command("pause")),
      true,
    );
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true);
    assert.equal(
      await page.evaluate(() => (window as unknown as { soundscapePlayer: Bridge }).soundscapePlayer.command("play")),
      true,
    );
    await waitForSong("First Light");
  });

  it("shows the song as listening now on the profile", async () => {
    const profile = await page.request.get(`${BASE_URL}/u/${USERNAME}`);
    assert.match(await profile.text(), /First Light/);
  });

  it("counts the song as a play after half of it", async () => {
    const counted = await page.waitForResponse((response) => response.url().endsWith("/api/play"), { timeout: 45_000 });
    assert.ok(counted.ok(), `the play answered ${counted.status()}`);
    const unplayed = await page.request.get(`${BASE_URL}/music?unplayed=1`);
    assert.match(await unplayed.text(), /played something from every album/);
  });

  it("moves to the next song without a gap", async () => {
    await page.evaluate(`(() => {
      const state = { old: document.querySelector(".player audio"), endsAt: 0, gap: null };
      window.gapless = state;
      const watch = () => {
        const audio = document.querySelector(".player audio");
        if (audio !== state.old || audio.paused) return;
        state.endsAt = performance.now() + (audio.duration - audio.currentTime) * 1000;
        requestAnimationFrame(watch);
      };
      watch();
      document.addEventListener("playing", (event) => {
        if (event.target !== state.old && state.gap === null) state.gap = performance.now() - state.endsAt;
      }, true);
    })()`);
    await nearTheEnd(3);
    await waitForSong("Second Wind");
    const result = (await page.evaluate(
      `({ swapped: document.querySelector(".player audio") !== window.gapless.old, gap: window.gapless.gap })`,
    )) as { swapped: boolean; gap: number | null };
    assert.ok(result.swapped, "the next song should start on the second audio element");
    assert.ok(result.gap !== null && Math.abs(result.gap) < 400, `gap was ${result.gap} ms`);
  });

  it("answers the keyboard shortcuts", async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === false);
    const before = (await audioState())?.time ?? 0;
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      (from) => (document.querySelector<HTMLAudioElement>(".player audio")?.currentTime ?? 0) >= from + 4,
      before,
    );
    await page.keyboard.press("Shift+ArrowRight");
    await waitForSong("Third Rail");
    await page.evaluate(() => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      if (audio) audio.currentTime = 0;
    });
    await page.keyboard.press("Shift+ArrowLeft");
    await waitForSong("Second Wind");
  });

  it("keeps the shortcuts working in the now playing view and after a click", async () => {
    const paused = (wanted: boolean) =>
      page.waitForFunction(
        (expected) => document.querySelector<HTMLAudioElement>(".player audio")?.paused === expected,
        wanted,
        { timeout: 5000 },
      );
    await page.keyboard.press("f");
    const theater = page.locator(".theater:not([hidden])");
    await theater.waitFor();
    await page.waitForFunction(() => document.querySelector("main")?.hasAttribute("inert") === true);
    await page.keyboard.press("Space");
    await paused(true);
    await theater.waitFor();
    await theater.getByRole("button", { name: "Hide lyrics" }).waitFor();
    await page.keyboard.press("l");
    await theater.getByRole("button", { name: "Show lyrics" }).waitFor();
    await page.keyboard.press("l");
    await page.keyboard.press("Space");
    await paused(false);
    await page.keyboard.press("Escape");
    await theater.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("main")?.hasAttribute("inert") === false);
    await page.getByRole("button", { name: "Open now playing view" }).click();
    await theater.waitFor();
    await page.keyboard.press("Escape");
    await theater.waitFor({ state: "hidden" });
    await page.keyboard.press("Space");
    await paused(true);
    assert.equal(await theater.count(), 0);
    await page.keyboard.press("Space");
    await paused(false);
    await page.locator('[data-player="next"]').click();
    await waitForSong("Third Rail");
    await page.keyboard.press("Space");
    await paused(true);
    assert.match((await title()) ?? "", /Third Rail/);
    await page.locator('.player [data-player="play"]').focus();
    await page.keyboard.press("Space");
    await paused(false);
  });

  it("opens a notification's link without stopping the music", async () => {
    await page.evaluate(() => Object.assign(window, { samePage: true }));
    const answered = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (event) => resolve(event.data);
          navigator.serviceWorker.dispatchEvent(
            new MessageEvent("message", { data: { open: `${location.origin}/charts` }, ports: [channel.port2] }),
          );
        }),
    );
    assert.equal(answered, true);
    await page.waitForURL((url) => url.pathname === "/charts");
    assert.equal(await page.evaluate(() => (window as Window & { samePage?: boolean }).samePage), true);
    assert.equal((await audioState())?.paused, false);
  });

  it("lists the queue and jumps to a song in it", async () => {
    await page.locator('[data-player="queue"]').click();
    const rows = page.locator(".queue-panel .queue-song");
    await rows.first().waitFor();
    const shown = (await rows.allTextContents()).join(" | ");
    for (const song of SONGS) assert.match(shown, new RegExp(song.title));
    await rows.filter({ hasText: "Third Rail" }).click();
    await waitForSong("Third Rail");
    await page.locator('[data-player="queue"]').click();
  });

  it("keeps playing after the page reloads", async () => {
    await page.waitForFunction(() => (document.querySelector<HTMLAudioElement>(".player audio")?.currentTime ?? 0) > 1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForSong("Third Rail");
    assert.match((await title()) ?? "", /Third Rail/);
  });

  it("shows Play, not Pause, when the queue comes back without playing", async () => {
    await page.locator('[data-player="play"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true);
    await page.reload({ waitUntil: "load" });
    await page.locator(".player .now-playing strong", { hasText: "Third Rail" }).waitFor();
    assert.equal(await page.locator('[data-player="play"]').getAttribute("aria-label"), "Play");
    await page.locator('[data-player="play"]').click();
    await waitForSong("Third Rail");
  });

  it("waits out an outage on the same song", async () => {
    const lost = page.locator(".player .error", { hasText: "Connection lost" });
    await page.evaluate(() => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      if (audio) audio.currentTime = 12;
    });
    await page.waitForFunction(
      () => (document.querySelector<HTMLAudioElement>(".player audio")?.currentTime ?? 0) > 12,
    );
    await cut();
    await page.reload({ waitUntil: "domcontentloaded" });
    await lost.waitFor({ timeout: 15_000 });
    await page.waitForTimeout(4000);
    assert.match((await title()) ?? "", /Third Rail/);
    assert.doesNotMatch((await page.locator(".player .now-playing").textContent()) ?? "", /preview/i);
    await mend();
    await waitForSong("Third Rail");
    await lost.waitFor({ state: "detached" });
    const back = (await audioState())?.time ?? 0;
    assert.ok(back >= 11 && back < 25, `went on at ${back}`);

    await cut();
    await page.reload({ waitUntil: "domcontentloaded" });
    await lost.waitFor({ timeout: 15_000 });
    await page.locator('[data-player="play"]').click();
    await mend();
    await lost.waitFor({ state: "detached", timeout: 15_000 });
    await page.waitForTimeout(1000);
    assert.equal((await audioState())?.paused, true);
    await page.locator('[data-player="play"]').click();
    await waitForSong("Third Rail");
    assert.ok(((await audioState())?.time ?? 0) >= 11);
  });

  it("stays asleep when the sleep timer runs out during an outage", async () => {
    const lost = page.locator(".player .error", { hasText: "Connection lost" });
    await cut();
    await page.reload({ waitUntil: "domcontentloaded" });
    await lost.waitFor({ timeout: 15_000 });
    await sleepAlmostNow();
    await page.waitForTimeout(1000);
    await mend();
    await lost.waitFor({ state: "detached", timeout: 15_000 });
    await page.waitForTimeout(1000);
    assert.equal((await audioState())?.paused, true);
    await page.locator('[data-player="play"]').click();
    await waitForSong("Third Rail");
  });

  it("stays asleep when the stream breaks while the sleep timer fades out", async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForSong("Third Rail");
    await sleepAlmostNow();
    await page.locator(".player audio[data-fading]").waitFor({ state: "attached" });
    await breakStream();
    await page.waitForTimeout(1000);
    assert.equal((await audioState())?.paused, true);
    await page.locator('[data-player="play"]').click();
    await waitForSong("Third Rail");
  });

  it("goes on at the same place each time the stream breaks", async () => {
    const goTo = (time: number, rate: number) =>
      page.evaluate(
        ([time, rate]) => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          if (audio) Object.assign(audio, { currentTime: time, playbackRate: rate });
        },
        [time, rate],
      );
    const reach = (time: number) =>
      page.waitForFunction(
        (wanted) => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          return audio && !audio.paused && audio.currentTime > wanted;
        },
        time,
        { timeout: 15_000 },
      );
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForSong("Third Rail");
    await goTo(3, 1);
    await reach(3);
    await breakStream();
    await reach(3);
    await goTo(4, 3);
    await reach(18);
    await breakStream();
    await waitForSong("Third Rail");
    await reach(18);
    assert.doesNotMatch((await page.locator(".player .now-playing").textContent()) ?? "", /preview/i);
  });

  it("can play a song again after it failed", async () => {
    await page.route("**/api/full-song/**", (route) => route.fulfill({ status: 404 }));
    await page.route("**/api/preview/**", (route) => route.fulfill({ status: 404 }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".player .error", { hasText: "Can't play this song right now" }).waitFor({ timeout: 15_000 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.getByRole("button", { name: "Play", exact: true }).and(page.locator('[data-player="play"]')).click();
    await waitForSong("Third Rail");
    assert.equal(await page.locator(".player .error").count(), 0);
  });

  it("stops both songs when paused during a crossfade", async () => {
    const saved = await page.evaluate(() => {
      const queue = localStorage.getItem("soundscape:queue") ?? "{}";
      const options = localStorage.getItem("soundscape:player-options");
      const apart = JSON.parse(queue);
      apart.position = 0;
      apart.tracks.forEach((track: Record<string, unknown>, at: number) => {
        track.album = `Album ${at}`;
        track.albumHref = `/album/apart-${at}`;
      });
      return { queue, options, apart: JSON.stringify(apart) };
    });
    const restore = (queue: string, options: string | null) =>
      page.evaluate(
        ([queue, options]) => {
          localStorage.setItem("soundscape:queue", queue ?? "");
          if (options === null) localStorage.removeItem("soundscape:player-options");
          else localStorage.setItem("soundscape:player-options", options);
          localStorage.removeItem("soundscape:player-time");
        },
        [queue, options] as const,
      );
    const go = async () => {
      await page.goto(`${BASE_URL}/charts`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-player="play"]').click();
    };
    await page.locator('[data-player="play"]').click();
    await page.goto(`${BASE_URL}/health`);
    await restore(saved.apart, JSON.stringify({ ...JSON.parse(saved.options ?? "{}"), crossfade: 6 }));
    await go();
    await waitForSong("First Light");
    await nearTheEnd(9);
    await page.waitForFunction(() => document.querySelectorAll(".player audio").length === 2, null, {
      timeout: 15_000,
    });
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelectorAll(".player audio").length === 1, null, { timeout: 1500 });
    assert.equal((await audioState())?.paused, true);
    assert.match((await title()) ?? "", /Second Wind/);
    await page.goto(`${BASE_URL}/health`);
    await restore(saved.queue, saved.options);
    await go();
    await waitForSong("Third Rail");
  });

  it("levels the volume with the album's ReplayGain and stops when turned off", async () => {
    const volume = () => page.evaluate(() => document.querySelector<HTMLAudioElement>(".player audio")?.volume ?? -1);
    const albumLevel = 10 ** (-4 / 20);
    const base = volumeGain(0.8);
    await page.goto(`${BASE_URL}/settings`, { waitUntil: "domcontentloaded" });
    await waitForSong("Third Rail");
    await page.waitForFunction((wanted) => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      return audio && Math.abs(audio.volume - wanted) < 0.01;
    }, base * albumLevel);
    const levelling = page.getByLabel("Level the volume between songs");
    await levelling.uncheck();
    await page.waitForFunction(
      (wanted) => Math.abs((document.querySelector<HTMLAudioElement>(".player audio")?.volume ?? 0) - wanted) < 0.01,
      base,
    );
    await levelling.check();
    await page.waitForFunction((wanted) => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      return audio && Math.abs(audio.volume - wanted) < 0.01;
    }, base * albumLevel);
    assert.ok(Math.abs((await volume()) - base * albumLevel) < 0.01);
    const crossfade = page.getByLabel("Crossfade between songs");
    await crossfade.selectOption("6");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const select = [...document.querySelectorAll("label")]
        .find((label) => label.textContent?.startsWith("Crossfade"))
        ?.querySelector("select");
      return select?.value === "6";
    });
    await page.getByLabel("Crossfade between songs").selectOption("0");
  });

  it("starts a radio from a song", async () => {
    await page.goto(`${BASE_URL}/track/player-test-band-first-light`, { waitUntil: "load" });
    const radioButton = page.getByRole("button", { name: /Start radio/ });
    await radioButton.waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Start radio"));
      return Boolean(button && Object.keys(button).some((key) => key.startsWith("__reactProps")));
    });
    const started = page.waitForResponse((response) => response.url().includes("/api/radio"), { timeout: 30_000 });
    await radioButton.click();
    assert.equal((await started).status(), 200);
    await waitForSong("First Light");
    await page.locator('[data-player="queue"]').click();
    const rows = page.locator(".queue-panel .queue-song");
    await rows.nth(2).waitFor();
    const shown = (await rows.allTextContents()).join(" | ");
    for (const song of SONGS) assert.match(shown, new RegExp(song.title));
    assert.equal(await rows.count(), SONGS.length);
    await page.locator('[data-player="queue"]').click();
  });

  it("stops after this song with the sleep timer", async () => {
    await page.locator('[data-player="sleep"]').click();
    await page.getByRole("button", { name: "In 15 minutes" }).click();
    await page.locator('[data-player="sleep"][aria-label="Stops in 15 minutes"]').waitFor();
    await page.locator('[data-player="sleep"]').click();
    await page.getByRole("button", { name: "Stop after this song" }).click();
    await page.locator('[data-player="sleep"][aria-label="Stops after this song"]').waitFor();
    const before = (await title()) ?? "";
    await nearTheEnd(2);
    await page.waitForFunction((playing) => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      const shown = document.querySelector(".player .now-playing strong")?.textContent ?? "";
      return shown !== playing && audio?.paused && audio.currentTime < 1;
    }, before);
    await page.locator('[data-player="sleep"][aria-label="Sleep timer"]').waitFor();
    const next = (await title()) ?? "";
    assert.ok(SONGS.some((song) => next.includes(song.title)) && next !== before);
    await page.locator('[data-player="play"]').click();
    await waitForSong(next);
  });

  it("stays asleep when the song ends while the sleep timer fades out", async () => {
    const before = (await title()) ?? "";
    const volume = await page.evaluate(() => document.querySelector<HTMLAudioElement>(".player audio")?.volume);
    await nearTheEnd(5);
    await sleepAlmostNow();
    await page.waitForFunction(
      (playing) => (document.querySelector(".player .now-playing strong")?.textContent ?? "") !== playing,
      before,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(1500);
    const audio = await page.evaluate(() => {
      const element = document.querySelector<HTMLAudioElement>(".player audio");
      return { paused: element?.paused, volume: element?.volume };
    });
    assert.equal(audio.paused, true);
    assert.equal(typeof volume, "number");
    assert.ok((audio.volume ?? 0) > 0);
    const next = (await title()) ?? "";
    await page.locator('[data-player="play"]').click();
    await waitForSong(next);
  });

  it("adds a song to a Navidrome playlist", async () => {
    await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
    await waitForSongs(page);
    const row = page.locator(".music-songs li").nth(1);
    await row.getByLabel("More for Second Wind").click();
    await row.getByRole("button", { name: "Add to playlist…" }).click();
    await row.getByRole("button", { name: "Road Trip" }).click();
    await row.getByText("Added to Road Trip").waitFor();
    await row.getByLabel("More for Second Wind").click();
    await row.getByRole("button", { name: "Add to playlist…" }).click();
    await row.getByLabel("New playlist name").fill("Fresh Finds");
    await row.getByRole("button", { name: "Create" }).click();
    await row.getByText("Added to Fresh Finds").waitFor();
    assert.deepEqual(playlistCalls, ["updatePlaylist e2e-trip e2e-song-2", "createPlaylist Fresh Finds e2e-song-2"]);
  });

  it("doesn't remove another song when the playlist changed meanwhile", async () => {
    await page.goto(`${BASE_URL}/music?playlist=e2e-trip`, { waitUntil: "domcontentloaded" });
    await waitForSongs(page);
    tripSongs = [SONGS[2], SONGS[0], SONGS[1]];
    playlistCalls.length = 0;
    const remove = async (name: string) => {
      const row = page.locator(".music-songs li", { hasText: name });
      await row.getByLabel(`More for ${name}`).click();
      await row.getByRole("button", { name: "Remove from playlist" }).click();
    };
    await remove("First Light");
    await page.getByText("The playlist changed. Reload it and try again.").waitFor();
    assert.deepEqual(playlistCalls, []);
    await page.waitForFunction(() => document.querySelectorAll(".music-songs li").length === 3);
    await remove("Third Rail");
    await page.getByText("Removed from playlist").waitFor();
    assert.equal(playlistCalls.length, 1);
  });

  it("doesn't let a slow list replace a song started later", async () => {
    let answer = () => {};
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    tripSongs = Array.from({ length: 300 }, (_, at) => SONGS[at % SONGS.length]);
    await page.goto(`${BASE_URL}/music?playlist=e2e-trip`, { waitUntil: "domcontentloaded" });
    await waitForSongs(page);
    await page.route("**/api/music/list?**", async (route) => {
      await slow;
      await route.fulfill({ json: { songs: [{ trackId: "late", title: "Late Song", artist: "Late Band" }] } });
    });
    const asked = page.waitForRequest((request) => request.url().includes("/api/music/list"));
    await page.locator(".music-play").click();
    await asked;
    await page
      .locator(".music-songs li", { hasText: "Second Wind" })
      .first()
      .getByRole("button", { name: /^(▶ Play|♪ Playing)$/ })
      .click();
    await waitForSong("Second Wind");
    const answered = page.waitForResponse((response) => response.url().includes("/api/music/list"));
    answer();
    await answered;
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>(".music-play")?.disabled === false);
    assert.match((await title()) ?? "", /Second Wind/);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  it("shuffles the whole library, not just one page", async () => {
    const answer = await page.evaluate(async () => {
      const response = await fetch("/api/music/shuffle?library=1");
      return { status: response.status, body: await response.json() };
    });
    assert.equal(answer.status, 200);
    assert.deepEqual(
      answer.body.songs.map((song: { title: string }) => song.title).sort(),
      SONGS.map((song) => song.title).sort(),
    );
  });

  it("finds Navidrome songs in the search", async () => {
    await page.goto(`${BASE_URL}/search?q=${encodeURIComponent("Player Test Band")}`, {
      waitUntil: "domcontentloaded",
    });
    const section = page.locator("section", { has: page.getByRole("heading", { name: "In your Navidrome" }) });
    await section.waitFor();
    const shown = (await section.locator(".music-songs li").allTextContents()).join(" | ");
    for (const song of SONGS) assert.match(shown, new RegExp(song.title));
  });

  it("shows the lyrics in step with the song", async () => {
    await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
    await waitForSongs(page);
    await page
      .locator(".music-songs li")
      .first()
      .getByRole("button", { name: /^(▶ Play|♪ Playing)$/ })
      .click();
    await waitForSong("First Light");
    await page.evaluate(() => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      if (audio) audio.currentTime = 11;
    });
    await page.locator('[data-player="lyrics"]').click();
    const panel = page.locator(".lyrics-panel");
    await panel.locator("li.current", { hasText: "First Light line 3" }).waitFor();
    assert.equal(await panel.locator(".lyrics li").count(), 8);
    assert.match((await panel.locator(".lyrics-source").textContent()) ?? "", /Navidrome/);
    await panel.getByRole("button", { name: "First Light line 6" }).click();
    await panel.locator("li.current", { hasText: "First Light line 6" }).waitFor();
    await page.locator('[data-player="lyrics"]').click();
    await panel.waitFor({ state: "detached" });
  });

  it("links the song titles in the music list to their pages", async () => {
    await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
    const title = page.locator(".music-song strong a", { hasText: "First Light" });
    await title.waitFor();
    assert.match((await title.getAttribute("href")) ?? "", /^\/track\//);
  });

  it("shows a song loved on its page as loved in the player", async () => {
    const heart = page.locator(".player .player-love");
    await page.locator(".music-song strong a", { hasText: "First Light" }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/track/"));
    await page.locator('.player .player-love[aria-label="Love First Light"]').waitFor();
    const love = page.locator("main .follow-button").first();
    await love.click();
    await page.locator('.player .player-love[aria-label="Unlove First Light"]').waitFor({ timeout: 10_000 });
    await love.click();
    await page.locator('.player .player-love[aria-label="Love First Light"]').waitFor({ timeout: 10_000 });
    assert.equal(await heart.getAttribute("aria-pressed"), "false");
  });

  it("shows the album of a song played from the home page", async () => {
    await page.goto(`${BASE_URL}/`, { waitUntil: "load" });
    const recent = page.locator("section", { hasText: "Recently played" }).locator(".play-controls > button").first();
    await page.waitForFunction(() =>
      [...document.querySelectorAll("section .play-controls > button")].some((button) =>
        Object.keys(button).some((key) => key.startsWith("__reactProps")),
      ),
    );
    await recent.click();
    const album = page.locator(".player .now-playing a", { hasText: "Player Test Album" });
    await album.waitFor({ timeout: 20_000 });
    assert.match((await album.getAttribute("href")) ?? "", /^\/(album\/|music\?album=e2e-album$)/);
    const song = page.locator(".player .now-playing strong a");
    assert.match((await song.getAttribute("href")) ?? "", /^\/track\//);
  });

  it("finds a song with a typo in the quick finder and opens it", async () => {
    await page.goto(`${BASE_URL}/music`, { waitUntil: "load" });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("header input[type=search]")].some((input) =>
        Object.keys(input).some((key) => key.startsWith("__reactProps")),
      ),
    );
    await page.keyboard.press("Control+p");
    const finder = page.getByRole("dialog", { name: "Find" });
    await finder.waitFor();
    await finder.getByRole("combobox").fill("First Ligt");
    const song = finder.getByRole("option", { name: /^First Light.*Song/ });
    await song.waitFor({ timeout: 15_000 });
    while ((await song.getAttribute("aria-selected")) !== "true") await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/track\//);
    assert.equal(await finder.isVisible(), false);
  });

  it("plays a song from the quick finder with Shift", async () => {
    await page.locator("header input[type=search]").click();
    const finder = page.getByRole("dialog", { name: "Find" });
    await finder.waitFor();
    await finder.getByRole("combobox").fill("First Light");
    const song = finder.getByRole("option", { name: /^First Light.*Song/ });
    await song.waitFor({ timeout: 15_000 });
    await song.click({ modifiers: ["Shift"] });
    await page.waitForFunction(() => {
      const audio = document.querySelector<HTMLAudioElement>(".player audio");
      const shown = document.querySelector(".player .now-playing strong")?.textContent ?? "";
      return (
        shown.includes("First Light") &&
        /\/api\/(listen|preview)\/player-test-band-first-light$/.test(audio?.currentSrc ?? "")
      );
    });
    assert.equal(await finder.isVisible(), false);

    const previousViewport = page.viewportSize() ?? { width: 1280, height: 720 };
    try {
      await page.setViewportSize({ width: 360, height: 780 });
      const metrics = await page.evaluate(() => ({
        songWidth: document.querySelector(".player .player-song")?.getBoundingClientRect().width ?? 0,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(metrics.songWidth >= 260, `player-song too narrow on 360px viewport: ${metrics.songWidth}`);
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth + 1,
        `player bar overflowed on 360px viewport: ${metrics.scrollWidth} > ${metrics.innerWidth}`,
      );
    } finally {
      await page.setViewportSize(previousViewport);
    }
  });

  it("jumps to a page from the quick finder", async () => {
    await page.locator("h1").first().click();
    await page.keyboard.press("/");
    const finder = page.getByRole("dialog", { name: "Find" });
    await finder.waitFor();
    await page.keyboard.type("sett");
    await finder.getByRole("option", { name: /Settings.*Page$/, selected: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/settings$/);
    await page.keyboard.press("Control+p");
    await finder.waitFor();
    await page.keyboard.press("Escape");
    await finder.waitFor({ state: "hidden" });
  });

  it("offers downloads only inside the Android app", async () => {
    await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "load" });
    await page.locator(".music-songs li").first().waitFor();
    assert.equal(await page.getByRole("button", { name: /^Download / }).count(), 0);
    const tell = (downloads: Record<string, string>) =>
      page.evaluate(
        (detail) => {
          (window as Window & { soundscapeAndroid?: unknown }).soundscapeAndroid = detail;
          window.dispatchEvent(new CustomEvent("soundscape-android", { detail }));
        },
        { version: "0.5.0", downloads },
      );
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".music-actions button")].some((button) =>
        Object.keys(button).some((key) => key.startsWith("__reactProps")),
      ),
    );
    await tell({});
    const download = page.getByRole("button", { name: "Download Player Test Album to this phone" });
    await download.click();
    const asked = (await page.evaluate(
      () => (window as Window & { soundscapeDownloadRequests?: unknown[] }).soundscapeDownloadRequests,
    )) as { do: string; tracks: { trackId: string; songId?: string; title: string }[] }[];
    assert.equal(asked.length, 1);
    assert.equal(asked[0].do, "download");
    assert.deepEqual(
      asked[0].tracks.map((track) => track.title),
      SONGS.map((song) => song.title),
    );
    assert.ok(asked[0].tracks.every((track) => track.songId?.startsWith("e2e-song-")));
    const ids = asked[0].tracks.map((track) => track.trackId);
    await tell({ [ids[0]]: "done", [ids[1]]: "waiting" });
    await page.getByText("Downloading 1 of 3…").waitFor();
    await tell(Object.fromEntries(ids.map((id) => [id, "done"])));
    await page.getByText("Downloaded ✓").waitFor();
    await page.getByRole("button", { name: "Remove the download of Player Test Album" }).click();
    const removed = (await page.evaluate(
      () => (window as Window & { soundscapeDownloadRequests?: unknown[] }).soundscapeDownloadRequests,
    )) as { do: string; trackIds?: string[] }[];
    assert.deepEqual(removed[1], { do: "remove", trackIds: ids });
  });

  it("pauses with the play button", async () => {
    await page.locator('[data-player="play"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true);
  });

  it("controls this player from another device and moves the music there", async () => {
    const context = await browser.newContext();
    const other = await context.newPage();
    other.on("pageerror", (error) => problems.push(`other ${other.url()}: ${error.message}`));
    try {
      await page.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
      await waitForSongs(page);
      await page
        .locator(".music-songs li")
        .first()
        .getByRole("button", { name: /^(▶ Play|♪ Playing)$/ })
        .click();
      await waitForSong("First Light");
      const playing = (await title()) ?? "";
      const artistLink = page.locator(".player .now-playing").getByRole("link", { name: "Player Test Band" });
      assert.match((await artistLink.getAttribute("href")) ?? "", /^\/(artist\/|music\?q=)/);
      assert.equal(
        await page.locator(".player .now-playing").getByRole("link", { name: "Player Test Album" }).count(),
        1,
      );
      assert.ok(playing);
      await other.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await other.fill('input[name="username"]', USERNAME);
      await other.fill('input[name="password"]', PASSWORD);
      await other.click('button[type="submit"]');
      await other.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
      const elsewhere = other.locator(".playing-elsewhere");
      await elsewhere.waitFor({ timeout: 15_000 });
      assert.ok(((await elsewhere.textContent()) ?? "").startsWith(`Playing on Chrome on Linux · ${playing} · `));
      await elsewhere.click();
      const bar = other.locator(".remote-player");
      await bar.waitFor({ timeout: 10_000 });
      assert.equal(await bar.locator(".now-playing strong").textContent(), playing);
      assert.match((await bar.locator(".remote-where").textContent()) ?? "", /Playing on Chrome on Linux/);
      const pageAudio = (check: string) => page.waitForFunction(check, null, { timeout: 15_000 });
      await bar.getByRole("button", { name: "Pause on Chrome on Linux" }).click();
      await bar.getByRole("button", { name: "Play on Chrome on Linux" }).waitFor({ timeout: 2000 });
      await pageAudio('document.querySelector(".player audio")?.paused === true');
      await bar.getByRole("slider", { name: "Seek on Chrome on Linux" }).fill("20");
      await pageAudio('Math.abs((document.querySelector(".player audio")?.currentTime ?? 0) - 20) < 1.5');
      await bar.getByRole("slider", { name: "Volume on Chrome on Linux" }).fill("0.3");
      await pageAudio('localStorage.getItem("soundscape-volume")?.includes(\'"volume":0.3\') === true');
      await other.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await other.keyboard.press("Space");
      await pageAudio('document.querySelector(".player audio")?.paused === false');
      type Bridge = { soundscapePlayer: { state: () => unknown; command: (name: string) => boolean } };
      const seen = (await other.evaluate(() => {
        Object.assign(window, { soundscapeBridgeRemote: true });
        return (window as unknown as Bridge).soundscapePlayer.state();
      })) as { remote: { name: string }; tracks: { title: string }[]; playing: boolean };
      assert.equal(seen.remote.name, "Chrome on Linux");
      assert.equal(seen.tracks[0].title, playing);
      await other.waitForFunction(
        () => ((window as unknown as Bridge).soundscapePlayer.state() as { playing: boolean }).playing,
      );
      assert.equal(await other.evaluate(() => (window as unknown as Bridge).soundscapePlayer.command("pause")), true);
      await pageAudio('document.querySelector(".player audio")?.paused === true');
      assert.equal(
        await bar.getByRole("link", { name: "Player Test Band" }).getAttribute("href"),
        "/artist/player-test-band",
      );
      const saved = 'JSON.parse(localStorage.getItem("soundscape:player") ?? "{}")';
      await bar.getByRole("button", { name: "Shuffle on Chrome on Linux" }).click();
      await pageAudio(`${saved}.shuffle === true`);
      const shuffleOn = bar.getByRole("button", { name: "Shuffle on Chrome on Linux", pressed: true });
      await shuffleOn.waitFor({ timeout: 5000 });
      await shuffleOn.click();
      await pageAudio(`${saved}.shuffle === false`);
      await other.route("**/api/devices/command", (route) =>
        route.fulfill({ status: 503, json: { error: "The server is busy." } }),
      );
      await bar.getByRole("button", { name: "Shuffle on Chrome on Linux", pressed: false }).click();
      await bar.getByText("The server is busy.").waitFor();
      await bar.getByRole("button", { name: "Shuffle on Chrome on Linux", pressed: false }).waitFor({ timeout: 1000 });
      await other.unrouteAll({ behavior: "ignoreErrors" });
      await bar.getByRole("button", { name: "Repeat on Chrome on Linux: off" }).click();
      await pageAudio(`${saved}.repeat === "all"`);
      await bar.getByText("The server is busy.").waitFor({ state: "detached" });
      await bar.getByRole("button", { name: "Repeat on Chrome on Linux: all" }).click();
      await pageAudio(`${saved}.repeat === "one"`);
      await bar.getByRole("button", { name: "Repeat on Chrome on Linux: one" }).click();
      await pageAudio(`${saved}.repeat === "off"`);
      await bar.getByRole("button", { name: "Lyrics" }).click();
      await other.getByRole("region", { name: "Lyrics" }).getByText("First Light line 1").waitFor({ timeout: 10_000 });
      await other.getByRole("region", { name: "Lyrics" }).getByRole("button", { name: "Close" }).click();
      await bar.getByRole("button", { name: "Queue on Chrome on Linux" }).click();
      const remoteQueue = other.getByRole("region", { name: "Queue" });
      await remoteQueue.getByText("Queue on Chrome on Linux").waitFor();
      await remoteQueue.locator(".queue-song", { hasText: "Second Wind" }).click();
      await page.waitForFunction(
        () => document.querySelector(".player .now-playing strong")?.textContent === "Second Wind",
        null,
        { timeout: 10_000 },
      );
      await bar.locator(".now-playing strong", { hasText: "Second Wind" }).waitFor({ timeout: 10_000 });
      await remoteQueue.getByRole("button", { name: "Close" }).click();
      await other.evaluate(() => {
        (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(
          "/music?album=e2e-album",
        );
      });
      await other.waitForURL((url) => url.searchParams.get("album") === "e2e-album");
      await bar.waitFor({ timeout: 5000 });
      await other.locator(".music-songs li").nth(1).getByRole("button", { name: "▶ Play" }).click();
      await page.waitForFunction(
        () => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          const shown = document.querySelector(".player .now-playing strong")?.textContent ?? "";
          return shown === "Second Wind" && audio && !audio.paused && audio.currentTime > 0;
        },
        null,
        { timeout: 30_000 },
      );
      await bar.locator(".now-playing strong", { hasText: "Second Wind" }).waitFor({ timeout: 10_000 });
      type Queue = { soundscapePlayer: { state: () => { tracks: { title: string }[]; position: number } } };
      const before = await page.evaluate(() => (window as unknown as Queue).soundscapePlayer.state().tracks.length);
      await other.getByLabel("More for First Light").first().click();
      await other.locator("details[open]").getByRole("button", { name: "Add to queue" }).click();
      await page.waitForFunction(
        (count) => {
          const tracks = (window as unknown as Queue).soundscapePlayer.state().tracks;
          return tracks.length === count + 1 && tracks[tracks.length - 1].title === "First Light";
        },
        before,
        { timeout: 10_000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused), false);
      assert.equal(
        await other.evaluate(() => Boolean(document.querySelector<HTMLAudioElement>(".player audio")?.paused ?? true)),
        true,
      );
      await bar.getByRole("button", { name: "Play here" }).click();
      await other.waitForFunction(
        (expected) => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          const shown = document.querySelector(".player .now-playing strong")?.textContent ?? "";
          return shown === expected && audio && !audio.paused && audio.currentTime > 0;
        },
        "Second Wind",
        { timeout: 30_000 },
      );
      await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true);
      await bar.waitFor({ state: "hidden", timeout: 5000 });
      const back = page.locator(".remote-player");
      await back.waitFor({ timeout: 10_000 });
      await back.locator(".now-playing strong", { hasText: "Second Wind" }).waitFor({ timeout: 10_000 });
      await back.getByRole("button", { name: "Pause on Chrome on Linux" }).click();
      await other.waitForFunction(
        () => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true,
        null,
        {
          timeout: 10_000,
        },
      );
    } finally {
      await context.close();
    }
  });

  it("lets the Android app's own player speak for the phone while it plays", async () => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.assign(window, { soundscapeDeviceId: "e2ephone00001", soundscapeDeviceName: "Soundscape on Test Phone" });
    });
    const phone = await context.newPage();
    phone.on("pageerror", (error) => problems.push(`phone ${phone.url()}: ${error.message}`));
    try {
      await phone.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await phone.fill('input[name="username"]', USERNAME);
      await phone.fill('input[name="password"]', PASSWORD);
      await phone.click('button[type="submit"]');
      await phone.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
      await page.locator('.player:not([hidden]) [data-player="devices"]').click();
      const panel = page.getByRole("region", { name: "Devices" });
      const entry = panel.locator('[data-device="e2ephone00001"]');
      await entry.getByText("Soundscape on Test Phone").waitFor({ timeout: 15_000 });
      await phone.evaluate(() => {
        Object.assign(window, { soundscapeDeviceHeld: true });
      });
      await entry.getByRole("button", { name: "Play my music there" }).click();
      await page.waitForTimeout(2000);
      assert.equal(
        await phone.evaluate(() => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          return Boolean(audio && !audio.paused);
        }),
        false,
      );
      await phone.evaluate(() => {
        Object.assign(window, { soundscapeDeviceHeld: false });
        window.dispatchEvent(new Event("soundscape-device-report"));
      });
      await phone.waitForFunction(
        () => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          return audio && !audio.paused && audio.currentTime > 0;
        },
        null,
        { timeout: 30_000 },
      );
      await entry.getByRole("button", { name: "Pause on Soundscape on Test Phone" }).click();
      await phone.waitForFunction(
        () => document.querySelector<HTMLAudioElement>(".player audio")?.paused === true,
        null,
        {
          timeout: 10_000,
        },
      );
      await panel.getByRole("button", { name: "Close" }).click();
    } finally {
      await context.close();
    }
  });

  it("lets the Android app's own player do all the playing inside the app", async () => {
    const context = await browser.newContext({
      userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/150.0 Mobile SoundscapeAndroid/0.10.0",
    });
    await context.addInitScript({
      content: `
        window.soundscapeDeviceId = "e2ephone00002";
        window.soundscapeDeviceName = "Soundscape on Native Phone";
        window.soundscapeSent = [];
        window.soundscapeNative = { postMessage: function (message) { window.soundscapeSent.push(message); } };
      `,
    });
    const phone = await context.newPage();
    phone.on("pageerror", (error) => problems.push(`phone ${phone.url()}: ${error.message}`));
    const sent = () =>
      phone.evaluate(() =>
        ((window as unknown as { soundscapeSent: string[] }).soundscapeSent ?? []).map(
          (each) => JSON.parse(each) as { do: string; tracks?: { title: string; level?: number }[]; position?: number },
        ),
      );
    try {
      await phone.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await phone.fill('input[name="username"]', USERNAME);
      await phone.fill('input[name="password"]', PASSWORD);
      await phone.click('button[type="submit"]');
      await phone.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
      await phone.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
      await phone.waitForFunction(() =>
        (window as unknown as { soundscapeSent: string[] }).soundscapeSent.some((each) => each.includes("hello")),
      );
      assert.equal(
        await phone.evaluate(
          () => (window as unknown as { soundscapePlayer: { native: boolean } }).soundscapePlayer.native,
        ),
        true,
      );
      assert.equal(await phone.locator(".player:not([hidden])").count(), 0);
      await phone.locator(".music-songs li").nth(1).getByRole("button", { name: "▶ Play" }).click();
      await phone.waitForFunction(() =>
        (window as unknown as { soundscapeSent: string[] }).soundscapeSent.some((each) => each.includes('"take"')),
      );
      const take = (await sent()).find((each) => each.do === "take");
      assert.equal(take?.tracks?.[take.position ?? 0]?.title, "Second Wind");
      assert.deepEqual(
        take?.tracks?.map((track) => track.level),
        SONGS.map(() => 0.631),
      );
      await phone.waitForTimeout(1000);
      assert.equal(
        await phone.evaluate(() => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          return Boolean(audio && !audio.paused);
        }),
        false,
      );
      await phone.evaluate(() => {
        (window as unknown as { soundscapeNativeReport: (value: string) => void }).soundscapeNativeReport(
          JSON.stringify({
            id: "e2ephone00002",
            name: "Soundscape on Native Phone",
            kind: "android",
            state: {
              playing: true,
              time: 3,
              duration: 40,
              volume: 0.8,
              track: { trackId: "player-test-band-second-wind", title: "Second Wind", artist: "Player Test Band" },
              upNext: [],
              transcoding: "FLAC 1024 to Opus 160 kbps",
            },
          }),
        );
      });
      const bar = phone.locator('.player[data-here="true"]');
      await bar.getByText("Second Wind").waitFor();
      assert.equal(await bar.getByText("Playing on").count(), 0);
      assert.equal(await bar.getByRole("button", { name: "Play here" }).count(), 0);
      await bar.getByRole("button", { name: "Now playing view" }).click();
      const theater = phone.getByRole("dialog", { name: "Now playing" });
      await theater.getByText("Transcoding FLAC 1024 to Opus 160 kbps").waitFor();
      await theater.getByRole("button", { name: "Close now playing view" }).click();
      await bar.getByRole("button", { name: "Pause on Soundscape on Native Phone" }).click();
      await phone.waitForFunction(() =>
        (window as unknown as { soundscapeSent: string[] }).soundscapeSent.some((each) => each.includes('"pause"')),
      );
      await phone.evaluate(() => navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => undefined));
      await phone.goto(`${BASE_URL}/settings`, { waitUntil: "domcontentloaded" });
      await phone.getByLabel("Crossfade between songs").waitFor({ state: "detached" });
      await phone.getByLabel("Level the volume between songs").waitFor();
      await phone.waitForFunction(async () => (await navigator.serviceWorker.getRegistration("/")) === undefined);
    } finally {
      await context.close();
    }
  });

  it("plays in the page when the app's player can't be reached", async () => {
    const context = await browser.newContext();
    await context.addInitScript({
      content: `
        window.soundscapeDeviceId = "e2ephone00003";
        window.soundscapeDeviceName = "Soundscape on Broken Phone";
        window.soundscapeNative = {
          postMessage: function (message) {
            if (message.indexOf('"take"') >= 0) throw new Error("The channel is gone");
          },
        };
      `,
    });
    const phone = await context.newPage();
    phone.on("pageerror", (error) => problems.push(`broken phone ${phone.url()}: ${error.message}`));
    try {
      await phone.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await phone.fill('input[name="username"]', USERNAME);
      await phone.fill('input[name="password"]', PASSWORD);
      await phone.click('button[type="submit"]');
      await phone.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
      await phone.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
      await waitForSongs(phone);
      await phone.locator(".music-songs li").first().getByRole("button", { name: "▶ Play" }).click();
      await phone.waitForFunction(
        () => {
          const audio = document.querySelector<HTMLAudioElement>(".player audio");
          return Boolean(audio && !audio.paused && audio.currentTime > 0);
        },
        null,
        { timeout: 30_000 },
      );
      await phone.locator('[data-player="play"]').click();
    } finally {
      await context.close();
    }
  });

  it("tells other devices one song at a time while skipping fast, ending with the right one", async () => {
    const context = await browser.newContext();
    const tab = await context.newPage();
    tab.on("pageerror", (error) => problems.push(`fast ${tab.url()}: ${error.message}`));
    const held: Route[] = [];
    const shown = (name: string) => tab.locator(".player .now-playing strong", { hasText: name }).waitFor();
    const songIn = (route: Route) => route.request().postDataJSON().state.track.title;
    try {
      await logIn(tab);
      await tab.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
      await waitForSongs(tab);
      await tab.locator(".music-songs li").first().getByRole("button", { name: "▶ Play" }).click();
      await shown("First Light");
      await tab.locator('[data-player="repeat"]').click();
      await tab.route("**/api/devices", (route) => {
        if (route.request().method() !== "POST") return route.continue();
        held.push(route);
      });
      const next = tab.locator('[data-player="next"]');
      await next.click();
      await shown("Second Wind");
      await until(() => held.length > 0, "nothing was reported");
      for (const name of ["Third Rail", "First Light", "Second Wind", "Third Rail"]) {
        await next.click();
        await shown(name);
      }
      await tab.waitForTimeout(600);
      assert.equal(held.length, 1, "a report started before the last one was answered");
      await held[0].continue();
      await until(() => held.length > 1, "the last song was never reported");
      assert.equal(songIn(held[1]), "Third Rail");
      await tab.waitForTimeout(600);
      assert.equal(held.length, 2, "a report started before the last one was answered");
    } finally {
      await tab.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  });

  it("uses the Android app's player when it shows up after the page has loaded", async () => {
    const context = await browser.newContext({
      userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/150.0 Mobile SoundscapeAndroid/0.10.0",
    });
    const phone = await context.newPage();
    phone.on("pageerror", (error) => problems.push(`late phone ${phone.url()}: ${error.message}`));
    type App = { soundscapeSent: string[]; soundscapePlayer?: { native: boolean } };
    const told = (what: string) =>
      phone.waitForFunction(
        (wanted) =>
          (window as unknown as App).soundscapeSent
            .map((each) => JSON.parse(each) as { do: string; tracks?: { title: string }[]; position?: number })
            .find((each) => each.do === wanted),
        what,
        { timeout: 15_000 },
      );
    try {
      await logIn(phone);
      await phone.goto(`${BASE_URL}/music?album=e2e-album`, { waitUntil: "domcontentloaded" });
      await waitForSongs(phone);
      await phone.waitForFunction(() => (window as unknown as App).soundscapePlayer?.native === false);
      await phone.evaluate(() => {
        const sent: string[] = [];
        Object.assign(window, {
          soundscapeSent: sent,
          soundscapeNative: { postMessage: sent.push.bind(sent) },
        });
        window.dispatchEvent(new Event("soundscape-native-ready"));
      });
      await told("hello");
      await phone.waitForFunction(() => (window as unknown as App).soundscapePlayer?.native === true);
      await phone.locator(".music-songs li").nth(1).getByRole("button", { name: "▶ Play" }).click();
      const take = await (await told("take")).jsonValue();
      assert.equal(take?.tracks?.[take.position ?? 0]?.title, "Second Wind");
      assert.equal(
        await phone.evaluate(() => document.querySelector<HTMLAudioElement>(".player audio")?.paused ?? true),
        true,
      );
    } finally {
      await context.close();
    }
  });

  it("saw no errors in the browser", () => {
    assert.deepEqual(problems, []);
  });
});
