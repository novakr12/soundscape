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
let customListens: { listened_at: number; track_metadata: { artist_name: string; track_name: string } }[] | null = null;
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
    const source =
      customListens ??
      Array.from({ length: total }, (_, i) => ({
        listened_at: NEWEST - i * 100,
        track_metadata: { artist_name: user.artist, track_name: `Song ${i % 3}` },
      }));
    const listens = source.filter((listen) => listen.listened_at < maxTs);
    response.end(JSON.stringify({ payload: { listens: listens.slice(0, Number(params.get("count"))) } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.LISTENBRAINZ_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await createTestUser(user.userId);
});

beforeEach(async () => {
  await deleteAllPlays(user.userId);
  customListens = null;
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
    assert.deepEqual([run.done, run.imported, run.skipped], [false, 4996, 0]);
    assert.equal(await getImportState(user.userId), null);
    await assert.rejects(startListenBrainzImport(user.userId, "ana"), /already running/);
    await finishListenBrainzImport(user.userId, run);
    assert.equal(await counted(), 6500);
    assert.equal((await getImportState(user.userId))?.listenedUpTo.getTime(), NEWEST * 1000);
  });

  it("keeps listens that share a boundary timestamp across pages and handles >1000 listens in one second", async () => {
    const boundaryTs = NEWEST - 200_000;
    customListens = [
      ...Array.from({ length: 999 }, (_, i) => ({
        listened_at: NEWEST - i * 100,
        track_metadata: { artist_name: user.artist, track_name: `Song ${i % 3}` },
      })),
      { listened_at: boundaryTs, track_metadata: { artist_name: user.artist, track_name: "Boundary First" } },
      { listened_at: boundaryTs, track_metadata: { artist_name: user.artist, track_name: "Boundary Second" } },
      { listened_at: boundaryTs - 100, track_metadata: { artist_name: user.artist, track_name: "After Boundary" } },
    ];
    const run = await startListenBrainzImport(user.userId, "ana");
    await finishListenBrainzImport(user.userId, run);
    assert.equal(run.done, true);
    assert.equal(await counted(), 1002);
    const boundaryRows = await sql`
      SELECT t.title FROM plays p JOIN tracks t ON t.id = p.track_id
      WHERE p.user_id = ${user.userId} AND p.played_at = ${new Date(boundaryTs * 1000)}
      ORDER BY t.title`;
    assert.deepEqual(
      boundaryRows.map((row) => row.title),
      ["Boundary First", "Boundary Second"],
    );

    await deleteAllPlays(user.userId);
    const crowdedTs = NEWEST - 500_000;
    customListens = [
      ...Array.from({ length: 1005 }, (_, i) => ({
        listened_at: crowdedTs,
        track_metadata: { artist_name: user.artist, track_name: `Crowded ${i}` },
      })),
      { listened_at: crowdedTs - 100, track_metadata: { artist_name: user.artist, track_name: "Older Survivor" } },
    ];
    pages = 0;
    const crowded = await startListenBrainzImport(user.userId, "ana");
    await finishListenBrainzImport(user.userId, crowded);
    assert.equal(crowded.done, true);
    assert.ok(pages <= 4);
    const [older] = await sql`
      SELECT 1 FROM plays p JOIN tracks t ON t.id = p.track_id
      WHERE p.user_id = ${user.userId} AND t.title = 'Older Survivor'`;
    assert.ok(older);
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
    const run = await startListenBrainzImport(user.userId, "ana");
    await finishListenBrainzImport(user.userId, run);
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
