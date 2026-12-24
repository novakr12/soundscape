import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HAND_BACK_BEFORE, handOffQueue, type LocalPlayback, localDeviceState } from "../lib/local-device";

const songs = Array.from({ length: 80 }, (_, at) => ({ trackId: `t${at}`, title: `Song ${at}`, artist: "Artist" }));

function playback(overrides: Partial<LocalPlayback> = {}): LocalPlayback {
  return {
    audio: { duration: 200, currentTime: 30, currentSrc: "/a", paused: false, ended: false, readyState: 4 },
    tracks: songs,
    order: songs.map((_, at) => at),
    position: 60,
    pendingTime: 0,
    blocked: false,
    shuffle: true,
    repeat: "all",
    sleep: { kind: "time", until: 70_000 },
    volume: 0.5,
    now: 10_000,
    ...overrides,
  };
}

describe("local device state", () => {
  it("reports the playing song, time, modes, sleep and up next", () => {
    const state = localDeviceState(playback());
    assert.equal(state.track?.trackId, "t60");
    assert.equal(state.playing, true);
    assert.equal(state.loading, false);
    assert.equal(state.time, 30);
    assert.equal(state.duration, 200);
    assert.deepEqual(state.sleep, { kind: "time", left: 60 });
    assert.equal(state.shuffle, true);
    assert.equal(state.upNext[0]?.trackId, "t61");
  });

  it("prefers a pending resume time and goes idle without audio", () => {
    assert.equal(localDeviceState(playback({ pendingTime: 90 })).time, 90);
    const idle = localDeviceState(playback({ audio: null, blocked: true }));
    assert.equal(idle.track, null);
    assert.equal(idle.blocked, true);
  });

  it("hands off a window of the queue around the current song", () => {
    const handed = handOffQueue(playback(), 42, true);
    assert.ok(handed);
    assert.equal(handed.position, HAND_BACK_BEFORE);
    assert.equal(handed.tracks[handed.position]?.trackId, "t60");
    assert.equal(handed.time, 42);
    assert.ok(handed.tracks.every((track) => !("level" in track)));
    assert.equal(handOffQueue(playback({ order: [] }), 0, true), null);
  });

  it("hands each song its level, looking past the window for the album", () => {
    const loud = { gain: { track: -6, album: -4 } };
    const tracks = songs.map((song, at) => (at === 9 || at === 10 ? { ...song, album: "X", ...loud } : song));
    const queue = playback({ tracks: [...tracks, { trackId: "z", title: "Z", artist: "Artist", ...loud }] });
    queue.order = queue.tracks.map((_, at) => at);
    const levels = handOffQueue(queue, 0, true)?.tracks.map((track) => track.level);
    assert.equal(levels?.[0], 0.631);
    assert.equal(levels?.[1], undefined);
    assert.equal(levels?.at(-1), 0.501);
    assert.ok(handOffQueue(queue, 0, false)?.tracks.every((track) => track.level === undefined));
  });
});
