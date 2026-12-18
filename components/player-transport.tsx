"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { BRIDGE_EVENTS, nativePort } from "@/lib/app-bridge";
import { isServo } from "@/lib/cover-canvas";
import { type Repeat, songLength } from "@/lib/play-queue";
import { DEFAULT_OPTIONS, type PlayerOptions, watchOptions } from "@/lib/player-options";
import {
  BOUNCE_PROFILES,
  barTransform,
  canTapAudio,
  glide,
  MAX_DECIBELS,
  MIN_DECIBELS,
  REST,
  SPECTRUM_BINS,
  shapeSpectrum,
  WEB_SPECTRUM_BINS,
} from "@/lib/visualizer";
import { NextIcon, PauseIcon, PlayIcon, PreviousIcon, RepeatIcon, ShuffleIcon } from "./player-icons";
import type { WaveformTrack } from "./use-waveform";
import { SeekControl } from "./waveform-seek";

const REFRESH_MS = 250;
const RUN_EVENTS = ["play", "playing", "pause", "ended", "emptied"];

function whilePlaying(audio: RefObject<HTMLAudioElement | null>, follow: () => void, events: string[]) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const arm = () => {
    const element = audio.current;
    const wanted = Boolean(element && !element.paused && !element.ended && !document.hidden);
    if (wanted && timer === undefined) timer = setInterval(follow, REFRESH_MS);
    if (!wanted && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const heard = () => {
    follow();
    arm();
  };
  heard();
  const all = [...new Set([...events, ...RUN_EVENTS])];
  for (const event of all) document.addEventListener(event, heard, true);
  document.addEventListener("visibilitychange", heard);
  return () => {
    clearInterval(timer);
    for (const event of all) document.removeEventListener(event, heard, true);
    document.removeEventListener("visibilitychange", heard);
  };
}

const PLAY_STATE_EVENTS = [
  "play",
  "pause",
  "playing",
  "ended",
  "emptied",
  "loadstart",
  "waiting",
  "stalled",
  "canplay",
  "loadeddata",
  "error",
  "timeupdate",
];

const SEEK_EVENTS = ["timeupdate", "seeking", "emptied", "loadedmetadata", "durationchange"];
const STILL_AFTER_MS = 600;

export function PlayPauseButton({
  audio,
  active = true,
}: {
  audio: RefObject<HTMLAudioElement | null>;
  active?: boolean;
}) {
  const [{ paused, loading }, setState] = useState({ paused: true, loading: false });

  useEffect(() => {
    if (!active) return;
    let last: { element: HTMLAudioElement | null; time: number; movedAt: number } = {
      element: null,
      time: -1,
      movedAt: 0,
    };
    const follow = () => {
      const element = audio.current;
      const nextPaused = element ? element.paused : true;
      let nextLoading = false;
      if (!element || element.paused || element.error) {
        last = { element, time: -1, movedAt: 0 };
      } else {
        const now = performance.now();
        if (last.element !== element) last = { element, time: element.currentTime, movedAt: 0 };
        else if (element.currentTime !== last.time) last = { element, time: element.currentTime, movedAt: now };
        const moving = now - last.movedAt < STILL_AFTER_MS;
        nextLoading = !moving && element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
      }
      setState((current) =>
        current.paused === nextPaused && current.loading === nextLoading
          ? current
          : { paused: nextPaused, loading: nextLoading },
      );
    };
    return whilePlaying(audio, follow, PLAY_STATE_EVENTS);
  }, [audio, active]);

  return (
    <button
      type="button"
      className={loading ? "player-play loading" : "player-play"}
      aria-busy={loading}
      data-player="play"
      aria-label={paused ? "Play" : "Pause"}
      title={paused ? "Play (Space)" : "Pause (Space)"}
      onClick={() => {
        const element = audio.current;
        if (!element) return;
        if (element.paused) element.play().catch(() => {});
        else element.pause();
      }}
    >
      {paused ? <PlayIcon size={22} /> : <PauseIcon size={22} />}
    </button>
  );
}

const RETAP_MS = 1000;

type Capturable = HTMLAudioElement & { captureStream?: () => MediaStream };

type Tap =
  | {
      kind: "stream";
      stream: MediaStream;
      analyser: AnalyserNode;
      track?: MediaStreamTrack;
      source?: MediaStreamAudioSourceNode;
    }
  | {
      kind: "element";
      analyser: AnalyserNode;
      source: MediaElementAudioSourceNode;
    };

let sharedContext: AudioContext | null = null;
const taps = new WeakMap<HTMLAudioElement, Tap>();
let webWatchers = 0;
let appWatchers = 0;
let routesOutput = false;

function tapFor(element: Capturable, context: AudioContext): Tap | null {
  const known = taps.get(element);
  if (known) return known;
  try {
    const analyser = context.createAnalyser();
    analyser.fftSize = WEB_SPECTRUM_BINS * 2;
    analyser.minDecibels = MIN_DECIBELS;
    analyser.maxDecibels = MAX_DECIBELS;
    if (typeof element.captureStream === "function") {
      const stream = element.captureStream();
      const tap: Tap = { kind: "stream", stream, analyser };
      taps.set(element, tap);
      return tap;
    }
    if (
      typeof context.createMediaElementSource === "function" &&
      !isServo(typeof navigator !== "undefined" ? navigator.userAgent : "")
    ) {
      const source = context.createMediaElementSource(element);
      source.connect(analyser);
      source.connect(context.destination);
      routesOutput = true;
      const tap: Tap = { kind: "element", analyser, source };
      taps.set(element, tap);
      return tap;
    }
    return null;
  } catch {
    return null;
  }
}

function followNewestTrack(tap: Extract<Tap, { kind: "stream" }>, context: AudioContext) {
  const tracks = tap.stream.getAudioTracks();
  const newest = tracks.at(-1);
  for (const old of tracks.slice(0, -1)) {
    old.stop();
    tap.stream.removeTrack(old);
  }
  if (newest === tap.track) return;
  tap.source?.disconnect();
  tap.track = newest;
  tap.source = newest ? context.createMediaStreamSource(new MediaStream([newest])) : undefined;
  tap.source?.connect(tap.analyser);
}

function watchElement(element: HTMLAudioElement, options: PlayerOptions, paint: (levels: number[]) => void) {
  sharedContext ??= new AudioContext();
  const context = sharedContext;
  const wake = () => context.resume().catch(() => {});
  webWatchers++;
  wake();
  document.addEventListener("pointerdown", wake);
  element.addEventListener("play", wake);
  const bins = new Uint8Array(WEB_SPECTRUM_BINS);
  let tap: Tap | null = null;
  let triedAt = Number.NEGATIVE_INFINITY;
  let levels: number[] = [];
  let last = 0;
  let frame = requestAnimationFrame(function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < 25) return;
    last = now;
    if (!tap) {
      if (now - triedAt < RETAP_MS) return;
      triedAt = now;
      tap = tapFor(element, context);
      if (!tap) return;
      tap.analyser.smoothingTimeConstant = BOUNCE_PROFILES[options.visualizerBounce].smoothing;
    }
    if (tap.kind === "stream") followNewestTrack(tap, context);
    tap.analyser.getByteFrequencyData(bins);
    levels = shapeSpectrum(bins, levels, options.visualizerBars, options.visualizerBounce);
    paint(levels);
  });
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", wake);
    element.removeEventListener("play", wake);
    webWatchers = Math.max(0, webWatchers - 1);
    if (webWatchers === 0 && !routesOutput) context.suspend().catch(() => {});
  };
}

