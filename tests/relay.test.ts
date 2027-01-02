import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readRelayToken, sanitizeRelayedListen, sanitizeSubmission } from "../lib/relay";
import { encrypt } from "../lib/servers";

process.env.AUTH_SECRET ??= "test-only-secret";

describe("readRelayToken", () => {
  it("decrypts encrypted ListenBrainz tokens", () => {
    const token = "12345678-1234-5678-1234-567812345678";
    const stored = encrypt(token, "relay");
    assert.notEqual(stored, token);
    assert.equal(readRelayToken(stored), token);
  });

  it("falls back to legacy plaintext tokens without throwing", () => {
    assert.equal(readRelayToken("12345678-1234-5678-1234-567812345678"), "12345678-1234-5678-1234-567812345678");
    assert.equal(readRelayToken("legacy-plain-token"), "legacy-plain-token");
  });

  it("reports a token saved with another AUTH_SECRET as unreadable", () => {
    const stored = encrypt("abc", "relay");
    const previous = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "another-secret";
    try {
      assert.equal(readRelayToken(stored), null);
    } finally {
      process.env.AUTH_SECRET = previous;
    }
  });
});

describe("sanitizeSubmission", () => {
  it("strips invalid non-UUID recording_mbid values while keeping valid UUIDs", () => {
    const valid = "11111111-2222-3333-4444-555555555555";
    const cleaned = sanitizeSubmission({
      listen_type: "import",
      payload: [
        {
          listened_at: 1000,
          track_metadata: {
            artist_name: "Band",
            track_name: "Bad Mbid",
            additional_info: { recording_mbid: "not-a-uuid", media_player: "foo" },
          },
        },
        {
          listened_at: 1001,
          track_metadata: {
            artist_name: "Band",
            track_name: "Good Mbid",
            additional_info: { recording_mbid: valid.toUpperCase() },
          },
        },
      ],
    });
    assert.deepEqual(cleaned.payload?.[0].track_metadata?.additional_info, { media_player: "foo" });
    assert.deepEqual(cleaned.payload?.[1].track_metadata?.additional_info, { recording_mbid: valid });
    const untouched = { listened_at: 1002, track_metadata: { artist_name: "A", track_name: "B" } };
    assert.equal(sanitizeRelayedListen(untouched), untouched);
  });
});
