import { NextResponse } from "next/server";
import { streamWaveformSong } from "@/lib/navidrome";
import { sessionOrTokenUser } from "@/lib/token-auth";
import { MAX_WAVEFORM_AUDIO_BYTES } from "@/lib/waveform";
import { readWaveformParam, resolveWaveformTarget, streamPreviewAudio } from "@/lib/waveform-server";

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
    return NextResponse.json({ error: "Unknown track" }, { status: 404 });
  }

  if (target.kind === "full") {
    return streamWaveformSong(target.server, target.rawSongId, MAX_WAVEFORM_AUDIO_BYTES, request.signal);
  }
  return streamPreviewAudio(target.trackId, request.signal);
}
