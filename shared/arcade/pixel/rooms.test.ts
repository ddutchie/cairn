import { describe, expect, it } from "vitest";
import { muffleCutoff, muffleStep, SPACES } from "./acoustics";
import { renderCueWav, SOUNDS } from "./sound";
import { lowpassPcm, peakOf, RATE, renderImpulse, renderPcm, reverbPcm } from "./synth";

const energy = (a: Float32Array) => a.reduce((sum, v) => sum + v * v, 0);

describe("rooms and muffle", () => {
  it("gives every room's impulse unit energy, with longer tails for bigger rooms", () => {
    for (const room of Object.values(SPACES)) {
      const [l, r] = renderImpulse(room);
      expect((energy(l) + energy(r)) / 2).toBeCloseTo(1, 2);
    }
    expect(renderImpulse(SPACES.chamber)[0].length).toBeGreaterThan(renderImpulse(SPACES.open)[0].length);
  });

  it("spreads the tail across both ears and decays it", () => {
    const dry = renderPcm(SOUNDS["impact-stone"], 1);
    const [l, r] = reverbPcm(dry, SPACES.cave);
    expect(l).not.toEqual(r);
    const head = energy(l.subarray(0, Math.floor(0.3 * RATE)));
    const end = energy(l.subarray(l.length - Math.floor(0.3 * RATE)));
    expect(end).toBeLessThan(head * 0.01);
  });

  it("maps muffle to a falling cutoff and three render steps", () => {
    expect(muffleCutoff(0)).toBeCloseTo(12000);
    expect(muffleCutoff(1)).toBeCloseTo(700);
    expect(muffleCutoff(0.5)).toBeLessThan(muffleCutoff(0.2));
    expect([0, 0.3, 0.8].map(muffleStep)).toEqual([0, 1, 2]);
  });

  it("dulls a muffled sound", () => {
    const bright = renderPcm(SOUNDS["trap-darts"], 1);
    const dull = lowpassPcm(renderPcm(SOUNDS["trap-darts"], 1), muffleCutoff(0.9));
    expect(energy(dull)).toBeLessThan(energy(bright) * 0.5);
  });

  it("bakes a room tail and pan into a stereo WAV, and leaves a plain cue mono", () => {
    const plain = renderCueWav(SOUNDS["impact-stone"]);
    expect(new DataView(plain.buffer).getUint16(22, true)).toBe(1);
    const cave = renderCueWav(SOUNDS["impact-stone"], { space: "cave", send: 1, pan: -1 });
    const view = new DataView(cave.buffer);
    expect(view.getUint16(22, true)).toBe(2);
    // Longer than the dry effect by the tail.
    expect(cave.length / 4).toBeGreaterThan(plain.length / 2 + SPACES.cave.decay * RATE * 0.9);
    // Panned hard left: the dry right channel is silent, but the room still reaches it.
    let right = 0;
    for (let i = 44; i < cave.length; i += 4) right = Math.max(right, Math.abs(view.getInt16(i + 2, true)));
    expect(right).toBeGreaterThan(0);
    expect(peakOf(renderPcm(SOUNDS["impact-stone"]))).toBeLessThan(1);
  });
});
