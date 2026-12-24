import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { openLiveSource } from "../lib/live-source";

class FakeSource extends EventTarget {
  static OPEN = 1;
  static CLOSED = 2;
  static made: FakeSource[] = [];
  readyState = 0;
  constructor(readonly url: string) {
    super();
    FakeSource.made.push(this);
  }
  become(readyState: number, event: string) {
    this.readyState = readyState;
    this.dispatchEvent(new Event(event));
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
}

describe("openLiveSource", () => {
  const before = globalThis.EventSource;

  beforeEach(() => {
    FakeSource.made = [];
    globalThis.EventSource = FakeSource as unknown as typeof EventSource;
    mock.timers.enable({ apis: ["setTimeout"] });
  });

  afterEach(() => {
    globalThis.EventSource = before;
    mock.timers.reset();
  });

  it("opens again after the browser gave up, waiting longer each time", () => {
    const heard: FakeSource[] = [];
    const live = openLiveSource("/live", (source) => heard.push(source as unknown as FakeSource));
    FakeSource.made[0].become(0, "error");
    mock.timers.tick(60_000);
    assert.equal(FakeSource.made.length, 1);
    FakeSource.made[0].become(2, "error");
    assert.equal(live.isOpen(), false);
    mock.timers.tick(2000);
    assert.equal(FakeSource.made.length, 2);
    FakeSource.made[1].become(2, "error");
    mock.timers.tick(2000);
    assert.equal(FakeSource.made.length, 2);
    mock.timers.tick(2000);
    assert.equal(FakeSource.made.length, 3);
    FakeSource.made[2].become(1, "open");
    assert.equal(live.isOpen(), true);
    FakeSource.made[2].become(2, "error");
    mock.timers.tick(2000);
    assert.equal(FakeSource.made.length, 4);
    assert.deepEqual(heard, FakeSource.made);
  });

  it("stays closed once closed", () => {
    const live = openLiveSource("/live", () => {});
    FakeSource.made[0].become(2, "error");
    live.close();
    mock.timers.tick(120_000);
    assert.equal(FakeSource.made.length, 1);
  });
});
