import { describe, expect, it } from "vitest";
import { MAX_EFFECT_SECONDS, RATE, renderPcm, type Tone } from "./synth";
import { masterTrim, scaleTones } from "./mastering";
import { humanize, isTactile, renderCueWav, soundTakes, SOUNDS, TAKES } from "./sound";

const tone = (t: Partial<Tone>): Tone => ({ wave: "triangle", f: 440, at: 0, d: 0.2, v: 0.4, ...t });

function rms(pcm: Float32Array, from = 0, to = pcm.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe("synth", () => {
  it("renders the same samples for the same tones", () => {
    const tones = [tone({ wave: "noise", f: 1800, to: 400 }), tone({ wave: "square", f: 220, at: 0.05 })];
    expect(renderPcm(tones)).toEqual(renderPcm(tones));
  });

  it("starts from silence and decays", () => {
    const pcm = renderPcm([tone({ d: 0.3 })], 1);
    expect(Math.abs(pcm[0])).toBeLessThan(0.01);
    expect(rms(pcm, RATE * 0.25)).toBeLessThan(rms(pcm, 0, RATE * 0.05) * 0.2);
  });

  it("filters noise: a lower cutoff is darker", () => {
    const zeroCrossings = (pcm: Float32Array) => {
      let n = 0;
      for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 !== pcm[i] < 0) n++;
      return n;
    };
    const dark = renderPcm([tone({ wave: "noise", f: 600 })], 1);
    const bright = renderPcm([tone({ wave: "noise", f: 6000 })], 1);
    expect(zeroCrossings(bright)).toBeGreaterThan(zeroCrossings(dark) * 2);
  });

  it("bakes the room's tail into tactile effects only", () => {
    const channels = (event: string) => new DataView(renderCueWav(event, SOUNDS[event]).buffer).getUint16(22, true);
    expect(channels("brick")).toBe(2);
    expect(channels("win")).toBe(1);
    const dry = 44 + renderPcm(SOUNDS.brick).length * 4;
    expect(renderCueWav("brick", SOUNDS.brick).length).toBeGreaterThan(dry + RATE);
  });
});

describe("takes", () => {
  it("gives tactile effects several takes and melodic cues one", () => {
    expect(isTactile("drop")).toBe(true);
    expect(isTactile("win")).toBe(false);
    expect(soundTakes("drop")).toHaveLength(TAKES);
    expect(soundTakes("win")).toHaveLength(1);
    expect(soundTakes("no-such-effect")).toHaveLength(0);
    // Take 0 is the effect as written, scaled by its mastering trim.
    expect(soundTakes("drop")[0]).toEqual(scaleTones(SOUNDS.drop, masterTrim("drop", SOUNDS.drop)));
  });

  it("varies each take a little, deterministically, inside the effect limits", () => {
    const a = humanize(SOUNDS["brick"], 1, "brick");
    expect(humanize(SOUNDS["brick"], 1, "brick")).toEqual(a);
    expect(a).not.toEqual(SOUNDS["brick"]);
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
