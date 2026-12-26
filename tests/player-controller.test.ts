import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type Actions,
  createDefaultActions,
  createDefaultDeckCallbacks,
  createDefaultSkipHandlers,
  createPlayerActionsProxy,
  type SkipHandlers,
} from "../components/use-player-controller";
import type { PlayerTrack } from "../lib/player-tracks";
import type { RadioSeed } from "../lib/radio";

const track: PlayerTrack = { trackId: "t1", title: "One", artist: "Artist" };
const seed: RadioSeed = { trackId: "t1" };

function recorder(calls: string[]): Actions {
  return {
    play: (each) => {
      calls.push(`play:${each.trackId}`);
    },
    playAll: (list, start) => {
      calls.push(`playAll:${list.length}:${start ?? 0}`);
    },
    playFrom: (list, chosen) => {
      calls.push(`playFrom:${list.length}:${chosen}`);
    },
    claimPlay: () => {
      calls.push("claimPlay");
      return () => true;
    },
    next: () => {
      calls.push("next");
    },
    previous: () => {
      calls.push("previous");
    },
    toggleShuffle: () => {
      calls.push("toggleShuffle");
    },
    cycleRepeat: () => {
      calls.push("cycleRepeat");
    },
    playNext: (each) => {
      calls.push(Array.isArray(each) ? `playNext:${each.length}` : `playNext:${each.trackId}`);
    },
    addToQueue: (each) => {
      calls.push(Array.isArray(each) ? `addToQueue:${each.length}` : `addToQueue:${each.trackId}`);
    },
    remove: (at) => {
      calls.push(`remove:${at}`);
    },
    jumpTo: (at) => {
      calls.push(`jumpTo:${at}`);
    },
    startRadio: (each) => {
      calls.push(`startRadio:${"trackId" in each ? each.trackId : each.artistId}`);
      return Promise.resolve("radio-1");
    },
  };
}

describe("player controller", () => {
  it("keeps the actions proxy safe before anything is bound", async () => {
    const holder = { current: null as unknown as Actions };
    const steady = createPlayerActionsProxy(holder);
    assert.doesNotThrow(() => {
      steady.play(track);
      steady.playAll([track], 0);
      steady.playFrom([track], 0);
      steady.next();
      steady.previous();
      steady.toggleShuffle();
      steady.cycleRepeat();
      steady.playNext(track);
      steady.addToQueue([track]);
      steady.remove(0);
      steady.jumpTo(0);
    });
    assert.equal(steady.claimPlay()(), false);
    assert.equal(await steady.startRadio(seed), null);
  });

  it("routes every steady call to the latest bound actions implementation", () => {
    const calls: string[] = [];
    const steady = createPlayerActionsProxy({ current: createDefaultActions() });
    const bound = { current: recorder(calls) };
    const live = createPlayerActionsProxy(bound);
    const first = live.play;

    live.play(track);
    live.playAll([track, track], 1);
    live.playFrom([track], 0);
    assert.equal(live.claimPlay()(), true);
    live.next();
    live.previous();
    live.toggleShuffle();
    live.cycleRepeat();
    live.playNext(track);
    live.playNext([track, track]);
    live.addToQueue(track);
    live.addToQueue([track, track]);
    live.remove(2);
    live.jumpTo(3);
    void live.startRadio(seed);

    assert.deepEqual(calls, [
      "play:t1",
      "playAll:2:1",
      "playFrom:1:0",
      "claimPlay",
      "next",
      "previous",
      "toggleShuffle",
      "cycleRepeat",
      "playNext:t1",
      "playNext:2",
      "addToQueue:t1",
      "addToQueue:2",
      "remove:2",
      "jumpTo:3",
      "startRadio:t1",
    ]);
    assert.equal(live.play, first);
    assert.notEqual(live.play, steady.play);
  });

  it("keeps object identity stable while the bound implementation changes", () => {
    const before: string[] = [];
    const after: string[] = [];
    const bound = { current: recorder(before) };
    const steady = createPlayerActionsProxy(bound);
    const methods = { ...steady };

    steady.next();
    bound.current = recorder(after);
    steady.next();

    assert.deepEqual(before, ["next"]);
    assert.deepEqual(after, ["next"]);
    assert.equal(steady.next, methods.next);
    assert.deepEqual(Object.keys(steady), Object.keys(createDefaultActions()));
  });

  it("provides callable no-ops for every skip handler and deck callback", () => {
    const skip = createDefaultSkipHandlers();
    const keys: (keyof SkipHandlers)[] = [
      "play",
      "pause",
      "toggle",
      "next",
      "previous",
      "ended",
      "restore",
      "listened",
      "failed",
      "prepare",
      "finish",
      "announce",
      "refill",
      "sleep",
    ];
    assert.deepEqual(Object.keys(skip).sort(), [...keys].sort());
    for (const key of keys) {
      assert.equal(typeof skip[key], "function");
      assert.doesNotThrow(() => {
        if (key === "finish") skip.finish(1);
        else if (key === "refill") skip.refill(seed);
        else (skip[key] as () => void)();
      });
    }

    const deck = createDefaultDeckCallbacks();
    const deckKeys: (keyof typeof deck)[] = [
      "onListened",
      "onSeeking",
      "onPlay",
      "onEnded",
      "onFailed",
      "onNext",
      "onFinishEarly",
      "onClearSleep",
      "onHandOver",
      "onFadeChange",
    ];
    assert.deepEqual(Object.keys(deck).sort(), [...deckKeys].sort());
    for (const key of deckKeys) {
      assert.equal(typeof deck[key], "function");
      assert.doesNotThrow(() => {
        if (key === "onHandOver") deck.onHandOver(track, 0);
        else if (key === "onFinishEarly") deck.onFinishEarly(1);
        else (deck[key] as () => void)();
      });
    }
  });

  it("gives the default actions the same callable surface", async () => {
    const actions = createDefaultActions();
    assert.deepEqual(Object.keys(actions).sort(), Object.keys(createPlayerActionsProxy({ current: actions })).sort());
    for (const key of Object.keys(actions) as (keyof Actions)[]) {
      assert.equal(typeof actions[key], "function");
    }
    assert.equal(actions.claimPlay()(), false);
    assert.equal(await actions.startRadio(seed), null);
  });
});
