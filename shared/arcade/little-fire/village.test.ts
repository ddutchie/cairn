import { BEDS, TENT, TRAVEL } from "./systems/refuge";
import { localsAt } from "./systems/residents";
import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { LittleFireSim } from "./sim";
import type { LittleFireSave } from "./save";
import { VILLAGE_COTTAGES } from "./tuning";
import { SQUARE_R, cottageSize, doorOf, ruinSign, type VillageSystem } from "./systems/village";

const SIZE = { width: 233, height: 320 };
type Internals = { villageSystem: VillageSystem; canWalkTo(x: number, y: number): boolean };
const inner = (sim: LittleFireSim) => sim as unknown as Internals;

/** A run on `day`, by day, with a sturdy hero. */
function runOn(day: number, world = "") {
  const projects = DEMO_DATA.projects.map(p => ({ ...p, id: p.id + world }));
  const sim = new LittleFireSim({ ...SIZE, projects });
  sim.startGame("melee");
  Object.assign(sim, { day, nightsSurvived: day - 1 });
  Object.assign(sim.hero, { hp: 5000, maxHp: 5000 });
  inner(sim).villageSystem.burnIfDue();
  return sim;
}

/** Puts the hero beside a cottage's first beam. */
function besideBeam(sim: LittleFireSim) {
  const c = sim.village!.cottages[0];
  const b = c.beams[0];
  Object.assign(sim.hero, { x: b.x + 4, y: b.y });
  return { c, b };
}

