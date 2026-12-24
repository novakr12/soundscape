import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addressFrom } from "../lib/client-address";

describe("client address", () => {
  it("trusts the address the nearest proxy added, not one the visitor wrote", () => {
    assert.equal(addressFrom(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.9" })), "10.0.0.9");
    assert.equal(addressFrom(new Headers({ "x-real-ip": "10.0.0.7" })), "10.0.0.7");
    assert.equal(addressFrom(new Headers()), "unknown");
    assert.equal(addressFrom(new Headers({ "x-forwarded-for": "a".repeat(200) })).length, 64);
  });
});
