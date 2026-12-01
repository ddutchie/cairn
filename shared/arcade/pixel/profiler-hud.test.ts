import { describe, expect, it } from "vitest";
import { ProfilerHud, type HudCanvas } from "./profiler-hud";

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

  it("does not count a pause as a frame", () => {
    const meter = new ProfilerHud();
    const now = run(meter, 0, 20, 40);
    meter.reset();
    run(meter, now + 60_000, 20, 40);
    expect(meter.readout?.fps).toBe(50);
  });

  it("reports frames slower than one a second", () => {
    const meter = new ProfilerHud();
    run(meter, 0, 2000, 3);
    expect(meter.readout?.intervalMs).toBe(2000);
  });

  it("draws the first samples at the start of the strip", () => {
    const meter = new ProfilerHud();
    run(meter, 0, 16, 2);
    const cells: { x: number; color: unknown }[] = [];
    const ctx: HudCanvas = {
      fillStyle: "",
      imageSmoothingEnabled: true,
      fillRect(x, y, w, h) {
        if (y === 11 && w === 4 && h === 6) cells.push({ x, color: this.fillStyle });
      },
      save() {},
      restore() {},
      translate() {},
      scale() {},
    };
    meter.draw(ctx, 0, 0, 1, { calls: 0, tris: 0 });
    expect(cells[0].color).not.toBe(cells[1].color);
    expect(cells[0].x).toBe(3);
  });
});