describe("the village", () => {
  it("stands in Act I with Bram trading from its centre", () => {
    const sim = runOn(1);
    const v = sim.village!;
    expect(v.burned).toBe(false);
    expect(sim.villageStage).toBe("standing");
    expect(v.cottages).toHaveLength(VILLAGE_COTTAGES);
    expect(new Set(v.cottages.map(c => c.name)).size).toBe(VILLAGE_COTTAGES);
    const bram = sim.rimNomad!;
    expect(Math.hypot(bram.x - v.x, bram.y - v.y)).toBeLessThan(30);
    expect(v.cottages.slice(0, 3).map(c => c.variant)).toEqual([3, 4, 5]);
    for (const house of v.cottages) {
      const door = doorOf(house, v);
      expect(cottageSize(house).h).toBeGreaterThan(19);
      expect(inner(sim).canWalkTo(door.x + 4 * door.nx, door.y + 4 * door.ny)).toBe(true);
    }
    // Standing cottages are solid; nothing to salvage yet.
    const c = v.cottages[0];
    expect(inner(sim).canWalkTo(c.x, c.y)).toBe(false);
    Object.assign(sim.hero, { x: c.beams[0].x, y: c.beams[0].y });
    expect(sim.nearbyBeam).toBeNull();
  });

  it("is laid out from the world's seed, well out in a clearing of its own", () => {
    const a = runOn(1, "x").village!, b = runOn(1, "x").village!;
    expect(a.cottages.map(c => [c.x, c.y])).toEqual(b.cottages.map(c => [c.x, c.y]));
    for (const world of ["", "a", "b", "c", "d"]) {
      const sim = runOn(1, world);
      const v = sim.village!;
      expect(Math.hypot(v.x, v.y)).toBeGreaterThanOrEqual(500);
      expect(v.cottages).toHaveLength(VILLAGE_COTTAGES);
      expect(sim.npcs.every(n => Math.hypot(v.x - n.fireX, v.y - n.fireY) > 160)).toBe(true);
      expect(sim.trees.filter(t => t.hp > 0 && Math.hypot(t.x - v.x, t.y - v.y) < 60)).toHaveLength(0);
    }
  });

  it("has burned by Act II's dawn, and Bram has left for the rim", () => {
    const sim = runOn(3);
    Object.assign(sim, { day: 4 });
    inner(sim).villageSystem.burnIfDue();
    sim.relocateRimNomad();
    const v = sim.village!;
    expect(v.burned).toBe(true);
    expect(sim.villageStage).toBe("burning");
    expect(inner(sim).canWalkTo(v.cottages[0].x, v.cottages[0].y)).toBe(true);
    const bram = sim.rimNomad!;
    expect(Math.hypot(bram.x - v.x, bram.y - v.y)).toBeGreaterThan(30);
  });

  it("gives a load of wood for a salvaged beam, which never grows back", () => {
    const sim = runOn(4);
    const { c, b } = besideBeam(sim);
    expect(sim.nearbyBeam).toBe(b);
    const drops = sim.drops.length;
    for (let i = 0; i < 40 && b.hp > 0; i++) inner(sim).villageSystem.salvage(b);
    expect(b.hp).toBe(0);
    expect(sim.drops.length - drops).toBe(b.wood);
    expect(sim.nearbyBeam).not.toBe(b);
    for (let i = 0; i < 600; i++) sim.step();
    expect(c.beams[0].hp).toBe(0);
  });

  it("burns a hero standing in the embers in Act II, but not once they have gone cold", () => {
    const burning = runOn(4);
    const e = burning.village!.cottages[0].embers;
    Object.assign(burning.hero, { x: e.x, y: e.y });
    const hp = burning.hero.hp;
    for (let i = 0; i < 60; i++) { Object.assign(burning.hero, { x: e.x, y: e.y }); burning.step(); }
    expect(burning.hero.hp).toBeLessThan(hp);

    const cold = runOn(7);
    expect(cold.villageStage).toBe("remnants");
    const ce = cold.village!.cottages[0].embers;
    for (let i = 0; i < 60; i++) { Object.assign(cold.hero, { x: ce.x, y: ce.y }); cold.step(); }
    expect(cold.hero.hp).toBe(5000);
    // The beams nobody took are still there to take.
    besideBeam(cold);
    expect(cold.nearbyBeam).not.toBeNull();
  });

  it("sends raiders from the ruins' side on Act II's nights only", () => {
    const sim = runOn(5);
    const v = sim.village!;
    const sys = inner(sim).villageSystem;
    const bearings = Array.from({ length: 200 }, () => sys.raidBearing()).filter((b): b is number => b !== null);
    expect(bearings.length).toBeGreaterThan(50);
    expect(bearings.length).toBeLessThan(150);
    for (const b of bearings) {
      const d = Math.atan2(Math.sin(b - v.bearing), Math.cos(b - v.bearing));
      expect(Math.abs(d)).toBeLessThanOrEqual(0.36);
    }
    expect(inner(runOn(2)).villageSystem.raidBearing()).toBeNull();
    expect(inner(runOn(8)).villageSystem.raidBearing()).toBeNull();
  });

  it("holds a charred sign in its cold ruins, read once, naming a cottage", () => {
    const walkTo = (sim: LittleFireSim, n: number) => {
      sim.dismissStoryCard();
      const sg = ruinSign(sim.village!);
      for (let i = 0; i < n; i++) { Object.assign(sim.hero, { x: sg.x, y: sg.y + 4 }); sim.step(); }
    };
    const burning = runOn(4);
    walkTo(burning, 20);
    expect(burning.village!.noteRead).toBeFalsy();

    const cold = runOn(7);
    const score = cold.score;
    walkTo(cold, 20);
    expect(cold.village!.noteRead).toBe(true);
    expect(cold.score).toBeGreaterThanOrEqual(score + 50);
    const after = cold.score;
    walkTo(cold, 20);
    expect(cold.score).toBeLessThan(after + 50);
  });

  it("keeps its ruins and its salvaged beams through a save", () => {
    const sim = runOn(4);
    const { b } = besideBeam(sim);
    for (let i = 0; i < 40 && b.hp > 0; i++) inner(sim).villageSystem.salvage(b);
    for (let i = 0; i < 20; i++) sim.step();
    sim.dismissStoryCard();
    sim.suspend();
    let save: LittleFireSave | null = null;
    sim.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
    expect(save!.village?.burned).toBe(true);
    const resumed = new LittleFireSim({ ...SIZE, save: save! });
    resumed.continueRun();
    const v = resumed.village!;
    expect(v.cottages.map(c => c.name)).toEqual(sim.village!.cottages.map(c => c.name));
    expect(v.cottages[0].beams[0].hp).toBe(0);
    expect(resumed.villageStage).toBe("burning");
  });

  it("is fenced, with a well on the square, and keeps its stones through the fire", () => {
    const sim = runOn(1);
    const d = sim.villageDressing!;
    expect(d.fences.length).toBeGreaterThan(30);
    const well = d.props.find(p => p.kind === "well")!;
    expect(well).toBeTruthy();
    expect(inner(sim).canWalkTo(well.x, well.y)).toBe(false);
    // Nothing of it stands on the lanes or the road.
    for (const p of d.props) expect(sim.isDirtPath(p.x, p.y) && p.kind !== "well").toBe(false);
    Object.assign(sim, { day: 4 });
    inner(sim).villageSystem.burnIfDue();
    expect(inner(sim).canWalkTo(well.x, well.y)).toBe(false);
  });

  it("opens Bram's panel, with the camera on him, and strikes one bargain a day", () => {
    const sim = runOn(1);
    const bram = sim.rimNomad!;
    Object.assign(sim.hero, { x: bram.fireX, y: bram.fireY - 30, wood: bram.offerCost + 5 });
    const sim2 = sim as unknown as { openNomadTrade(n: typeof bram): void; rimSystem: { confirmNomadTrade(): boolean } };
    sim2.openNomadTrade(bram);
    expect(sim.nomadTrade).toBe(bram);
    expect(sim2.rimSystem.confirmNomadTrade()).toBe(true);
    expect(sim.nomadTrade).toBeNull();
    expect(bram.tradedToday).toBe(true);
    expect(sim.hero.wood).toBe(5);
    sim2.openNomadTrade(bram);
    expect(sim.nomadTradeReady(bram)).toBe(false);
    expect(sim2.rimSystem.confirmNomadTrade()).toBe(false);
  });

  it("gives free news from Bram's panel, a different line each time", () => {
    const sim = runOn(1);
    const rim = (sim as unknown as { rimSystem: { askNomadNews(): void; nomadNewsLines(): string[] } }).rimSystem;
    const lines = rim.nomadNewsLines();
    expect(lines.some(l => l.includes("TITAN COMES ON NIGHT 3"))).toBe(true);
    const wood = sim.hero.wood;
    const heard = new Set<string>();
    for (let i = 0; i < lines.length; i++) { rim.askNomadNews(); heard.add(sim.nomadNews!); }
    expect(heard.size).toBe(lines.length);
    expect(sim.hero.wood).toBe(wood);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(50);
  });

  it("lies on a compass axis from the fire, at the end of its own road", () => {
    for (const world of ["", "a", "b", "c", "d", "e"]) {
      const sim = runOn(1, world);
      const v = sim.village!;
      const a = Math.atan2(v.y - sim.fire.y, v.x - sim.fire.x);
      const offAxis = Math.abs(Math.atan2(Math.sin(a * 4), Math.cos(a * 4))) / 4;
      expect(offAxis).toBeLessThan(0.15);
      for (let u = 0.15; u < 0.95; u += 0.05) {
        const x = sim.fire.x + (v.x - sim.fire.x) * u, y = sim.fire.y + (v.y - sim.fire.y) * u;
        expect(sim.isDirtPath(x, y)).toBe(true);
      }
    }
  });
});


