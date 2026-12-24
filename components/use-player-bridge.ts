"use client";

import { type RefObject, useEffect } from "react";
import {
  BRIDGE_VERSION,
  bridgeTracks,
  closeTopOverlay,
  nativePort,
  readCommand,
  remoteBridgeState,
  remoteCommand,
  savedVolume,
  wantsRemote,
} from "@/lib/app-bridge";
import type { Device, DeviceCommand } from "@/lib/devices";
import { type Repeat, seekTarget, songLength } from "@/lib/play-queue";
import type { PlayerOptions } from "@/lib/player-options";
import type { PlayerTrack } from "@/lib/player-tracks";

type BridgeRefs = {
  away: RefObject<{ device: Device | null; offset: number; send: (command: DeviceCommand) => void }>;
  audioRef: RefObject<HTMLAudioElement | null>;
  tracksRef: RefObject<PlayerTrack[]>;
  orderRef: RefObject<number[]>;
  positionRef: RefObject<number>;
  repeatRef: RefObject<Repeat>;
  optionsRef: RefObject<PlayerOptions>;
  skip: RefObject<{ play: () => void; pause: () => void; toggle: () => void; next: () => void; previous: () => void }>;
};

export function usePlayerBridge({
  away,
  audioRef,
  tracksRef,
  orderRef,
  positionRef,
  repeatRef,
  optionsRef,
  skip,
}: BridgeRefs) {
  useEffect(() => {
    window.soundscapePlayer = {
      version: BRIDGE_VERSION,
      get native() {
        return nativePort(window) !== null;
      },
      state: () => {
        const elsewhere = away.current.device;
        if (elsewhere && wantsRemote(window)) return remoteBridgeState(elsewhere, Date.now() + away.current.offset);
        const audio = audioRef.current;
        const order = orderRef.current;
        const inPlayOrder = order.map((index) => tracksRef.current[index]).filter(Boolean);
        if (!audio || inPlayOrder.length === 0) return null;
        const known = inPlayOrder[positionRef.current]?.duration;
        const length = songLength(audio.duration, known);
        return {
          tracks: bridgeTracks(inPlayOrder, optionsRef.current.levelling),
          position: positionRef.current,
          time: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
          duration: Number.isFinite(length) ? length : null,
          playing: Boolean(audio.currentSrc) && !audio.paused && !audio.ended,
          volume: savedVolume(localStorage.getItem("soundscape-volume")),
          repeat: repeatRef.current,
        };
      },
      command: (name: unknown, value?: unknown) => {
        const command = readCommand(name);
        const elsewhere = away.current.device;
        if (command && elsewhere && wantsRemote(window)) {
          const sent = remoteCommand(command, value, elsewhere.state.playing);
          if (sent) away.current.send(sent);
          return sent !== null;
        }
        const audio = audioRef.current;
        if (!command || !audio) return false;
        if (command === "play") skip.current.play();
        else if (command === "pause") skip.current.pause();
        else if (command === "toggle") skip.current.toggle();
        else if (command === "next") skip.current.next();
        else if (command === "previous") skip.current.previous();
        else if (typeof value === "number" && Number.isFinite(value)) {
          const known = tracksRef.current[orderRef.current[positionRef.current]]?.duration;
          audio.currentTime = seekTarget(0, value, songLength(audio.duration, known));
        } else return false;
        return true;
      },
      closeOverlay: () => {
        if (closeTopOverlay()) return true;
        const dialogs = document.querySelectorAll("dialog[open]");
        const top = dialogs[dialogs.length - 1] as HTMLDialogElement | undefined;
        if (top) {
          top.close();
          return true;
        }
        return false;
      },
    };
    return () => {
      delete window.soundscapePlayer;
    };
  }, [away, audioRef, tracksRef, orderRef, positionRef, repeatRef, optionsRef, skip]);
}
