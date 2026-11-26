import { describe, expect, it } from "vitest";
import { SOUNDS } from "@cairn/shared/arcade/pixel/sound";

describe("arcade sounds", () => {
  it("keeps every effect short and quiet enough", () => {
    for (const [name, tones] of Object.entries(SOUNDS)) {
      expect(tones.length, name).toBeGreaterThan(0);
      for (const t of tones) {
        expect(t.at + t.d, name).toBeLessThanOrEqual(1);
        expect(t.v, name).toBeGreaterThan(0);
        expect(t.v, name).toBeLessThanOrEqual(0.5);
        // Exponential ramps cannot reach zero.
        expect(t.f, name).toBeGreaterThan(0);
        expect(t.to ?? 1, name).toBeGreaterThan(0);
      }
    }
  });
});
