import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACCENT_PRESETS,
  paintAccent,
  resolveEffectiveAccent,
  resolvePendingCoverColor,
  tintedPalette,
} from "../lib/accent";
import { ACCENT_SCRIPT, readOptions } from "../lib/player-options";

function root() {
  const set = new Map<string, string>();
  return {
    set,
    style: {
      setProperty: (name: string, value: string) => set.set(name, value),
      removeProperty: (name: string) => set.delete(name),
    },
  };
}

describe("accent", () => {
  it("picks the readable foreground for each accent", () => {
    assert.equal(paintAccent("#1db954", root()), "#000000");
    assert.equal(paintAccent("#eab308", root()), "#000000");
    assert.equal(paintAccent("#1e3a8a", root()), "#ffffff");
    assert.equal(paintAccent("#000000", root()), "#ffffff");
    assert.equal(paintAccent("#FFFFFF", root()), "#000000");
  });

  it("sets the variables and clears them for anything else", () => {
    const page = root();
    paintAccent("#3B82F6", page);
    assert.deepEqual([...page.set.keys()], ["--accent", "--accent-fg", "--brand-green", "--logo-start", "--logo-end"]);
    assert.equal(page.set.get("--accent"), "#3b82f6");
    assert.equal(page.set.get("--logo-end"), "#76a8f9");
    assert.equal(page.set.get("--logo-start"), "#2f68c5");
    assert.equal(paintAccent("#1db954", page), "#000000");
    assert.equal(page.set.size, 0);
    paintAccent("#3b82f6", page);
    assert.equal(paintAccent("red; color: blue", page), null);
    assert.equal(page.set.size, 0);
  });

  it("keeps only valid saved accents", () => {
    assert.equal(readOptions({ accent: "#8B5CF6" }).accent, "#8b5cf6");
    assert.equal(readOptions({ accent: "url(x)" }).accent, "#1db954");
    assert.ok(ACCENT_PRESETS.every((preset) => readOptions({ accent: preset.color }).accent === preset.color));
  });

  it("paints from storage before the page loads", () => {
    const page = root();
    const store = { "soundscape:player-options": JSON.stringify({ accent: "#ef4444" }) };
    new Function("localStorage", "document", ACCENT_SCRIPT)(
      { getItem: (key: string) => store[key as keyof typeof store] ?? null },
      { documentElement: page },
    );
    assert.equal(page.set.get("--accent"), "#ef4444");
  });

  it("matches album cover color when enabled and falls back cleanly otherwise", () => {
    assert.equal(resolveEffectiveAccent("#3b82f6", false, "#ec4899"), "#3b82f6");
    assert.equal(resolveEffectiveAccent("#3b82f6", true, "#EC4899"), "#ec4899");
    assert.equal(resolveEffectiveAccent("#3b82f6", true, "#c8c8d0", true), "#c8c8d0");
    assert.equal(resolveEffectiveAccent("#3b82f6", true, "#c8c8d0", false), "#52525b");
    assert.equal(resolveEffectiveAccent("#3b82f6", true, null), "#3b82f6");
    assert.equal(resolveEffectiveAccent("#3b82f6", true, "bad"), "#3b82f6");
  });

  it("holds the previous cover color while the next cover color is still loading", () => {
    assert.equal(resolvePendingCoverColor(true, "/api/cover/2", undefined, "#ec4899"), "#ec4899");
    assert.equal(resolvePendingCoverColor(true, "/api/cover/2", "#3b82f6", "#ec4899"), "#3b82f6");
    assert.equal(resolvePendingCoverColor(true, "/api/cover/2", null, "#ec4899"), null);
    assert.equal(resolvePendingCoverColor(false, "/api/cover/2", undefined, "#ec4899"), null);
    assert.equal(resolvePendingCoverColor(true, null, undefined, "#ec4899"), null);
  });

  it("tints surfaces cleanly with high WCAG contrast and skips monochrome accents", () => {
    const luminance = (hex: string) => {
      const ch = [1, 3, 5]
        .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };

    for (const preset of ACCENT_PRESETS) {
      for (const dark of [true, false]) {
        const tp = tintedPalette(preset.color, dark);
        assert.ok(tp, `expected tinted palette for ${preset.name} (dark=${dark})`);
        for (const value of Object.values(tp)) {
          assert.match(value, /^#[0-9a-f]{6}$/);
        }
        assert.ok(contrast(tp.fg, tp.bg) >= 10, `fg/bg contrast low for ${preset.name} dark=${dark}`);
        assert.ok(contrast(tp.fg, tp.surface) >= 10, `fg/surface contrast low for ${preset.name} dark=${dark}`);
        assert.ok(contrast(tp.muted, tp.bg) >= 4.5, `muted/bg contrast low for ${preset.name} dark=${dark}`);
        assert.ok(contrast(tp.muted, tp.surface) >= 4.5, `muted/surface contrast low for ${preset.name} dark=${dark}`);
      }
    }

    assert.equal(tintedPalette("#c8c8d0", true), null);
    assert.equal(tintedPalette("#52525b", false), null);
    assert.equal(tintedPalette("#808080", true), null);

    const page = root();
    paintAccent("#1db954", page, true, true);
    assert.equal(page.set.has("--accent"), false);
    assert.ok(page.set.get("--bg"));
    assert.ok(page.set.get("--fg"));
    assert.ok(page.set.get("--muted"));

    paintAccent("#1db954", page, false, true);
    assert.equal(page.set.has("--bg"), false);
    assert.equal(page.set.has("--fg"), false);
    assert.equal(page.set.has("--muted"), false);

    const scriptPage = root();
    const store = {
      "soundscape:player-options": JSON.stringify({ accent: "#1db954", accentTheme: true, theme: "dark" }),
    };
    new Function("localStorage", "document", "window", ACCENT_SCRIPT)(
      { getItem: (key: string) => store[key as keyof typeof store] ?? null },
      { documentElement: scriptPage },
      {},
    );
    assert.equal(scriptPage.set.get("--bg"), tintedPalette("#1db954", true)?.bg);
  });
});
