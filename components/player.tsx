"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { levelAt } from "@/lib/levelling";
import {
  compactTracks,
  countsAsPlay,
  heardStep,
  inOrder,
  insertManyAfter,
  moveAt,
  nextPosition,
  nextRepeat,
  queueWindow,
  type Repeat,
  removeAt,
  type Shortcut,
  shuffleAfter,
  shuffleAll,
  shuffledPart,
  startingWith,
  unshuffle,
} from "@/lib/play-queue";
import { handed, type PlayerTrack } from "@/lib/player-tracks";
import type { RadioSeed } from "@/lib/radio";
import { type PartyControls, useParty } from "./listening-party";
import { PlayerBar } from "./player-bar";
import { type PlayerKeyHandlers, usePlayerKeys } from "./player-keys";
import { PlayerOverlays } from "./player-overlays";
import { announceNowPlaying, countPlay } from "./player-requests";
import type { Sleep } from "./sleep-timer";
import { type AudioDeckCallbacks, useAudioDeck } from "./use-audio-deck";
import { useMediaSession } from "./use-media-session";
import { usePlayMode } from "./use-play-mode";
import { usePlayQueue } from "./use-play-queue";
import { usePlayerBridge } from "./use-player-bridge";
import { useDynamicAccent, usePlayerOptions } from "./use-player-options";
import { usePlayerPanels } from "./use-player-panels";
import { usePlayerRemote } from "./use-player-remote";
import { useRadio } from "./use-radio";
import { takeSavedQueue, useSavedQueue } from "./use-saved-queue";
import { useTrackLoader } from "./use-track-loader";
import { useVolumeControl } from "./volume-control";

export type { PlayerTrack };

type PlayerContextValue = {
  current: PlayerTrack | null;
  queue: PlayerTrack[];
  position: number;
  play: (track: PlayerTrack) => void;
  playAll: (tracks: PlayerTrack[], start?: number) => void;
  playFrom: (tracks: PlayerTrack[], chosen: number) => void;
  claimPlay: () => () => boolean;
  next: () => void;
  previous: () => void;
  shuffle: boolean;
  repeat: Repeat;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  playNext: (track: PlayerTrack | PlayerTrack[]) => void;
  addToQueue: (track: PlayerTrack | PlayerTrack[]) => void;
  remove: (position: number) => void;
  jumpTo: (position: number) => void;
  startRadio: (seed: RadioSeed) => Promise<string | null>;
  radio: boolean;
  party: PartyControls;
};

const RESTART_AFTER_SECONDS = 3;
const ANNOUNCE_AGAIN_AFTER_MS = 60_000;

type Actions = Omit<PlayerContextValue, "current" | "queue" | "position" | "shuffle" | "repeat" | "radio" | "party">;

const PlayerContext = createContext<PlayerContextValue | null>(null);
const PlayerActionsContext = createContext<Actions | null>(null);
const PlayerTrackIdContext = createContext<string | null>(null);

export function usePlayer() {
  const player = useContext(PlayerContext);
  if (!player) throw new Error("usePlayer must be used inside PlayerProvider");
  return player;
}

export function usePlayerActions() {
  const actions = useContext(PlayerActionsContext);
  if (!actions) throw new Error("usePlayerActions must be used inside PlayerProvider");
  return actions;
}

export function useCurrentTrackId() {
  return useContext(PlayerTrackIdContext);
}

