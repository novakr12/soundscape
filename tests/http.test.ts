import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readResponseBytes } from "../lib/http";

describe("readResponseBytes", () => {
  it("reads chunked responses within the byte limit", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const response = new Response(stream);
    const bytes = await readResponseBytes(response, 5);
    assert.deepEqual(bytes, Buffer.from([1, 2, 3, 4, 5]));
  });

  it("cancels and returns null when a chunked response exceeds the byte limit", async () => {
    let cancelled = false;
    let pushed = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pushed += 1;
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(stream);
    const bytes = await readResponseBytes(response, 6);
    assert.equal(bytes, null);
    assert.equal(cancelled, true);
    assert.ok(pushed <= 3);
  });

  it("rejects responses whose content-length exceeds the limit without reading", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(stream, { headers: { "content-length": "100" } });
    const bytes = await readResponseBytes(response, 10);
    assert.equal(bytes, null);
    assert.equal(cancelled, true);
  });
});
