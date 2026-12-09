import { describe, expect, it } from "vitest";
import { benchPlan, benchText, type BenchResult } from "./gpu-bench";

describe("benchPlan", () => {
  it("times each pass off at every Crisp level and repeats the first setting last", () => {
    const plan = benchPlan();
    for (const crisp of [0, 2, 4]) {
      const labels = plan.filter((c) => c.crisp === crisp && c.quality === "high").map((c) => c.label);
      expect(labels).toEqual(expect.arrayContaining(["full", "TAA", "AO", "GI", "SSR", "Bloom", "Fog", "DOF", "Foam", "scene only"]));
    }
    expect(plan.find((c) => c.label === "TAA")).toMatchObject({ taa: false, mute: 0 });
    expect(plan.filter((c) => c.upscale).map((c) => c.crisp)).toEqual([2, 3, 4]);
    expect(plan.at(-1)).toMatchObject({ ...plan[0], label: "full (again)" });
  });
});

describe("benchText", () => {
  it("reports frame cost per Crisp level and pass cost as full minus pass off", () => {
    const results: BenchResult[] = benchPlan().map((c) => ({
      ...c,
      // Full frames cost 4ms per Crisp step; switching AO off saves 1ms.
      ms: 4 * (c.crisp / 2 + 1) - (c.label === "AO" ? 1 : 0) - (c.label === "scene only" ? 2 : 0) - (c.upscale ? 3 : 0),
      submitMs: 0.5,
    }));
    const text = benchText({ rows: results, presented: [{ crisp: 4, upscale: false, fps: 59.6, slow: 2, frames: 90, refreshMs: 8.33 }, { crisp: 4, upscale: true, fps: 60, slow: 0, frames: 90, refreshMs: 8.4 }], timerStepMs: 1, hdr: false }, ["header"]);
    expect(text.split("\n").slice(0, 2)).toEqual(["header", "history targets: 8-bit (small temporal blends round away)"]);
    expect(text).toMatch(/^2x\s+8\.00\s+125\s+0\.50\s+6\.00$/m);
    expect(text).toMatch(/^AO\s+1\.00\s+1\.00\s+1\.00\s+1\.00$/m);
    expect(text).toMatch(/^post\s+2\.00\s+2\.00\s+2\.00\s+2\.00$/m);
    expect(text).toMatch(/^4x\s+59\.6 fps\s+2 slow of 90$/m);
    expect(text).toMatch(/^4x\s+12\.00\s+9\.00\s+3\.00$/m);
    expect(text).toContain("Presented (one draw per display refresh, 120 Hz here, full settings)");
    expect(text).toMatch(/^4x up\s+60\.0 fps\s+0 slow of 90$/m);
    expect(text).toContain("Drift (first setting timed again at the end): 4.00 -> 4.00");
  });
});
