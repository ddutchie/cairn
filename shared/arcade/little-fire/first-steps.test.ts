import { expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import type { Cam3D } from "../pixel/raster3d";
import { drawBearings, onRing, type Bearing, type CompassFrame } from "./passes/hud/compass";
import { LittleFireSim, type LittleFireSpec } from "./sim";

function fresh(stored: Partial<LittleFireSpec> = {}) {
  const sim = new LittleFireSim({ width: 230, height: 330, projects: DEMO_DATA.projects, inputMode: "touch", ...stored });
  sim.startGame("range");
  sim.step();
  return sim;
}
const goal = (sim: LittleFireSim) => sim.firstSteps.goal;

it("walks a new player through moving, chopping and feeding, one step at a time", () => {
  const sim = fresh();
  expect(goal(sim)?.text).toBe("DRAG ANYWHERE TO MOVE");
  const tree = sim.trees.find(it => Math.hypot(it.x - sim.hero.x, it.y - sim.hero.y) > 120)!;
  sim.trees = [tree];
  sim.hero.x += 30;
  sim.step();
  expect(goal(sim)).toMatchObject({ kind: "tree", text: "WALK TO A TREE", spot: { x: tree.x, y: tree.y } });
  Object.assign(sim.hero, { x: tree.x + 14, y: tree.y });
  sim.step();
  expect(goal(sim)?.text).toBe("TAP THE CHOP BUTTON");
  sim.hero.wood++;
  sim.step();
  expect(goal(sim)).toMatchObject({ kind: "fire", text: "TAKE WOOD TO THE FIRE" });
  Object.assign(sim.hero, { x: 0, y: 20 });
  sim.step();
  expect(goal(sim)?.text).toBe("TAP FEED FIRE");
  sim.feedFire();
  sim.step();
  expect(goal(sim)?.kind).toBe("aim");
  for (let i = 0; i < 500; i++) sim.firstSteps.step(Object.assign(sim, { t: sim.t + 1 }));
  expect(goal(sim)).toBeNull();
});

it("asks for nothing already done, and only shows how to move after day 1", () => {
  const sim = fresh();
  sim.hero.x += 30;
  sim.hero.wood = sim.hero.maxWood;
  sim.step();
  expect(goal(sim)?.kind).toBe("fire");
  const later = fresh();
  later.day = 4;
  later.step();
  expect(goal(later)?.kind).toBe("move");
  later.hero.x += 30;
  later.step();
  expect(goal(later)).toBeNull();
});

it("says nothing once this device has seen a game", () => {
  expect(goal(fresh({ best: 40 }))).toBeNull();
  const sim = fresh();
  sim.best = 40;
  sim.startGame("range");
  sim.step();
  expect(goal(sim)).toBeNull();
});

it("puts what is behind on the row below, on the side it is on", () => {
  const cam = { fx: 0, fy: 1, rx: 1, ry: 0 } as Cam3D;
  expect(onRing(cam, 0, 1)).toEqual({ along: 0, behind: false });
  expect(onRing(cam, 0.01, -1)).toMatchObject({ along: expect.closeTo(0, 1), behind: true });
  expect(onRing(cam, 1, -1)).toEqual({ along: expect.closeTo(0.5), behind: true });
  expect(onRing(cam, -1, -1)).toEqual({ along: expect.closeTo(-0.5), behind: true });
});

it("never writes one compass label over another, and gives way to the most pressing", () => {
  const labels: { text: string; l: number; r: number }[] = [];
  const f = {
    rect() {}, text() {},
    textC(text: string, cx: number) { labels.push({ text, l: cx - text.length * 2, r: cx + text.length * 2 }); },
  } as unknown as CompassFrame;
  const at = (x: number, label: string, more: Partial<Bearing> = {}): Bearing => ({ icon: "event", x, y: 100, label, col: "#ffffff", hot: true, ...more });
  drawBearings(f, { fx: 0, fy: 1, rx: 1, ry: 0 } as Cam3D,
    [at(0, "METEOR 30M"), at(4, "FIRE HIT!", { priority: true }), at(-5, "TREE 10M", { goal: true }), at(500, "BRAM 90M")],
    { x: 0, y: 0 }, { y: 20, lx: 10, rx: 220, minDist: 22, pulse: false });
  const words = labels.filter(it => it.text.length > 1);
  expect(words.map(it => it.text)).toEqual(["BRAM 90M", "FIRE HIT!"]);
  for (const a of words) for (const b of words) if (a !== b) expect(a.r < b.l || b.r < a.l).toBe(true);
});
