"use client";

import Link from "next/link";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { albumIdFor, artistIdFor } from "@/lib/catalog";
import {
  type Device,
  type DeviceCommand,
  GUESS_KEEP_MS,
  type Guess,
  type RepeatMode,
  shownPlayback,
} from "@/lib/devices";
import { nextRepeat, SEEK_STEP_SECONDS, type Shortcut } from "@/lib/play-queue";
import { stepVolume, toggleMuteVolume, VOLUME_KEY_STEP } from "@/lib/volume";
import CoverPicture from "./cover-picture";
import { clock, KindIcon, useLater, usePaced, useResetTimer } from "./devices";
import MarqueeText from "./marquee-text";
import { SongLink } from "./music-links";
import NowPlayingTheater from "./now-playing-theater";
import type { PlayerTrack } from "./player";
import {
  DevicesIcon,
  ExpandIcon,
  LyricsIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PreviousIcon,
  QueueIcon,
  RepeatIcon,
  ShuffleIcon,
} from "./player-icons";
import PlayerLove from "./player-love";
import { PlayerVisualizer } from "./player-transport";
import SleepTimer, { type Sleep } from "./sleep-timer";
import { useBarEntrance } from "./use-bar-entrance";
import { useNow } from "./use-now";
import { VolumeBar } from "./volume-control";

const REPEAT_LABELS: Record<RepeatMode, string> = {
  off: "Repeat is off",
  all: "Repeating the queue",
  one: "Repeating this song",
};

