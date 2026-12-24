import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { GET } from "../app/sw.js/route";

const ORIGIN = "https://music.example";

async function clickNotification(pages: { focused?: boolean; visible?: boolean; answers?: boolean }[]) {
  const done: string[] = [];
  const windows = pages.map((page, at) => {
    const client = {
      url: `${ORIGIN}/page-${at}`,
      focused: page.focused ?? false,
      visibilityState: page.visible ? "visible" : "hidden",
      focus: async () => {
        done.push(`focus ${at}`);
        return client;
      },
      navigate: async (url: string) => done.push(`navigate ${at} ${url}`),
      postMessage: (message: { open: string }, [port]: MessagePort[]) => {
        done.push(`message ${at} ${message.open}`);
        if (page.answers) port.postMessage(true);
        else port.close();
      },
    };
    return client;
  });
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, listener: (event: unknown) => void) => {
      listeners[name] = listener;
    },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => done.push(`window ${url}`) },
  };
  runInNewContext(await GET().text(), { self, URL, MessageChannel, setTimeout, clearTimeout, Promise });
  let finished: Promise<unknown> = Promise.resolve();
  listeners.notificationclick({
    notification: { close: () => {}, data: { url: "/u/ana" } },
    waitUntil: (work: Promise<unknown>) => {
      finished = work;
    },
  });
  await finished;
  return done;
}

describe("a clicked notification", () => {
  it("lets the page in front open the link by itself, so its music goes on", async () => {
    assert.deepEqual(await clickNotification([{}, { visible: true, answers: true }]), [
      "focus 1",
      `message 1 ${ORIGIN}/u/ana`,
    ]);
    assert.deepEqual(await clickNotification([{ visible: true }, { visible: true, focused: true, answers: true }]), [
      "focus 1",
      `message 1 ${ORIGIN}/u/ana`,
    ]);
  });

  it("loads the link in a page that doesn't answer, or in a new window", async () => {
    assert.deepEqual(await clickNotification([{}]), [
      "focus 0",
      `message 0 ${ORIGIN}/u/ana`,
      `navigate 0 ${ORIGIN}/u/ana`,
    ]);
    assert.deepEqual(await clickNotification([]), [`window ${ORIGIN}/u/ana`]);
  });
});
