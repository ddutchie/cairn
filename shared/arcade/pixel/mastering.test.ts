import { describe, expect, it } from "vitest";
import { AMBIENCE_LAYERS, BED_TARGET_LUFS, LAYER_GAIN, renderAmbienceLoop } from "./ambience";
import { integratedLoudness, momentaryMax, peakLinear } from "./loudness";
import { CATEGORY_TARGET, MASTER_RENDER_GAIN, mixCategory } from "./mastering";
import { SOUNDS, soundTakes } from "./sound";
import { RATE, renderPcm } from "./synth";

describe("mastering", () => {
  it("every effect sits within 3 LU of its category target and under −1 dBFS", () => {
    const off: string[] = [];
    for (const name of Object.keys(SOUNDS)) {
      const take = soundTakes(name)[0];
      if (!take) continue;
      const pcm = renderPcm(take, MASTER_RENDER_GAIN, RATE);
      const miss = momentaryMax(pcm, RATE) - CATEGORY_TARGET[mixCategory(name)];
      if (Math.abs(miss) > 3 || peakLinear(pcm) > 0.9) off.push(`${name} ${miss.toFixed(1)} LU`);
    }
    expect(off).toEqual([]);
  });

  it("every bed mixes at its target", () => {
    for (const layer of AMBIENCE_LAYERS) {
      const pcm = renderAmbienceLoop(layer).map((v) => v * LAYER_GAIN[layer]);
      // A peak-limited bed (boss) may land a little under.
      const miss = integratedLoudness(pcm, RATE) - BED_TARGET_LUFS[layer];
      expect(miss, layer).toBeLessThan(0.5);
      expect(miss, layer).toBeGreaterThan(-2);
    }
  });
});