it("brings the households to the square at dusk and leaves a single night watch", async () => {
  const { residentsAt } = await import("./systems/residents");
  const sim = runOn(1), v = sim.village!;
  expect(residentsAt(v, 1400)).toHaveLength(7);
  expect(residentsAt(v, 3400).every(r => Math.abs(Math.hypot(r.x - v.x, r.y - v.y) - (SQUARE_R - 1)) < .1)).toBe(true);
  expect(residentsAt(v, 4100)).toHaveLength(1);
  expect(residentsAt(v, 1400)).toEqual(residentsAt(v, 1400));
  v.burned = true;
  expect(residentsAt(v, 1400)).toHaveLength(0);
});

it("brings survivors in one at a time and keeps their beds through a save", () => {
  const sim = runOn(4);
  Object.assign(sim, { state: "play", phase: "day", cycleTick: 500 });
  const step = () => inner(sim).villageSystem.step();
  sim.fire.fuel = 1;
  step();
  expect(sim.village!.refuge).toEqual([0]);
  sim.fire.fuel = sim.fire.maxFuel;
  for (let i = 0; i < 480; i++) step();
  expect(sim.village!.refuge).toEqual([480]);
  sim.day = 6;
  for (let i = 0; i < 960; i++) step();
  sim.fire.fuel = 1;
  step();
  sim.dismissStoryCard();
  sim.suspend();
  let save: LittleFireSave | null = null;
  sim.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
  const resumed = new LittleFireSim({ ...SIZE, save: save! });
  resumed.continueRun();
  for (const bed of BEDS) expect(inner(resumed).canWalkTo(bed.x, bed.y)).toBe(true);
  expect(resumed.village!.refuge).toEqual([480, 480, 480]);
});