export default function RemoteBar({
  device,
  here = false,
  offset,
  send,
  onPlayHere,
  onDevices,
  showDevices,
  keys,
  showQueue,
  showLyrics,
  showTheater,
  theaterLyrics,
  onQueue,
  onLyrics,
  onTheater,
  onToggleTheaterLyrics,
  canLove,
}: {
  device: Device;
  here?: boolean;
  offset: number;
  send: (command: DeviceCommand) => void;
  onPlayHere: () => void;
  onDevices: () => void;
  showDevices: boolean;
  keys: RefObject<(shortcut: Shortcut) => boolean>;
  showQueue: boolean;
  showLyrics: boolean;
  showTheater: boolean;
  theaterLyrics: boolean;
  onQueue: () => void;
  onLyrics: () => void;
  onTheater: () => void;
  onToggleTheaterLyrics: () => void;
  canLove: boolean;
}) {
  const [asked, setAsked] = useState<{
    shuffle?: boolean;
    repeat?: RepeatMode;
    sleep?: Sleep;
    since: number;
  } | null>(null);
  const now = useNow(500);
  const [guess, setGuess] = useState<Guess | null>(null);
  const [seeking, setSeeking] = useState<number | null>(null);
  const [volume, setVolume] = useState<number | null>(null);
  const [volumePeek, setVolumePeek] = useState(0);
  const [theaterMounted, setTheaterMounted] = useState(false);
  const beforeMute = useRef(0.8);

  useEffect(() => {
    if (device.at > 0) {
      setGuess(null);
      setAsked(null);
    }
  }, [device.at]);

  const state = device.state;
  const track = state.track;
  const shown = shownPlayback(device, now + offset, guess, now);
  const length = state.duration ?? 0;
  const at = seeking ?? (length > 0 ? Math.min(shown.time, length) : shown.time);
  const shownVolume = volume ?? state.volume;
  if (shownVolume > 0) beforeMute.current = shownVolume;
  const fresh = asked && now - asked.since < GUESS_KEEP_MS ? asked : null;
  const shuffle = fresh?.shuffle ?? state.shuffle;
  const repeat = fresh?.repeat ?? state.repeat;
  const remoteSleep: Sleep =
    state.sleep?.kind === "song"
      ? { kind: "song" }
      : state.sleep?.kind === "time"
        ? { kind: "time", until: device.at - offset + state.sleep.left * 1000 }
        : null;
  const sleep = fresh?.sleep !== undefined ? fresh.sleep : remoteSleep;

  const volumeReset = useResetTimer(2000);
  const seekLater = useLater((value) => {
    send({ do: "seek", time: value });
    setGuess({ playing: shown.playing, loading: shown.loading, time: value, since: Date.now() });
    setSeeking(null);
  });
  const volumeLive = usePaced(
    (value) => {
      send({ do: "volume", volume: value });
      volumeReset.schedule(() => setVolume(null));
    },
    here ? 25 : 150,
  );

  function applyVolume(next: number, flash = false) {
    volumeReset.cancel();
    setVolume(next);
    volumeLive(next);
    if (flash) setVolumePeek((n) => n + 1);
  }

  function toggleMute() {
    const next = toggleMuteVolume(shownVolume, beforeMute.current);
    beforeMute.current = next.remembered;
    applyVolume(next.volume, true);
  }

  function stepRemoteVolume(delta: number) {
    applyVolume(stepVolume(shownVolume, delta), true);
  }

  function toggleShuffle() {
    if (shuffle === null) return;
    send({ do: "shuffle", on: !shuffle });
    setAsked({ ...fresh, shuffle: !shuffle, since: now });
  }

  function cycleRepeat() {
    if (repeat === null) return;
    const mode = nextRepeat(repeat);
    send({ do: "repeat", mode });
    setAsked({ ...fresh, repeat: mode, since: now });
  }

  function chooseSleep(next: Sleep) {
    if (next === null) send({ do: "sleep", kind: "off" });
    else if (next.kind === "song") send({ do: "sleep", kind: "song" });
    else send({ do: "sleep", kind: "time", seconds: Math.max(1, Math.round((next.until - Date.now()) / 1000)) });
    setAsked({ ...fresh, sleep: next, since: now });
  }

  function toggle() {
    const playing = !shown.playing;
    send({ do: playing ? "play" : "pause" });
    setGuess({ playing, loading: false, time: shown.time, since: Date.now() });
  }

  function skip(command: "next" | "previous") {
    send({ do: command });
    setGuess({ playing: true, loading: true, time: 0, since: Date.now() });
  }

  function seekBy(step: number) {
    const time = Math.max(0, length > 0 ? Math.min(shown.time + step, length) : shown.time + step);
    send({ do: "seek", time });
    setGuess({ playing: shown.playing, loading: shown.loading, time, since: Date.now() });
  }

  keys.current = (shortcut) => {
    if (shortcut === "mute") {
      toggleMute();
      return true;
    }
    if (shortcut === "volume-up" || shortcut === "volume-down") {
      stepRemoteVolume(shortcut === "volume-up" ? VOLUME_KEY_STEP : -VOLUME_KEY_STEP);
      return true;
    }
    if (shortcut === "shuffle") {
      if (shuffle === null) return false;
      toggleShuffle();
      return true;
    }
    if (shortcut === "repeat") {
      if (repeat === null) return false;
      cycleRepeat();
      return true;
    }
    if (shortcut === "queue") {
      if (state.upNext.length === 0) return false;
      onQueue();
      return true;
    }
    if (!track) return false;
    if (shortcut === "lyrics") onLyrics();
    else if (shortcut === "theater") onTheater();
    else if (shortcut === "toggle") toggle();
    else if (shortcut === "next" || shortcut === "previous") skip(shortcut);
    else if (shortcut === "back" || shortcut === "forward")
      seekBy(shortcut === "back" ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS);
    else return false;
    return true;
  };

  useEffect(
    () => () => {
      keys.current = () => false;
    },
    [keys],
  );
  const entrance = useBarEntrance(true);
  const fallbackArtistId = track ? artistIdFor(track.artist) : "";
  const artistHref = track
    ? (track.artistHref ??
      (fallbackArtistId
        ? `/artist/${encodeURIComponent(fallbackArtistId)}?name=${encodeURIComponent(track.artist)}`
        : `/music?q=${encodeURIComponent(track.artist)}`))
    : "";
  const fallbackAlbumId = track?.album ? albumIdFor(track.artist, track.album) : null;
  const albumHref = track?.album
    ? (track.albumHref ??
      (fallbackAlbumId
        ? `/album/${encodeURIComponent(fallbackAlbumId)}?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.album)}`
        : `/music?q=${encodeURIComponent(track.album)}`))
    : undefined;

  const liveTime = () => {
    if (seeking !== null) return seeking;
    const current = shownPlayback(device, Date.now() + offset, guess, Date.now()).time;
    return length > 0 ? Math.min(current, length) : current;
  };

  const trackId = track?.trackId;
  const trackTitle = track?.title;
  const trackArtist = track?.artist;
  const trackAlbum = track?.album;
  const trackCover = track?.cover;
  const trackSongId = track?.songId;
  const theaterTrack: PlayerTrack | null = useMemo(
    () =>
      trackId && trackTitle && trackArtist
        ? {
            trackId,
            title: trackTitle,
            artist: trackArtist,
            ...(trackAlbum ? { album: trackAlbum } : {}),
            ...(trackCover ? { cover: trackCover } : {}),
            ...(trackSongId ? { songId: trackSongId } : {}),
            albumHref,
            artistHref,
          }
        : null,
    [trackId, trackTitle, trackArtist, trackAlbum, trackCover, trackSongId, albumHref, artistHref],
  );

  useEffect(() => {
    if (showTheater && theaterTrack) setTheaterMounted(true);
    else if (!theaterTrack) setTheaterMounted(false);
  }, [showTheater, theaterTrack]);

  return (
    <>
      <div
        className={`${here ? "player" : "player remote-player"}${entrance}`}
        data-remote={device.id}
        data-here={here || undefined}
      >
        <div className="player-song">
          {track?.cover && (
            <button
              type="button"
              className="player-cover-button"
              aria-label="Open now playing view"
              title="Now playing (F)"
              onClick={onTheater}
            >
              <CoverPicture src={track.cover} shown={48} />
            </button>
          )}
          {here && track && <PlayerVisualizer playing={shown.playing && !shown.loading} paused={showTheater} />}
          <div className="now-playing">
            {track ? (
              <>
                <MarqueeText as="strong" title={track.title} resetKey={track.title}>
                  <SongLink trackId={track.trackId} songId={track.songId ?? undefined}>
                    {track.title}
                  </SongLink>
                </MarqueeText>
                <MarqueeText
                  as="span"
                  className="muted"
                  title={[track.artist, track.album].filter(Boolean).join(" · ")}
                  resetKey={`${track.artist}|${track.album ?? ""}`}
                >
                  <Link className="music-link" href={artistHref} prefetch={false}>
                    {track.artist}
                  </Link>
                  {track.album && albumHref && (
                    <>
                      {" · "}
                      <Link className="music-link" href={albumHref} prefetch={false}>
                        {track.album}
                      </Link>
                    </>
                  )}
                </MarqueeText>
              </>
            ) : (
              <strong>Nothing playing</strong>
            )}
            {!here && (
              <span className="remote-where">
                <KindIcon kind={device.kind} />
                <span>Playing on {device.name}</span>
              </span>
            )}
          </div>
          {track && <PlayerLove artist={track.artist} title={track.title} enabled={canLove} />}
        </div>
        <div className="player-center">
          <div className="player-skip">
            {shuffle !== null && (
              <button
                type="button"
                className="icon-button player-toggle"
                data-player="shuffle"
                aria-label={`Shuffle on ${device.name}`}
                aria-pressed={shuffle}
                title={shuffle ? "Shuffle is on (S)" : "Shuffle is off (S)"}
                onClick={toggleShuffle}
              >
                <ShuffleIcon size={18} />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              data-player="previous"
              aria-label={`Previous song on ${device.name}`}
              title="Previous song (Shift+←)"
              disabled={!track}
              onClick={() => skip("previous")}
            >
              <PreviousIcon />
            </button>
            <button
              type="button"
              className={shown.loading ? "player-play loading" : "player-play"}
              aria-busy={shown.loading}
              data-player="play"
              aria-label={shown.playing ? `Pause on ${device.name}` : `Play on ${device.name}`}
              disabled={!track}
              onClick={toggle}
            >
              {shown.playing ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
            </button>
            <button
              type="button"
              className="icon-button"
              data-player="next"
              aria-label={`Next song on ${device.name}`}
              title="Next song (Shift+→)"
              disabled={!track}
              onClick={() => skip("next")}
            >
              <NextIcon />
            </button>
            {repeat !== null && (
              <button
                type="button"
                className="icon-button player-toggle"
                data-player="repeat"
                data-repeat={repeat}
                aria-label={`Repeat on ${device.name}: ${repeat}`}
                aria-pressed={repeat !== "off"}
                title={`${REPEAT_LABELS[repeat]} (R)`}
                onClick={cycleRepeat}
              >
                <RepeatIcon size={18} one={repeat === "one"} />
              </button>
            )}
          </div>
          <div className="player-seek">
            <span className="player-time">{clock(at)}</span>
            <input
              type="range"
              min={0}
              max={length || 1}
              step="any"
              value={at}
              disabled={length === 0}
              aria-label={`Seek on ${device.name}`}
              aria-valuetext={`${clock(at)} of ${clock(length)}`}
              style={{ "--fill": `${length > 0 ? (at / length) * 100 : 0}%` } as React.CSSProperties}
              onChange={(event) => {
                const value = Number(event.target.value);
                setSeeking(value);
                seekLater(value);
              }}
            />
            <span className="player-time">{clock(length)}</span>
          </div>
        </div>
        <div className="player-side">
          {!here && (
            <button type="button" className="secondary remote-here" onClick={onPlayHere} disabled={!track}>
              Play here
            </button>
          )}
          {state.upNext.length > 0 && (
            <button
              type="button"
              className="icon-button player-toggle"
              data-player="queue"
              aria-label={`Queue on ${device.name}`}
              aria-expanded={showQueue}
              aria-pressed={showQueue}
              title="Queue (Q)"
              onClick={onQueue}
            >
              <QueueIcon size={18} />
            </button>
          )}
          {track && (
            <button
              type="button"
              className="icon-button player-toggle"
              data-player="lyrics"
              aria-label="Lyrics"
              aria-expanded={showLyrics}
              aria-pressed={showLyrics}
              title="Lyrics (L)"
              onClick={onLyrics}
            >
              <LyricsIcon size={18} />
            </button>
          )}
          {track && (
            <button
              type="button"
              className="icon-button player-toggle"
              data-player="theater"
              aria-label="Now playing view"
              aria-expanded={showTheater}
              aria-pressed={showTheater}
              title="Now playing (F)"
              onClick={onTheater}
            >
              <ExpandIcon size={18} />
            </button>
          )}
          <button
            type="button"
            className="icon-button player-toggle active"
            data-player="devices"
            aria-label="Devices"
            aria-expanded={showDevices}
            aria-pressed={showDevices}
            title="Devices"
            onClick={onDevices}
          >
            <DevicesIcon size={18} />
          </button>
          {track && <SleepTimer sleep={sleep} onChoose={chooseSleep} />}
          <VolumeBar
            value={shownVolume}
            onChange={(value) => applyVolume(value)}
            onToggleMute={toggleMute}
            sliderLabel={`Volume on ${device.name}`}
            muteLabel={`Mute ${device.name}`}
            unmuteLabel={`Unmute ${device.name}`}
            peekKey={volumePeek}
          />
        </div>
      </div>
      {theaterTrack && (showTheater || theaterMounted) && (
        <NowPlayingTheater
          open={showTheater}
          track={theaterTrack}
          contextLabel={here ? undefined : `Playing on ${device.name}`}
          playing={showTheater && shown.playing && !shown.loading}
          time={liveTime}
          onSeek={(seconds) => {
            send({ do: "seek", time: seconds });
            setGuess({ playing: shown.playing, loading: shown.loading, time: seconds, since: Date.now() });
          }}
          onClose={onTheater}
          showLyrics={theaterLyrics}
          onToggleLyrics={onToggleTheaterLyrics}
          canLove={canLove}
          visualizer={
            here ? (
              <PlayerVisualizer
                playing={shown.playing && !shown.loading}
                paused={!showTheater}
                className="theater-visualizer"
                dotLift={24}
              />
            ) : undefined
          }
          seek={
            <div className="player-seek">
              <span className="player-time">{clock(at)}</span>
              <input
                type="range"
                min={0}
                max={length || 1}
                step="any"
                value={at}
                disabled={length === 0}
                aria-label={`Seek on ${device.name}`}
                aria-valuetext={`${clock(at)} of ${clock(length)}`}
                style={{ "--fill": `${length > 0 ? (at / length) * 100 : 0}%` } as React.CSSProperties}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setSeeking(value);
                  seekLater(value);
                }}
              />
              <span className="player-time">{clock(length)}</span>
            </div>
          }
          transport={
            <div className="player-skip">
              {shuffle !== null && (
                <button
                  type="button"
                  className="icon-button player-toggle"
                  aria-label={`Shuffle on ${device.name}`}
                  aria-pressed={shuffle}
                  title={shuffle ? "Shuffle is on (S)" : "Shuffle is off (S)"}
                  onClick={toggleShuffle}
                >
                  <ShuffleIcon size={18} />
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={`Previous song on ${device.name}`}
                title="Previous song (Shift+←)"
                onClick={() => skip("previous")}
              >
                <PreviousIcon />
              </button>
              <button
                type="button"
                className={shown.loading ? "player-play loading" : "player-play"}
                aria-busy={shown.loading}
                aria-label={shown.playing ? `Pause on ${device.name}` : `Play on ${device.name}`}
                onClick={toggle}
              >
                {shown.playing ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Next song on ${device.name}`}
                title="Next song (Shift+→)"
                onClick={() => skip("next")}
              >
                <NextIcon />
              </button>
              {repeat !== null && (
                <button
                  type="button"
                  className="icon-button player-toggle"
                  data-repeat={repeat}
                  aria-label={`Repeat on ${device.name}: ${repeat}`}
                  aria-pressed={repeat !== "off"}
                  title={`${REPEAT_LABELS[repeat]} (R)`}
                  onClick={cycleRepeat}
                >
                  <RepeatIcon size={18} one={repeat === "one"} />
                </button>
              )}
            </div>
          }
          actions={
            <>
              {!here && (
                <button type="button" className="secondary remote-here" onClick={onPlayHere}>
                  Play here
                </button>
              )}
              {state.upNext.length > 0 && (
                <button
                  type="button"
                  className="icon-button player-toggle"
                  aria-label={`Queue on ${device.name}`}
                  title="Queue (Q)"
                  onClick={onQueue}
                >
                  <QueueIcon size={18} />
                </button>
              )}
              <SleepTimer sleep={sleep} onChoose={chooseSleep} />
            </>
          }
          volume={
            <VolumeBar
              value={shownVolume}
              onChange={(value) => applyVolume(value)}
              onToggleMute={toggleMute}
              sliderLabel={`Volume on ${device.name}`}
              muteLabel={`Mute ${device.name}`}
              unmuteLabel={`Unmute ${device.name}`}
              peekKey={volumePeek}
            />
          }
        />
      )}
    </>
  );
}
