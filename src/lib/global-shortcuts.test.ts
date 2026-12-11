import { describe, expect, it } from "vitest";
import { hasShortcutModifier, isGlobalShortcutCandidate, type ShortcutKeyEvent } from "./global-shortcuts";

const ev = (over: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  metaKey: false,
  ctrlKey: false,
  defaultPrevented: false,
  isComposing: false,
  ...over,
});

describe("hasShortcutModifier", () => {
  it("uses ⌘ only on macOS", () => {
    expect(hasShortcutModifier(ev({ metaKey: true }), true)).toBe(true);
    // Ctrl+K deletes to the end of the line in macOS text fields; it is not ⌘K.
    expect(hasShortcutModifier(ev({ ctrlKey: true }), true)).toBe(false);
    expect(hasShortcutModifier(ev({ metaKey: true, ctrlKey: true }), true)).toBe(false);
  });

  it("uses Ctrl only on Windows and Linux", () => {
    expect(hasShortcutModifier(ev({ ctrlKey: true }), false)).toBe(true);
    expect(hasShortcutModifier(ev({ metaKey: true }), false)).toBe(false);
    expect(hasShortcutModifier(ev({ metaKey: true, ctrlKey: true }), false)).toBe(false);
  });

  it("is false with no modifier", () => {
    expect(hasShortcutModifier(ev(), true)).toBe(false);
    expect(hasShortcutModifier(ev(), false)).toBe(false);
  });
});

describe("isGlobalShortcutCandidate", () => {
  it("accepts a plain modifier press", () => {
    expect(isGlobalShortcutCandidate(ev({ metaKey: true }), true)).toBe(true);
    expect(isGlobalShortcutCandidate(ev({ ctrlKey: true }), false)).toBe(true);
  });

  it("leaves keys a focused control already handled", () => {
    // CodeMirror's ⌘/ (toggle comment) calls preventDefault; chat must not toggle too.
    expect(isGlobalShortcutCandidate(ev({ metaKey: true, defaultPrevented: true }), true)).toBe(false);
  });

  it("ignores keys during input-method composition", () => {
    expect(isGlobalShortcutCandidate(ev({ ctrlKey: true, isComposing: true }), false)).toBe(false);
  });
});
