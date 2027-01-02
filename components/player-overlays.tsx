"use client";

import type { RefObject } from "react";
import type { Device, DeviceCommand } from "@/lib/devices";
import { timeNow } from "@/lib/devices";
import type { Repeat, Shortcut } from "@/lib/play-queue";
import { type PlayerTrack, remoteTrack } from "@/lib/player-tracks";
import { type DeviceLink, DevicesPanel, PlayingElsewhere } from "./devices";
import type { PartyControls } from "./listening-party";
import LyricsPanel from "./lyrics-panel";
import NowPlayingTheater from "./now-playing-theater";
import { QueueIcon } from "./player-icons";
import { saveNativeQueue, saveQueuePlaylist } from "./player-requests";
import { PlayerVisualizer, PlayPauseButton, SeekBar, TransportButtons } from "./player-transport";
import { QueuePanel } from "./queue-panel";
import RemoteBar from "./remote-bar";
import ShortcutsDialog from "./shortcuts-dialog";
import SleepTimer, { type Sleep } from "./sleep-timer";
import type { PlayerPanel } from "./use-player-panels";
import { VolumeBar, type VolumeControlState } from "./volume-control";

export type PlayerOverlaysProps = {
  username: string | null;
  link: DeviceLink;
  party: PartyControls;
  current: PlayerTrack | null;
  queue: PlayerTrack[];
  order: number[];
  position: number;
  full: boolean;
  fullKnown: boolean;
  shuffle: boolean;
  repeat: Repeat;
  hasNext: boolean;
  sleep: Sleep;
  followed: Device | null;
  here: boolean;
  elsewhere: Device | null;
  away: RefObject<{ device: Device | null; offset: number; send: (command: DeviceCommand) => void }>;
  audioRef: RefObject<HTMLAudioElement | null>;
  activeAudio: RefObject<HTMLAudioElement | null>;
  remoteKeys: RefObject<(shortcut: Shortcut) => boolean>;
  tellNative: (message: unknown) => boolean;
  steer: (device: Device, command: DeviceCommand) => Promise<string | null>;
  error: string | null;
  onDismissError: () => void;
  pullHere: (from: string) => void;
  moveMusicTo: (to: string) => Promise<string | null>;
  setFollowing: (id: string | null) => void;
  showDevices: boolean;
  setShowDevices: (open: boolean) => void;
  showQueue: boolean;
  setShowQueue: (open: boolean) => void;
  showLyrics: boolean;
  setShowLyrics: (open: boolean) => void;
  showTheater: boolean;
  setShowTheater: (open: boolean) => void;
  theaterMounted: boolean;
  theaterLyrics: boolean;
  toggleTheaterLyrics: () => void;
  showShortcuts: boolean;
  setShowShortcuts: (open: boolean) => void;
  togglePanel: (name: PlayerPanel) => void;
  onlyHost: () => boolean;
  waiting: boolean;
  onToggle: () => void;
  onShuffle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onRepeat: () => void;
  onJump: (at: number) => void;
  onRemove: (at: number) => void;
  onMove: (from: number, to: number) => void;
  onSleep: (sleep: Sleep) => void;
  volumeControl: VolumeControlState;
};

