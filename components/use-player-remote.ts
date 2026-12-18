"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { type HandBack, savedVolume } from "@/lib/app-bridge";
import type { Device, DeviceCommand, DeviceState } from "@/lib/devices";
import { handedWindow, handOffQueue, localDeviceState } from "@/lib/local-device";
import { type Repeat, seekTarget, songLength } from "@/lib/play-queue";
import { idleState, type PlayerTrack } from "@/lib/player-tracks";
import { type LocalPlayer, useDeviceLink } from "./devices";
import type { Sleep } from "./sleep-timer";
import { useNativePort } from "./use-native-port";

export type UsePlayerRemoteParams = {
  username: string | null;
  audioRef: RefObject<HTMLAudioElement | null>;
  tracksRef: RefObject<PlayerTrack[]>;
  orderRef: RefObject<number[]>;
  positionRef: RefObject<number>;
  pendingTime: RefObject<number>;
  blocked: RefObject<boolean>;
  shuffleRef: RefObject<boolean>;
  repeatRef: RefObject<Repeat>;
  sleepRef: RefObject<Sleep>;
  queueShape: string;
  bridge: RefObject<(back: HandBack) => boolean>;
  arrange: (tracks: PlayerTrack[], order: number[], position: number) => void;
  start: (track: PlayerTrack, play?: boolean, at?: number) => void;
  stopRadio: () => void;
  queueHere: (track: PlayerTrack, next: boolean) => void;
  applyLocalShuffle: (on: boolean) => void;
  setRepeat: (mode: Repeat) => void;
  chooseSleep: (next: Sleep) => void;
  jumpTo: (at: number) => void;
  remove: (at: number) => void;
  move: (from: number, to: number) => void;
  next: () => void;
  previous: () => void;
  currentTrack: () => PlayerTrack | null;
  noteBlocked: (error: unknown) => void;
  quietly: (back: HandBack) => void;
};