it("leaves carts and fish racks beside the routes and keeps the paving through the raid", () => {
  const sim = runOn(1);
  const d = sim.villageDressing!;
  for (const kind of ["cart", "rack"]) {
    const props = d.props.filter(p => p.kind === kind);
    expect(props.length).toBeGreaterThan(0);
    for (const p of props) {
      expect(inner(sim).canWalkTo(p.x, p.y)).toBe(true);
      expect(sim.isDirtPath(p.x, p.y)).toBe(false);
    }
  }
  expect(d.paving.length).toBeGreaterThan(50);
  expect(d.paving.every(p => sim.isDirtPath(p.x, p.y))).toBe(true);
  sim.day = 4;
  inner(sim).villageSystem.burnIfDue();
  expect(sim.villageDressing!.paving).toEqual(d.paving);
});

it("keeps diagonal stone approaches on the worn lanes", () => {
  const sim = new LittleFireSim({ ...SIZE, standalone: true });
  for (const seed of [6, 8, 11, 24, 40, 58]) {
    sim.standaloneSeed = seed;
    sim.startGame("melee");
    const { paving } = sim.villageDressing!;
    expect(paving.filter(p => !sim.isDirtPath(p.x, p.y))).toEqual([]);
  }
});

it("routes the morning shift around cottages, then returns the workers to the market", async () => {
  const { residentsAt } = await import("./systems/residents");
  const sim = new LittleFireSim({ ...SIZE, standalone: true });
  for (const seed of [1, 3, 10, 13, 27, 31, 56, 57]) {
    sim.standaloneSeed = seed;
    sim.startGame("melee");
    const at = (tick: number) => residentsAt(sim.village!, tick, sim.villageDressing);
    if (seed === 1) {
      expect(at(700).map(r => r.task)).toEqual(expect.arrayContaining(["garden", "forge", "wood", "wool"]));
      expect(at(1020)[2].timber).toBe(true);
      expect(at(3400).every(r => r.task === "market")).toBe(true);
    }
    for (let t = 250; t < 1120; t += 10) {
      expect(at(t).filter(r => !sim.canWalkTo(r.x, r.y))).toEqual([]);
    }
  }
});

it("walks the refugees round the tent, whichever side the village lies", () => {
  const village = runOn(10).village!;
  for (let k = 0; k < 72; k++) {
    const bearing = (k / 72) * Math.PI * 2;
    let last: { x: number; y: number }[] = [];
    for (let t = 0; t <= TRAVEL; t += 2) {
      const now = localsAt({ ...village, bearing, refuge: [t, t, t] }, 0);
      for (const [i, p] of now.entries()) {
        expect(Math.hypot(p.x - TENT.x, p.y - TENT.y)).toBeGreaterThan(20);
        if (last[i]) expect(Math.hypot(p.x - last[i].x, p.y - last[i].y)).toBeLessThan(5);
      }
      last = now;
    }
  }
});
