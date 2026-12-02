"use client";

import { useEffect, useRef, useState } from "react";
import { paintAccent } from "@/lib/accent";
import { nativePort } from "@/lib/app-bridge";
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
        paintAccent(next.accent, document.documentElement);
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
