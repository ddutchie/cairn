import { describe, expect, it } from "vitest";
import { momentaryMax, peakLinear } from "./loudness";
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
});
