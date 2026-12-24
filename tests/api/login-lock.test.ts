import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { deleteValues, getValue, keys } from "../../lib/kv";
import { clearLoginAttempt, takeLoginAttempt } from "../../lib/live";
import { closeConnections, testUser } from "./helpers";

const user = testUser();
const other = testUser();
const home = `home-${user.run}`;
const away = `away-${user.run}`;
const rush = `rush-${user.run}`;
const right = `right-${user.run}`;
const rightName = `${user.userId}-right`;
const crowd = Array.from({ length: 20 }, (_, i) => `${other.userId}-${i}`);
const crowdNames = [...crowd, `${other.userId}x`];

after(async () => {
  await deleteValues(
    keys.loginFailures(user.userId),
    keys.loginFailures(other.userId),
    keys.loginFailuresFrom(user.userId, home),
    keys.loginFailuresFrom(user.userId, away),
    keys.loginFailuresFrom(other.userId, away),
    keys.loginFailuresFrom(other.userId, rush),
    keys.loginFailuresAt(home),
    keys.loginFailuresAt(away),
    keys.loginFailuresAt(rush),
    keys.loginFailures(rightName),
    keys.loginFailuresFrom(rightName, right),
    keys.loginFailuresAt(right),
    ...crowdNames.flatMap((name) => [keys.loginFailures(name), keys.loginFailuresFrom(name, away)]),
  );
  await closeConnections();
});

describe("login lockout", () => {
  it("locks only the place that got the password wrong five times", async () => {
    for (let i = 0; i < 5; i++) assert.equal(await takeLoginAttempt(user.userId, home), true);
    assert.equal(await takeLoginAttempt(user.userId, home), false);
    assert.equal(await takeLoginAttempt(user.userId, away), true);
    await clearLoginAttempt(user.userId, away);
  });

  it("forgets a place's mistakes once the right password is given there", async () => {
    assert.equal(await takeLoginAttempt(user.userId, away), true);
    await clearLoginAttempt(user.userId, away);
    for (let i = 0; i < 5; i++) assert.equal(await takeLoginAttempt(user.userId, away), true);
    await clearLoginAttempt(user.userId, away);
  });

  it("stops one place trying many accounts", async () => {
    await deleteValues(keys.loginFailuresAt(away));
    for (const name of crowd) assert.equal(await takeLoginAttempt(name, away), true);
    assert.equal(await takeLoginAttempt(`${other.userId}x`, away), false);
  });

  it("lets only five of many attempts sent at once try a password", async () => {
    const results = await Promise.all(Array.from({ length: 40 }, () => takeLoginAttempt(other.userId, rush)));
    assert.equal(results.filter(Boolean).length, 5);
    assert.equal(Number(await getValue(keys.loginFailures(other.userId))), 5);
  });

  it("does not count a correct login against the address or the account", async () => {
    for (let i = 0; i < 25; i++) {
      assert.equal(await takeLoginAttempt(rightName, right), true);
      await clearLoginAttempt(rightName, right);
    }
    assert.equal(Number(await getValue(keys.loginFailuresAt(right))), 0);
  });
});
