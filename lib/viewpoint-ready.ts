import { localDay } from "./time";
import { getViewpoint } from "./viewpoint";

export type ViewpointReady =
  | { ready: false }
  | {
      ready: true;
      year: number;
      plays: number;
      listeningMs: number;
      topArtist?: string;
      topSong?: { title: string; artist: string };
      newArtists: number;
      url: string;
    };

export function readyYear(now = new Date()): number | null {
  const [year, month] = localDay(now).split("-").map(Number);
  if (month === 12) return year;
  if (month === 1) return year - 1;
  return null;
}

export async function viewpointReady(userId: string, now = new Date()): Promise<ViewpointReady> {
  const year = readyYear(now);
  if (year === null) return { ready: false };
  const viewpoint = await getViewpoint(userId, year, now);
  if (viewpoint.plays === 0) return { ready: false };
  const [artist] = viewpoint.topArtists;
  const [song] = viewpoint.topSongs;
  return {
    ready: true,
    year,
    plays: viewpoint.plays,
    listeningMs: Math.round(viewpoint.listeningMs),
    ...(artist ? { topArtist: artist.name } : {}),
    ...(song ? { topSong: { title: song.title, artist: song.artist } } : {}),
    newArtists: viewpoint.newArtists.length,
    url: `/viewpoint?year=${year}`,
  };
}
