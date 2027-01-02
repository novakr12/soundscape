import { validMbid } from "./catalog";
import { request } from "./http";
import type { JobResult } from "./jobs";
import { deleteValues, takeLock } from "./kv";
import { type JSONValue, sql } from "./postgres";
import { encrypt, tryDecrypt } from "./servers";

const RELAY_URL = process.env.LISTENBRAINZ_RELAY_URL ?? "https://api.listenbrainz.org/1/";
const MAX_QUEUE = 10_000;
const FLUSH_BATCH = 50;
const FLUSH_LOCK = "relay:flush";
const FLUSH_LOCK_SECONDS = 10 * 60;
const RELAY_PURPOSE = "relay";
const ENCRYPTED = /^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/;

export type Relay = {
  token: string;
  listenBrainzUser: string;
};

export type RelayedListen = {
  listened_at?: number;
  track_metadata?: {
    artist_name?: string;
    track_name?: string;
    release_name?: string;
    additional_info?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type Submission = {
  listen_type?: string;
  payload?: RelayedListen[];
};

type SendResult = "ok" | "retry" | "unauthorized" | "bad_request" | "rejected";
type DeliveryResult = "ok" | "retry" | "unauthorized" | "rejected";

export class RelayError extends Error {}

export function sanitizeRelayedListen<T extends RelayedListen>(listen: T): T {
  const info = listen.track_metadata?.additional_info;
  if (!info || typeof info !== "object" || Array.isArray(info) || !("recording_mbid" in info)) {
    return listen;
  }
  const mbid = validMbid(info.recording_mbid);
  if (mbid && mbid === info.recording_mbid) return listen;
  const { recording_mbid: _drop, ...restInfo } = info;
  const nextInfo = mbid ? { ...restInfo, recording_mbid: mbid } : restInfo;
  return {
    ...listen,
    track_metadata: {
      ...listen.track_metadata,
      additional_info: nextInfo,
    },
  };
}

export function sanitizeSubmission(body: Submission): Submission {
  if (!Array.isArray(body.payload)) return body;
  let changed = false;
  const payload = body.payload.map((entry) => {
    const clean = sanitizeRelayedListen(entry);
    if (clean !== entry) changed = true;
    return clean;
  });
  return changed ? { ...body, payload } : body;
}

export function readRelayToken(stored: string): string | null {
  return ENCRYPTED.test(stored) ? tryDecrypt(stored, RELAY_PURPOSE) : stored;
}

export async function getRelay(userId: string): Promise<Relay | null> {
  const [row] = await sql`SELECT listenbrainz_token, listenbrainz_user FROM relay_settings WHERE user_id = ${userId}`;
  const token = row && readRelayToken(row.listenbrainz_token);
  return token ? { token, listenBrainzUser: row.listenbrainz_user } : null;
}

export async function saveRelay(userId: string, token: string): Promise<Relay> {
  let response: Response;
  try {
    response = await request(`${RELAY_URL}validate-token`, {
      headers: { Authorization: `Token ${token}` },
      timeoutMs: 10_000,
    });
  } catch {
    throw new RelayError("ListenBrainz is unreachable, try again later.");
  }
  const body = (await response.json().catch(() => null)) as { valid?: boolean; user_name?: string } | null;
  if (!body?.valid || !body.user_name) throw new RelayError("ListenBrainz did not accept that token.");

  await sql`
    INSERT INTO relay_settings (user_id, listenbrainz_token, listenbrainz_user)
    VALUES (${userId}, ${encrypt(token, RELAY_PURPOSE)}, ${body.user_name})
    ON CONFLICT (user_id) DO UPDATE SET listenbrainz_token = excluded.listenbrainz_token,
      listenbrainz_user = excluded.listenbrainz_user, created_at = now()`;
  return { token, listenBrainzUser: body.user_name };
}

export async function removeRelay(userId: string) {
  await sql`DELETE FROM relay_settings WHERE user_id = ${userId}`;
  await sql`DELETE FROM relay_queue WHERE user_id = ${userId}`;
}

async function send(token: string, body: Submission): Promise<SendResult> {
  let response: Response;
  try {
    response = await request(`${RELAY_URL}submit-listens`, {
      method: "POST",
      headers: { Authorization: `Token ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 10_000,
    });
  } catch {
    return "retry";
  }
  if (response.ok) return "ok";
  if (response.status === 401) return "unauthorized";
  if (response.status === 429 || response.status >= 500) return "retry";
  if (response.status === 400 || response.status === 413) return "bad_request";
  console.warn(`ListenBrainz relay: rejected with ${response.status}`);
  return "rejected";
}

async function deliver(
  token: string,
  body: Submission,
): Promise<{ result: DeliveryResult; sent: number; remaining: RelayedListen[] }> {
  const clean = sanitizeSubmission(body);
  const items = Array.isArray(clean.payload) ? clean.payload : null;
  if (!items || items.length <= 1) {
    const status = await send(token, clean);
    if (status === "ok") return { result: "ok", sent: items?.length ?? 1, remaining: [] };
    if (status === "retry" || status === "unauthorized") {
      return { result: status, sent: 0, remaining: items ?? [] };
    }
    if (status === "bad_request") console.warn("ListenBrainz relay: rejected with 400");
    return { result: "rejected", sent: 0, remaining: [] };
  }

  // Bisect batches on 400/413 so one bad listen cannot drop the valid ones around it.
  const pending: RelayedListen[][] = [items];
  let sent = 0;
  while (pending.length > 0) {
    const chunk = pending.shift()!;
    const status = await send(token, { ...clean, payload: chunk });
    if (status === "ok") {
      sent += chunk.length;
      continue;
    }
    if (status === "bad_request" && chunk.length > 1) {
      const mid = Math.ceil(chunk.length / 2);
      pending.unshift(chunk.slice(0, mid), chunk.slice(mid));
      continue;
    }
    if (status === "retry" || status === "unauthorized") {
      return { result: status, sent, remaining: [chunk, ...pending].flat() };
    }
    if (status === "bad_request") {
      console.warn("ListenBrainz relay: dropped invalid listen after 400");
      continue;
    }
    if (chunk.length === items.length) {
      return { result: "rejected", sent: 0, remaining: [] };
    }
  }
  return { result: sent > 0 ? "ok" : "rejected", sent, remaining: [] };
}

export async function flushRelayQueue(): Promise<JobResult> {
  if (!(await takeLock(FLUSH_LOCK, FLUSH_LOCK_SECONDS))) return { checked: 0, found: 0 };
  let checked = 0;
  let found = 0;
  const skippedUsers: string[] = [];
  try {
    for (let i = 0; i < FLUSH_BATCH; i++) {
      const [job] = await sql`
        SELECT q.id, q.user_id, q.body, r.listenbrainz_token
        FROM relay_queue q LEFT JOIN relay_settings r ON r.user_id = q.user_id
        WHERE q.user_id <> ALL(${skippedUsers}::text[])
        ORDER BY q.id LIMIT 1`;
      if (!job) break;
      const token = job.listenbrainz_token && readRelayToken(job.listenbrainz_token);
      if (job.listenbrainz_token && !token) {
        skippedUsers.push(job.user_id);
        continue;
      }
      checked++;
      const delivery = token ? await deliver(token, job.body) : { result: "rejected" as const, sent: 0, remaining: [] };
      if (delivery.result === "retry" || delivery.result === "unauthorized") {
        if (
          delivery.remaining.length > 0 &&
          Array.isArray(job.body?.payload) &&
          delivery.remaining.length < job.body.payload.length
        ) {
          const updated = { ...job.body, payload: delivery.remaining };
          await sql`UPDATE relay_queue SET body = ${sql.json(updated as JSONValue)} WHERE id = ${job.id}`;
        }
        if (delivery.result === "retry") {
          return { checked, found, unreachable: true, reason: "ListenBrainz was unreachable" };
        }
        skippedUsers.push(job.user_id);
        continue;
      }
      await sql`DELETE FROM relay_queue WHERE id = ${job.id}`;
      if (delivery.result === "ok") found++;
    }
  } finally {
    await deleteValues(FLUSH_LOCK);
  }
  return { checked, found };
}

export async function relaySubmission(userId: string, body: Submission) {
  const relay = await getRelay(userId);
  if (!relay) return;

  const clean = sanitizeSubmission(body);
  const delivery = await deliver(relay.token, clean);
  if (delivery.result === "ok") {
    await flushRelayQueue();
  } else if (
    (delivery.result === "retry" || delivery.result === "unauthorized") &&
    clean.listen_type !== "playing_now"
  ) {
    const toQueue =
      delivery.remaining.length > 0 && Array.isArray(clean.payload) ? { ...clean, payload: delivery.remaining } : clean;
    await sql`INSERT INTO relay_queue (user_id, body) VALUES (${userId}, ${sql.json(toQueue as JSONValue)})`;
    await sql`
      DELETE FROM relay_queue
      WHERE user_id = ${userId}
        AND id IN (
          SELECT id FROM relay_queue
          WHERE user_id = ${userId}
          ORDER BY id DESC
          OFFSET ${MAX_QUEUE}
        )`;
  }
}

type Song = { artist: string; title: string };

function submission(type: "single" | "playing_now", song: Song, playedAt?: string | Date) {
  return {
    listen_type: type,
    payload: [
      {
        ...(playedAt ? { listened_at: Math.floor(new Date(playedAt).getTime() / 1000) } : {}),
        track_metadata: {
          artist_name: song.artist,
          track_name: song.title,
          additional_info: { media_player: "Soundscape", submission_client: "Soundscape" },
        },
      },
    ],
  };
}

export async function relayPlay(userId: string, play: Song & { playedAt: string | Date }) {
  await relaySubmission(userId, submission("single", play, play.playedAt));
}

export async function relayNowPlaying(userId: string, song: Song) {
  await relaySubmission(userId, submission("playing_now", song));
}

export async function queuedForUser(userId: string): Promise<number> {
  const [{ queued }] = await sql`SELECT count(*) AS queued FROM relay_queue WHERE user_id = ${userId}`;
  return queued;
}
