"use client";

import { type CSSProperties, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { BRIDGE_EVENTS, nativePort, registerOverlayCloser } from "@/lib/app-bridge";
import { sampleCoverColor } from "@/lib/cover-color";
import CoverPicture from "./cover-picture";
import LyricsBody from "./lyrics-body";
import MarqueeText from "./marquee-text";
import { TrackByline, TrackTitle } from "./music-links";
import type { PlayerTrack } from "./player";
import { CloseIcon, FullscreenIcon, LyricsIcon } from "./player-icons";
import PlayerLove from "./player-love";
import { useLyrics } from "./use-lyrics";
import { useLyricsScroll } from "./use-lyrics-scroll";

function holdBehind(front: HTMLElement) {
  const held: Element[] = [];
  for (let inside: Element = front; inside !== document.body && inside.parentElement; inside = inside.parentElement) {
    for (const beside of inside.parentElement.children) {
      if (beside === inside || beside.tagName === "DIALOG" || beside.hasAttribute("inert")) continue;
      beside.setAttribute("inert", "");
      held.push(beside);
    }
  }
  return () => {
    for (const element of held) element.removeAttribute("inert");
  };
}

type NowPlayingTheaterProps = {
  open?: boolean;
  track: PlayerTrack;
  contextLabel?: string;
  transcoding?: string | null;
  playing?: boolean;
  time: () => number;
  audio?: RefObject<HTMLAudioElement | null>;
  full?: boolean;
  onSeek: (seconds: number) => void;
  onClose: () => void;
  showLyrics: boolean;
  onToggleLyrics: () => void;
  canLove: boolean;
  visualizer?: ReactNode;
  seek: ReactNode;
  transport: ReactNode;
  actions?: ReactNode;
  volume?: ReactNode;
};

export default function NowPlayingTheater({
  open = true,
  track,
  contextLabel,
  transcoding,
  playing,
  time,
  audio,
  full,
  onSeek,
  onClose,
  showLyrics,
  onToggleLyrics,
  canLove,
  visualizer,
  seek,
  transport,
  actions,
  volume,
}: NowPlayingTheaterProps) {
  const theaterRef = useRef<HTMLElement>(null);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const lyricsListRef = useRef<HTMLOListElement>(null);
  const [tint, setTint] = useState<{ src: string; color: string | null }>({ src: "", color: null });
  const [coverSrc, setCoverSrc] = useState<string | undefined>(() => (open ? track.cover : undefined));
  if (open && coverSrc !== track.cover) setCoverSrc(track.cover);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const enteredFullscreenRef = useRef(false);

  const { loading, failed, lyrics, activeLine } = useLyrics({
    track,
    time,
    playing,
    audio,
    full,
    enabled: open && showLyrics,
  });

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.classList.add("theater-open");
    const release = theaterRef.current ? holdBehind(theaterRef.current) : () => {};
    theaterRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]") !== null) return;
      event.preventDefault();
      closeCallback.current();
    };
    window.addEventListener("keydown", onKeyDown);
    const stopOverlay = registerOverlayCloser(() => {
      closeCallback.current();
      return true;
    });

    const hasNative = window.soundscapeNativeFullscreen === true;
    const hasDom =
      typeof document.documentElement.requestFullscreen === "function" && document.fullscreenEnabled !== false;
    setCanFullscreen(hasNative || hasDom);
    setIsFullscreen(Boolean(document.fullscreenElement));

    const onDomFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onNativeFullscreen = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "boolean") setIsFullscreen(detail);
    };
    document.addEventListener("fullscreenchange", onDomFullscreen);
    window.addEventListener(BRIDGE_EVENTS.fullscreen, onNativeFullscreen);

    return () => {
      document.body.classList.remove("theater-open");
      release();
      window.removeEventListener("keydown", onKeyDown);
      stopOverlay();
      document.removeEventListener("fullscreenchange", onDomFullscreen);
      window.removeEventListener(BRIDGE_EVENTS.fullscreen, onNativeFullscreen);
      if (enteredFullscreenRef.current) {
        enteredFullscreenRef.current = false;
        const port = nativePort(window);
        if (window.soundscapeNativeFullscreen && port) {
          try {
            port.postMessage(JSON.stringify({ do: "fullscreen", on: false }));
          } catch {}
        } else if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
          document.exitFullscreen().catch(() => {});
        }
      }
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const cover = track.cover;
    if (!cover) {
      setTint({ src: "", color: null });
      return;
    }
    const stop = new AbortController();
    sampleCoverColor(cover, stop.signal).then((color) => {
      if (!stop.signal.aborted) setTint({ src: cover, color });
    });
    return () => {
      stop.abort();
    };
  }, [open, track.cover]);

  const resumeLyricsScroll = useLyricsScroll({
    boxRef: lyricsScrollRef,
    listRef: lyricsListRef,
    activeLine,
    enabled: open && showLyrics && Boolean(lyrics?.synced),
    resetKey: `${track.trackId}|${track.songId ?? ""}`,
  });
  const resumeLyricsRef = useRef(resumeLyricsScroll);
  resumeLyricsRef.current = resumeLyricsScroll;

  function toggleFullscreen() {
    const view = window as Window & { soundscapeNativeFullscreen?: boolean };
    const port = nativePort(window as Window & { soundscapeNative?: unknown });
    if (view.soundscapeNativeFullscreen && port) {
      const next = !isFullscreen;
      enteredFullscreenRef.current = next;
      try {
        port.postMessage(JSON.stringify({ do: "fullscreen", on: next }));
      } catch {}
      return;
    }
    if (document.fullscreenElement) {
      enteredFullscreenRef.current = false;
      document.exitFullscreen().catch(() => {});
    } else if (typeof document.documentElement.requestFullscreen === "function") {
      enteredFullscreenRef.current = true;
      document.documentElement.requestFullscreen().catch(() => {
        enteredFullscreenRef.current = false;
      });
    }
  }

  const activeTint = track.cover && tint.src === track.cover ? tint.color : null;

  const lyricsBody = useMemo(
    () => (
      <LyricsBody
        loading={loading}
        failed={failed}
        lyrics={lyrics}
        activeLine={activeLine}
        listRef={lyricsListRef}
        onSeek={(seconds) => {
          resumeLyricsRef.current();
          onSeekRef.current(seconds);
        }}
      />
    ),
    [loading, failed, lyrics, activeLine],
  );

  return (
    <section
      ref={theaterRef}
      tabIndex={-1}
      className="theater"
      role="dialog"
      aria-modal={open || undefined}
      aria-hidden={!open || undefined}
      aria-label="Now playing"
      hidden={!open}
    >
      <div
        className="theater-bg"
        aria-hidden="true"
        style={activeTint ? ({ "--theater-tint": activeTint } as CSSProperties) : undefined}
      />
      <div className="theater-head">
        <p className="theater-context muted">{contextLabel ?? "Now playing"}</p>
        <div className="theater-head-actions">
          <button
            type="button"
            className="icon-button player-toggle"
            aria-label={showLyrics ? "Hide lyrics" : "Show lyrics"}
            aria-pressed={showLyrics}
            title="Lyrics (L)"
            onClick={onToggleLyrics}
          >
            <LyricsIcon size={20} />
          </button>
          {canFullscreen && (
            <button
              type="button"
              className="icon-button player-toggle"
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              aria-pressed={isFullscreen}
              title={isFullscreen ? "Exit fullscreen" : "Toggle fullscreen"}
              onClick={toggleFullscreen}
            >
              <FullscreenIcon size={20} active={isFullscreen} />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Close now playing view"
            title="Close (Esc)"
            onClick={onClose}
          >
            <CloseIcon size={22} />
          </button>
        </div>
      </div>

      <div className={showLyrics ? "theater-stage with-lyrics" : "theater-stage"}>
        <div className="theater-art-col">
          <div className="theater-cover">
            {coverSrc ? (
              <CoverPicture src={coverSrc} shown={320} className="theater-cover-art" />
            ) : (
              <div className="theater-cover-empty muted" aria-hidden="true">
                ♪
              </div>
            )}
          </div>
          <div className="theater-info">
            <div className="theater-meta">
              <div
                className="theater-text"
                onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest("a")) onClose();
                }}
              >
                <MarqueeText as="h2" className="theater-title" title={track.title} resetKey={track.title} active={open}>
                  <TrackTitle track={track} />
                </MarqueeText>
                <MarqueeText
                  as="p"
                  className="theater-subtitle muted"
                  title={[track.artist, track.album].filter(Boolean).join(" · ")}
                  resetKey={`${track.artist}|${track.album ?? ""}`}
                  active={open}
                >
                  <TrackByline track={track} />
                </MarqueeText>
                {transcoding && <p className="theater-transcoding muted">Transcoding {transcoding}</p>}
              </div>
              <PlayerLove artist={track.artist} title={track.title} enabled={canLove} active={open} />
            </div>
            {visualizer && <div className="theater-viz-wrap">{visualizer}</div>}
          </div>
        </div>

        {showLyrics && (
          <div className="theater-lyrics-col">
            <div ref={lyricsScrollRef} className="theater-lyrics-scroll">
              {lyricsBody}
              {lyrics && (
                <p className="muted lyrics-source">
                  {lyrics.source === "navidrome" ? "From your Navidrome" : "From LRCLIB"}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <footer className="theater-dock">
        {seek}
        <div className="theater-dock-bar">
          <div className="theater-dock-actions">{actions}</div>
          <div className="theater-controls">{transport}</div>
          <div className="theater-dock-volume">{volume}</div>
        </div>
      </footer>
    </section>
  );
}
