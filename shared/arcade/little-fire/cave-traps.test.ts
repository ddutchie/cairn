import { describe, expect, it } from "vitest";
import { buildCave, caveCellKey, caveTileKey, CRYPT_FROM } from "./cave";
import { CaveFlow } from "./cave-nav";
import { CAVE_STEP } from "./cave-relief";
import {
  BLADE_PERIOD, bladeSwing, BOULDER_FUSE, COLLAPSE_DEPTH, COLLAPSE_FUSE, DART_FLIGHT, DART_FUSE, SPIKE_PERIOD, SPIKE_UP,
  spikeRise, stepCaveTraps, trapHoldsWay,
  type CaveTrap, type TrapHooks, type TrapWalker,
} from "./cave-traps";
import { LittleFireSim } from "./sim";

const SEEDS = Array.from({ length: 24 }, (_, i) => i * 7919 + 3);

function trap(rest: Partial<CaveTrap>): CaveTrap {
  return {
    kind: "darts", index: CRYPT_FROM, plate: null, plates: [], lane: [], drops: [], side: 1, path: [], phase: 0,
    state: "armed", timer: 0, roll: null, hits: new Set(), cycle: -1, sprung: false, ...rest,
  };
}

/** Runs `ticks` steps of `traps` with one hero, recording who was struck. */
function run(traps: CaveTrap[], hero: TrapWalker, ticks: number, foes: TrapWalker[] = [], from = 0) {
  const struck: number[] = [];
  const cues: string[] = [];
  const hooks: TrapHooks = { listener: hero, heroes: [hero], foes, strike: walker => struck.push(walker.id), cue: event => cues.push(event), collapse: () => cues.push("collapse") };
  for (let t = from; t < from + ticks; t++) stepCaveTraps(traps, t, hooks);
  return { struck, cues };
}

