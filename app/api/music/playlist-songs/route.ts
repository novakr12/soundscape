import { NextResponse } from "next/server";
import { checkFullSong, getNavidrome, isPlaylistId, isSongId, NavidromeError } from "@/lib/navidrome";
import {
  addToPlaylist,
  createPlaylist,
  createPlaylistWith,
  getPlaylists,
  PlaylistChanged,
  removeFromPlaylist,
} from "@/lib/navidrome-library";
import { sessionOrTokenUser } from "@/lib/token-auth";

export const dynamic = "force-dynamic";

const LONGEST_NAME = 100;
const NOT_CONNECTED = "Connect Navidrome on the Connect page to use playlists";

async function resolveSongId(userId: string, trackId: string, songId: string | null): Promise<string | null> {
  if (songId) return songId;
  if (!trackId) return null;
  return (await checkFullSong(userId, trackId)).songId ?? null;
}

export async function GET(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to see your playlists" }, { status: 401 });
  const server = await getNavidrome(userId);
  if (!server) return NextResponse.json({ error: NOT_CONNECTED }, { status: 409 });
  try {
    const playlists = await getPlaylists(server);
    return NextResponse.json({
      playlists: playlists.map(({ id, name, songCount }) => ({ id, name, songCount })),
    });
  } catch (error) {
    if (!(error instanceof NavidromeError)) throw error;
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to change playlists" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const trackId = typeof body?.trackId === "string" ? body.trackId : "";
  const rawSongId = typeof body?.songId === "string" && isSongId(body.songId) ? body.songId : null;
  const playlistId = typeof body?.playlistId === "string" && isPlaylistId(body.playlistId) ? body.playlistId : null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, LONGEST_NAME) : "";
  const hasSong = Boolean(rawSongId || trackId);

  if (!((!playlistId && !hasSong && name) || (playlistId && hasSong) || (!playlistId && name && hasSong))) {
    return NextResponse.json({ error: "Choose a song or enter a playlist name" }, { status: 400 });
  }

  const server = await getNavidrome(userId);
  if (!server) return NextResponse.json({ error: NOT_CONNECTED }, { status: 409 });

  try {
    if (!playlistId && !hasSong && name) {
      const id = await createPlaylist(server, name);
      return NextResponse.json({ status: "ok", playlist: id ? { id, name } : { name } });
    }

    const songId = await resolveSongId(userId, trackId, rawSongId);
    if (!songId) return NextResponse.json({ error: "This song isn't in your Navidrome" }, { status: 404 });

    if (playlistId) {
      await addToPlaylist(server, playlistId, songId);
      return NextResponse.json({ status: "ok", playlistId });
    }

    const id = await createPlaylistWith(server, name, songId);
    return NextResponse.json({ status: "ok", playlist: id ? { id, name } : { name } });
  } catch (error) {
    if (!(error instanceof NavidromeError)) throw error;
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
}

export async function DELETE(request: Request) {
  const userId = await sessionOrTokenUser(request);
  if (!userId) return NextResponse.json({ error: "Log in to change playlists" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const playlistId = typeof body?.playlistId === "string" && isPlaylistId(body.playlistId) ? body.playlistId : null;
  const songIndex = body?.songIndex;
  const songId = body?.songId ?? undefined;
  if (!playlistId || typeof songIndex !== "number" || !Number.isInteger(songIndex) || songIndex < 0) {
    return NextResponse.json({ error: "Choose a playlist and song to remove" }, { status: 400 });
  }
  if (songId !== undefined && typeof songId !== "string") {
    return NextResponse.json({ error: "songId must be text" }, { status: 400 });
  }
  const server = await getNavidrome(userId);
  if (!server) return NextResponse.json({ error: NOT_CONNECTED }, { status: 409 });
  try {
    await removeFromPlaylist(server, playlistId, songIndex, songId);
    return NextResponse.json({ status: "ok" });
  } catch (error) {
    if (error instanceof PlaylistChanged) return NextResponse.json({ error: error.message }, { status: 409 });
    if (!(error instanceof NavidromeError)) throw error;
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
}
