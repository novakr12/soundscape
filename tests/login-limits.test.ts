import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addressFrom } from "../lib/client-address";
import { tooManyFailures } from "../lib/login-limits";

describe("login limits", () => {
  it("locks one account from one place after five wrong passwords", () => {
    assert.equal(tooManyFailures({ here: 4, address: 4, account: 4 }), false);
    assert.equal(tooManyFailures({ here: 5, address: 5, account: 5 }), true);
  });

  it("stops one place guessing many accounts, and many places guessing one", () => {
    assert.equal(tooManyFailures({ here: 0, address: 19, account: 0 }), false);
    assert.equal(tooManyFailures({ here: 0, address: 20, account: 0 }), true);
    assert.equal(tooManyFailures({ here: 0, address: 0, account: 50 }), true);
  });

  it("trusts the address the nearest proxy added, not one the visitor wrote", () => {
    assert.equal(addressFrom(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.9" })), "10.0.0.9");
    assert.equal(addressFrom(new Headers({ "x-real-ip": "10.0.0.7" })), "10.0.0.7");
    assert.equal(addressFrom(new Headers()), "unknown");
    assert.equal(addressFrom(new Headers({ "x-forwarded-for": "a".repeat(200) })).length, 64);
  });
});
