import { describe, expect, it } from "vitest";
import { AMBIENCE_LAYERS, AmbienceMix, renderAmbienceLoop } from "./ambience";
import { pcmWav, RATE } from "./sound";

describe("ambience", () => {
  it("renders every layer as a normalised loop with a quiet seam", () => {
    for (const l of AMBIENCE_LAYERS) {
      const a = renderAmbienceLoop(l, 2);
      expect(a.length).toBe(2 * RATE);
      let peak = 0;
      for (const v of a) peak = Math.max(peak, Math.abs(v));
      // Loudness-normalised (BED_REFERENCE_LUFS), so the peak varies by layer but stays under −1 dBFS.
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(0.9);
      expect(peak).toBeLessThanOrEqual(1.0001);
      // Wrapping last sample to first is no bigger a jump than a typical step.
      let step = 0;
      for (let i = 1; i < a.length; i++) step += Math.abs(a[i] - a[i - 1]);
      expect(Math.abs(a[0] - a[a.length - 1])).toBeLessThan((step / a.length) * 8 + 0.02);
    }
    expect(pcmWav(renderAmbienceLoop("wind", 1)).length).toBe(44 + RATE * 2);
  });

  it("damps toward the targets, fades faster than it swells, and mute silences", () => {
    const m = new AmbienceMix();
    m.step({ fire: 1 }, false, 0.1);
    const first = m.cur.fire;
    expect(first).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) m.step({ fire: 1 }, false, 0.1);
    const full = m.cur.fire;
    expect(full).toBeGreaterThan(first);
    m.step({ fire: 0 }, false, 0.1);
    expect(full - m.cur.fire).toBeGreaterThan(first);
    for (let i = 0; i < 200; i++) m.step({ fire: 1 }, true, 0.1);
    expect(m.cur.fire).toBe(0);
    expect(m.cur.wind).toBe(0);
  });
});