describe("crypt traps", () => {
  it("lays at least three kinds in every crypt, all on dressed stone past the stair mouths", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const kinds = new Set(cave.traps.map(t => t.kind));
      expect(kinds.size, `seed ${seed}: ${[...kinds].join(",")}`).toBeGreaterThanOrEqual(3);
      expect(cave.traps.filter(t => t.kind === "boulder").length, `seed ${seed}: at most one boulder a run`).toBeLessThanOrEqual(1);
      for (const t of cave.traps) {
        for (const cell of [...t.plates, ...t.lane]) {
          const key = caveTileKey(cell.x, cell.y);
          expect(cave.built.has(key), `seed ${seed}: ${t.kind} at ${cell.x},${cell.y} is dressed stone`).toBe(true);
          expect(cave.world.floor.get(key)?.z, `seed ${seed}: ${t.kind} on the floor`).toBe(cell.z);
          expect(cave.world.decks.has(key), `seed ${seed}: ${t.kind} under a bridge`).toBe(false);
        }
      }
    }
  });

  it("leaves a way down every stair without treading a plate", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      // Drain the sluice so flooded stairs don't block the trap-plate connectivity check.
      for (const step of cave.sluice.stairs) {
        const cell = cave.world.floor.get(caveTileKey(step.x, step.y));
        if (cell) cell.z = step.z;
      }
      const { floor, decks } = cave.world;
      const plates = new Set(cave.traps.flatMap(o => o.plates.map(cell => caveTileKey(cell.x, cell.y))));
      // From the entry room, the sanctum chest must be reachable without stepping on any trap plate.
      const flow = new CaveFlow();
      const entry = cave.regions[0];
      flow.build(floor, entry.x, entry.origin, 10_000, (c, r) => !plates.has(caveCellKey(c, r)) && !cave.blocked.has(caveCellKey(c, r)), decks);
      expect(flow.dist.has(caveTileKey(cave.chest.x, cave.chest.y)), `seed ${seed}: trap plates block path to chest`).toBe(true);
    }
  });

  it("leaves a plate-free crossing between the two mouths of every trapped stair", () => {
    let stairsChecked = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      for (const step of cave.sluice.stairs) {
        const cell = cave.world.floor.get(caveTileKey(step.x, step.y));
        if (cell) cell.z = step.z;
      }
      const { floor } = cave.world;
      const plates = new Set(cave.traps.flatMap(o => o.plates.map(cell => caveTileKey(cell.x, cell.y))));
      // The trap placer keeps the last band of a chamber that is long enough to hold a trap (more than 10 rows).
      const bandOf = new Map<number, (typeof cave.stairBands)[number]>();
      for (const band of cave.stairBands) {
        const rows = new Set([...band.tiles].map(key => floor.get(key)?.y).filter(y => y !== undefined));
        if (rows.size > 10) bandOf.set(band.index, band);
      }
      for (const trap of cave.traps) {
        if (trap.kind === "collapse" || trap.kind === "spikes") continue;
        const band = bandOf.get(trap.index);
        expect(band, `seed ${seed}: ${trap.kind} on chamber ${trap.index} has a stair band`).toBeDefined();
        const cells = [...band!.tiles].map(key => floor.get(key)).filter((c): c is NonNullable<typeof c> => !!c);
        const ys = cells.map(c => c.y);
        const top = Math.min(...ys), bottom = Math.max(...ys);
        const walkable = (c: { x: number; y: number }) => !plates.has(caveTileKey(c.x, c.y)) && !cave.blocked.has(caveTileKey(c.x, c.y));
        const mouthA = cells.filter(c => c.y === top && walkable(c));
        const mouthB = cells.filter(c => c.y === bottom && walkable(c));
        // Flow is limited to this stair's own tiles, so a route elsewhere in the cave cannot satisfy the check.
        let crossed = false;
        for (const start of mouthA) {
          const flow = new CaveFlow();
          flow.build(floor, start.x, start.y, 10_000, (c, r) => band!.tiles.has(caveCellKey(c, r)) && !plates.has(caveCellKey(c, r)) && !cave.blocked.has(caveCellKey(c, r)));
          if (mouthB.some(end => flow.dist.has(caveTileKey(end.x, end.y)))) { crossed = true; break; }
        }
        expect(crossed, `seed ${seed}: ${trap.kind} stair in chamber ${trap.index} has no plate-free crossing`).toBe(true);
        stairsChecked++;
      }
    }
    expect(stairsChecked, "checked some trapped stairs").toBeGreaterThan(0);
  });

  it("fires a dart lane a beat after its plate is trodden on, once per walker", () => {
    const plate = { x: 0, y: 0, z: 0 };
    const lane = [0, 12, 24].map(x => ({ x, y: 24, z: 0 }));
    const darts = trap({ kind: "darts", plate, plates: [plate], lane });
    const hero = { id: -1, x: 6, y: 6, z: 0 };
    expect(run([darts], hero, 1).cues).toEqual(["trap-click"]);
    expect(darts.state).toBe("fuse");
    // Off the lane during the fuse: untouched.
    Object.assign(hero, { x: 6, y: 12 + 6 });
    expect(run([darts], hero, DART_FUSE - 2).struck).toEqual([]);
    // The hero steps into the lane as the darts fly, with a foe beside.
    Object.assign(hero, { x: 18, y: 30 });
    const foe = { id: 4, x: 30, y: 30, z: 0 };
    const { struck, cues } = run([darts], hero, DART_FLIGHT + 4, [foe]);
    expect(cues).toEqual(["trap-darts"]);
    expect(struck.sort()).toEqual([-1, 4]);
    // On a bridge deck over the lane, nothing reaches you.
    const high = trap({ kind: "darts", plate, lane, state: "firing", timer: 10 });
    expect(run([high], { id: -1, x: 18, y: 30, z: 18 }, 8).struck).toEqual([]);
  });

  it("shows spike tips before they shoot up, on a rhythm", () => {
    const spikes = trap({ kind: "spikes", lane: [{ x: 0, y: 0, z: 0 }], phase: 0 });
    const upAt = SPIKE_PERIOD - SPIKE_UP;
    expect(spikeRise(spikes, 0)).toBe(0);
    expect(spikeRise(spikes, upAt - 6)).toBeGreaterThan(0);
    expect(spikeRise(spikes, upAt - 6)).toBeLessThan(1);
    expect(spikeRise(spikes, upAt)).toBe(1);
    const hero = { id: -1, x: 6, y: 6, z: 0 };
    // Standing in the doorway for two cycles: struck once each time they rise.
    expect(run([spikes], hero, SPIKE_PERIOD * 2).struck).toEqual([-1, -1]);
  });

  it("rolls the boulder down its stair once, over anyone in the way", () => {
    const path = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ x: 0, y: i * 24, z: -i }));
    const boulder = trap({ kind: "boulder", plate: { x: 24, y: 0, z: 0 }, plates: [{ x: 24, y: 0, z: 0 }], path });
    const hero = { id: -1, x: 30, y: 6, z: 0 };
    const foe = { id: 7, x: 0, y: 150, z: -6 };
    const { struck, cues } = run([boulder], hero, BOULDER_FUSE + 400, [foe]);
    expect(cues).toEqual(["trap-click", "trap-rumble", "trap-crash"]);
    expect(struck).toEqual([7]);
    expect(boulder.state).toBe("spent");
    expect(boulder.roll?.y).toBe(path[path.length - 1].y);
    // Spent: treading the plate again does nothing.
    expect(run([boulder], hero, 10).cues).toEqual([]);
  });

  it("tells a walker to wait before a live lane, but lets one already in it walk out", () => {
    const darts = trap({ kind: "darts", plate: { x: 0, y: 0, z: 0 }, lane: [{ x: 0, y: 24, z: 0 }], state: "fuse", timer: 20 });
    expect(trapHoldsWay([darts], 0, 6, 6, 6, 42)).toBe(true);
    expect(trapHoldsWay([darts], 0, 6, 30, 6, 42)).toBe(false);
    expect(trapHoldsWay([darts], 0, 40, 6, 40, 42)).toBe(false);
    darts.state = "armed";
    expect(trapHoldsWay([darts], 0, 6, 6, 6, 42)).toBe(false);
  });

  it("hurts the hero in the cavern, through armour, and foes too", () => {
    // The first day whose cavern has a dart wall (a short crypt can go without).
    const enter = (day: number) => {
      const sim = new LittleFireSim({ width: 233, height: 320 });
      sim.startGame("melee");
      Object.assign(sim, { day });
      sim.discoverCave();
      Object.assign(sim.hero, sim.caveEntrance);
      expect(sim.enterCave()).toBe(true);
      return sim;
    };
    let sim = enter(1);
    for (let day = 2; day <= 6 && !sim.cave!.traps.some(t => t.kind === "darts"); day++) sim = enter(day);
    const cave = sim.cave!;
    sim.enemies.length = 0;
    const darts = cave.traps.find(t => t.kind === "darts")!;
    const stand = (x: number, y: number) => Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y), hurtTimer: 0 });
    stand(darts.plate!.x + 6, darts.plate!.y + 6);
    sim.moveTarget = null;
    sim.step();
    expect(darts.state).toBe("fuse");
    const cell = darts.lane[Math.floor(darts.lane.length / 2)];
    const before = sim.hero.hp;
    for (let i = 0; i < DART_FUSE + 4; i++) {
      stand(cell.x + 6, cell.y + 6);
      sim.step();
    }
    expect(sim.hero.hp).toBeLessThan(before);
    expect(darts.sprung).toBe(true);
  });

  it("swings a blade across its row: it cuts only where it is, once each way", () => {
    const lane = [0, 12, 24, 36].map(x => ({ x, y: 0, z: 0 }));
    const blade = trap({ kind: "blade", lane, phase: 0 });
    // At rest in the middle at t = 0, out to either side a quarter swing later.
    expect(bladeSwing(blade, 0).x).toBeCloseTo(24);
    expect(bladeSwing(blade, BLADE_PERIOD / 4).x).toBeGreaterThan(40);
    expect(bladeSwing(blade, (BLADE_PERIOD * 3) / 4).x).toBeLessThan(8);
    expect(bladeSwing(blade, 0).z).toBeLessThan(10);
    // Standing in the middle of the row for a full swing, from one end of it: cut on each pass.
    const swinging = trap({ kind: "blade", lane, phase: BLADE_PERIOD / 4 });
    expect(run([swinging], { id: -1, x: 24, y: 6, z: 0 }, BLADE_PERIOD).struck).toEqual([-1, -1]);
    // It sweeps the whole row, wall to wall, but only that row.
    expect(run([trap({ kind: "blade", lane })], { id: -1, x: 2, y: 6, z: 0 }, BLADE_PERIOD).struck).toContain(-1);
    expect(run([trap({ kind: "blade", lane })], { id: -1, x: 24, y: 14, z: 0 }, BLADE_PERIOD).struck).toEqual([]);
    // The autopilot waits while the blade is over the crossing, and goes once it has passed.
    const held = Array.from({ length: BLADE_PERIOD }, (_, t) => trapHoldsWay([blade], t, 24, -20, 24, 30));
    expect(held.some(Boolean)).toBe(true);
    expect(held.some(h => !h)).toBe(true);
  });

  it("drops cracked flags a beat after they are trodden on, with a ramp out of the pit", () => {
    const lane = [0, 1].flatMap(dy => [0, 1, 2].map(dx => ({ x: dx * 12, y: dy * 12, z: 0 })));
    const drops = lane.map(cell => (cell.x === 24 ? COLLAPSE_DEPTH / 2 : COLLAPSE_DEPTH));
    const floor = trap({ kind: "collapse", lane, drops });
    const hero = { id: -1, x: 6, y: 6, z: 0 };
    expect(run([floor], hero, 1).cues).toEqual(["trap-crumble"]);
    const { struck, cues } = run([floor], hero, COLLAPSE_FUSE + 2);
    expect(cues).toEqual(["collapse", "trap-crash"]);
    expect(struck).toEqual([-1]);
    expect(floor.state).toBe("spent");
    // A drop deeper than a tread, so the only way up is the ramp: one tread, then another.
    expect(COLLAPSE_DEPTH).toBeGreaterThan(CAVE_STEP);
    expect(COLLAPSE_DEPTH / 2).toBeLessThanOrEqual(CAVE_STEP);
  });

  it("lays a collapse in each crypt hall, with a way out once it has fallen", () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const cave = buildCave(seed);
      const collapses = cave.traps.filter(t => t.kind === "collapse");
      expect(collapses.length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      for (const t of collapses) {
        const { floor, decks } = cave.world;
        // Let it fall, then walk from the bottom of the pit back to the rim.
        t.lane.forEach((cell, i) => { floor.get(caveTileKey(cell.x, cell.y))!.z = cell.z - t.drops[i]; });
        const pit = t.lane[t.drops.indexOf(COLLAPSE_DEPTH)];
        const flow = new CaveFlow();
        flow.build(floor, pit.x + 6, pit.y + 6, 12, (c, r) => !cave.blocked.has(caveCellKey(c, r)), decks);
        const rim = { x: t.lane[0].x - 12, y: t.lane[0].y };
        expect(flow.dist.has(caveTileKey(rim.x, rim.y)), `seed ${seed}: stuck in the pit at ${pit.x},${pit.y}`).toBe(true);
        t.lane.forEach(cell => { floor.get(caveTileKey(cell.x, cell.y))!.z = cell.z; });
      }
    }
  });
});
