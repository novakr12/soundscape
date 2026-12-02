"use client";

import { useEffect, useRef, useState } from "react";

export type PlayerPanel = "queue" | "lyrics" | "devices" | "theater";

export function usePlayerPanels(hasTheaterTrack: boolean, theaterCanMount: boolean) {
  const [showQueue, setShowQueue] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [showTheater, setShowTheater] = useState(false);
  const [theaterMounted, setTheaterMounted] = useState(false);
  const [theaterLyrics, setTheaterLyrics] = useState(true);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const showTheaterRef = useRef(false);
  showTheaterRef.current = showTheater;

  useEffect(() => {
    if (!hasTheaterTrack) setShowTheater(false);
  }, [hasTheaterTrack]);

  useEffect(() => {
    if (showTheater && theaterCanMount) setTheaterMounted(true);
    else if (!theaterCanMount) setTheaterMounted(false);
  }, [showTheater, theaterCanMount]);

  function togglePanel(panel: PlayerPanel) {
    if (panel === "lyrics" && showTheaterRef.current) {
      setTheaterLyrics((open) => !open);
      return;
    }
    setShowQueue((open) => (panel === "queue" ? !open : false));
    setShowLyrics((open) => (panel === "lyrics" ? !open : false));
    setShowDevices((open) => (panel === "devices" ? !open : false));
    setShowTheater((open) => (panel === "theater" ? !open : false));
  }

  return {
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
    toggleTheaterLyrics: () => setTheaterLyrics((open) => !open),
    showShortcuts,
    setShowShortcuts,
    togglePanel,
  };
}
