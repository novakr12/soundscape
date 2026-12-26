"use client";

import { useCallback, useMemo, useRef } from "react";
import type { PlayerTrack } from "@/lib/player-tracks";
import type { RadioSeed } from "@/lib/radio";
import type { AudioDeckCallbacks } from "./use-audio-deck";

export type Actions = {
  play: (track: PlayerTrack) => void;
  playAll: (tracks: PlayerTrack[], start?: number) => void;
  playFrom: (tracks: PlayerTrack[], chosen: number) => void;
  claimPlay: () => () => boolean;
  next: () => void;
  previous: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  playNext: (track: PlayerTrack | PlayerTrack[]) => void;
  addToQueue: (track: PlayerTrack | PlayerTrack[]) => void;
  remove: (position: number) => void;
  jumpTo: (position: number) => void;
  startRadio: (seed: RadioSeed) => Promise<string | null>;
};

export type SkipHandlers = {
  play: () => void;
  pause: () => void;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  ended: () => void;
  restore: () => void;
  listened: () => void;
  failed: () => void;
  prepare: () => void;
  finish: (id: number) => void;
  announce: () => void;
  refill: (seed: RadioSeed) => void;
  sleep: () => void;
};

export function createDefaultActions(): Actions {
  return {
    play: () => {},
    playAll: () => {},
    playFrom: () => {},
    claimPlay: () => () => false,
    next: () => {},
    previous: () => {},
    toggleShuffle: () => {},
    cycleRepeat: () => {},
    playNext: () => {},
    addToQueue: () => {},
    remove: () => {},
    jumpTo: () => {},
    startRadio: () => Promise.resolve(null),
  };
}

export function createDefaultSkipHandlers(): SkipHandlers {
  return {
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
    finish: () => {},
    announce: () => {},
    refill: () => {},
    sleep: () => {},
  };
}

export function createDefaultDeckCallbacks(): AudioDeckCallbacks {
  return {
    onListened: () => {},
    onSeeking: () => {},
    onPlay: () => {},
    onEnded: () => {},
    onFailed: () => {},
    onNext: () => {},
    onFinishEarly: () => {},
    onClearSleep: () => {},
    onHandOver: () => {},
    onFadeChange: () => {},
  };
}

export function createPlayerActionsProxy(target: { current: Actions }): Actions {
  const fallback = createDefaultActions();
  const live = (): Actions => target.current ?? fallback;
  return {
    play: (track) => live().play(track),
    playAll: (list, start) => live().playAll(list, start),
    playFrom: (list, chosen) => live().playFrom(list, chosen),
    claimPlay: () => live().claimPlay(),
    next: () => live().next(),
    previous: () => live().previous(),
    toggleShuffle: () => live().toggleShuffle(),
    cycleRepeat: () => live().cycleRepeat(),
    playNext: (track) => live().playNext(track),
    addToQueue: (track) => live().addToQueue(track),
    remove: (at) => live().remove(at),
    jumpTo: (at) => live().jumpTo(at),
    startRadio: (seed) => live().startRadio(seed),
  };
}

export function usePlayerController() {
  const skip = useRef<SkipHandlers>(createDefaultSkipHandlers());
  const deckCallbacks = useRef<AudioDeckCallbacks>(createDefaultDeckCallbacks());
  const actionsRef = useRef<Actions>(createDefaultActions());
  const stopRadioRef = useRef<() => void>(() => {});
  const syncVolumeRef = useRef<() => void>(() => {});
  const steady = useMemo<Actions>(() => createPlayerActionsProxy(actionsRef), []);

  const bindActions = (actions: Actions) => {
    actionsRef.current = actions;
  };
  const bindSkip = (handlers: SkipHandlers) => {
    skip.current = handlers;
  };
  const bindDeckCallbacks = (callbacks: AudioDeckCallbacks) => {
    deckCallbacks.current = callbacks;
  };

  const triggerSleep = useCallback(() => skip.current.sleep(), []);
  const triggerRestore = useCallback(() => skip.current.restore(), []);

  return {
    skip,
    deckCallbacks,
    actionsRef,
    steady,
    stopRadioRef,
    syncVolumeRef,
    bindActions,
    bindSkip,
    bindDeckCallbacks,
    triggerSleep,
    triggerRestore,
  };
}