export function usePlayerRemote(params: UsePlayerRemoteParams) {
  const {
    username,
    audioRef,
    tracksRef,
    orderRef,
    positionRef,
    pendingTime,
    blocked,
    shuffleRef,
    repeatRef,
    sleepRef,
    queueShape,
    bridge,
    arrange,
    start,
    stopRadio,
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
    noteBlocked,
    quietly,
  } = params;

  const local = useRef<LocalPlayer>({ state: () => idleState(), obey: () => {} });
  const link = useDeviceLink(local, username);
  const [following, setFollowing] = useState<string | null>(null);
  const { native, nativeRef, port, tellNative } = useNativePort(() => setFollowing(null));
  const followed = following ? (link.devices.find((device) => device.id === following) ?? native) : native;
  const here = followed !== null && native !== null && followed.id === native.id;
  const away = useRef<{ device: Device | null; offset: number; send: (command: DeviceCommand) => void }>({
    device: null,
    offset: 0,
    send: () => {},
  });

  function sendTo(device: Device, command: DeviceCommand): Promise<string | null> {
    const nativePlayer = nativeRef.current;
    if (port.current && nativePlayer && device.id === nativePlayer.id) {
      if (command.do === "volume") {
        try {
          localStorage.setItem("soundscape-volume", JSON.stringify({ volume: command.volume, muted: false }));
        } catch {}
        window.dispatchEvent(new CustomEvent("soundscape-set-volume", { detail: command.volume }));
      }
      return Promise.resolve(tellNative(command) ? null : "The phone's player can't be reached.");
    }
    return link.send(device.id, command);
  }

  away.current = {
    device: followed,
    offset: here ? 0 : link.offset,
    send: (command) => {
      if (followed) sendTo(followed, command);
    },
  };

  const reportLater = useRef(link.report);
  reportLater.current = link.report;
  useEffect(() => {
    if (queueShape) reportLater.current();
  }, [queueShape]);

  const nativeId = native?.id ?? null;

  function begin(list: PlayerTrack[], listOrder: number[], index: number) {
    const target = away.current.device;
    if (!target) {
      arrange(list, listOrder, index);
      start(list[listOrder[index]]);
      return;
    }
    sendTo(target, {
      do: "take",
      ...handedWindow(
        listOrder.map((at) => list[at]),
        index,
      ),
      time: 0,
      playing: true,
    }).then((failure) => {
      if (!failure) return;
      setFollowing(null);
      arrange(list, listOrder, index);
      start(list[listOrder[index]]);
    });
  }

  bridge.current = (back) => {
    if (back.tracks) {
      stopRadio();
      arrange(
        back.tracks,
        back.tracks.map((_, index) => index),
        back.position,
      );
      start(back.tracks[back.position], back.playing, back.time);
      quietly(back);
      return true;
    }
    const order = orderRef.current;
    const track = tracksRef.current[order[back.position]];
    if (!track) return false;
    arrange(tracksRef.current, order, back.position);
    start(track, back.playing, back.time);
    quietly(back);
    return true;
  };

  function deviceState(): DeviceState {
    return localDeviceState({
      audio: audioRef.current,
      tracks: tracksRef.current,
      order: orderRef.current,
      position: positionRef.current,
      pendingTime: pendingTime.current,
      blocked: blocked.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
      sleep: sleepRef.current,
      volume: savedVolume(localStorage.getItem("soundscape-volume")),
      now: Date.now(),
    });
  }

  async function moveMusicTo(to: string) {
    if (port.current) {
      if (!nativeRef.current?.state.track) return "Nothing is playing here to send.";
      if (!tellNative({ do: "send", to })) return "The phone's player can't be reached.";
      setFollowing(to);
      return null;
    }
    const handed = handOffQueue(
      { tracks: tracksRef.current, order: orderRef.current, position: positionRef.current },
      pendingTime.current || audioRef.current?.currentTime || 0,
    );
    if (!handed) return "Nothing is playing here to send.";
    const failure = await link.send(to, { do: "take", ...handed });
    if (!failure) {
      audioRef.current?.pause();
      setFollowing(to);
    }
    return failure;
  }

  function obey(command: DeviceCommand) {
    if (port.current && tellNative(command)) return;
    const audio = audioRef.current;
    if (command.do === "take") {
      stopRadio();
      const nextOrder = command.tracks.map((_, index) => index);
      arrange(command.tracks, nextOrder, command.position);
      start(command.tracks[command.position], command.playing, command.time);
      return;
    }
    if (command.do === "send") {
      moveMusicTo(command.to);
      return;
    }
    if (command.do === "enqueue") {
      queueHere(command.track, command.next);
      return;
    }
    if (command.do === "shuffle") {
      if (shuffleRef.current !== command.on) applyLocalShuffle(command.on);
      return;
    }
    if (command.do === "repeat") {
      setRepeat(command.mode);
      return;
    }
    if (command.do === "sleep") {
      if (command.kind === "off") chooseSleep(null);
      else if (command.kind === "song") chooseSleep({ kind: "song" });
      else if (command.kind === "time") chooseSleep({ kind: "time", until: Date.now() + command.seconds * 1000 });
      return;
    }
    if (command.do === "jump") {
      jumpTo(positionRef.current + command.ahead);
      return;
    }
    if (command.do === "remove") {
      remove(positionRef.current + command.ahead);
      return;
    }
    if (command.do === "move") {
      move(positionRef.current + command.from, positionRef.current + command.to);
      return;
    }
    if (command.do === "volume") {
      window.dispatchEvent(new CustomEvent("soundscape-set-volume", { detail: command.volume }));
      return;
    }
    if (!audio?.currentSrc) {
      const track = currentTrack();
      if ((command.do === "play" || command.do === "toggle") && track) start(track, true, pendingTime.current);
      return;
    }
    if (command.do === "play") audio.play().catch(noteBlocked);
    else if (command.do === "pause") audio.pause();
    else if (command.do === "toggle") {
      if (audio.paused) audio.play().catch(noteBlocked);
      else audio.pause();
    } else if (command.do === "next") next();
    else if (command.do === "previous") previous();
    else if (command.do === "seek") {
      const known = currentTrack()?.duration;
      audio.currentTime = seekTarget(0, command.time, songLength(audio.duration, known));
    }
  }

  local.current = { state: deviceState, obey };

  function pullHere(from: string) {
    if (link.me) link.send(from, { do: "send", to: link.me.id });
    if (port.current) setFollowing(null);
  }

  const elsewhere = link.devices.find((device) => device.state.playing) ?? null;

  return {
    link,
    native,
    nativeId,
    nativeRef,
    port,
    tellNative,
    following,
    setFollowing,
    followed,
    here,
    away,
    sendTo,
    begin,
    moveMusicTo,
    pullHere,
    elsewhere,
  };
}