export function PlayerProvider({ children, username }: { children: React.ReactNode; username: string | null }) {
  const announced = useRef({ id: 0, at: 0 });
  const {
    tracks,
    order,
    position,
    queue,
    current,
    tracksRef,
    orderRef,
    positionRef,
    arrange,
    replaceTracks,
    currentTrack,
  } = usePlayQueue();
  const { shuffle, repeat, shuffleRef, repeatRef, setShuffle, setRepeat } = usePlayMode();
  const { options, optionsRef } = usePlayerOptions();
  const [sleep, setSleep] = useState<Sleep>(null);
  const sleepRef = useRef<Sleep>(null);
  const level = levelAt(queue, position, options.levelling);
  const stopRadioRef = useRef<() => void>(() => {});
  const skip = useRef({
    play: () => {},
    pause: () => {},
    toggle: () => {},
    next: () => {},
    previous: () => {},
    ended: () => {},
    restore: () => {},
    listened: () => {},
    failed: () => {},
    prepare: () => {},
    finish: (_id: number) => {},
    announce: () => {},
    refill: (_seed: RadioSeed) => {},
    sleep: () => {},
  });
  const playing = useRef(0);
  const autoplay = useRef(false);
  const plays = useRef(0);
  const listen = useRef({ full: false, heard: 0, last: null as number | null, counted: false });
  const blocked = useRef(false);
  const syncVolumeRef = useRef<() => void>(() => {});
  const deckCallbacks = useRef<AudioDeckCallbacks>({
    onListened: () => {},
    onSeeking: () => {},
    onPlay: () => {},
    onEnded: () => {},
    onFailed: () => {},
    onNext: () => {},
    onFinishEarly: () => {},
    onClearSleep: () => {},
    onHandOver: () => {},
  });

  const {
    audioRef,
    standbyRef,
    holderRef,
    prepared,
    active,
    activeAudio,
    fadeInRef,
    audioElement,
    lengthOf,
    prepareNext,
    clearTrackTimers,
    stopCrossfade,
    stopSleepFade,
    handOver,
    startCrossfade,
    finishEarly,
    startNextOnTime,
    fallAsleep,
    fallingAsleep,
    watchLoading,
    scheduleSkip,
  } = useAudioDeck({
    tracksRef,
    orderRef,
    positionRef,
    repeatRef,
    optionsRef,
    sleepRef,
    playing,
    autoplay,
    blocked,
    callbacksRef: deckCallbacks,
  });

  const {
    error,
    setError,
    full,
    setFull,
    fullKnown,
    setFullKnown,
    waiting,
    setWaiting,
    pendingTime,
    fellBack,
    lost,
    retryFrom,
    stopWaiting,
    listenAfresh,
    start,
    learn,
    markSaved,
    failed,
  } = useTrackLoader({
    tracksRef,
    audioRef,
    standbyRef,
    prepared,
    playing,
    autoplay,
    listen,
    audioElement,
    lengthOf,
    watchLoading,
    scheduleSkip,
    stopCrossfade,
    stopSleepFade,
    clearTrackTimers,
    fallingAsleep,
    currentTrack,
    replaceTracks,
    describe,
    pause,
    stopFollowing,
    noteBlocked,
  });

  const actions = useRef<Actions>(null as unknown as Actions);
  const steady = useMemo<Actions>(
    () => ({
      play: (track) => actions.current.play(track),
      playAll: (list, first) => actions.current.playAll(list, first),
      playFrom: (list, chosen) => actions.current.playFrom(list, chosen),
      claimPlay: () => actions.current.claimPlay(),
      next: () => actions.current.next(),
      previous: () => actions.current.previous(),
      toggleShuffle: () => actions.current.toggleShuffle(),
      cycleRepeat: () => actions.current.cycleRepeat(),
      playNext: (track) => actions.current.playNext(track),
      addToQueue: (track) => actions.current.addToQueue(track),
      remove: (at) => actions.current.remove(at),
      jumpTo: (at) => actions.current.jumpTo(at),
      startRadio: (seed) => actions.current.startRadio(seed),
    }),
    [],
  );

  const sleepKey = sleep?.kind === "time" ? `time:${sleep.until}` : (sleep?.kind ?? "off");
  const queueShape = `${tracks.length}|${order.join(",")}|${position}|${shuffle}|${repeat}|${sleepKey}`;

  function moveTo(index: number) {
    if (handOver(index)) return;
    arrange(tracksRef.current, orderRef.current, index);
    start(tracksRef.current[orderRef.current[index]]);
  }

  function next() {
    const index = nextPosition(
      positionRef.current,
      orderRef.current.length,
      repeatRef.current === "all" ? "all" : "off",
    );
    if (index !== null) moveTo(index);
  }

  function previous() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.currentTime > RESTART_AFTER_SECONDS || positionRef.current === 0) {
      listenAfresh();
      resume(0);
      return;
    }
    moveTo(positionRef.current - 1);
  }

  function chooseSleep(nextSleep: Sleep) {
    stopSleepFade();
    sleepRef.current = nextSleep;
    setSleep(nextSleep);
  }

  function applyLocalShuffle(on: boolean) {
    setShuffle(on);
    if (orderRef.current.length < 2) return;
    if (on) {
      arrange(tracksRef.current, shuffleAfter(orderRef.current, positionRef.current), positionRef.current);
    } else {
      const restored = unshuffle(orderRef.current, positionRef.current);
      arrange(tracksRef.current, restored.order, restored.position);
    }
  }

  function queueHere(input: PlayerTrack | PlayerTrack[], nextUp: boolean) {
    const list = Array.isArray(input) ? input : [input];
    if (list.length === 0) return;
    if (orderRef.current.length === 0) {
      stopRadioRef.current();
      arrange(list, inOrder(list.length), 0);
      start(list[0]);
      return;
    }
    const base = tracksRef.current.length;
    const added = list.map((_, i) => base + i);
    const nextTracks = [...tracksRef.current, ...list];
    const nextOrder = nextUp
      ? insertManyAfter(orderRef.current, positionRef.current, added)
      : [...orderRef.current, ...added];
    arrange(nextTracks, nextOrder, positionRef.current);
  }

  function remove(at: number) {
    const left = removeAt(orderRef.current, positionRef.current, at);
    if (left.order === orderRef.current) return;
    const compacted = compactTracks(tracksRef.current, left.order);
    arrange(compacted.tracks, compacted.order, left.position);
  }

  function move(from: number, to: number) {
    const moved = moveAt(orderRef.current, positionRef.current, from, to);
    if (moved.order === orderRef.current) return;
    arrange(tracksRef.current, moved.order, moved.position);
  }

  function jumpTo(at: number) {
    if (at >= 0 && at < orderRef.current.length) moveTo(at);
  }

  function resume(from?: number) {
    const audio = audioRef.current;
    const track = currentTrack();
    if (!audio || !track) return;
    if (audio.error || lost.current) {
      start(track, true, from ?? lost.current?.at ?? 0, from === undefined && lost.current !== null);
      return;
    }
    if (from !== undefined) audio.currentTime = from;
    audio.play().catch(noteBlocked);
  }

  function pause() {
    autoplay.current = false;
    setWaiting(false);
    audioRef.current?.pause();
  }

  function toggle() {
    if (audioRef.current?.paused && !(lost.current && autoplay.current)) resume();
    else pause();
  }

  function noteBlocked(cause: unknown) {
    if ((cause as { name?: unknown } | null)?.name !== "NotAllowedError") return;
    blocked.current = true;
    remote.link.report();
  }

  const remote = usePlayerRemote({
    username,
    audioRef,
    tracksRef,
    orderRef,
    positionRef,
    pendingTime,
    blocked,
    optionsRef,
    shuffleRef,
    repeatRef,
    sleepRef,
    queueShape,
    arrange,
    start,
    stopRadio: () => stopRadioRef.current(),
    queueHere,
    applyLocalShuffle,
    setRepeat,
    chooseSleep,
    jumpTo,
    remove,
    move,
    next,
    previous,
    currentTrack,
    resume,
    pause,
    toggle,
    onSteered: setError,
  });

  const {
    link,
    nativeId,
    nativeRef,
    port,
    tellNative,
    setFollowing,
    followed,
    here,
    away,
    sendTo,
    steer,
    begin,
    moveMusicTo,
    pullHere,
    elsewhere,
  } = remote;

  const activeCover = (followed ? followed.state.track?.cover : current?.cover) ?? null;
  useDynamicAccent(options, activeCover);

  const party = useParty(username, () => nativeRef.current?.id ?? link.me?.id ?? null);
  const partyRef = useRef(party);
  partyRef.current = party;
  const remoteKeys = useRef<(shortcut: Shortcut) => boolean>(() => false);
  const keyHandlers = useRef<PlayerKeyHandlers>({
    toggle: () => {},
    next: () => {},
    previous: () => {},
    toggleShuffle: () => {},
    cycleRepeat: () => {},
    toggleQueue: () => {},
    toggleLyrics: () => {},
    toggleTheater: () => {},
    toggleMute: () => {},
    stepVolume: () => {},
    openHelp: () => {},
  });

  useMediaSession(audioRef, active, currentTrack, skip);
  usePlayerKeys(audioRef, tracksRef, keyHandlers, remoteKeys);
  usePlayerBridge({
    away,
    audioRef,
    tracksRef,
    orderRef,
    positionRef,
    repeatRef,
    optionsRef,
    skip,
  });
  useSavedQueue(tracks, order, position, audioRef, pendingTime);

  useEffect(() => {
    if (sleep?.kind !== "time") return;
    const timer = setTimeout(() => skip.current.sleep(), Math.max(0, sleep.until - Date.now()));
    return () => clearTimeout(timer);
  }, [sleep]);

  useEffect(() => {
    skip.current.restore();
  }, []);

  function announce() {
    const audio = audioRef.current;
    const track = tracksRef.current[orderRef.current[positionRef.current]];
    if (!audio || audio.paused || !track || !listen.current.full) return;
    const id = playing.current;
    const now = Date.now();
    if (announced.current.id === id && now - announced.current.at < ANNOUNCE_AGAIN_AFTER_MS) return;
    announced.current = { id, at: now };
    announceNowPlaying(track);
  }

  function describe(track: PlayerTrack, isFull: boolean) {
    setFull(isFull);
    listen.current.full = isFull;
    if (isFull) announce();
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: isFull ? (track.album ?? "") : "30-second preview",
      artwork: track.cover ? [{ src: track.cover }] : [],
    });
  }

  function stopFollowing() {
    setFollowing(null);
  }

  function restoreSaved() {
    if (playing.current > 0 || port.current) return;
    const saved = takeSavedQueue();
    if (!saved) return;
    arrange(saved.tracks, saved.order, saved.position);
    start(saved.tracks[saved.order[saved.position]], saved.resume, saved.time);
  }

  function play(track: PlayerTrack) {
    stopRadioRef.current();
    plays.current++;
    begin([track], [0], 0);
  }

  function playAll(list: PlayerTrack[], first = 0) {
    if (list.length === 0) return;
    stopRadioRef.current();
    const chosen = Math.min(Math.max(first, 0), list.length - 1);
    const listOrder = shuffleRef.current
      ? first === 0
        ? shuffleAll(list.length)
        : startingWith(chosen, shuffleAll(list.length))
      : inOrder(list.length);
    const index = shuffleRef.current ? 0 : chosen;
    plays.current++;
    begin(list, listOrder, index);
  }

  function playFrom(list: PlayerTrack[], chosen: number) {
    if (list.length === 0) return;
    stopRadioRef.current();
    const at = Math.min(Math.max(chosen, 0), list.length - 1);
    plays.current++;
    if (shuffleRef.current) {
      const { picked, order: listOrder } = shuffledPart(list.length, at);
      begin(
        picked.map((index) => list[index]),
        listOrder,
        0,
      );
      return;
    }
    const { from, to } = queueWindow(list.length, at);
    begin(list.slice(from, to), inOrder(to - from), at - from);
  }

  function claimPlay() {
    const mine = ++plays.current;
    return () => mine === plays.current;
  }

  function listened() {
    const audio = audioRef.current;
    if (!audio) return;
    prepareNext();
    startCrossfade();
    startNextOnTime();
    const now = audio.currentTime;
    const state = listen.current;
    if (!audio.paused) state.heard += heardStep(state.last, now);
    state.last = audio.paused ? null : now;
    if (state.counted || !state.full || !countsAsPlay(state.heard, lengthOf(audio))) return;
    const track = currentTrack();
    if (!track) return;
    state.counted = true;
    countPlay(track)
      .then((saved) => {
        if (saved?.trackId && track.newSong) markSaved(track, saved.trackId, saved.artist);
      })
      .catch(() => {});
  }

  function ended() {
    const audio = audioRef.current;
    if (sleepRef.current?.kind === "song" || fallingAsleep()) {
      chooseSleep(null);
      const index =
        nextPosition(positionRef.current, orderRef.current.length, repeatRef.current) ?? positionRef.current;
      arrange(tracksRef.current, orderRef.current, index);
      start(tracksRef.current[orderRef.current[index]], false);
      return;
    }
    if (repeatRef.current === "one" && audio) {
      listenAfresh();
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    const index = nextPosition(positionRef.current, orderRef.current.length, repeatRef.current);
    if (index !== null) moveTo(index);
  }

  function toggleShuffle() {
    const device = away.current.device;
    const nextOn = !(device?.state.shuffle ?? shuffleRef.current);
    if (device) {
      setShuffle(nextOn);
      away.current.send({ do: "shuffle", on: nextOn });
      return;
    }
    applyLocalShuffle(nextOn);
  }

  function inPartyAsGuest() {
    const currentParty = partyRef.current.party;
    return currentParty?.role === "guest" ? currentParty : null;
  }

  function onlyHost() {
    const guestOf = inPartyAsGuest();
    if (!guestOf) return false;
    setError(`Only ${guestOf.host} can change what plays at this listening party.`);
    return true;
  }

  function leavePartyFirst() {
    if (inPartyAsGuest()) partyRef.current.leave();
  }

  function enqueue(input: PlayerTrack | PlayerTrack[], nextUp: boolean) {
    const list = Array.isArray(input) ? input : [input];
    if (list.length === 0) return;
    const added = list.map((track, at) => ({
      track,
      handed: handed(track, levelAt(list, at, optionsRef.current.levelling)),
    }));
    const ordered = nextUp ? added.reverse() : added;
    if (inPartyAsGuest()) {
      (async () => {
        for (const each of ordered) {
          const problem = await partyRef.current.add(each.handed, nextUp);
          if (problem) {
            setError(problem);
            break;
          }
        }
      })();
      return;
    }
    const target = away.current.device;
    if (target) {
      (async () => {
        for (const [at, each] of ordered.entries()) {
          const failure = await sendTo(target, { do: "enqueue", track: each.handed, next: nextUp });
          if (failure) {
            const left = ordered.slice(at).map(({ track }) => track);
            queueHere(nextUp ? left.reverse() : left, nextUp);
            break;
          }
        }
      })();
      return;
    }
    queueHere(list, nextUp);
  }

  const { radio, stopRadio, startRadio, refill } = useRadio({
    tracksRef,
    orderRef,
    positionRef,
    position,
    orderLength: order.length,
    queue,
    repeat,
    autoplayOption: options.autoplay,
    hasAwayDevice: away.current.device !== null,
    playAll,
    onResetShuffle: () => setShuffle(false),
    arrange,
    onRefillErrorSchedule: () => skip.current.refill,
  });
  stopRadioRef.current = stopRadio;

  const keepGoing = options.autoplay || radio !== null;
  useEffect(() => {
    if (nativeId) tellNative({ do: "autoplay", on: keepGoing });
  }, [nativeId, keepGoing, tellNative]);

  function cycleRepeat() {
    const device = away.current.device;
    const nextMode = nextRepeat(device?.state.repeat ?? repeatRef.current);
    setRepeat(nextMode);
    if (device) away.current.send({ do: "repeat", mode: nextMode });
  }

  const nextGuarded = () => {
    if (!onlyHost()) next();
  };
  const previousGuarded = () => {
    if (!onlyHost()) previous();
  };
  const jumpToGuarded = (at: number) => {
    if (onlyHost()) return;
    plays.current++;
    jumpTo(at);
  };
  const removeGuarded = (at: number) => {
    if (!onlyHost()) remove(at);
  };
  const moveGuarded = (from: number, to: number) => {
    if (!onlyHost()) move(from, to);
  };

  deckCallbacks.current = {
    onListened: listened,
    onSeeking: () => {
      listen.current.last = null;
    },
    onPlay: announce,
    onEnded: ended,
    onFailed: failed,
    onNext: next,
    onFinishEarly: finishEarly,
    onClearSleep: () => chooseSleep(null),
    onHandOver: (track, index) => {
      arrange(tracksRef.current, orderRef.current, index);
      stopWaiting();
      const id = ++playing.current;
      fellBack.current = false;
      retryFrom.current = 0;
      autoplay.current = true;
      pendingTime.current = 0;
      listen.current = { full: false, heard: 0, last: null, counted: false };
      setError(null);
      setFullKnown(Boolean(track.songId));
      describe(track, Boolean(track.songId));
      learn(track, id);
    },
    onFadeChange: () => syncVolumeRef.current(),
  };

  skip.current = {
    play: resume,
    pause,
    toggle,
    next: nextGuarded,
    previous: previousGuarded,
    ended,
    restore: restoreSaved,
    listened,
    failed,
    prepare: () => audioElement(),
    finish: finishEarly,
    announce,
    refill,
    sleep: () => {
      if (lost.current) pause();
      fallAsleep();
    },
  };
  keyHandlers.current = {
    toggle,
    next: nextGuarded,
    previous: previousGuarded,
    toggleShuffle,
    cycleRepeat,
    toggleQueue: () => togglePanel("queue"),
    toggleLyrics: () => togglePanel("lyrics"),
    toggleTheater: () => togglePanel("theater"),
    toggleMute: () => window.dispatchEvent(new Event("soundscape-toggle-mute")),
    stepVolume: (delta) => window.dispatchEvent(new CustomEvent("soundscape-step-volume", { detail: delta })),
    openHelp: () => setShowShortcuts(true),
  };
  actions.current = {
    play: (track) => {
      leavePartyFirst();
      play(track);
    },
    playAll: (list, first) => {
      leavePartyFirst();
      playAll(list, first);
    },
    playFrom: (list, chosen) => {
      leavePartyFirst();
      playFrom(list, chosen);
    },
    claimPlay,
    next: nextGuarded,
    previous: previousGuarded,
    toggleShuffle,
    cycleRepeat,
    playNext: (track) => enqueue(track, true),
    addToQueue: (track) => enqueue(track, false),
    remove: removeGuarded,
    jumpTo: jumpToGuarded,
    startRadio: (seed) => {
      leavePartyFirst();
      return startRadio(seed);
    },
  };

  const radioOn = radio !== null;
  const shownShuffle = followed?.state.shuffle ?? shuffle;
  const shownRepeat = followed?.state.repeat ?? repeat;
  const value = useMemo(
    () => ({ current, queue, position, shuffle: shownShuffle, repeat: shownRepeat, radio: radioOn, party, ...steady }),
    [current, queue, position, shownShuffle, shownRepeat, radioOn, party, steady],
  );
  const hasNext = position + 1 < queue.length || (repeat === "all" && queue.length > 1);
  const hasTheaterTrack = current !== null || Boolean(followed?.state.track);
  const {
    showQueue,
    setShowQueue,
    showLyrics,
    setShowLyrics,
    showDevices,
    setShowDevices,
    showTheater,
    setShowTheater,
    theaterMounted,
    theaterLyrics,
    toggleTheaterLyrics,
    showShortcuts,
    setShowShortcuts,
    togglePanel,
  } = usePlayerPanels(hasTheaterTrack, !followed && current !== null);

  const volumeControl = useVolumeControl(audioRef, full ? level : 1, fadeInRef, active);
  syncVolumeRef.current = volumeControl.syncVolume;

  return (
    <PlayerActionsContext.Provider value={steady}>
      <PlayerTrackIdContext.Provider value={current?.trackId ?? null}>
        <PlayerContext.Provider value={value}>
          {children}
          <PlayerOverlays
            username={username}
            link={link}
            party={party}
            current={current}
            queue={queue}
            order={order}
            position={position}
            full={full}
            fullKnown={fullKnown}
            shuffle={shuffle}
            repeat={repeat}
            hasNext={hasNext}
            sleep={sleep}
            followed={followed}
            here={here}
            elsewhere={elsewhere}
            away={away}
            audioRef={audioRef}
            activeAudio={activeAudio}
            remoteKeys={remoteKeys}
            tellNative={tellNative}
            steer={steer}
            error={error}
            onDismissError={() => setError(null)}
            pullHere={pullHere}
            moveMusicTo={moveMusicTo}
            setFollowing={setFollowing}
            showDevices={showDevices}
            setShowDevices={setShowDevices}
            showQueue={showQueue}
            setShowQueue={setShowQueue}
            showLyrics={showLyrics}
            setShowLyrics={setShowLyrics}
            showTheater={showTheater}
            setShowTheater={setShowTheater}
            theaterMounted={theaterMounted}
            theaterLyrics={theaterLyrics}
            toggleTheaterLyrics={toggleTheaterLyrics}
            showShortcuts={showShortcuts}
            setShowShortcuts={setShowShortcuts}
            togglePanel={togglePanel}
            onlyHost={onlyHost}
            waiting={waiting}
            onToggle={toggle}
            onShuffle={toggleShuffle}
            onPrevious={previousGuarded}
            onNext={nextGuarded}
            onRepeat={cycleRepeat}
            onJump={jumpToGuarded}
            onRemove={removeGuarded}
            onMove={moveGuarded}
            onSleep={chooseSleep}
            volumeControl={volumeControl}
          />
          <PlayerBar
            away={followed !== null}
            current={current}
            position={position}
            length={queue.length}
            full={full}
            waveformReady={fullKnown}
            error={error}
            shuffle={shuffle}
            repeat={repeat}
            hasNext={hasNext}
            showQueue={showQueue}
            volumeControl={volumeControl}
            sleep={sleep}
            onSleep={chooseSleep}
            live={audioRef}
            holder={holderRef}
            waiting={waiting}
            onToggle={toggle}
            onShuffle={toggleShuffle}
            onPrevious={previousGuarded}
            onNext={nextGuarded}
            onRepeat={cycleRepeat}
            onQueue={() => togglePanel("queue")}
            showLyrics={showLyrics}
            onLyrics={() => togglePanel("lyrics")}
            showTheater={showTheater}
            onTheater={() => togglePanel("theater")}
            showDevices={showDevices}
            elsewhere={elsewhere !== null}
            onDevices={() => togglePanel("devices")}
            canLove={username !== null}
          />
        </PlayerContext.Provider>
      </PlayerTrackIdContext.Provider>
    </PlayerActionsContext.Provider>
  );
}
