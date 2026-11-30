import { describe, expect, it } from "vitest";
import { buildCave, CAVE_TILE, caveCellKey, caveTileKey, CRYPT_FROM } from "./cave";
import { CaveFlow } from "./cave-nav";
import {
  BOULDER_FUSE, DART_FLIGHT, DART_FUSE, SPIKE_PERIOD, SPIKE_UP, spikeRise, stepCaveTraps, trapHoldsWay,
  type CaveTrap, type TrapHooks, type TrapWalker,
} from "./cave-traps";
import { LittleFireSim } from "./sim";

const SEEDS = Array.from({ length: 24 }, (_, i) => i * 7919 + 3);

function trap(rest: Partial<CaveTrap>): CaveTrap {
  return {
    kind: "darts", index: CRYPT_FROM, plate: null, lane: [], side: 1, path: [], phase: 0,
    state: "armed", timer: 0, roll: null, hits: new Set(), cycle: -1, sprung: false, ...rest,
  };
}

/** Runs `ticks` steps of `traps` with one hero, recording who was struck. */
function run(traps: CaveTrap[], hero: TrapWalker, ticks: number, foes: TrapWalker[] = [], from = 0) {
  const struck: number[] = [];
  const cues: string[] = [];
  const hooks: TrapHooks = { hero, foes, strike: walker => struck.push(walker.id), cue: event => cues.push(event) };
  for (let t = from; t < from + ticks; t++) stepCaveTraps(traps, t, hooks);
  return { struck, cues };
}

describe("crypt traps", () => {
  it("lays at least three kinds in every crypt, all on dressed stone past the stair mouths", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const kinds = new Set(cave.traps.map(t => t.kind));
      expect([...kinds].sort(), `seed ${seed}`).toEqual(["boulder", "darts", "spikes"]);
      expect(cave.traps.filter(t => t.kind === "boulder"), `seed ${seed}: one boulder a run`).toHaveLength(1);
      for (const t of cave.traps) {
        expect(t.index, `seed ${seed}`).toBeGreaterThanOrEqual(CRYPT_FROM);
        for (const cell of [...(t.plate ? [t.plate] : []), ...t.lane]) {
          const key = caveTileKey(cell.x, cell.y);
          expect(cave.built.has(key), `seed ${seed}: ${t.kind} at ${cell.x},${cell.y} is dressed stone`).toBe(true);
          expect(cave.world.floor.get(key)?.z, `seed ${seed}: ${t.kind} on the floor`).toBe(cell.z);
          expect(cave.world.decks.has(key), `seed ${seed}: ${t.kind} under a bridge`).toBe(false);
        }
        if (!t.plate) continue;
        // Clear of both mouths, where the gates and the fights are.
        const region = cave.regions[t.index], next = cave.regions[t.index + 1];
        expect(t.plate.y, `seed ${seed}`).toBeGreaterThanOrEqual(region.gateY + 4 * CAVE_TILE);
        expect(t.plate.y, `seed ${seed}`).toBeLessThan(2 * next.origin - next.gateY - 4 * CAVE_TILE);
      }
    }
  });

  it("keeps every plate off the stair's walk line, with a way round it", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor, decks } = cave.world;
      for (const t of cave.traps) {
        if (!t.plate) continue;
        const region = cave.regions[t.index], next = cave.regions[t.index + 1];
        // The passage line runs through each row's centre (`y + 6`).
        for (const point of region.passage.filter(p => Math.abs(p.y - (t.plate!.y + 6)) <= CAVE_TILE)) {
          expect(Math.abs(point.x - t.plate.x - 6), `seed ${seed}: plate on the line`).toBeGreaterThanOrEqual(18);
        }
        // Down the whole stair, top mouth to bottom mouth, without stepping on any plate.
        const flow = new CaveFlow();
        const plates = cave.trapPlates;
        flow.build(floor, region.x, region.gateY - 6, 400, (c, r) => !plates.has(caveCellKey(c, r)) && !cave.blocked.has(caveCellKey(c, r)), decks);
        const bottom = 2 * next.origin - next.gateY;
        const exit = region.passage.find(p => p.y >= bottom - CAVE_TILE) ?? region.passage[region.passage.length - 1];
        expect(flow.dist.has(caveTileKey(exit.x, exit.y)), `seed ${seed}: ${t.kind} plate on stair ${t.index} blocks the way`).toBe(true);
      }
    }
  });

  it("fires a dart lane a beat after its plate is trodden on, once per walker", () => {
    const plate = { x: 0, y: 0, z: 0 };
    const lane = [0, 12, 24].map(x => ({ x, y: 24, z: 0 }));
    const darts = trap({ kind: "darts", plate, lane });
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
    const boulder = trap({ kind: "boulder", plate: { x: 24, y: 0, z: 0 }, path });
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
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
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
});
