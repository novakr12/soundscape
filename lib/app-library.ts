import { type BridgeTrack, bridgeTracks } from "./app-bridge";
import { lovedSongs } from "./loved";
import { navidromeCover, toMusicSongs } from "./music";
import {
  findAllInLibrary,
  getNavidrome,
  isPlaylistId,
  isSongId,
  mapWithConcurrency,
  type Navidrome,
} from "./navidrome";
import {
  type AlbumOrder,
  findNavidromeAlbum,
  findNavidromeArtist,
  getAlbumCards,
  getAllAlbumCards,
  getAllLibrarySongs,
  getLibraries,
  getNavidromeAlbum,
  getPlaylistSongs,
  getPlaylists,
  getRandomSongs,
  getSong,
  type NavidromeSong,
  searchLibrarySongs,
} from "./navidrome-library";

export type LibraryFolder = {
  kind: "folder";
  node: string;
  title: string;
  subtitle: string | null;
  cover: string | null;
  playable: boolean;
};

export type LibrarySong = { kind: "song"; track: BridgeTrack };

export type LibraryPage = { connected: boolean; title: string; items: (LibraryFolder | LibrarySong)[] };

export type LibraryNode =
  | { kind: "root" }
  | { kind: "albums"; order: Extract<AlbumOrder, "added" | "played" | "album"> }
  | { kind: "album"; id: string }
  | { kind: "libraries" }
  | { kind: "library"; id: string }
  | { kind: "playlists" }
  | { kind: "playlist"; id: string }
  | { kind: "loved" }
  | { kind: "shuffle" };

export const MOST_ALBUMS = 100;
export const MOST_LOVED = 200;
export const SHUFFLE_SIZE = 50;
export const SEARCH_SIZE = 30;
const LONGEST_QUERY = 200;

const ALBUM_TITLES = { added: "New albums", played: "Most played", album: "All albums" } as const;

export const ROOT: LibraryFolder[] = [
  folder("albums:added", "New albums", null, null, false),
  folder("albums:played", "Most played", null, null, false),
  folder("playlists", "Playlists", null, null, false),
  folder("shuffle", "Shuffle", "50 random songs from your library", null, true),
];

function folder(node: string, title: string, subtitle: string | null, cover: string | null, playable: boolean) {
  return { kind: "folder" as const, node, title, subtitle, cover, playable };
}

export function readNode(text: string | null): LibraryNode | null {
  if (!text || text === "root") return { kind: "root" };
  if (text === "libraries") return { kind: "libraries" };
  if (text === "playlists") return { kind: "playlists" };
  if (text === "loved") return { kind: "loved" };
  if (text === "shuffle") return { kind: "shuffle" };
  if (text === "albums:added" || text === "albums:played" || text === "albums:album") {
    return { kind: "albums", order: text.slice("albums:".length) as "added" | "played" | "album" };
  }
  const [kind, id, ...rest] = text.split(":");
  if (rest.length > 0 || !id) return null;
  if (kind === "playlist" && isPlaylistId(id)) return { kind: "playlist", id };
  if (!isSongId(id)) return null;
  if (kind === "album") return { kind: "album", id };
  if (kind === "library") return { kind: "library", id };
  return null;
}

export function readQuery(text: string | null) {
  const query = text?.trim().slice(0, LONGEST_QUERY);
  return query ? query : null;
}

async function songsOf(songs: NavidromeSong[]): Promise<LibrarySong[]> {
  const music = await toMusicSongs(songs);
  return bridgeTracks(music, true).map((track) => ({ kind: "song", track }));
}

async function pageFor(
  userId: string,
  server: Navidrome,
  node: LibraryNode,
): Promise<Omit<LibraryPage, "connected"> | null> {
  if (node.kind === "root") return { title: "Soundscape", items: ROOT };
  if (node.kind === "albums") {
    const albums =
      node.order === "album"
        ? await getAllAlbumCards(server, "album")
        : await getAlbumCards(server, node.order, MOST_ALBUMS);
    return {
      title: ALBUM_TITLES[node.order],
      items: albums.map((album) =>
        folder(`album:${album.id}`, album.name, album.artist, navidromeCover(album.coverArt) ?? null, true),
      ),
    };
  }
  if (node.kind === "libraries") {
    const libraries = await getLibraries(server);
    return {
      title: "Folders",
      items: libraries.map((lib) => folder(`library:${lib.id}`, lib.name, "Navidrome library", null, true)),
    };
  }
  if (node.kind === "library") {
    const libraries = await getLibraries(server);
    const lib = libraries.find((entry) => entry.id === node.id);
    if (!lib) return null;
    const songs = await getAllLibrarySongs(server, lib.id);
    return { title: lib.name, items: await songsOf(songs) };
  }
  if (node.kind === "playlists") {
    const playlists = await getPlaylists(server);
    return {
      title: "Playlists",
      items: playlists.map((playlist) =>
        folder(
          `playlist:${playlist.id}`,
          playlist.name,
          playlist.songCount === 1 ? "1 song" : `${playlist.songCount} songs`,
          null,
          true,
        ),
      ),
    };
  }
  if (node.kind === "album") {
    const album = await getNavidromeAlbum(server, node.id);
    return album ? { title: album.name, items: await songsOf(album.songs) } : null;
  }
  if (node.kind === "playlist") {
    const playlist = await getPlaylistSongs(server, node.id);
    return playlist ? { title: playlist.name, items: await songsOf(playlist.songs) } : null;
  }
  if (node.kind === "loved") {
    const loved = await lovedSongs(userId, MOST_LOVED);
    if (loved.length === 0) return { title: "Loved songs", items: [] };
    const foundIds = await findAllInLibrary(server, loved, 5);
    const songIds = [
      ...new Set(loved.map((song) => foundIds.get(song.trackId)).filter((id): id is string => Boolean(id))),
    ];
    const resolved = (await mapWithConcurrency(songIds, 5, (id) => getSong(server, id))).filter(
      (song): song is NavidromeSong => song !== null,
    );
    return { title: "Loved songs", items: await songsOf(resolved) };
  }
  return { title: "Shuffle", items: await songsOf(await getRandomSongs(server, { size: SHUFFLE_SIZE })) };
}

export async function libraryPage(userId: string, node: LibraryNode): Promise<LibraryPage | null> {
  if (node.kind === "root")
    return { connected: (await getNavidrome(userId)) !== null, title: "Soundscape", items: ROOT };
  const server = await getNavidrome(userId);
  if (!server) return { connected: false, title: "Soundscape", items: [] };
  const page = await pageFor(userId, server, node);
  return page ? { connected: true, ...page } : null;
}

export async function librarySearch(userId: string, query: string): Promise<LibraryPage> {
  const server = await getNavidrome(userId);
  if (!server) return { connected: false, title: query, items: [] };
  const songs = await searchLibrarySongs(server, query, SEARCH_SIZE);
  return { connected: true, title: query, items: await songsOf(songs) };
}

export async function libraryAlbum(userId: string, artist: string, title: string): Promise<LibraryPage | null> {
  const server = await getNavidrome(userId);
  if (!server) return { connected: false, title, items: [] };
  const album = await findNavidromeAlbum(server, artist, title);
  return album ? { connected: true, title: album.name, items: await songsOf(album.songs) } : null;
}

export async function libraryArtist(userId: string, artist: string): Promise<LibraryPage | null> {
  const server = await getNavidrome(userId);
  if (!server) return { connected: false, title: artist, items: [] };
  const found = await findNavidromeArtist(server, artist);
  return found ? { connected: true, title: found.name, items: await songsOf(found.songs) } : null;
}
