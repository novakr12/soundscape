"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Repeat } from "@/lib/play-queue";
import { savedPlayMode, savePlayMode } from "./use-saved-queue";

export function usePlayMode() {
  const [shuffle, setShuffleShown] = useState(false);
  const [repeat, setRepeatShown] = useState<Repeat>("off");
  const shuffleRef = useRef(false);
  const repeatRef = useRef<Repeat>("off");

  useEffect(() => {
    const saved = savedPlayMode();
    shuffleRef.current = saved.shuffle;
    setShuffleShown(saved.shuffle);
    repeatRef.current = saved.repeat;
    setRepeatShown(saved.repeat);
  }, []);

  const setShuffle = useCallback((on: boolean) => {
    shuffleRef.current = on;
    setShuffleShown(on);
    savePlayMode(on, repeatRef.current);
  }, []);

  const setRepeat = useCallback((mode: Repeat) => {
    repeatRef.current = mode;
    setRepeatShown(mode);
    savePlayMode(shuffleRef.current, mode);
  }, []);

  return { shuffle, repeat, shuffleRef, repeatRef, setShuffle, setRepeat };
}
