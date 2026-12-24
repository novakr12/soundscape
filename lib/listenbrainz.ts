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
  done: boolean;
};

export class ImportError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPage(listenBrainzUser: string, maxTs?: number): Promise<ListenBrainzListen[]> {
  const query = new URLSearchParams({ count: String(PAGE_SIZE) });
  if (maxTs) query.set("max_ts", String(maxTs));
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
  for (;;) {
    const page = await fetchPage(listenBrainzUser, maxTs);
    listens += page.length;
    const resolved = await resolveTracks(
      page.map((listen) => ({
        artist: listen.track_metadata.artist_name ?? "",
        title: listen.track_metadata.track_name ?? "",
      })),
    );
    linked += await linkAlbums(
      page.flatMap((listen, i) =>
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
    maxTs = page[page.length - 1].listened_at;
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

async function saveImportState(userId: string, listenBrainzUser: string, upTo: Date, importedAt: Date) {
  await sql`
    INSERT INTO import_state (user_id, source, external_user, listened_up_to, imported_at)
    VALUES (${userId}, ${SOURCE}, ${listenBrainzUser}, ${upTo}, ${importedAt})
    ON CONFLICT (user_id, source) DO UPDATE SET external_user = excluded.external_user,
      listened_up_to = excluded.listened_up_to, imported_at = excluded.imported_at`;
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
  for (let i = 0; i < pages && !run.done; i++) {
    const page = await fetchPage(run.listenBrainzUser, run.maxTs);
    const newer = page.filter((listen) => listen.listened_at > run.sinceTs);
    const listens = toListens(newer);
    const fresh = await withoutKnownPlays(userId, listens);
    const result = await importListens(userId, fresh);
    run.imported += result.imported;
    run.skipped += listens.length - fresh.length + result.skipped;
    run.catalogNodesCreated += result.catalogNodesCreated;
    run.newest ??= listens[0]?.playedAt;
    run.maxTs = page.at(-1)?.listened_at;
    run.done = page.length < PAGE_SIZE || newer.length < page.length;
    await extendValue(keys.importLock(userId), LOCK_SECONDS);
  }
  if (run.done && run.newest) await saveImportState(userId, run.listenBrainzUser, run.newest, new Date());
}

export async function startListenBrainzImport(userId: string, listenBrainzUser: string): Promise<ListenBrainzRun> {
  if (!(await takeLock(keys.importLock(userId), LOCK_SECONDS))) {
    throw new ImportError("An import is already running for your account");
  }

  let running = false;
  try {
    const state = await getImportState(userId);
    const known = state?.externalUser.toLowerCase() === listenBrainzUser.toLowerCase();
    const run: ListenBrainzRun = {
      listenBrainzUser,
      sinceTs: known && state ? Math.floor(state.listenedUpTo.getTime() / 1000) : 0,
      done: false,
      imported: 0,
      skipped: 0,
      catalogNodesCreated: 0,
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
