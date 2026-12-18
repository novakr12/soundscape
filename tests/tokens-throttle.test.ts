import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldTouchToken, TOKEN_TOUCH_AFTER_MS } from "../lib/tokens";

describe("api token touch throttling", () => {
  const now = 1_700_000_000_000;

  it("skips writes within the cooldown when the user agent is unchanged", () => {
    const recent = new Date(now - TOKEN_TOUCH_AFTER_MS + 10_000);
    assert.equal(shouldTouchToken(null, null, "Client/1.0", now), true);
    assert.equal(shouldTouchToken(recent, "Client/1.0", "Client/1.0", now), false);
    assert.equal(shouldTouchToken(recent, null, null, now), false);
    assert.equal(shouldTouchToken(recent, "Client/1.0", "Client/2.0", now), true);
    assert.equal(shouldTouchToken(new Date(now - TOKEN_TOUCH_AFTER_MS - 1), "Client/1.0", "Client/1.0", now), true);
  });
});
