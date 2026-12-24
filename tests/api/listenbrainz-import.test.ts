import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { importListens } from "../../lib/imports";
import { deleteValues, takeLock } from "../../lib/kv";
import { finishListenBrainzImport, getImportState, startListenBrainzImport } from "../../lib/listenbrainz";
import { deleteAllPlays } from "../../lib/play-edits";
import { sql } from "../../lib/postgres";
import { closeConnections, createTestUser, removeTestUser, testUser } from "./helpers";

const user = testUser();
const NEWEST = 1_700_000_000;
const savedUrl = process.env.LISTENBRAINZ_API_URL;
let total = 0;
let failAfter = Infinity;
let pages = 0;
let server: Server;

async function counted() {
  const [row] = await sql`SELECT count(*) AS plays FROM plays WHERE user_id = ${user.userId}`;
  return row.plays;
}

before(async () => {
  server = createServer((request, response) => {
    const params = new URL(request.url ?? "", "http://localhost").searchParams;
    if (++pages > failAfter) {
      response.statusCode = 500;
      return response.end();
    }
    const maxTs = Number(params.get("max_ts") ?? Infinity);
    const listens = Array.from({ length: total }, (_, i) => ({
      listened_at: NEWEST - i * 100,
      track_metadata: { artist_name: user.artist, track_name: `Song ${i % 3}` },
    })).filter((listen) => listen.listened_at < maxTs);
    response.end(JSON.stringify({ payload: { listens: listens.slice(0, Number(params.get("count"))) } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.LISTENBRAINZ_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await createTestUser(user.userId);
});

beforeEach(async () => {
  await deleteAllPlays(user.userId);
  failAfter = Infinity;
  pages = 0;
});

after(async () => {
  server.close();
  if (savedUrl === undefined) delete process.env.LISTENBRAINZ_API_URL;
  else process.env.LISTENBRAINZ_API_URL = savedUrl;
  await removeTestUser(user);
  await closeConnections();
});

describe("importing from ListenBrainz", () => {
  it("skips plays you already have and treats the name the same in any capitals", async () => {
    total = 4;
    await importListens(user.userId, [
      { artist: user.artist, title: "Song 0", playedAt: new Date((NEWEST + 20) * 1000) },
    ]);
    const first = await startListenBrainzImport(user.userId, "ana");
    assert.deepEqual([first.done, first.imported, first.skipped], [true, 3, 1]);
    const second = await startListenBrainzImport(user.userId, "Ana");
    assert.equal(second.sinceTs, NEWEST);
    assert.equal(second.imported, 0);
    assert.equal(await counted(), 4);
  });

  it("brings in the whole history and only then remembers how far it got", async () => {
    total = 6500;
    const run = await startListenBrainzImport(user.userId, "ana");
    assert.deepEqual([run.done, run.imported], [false, 5000]);
    assert.equal(await getImportState(user.userId), null);
    await assert.rejects(startListenBrainzImport(user.userId, "ana"), /already running/);
    await finishListenBrainzImport(user.userId, run);
    assert.equal(await counted(), 6500);
    assert.equal((await getImportState(user.userId))?.listenedUpTo.getTime(), NEWEST * 1000);
  });

  it("starts over without doubles after it stopped halfway", async () => {
    total = 6500;
    const run = await startListenBrainzImport(user.userId, "ana");
    failAfter = pages + 1;
    await assert.rejects(finishListenBrainzImport(user.userId, run), /answered 500/);
    assert.equal(await getImportState(user.userId), null);
    failAfter = Infinity;
    const again = await startListenBrainzImport(user.userId, "ana");
    await finishListenBrainzImport(user.userId, again);
    assert.equal(await counted(), 6500);
    assert.equal(await takeLock(`import:lock:${user.userId}`, 1), true);
  });

  it("starts over for people whose old import may have stopped at 5,000", async () => {
    const migration = readFileSync("postgres/021_listenbrainz_import_state.sql", "utf8");
    const undo = new Error("undo");
    const seen: number[] = [];
    await deleteValues(`import:lock:${user.userId}`);
    total = 4999;
    await startListenBrainzImport(user.userId, "ana");
    const migrated = sql.begin(async (transaction) => {
      const migrate = async () => {
        await transaction.unsafe(migration);
        const [row] = await transaction`SELECT listened_up_to FROM import_state WHERE user_id = ${user.userId}`;
        seen.push(row.listened_up_to.getTime());
      };
      await migrate();
      await transaction`
        INSERT INTO plays (id, user_id, track_id, played_at)
        SELECT gen_random_uuid(), user_id, track_id, now() FROM plays WHERE user_id = ${user.userId} LIMIT 1`;
      await migrate();
      throw undo;
    });
    await assert.rejects(migrated, undo);
    assert.deepEqual(seen, [NEWEST * 1000, 0]);
  });
});
