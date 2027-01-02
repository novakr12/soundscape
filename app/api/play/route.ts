import { after, NextResponse } from "next/server";
import { findMissingCovers } from "@/lib/covers";
import { scrobbleToLastfm } from "@/lib/lastfm-scrobble";
import { saveNavidromeSong } from "@/lib/music";
import { isSongId } from "@/lib/navidrome";
import { recordPlay } from "@/lib/plays";
import { relayPlay } from "@/lib/relay";
import { sessionOrTokenUser } from "@/lib/token-auth";
import { isPlayId, OLDEST_PLAY_MS } from "@/lib/waiting-plays";

export async function POST(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) {
    return NextResponse.json({ error: "Log in to play tracks" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const trackId = body?.trackId;

  if (typeof trackId !== "string" || !trackId) {
    return NextResponse.json({ error: "trackId is required" }, { status: 400 });
  }

  const songId = typeof body?.songId === "string" && isSongId(body.songId) ? body.songId : null;
  const agoMs =
    typeof body.agoMs === "number" && Number.isFinite(body.agoMs)
      ? Math.min(Math.max(body.agoMs, 0), OLDEST_PLAY_MS)
      : 0;
  const details = {
    playedAt: new Date(Date.now() - agoMs),
    ...(isPlayId(body.playId) ? { playId: body.playId } : {}),
  };
  let play = await recordPlay(userId, trackId, details);
  let savedNew = false;
  if (!play && songId) {
    const saved = await saveNavidromeSong(userId, songId);
    if (saved) {
      play = await recordPlay(userId, saved, details);
      savedNew = Boolean(play);
    }
  }
  if (!play) {
    return NextResponse.json({ error: `Unknown track: ${trackId}` }, { status: 404 });
  }

  if (play.repeated) return NextResponse.json(play);

  after(() =>
    scrobbleToLastfm(userId, [{ artist: play.artist, title: play.title, playedAt: new Date(play.playedAt) }]),
  );
  after(() => relayPlay(userId, play));
  if (savedNew || !play.cover) after(() => findMissingCovers(userId, true).catch(() => {}));
  return NextResponse.json(play, { status: 201 });
}
