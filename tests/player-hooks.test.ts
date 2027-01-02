import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useAudioDeck } from "../components/use-audio-deck";
import { createDefaultDeckCallbacks } from "../components/use-player-controller";
import { takeSavedQueue } from "../components/use-saved-queue";
import { useTrackLoader } from "../components/use-track-loader";
import { DEFAULT_OPTIONS } from "../lib/player-options";
import type { PlayerTrack } from "../lib/player-tracks";

const track: PlayerTrack = { trackId: "t1", songId: "s1", title: "One", artist: "Artist", album: "A", cover: "/c" };

class FakeAudio extends EventTarget {
  src = "";
  preload = "none";
  volume = 1;
  muted = false;
  paused = false;
  playbackRate = 1;
  currentTime = 0;
  duration = Number.NaN;
  readyState = 0;
  error: { code: number } | null = null;
  dataset: Record<string, string> = {};
  play = async () => {};
  pause() {}
  load() {}
  remove() {}
  before() {}
  replaceWith() {}
  removeAttribute() {
    this.src = "";
  }
}

const element = (audio: FakeAudio) => audio as unknown as HTMLAudioElement;
const nothing = () => {};

function renderHook<T>(hook: () => T): T {
  let result: T | undefined;
  renderToString(
    createElement(() => {
      result = hook();
      return null;
    }),
  );
  return result as T;
}

beforeEach(() => {
  Object.assign(globalThis, {
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3 },
    MediaError: { MEDIA_ERR_NETWORK: 2 },
  });
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  Reflect.deleteProperty(globalThis, "HTMLMediaElement");
  Reflect.deleteProperty(globalThis, "MediaError");
});

describe("falling back to the preview", () => {
  function loaderFor(current: PlayerTrack) {
    mock.method(globalThis, "fetch", async () => Response.json({}));
    const audio = new FakeAudio();
    const loader = renderHook(() =>
      useTrackLoader({
        tracksRef: { current: [current] },
        audioRef: { current: element(audio) },
        standbyRef: { current: null },
        prepared: { current: null },
        playing: { current: 0 },
        autoplay: { current: false },
        listen: { current: { full: false, heard: 0, last: null, counted: false } },
        audioElement: () => element(audio),
        lengthOf: (each) => each?.duration ?? Number.NaN,
        watchLoading: nothing,
        scheduleSkip: nothing,
        stopCrossfade: nothing,
        stopSleepFade: nothing,
        clearTrackTimers: nothing,
        fallingAsleep: () => false,
        currentTrack: () => current,
        replaceTracks: nothing,
        describe: nothing,
        pause: nothing,
        stopFollowing: nothing,
        noteBlocked: nothing,
      }),
    );
    return { audio, loader };
  }

  it("starts the preview at its beginning when the song was to go on at 2:00", async () => {
    const { audio, loader } = loaderFor(track);
    loader.start(track, true, 120);
    audio.error = { code: 4 };
    loader.failed();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(audio.src, "/api/preview/t1");
    assert.equal(loader.pendingTime.current, 0);

    audio.duration = 30;
    audio.dispatchEvent(new Event("loadedmetadata"));
    assert.equal(audio.currentTime, 0);
  });

  it("starts at the beginning when the server answers with the preview right away", () => {
    const { audio, loader } = loaderFor({ ...track, songId: undefined });
    for (const [duration, expected] of [
      [30, 0],
      [200, 120],
      [120.5, 119.5],
    ]) {
      loader.start({ ...track, songId: undefined }, true, 120);
      audio.currentTime = 5;
      audio.duration = duration;
      audio.dispatchEvent(new Event("loadedmetadata"));
      assert.equal(audio.currentTime, expected);
      assert.equal(loader.pendingTime.current, 0);
    }
  });
});

describe("the saved queue", () => {
  it("starts the next own song at its beginning when the song that was playing came from a party", () => {
    const party = { ...track, trackId: "p", songId: "party~Abc_def-1234~s1" };
    const storage = (values: Record<string, string>) => ({
      getItem: (key: string) => values[key] ?? null,
      removeItem: (key: string) => Reflect.deleteProperty(values, key),
    });
    const restored = (position: number) => {
      const queue = JSON.stringify({ tracks: [party, track], order: [0, 1], position, time: 0 });
      Object.assign(globalThis, {
        localStorage: storage({ "soundscape:queue": queue, "soundscape:player-time": "130" }),
        sessionStorage: storage({ "soundscape:resume": "1" }),
      });
      const saved = takeSavedQueue();
      return [saved?.tracks[saved.order[saved.position]].trackId, saved?.time, saved?.resume];
    };
    try {
      assert.deepEqual(restored(0), ["t1", 0, false]);
      assert.deepEqual(restored(1), ["t1", 130, true]);
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });
});

describe("crossfade", () => {
  function deckWith(crossfade: number) {
    const [old, standby] = [new FakeAudio(), new FakeAudio()];
    old.duration = 200;
    const tracks = [track, { ...track, trackId: "t2", songId: "s2", album: "B" }];
    const deck = renderHook(() =>
      useAudioDeck({
        tracksRef: { current: tracks },
        orderRef: { current: [0, 1] },
        positionRef: { current: 0 },
        repeatRef: { current: "off" },
        optionsRef: { current: { ...DEFAULT_OPTIONS, crossfade } },
        sleepRef: { current: null },
        playing: { current: 1 },
        autoplay: { current: true },
        blocked: { current: false },
        callbacksRef: { current: createDefaultDeckCallbacks() },
      }),
    );
    deck.audioRef.current = element(old);
    deck.standbyRef.current = element(standby);
    return { deck, old, standby };
  }

  it("has the next song ready before a 12-second fade has to begin", () => {
    const { deck, old, standby } = deckWith(12);
    old.currentTime = 182;
    deck.prepareNext();
    assert.equal(standby.src, "");
    old.currentTime = 184;
    deck.prepareNext();
    assert.equal(standby.src, "/api/full-song/s2");
  });

  it("fades the old song out fully in the time it has left", () => {
    mock.timers.enable({ apis: ["setInterval"] });
    let now = 0;
    mock.method(performance, "now", () => now);
    const { deck, old, standby } = deckWith(12);
    old.currentTime = 196;
    deck.prepareNext();
    standby.readyState = 4;
    deck.startCrossfade();
    assert.equal(deck.audioRef.current, element(standby));
    now = 2000;
    mock.timers.tick(100);
    assert.equal(old.volume, 0.5);
    now = 4000;
    mock.timers.tick(100);
    assert.equal(old.volume, 0);
  });
});
