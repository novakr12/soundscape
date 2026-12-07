"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { PlayerTrack } from "@/lib/player-tracks";

export function usePlayQueue() {
  const [tracks, setTracks] = useState<PlayerTrack[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [position, setPosition] = useState(0);
  const tracksRef = useRef<PlayerTrack[]>([]);
  const orderRef = useRef<number[]>([]);
  const positionRef = useRef(0);
  const queue = useMemo(() => order.map((index) => tracks[index]), [order, tracks]);

  const arrange = useCallback((nextTracks: PlayerTrack[], nextOrder: number[], index: number) => {
    tracksRef.current = nextTracks;
    orderRef.current = nextOrder;
    positionRef.current = index;
    setTracks(nextTracks);
    setOrder(nextOrder);
    setPosition(index);
  }, []);

  const replaceTracks = useCallback((nextTracks: PlayerTrack[]) => {
    tracksRef.current = nextTracks;
    setTracks(nextTracks);
  }, []);

  const currentTrack = useCallback(() => tracksRef.current[orderRef.current[positionRef.current]] ?? null, []);

  return {
    tracks,
    order,
    position,
    queue,
    current: queue[position] ?? null,
    tracksRef,
    orderRef,
    positionRef,
    arrange,
    replaceTracks,
    currentTrack,
  };
}
