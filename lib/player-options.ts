import { DEFAULT_ACCENT, isAccent, paintAccent } from "./accent";
import { DEFAULT_EQUALIZER, type EqualizerOptions, readEqualizer } from "./equalizer";
import { DEFAULT_THEME, isThemeMode, paintTheme, type ThemeMode } from "./theme";

export const VISUALIZER_STYLES = ["bars", "wave", "dots"] as const;
export type VisualizerStyle = (typeof VISUALIZER_STYLES)[number];

export const VISUALIZER_BOUNCES = ["gentle", "normal", "lively", "extreme"] as const;
export type VisualizerBounce = (typeof VISUALIZER_BOUNCES)[number];

export const VISUALIZER_BAR_CHOICES = [4, 6, 8, 12] as const;
export type VisualizerBarCount = (typeof VISUALIZER_BAR_CHOICES)[number];

export type PlayerOptions = {
  levelling: boolean;
  crossfade: number;
  autoplay: boolean;
  waveform: boolean;
  visualizer: boolean;
  visualizerStyle: VisualizerStyle;
  visualizerBounce: VisualizerBounce;
  visualizerBars: VisualizerBarCount;
  theme: ThemeMode;
  accent: string;
  accentIcon: boolean;
  accentFromCover: boolean;
  accentTheme: boolean;
  equalizer: EqualizerOptions;
};

export const CROSSFADE_CHOICES = [0, 2, 4, 6, 8, 12];

const KEY = "soundscape:player-options";
export const OPTIONS_CHANGED = "soundscape:player-options";

export const DEFAULT_OPTIONS: PlayerOptions = {
  levelling: true,
  crossfade: 0,
  autoplay: false,
  waveform: true,
  visualizer: true,
  visualizerStyle: "bars",
  visualizerBounce: "lively",
  visualizerBars: 8,
  theme: DEFAULT_THEME,
  accent: DEFAULT_ACCENT,
  accentIcon: false,
  accentFromCover: false,
  accentTheme: false,
  equalizer: DEFAULT_EQUALIZER,
};

export function readOptions(raw: unknown): PlayerOptions {
  if (typeof raw !== "object" || raw === null) return DEFAULT_OPTIONS;
  const saved = raw as Record<string, unknown>;
  return {
    levelling: typeof saved.levelling === "boolean" ? saved.levelling : DEFAULT_OPTIONS.levelling,
    crossfade:
      typeof saved.crossfade === "number" && CROSSFADE_CHOICES.includes(saved.crossfade)
        ? saved.crossfade
        : DEFAULT_OPTIONS.crossfade,
    autoplay: typeof saved.autoplay === "boolean" ? saved.autoplay : DEFAULT_OPTIONS.autoplay,
    waveform: typeof saved.waveform === "boolean" ? saved.waveform : DEFAULT_OPTIONS.waveform,
    visualizer: typeof saved.visualizer === "boolean" ? saved.visualizer : DEFAULT_OPTIONS.visualizer,
    visualizerStyle: (VISUALIZER_STYLES as readonly unknown[]).includes(saved.visualizerStyle)
      ? (saved.visualizerStyle as VisualizerStyle)
      : DEFAULT_OPTIONS.visualizerStyle,
    visualizerBounce: (VISUALIZER_BOUNCES as readonly unknown[]).includes(saved.visualizerBounce)
      ? (saved.visualizerBounce as VisualizerBounce)
      : DEFAULT_OPTIONS.visualizerBounce,
    visualizerBars: (VISUALIZER_BAR_CHOICES as readonly unknown[]).includes(saved.visualizerBars)
      ? (saved.visualizerBars as VisualizerBarCount)
      : DEFAULT_OPTIONS.visualizerBars,
    theme: isThemeMode(saved.theme) ? saved.theme : DEFAULT_OPTIONS.theme,
    accent: isAccent(saved.accent) ? saved.accent.toLowerCase() : DEFAULT_OPTIONS.accent,
    accentIcon: typeof saved.accentIcon === "boolean" ? saved.accentIcon : DEFAULT_OPTIONS.accentIcon,
    accentFromCover:
      typeof saved.accentFromCover === "boolean" ? saved.accentFromCover : DEFAULT_OPTIONS.accentFromCover,
    accentTheme: typeof saved.accentTheme === "boolean" ? saved.accentTheme : DEFAULT_OPTIONS.accentTheme,
    equalizer: readEqualizer(saved.equalizer),
  };
}

export const ACCENT_SCRIPT = `try{const s=JSON.parse(localStorage.getItem(${JSON.stringify(KEY)})||"null"),d=s?.theme==="dark"||(s?.theme!=="light"&&typeof window!=="undefined"&&!!window.matchMedia?.("(prefers-color-scheme: dark)").matches);(${paintAccent.toString()})(s?.accent,document.documentElement,Boolean(s?.accentTheme),d)}catch{}`;
export const THEME_SCRIPT = `try{(${paintTheme.toString()})(JSON.parse(localStorage.getItem(${JSON.stringify(KEY)})||"null")?.theme,document.documentElement)}catch{}`;

export function loadOptions(): PlayerOptions {
  try {
    return readOptions(JSON.parse(window.localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_OPTIONS;
  }
}

export function saveOptions(options: PlayerOptions) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(options));
  } catch {}
  window.dispatchEvent(new Event(OPTIONS_CHANGED));
}

export function watchOptions(changed: (options: PlayerOptions) => void) {
  const update = () => changed(loadOptions());
  update();
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === KEY) update();
  };
  window.addEventListener(OPTIONS_CHANGED, update);
  window.addEventListener("storage", fromOtherTab);
  return () => {
    window.removeEventListener(OPTIONS_CHANGED, update);
    window.removeEventListener("storage", fromOtherTab);
  };
}
