import { NextResponse } from "next/server";
import { lookupLyrics } from "@/lib/lyrics";
import { sessionOrTokenUser } from "@/lib/token-auth";

const LONGEST = 300;

function text(value: string | null) {
  const trimmed = value?.trim().slice(0, LONGEST);
  return trimmed ? trimmed : undefined;
}

function seconds(value: string | null) {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 && n <= 86400 ? n : undefined;
}

export async function GET(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to see lyrics" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const trackId = text(params.get("trackId"));
  if (!trackId) return NextResponse.json({ error: "trackId is required" }, { status: 400 });
  const { lyrics, transientError } = await lookupLyrics(userId, {
    trackId,
    songId: text(params.get("songId")),
    artist: text(params.get("artist")),
    title: text(params.get("title")),
    album: text(params.get("album")),
    duration: seconds(params.get("duration")),
  });
  const cacheControl = transientError ? "private, no-store" : lyrics ? "private, max-age=3600" : "private, max-age=300";
  return NextResponse.json(transientError ? { lyrics: null, transient: true } : { lyrics }, {
    headers: { "cache-control": cacheControl },
  });
}
