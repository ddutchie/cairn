import { describe, expect, it } from "vitest";

import { addOverlayLine, OVERLAY_LINE_MS, OVERLAY_LINES, overlayLineOpacity, type VoiceOverlayLine } from "./overlay";

describe("addOverlayLine", () => {
  it("keeps only the latest few, oldest first", () => {
    let lines: VoiceOverlayLine[] = [];
    for (let id = 1; id <= OVERLAY_LINES + 2; id++) lines = addOverlayLine(lines, { id, from: "cairn", text: `${id}` });
    expect(lines.map((l) => l.id)).toEqual([3, 4, 5, 6]);
  });
});

describe("overlayLineOpacity", () => {
  it("fades lines as newer ones arrive", () => {
    const seen = [0, 1, 2, 3].map((n) => overlayLineOpacity(n, 0));
    expect(seen[0]).toBe(1);
    expect([...seen].sort((a, b) => b - a)).toEqual(seen);
  });

  it("hides old lines", () => {
    expect(overlayLineOpacity(0, OVERLAY_LINE_MS)).toBe(0);
  });
});
