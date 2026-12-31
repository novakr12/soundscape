import { MONOCHROME_ACCENT_DARK, MONOCHROME_ACCENT_LIGHT } from "./ambient-color";

export const DEFAULT_ACCENT = "#1db954";

export const ACCENT_PRESETS = [
  { name: "Green", color: DEFAULT_ACCENT },
  { name: "Teal", color: "#14b8a6" },
  { name: "Blue", color: "#3b82f6" },
  { name: "Purple", color: "#8b5cf6" },
  { name: "Pink", color: "#ec4899" },
  { name: "Red", color: "#ef4444" },
  { name: "Orange", color: "#f97316" },
  { name: "Yellow", color: "#eab308" },
] as const;

export function isAccent(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

// Hold onto the previous cover tint while the next track's artwork is still sampling
// so the UI doesn't flash back to the default accent between songs.
export function resolvePendingCoverColor(
  accentFromCover: boolean,
  activeCover: string | null,
  cachedColor: string | null | undefined,
  previousColor: string | null,
): string | null {
  if (!accentFromCover || !activeCover) return null;
  if (cachedColor !== undefined) return cachedColor;
  return previousColor;
}

export function resolveEffectiveAccent(
  savedAccent: string,
  accentFromCover: boolean,
  coverColor: string | null | undefined,
  dark = true,
): string {
  if (accentFromCover && isAccent(coverColor)) {
    const normalized = coverColor.toLowerCase();
    return !dark && normalized === MONOCHROME_ACCENT_DARK ? MONOCHROME_ACCENT_LIGHT : normalized;
  }
  return isAccent(savedAccent) ? savedAccent.toLowerCase() : DEFAULT_ACCENT;
}

export type TintedPalette = {
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  chartGrid: string;
  chartBaseline: string;
  chartAxis: string;
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hex = (v: number) =>
    Math.max(0, Math.min(255, Math.round((v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function tintedPalette(accent: unknown, dark: boolean): TintedPalette | null {
  const color = isAccent(accent) ? accent.toLowerCase() : null;
  if (color === null) return null;
  const r = Number.parseInt(color.slice(1, 3), 16) / 255;
  const g = Number.parseInt(color.slice(3, 5), 16) / 255;
  const b = Number.parseInt(color.slice(5, 7), 16) / 255;
  const [h, s] = rgbToHsl(r, g, b);
  if (s < 0.1) return null;
  if (dark) {
    return {
      bg: hslToHex(h, Math.min(s * 0.42, 0.3), 0.075),
      surface: hslToHex(h, Math.min(s * 0.36, 0.26), 0.108),
      fg: hslToHex(h, Math.min(s * 0.14, 0.1), 0.94),
      muted: hslToHex(h, Math.min(s * 0.18, 0.14), 0.66),
      chartGrid: hslToHex(h, Math.min(s * 0.28, 0.22), 0.175),
      chartBaseline: hslToHex(h, Math.min(s * 0.26, 0.2), 0.225),
      chartAxis: hslToHex(h, Math.min(s * 0.18, 0.14), 0.58),
    };
  }
  return {
    bg: hslToHex(h, Math.min(s * 0.45, 0.36), 0.965),
    surface: hslToHex(h, Math.min(s * 0.4, 0.3), 0.935),
    fg: hslToHex(h, Math.min(s * 0.2, 0.16), 0.085),
    muted: hslToHex(h, Math.min(s * 0.22, 0.18), 0.34),
    chartGrid: hslToHex(h, Math.min(s * 0.28, 0.22), 0.87),
    chartBaseline: hslToHex(h, Math.min(s * 0.25, 0.2), 0.76),
    chartAxis: hslToHex(h, Math.min(s * 0.18, 0.14), 0.46),
  };
}

export function paintAccent(
  accent: unknown,
  root: { style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown } },
  tinted = false,
  dark = true,
) {
  const color = typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : null;
  let foreground: string | null = null;
  if (color === null || color === "#1db954") {
    for (const name of ["--accent", "--accent-fg", "--brand-green", "--logo-start", "--logo-end"]) {
      root.style.removeProperty(name);
    }
    foreground = color && "#000000";
  } else {
    const light = [1, 3, 5]
      .map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255)
      .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    const luminance = 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2];
    foreground = (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#ffffff";
    root.style.setProperty("--accent", color);
    root.style.setProperty("--accent-fg", foreground);
    root.style.setProperty("--brand-green", color);
    const rgb = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
    root.style.setProperty(
      "--logo-start",
      `#${rgb
        .map((channel) =>
          Math.round(channel * 0.8)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`,
    );
    root.style.setProperty(
      "--logo-end",
      `#${rgb
        .map((channel) =>
          Math.round(channel + (255 - channel) * 0.3)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`,
    );
  }
  const surfaceKeys = ["--bg", "--fg", "--muted", "--chart-grid", "--chart-baseline", "--chart-axis"];
  let applyTint = false;
  let h = 0;
  let s = 0;
  if (tinted) {
    const source = color ?? "#1db954";
    const r = Number.parseInt(source.slice(1, 3), 16) / 255;
    const g = Number.parseInt(source.slice(3, 5), 16) / 255;
    const b = Number.parseInt(source.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    s = d === 0 ? 0 : l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (s >= 0.1) {
      applyTint = true;
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
  }
  if (!applyTint) {
    for (const name of surfaceKeys) root.style.removeProperty(name);
    return foreground;
  }
  const stops: [number, number][] = dark
    ? [
        [Math.min(s * 0.42, 0.3), 0.075],
        [Math.min(s * 0.14, 0.1), 0.94],
        [Math.min(s * 0.18, 0.14), 0.66],
        [Math.min(s * 0.28, 0.22), 0.175],
        [Math.min(s * 0.26, 0.2), 0.225],
        [Math.min(s * 0.18, 0.14), 0.58],
      ]
    : [
        [Math.min(s * 0.45, 0.36), 0.965],
        [Math.min(s * 0.2, 0.16), 0.085],
        [Math.min(s * 0.22, 0.18), 0.34],
        [Math.min(s * 0.28, 0.22), 0.87],
        [Math.min(s * 0.25, 0.2), 0.76],
        [Math.min(s * 0.18, 0.14), 0.46],
      ];
  for (let i = 0; i < surfaceKeys.length; i++) {
    const [sat, light] = stops[i];
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = light - c / 2;
    const [cr, cg, cb] =
      h < 60
        ? [c, x, 0]
        : h < 120
          ? [x, c, 0]
          : h < 180
            ? [0, c, x]
            : h < 240
              ? [0, x, c]
              : h < 300
                ? [x, 0, c]
                : [c, 0, x];
    const hex = [cr + m, cg + m, cb + m]
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v * 255)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
    root.style.setProperty(surfaceKeys[i], `#${hex}`);
  }
  return foreground;
}
