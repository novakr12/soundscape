import { NextResponse } from "next/server";
import { sessionOrTokenUser } from "@/lib/token-auth";
import { readPeaks } from "@/lib/waveform";
import {
  getCachedWaveform,
  isKnownTrack,
  readWaveformParam,
  resolveWaveformTarget,
  saveCachedWaveform,
} from "@/lib/waveform-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to listen" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const trackId = readWaveformParam(params.get("trackId"));
  const songId = readWaveformParam(params.get("songId"));
  const preview = params.get("mode") === "preview";

  const target = await resolveWaveformTarget(userId, { trackId, songId, preview });
  if (!target) {
    return NextResponse.json({ peaks: null, kind: null }, { headers: { "cache-control": "private, no-store" } });
  }

  const peaks = await getCachedWaveform(target);
  return NextResponse.json(
    { peaks, kind: target.kind },
    {
      headers: {
        "cache-control": peaks ? "private, max-age=86400" : "private, no-store",
      },
    },
  );
}

export async function POST(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to listen" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const validPeaks = readPeaks(payload.peaks);
  if (!validPeaks) {
    return NextResponse.json({ error: "Invalid waveform peaks" }, { status: 400 });
  }

  const target = await resolveWaveformTarget(userId, {
    trackId: readWaveformParam(payload.trackId),
    songId: readWaveformParam(payload.songId),
    preview: payload.mode === "preview",
  });
  if (!target) {
    return NextResponse.json({ error: "Unknown track" }, { status: 404 });
  }
  if (!target.writable) {
    return NextResponse.json({ ok: true, cached: false }, { headers: { "cache-control": "private, no-store" } });
  }
  if (target.kind === "preview" && !(await isKnownTrack(target.trackId))) {
    return NextResponse.json({ error: "Unknown track" }, { status: 404 });
  }

  await saveCachedWaveform(target, validPeaks);
  return NextResponse.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
}
