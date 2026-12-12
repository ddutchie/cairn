import { expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { PixelPainter } from "../pixel/painter";
import type { Cam3D } from "../pixel/raster3d";
import { drawCompassStrip, type HudFrame } from "./passes/hud/hud";
import { LittleFireSim } from "./sim";

function run(day: number) {
  const sim = new LittleFireSim({ width: 480, height: 270, projects: DEMO_DATA.projects });
  sim.startGame("range");
  Object.assign(sim, { day, phase: "night", calm: true });
  return sim;
}

// Exercise the actual compass projection without a graphics backend.
function compass(sim: LittleFireSim, right: number) {
  const labels: string[] = [];
  const painter = Object.assign(Object.create(PixelPainter.prototype), {
    sim, rect() {}, px() {},
    text(label: string) { labels.push(label); },
    textC(label: string) { labels.push(label); },
  }) as HudFrame;
  drawCompassStrip(painter, { rx: right, ry: 0, fx: 0, fy: 1 } as Cam3D, 10, 470, 24);
  return labels;
}

it.each([6, 9])("keeps one camera-relative hearth warning on night %i", day => {
  const sim = run(day);
  Object.assign(sim.hero, { x: -8, y: 10 });
  const hit = () => sim["fireSystem"].strikeFire(2);
  hit();
  sim.fire.hitNotice = 1;
  hit();
  expect(sim.fire.hitNotice).toBe(60);
  expect(compass(sim, 1).slice(-2)).toEqual([">", "FIRE HIT!"]);
  expect(compass(sim, -1).slice(-2)).toEqual(["<", "FIRE HIT!"]);
  expect(compass(sim, 1).filter(label => label === "FIRE HIT!")).toHaveLength(1);
  sim.fire.hitNotice = 1;
  sim["clockSystem"].stepClock();
  expect(compass(sim, 1)).not.toContain("FIRE HIT!");
});
