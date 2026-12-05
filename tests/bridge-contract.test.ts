import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BRIDGE_EVENTS, BRIDGE_VERSION, closeTopOverlay, registerOverlayCloser } from "../lib/app-bridge";

describe("bridge contract", () => {
  it("keeps bridge version and event names stable across platforms", () => {
    assert.equal(BRIDGE_VERSION, 1);
    assert.deepEqual(BRIDGE_EVENTS, {
      spectrum: "soundscape-spectrum",
      spectrumBins: "soundscape-spectrum-bins",
      queueSaved: "soundscape-queue-saved",
      fullscreen: "soundscape-fullscreen",
      setVolume: "soundscape-set-volume",
      toggleMute: "soundscape-toggle-mute",
      stepVolume: "soundscape-step-volume",
      desktopReady: "soundscape-desktop-ready",
      nativeReady: "soundscape-native-ready",
      desktopHistory: "soundscape-desktop-history",
      openFinder: "soundscape-open-finder",
      android: "soundscape-android",
      appSettings: "soundscape-app-settings",
    });
  });

  it("closes registered overlays in LIFO order, skips inactive ones, and unregisters cleanly", () => {
    const events: string[] = [];
    const removeFirst = registerOverlayCloser(() => {
      events.push("first");
      return true;
    });
    const removeSkipped = registerOverlayCloser(() => {
      events.push("skipped");
      return false;
    });
    const removeSecond = registerOverlayCloser(() => {
      events.push("second");
      return true;
    });

    try {
      assert.equal(closeTopOverlay(), true);
      assert.deepEqual(events, ["second"]);

      removeSecond();
      removeSecond();
      events.length = 0;

      assert.equal(closeTopOverlay(), true);
      assert.deepEqual(events, ["skipped", "first"]);
    } finally {
      removeFirst();
      removeSkipped();
      removeSecond();
    }

    assert.equal(closeTopOverlay(), false);
  });
});
