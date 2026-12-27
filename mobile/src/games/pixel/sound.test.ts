import { describe, expect, it } from "vitest";
import { MAX_EFFECT_SECONDS } from "@cairn/shared/arcade/pixel/synth";
import { pitchJitterFor, renderCueWav, SOUNDS } from "@cairn/shared/arcade/pixel/sound";

describe("arcade sounds", () => {
  it("keeps every effect short and quiet enough", () => {
    for (const [name, tones] of Object.entries(SOUNDS)) {
      expect(tones.length, name).toBeGreaterThan(0);
      for (const t of tones) {
        expect(t.at + t.d, name).toBeLessThanOrEqual(MAX_EFFECT_SECONDS);
        expect(t.v, name).toBeGreaterThan(0);
        expect(t.v, name).toBeLessThanOrEqual(0.5);
        // Exponential ramps cannot reach zero.
        expect(t.f, name).toBeGreaterThan(0);
        expect(t.to ?? 1, name).toBeGreaterThan(0);
      }
    }
  });

  it("renders an effect as a playable WAV", () => {
    const wav = renderCueWav("win", SOUNDS.win);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(40, true)).toBe(wav.length - 44);
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(view.getInt16(i, true)));
    expect(peak).toBeGreaterThan(1000);
    expect(peak).toBeLessThan(32767);
  });

  it("keeps melodic cues at 1.0 and jitters tactile SFX within [0.95, 1.05]", () => {
    expect(pitchJitterFor("win", () => 0)).toBe(1);
    expect(pitchJitterFor("start", () => 0.99)).toBe(1);
    expect(pitchJitterFor("select", () => 0.5)).toBe(1);
    expect(pitchJitterFor("drop", () => 0)).toBeCloseTo(0.95, 5);
    expect(pitchJitterFor("drop", () => 1)).toBeCloseTo(1.05, 5);
    expect(pitchJitterFor("hit", () => 0.5)).toBeCloseTo(1.0, 5);
  });
});
