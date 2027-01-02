import { after, NextResponse } from "next/server";
import { trackNumber } from "@/lib/albums";
import { resolveTrackId, resolveTracks } from "@/lib/aliases";
import { songArtist, songTitle, validMbid } from "@/lib/catalog";
import { findMissingCovers } from "@/lib/covers";
import { importOnce } from "@/lib/dedupe";
import { findTrackDetails } from "@/lib/deezer";
import { recordError } from "@/lib/errors";
import { durationMsOf, isValidListen, type Listen, MAX_TEXT } from "@/lib/imports";
import { scrobbleToLastfm, sendNowPlayingToLastfm } from "@/lib/lastfm-scrobble";
import { addListeningDetails, getListening, publishListening, publishPlay, setListening } from "@/lib/live";
import { relaySubmission, sanitizeRelayedListen } from "@/lib/relay";
import { cleanText } from "@/lib/text";
import { userForAuthorization } from "@/lib/tokens";

const MAX_LISTENS_PER_REQUEST = 1000;
const LIVE_WINDOW_MS = 10 * 60 * 1000;
const OWN_APPS = new Set(["Soundscape Desktop", "Soundscape Android"]);

type SubmittedListen = {
  listened_at?: number;
  track_metadata?: {
    artist_name?: string;
    track_name?: string;
    release_name?: string;
    additional_info?: {
      duration_ms?: number;
      duration?: number;
      recording_mbid?: string;
      tracknumber?: string | number;
      submission_client?: string;
    };
  };
};

function error(code: number, message: string) {
  return NextResponse.json({ code, error: message }, { status: code });
}

export async function POST(request: Request) {
  const userId = await userForAuthorization(request.headers.get("authorization"), request.headers.get("user-agent"));
  if (!userId) return error(401, "Invalid authorization token.");

  const body = await request.json().catch(() => null);
  const listenType: unknown = body?.listen_type;
  const payload: SubmittedListen[] | undefined = Array.isArray(body?.payload) ? body.payload : undefined;
  if (listenType !== "single" && listenType !== "playing_now" && listenType !== "import") {
    return error(400, "listen_type must be single, playing_now or import.");
  }
  if (!payload || payload.length === 0) return error(400, "payload must contain at least one listen.");
  if (payload.some((listen) => typeof listen !== "object" || listen === null)) {
    return error(400, "Every listen in payload must be an object.");
  }
  if (listenType !== "import" && payload.length !== 1) return error(400, `${listenType} takes exactly one listen.`);
  if (payload.length > MAX_LISTENS_PER_REQUEST)
    return error(400, `At most ${MAX_LISTENS_PER_REQUEST} listens per request.`);

  if (listenType === "playing_now") {
    const metadata = payload[0].track_metadata ?? {};
    const artist = cleanText(String(metadata.artist_name ?? ""), MAX_TEXT);
    const title = cleanText(String(metadata.track_name ?? ""), MAX_TEXT);
    if (!artist || !title) return error(400, "artist_name and track_name are required.");
    const info = metadata.additional_info ?? {};
    const durationMs = durationMsOf(info);
    const album = typeof metadata.release_name === "string" ? cleanText(metadata.release_name, MAX_TEXT) : undefined;
    after(() => sendNowPlayingToLastfm(userId, { artist, title, album, durationMs }));
    const trackId = await resolveTrackId(artist, title);
    if ((await getListening(userId))?.source === "jellyfin") {
      after(() => relaySubmission(userId, body));
      return NextResponse.json({ status: "ok" });
    }
    await setListening(userId, { trackId, title, artist }, durationMs);
    await publishListening(userId);
    after(async () => {
      const details = await findTrackDetails(trackId, artist, title).catch(() => null);
      if (!details) return;
      if (await addListeningDetails(userId, trackId, details)) await publishListening(userId);
    });
    after(() => relaySubmission(userId, body));
    return NextResponse.json({ status: "ok" });
  }

  const listens: Listen[] = payload.map((listen) => ({
    artist: cleanText(String(listen.track_metadata?.artist_name ?? ""), MAX_TEXT),
    title: cleanText(String(listen.track_metadata?.track_name ?? ""), MAX_TEXT),
    playedAt: listen.listened_at ? new Date(listen.listened_at * 1000) : new Date(),
    mbid: validMbid(listen.track_metadata?.additional_info?.recording_mbid),
    durationMs: durationMsOf(listen.track_metadata?.additional_info),
    album:
      typeof listen.track_metadata?.release_name === "string"
        ? cleanText(listen.track_metadata.release_name, MAX_TEXT)
        : undefined,
    trackNumber: trackNumber(listen.track_metadata?.additional_info?.tracknumber),
  }));
  const { fresh, result } = await importOnce(
    userId,
    listens.filter((_, i) => payload[i].listened_at),
    listens.filter((_, i) => !payload[i].listened_at),
  );
  if (result.imported === 0) {
    return fresh.length < listens.length
      ? NextResponse.json({ status: "ok" })
      : error(400, "No valid listens in payload.");
  }
  const nowDate = new Date();
  const isFresh = new Set(fresh);
  const relayPayload = payload.flatMap((entry, i) =>
    isFresh.has(listens[i]) && isValidListen(listens[i], nowDate) ? [sanitizeRelayedListen(entry)] : [],
  );
  after(() => findMissingCovers(userId, result.catalogNodesCreated > 0));
  if (relayPayload.length > 0) after(() => relaySubmission(userId, { ...body, payload: relayPayload }));
  const forLastfm = listens.filter((listen, i) => {
    const client = payload[i].track_metadata?.additional_info?.submission_client;
    return isFresh.has(listen) && (listenType === "single" || OWN_APPS.has(client ?? ""));
  });
  if (forLastfm.length > 0) after(() => scrobbleToLastfm(userId, forLastfm));

  const now = Date.now();
  const maxFutureMs = 5 * 60 * 1000;
  const recent = fresh
    .filter((l) => {
      if (!l.artist || !l.title) return false;
      const age = now - l.playedAt.getTime();
      return age < LIVE_WINDOW_MS && age >= -maxFutureMs;
    })
    .slice(0, 5);
  try {
    const recentIds = await resolveTracks(recent);
    for (const [i, listen] of recent.entries()) {
      await publishPlay({
        userId,
        trackId: recentIds[i].trackId,
        title: songTitle(listen.title),
        artist: songArtist(listen.artist),
        playedAt: listen.playedAt.toISOString(),
      });
    }
  } catch (problem) {
    await recordError("live update after submit-listens", problem);
  }

  return NextResponse.json({ status: "ok" });
}
