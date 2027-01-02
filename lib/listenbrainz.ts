import type { TransactionSql } from "postgres";
import { linkAlbums, trackNumber } from "./albums";
import { resolveTracks } from "./aliases";
import { withoutKnownPlays } from "./dedupe";
import { request } from "./http";
import { type ImportResult, importListens, type Listen } from "./imports";
import { deleteValues, extendValue, keys, takeLock } from "./kv";
import { sql } from "./postgres";

const api = () => process.env.LISTENBRAINZ_API_URL ?? "https://api.listenbrainz.org/1";
const SOURCE = "listenbrainz";
const PAGE_SIZE = 1000;
const LOCK_SECONDS = 10 * 60;
const PAGES_BEFORE_ANSWER = 5;

type ListenBrainzListen = {
  listened_at: number;
  track_metadata: {
    artist_name: string;
    track_name: string;
    release_name?: string;
    additional_info?: { recording_mbid?: string; duration_ms?: number; tracknumber?: string | number };
    mbid_mapping?: { recording_mbid?: string };
  };
};

export type ImportState = {
  externalUser: string;
  listenedUpTo: Date;
  importedAt: Date;
};

export type ListenBrainzRun = ImportResult & {
  listenBrainzUser: string;
  sinceTs: number;
  newest?: Date;
  maxTs?: number;
  boundarySeen?: Map<string, number>;
  done: boolean;
  generation?: number;
};

export class ImportError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function boundaryKey(listen: ListenBrainzListen) {
  return `${listen.listened_at}\0${listen.track_metadata.artist_name ?? ""}\0${listen.track_metadata.track_name ?? ""}`;
}