function watchApp(options: PlayerOptions, paint: (levels: number[]) => void) {
  let levels: number[] = [];
  const onLevels = (event: Event) => {
    const sent = (event as CustomEvent<unknown>).detail;
    paint(Array.isArray(sent) ? sent : []);
  };
  const onBins = (event: Event) => {
    const sent = (event as CustomEvent<unknown>).detail;
    if (!Array.isArray(sent) || (sent.length !== SPECTRUM_BINS && sent.length !== WEB_SPECTRUM_BINS)) return;
    levels = shapeSpectrum(sent, levels, options.visualizerBars, options.visualizerBounce);
    paint(levels);
  };
  const port = nativePort(window);
  const ask = (on: boolean) => {
    try {
      port?.postMessage(JSON.stringify({ do: "visualizer", on }));
    } catch {}
  };
  window.addEventListener(BRIDGE_EVENTS.spectrum, onLevels);
  window.addEventListener(BRIDGE_EVENTS.spectrumBins, onBins);
  appWatchers++;
  if (appWatchers === 1) ask(true);
  return () => {
    window.removeEventListener(BRIDGE_EVENTS.spectrum, onLevels);
    window.removeEventListener(BRIDGE_EVENTS.spectrumBins, onBins);
    appWatchers = Math.max(0, appWatchers - 1);
    if (appWatchers === 0) ask(false);
  };
}

