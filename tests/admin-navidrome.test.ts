import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isUnmatchedNavidromeTrack } from "../lib/covers";

const CHECKED = new Date("2024-05-01T12:00:00.000Z");

function track(overrides: { navidromeCheckedAt: unknown; navidromeCover: string | null; cover: string | null }) {
  return overrides;
}

describe("isUnmatchedNavidromeTrack", () => {
  it("ignores tracks that have never been checked", () => {
    assert.equal(
      isUnmatchedNavidromeTrack(track({ navidromeCheckedAt: null, navidromeCover: null, cover: null })),
      false,
    );
    assert.equal(
      isUnmatchedNavidromeTrack(
        track({ navidromeCheckedAt: undefined, navidromeCover: null, cover: "https://example.com/a.jpg" }),
      ),
      false,
    );
  });

  it("reports a checked track with no cover as unmatched", () => {
    assert.equal(
      isUnmatchedNavidromeTrack(track({ navidromeCheckedAt: CHECKED, navidromeCover: null, cover: null })),
      true,
    );
  });

  it("reports a checked track with an external cover URL as unmatched", () => {
    assert.equal(
      isUnmatchedNavidromeTrack(
        track({
          navidromeCheckedAt: CHECKED,
          navidromeCover: null,
          cover: "https://i.scdn.co/image/abc123",
        }),
      ),
      true,
    );
    assert.equal(
      isUnmatchedNavidromeTrack(track({ navidromeCheckedAt: CHECKED, navidromeCover: null, cover: "/api/cover" })),
      true,
    );
  });

  it("treats a checked track with a local cover route as matched", () => {
    assert.equal(
      isUnmatchedNavidromeTrack(
        track({ navidromeCheckedAt: CHECKED, navidromeCover: null, cover: "/api/cover/track-1" }),
      ),
      false,
    );
  });

  it("treats a track with a known navidrome cover as matched", () => {
    assert.equal(
      isUnmatchedNavidromeTrack(track({ navidromeCheckedAt: CHECKED, navidromeCover: "al-123", cover: null })),
      false,
    );
    assert.equal(
      isUnmatchedNavidromeTrack(
        track({
          navidromeCheckedAt: CHECKED,
          navidromeCover: "al-123",
          cover: "https://example.com/a.jpg",
        }),
      ),
      false,
    );
  });
});
