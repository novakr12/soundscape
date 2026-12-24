import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { serverAnswers } from "../lib/server-answers";

describe("serverAnswers", () => {
  afterEach(() => mock.restoreAll());

  it("tells an outage from a server that answers", async () => {
    const asked = mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
    assert.equal(await serverAnswers(), true);
    asked.mock.mockImplementation(async () => new Response(null, { status: 404 }));
    assert.equal(await serverAnswers(), true);
    asked.mock.mockImplementation(async () => new Response(null, { status: 502 }));
    assert.equal(await serverAnswers(), false);
    asked.mock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    assert.equal(await serverAnswers(), false);
  });
});
