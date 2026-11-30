import { describe, expect, it } from "vitest";
import { isReflectiveImpact, remainingEchoDelay, strongestReflection } from "./acoustics";
import { RATE, renderPannedWav, renderReflectedWav, SOUNDS } from "./sound";

describe("arcade acoustics", () => {
  it("only schedules supported one-shot impacts and discards late GPU results", () => {
    expect(isReflectiveImpact("impact-magic")).toBe(true);
    expect(isReflectiveImpact("foe-titan-slam")).toBe(true);
    expect(isReflectiveImpact("trap-crash")).toBe(true);
    expect(isReflectiveImpact("foe-death-titan")).toBe(true);
    expect(isReflectiveImpact("step-dirt")).toBe(false);
    const echo = { event: "impact-magic", at: 1000, gain: 0.8,
      reflection: { delayMs: 48, gain: 0.2, pan: 0, confidence: 0.8, pathMeters: 20 } };
    expect(remainingEchoDelay(echo, 1020)).toBe(28);
    expect(remainingEchoDelay(echo, 1050)).toBe(0);
    expect(remainingEchoDelay(echo, 1070)).toBeUndefined();
  });

  it("ignores rejected candidates and decodes the strongest path", () => {
    expect(strongestReflection(Uint8Array.of(0, 0, 0, 1, 8, 127, 0, 25), 0)).toBeUndefined();
    const result = strongestReflection(Uint8Array.of(42, 170, 0, 100, 100, 85, 255, 153), 2);
    expect(result).toMatchObject({ index: 1, confidence: 0.6, delayMs: 32, pan: 1 });
    expect(result?.pathMeters).toBeCloseTo(12.976);
  });

  it("places a fully panned cue in only the requested speaker", () => {
    const data = new DataView(renderPannedWav(SOUNDS["foe-bat-tell"], -1).buffer);
    expect(data.getUint16(22, true)).toBe(2);
    // A few samples in: every note swells in from silence over its attack.
    expect(data.getInt16(44 + 4 * 20, true)).not.toBe(0);
    expect(data.getInt16(46 + 4 * 20, true)).toBe(0);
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
    const left = data.getInt16(44 + 4 * (offset + 20), true);
    const right = data.getInt16(46 + 4 * (offset + 20), true);
    expect(right).not.toBe(left);
  });
});