export function PlayerVisualizer({
  audio,
  playing = false,
  className,
  dotLift = 14,
  paused = false,
}: {
  audio?: RefObject<HTMLAudioElement | null>;
  playing?: boolean;
  className?: string;
  dotLift?: number;
  paused?: boolean;
}) {
  const [options, setOptions] = useState<PlayerOptions>(DEFAULT_OPTIONS);
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const [readable, setReadable] = useState(false);
  const [still, setStill] = useState(false);
  const holder = useRef<HTMLSpanElement>(null);

  useEffect(() => watchOptions(setOptions), []);
  useEffect(() => setReadable(!audio || canTapAudio()), [audio]);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setStill(reduced.matches);
    update();
    reduced.addEventListener("change", update);
    return () => reduced.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!audio) return;
    const follow = () => {
      const now = audio.current;
      setElement(now && !now.paused && !now.ended && !now.error && !document.hidden ? now : null);
    };
    return whilePlaying(audio, follow, PLAY_STATE_EVENTS);
  }, [audio]);

  const shown = readable && options.visualizer;
  const active = !paused && (audio ? element !== null : playing);

  useEffect(() => {
    if (!shown || !active || still) return;
    const bars = [...(holder.current?.children ?? [])] as HTMLElement[];
    const shownLevels = bars.map(() => REST);
    let target: number[] = [];
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      const moving = glide(shownLevels, target, last ? Math.min(now - last, 100) : 16, options.visualizerBounce);
      bars.forEach((bar, at) => {
        bar.style.transform = barTransform(options.visualizerStyle, shownLevels[at], dotLift);
      });
      last = now;
      frame = moving ? requestAnimationFrame(draw) : 0;
      if (!moving) last = 0;
    };
    const paint = (levels: number[]) => {
      target = levels;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const stop = element ? watchElement(element, options, paint) : watchApp(options, paint);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      for (const bar of bars) bar.style.transform = "";
    };
  }, [shown, active, still, element, options, dotLift]);

  if (!shown) return null;
  return (
    <span
      ref={holder}
      className={className ? `player-visualizer ${className}` : "player-visualizer"}
      data-playing={active || undefined}
      data-style={options.visualizerStyle}
      aria-hidden="true"
    >
      {Array.from({ length: options.visualizerBars }, (_, index) => (
        <span key={index} className="visualizer-bar" />
      ))}
    </span>
  );
}

export function SeekBar({
  audio,
  known,
  track,
  preview = false,
  active = true,
  waveformReady = true,
}: {
  audio: RefObject<HTMLAudioElement | null>;
  known?: number;
  track?: WaveformTrack | null;
  preview?: boolean;
  active?: boolean;
  waveformReady?: boolean;
}) {
  const [{ time, rawLength }, setState] = useState({ time: 0, rawLength: 0 });

  useEffect(() => {
    if (!active) return;
    const follow = () => {
      const element = audio.current;
      const nextTime = element ? element.currentTime : 0;
      const nextRawLength = element && Number.isFinite(element.duration) ? element.duration : 0;
      setState((current) =>
        current.time === nextTime && current.rawLength === nextRawLength
          ? current
          : { time: nextTime, rawLength: nextRawLength },
      );
    };
    return whilePlaying(audio, follow, SEEK_EVENTS);
  }, [audio, active]);

  const length = songLength(rawLength, known) || 0;
  const at = length > 0 ? Math.min(time, length) : time;
  return (
    <SeekControl
      at={at}
      length={length}
      label="Seek"
      track={track ? { trackId: track.trackId, songId: track.songId, preview } : null}
      active={active}
      waveformReady={waveformReady}
      onSeek={(value) => {
        if (audio.current) audio.current.currentTime = value;
      }}
    />
  );
}

export const REPEAT_LABELS: Record<Repeat, string> = {
  off: "Repeat is off",
  all: "Repeating the queue",
  one: "Repeating this song",
};

export function TransportButtons({
  shuffle,
  repeat,
  onShuffle,
  onPrevious,
  onNext,
  onRepeat,
  play,
  device,
  tagged = false,
  previousDisabled = false,
  nextDisabled = false,
}: {
  shuffle: boolean | null;
  repeat: Repeat | null;
  onShuffle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onRepeat: () => void;
  play: ReactNode;
  device?: string;
  tagged?: boolean;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
}) {
  const on = device ? ` on ${device}` : "";
  const hook = (name: string) => (tagged ? name : undefined);
  return (
    <div className="player-skip">
      {shuffle !== null && (
        <button
          type="button"
          className="icon-button player-toggle"
          data-player={hook("shuffle")}
          aria-label={`Shuffle${on}`}
          aria-pressed={shuffle}
          title={shuffle ? "Shuffle is on (S)" : "Shuffle is off (S)"}
          onClick={onShuffle}
        >
          <ShuffleIcon size={18} />
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        data-player={hook("previous")}
        aria-label={`Previous song${on}`}
        title="Previous song (Shift+←)"
        disabled={previousDisabled}
        onClick={onPrevious}
      >
        <PreviousIcon />
      </button>
      {play}
      <button
        type="button"
        className="icon-button"
        data-player={hook("next")}
        aria-label={`Next song${on}`}
        title="Next song (Shift+→)"
        disabled={nextDisabled}
        onClick={onNext}
      >
        <NextIcon />
      </button>
      {repeat !== null && (
        <button
          type="button"
          className="icon-button player-toggle"
          data-player={hook("repeat")}
          data-repeat={repeat}
          aria-label={device ? `Repeat${on}: ${repeat}` : REPEAT_LABELS[repeat]}
          aria-pressed={repeat !== "off"}
          title={`${REPEAT_LABELS[repeat]} (R)`}
          onClick={onRepeat}
        >
          <RepeatIcon size={18} one={repeat === "one"} />
        </button>
      )}
    </div>
  );
}
