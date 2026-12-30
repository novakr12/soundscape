"use client";

import { useEffect, useRef, useState } from "react";
import { paintAccent, resolveEffectiveAccent, resolvePendingCoverColor, tintedPalette } from "@/lib/accent";
import { nativePort, watchNativeBridge } from "@/lib/app-bridge";
import { cachedCoverColor, sampleCoverColor } from "@/lib/cover-color";
import { DEFAULT_OPTIONS, type PlayerOptions, watchOptions } from "@/lib/player-options";
import { paintTheme, syncThemeColor } from "@/lib/theme";

export function usePlayerOptions() {
  const [options, setOptions] = useState<PlayerOptions>(DEFAULT_OPTIONS);
  const optionsRef = useRef<PlayerOptions>(DEFAULT_OPTIONS);

  useEffect(
    () =>
      watchOptions((next) => {
        paintTheme(next.theme, document.documentElement);
        syncThemeColor(next.theme, document);
        try {
          const bridge = nativePort(window as Window & { soundscapeNative?: unknown });
          bridge?.postMessage(JSON.stringify({ do: "icon", accent: next.accentIcon ? next.accent : null }));
          bridge?.postMessage(JSON.stringify({ do: "theme", theme: next.theme }));
        } catch {}
        optionsRef.current = next;
        setOptions(next);
      }),
    [],
  );

  useEffect(
    () =>
      watchNativeBridge(() => {
        try {
          const bridge = nativePort(window as Window & { soundscapeNative?: unknown });
          const current = optionsRef.current;
          bridge?.postMessage(JSON.stringify({ do: "icon", accent: current.accentIcon ? current.accent : null }));
          bridge?.postMessage(JSON.stringify({ do: "theme", theme: current.theme }));
        } catch {}
      }),
    [],
  );

  return { options, optionsRef };
}

export function useDynamicAccent(
  options: Pick<PlayerOptions, "accent" | "accentFromCover" | "accentTheme" | "theme">,
  activeCover: string | null,
) {
  const [coverTint, setCoverTint] = useState<{ src: string; color: string | null }>({ src: "", color: null });
  const [systemDark, setSystemDark] = useState(true);
  const accentPayloadRef = useRef<string | null>(null);

  useEffect(
    () =>
      watchNativeBridge(() => {
        if (!accentPayloadRef.current) return;
        try {
          const bridge = nativePort(window as Window & { soundscapeNative?: unknown });
          bridge?.postMessage(accentPayloadRef.current);
        } catch {}
      }),
    [],
  );

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!query) return;
    setSystemDark(query.matches);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!options.accentFromCover || !activeCover) {
      setCoverTint({ src: "", color: null });
      return;
    }
    const cached = cachedCoverColor(activeCover);
    if (cached !== undefined) {
      setCoverTint({ src: activeCover, color: cached });
      return;
    }
    const stop = new AbortController();
    sampleCoverColor(activeCover, stop.signal).then((color) => {
      if (!stop.signal.aborted) setCoverTint({ src: activeCover, color });
    });
    return () => {
      stop.abort();
    };
  }, [options.accentFromCover, activeCover]);

  const cachedColor = options.accentFromCover && activeCover ? cachedCoverColor(activeCover) : undefined;
  const matchedCoverColor = resolvePendingCoverColor(
    options.accentFromCover,
    activeCover,
    cachedColor,
    coverTint.color,
  );
  const dark = options.theme === "dark" || (options.theme === "system" && systemDark);
  const effectiveAccent = resolveEffectiveAccent(options.accent, options.accentFromCover, matchedCoverColor, dark);

  useEffect(() => {
    paintAccent(effectiveAccent, document.documentElement, options.accentTheme, dark);
    const surface = options.accentTheme ? tintedPalette(effectiveAccent, dark) : null;
    syncThemeColor(options.theme, document, surface?.bg ?? null);
    const payload = JSON.stringify({
      do: "accent",
      accent: effectiveAccent,
      fallback: options.accent,
      fromCover: options.accentFromCover,
      coverMatched: matchedCoverColor !== null,
      tinted: options.accentTheme,
    });
    accentPayloadRef.current = payload;
    try {
      const bridge = nativePort(window as Window & { soundscapeNative?: unknown });
      bridge?.postMessage(payload);
    } catch {}
  }, [
    effectiveAccent,
    matchedCoverColor,
    options.accent,
    options.accentFromCover,
    options.accentTheme,
    options.theme,
    dark,
  ]);
}
