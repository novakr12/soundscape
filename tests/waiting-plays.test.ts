import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { countPlay, sendWaitingPlays } from "../components/player-requests";
import { OLDEST_PLAY_MS, waitingPlays } from "../lib/waiting-plays";

const track = { trackId: "t1", title: "One", artist: "Artist" };
const stored = new Map<string, string>();

function serverAnswers(answer: () => Response) {
  const calls = mock.method(globalThis, "fetch", async () => answer());
  return () =>
    calls.mock.calls.map((call) => JSON.parse(String((call.arguments as unknown[] as [string, RequestInit])[1].body)));
}

beforeEach(() => {
  stored.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("plays the server didn't get", () => {
  it("sends a play again with its own id and age once the server is back", async () => {
    mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const failed = serverAnswers(() => {
      throw new TypeError("network down");
    });
    await assert.rejects(countPlay(track, "ana"));
    await sendWaitingPlays("ana");
    const [{ playId }] = failed();
    assert.equal(waitingPlays("ana").length, 1);
    assert.equal(waitingPlays("ben").length, 0);

    mock.restoreAll();
    mock.timers.setTime(1_090_000);
    const sent = serverAnswers(() => Response.json({}, { status: 201 }));
    await sendWaitingPlays("ana");
    assert.deepEqual(sent(), [{ trackId: "t1", playId, agoMs: 90_000 }]);
    assert.equal(stored.size, 0);
  });

  it("keeps a play while the server is failing, but not one it refused", async () => {
    serverAnswers(() => new Response(null, { status: 502 }));
    await assert.rejects(countPlay(track, "ana"));
    assert.equal(waitingPlays("ana").length, 1);

    mock.restoreAll();
    serverAnswers(() => Response.json({ error: "Unknown track" }, { status: 404 }));
    await sendWaitingPlays("ana");
    assert.equal(waitingPlays("ana").length, 0);
  });

  it("drops plays that are too old and storage it can't read", async () => {
    serverAnswers(() => new Response(null, { status: 503 }));
    await assert.rejects(countPlay(track, "ana"));
    assert.equal(waitingPlays("ana", Date.now() + OLDEST_PLAY_MS).length, 0);
    for (const key of stored.keys()) stored.set(key, '[null, {"playId": 1}]');
    assert.deepEqual(waitingPlays("ana"), []);
  });
});
