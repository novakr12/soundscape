"use client";

import { useEffect, useState } from "react";
import {
  extractPeaks,
  MAX_WAVEFORM_AUDIO_BYTES,
  MAX_WAVEFORM_PREVIEW_BYTES,
  readPeaks,
  WAVEFORM_BARS,
} from "@/lib/waveform";

export type WaveformTrack = {
  trackId: string;
  songId?: string | null;
  preview?: boolean;
};

export type WaveformState = {
  peaks: number[] | null;
  status: "idle" | "loading" | "ready" | "unavailable";
};

const MAX_PEAK_CACHE = 100;
const DECODE_DELAY_MS = 180;

const peakCache = new Map<string, number[] | null>();
const inFlight = new Map<string, { promise: Promise<number[] | null>; refs: number; abort: AbortController }>();

let decoderContext: BaseAudioContext | null | undefined;

function rememberPeaks(key: string, peaks: number[] | null) {
  if (peakCache.has(key)) peakCache.delete(key);
  else if (peakCache.size >= MAX_PEAK_CACHE) {
    const oldest = peakCache.keys().next().value;
    if (oldest !== undefined) peakCache.delete(oldest);
  }
  peakCache.set(key, peaks);
}

function getDecoderContext(): BaseAudioContext | null {
  if (decoderContext !== undefined) return decoderContext;
  try {
    if (typeof OfflineAudioContext !== "undefined") {
      decoderContext = new OfflineAudioContext(1, 1, 44100);
      return decoderContext;
    }
  } catch {}
  try {
    if (typeof AudioContext !== "undefined") {
      const ctx = new AudioContext();
      ctx.suspend().catch(() => {});
      decoderContext = ctx;
      return decoderContext;
    }
  } catch {}
  decoderContext = null;
  return null;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(!signal.aborted);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function readLimitedBuffer(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<ArrayBuffer | null> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength <= maxBytes ? buffer : null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
      total += value.byteLength;
    }
    if (signal.aborted) return null;
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function cacheResult(key: string, trackId: string, kind: unknown, peaks: number[] | null) {
  rememberPeaks(key, peaks);
  if (kind === "preview") rememberPeaks(`${trackId}||preview`, peaks);
}

async function loadPeaks(
  trackId: string,
  songId: string,
  preview: boolean,
  key: string,
  signal: AbortSignal,
): Promise<number[] | null> {
  const params = new URLSearchParams({ trackId });
  if (songId) params.set("songId", songId);
  if (preview) params.set("mode", "preview");

  try {
    const response = await fetch(`/api/waveform?${params}`, { signal });
    if (signal.aborted) return null;
    if (!response.ok) return null;
    const data = (await response.json()) as { peaks?: unknown; kind?: unknown };
    if (signal.aborted) return null;

    const cached = readPeaks(data.peaks);
    if (cached) {
      cacheResult(key, trackId, data.kind, cached);
      return cached;
    }
    if (data.kind !== "full" && data.kind !== "preview") {
      rememberPeaks(key, null);
      return null;
    }

    const ctx = getDecoderContext();
    if (!ctx) {
      cacheResult(key, trackId, data.kind, null);
      return null;
    }

    if (!(await abortableDelay(DECODE_DELAY_MS, signal))) return null;

    const audioResponse = await fetch(`/api/waveform/audio?${params}`, { signal });
    if (signal.aborted) return null;
    if (!audioResponse.ok) {
      cacheResult(key, trackId, data.kind, null);
      return null;
    }

    const maxBytes = data.kind === "preview" ? MAX_WAVEFORM_PREVIEW_BYTES : MAX_WAVEFORM_AUDIO_BYTES;
    const buffer = await readLimitedBuffer(audioResponse, maxBytes, signal);
    if (signal.aborted) return null;
    if (!buffer) {
      cacheResult(key, trackId, data.kind, null);
      return null;
    }

    const decoded = await ctx.decodeAudioData(buffer);
    if (signal.aborted) return null;

    const channelCount = Math.min(2, decoded.numberOfChannels);
    const channels = Array.from({ length: channelCount }, (_, index) => decoded.getChannelData(index));
    const peaks = extractPeaks(channels, WAVEFORM_BARS);
    if (peaks.length !== WAVEFORM_BARS) {
      cacheResult(key, trackId, data.kind, null);
      return null;
    }

    cacheResult(key, trackId, data.kind, peaks);
    fetch("/api/waveform", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        trackId,
        ...(songId ? { songId } : {}),
        ...(preview ? { mode: "preview" } : {}),
        peaks,
      }),
    }).catch(() => {});
    return peaks;
  } catch {
    if (!signal.aborted) rememberPeaks(key, null);
    return null;
  }
}

export function useWaveform(track: WaveformTrack | null | undefined, enabled: boolean): WaveformState {
  const trackId = track?.trackId ?? "";
  const songId = track?.songId ?? "";
  const preview = Boolean(track?.preview);
  const key = trackId ? `${trackId}|${songId}|${preview ? "preview" : "auto"}` : "";

  const [resolved, setResolved] = useState<{ key: string; peaks: number[] | null } | null>(null);

  useEffect(() => {
    if (!enabled || !key || peakCache.has(key)) return;

    let entry = inFlight.get(key);
    if (!entry) {
      const abort = new AbortController();
      const promise = loadPeaks(trackId, songId, preview, key, abort.signal).finally(() => {
        const current = inFlight.get(key);
        if (current?.promise === promise) inFlight.delete(key);
      });
      entry = { promise, refs: 0, abort };
      inFlight.set(key, entry);
    }
    entry.refs++;

    let active = true;
    entry.promise.then((peaks) => {
      if (active) setResolved({ key, peaks });
    });

    return () => {
      active = false;
      if (!entry) return;
      entry.refs--;
      if (entry.refs <= 0) {
        entry.abort.abort();
        if (inFlight.get(key) === entry) inFlight.delete(key);
      }
    };
  }, [enabled, key, trackId, songId, preview]);

  if (!enabled || !key) return { peaks: null, status: "idle" };
  if (peakCache.has(key)) {
    const cached = peakCache.get(key) ?? null;
    return { peaks: cached, status: cached ? "ready" : "unavailable" };
  }
  if (resolved?.key === key) {
    return { peaks: resolved.peaks, status: resolved.peaks ? "ready" : "unavailable" };
  }
  return { peaks: null, status: "loading" };
}
