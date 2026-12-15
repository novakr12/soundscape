import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import Cover from "@/components/cover";
import { ArtistLink, SongLink } from "@/components/music-links";
import MusicList from "@/components/music-list";
import { dedupeSearchSongs } from "@/lib/finder";
import { navidromeSongsFor } from "@/lib/music";
import { MIN_QUERY_LENGTH, searchAlbums, searchArtists, searchSongs, searchUsers } from "@/lib/search";
import { currentUserId } from "@/lib/session";

export const metadata: Metadata = { title: "Search · Soundscape" };

const NAVIDROME_RESULTS = 10;

type Props = { searchParams: Promise<{ q?: string }> };

function plural(count: number, word: string) {
  return `${count.toLocaleString("en")} ${word}${count === 1 ? "" : "s"}`;
}

export default async function SearchPage({ searchParams }: Props) {
  const query = String((await searchParams).q ?? "")
    .trim()
    .slice(0, 100);
  const ready = query.length >= MIN_QUERY_LENGTH;
  const viewer = await currentUserId();
  const [songs, artists, albums, users, library] = ready
    ? await Promise.all([
        searchSongs(query, 16),
        searchArtists(query),
        searchAlbums(query),
        searchUsers(query, viewer),
        viewer ? navidromeSongsFor(viewer, query, NAVIDROME_RESULTS) : null,
      ])
    : [[], [], [], [], null];
  const dedupedSongs = dedupeSearchSongs(songs, library).slice(0, 8);
  const nothing = dedupedSongs.length + artists.length + albums.length + users.length + (library?.length ?? 0) === 0;

  return (
    <>
      <h1>Search</h1>
      <Form action="/search" role="search" className="search search-page">
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Songs, artists, albums or users"
          aria-label="Search songs, artists, albums and users"
          autoFocus={!query}
        />
        <button type="submit">Search</button>
      </Form>

      {!ready ? (
        <p className="muted">Type at least {MIN_QUERY_LENGTH} characters.</p>
      ) : nothing ? (
        <p className="muted">Nothing found for &ldquo;{query}&rdquo;.</p>
      ) : (
        <>
          {dedupedSongs.length > 0 && (
            <section>
              <h2>Songs</h2>
              <ul className="listening-list">
                {dedupedSongs.map((song) => (
                  <li key={song.trackId}>
                    <Cover src={song.cover} />
                    <span className="listening-info">
                      <span>
                        <SongLink trackId={song.trackId}>{song.title}</SongLink>{" "}
                        <span className="muted">
                          · <ArtistLink name={song.artist} />
                        </span>
                      </span>
                      <small className="muted">{plural(song.plays, "play")}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {library && library.length > 0 && (
            <section>
              <div className="section-head">
                <h2>In your Navidrome</h2>
                <Link href={`/music?q=${encodeURIComponent(query)}`} prefetch={false}>
                  More in Music
                </Link>
              </div>
              <MusicList songs={library} />
            </section>
          )}

          {artists.length > 0 && (
            <section>
              <h2>Artists</h2>
              <ul className="listening-list">
                {artists.map((artist) => (
                  <li key={artist.artistId}>
                    <Cover src={artist.cover} round={artist.photo} />
                    <span className="listening-info">
                      <ArtistLink name={artist.name} />
                      <small className="muted">
                        {plural(artist.listeners, "listener")} · {plural(artist.plays, "play")}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {albums.length > 0 && (
            <section>
              <h2>Albums</h2>
              <ul className="listening-list">
                {albums.map((album) => (
                  <li key={album.albumId}>
                    <Cover src={album.cover} />
                    <span className="listening-info">
                      <span>
                        <Link
                          className="music-link"
                          href={`/album/${encodeURIComponent(album.albumId)}`}
                          prefetch={false}
                        >
                          {album.title}
                        </Link>{" "}
                        <span className="muted">
                          · <ArtistLink name={album.artist} />
                        </span>
                      </span>
                      <small className="muted">{plural(album.plays, "play")}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {users.length > 0 && (
            <section>
              <h2>Users</h2>
              <ul>
                {users.map((username) => (
                  <li key={username}>
                    <Link href={`/u/${encodeURIComponent(username)}`} prefetch={false}>
                      {username}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
