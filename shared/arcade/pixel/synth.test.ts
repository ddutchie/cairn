import { describe, expect, it } from "vitest";
import { grains, sampleSlice, MAX_EFFECT_SECONDS, peakOf, RATE, renderPcm, type Tone } from "./synth";
import { masterTrim, scaleTones } from "./mastering";
import { humanize, isTactile, soundTakes, SOUNDS, TAKES } from "./sound";

const tone = (t: Partial<Tone>): Tone => ({ wave: "triangle", f: 440, at: 0, d: 0.2, v: 0.4, ...t });

function rms(pcm: Float32Array, from = 0, to = pcm.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe("synth", () => {
  it("renders the same samples for the same tones and seed", () => {
    const tones = [tone({ wave: "noise", f: 1800, to: 400 }), tone({ wave: "square", f: 220, at: 0.05 })];
    expect(renderPcm(tones)).toEqual(renderPcm(tones));
    expect(renderPcm(tones, 0.8, RATE, 2)).not.toEqual(renderPcm(tones));
  });

  it("swells in over the attack instead of starting at full level", () => {
    const pcm = renderPcm([tone({ wave: "sine", a: 0.05, d: 0.3 })], 1);
    const early = rms(pcm, 0, Math.floor(0.005 * RATE));
    const peak = rms(pcm, Math.floor(0.045 * RATE), Math.floor(0.055 * RATE));
    expect(early).toBeLessThan(peak * 0.2);
    expect(Math.abs(pcm[0])).toBeLessThan(0.01);
  });

  it("holds the peak before decaying", () => {
    const held = renderPcm([tone({ wave: "sine", hold: 0.1, d: 0.3 })], 1);
    const plain = renderPcm([tone({ wave: "sine", d: 0.3 })], 1);
    const at = (pcm: Float32Array) => rms(pcm, Math.floor(0.08 * RATE), Math.floor(0.1 * RATE));
    expect(at(held)).toBeGreaterThan(at(plain) * 2);
  });

  it("shapes noise: high-pass is brighter than low-pass at the same cutoff", () => {
    const zeroCrossings = (pcm: Float32Array) => {
      let n = 0;
      for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 !== pcm[i] < 0) n++;
      return n;
    };
    const low = renderPcm([tone({ wave: "noise", f: 1200, filter: "low" })], 1);
    const high = renderPcm([tone({ wave: "noise", f: 1200, filter: "high" })], 1);
    const band = renderPcm([tone({ wave: "noise", f: 1200, filter: "band", q: 4 })], 1);
    expect(zeroCrossings(high)).toBeGreaterThan(zeroCrossings(low) * 2);
    expect(zeroCrossings(band)).toBeGreaterThan(zeroCrossings(low));
    expect(zeroCrossings(band)).toBeLessThan(zeroCrossings(high));
  });

  it("stays bounded with detune, vibrato and a resonant filter on a tonal wave", () => {
    const pcm = renderPcm([tone({ wave: "sawtooth", f: 110, detune: 14, vib: 0.02, filter: "low", cut: 900, q: 3 })], 1);
    expect(peakOf(pcm)).toBeGreaterThan(0.05);
    expect(peakOf(pcm)).toBeLessThan(2);
    for (const v of pcm) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("takes", () => {
  it("gives tactile effects several takes and melodic cues one", () => {
    expect(isTactile("chop")).toBe(true);
    expect(isTactile("win")).toBe(false);
    expect(soundTakes("chop")).toHaveLength(TAKES);
    expect(soundTakes("win")).toHaveLength(1);
    expect(soundTakes("no-such-effect")).toHaveLength(0);
    // Take 0 is the effect as written, scaled by its mastering trim.
    expect(soundTakes("chop")[0]).toEqual(scaleTones(SOUNDS.chop, masterTrim("chop", SOUNDS.chop)));
  });

  it("varies each take a little, deterministically, inside the effect limits", () => {
    const a = humanize(SOUNDS["step-stone"], 1, "step-stone");
    expect(humanize(SOUNDS["step-stone"], 1, "step-stone")).toEqual(a);
    expect(a).not.toEqual(SOUNDS["step-stone"]);
    for (const [name, base] of Object.entries(SOUNDS)) {
      for (const takes of [soundTakes(name)]) {
        const trim = masterTrim(name, base);
        for (const tones of takes) {
          for (const [i, t] of tones.entries()) {
            expect(t.at + t.d, name).toBeLessThanOrEqual(MAX_EFFECT_SECONDS);
            // The design limit holds before the mastering trim.
            expect(t.v / trim, name).toBeLessThanOrEqual(0.5 + 1e-9);
            expect(Math.abs(t.f / (base[i]?.f ?? t.f) - 1), name).toBeLessThan(0.08);
          }
        }
      }
    }
  });
});

describe("hybrid effects", () => {
  const sample = { rate: 22050, pcm: Float32Array.from({ length: 22050 }, (_, i) => Math.sin(i * .075)) };

  it("resamples a tapered slice and ends at the source boundary", () => {
    const slice = sampleSlice(sample, .1, .5, 3, .5, .4);
    expect(slice.d).toBe(1);
    const pcm = renderPcm([slice], 1, 44100);
    expect(peakOf(pcm.subarray(0, 4410))).toBe(0);
    expect(peakOf(pcm)).toBeCloseTo(.4, 2);
    expect(Math.abs(pcm[pcm.length - 1])).toBeLessThan(.002);
    expect(() => sampleSlice(sample, 0, 1, 1, 1, 1)).toThrow(RangeError);
  });

  it("varies grain offsets by seed and mixes with tonal layers", () => {
    const cloud = (seed: number) => grains(sample, .1, .4, 8, .12, seed);
    expect(cloud(2).map(t => t.offset)).toEqual(cloud(2).map(t => t.offset));
    expect(cloud(2)[0].offset).not.toBe(cloud(3)[0].offset);
    const pcm = renderPcm([tone({ d: .05 }), ...cloud(2)]);
    expect(peakOf(pcm.subarray(0, RATE * .05))).toBeGreaterThan(.1);
    expect(peakOf(pcm.subarray(RATE * .1))).toBeGreaterThan(.04);
  });

  it("sweeps a filtered sustain and preserves tails longer than a second across takes", () => {
    const held = tone({ wave: "sine", f: 2000, d: 1.5, filter: "low", cut: 9500, cutTo: 150,
      sustain: { decay: .1, level: .8, release: .25 } });
    const pcm = renderPcm([held]);
    expect(rms(pcm, RATE, RATE * 1.1)).toBeLessThan(rms(pcm, RATE * .2, RATE * .3) * .2);
    expect(soundTakes("amb-valhalla").every(take => take[0].d > 2)).toBe(true);
  });
});