function boundaryCounts(page: ListenBrainzListen[], timestamp: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const listen of page) {
    if (listen.listened_at !== timestamp) continue;
    const key = boundaryKey(listen);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function stripBoundarySeen(page: ListenBrainzListen[], seen?: Map<string, number>): ListenBrainzListen[] {
  if (!seen || seen.size === 0) return page;
  return page.filter((listen) => {
    const key = boundaryKey(listen);
    const remaining = seen.get(key) ?? 0;
    if (remaining <= 0) return true;
    if (remaining === 1) seen.delete(key);
    else seen.set(key, remaining - 1);
    return false;
  });
}

// ListenBrainz max_ts is strictly exclusive, so step to oldest + 1 to avoid
// skipping listens sharing the boundary second; step to oldest if the whole
// page sits on one second so pagination always makes progress.
export function nextMaxTs(page: { listened_at: number }[], currentMaxTs?: number): number | undefined {
  const oldest = page.at(-1)?.listened_at;
  if (oldest === undefined) return undefined;
  const overlap = oldest + 1;
  if (page[0].listened_at === oldest || (currentMaxTs !== undefined && overlap >= currentMaxTs)) {
    return oldest;
  }
  return overlap;
}

async function fetchPage(listenBrainzUser: string, maxTs?: number): Promise<ListenBrainzListen[]> {
  const query = new URLSearchParams({ count: String(PAGE_SIZE) });
  if (maxTs !== undefined) query.set("max_ts", String(maxTs));
  const url = `${api()}/user/${encodeURIComponent(listenBrainzUser)}/listens?${query}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response;
    try {
      response = await request(url, { timeoutMs: 20_000 });
    } catch {
      throw new ImportError("ListenBrainz is unreachable, try again later");
    }
    if (response.status === 404) throw new ImportError(`No ListenBrainz user named ${listenBrainzUser}`);
    if (response.status === 429) {
      await sleep((Number(response.headers.get("x-ratelimit-reset-in") ?? 5) + 1) * 1000);
      continue;
    }
    if (!response.ok) throw new ImportError(`ListenBrainz answered ${response.status}, try again later`);
    const body = (await response.json()) as { payload: { listens: ListenBrainzListen[] } };
    return body.payload.listens;
  }
  throw new ImportError("ListenBrainz is rate limiting us, try again in a minute");
}

export async function albumsFromListenBrainz(listenBrainzUser: string): Promise<{ listens: number; linked: number }> {
  let listens = 0;
  let linked = 0;
  let maxTs: number | undefined;
  let boundarySeen: Map<string, number> | undefined;
  for (;;) {
    const page = await fetchPage(listenBrainzUser, maxTs);
    const unseen = stripBoundarySeen(page, boundarySeen);
    listens += unseen.length;
    const resolved = await resolveTracks(
      unseen.map((listen) => ({
        artist: listen.track_metadata.artist_name ?? "",
        title: listen.track_metadata.track_name ?? "",
      })),
    );
    linked += await linkAlbums(
      unseen.flatMap((listen, i) =>
        listen.track_metadata.release_name
          ? [
              {
                trackId: resolved[i].trackId,
                album: listen.track_metadata.release_name,
                number: trackNumber(listen.track_metadata.additional_info?.tracknumber),
              },
            ]
          : [],
      ),
    );
    if (page.length < PAGE_SIZE) return { listens, linked };
    const oldest = page[page.length - 1].listened_at;
    const next = nextMaxTs(page, maxTs);
    if (next === undefined || next <= 0) return { listens, linked };
    boundarySeen = next === oldest + 1 ? boundaryCounts(page, oldest) : undefined;
    maxTs = next;
  }
}

export async function listenBrainzAccounts(): Promise<{ userId: string; listenBrainzUser: string }[]> {
  const rows = await sql`SELECT user_id, external_user FROM import_state WHERE source = ${SOURCE} ORDER BY user_id`;
  return rows.map((row) => ({ userId: row.user_id, listenBrainzUser: row.external_user }));
}

export async function getImportState(userId: string): Promise<ImportState | null> {
  const [row] = await sql`
    SELECT external_user, listened_up_to, imported_at FROM import_state WHERE user_id = ${userId} AND source = ${SOURCE}`;
  return row
    ? { externalUser: row.external_user, listenedUpTo: row.listened_up_to, importedAt: row.imported_at }
    : null;
}

async function saveImportState(
  userId: string,
  listenBrainzUser: string,
  upTo: Date,
  importedAt: Date,
  db: typeof sql | TransactionSql = sql,
) {
  await db`
    INSERT INTO import_state (user_id, source, external_user, listened_up_to, imported_at)
    VALUES (${userId}, ${SOURCE}, ${listenBrainzUser}, ${upTo}, ${importedAt})
    ON CONFLICT (user_id, source) DO UPDATE SET external_user = excluded.external_user,
      listened_up_to = excluded.listened_up_to, imported_at = excluded.imported_at`;
}

async function historyGenerationOf(userId: string, db: typeof sql | TransactionSql = sql): Promise<number> {
  const [row] = await db`SELECT value FROM kv WHERE key = ${keys.historyGeneration(userId)}`;
  return row ? Number(row.value) : 0;
}

function toListens(listens: ListenBrainzListen[]): Listen[] {
  return listens.map((listen) => ({
    artist: listen.track_metadata.artist_name ?? "",
    title: listen.track_metadata.track_name ?? "",
    playedAt: new Date(listen.listened_at * 1000),
    mbid: listen.track_metadata.mbid_mapping?.recording_mbid ?? listen.track_metadata.additional_info?.recording_mbid,
    durationMs: listen.track_metadata.additional_info?.duration_ms,
    album: listen.track_metadata.release_name,
    trackNumber: trackNumber(listen.track_metadata.additional_info?.tracknumber),
  }));
}

async function importPages(userId: string, run: ListenBrainzRun, pages = Infinity) {
  const generation = run.generation ?? 0;
  for (let i = 0; i < pages && !run.done; i++) {
    if ((await historyGenerationOf(userId)) !== generation) {
      run.done = true;
      return;
    }
    const page = await fetchPage(run.listenBrainzUser, run.maxTs);
    const unseen = stripBoundarySeen(page, run.boundarySeen);
    const newer = unseen.filter((listen) => listen.listened_at > run.sinceTs);
    const listens = toListens(newer);
    const fresh = await withoutKnownPlays(userId, listens);
    const nextNewest = run.newest ?? listens[0]?.playedAt;
    const oldest = page.at(-1)?.listened_at;
    const next = nextMaxTs(page, run.maxTs);
    const hitSince = oldest !== undefined && oldest <= run.sinceTs;
    const isLast = page.length < PAGE_SIZE || hitSince || next === undefined || next <= 0;
    const committed = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`history:${userId}`}))`;
      if ((await historyGenerationOf(userId, tx)) !== generation) return null;
      const result = await importListens(userId, fresh, tx);
      if (isLast && nextNewest) await saveImportState(userId, run.listenBrainzUser, nextNewest, new Date(), tx);
      return result;
    });
    if (!committed) {
      run.done = true;
      return;
    }
    await deleteValues(keys.listeningRecord(userId));
    run.imported += committed.imported;
    run.skipped += listens.length - fresh.length + committed.skipped;
    run.catalogNodesCreated += committed.catalogNodesCreated;
    run.newest = nextNewest;
    run.boundarySeen =
      !isLast && oldest !== undefined && next === oldest + 1 ? boundaryCounts(page, oldest) : undefined;
    run.maxTs = next;
    run.done = isLast;
    await extendValue(keys.importLock(userId), LOCK_SECONDS);
  }
}

export async function startListenBrainzImport(userId: string, listenBrainzUser: string): Promise<ListenBrainzRun> {
  if (!(await takeLock(keys.importLock(userId), LOCK_SECONDS))) {
    throw new ImportError("An import is already running for your account");
  }

  let running = false;
  try {
    const [state, generation] = await Promise.all([getImportState(userId), historyGenerationOf(userId)]);
    const known = state?.externalUser.toLowerCase() === listenBrainzUser.toLowerCase();
    const run: ListenBrainzRun = {
      listenBrainzUser,
      sinceTs: known && state ? Math.floor(state.listenedUpTo.getTime() / 1000) : 0,
      done: false,
      imported: 0,
      skipped: 0,
      catalogNodesCreated: 0,
      generation,
    };
    await importPages(userId, run, PAGES_BEFORE_ANSWER);
    running = !run.done;
    return run;
  } finally {
    if (!running) await deleteValues(keys.importLock(userId));
  }
}

export async function finishListenBrainzImport(userId: string, run: ListenBrainzRun) {
  if (run.done) return;
  try {
    await importPages(userId, run);
  } finally {
    await deleteValues(keys.importLock(userId));
  }
}
