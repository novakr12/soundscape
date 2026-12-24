"use client";

import type { Ref, RefObject } from "react";
import type { Repeat } from "@/lib/play-queue";
import CoverPicture from "./cover-picture";
import MarqueeText from "./marquee-text";
import { TrackByline, TrackTitle } from "./music-links";
import type { PlayerTrack } from "./player";
import { DevicesIcon, ExpandIcon, LyricsIcon, QueueIcon } from "./player-icons";
import PlayerLove from "./player-love";
import { PlayerVisualizer, PlayPauseButton, SeekBar, TransportButtons } from "./player-transport";
import SleepTimer, { type Sleep } from "./sleep-timer";
import { useBarEntrance } from "./use-bar-entrance";
import { VolumeBar, type VolumeControlState } from "./volume-control";

type PlayerBarProps = {
  away: boolean;
  current: PlayerTrack | null;
  position: number;
  length: number;
  full: boolean;
  waveformReady: boolean;
  error: string | null;
  shuffle: boolean;
  repeat: Repeat;
  hasNext: boolean;
  showQueue: boolean;
  showLyrics: boolean;
  showTheater: boolean;
  onLyrics: () => void;
  onTheater: () => void;
  volumeControl: VolumeControlState;
  sleep: Sleep;
  onSleep: (sleep: Sleep) => void;
  live: RefObject<HTMLAudioElement | null>;
  holder: Ref<HTMLDivElement>;
  waiting: boolean;
  onToggle: () => void;
  onShuffle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onRepeat: () => void;
  onQueue: () => void;
  showDevices: boolean;
  elsewhere: boolean;
  onDevices: () => void;
  canLove: boolean;
};

export function PlayerBar({
  away,
  current,
  position,
  length,
  full,
  waveformReady,
  error,
  shuffle,
  repeat,
  hasNext,
  showQueue,
  showLyrics,
  showTheater,
  onLyrics,
  onTheater,
  volumeControl,
  sleep,
  onSleep,
  live,
  holder,
  waiting,
  onToggle,
  onShuffle,
  onPrevious,
  onNext,
  onRepeat,
  onQueue,
  showDevices,
  elsewhere,
  onDevices,
  canLove,
}: PlayerBarProps) {
  const entrance = useBarEntrance(Boolean(current) && !away);
  const visible = Boolean(current) && !away;
  return (
    <div className={`player${entrance}`} hidden={!visible}>
      <div className="player-song">
        {current?.cover && (
          <button
            type="button"
            className="player-cover-button"
            aria-label="Open now playing view"
            title="Now playing (F)"
            onClick={onTheater}
          >
            <CoverPicture src={current.cover} shown={56} />
          </button>
        )}
        {current && <PlayerVisualizer audio={live} paused={showTheater} />}
        <div className="now-playing">
          {current && (
            <>
              <MarqueeText as="strong" title={current.title} resetKey={current.title} active={visible}>
                <TrackTitle track={current} />
              </MarqueeText>
              <MarqueeText
                as="span"
                className="muted"
                title={[current.artist, current.album].filter(Boolean).join(" · ")}
                resetKey={`${current.artist}|${current.album ?? ""}|${full ? 1 : 0}`}
                active={visible}
              >
                <TrackByline track={current} />
                {!full && " · 30-second preview"}
                {length > 1 && ` · ${position + 1} of ${length}`}
              </MarqueeText>
            </>
          )}
          {error && <span className="error">{error}</span>}
        </div>
        {current && <PlayerLove artist={current.artist} title={current.title} enabled={canLove} />}
      </div>
      <div className="player-center">
        <TransportButtons
          tagged
          shuffle={shuffle}
          repeat={repeat}
          onShuffle={onShuffle}
          onPrevious={onPrevious}
          onNext={onNext}
          onRepeat={onRepeat}
          nextDisabled={!hasNext}
          play={<PlayPauseButton audio={live} waiting={waiting} onToggle={onToggle} />}
        />
        <SeekBar
          audio={live}
          known={current?.duration}
          track={current}
          preview={!full}
          waveformReady={waveformReady}
          active={visible}
        />
      </div>
      <div className="player-side">
        <button
          type="button"
          className="icon-button player-toggle"
          data-player="queue"
          aria-label="Queue"
          aria-expanded={showQueue}
          aria-pressed={showQueue}
          title="Queue (Q)"
          onClick={onQueue}
        >
          <QueueIcon size={18} />
        </button>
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
        <button
          type="button"
          className={elsewhere ? "icon-button player-toggle active" : "icon-button player-toggle"}
          data-player="devices"
          aria-label={elsewhere ? "Devices, playing on another device" : "Devices"}
          aria-expanded={showDevices}
          aria-pressed={showDevices}
          title="Devices"
          onClick={onDevices}
        >
          <DevicesIcon size={18} />
        </button>
        <SleepTimer sleep={sleep} onChoose={onSleep} />
        <VolumeBar
          value={volumeControl.value}
          onChange={volumeControl.onChange}
          onToggleMute={volumeControl.onToggleMute}
          sliderLabel="Volume"
          muteLabel="Mute"
          unmuteLabel="Unmute"
          peekKey={volumeControl.peekKey}
        />
      </div>
      <div className="player-audio" ref={holder} />
    </div>
  );
}
