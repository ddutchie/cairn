import { expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { clearPointAt, drawBearings, edgeAt, pointAt, type Bearing, type CompassFrame } from "./passes/hud/compass";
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

const edges = { l: 10, t: 40, r: 210, b: 240 }, middle = { x: 110, y: 140 };

it("puts a place where a line from the hero to it leaves the screen", () => {
  const at = (dx: number, dy: number) => pointAt(edges, edgeAt(edges, middle, dx, dy));
  expect(at(0, -1)).toEqual({ x: 110, y: 40, side: "top" });
  expect(at(0, 1)).toEqual({ x: 110, y: 240, side: "bottom" });
  expect(at(-2, 1)).toEqual({ x: 10, y: 190, side: "left" });
  expect(at(4, -1)).toEqual({ x: 210, y: 115, side: "right" });
  expect(at(-1, 2)).toEqual({ x: 60, y: 240, side: "bottom" });
});

it("writes no compass label over another or over a picture, and leaves out what is in sight", () => {
  const labels: { text: string; x: number; y: number }[] = [];
  const f = { rect() {}, text(text: string, x: number, y: number) { labels.push({ text, x, y }); } } as unknown as CompassFrame;
  const at = (x: number, y: number, label: string, more: Partial<Bearing> = {}): Bearing => ({ id: label, icon: "event", x, y, label, col: "#ffffff", showLabel: true, ...more });
  drawBearings(f, [at(0, 400, "METEOR 30M"), at(4, 400, "FIRE HIT!", { priority: true }), at(-500, 0, "BRAM 90M"), at(30, 30, "RUINS 4M")],
    { x: 0, y: 0 }, { edges, minDist: 22, pulse: false, project: (x, y) => ({ x: middle.x + x, y: middle.y - y }) });
  const words = labels.filter(it => it.text.length > 1);
  expect(words.map(it => it.text)).toEqual(["BRAM 90M", "FIRE HIT!"]);
  expect(words[0].x).toBeLessThan(30);
  expect(words[1].y).toBeLessThan(60);
});

it("goes round a corner that is the system's, by the nearer way", () => {
  const edges = { l: 10, t: 40, r: 470, b: 220, corner: { x: 430, y: 90 } }, w = 460;
  for (let along = 0; along < 1280; along++) {
    const p = clearPointAt(edges, along), plain = pointAt(edges, along);
    expect(p.x >= 430 && p.y < 90).toBe(false);
    if (!(plain.x >= 430 && plain.y < 90)) expect(p).toEqual(plain);
  }
  expect(clearPointAt(edges, w - 30)).toMatchObject({ side: "top", x: 429 });
  expect(clearPointAt(edges, w + 40)).toMatchObject({ side: "right", y: 90 });
});
