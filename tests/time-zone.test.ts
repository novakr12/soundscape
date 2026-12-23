import assert from "node:assert/strict";
import { it } from "node:test";

it("starts the day at local midnight when the clocks change far from UTC", async () => {
  process.env.TIME_ZONE = "Pacific/Auckland";
  const { startOfDay } = await import("../lib/time");
  assert.equal(startOfDay("2026-09-27").toISOString(), "2026-09-26T12:00:00.000Z");
  assert.equal(startOfDay("2026-04-05").toISOString(), "2026-04-04T11:00:00.000Z");
  assert.equal(startOfDay("2026-12-01").toISOString(), "2026-11-30T11:00:00.000Z");
});
