import { describe, expect, it } from "vitest";

import { KEEP_UP_GAP_MS, KeepUp, keepUpLine } from "./keep-up";

describe("KeepUp", () => {
  it("has nothing to say before a sentence is made", () => {
    expect(new KeepUp().summary()).toBeNull();
  });

  it("measures how much faster than real time the reply was made", () => {
    const k = new KeepUp();
    k.made(4000, 200, false); // 20x
    k.made(6000, 1500, true); // 4x
    expect(k.summary()).toEqual({ sentences: 2, audioS: 10, speed: 5.9, slowest: 4, gaps: 0, longestGapMs: 0, inBackground: 1 });
  });

  it("counts a gap when the player ran dry waiting for a sentence already asked for", () => {
    const k = new KeepUp();
    k.made(3000, 4000, true);
    // Asked for at 0, the sentence before finished at 1000, this one arrived at 2500.
    k.handed(0, 1000, 2500);
    expect(k.summary()?.gaps).toBe(1);
    expect(k.summary()?.longestGapMs).toBe(1500);
  });

  it("doesn't count the player waiting for the model to write the next sentence", () => {
    const k = new KeepUp();
    k.made(3000, 300, false);
    // The sentence before finished at 1000; this one was only asked for at 5000.
    k.handed(5000, 1000, 5300);
    expect(k.summary()?.gaps).toBe(0);
  });

  it("doesn't count a sentence that arrived before the one ahead finished, or a short wait", () => {
    const k = new KeepUp();
    k.made(3000, 300, false);
    k.handed(0, null, 300);
    k.handed(0, 1000, 1000 + KEEP_UP_GAP_MS - 1);
    expect(k.summary()?.gaps).toBe(0);
  });

  it("writes one line for the console", () => {
    const k = new KeepUp();
    k.made(5000, 500, true);
    k.made(5000, 2500, true);
    k.handed(0, 1000, 1400);
    expect(keepUpLine(k.summary()!)).toBe(
      "[voice] natural voice: 2 sentences (in the background), 10 s of speech made 3.3x real time (slowest 2x), 1 gap, longest 400 ms",
    );
  });
});
