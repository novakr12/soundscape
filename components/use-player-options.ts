"use client";

import { useEffect, useRef, useState } from "react";
import { paintAccent, resolveEffectiveAccent } from "@/lib/accent";
import { nativePort } from "@/lib/app-bridge";
import { sampleCoverColor } from "@/lib/cover-color";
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

  return { options, optionsRef };
}

export function useDynamicAccent(
  options: Pick<PlayerOptions, "accent" | "accentFromCover" | "theme">,
  activeCover: string | null,
) {
  const [coverTint, setCoverTint] = useState<{ src: string; color: string | null }>({ src: "", color: null });
  const [systemDark, setSystemDark] = useState(true);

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
    const stop = new AbortController();
    sampleCoverColor(activeCover, stop.signal).then((color) => {
      if (!stop.signal.aborted) setCoverTint({ src: activeCover, color });
    });
    return () => {
      stop.abort();
    };
  }, [options.accentFromCover, activeCover]);

  const matchedCoverColor =
    options.accentFromCover && activeCover && coverTint.src === activeCover ? coverTint.color : null;
  const dark = options.theme === "dark" || (options.theme === "system" && systemDark);
  const effectiveAccent = resolveEffectiveAccent(options.accent, options.accentFromCover, matchedCoverColor, dark);

  useEffect(() => {
    paintAccent(effectiveAccent, document.documentElement);
    try {
      const bridge = nativePort(window as Window & { soundscapeNative?: unknown });
      bridge?.postMessage(
        JSON.stringify({
          do: "accent",
          accent: effectiveAccent,
          fallback: options.accent,
          fromCover: options.accentFromCover,
        }),
      );
    } catch {}
  }, [effectiveAccent, options.accent, options.accentFromCover]);
}