export function PlayerOverlays({
  username,
  link,
  party,
  current,
  queue,
  order,
  position,
  full,
  fullKnown,
  shuffle,
  repeat,
  hasNext,
  sleep,
  followed,
  here,
  elsewhere,
  away,
  audioRef,
  activeAudio,
  remoteKeys,
  tellNative,
  steer,
  error,
  onDismissError,
  pullHere,
  moveMusicTo,
  setFollowing,
  showDevices,
  setShowDevices,
  showQueue,
  setShowQueue,
  showLyrics,
  setShowLyrics,
  showTheater,
  setShowTheater,
  theaterMounted,
  theaterLyrics,
  toggleTheaterLyrics,
  showShortcuts,
  setShowShortcuts,
  togglePanel,
  onlyHost,
  waiting,
  onToggle,
  onShuffle,
  onPrevious,
  onNext,
  onRepeat,
  onJump,
  onRemove,
  onMove,
  onSleep,
  volumeControl,
}: PlayerOverlaysProps) {
  return (
    <>
      {showDevices && (
        <DevicesPanel
          link={link}
          party={party}
          hasQueue={queue.length > 0}
          alone={!current && !followed}
          following={followed?.id ?? null}
          onClose={() => setShowDevices(false)}
          onMoveTo={moveMusicTo}
          onFollow={(id) => {
            setFollowing(id);
            setShowDevices(false);
          }}
        />
      )}
      {!current && !followed && error && (
        <div role="alert">
          <button type="button" className="playing-elsewhere" title="Dismiss" onClick={onDismissError}>
            {error}
          </button>
        </div>
      )}
      {!current && !followed && !error && !showDevices && elsewhere && (
        <PlayingElsewhere device={elsewhere} onOpen={() => setFollowing(elsewhere.id)} />
      )}
      {followed && (!here || followed.state.track) && (
        <RemoteBar
          key={followed.id}
          device={followed}
          here={here}
          offset={here ? 0 : link.offset}
          error={error}
          send={(command) => steer(followed, command)}
          onPlayHere={() => pullHere(followed.id)}
          keys={remoteKeys}
          showQueue={showQueue}
          showLyrics={showLyrics}
          showTheater={showTheater}
          theaterLyrics={theaterLyrics}
          onQueue={() => togglePanel("queue")}
          onLyrics={() => togglePanel("lyrics")}
          onTheater={() => togglePanel("theater")}
          onToggleTheaterLyrics={toggleTheaterLyrics}
          showDevices={showDevices}
          onDevices={() => togglePanel("devices")}
          canLove={username !== null}
        />
      )}
      {!followed && current && showLyrics && (
        <LyricsPanel
          track={current}
          audio={activeAudio}
          full={full}
          time={() => audioRef.current?.currentTime ?? 0}
          onSeek={(seconds) => {
            if (audioRef.current) audioRef.current.currentTime = seconds;
          }}
          onClose={() => setShowLyrics(false)}
        />
      )}
      {followed?.state.track && showLyrics && (
        <LyricsPanel
          track={remoteTrack(followed.state.track)}
          playing={followed.state.playing}
          time={() => {
            const device = away.current.device;
            return device ? timeNow(device.state, device.at, Date.now() + away.current.offset) : 0;
          }}
          onSeek={(seconds) => away.current.send({ do: "seek", time: seconds })}
          onClose={() => setShowLyrics(false)}
        />
      )}
      {followed?.state.track && showQueue && (
        <QueuePanel
          title={here ? "Up next" : `Queue on ${followed.name}`}
          queue={[remoteTrack(followed.state.track), ...followed.state.upNext]}
          keys={[followed.state.track, ...followed.state.upNext].map((each, at) => `${at}:${each.trackId}`)}
          position={0}
          onClose={() => setShowQueue(false)}
          onJump={(at) => {
            if (at > 0 && !onlyHost()) away.current.send({ do: "jump", ahead: at });
          }}
          onRemove={(at) => {
            if (at > 0 && !onlyHost()) away.current.send({ do: "remove", ahead: at });
          }}
          onMove={(from, to) => {
            if (from > 0 && to > 0 && from !== to && !onlyHost()) {
              away.current.send({ do: "move", from, to });
            }
          }}
          onSavePlaylist={
            username !== null
              ? (name) => {
                  const track = followed.state.track;
                  const view = window as Window & { soundscapeNativeQueueSave?: boolean };
                  if (here && view.soundscapeNativeQueueSave) return saveNativeQueue(name, tellNative);
                  return track
                    ? saveQueuePlaylist(name, [remoteTrack(track), ...followed.state.upNext])
                    : Promise.reject(new Error("Nothing is playing"));
                }
              : undefined
          }
        />
      )}
      {!followed && current && showQueue && (
        <QueuePanel
          queue={queue}
          keys={order}
          position={position}
          onClose={() => setShowQueue(false)}
          onJump={onJump}
          onRemove={onRemove}
          onMove={onMove}
          onSavePlaylist={username !== null ? (name) => saveQueuePlaylist(name, queue) : undefined}
        />
      )}
      {!followed && current && (showTheater || theaterMounted) && (
        <NowPlayingTheater
          open={showTheater}
          track={current}
          contextLabel={
            [!full && "30-second preview", queue.length > 1 && `${position + 1} of ${queue.length}`]
              .filter(Boolean)
              .join(" · ") || "Now playing"
          }
          audio={activeAudio}
          full={full}
          time={() => audioRef.current?.currentTime ?? 0}
          onSeek={(seconds) => {
            if (audioRef.current) audioRef.current.currentTime = seconds;
          }}
          onClose={() => setShowTheater(false)}
          showLyrics={theaterLyrics}
          onToggleLyrics={toggleTheaterLyrics}
          canLove={username !== null}
          visualizer={<PlayerVisualizer audio={audioRef} paused={!showTheater} className="theater-visualizer" />}
          seek={
            <SeekBar
              audio={audioRef}
              known={current.duration}
              track={current}
              preview={!full}
              waveformReady={fullKnown}
              active={showTheater}
            />
          }
          transport={
            <TransportButtons
              shuffle={shuffle}
              repeat={repeat}
              onShuffle={onShuffle}
              onPrevious={onPrevious}
              onNext={onNext}
              onRepeat={onRepeat}
              nextDisabled={!hasNext}
              play={<PlayPauseButton audio={audioRef} waiting={waiting} onToggle={onToggle} active={showTheater} />}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="icon-button player-toggle"
                aria-label="Queue"
                title="Queue (Q)"
                onClick={() => togglePanel("queue")}
              >
                <QueueIcon size={18} />
              </button>
              <SleepTimer sleep={sleep} onChoose={onSleep} />
            </>
          }
          volume={
            <VolumeBar
              value={volumeControl.value}
              onChange={volumeControl.onChange}
              onToggleMute={volumeControl.onToggleMute}
              sliderLabel="Volume"
              muteLabel="Mute"
              unmuteLabel="Unmute"
              peekKey={volumeControl.peekKey}
            />
          }
        />
      )}
      <ShortcutsDialog open={showShortcuts} onClose={() => setShowShortcuts(false)} />
    </>
  );
}
