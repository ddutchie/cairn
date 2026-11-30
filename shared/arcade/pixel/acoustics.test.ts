import { describe, expect, it } from "vitest";
import { strongestReflection } from "./acoustics";
import { RATE, renderReflectedWav, SOUNDS } from "./sound";

describe("arcade acoustics", () => {
  it("ignores rejected candidates and decodes the strongest path", () => {
    expect(strongestReflection(Uint8Array.of(0, 0, 0, 1, 8, 127, 0, 25), 0)).toBeUndefined();
    const result = strongestReflection(Uint8Array.of(42, 170, 0, 100, 100, 85, 255, 153), 2);
    expect(result).toMatchObject({ index: 1, confidence: 0.6, delayMs: 32, pan: 1 });
    expect(result?.pathMeters).toBeCloseTo(12.976);
  });

  it("keeps the direct sound centered and starts the panned echo at the requested delay", () => {
    const wav = renderReflectedWav(SOUNDS["fire-bow"], SOUNDS["fire-bow"], { delayMs: 32, gain: 0.25, pan: 1 });
    const data = new DataView(wav.buffer);
    const offset = Math.round(0.032 * RATE);
    expect(data.getUint16(22, true)).toBe(2);
    expect(data.getUint16(32, true)).toBe(4);
    for (let i = 0; i < offset; i++) {
      expect(data.getInt16(44 + 4 * i, true)).toBe(data.getInt16(46 + 4 * i, true));
    }
    const left = data.getInt16(44 + 4 * offset, true);
    const right = data.getInt16(46 + 4 * offset, true);
    expect(right).not.toBe(left);
  });
});
