"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type Repeat, trimPlayed } from "@/lib/play-queue";
import { type PlayerTrack, radioExclusions } from "@/lib/player-tracks";
import type { RadioSeed } from "@/lib/radio";
import { radioBatch } from "./player-requests";

const RADIO_REFILL_AT = 3;
const RADIO_REMEMBERS = 500;
const RADIO_RETRY_MS = 20_000;

export function useRadio({
  tracksRef,
  orderRef,
  positionRef,
  position,
  orderLength,
  queue,
  repeat,
  autoplayOption,
  hasAwayDevice,
  partyGuest,
  playAll,
  onResetShuffle,
  arrange,
  onRefillErrorSchedule,
}: {
  tracksRef: RefObject<PlayerTrack[]>;
  orderRef: RefObject<number[]>;
  positionRef: RefObject<number>;
  position: number;
  orderLength: number;
  queue: PlayerTrack[];
  repeat: Repeat;
  autoplayOption: boolean;
  hasAwayDevice: boolean;
  partyGuest: boolean;
  playAll: (list: PlayerTrack[], first?: number) => void;
  onResetShuffle: () => void;
  arrange: (nextTracks: PlayerTrack[], nextOrder: number[], index: number) => void;
  onRefillErrorSchedule: () => (seed: RadioSeed) => void;
}) {
  const [radio, setRadio] = useState<RadioSeed | null>(null);
  const radioLoading = useRef(false);
  const gaveUpOn = useRef<string | null>(null);
  const radioNow = useRef<RadioSeed | null>(null);
  const radioHistoryRef = useRef<Array<{ trackId: string; songId?: string }>>([]);
  const radioRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refillGen = useRef(0);
  const refillRef = useRef<(seed: RadioSeed) => void>(() => {});
  radioNow.current = radio;

  const clearRadioRetry = useCallback(() => {
    if (radioRetryTimer.current) {
      clearTimeout(radioRetryTimer.current);
      radioRetryTimer.current = null;
    }
  }, []);

  const stopRadio = useCallback(() => {
    refillGen.current += 1;
    radioLoading.current = false;
    clearRadioRetry();
    radioHistoryRef.current = [];
    setRadio(null);
  }, [clearRadioRetry]);

  async function startRadio(seed: RadioSeed) {
    const gen = ++refillGen.current;
    try {
      const songs = await radioBatch(seed, []);
      if (refillGen.current !== gen) return null;
      radioLoading.current = false;
      if (songs.length === 0) return "None of these songs are in your Navidrome yet.";
      clearRadioRetry();
      gaveUpOn.current = null;
      onResetShuffle();
      playAll(songs);
      setRadio(seed);
      return null;
    } catch (problem) {
      if (refillGen.current !== gen) return null;
      radioLoading.current = false;
      return problem instanceof Error ? problem.message : "The radio couldn't start";
    }
  }

  async function moreRadio(seed: RadioSeed) {
    const queued = [...radioHistoryRef.current, ...tracksRef.current].slice(-RADIO_REMEMBERS);
    const { exclude, skipTracks } = radioExclusions(queued);
    const songs = await radioBatch(seed, exclude, { continuing: true, skipTracks });
    if (songs.length > 0) return songs;
    const now = tracksRef.current[orderRef.current[positionRef.current]];
    if (!now) return songs;
    return radioBatch({ trackId: now.trackId }, exclude, {
      artist: now.artist,
      title: now.title,
      continuing: true,
      skipTracks,
    });
  }

  function refill(seed: RadioSeed) {
    const gen = ++refillGen.current;
    clearRadioRetry();
    radioLoading.current = true;
    moreRadio(seed)
      .then((songs) => {
        if (refillGen.current !== gen || radioNow.current !== seed) return;
        if (songs.length === 0) {
          gaveUpOn.current = tracksRef.current[orderRef.current[positionRef.current]]?.trackId ?? null;
          return stopRadio();
        }
        gaveUpOn.current = null;
        const from = tracksRef.current.length;
        const trimmed = trimPlayed(
          [...tracksRef.current, ...songs],
          [...orderRef.current, ...songs.map((_, i) => from + i)],
          positionRef.current,
        );
        if (trimmed.dropped.length > 0) {
          radioHistoryRef.current = [
            ...radioHistoryRef.current,
            ...trimmed.dropped.map(({ trackId, songId }) => ({ trackId, ...(songId ? { songId } : {}) })),
          ].slice(-RADIO_REMEMBERS);
        }
        arrange(trimmed.tracks, trimmed.order, trimmed.position);
      })
      .catch(() => {
        if (refillGen.current !== gen || radioNow.current !== seed) return;
        clearRadioRetry();
        radioRetryTimer.current = setTimeout(() => {
          radioRetryTimer.current = null;
          if (refillGen.current === gen && radioNow.current === seed && !radioLoading.current) {
            onRefillErrorSchedule()(seed);
          }
        }, RADIO_RETRY_MS);
      })
      .finally(() => {
        if (refillGen.current === gen) radioLoading.current = false;
      });
  }
  refillRef.current = refill;

  // The host picks the songs at a party: one of our own would make the server take us out of it.
  useEffect(() => {
    if (partyGuest) stopRadio();
  }, [partyGuest, stopRadio]);

  useEffect(() => {
    if (
      hasAwayDevice ||
      partyGuest ||
      radioLoading.current ||
      radioRetryTimer.current !== null ||
      orderLength - position > RADIO_REFILL_AT
    ) {
      return;
    }
    if (radio) {
      refillRef.current(radio);
      return;
    }
    const last = queue[position];
    if (autoplayOption && last && repeat === "off" && gaveUpOn.current !== last.trackId) {
      setRadio({ trackId: last.trackId });
    }
  }, [hasAwayDevice, partyGuest, orderLength, position, radio, queue, autoplayOption, repeat]);

  useEffect(() => clearRadioRetry, [clearRadioRetry]);

  return { radio, stopRadio, startRadio, refill };
}
