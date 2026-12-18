import { applePreviewFor } from "./apple-preview";
import { ensureDeezerId, getPreviewUrl } from "./deezer";
import { limitedAudioStream, request } from "./http";
import { getValue, keys, setValue } from "./kv";
import { isPlayableType, withMediaSafety } from "./media-safety";
import { findFullSong, getNavidrome, isSongId, type Navidrome } from "./navidrome";
import { canStream, readPartySongId } from "./parties";
import { sql } from "./postgres";
import { MAX_WAVEFORM_PREVIEW_BYTES, readPeaks } from "./waveform";

export const WAVEFORM_TTL_SECONDS = 90 * 24 * 60 * 60;
const MAX_PARAM_LENGTH = 300;

export type WaveformTarget =
  | { kind: "full"; cacheKey: string; server: Navidrome; rawSongId: string; writable: boolean }
  | { kind: "preview"; cacheKey: string; trackId: string; writable: boolean };

export function readWaveformParam(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, MAX_PARAM_LENGTH);
  return trimmed ? trimmed : undefined;
}

export async function resolveWaveformTarget(
  userId: string,
  query: { trackId?: string; songId?: string; preview?: boolean },
): Promise<WaveformTarget | null> {
  if (!query.preview) {
    if (query.songId) {
      const shared = readPartySongId(query.songId);
      if (shared) {
        const host = await canStream(userId, shared.partyId, shared.songId);
        const hostServer = host ? await getNavidrome(host) : null;
        if (!host || !hostServer) return null;
        return {
          kind: "full",
          cacheKey: keys.waveformFull(host, shared.songId),
          server: hostServer,
          rawSongId: shared.songId,
          writable: host === userId,
        };
      }
      if (isSongId(query.songId)) {
        const server = await getNavidrome(userId);
        if (server) {
          return {
            kind: "full",
            cacheKey: keys.waveformFull(userId, query.songId),
            server,
            rawSongId: query.songId,
            writable: true,
          };
        }
      }
    } else if (query.trackId) {
      const resolvedSongId = await findFullSong(userId, query.trackId);
      if (resolvedSongId) {
        const server = await getNavidrome(userId);
        if (server) {
          return {
            kind: "full",
            cacheKey: keys.waveformFull(userId, resolvedSongId),
            server,
            rawSongId: resolvedSongId,
            writable: true,
          };
        }
      }
    }
  }

  if (query.trackId) {
    return {
      kind: "preview",
      cacheKey: keys.waveformPreview(query.trackId),
      trackId: query.trackId,
      writable: true,
    };
  }

  return null;
}

export async function isKnownTrack(trackId: string): Promise<boolean> {
  const [row] = await sql`SELECT 1 FROM tracks WHERE id = ${trackId}`;
  return Boolean(row);
}

export async function getCachedWaveform(target: WaveformTarget): Promise<number[] | null> {
  const cached = await getValue<unknown>(target.cacheKey);
  return readPeaks(cached);
}

export async function saveCachedWaveform(target: WaveformTarget, peaks: number[]): Promise<void> {
  await setValue(target.cacheKey, peaks, WAVEFORM_TTL_SECONDS);
}

async function resolvePreviewUrl(trackId: string): Promise<string | null> {
  try {
    const deezerId = await ensureDeezerId(trackId);
    const preview = deezerId == null ? null : await getPreviewUrl(deezerId);
    if (preview) return preview;
  } catch {}
  try {
    return await applePreviewFor(trackId);
  } catch {
    return null;
  }
}

export async function streamPreviewAudio(trackId: string, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) return new Response(null, { status: 499 });
  const preview = await resolvePreviewUrl(trackId);
  if (!preview) return Response.json({ error: "No preview for this track" }, { status: 404 });

  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), 10_000);
  const stop = signal ? AbortSignal.any([waiting.signal, signal]) : waiting.signal;
  let upstream: Response;
  try {
    upstream = await request(preview, { signal: stop });
  } catch {
    return Response.json({ error: "Preview audio is unreachable." }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok || !upstream.body || !isPlayableType(upstream.headers.get("content-type"))) {
    await upstream.body?.cancel().catch(() => {});
    return Response.json({ error: "Preview audio is unavailable." }, { status: 404 });
  }

  const contentLength = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_WAVEFORM_PREVIEW_BYTES) {
    await upstream.body.cancel().catch(() => {});
    return Response.json({ error: "Preview audio is too large for waveform extraction." }, { status: 413 });
  }

  const headers = withMediaSafety(new Headers({ "cache-control": "private, no-store" }));
  for (const name of ["content-type", "content-length"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  const stream = limitedAudioStream(upstream.body, MAX_WAVEFORM_PREVIEW_BYTES, { signal });
  return new Response(stream, { status: 200, headers });
}
