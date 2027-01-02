import assert from "node:assert/strict";
import { it } from "node:test";

it("starts the day at local midnight when the clocks change far from UTC", async () => {
  process.env.TIME_ZONE = "Pacific/Auckland";
  const { startOfDay } = await import("../lib/time");
  assert.equal(startOfDay("2026-09-27").toISOString(), "2026-09-26T12:00:00.000Z");
  assert.equal(startOfDay("2026-04-05").toISOString(), "2026-04-04T11:00:00.000Z");
  assert.equal(startOfDay("2026-12-01").toISOString(), "2026-11-30T11:00:00.000Z");
});

it("starts at the first real instant when clocks jump forward at midnight", async () => {
  const cases = [
    { tz: "America/Santiago", day: "2026-09-06", expected: "2026-09-06T04:00:00.000Z" },
    { tz: "America/Havana", day: "2026-03-08", expected: "2026-03-08T05:00:00.000Z" },
    { tz: "Atlantic/Azores", day: "2026-03-29", expected: "2026-03-29T01:00:00.000Z" },
  ];
  for (const [index, { tz, day, expected }] of cases.entries()) {
    process.env.TIME_ZONE = tz;
    const mod = await import(`../lib/time?case=${index}`);
    const start = mod.startOfDay(day);
    assert.equal(start.toISOString(), expected, tz);
    assert.equal(mod.localDay(start), day, tz);
    assert.notEqual(mod.localDay(new Date(start.getTime() - 1)), day, tz);
  }
});
