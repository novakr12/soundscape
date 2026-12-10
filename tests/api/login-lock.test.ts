import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { deleteValues, keys } from "../../lib/kv";
import { clearLoginFailures, isLoginLocked, recordLoginFailure } from "../../lib/live";
import { closeConnections, testUser } from "./helpers";

const user = testUser();
const other = testUser();
const home = `home-${user.run}`;
const away = `away-${user.run}`;

after(async () => {
  await deleteValues(
    keys.loginFailures(user.userId),
    keys.loginFailures(other.userId),
    keys.loginFailuresFrom(user.userId, home),
    keys.loginFailuresFrom(user.userId, away),
    keys.loginFailuresFrom(other.userId, away),
    keys.loginFailuresAt(home),
    keys.loginFailuresAt(away),
  );
  await closeConnections();
});

describe("login lockout", () => {
  it("locks only the place that got the password wrong five times", async () => {
    for (let i = 0; i < 4; i++) await recordLoginFailure(user.userId, home);
    assert.equal(await isLoginLocked(user.userId, home), false);
    await recordLoginFailure(user.userId, home);
    assert.equal(await isLoginLocked(user.userId, home), true);
    assert.equal(await isLoginLocked(user.userId, away), false);
  });

  it("forgets a place's mistakes once the right password is given there", async () => {
    await recordLoginFailure(user.userId, away);
    await clearLoginFailures(user.userId, away);
    assert.equal(await isLoginLocked(user.userId, away), false);
  });

  it("stops one place trying many accounts", async () => {
    for (let i = 0; i < 20; i++) await recordLoginFailure(other.userId, away);
    assert.equal(await isLoginLocked(`${other.userId}x`, away), true);
  });
});
