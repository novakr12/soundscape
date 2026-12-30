import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeTokenLabel, renameToken, TokenError } from "../lib/tokens";

describe("normalizeTokenLabel", () => {
  it("collapses whitespace and trims the ends", () => {
    assert.equal(normalizeTokenLabel("  Pixel   9\tPro  "), "Pixel 9 Pro");
    assert.equal(normalizeTokenLabel("Desktop\n app"), "Desktop app");
  });

  it("clamps labels to 60 characters", () => {
    const long = "a".repeat(120);
    const label = normalizeTokenLabel(long);
    assert.equal(label.length, 60);
    assert.equal(label, "a".repeat(60));
  });

  it("returns an empty string when there is nothing usable left", () => {
    assert.equal(normalizeTokenLabel(""), "");
    assert.equal(normalizeTokenLabel("   \t\n "), "");
  });

  it("keeps casing so duplicate checks stay case-insensitive at the database", () => {
    assert.equal(normalizeTokenLabel("Pixel 9 Pro"), "Pixel 9 Pro");
  });
});

describe("renameToken", () => {
  it("refuses a name with nothing usable in it before touching the database", async () => {
    await assert.rejects(
      () => renameToken("user-1", 1, "  \t\n "),
      (error: unknown) =>
        error instanceof TokenError &&
        error.message === "Give the token a name, for example the app or device that will use it.",
    );
  });
});
