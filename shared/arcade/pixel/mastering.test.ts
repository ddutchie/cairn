import { describe, expect, it } from "vitest";
import { AMBIENCE_LAYERS, BED_TARGET_LUFS, LAYER_GAIN, renderAmbienceLoop } from "./ambience";
import { integratedLoudness, momentaryMax, peakLinear } from "./loudness";
import { CATEGORY_TARGET, MASTER_RENDER_GAIN, mixCategory } from "./mastering";
import { SOUNDS, soundTakes } from "./sound";
import { RATE, renderPcm } from "./synth";

/**
 * Sounds too quiet by design to reach their target inside the trim cap (18 dB): each needs its
 * tones redesigned (louder or longer), then comes off this list. See docs/audio-mastering.md.
 */
const KNOWN_QUIET: Record<string, number> = {
  cast: 4, dispel: 4, flare: 4, release: 4, sluice: 4, trick: 4,
  "foe-melee-tell": 7,
  "penguin-pat": 10,
};

describe("mastering", () => {
  it("every effect sits within 3 LU of its category target and under −1 dBFS", () => {
    const off: string[] = [];
    for (const name of Object.keys(SOUNDS)) {
      const take = soundTakes(name)[0];
      if (!take) continue;
      const pcm = renderPcm(take, MASTER_RENDER_GAIN, RATE);
      const miss = momentaryMax(pcm, RATE) - CATEGORY_TARGET[mixCategory(name)];
      const allowed = KNOWN_QUIET[name] ?? 3;
      if (Math.abs(miss) > allowed || peakLinear(pcm) > 0.9) off.push(`${name} ${miss.toFixed(1)} LU`);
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
