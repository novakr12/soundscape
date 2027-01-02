"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BRIDGE_EVENTS, type BridgeTrack, registerOverlayCloser } from "@/lib/app-bridge";
import {
  type FinderAction,
  type FinderResults,
  finderAction,
  finderPages,
  findPages,
  mergeAndRankFinderSongs,
  NO_RESULTS,
  partitionFinderAlbums,
  partitionFinderArtists,
  rankPromotedFinderEntities,
} from "@/lib/finder";
import { remoteTrack } from "@/lib/player-tracks";
import { MIN_QUERY_LENGTH } from "@/lib/search-limits";
import Cover from "./cover";
import { type PlayerTrack, usePlayerActions } from "./player";
import { PlayIcon, PlayNextIcon, QueueAddIcon } from "./player-icons";

export const OPEN_FINDER = BRIDGE_EVENTS.openFinder;
const WAIT_MS = 120;
const PAGES_WITHOUT_QUERY = 8;

type Item = {
  key: string;
  kind: string;
  title: string;
  detail?: string;
  cover?: string;
  round?: boolean;
  icon?: "page" | "search";
  href?: string;
  track?: PlayerTrack;
  album?: { artist: string; title: string; node?: string };
};

function typing(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null
  );
}

export default function Finder({ username, admin }: { username: string | null; admin: boolean }) {
  const router = useRouter();
  const { play, playFrom, claimPlay, playNext, addToQueue } = usePlayerActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FinderResults>(NO_RESULTS);
  const [answered, setAnswered] = useState("");
  const [active, setActive] = useState(0);
  const pages = useMemo(() => finderPages(username, admin), [username, admin]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setResults(NO_RESULTS);
    setAnswered("");
    setActive(0);
  }, []);

  useEffect(() => {
    const show = (text: string) => {
      setQuery(text);
      setActive(0);
      setOpen(true);
    };
    const pressed = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        if (dialog.current?.open) close();
        else show("");
      } else if (event.key === "Escape" && dialog.current?.open) {
        event.preventDefault();
        close();
      } else if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !typing(event.target)) {
        event.preventDefault();
        show("");
      }
    };
    const asked = (event: Event) => show(String((event as CustomEvent<unknown>).detail ?? ""));
    window.addEventListener("keydown", pressed);
    window.addEventListener(OPEN_FINDER, asked);
    return () => {
      window.removeEventListener("keydown", pressed);
      window.removeEventListener(OPEN_FINDER, asked);
    };
  }, [close]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      input.current?.focus();
      input.current?.select();
    }
    if (!open && element.open) element.close();
    if (!open) return;
    return registerOverlayCloser(() => {
      close();
      return true;
    });
  }, [open, close]);

  const wanted = query.trim();
  useEffect(() => {
    if (!open) return;
    if (wanted.length < MIN_QUERY_LENGTH) {
      setResults(NO_RESULTS);
      setAnswered(wanted);
      return;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/finder?${new URLSearchParams({ q: wanted })}`, { signal: stop.signal })
        .then((response) => (response.ok ? response.json() : NO_RESULTS))
        .then((found: FinderResults) => {
          setResults(found);
          setAnswered(wanted);
          setActive(0);
        })
        .catch(() => {});
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [wanted, open]);

  const items = useMemo(() => {
    if (!open) return [];
    const matchingPages = wanted ? findPages(wanted, pages) : pages.slice(0, PAGES_WITHOUT_QUERY);
    const pageItems: Item[] = matchingPages.map((page) => ({
      key: `page:${page.href}`,
      kind: "Page",
      title: page.label,
      icon: "page",
      href: page.href,
    }));
    const fresh = answered === wanted ? results : NO_RESULTS;
    const rankedSongs = mergeAndRankFinderSongs(wanted, fresh.songs, fresh.library);
    const { promoted: promotedArtists, rest: otherArtists } = partitionFinderArtists(
      wanted,
      fresh.artists,
      rankedSongs,
    );
    const { promoted: promotedAlbums, rest: otherAlbums } = partitionFinderAlbums(wanted, fresh.albums, rankedSongs);
    const promotedEntities = rankPromotedFinderEntities(wanted, promotedArtists, promotedAlbums);
    const toArtistItem = (artist: FinderResults["artists"][number]): Item => ({
      key: `artist:${artist.artistId}`,
      kind: "Artist",
      title: artist.name,
      cover: artist.cover,
      round: artist.photo,
      href:
        artist.plays > 0
          ? `/artist/${encodeURIComponent(artist.artistId)}`
          : `/artist/${encodeURIComponent(artist.artistId)}?name=${encodeURIComponent(artist.name)}`,
    });
    const toAlbumItem = (album: FinderResults["albums"][number]): Item => {
      const href = album.href ?? `/album/${encodeURIComponent(album.albumId)}`;
      const nodeId = href.startsWith("/music?") ? new URLSearchParams(href.slice("/music?".length)).get("album") : null;
      return {
        key: `album:${album.albumId}`,
        kind: "Album",
        title: album.title,
        detail: album.artist,
        cover: album.cover,
        href,
        album: {
          artist: album.artist,
          title: album.title,
          ...(nodeId ? { node: `album:${nodeId}` } : {}),
        },
      };
    };
    const music: Item[] = [
      ...promotedEntities.map((entity) =>
        entity.kind === "artist" ? toArtistItem(entity.artist) : toAlbumItem(entity.album),
      ),
      ...rankedSongs.map((song) => ({
        key: song.key,
        kind: song.kind,
        title: song.title,
        detail: song.detail,
        cover: song.cover,
        href: song.href,
        track: song.track,
      })),
      ...otherArtists.map(toArtistItem),
      ...otherAlbums.map(toAlbumItem),
    ];
    const pagesFirst =
      wanted.length > 0 && matchingPages.some((page) => page.label.toLowerCase().startsWith(wanted.toLowerCase()));
    const everything: Item[] = pagesFirst ? [...pageItems, ...music] : [...music, ...pageItems];
    if (wanted.length >= MIN_QUERY_LENGTH) {
      everything.push({
        key: "search",
        kind: "Search",
        title: `Search for “${wanted}”`,
        icon: "search",
        href: `/search?${new URLSearchParams({ q: wanted })}`,
      });
    }
    return everything;
  }, [open, wanted, pages, results, answered]);

  const chosen = Math.min(active, Math.max(items.length - 1, 0));

  function choose(item: Item | undefined, action: FinderAction) {
    if (!item) return;
    if (item.track) {
      if (action === "play") {
        play(item.track);
        close();
        return;
      }
      if (action === "next") {
        playNext(item.track);
        close();
        return;
      }
      if (action === "queue") {
        addToQueue(item.track);
        close();
        return;
      }
    }
    if (item.album && action !== "open") {
      const target = item.album;
      const fallbackHref = item.href;
      const stillWanted = action === "play" ? claimPlay() : () => true;
      close();
      const params = target.node
        ? new URLSearchParams({ node: target.node })
        : new URLSearchParams({ album: target.title, artist: target.artist });
      fetch(`/api/app/library?${params}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((page: { items?: { kind?: string; track?: BridgeTrack }[] } | null) => {
          const tracks: PlayerTrack[] = (page?.items ?? [])
            .filter((entry): entry is { kind: "song"; track: BridgeTrack } => entry.kind === "song" && !!entry.track)
            .map(({ track }) => ({
              ...remoteTrack({ ...track, albumHref: fallbackHref }),
              ...(track.cover ? { cover: track.cover } : {}),
              ...(track.duration != null ? { duration: track.duration } : {}),
              ...(track.gain ? { gain: track.gain } : {}),
            }));
          if (!stillWanted()) return;
          if (tracks.length === 0) {
            if (fallbackHref) router.push(fallbackHref);
            return;
          }
          if (action === "play") playFrom(tracks, 0);
          else if (action === "next") playNext(tracks);
          else if (action === "queue") addToQueue(tracks);
        })
        .catch(() => {
          if (fallbackHref && stillWanted()) router.push(fallbackHref);
        });
      return;
    }
    if (item.href) {
      router.push(item.href);
      close();
    } else if (item.track) {
      play(item.track);
      close();
    }
  }

  function keys(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((chosen + step + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(
        items[chosen],
        finderAction({
          shift: event.shiftKey,
          alt: event.altKey,
          ctrlOrMeta: event.ctrlKey || event.metaKey,
        }),
      );
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  useEffect(() => {
    document.getElementById(`finder-${chosen}`)?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  return (
    <dialog
      ref={dialog}
      className="finder"
      aria-label="Find"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {open && (
        <>
          <div className="finder-head">
            <input
              ref={input}
              type="search"
              className="finder-input"
              value={query}
              placeholder="Find songs, artists, albums or pages"
              aria-label="Find songs, artists, albums or pages"
              role="combobox"
              aria-expanded={items.length > 0}
              aria-controls="finder-results"
              aria-activedescendant={items.length > 0 ? `finder-${chosen}` : undefined}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={keys}
            />
            <button
              type="button"
              className="icon-button finder-close"
              aria-label="Close finder"
              title="Close (Esc)"
              onClick={close}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6l-12 12" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div id="finder-results" className="finder-results" role="listbox" aria-label="Results">
            {items.map((item, at) => (
              <div
                key={item.key}
                id={`finder-${at}`}
                role="option"
                tabIndex={-1}
                aria-selected={at === chosen}
                className={at === chosen ? "active" : undefined}
                onMouseMove={() => at !== chosen && setActive(at)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) =>
                  choose(
                    item,
                    finderAction({
                      shift: event.shiftKey,
                      alt: event.altKey,
                      ctrlOrMeta: event.ctrlKey || event.metaKey,
                    }),
                  )
                }
              >
                {item.icon ? (
                  <span className="finder-icon" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      width="20"
                      height="20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      {item.icon === "search" ? (
                        <path d="M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM16 16l5 5" strokeLinecap="round" />
                      ) : (
                        <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                      )}
                    </svg>
                  </span>
                ) : (
                  <Cover src={item.cover} round={item.round} />
                )}
                <span className="finder-text">
                  <span>{item.title}</span>
                  {item.detail && <span className="muted">{item.detail}</span>}
                </span>
                <span className="finder-kind muted">{item.kind}</span>
                {(item.track || item.album) && (
                  <span className="finder-actions">
                    <button
                      type="button"
                      className="icon-button finder-action"
                      aria-label={`Play ${item.title} next`}
                      title="Play next (Alt+Enter)"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        choose(item, "next");
                      }}
                    >
                      <PlayNextIcon size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button finder-action"
                      aria-label={`Add ${item.title} to queue`}
                      title="Add to queue (Ctrl+Enter)"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        choose(item, "queue");
                      }}
                    >
                      <QueueAddIcon size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button finder-play"
                      aria-label={`Play ${item.title}`}
                      title="Play now (Shift+Enter)"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        choose(item, "play");
                      }}
                    >
                      <PlayIcon size={18} />
                    </button>
                  </span>
                )}
              </div>
            ))}
            {wanted.length >= MIN_QUERY_LENGTH && answered === wanted && items.length <= 1 && (
              <p className="finder-empty muted">Nothing found yet. Press Enter to search everywhere.</p>
            )}
          </div>
          <p className="finder-help muted">
            <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Shift</kbd>+<kbd>Enter</kbd> play ·{" "}
            <kbd>Alt</kbd>+<kbd>Enter</kbd> next · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> queue · <kbd>Esc</kbd> close
          </p>
        </>
      )}
    </dialog>
  );
}
