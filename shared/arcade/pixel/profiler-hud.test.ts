import { describe, expect, it } from "vitest";
import { ProfilerHud } from "./profiler-hud";

function run(meter: ProfilerHud, from: number, step: number, frames: number, drawMs = 0.5): number {
  let now = from;
  for (let i = 0; i < frames; i++) meter.frame((now += step), drawMs);
  return now;
}

describe("performance meter", () => {
  it("reports the presented frame rate, not how fast a frame draws", () => {
    const meter = new ProfilerHud();
    run(meter, 0, 1000 / 120, 90, 0.4);
    expect(meter.readout?.fps).toBe(120);
    expect(meter.readout?.drawMs).toBeCloseTo(0.4);
  });

  it("does not count a pause or a host stall as a frame", () => {
    const meter = new ProfilerHud();
    let now = run(meter, 0, 20, 40);
    meter.reset();
    now = run(meter, now + 800, 20, 40);
    expect(meter.readout?.fps).toBe(50);
    run(meter, now + 60_000, 20, 40);
    expect(meter.readout?.fps).toBe(50);
  });
});
