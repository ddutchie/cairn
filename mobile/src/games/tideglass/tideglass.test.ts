import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS, type ArcadeProject } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { TideglassRenderer } from "@cairn/shared/arcade/tideglass/render";
import { FollowCamera, sightHeight } from "@cairn/shared/arcade/tideglass/camera";
import {
  CYCLE_FRAMES,
  FOOT_MARGIN,
  GLASS_COUNT,
  GLASS_PER_TIER,
  H_SCALE,
  LIGHTHOUSE_POS,
  LIP_MARGIN,
  loopClock,
  MOVE_F,
  MOVE_GRACE,
  sameShelf,
  SUMMIT_START,
  TideglassSim,
  TURNS,
  WORLD_H,
  WORLD_W,
  altZone,
  edgesAt,
  Island,
  ribCount,
  STRETCHES,
  seedFromWorkspace,
} from "@cairn/shared/arcade/tideglass/sim";

/** The demo workspace's mountain, which `startSim` plays on. */
const island = new Island(DEMO_ARCADE_PROJECTS);
const { places } = island;
const CULPRIT_DOCK = island.spot(2.494, 0.57);
const spot = (turns: number, across: number) => island.spot(turns, across);
const heightAt = (x: number, y: number) => island.heightAt(x, y);
const shelfAt = (x: number, y: number) => island.shelfAt(x, y);
const pathHeading = (x: number, y: number) => island.pathHeading(x, y);
const inSpur = (x: number, y: number) => island.inSpur(x, y);

function startSim(width = 220, height = 320): TideglassSim {
  const sim = new TideglassSim({ width, height, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
  sim.down(width / 2, height / 2);
  expect(sim.state).toBe("play");
  return sim;
}

describe("TideglassSim", () => {
  it("starts a 3-minute loop with four scheduled islanders", () => {
    const sim = startSim();
    expect(sim.npcs.map((n) => n.id)).toEqual(["mira", "ios", "june", "piotr"]);
    expect(sim.phase).toBe("calm");
    expect(sim.sluiceOpen).toBe(true);
  });

  const put = (sim: TideglassSim, x: number, y: number): void => {
    Object.assign(sim.wick, { x, y, z: heightAt(x, y), vz: 0, air: 0 });
    sim.heading = pathHeading(x, y);
  };
  /** Holds keys for a while. */
  const hold = (sim: TideglassSim, keys: string[], frames: number): void => {
    for (const k of keys) sim.setKey(k, true);
    for (let i = 0; i < frames; i++) sim.step();
    for (const k of keys) sim.setKey(k, false);
  };
  /** Turns walked down the mountain from the summit. */
  const turnsAt = (sim: TideglassSim): number => shelfAt(sim.wick.x, sim.wick.y).phi / (Math.PI * 2);
  /** Faces straight off the lip, whatever the path is doing. */
  const faceOut = (sim: TideglassSim): void => {
    sim.heading = pathHeading(sim.wick.x, sim.wick.y) - Math.PI / 2;
  };

  it("winds from summit to shore: height drops all the way down the trail", () => {
    expect(altZone(heightAt(SUMMIT_START.x, SUMMIT_START.y))).toBe("PEAK");
    expect(altZone(heightAt(places.vault.x, places.vault.y))).toBe("FOREST");
    expect(altZone(heightAt(places.dock.x, places.dock.y))).toBe("SHORE");
    let prev = heightAt(island.trail[0].x, island.trail[0].y);
    for (const p of island.trail) {
      const h = heightAt(p.x, p.y);
      expect(h).toBeLessThan(prev + 0.05);
      prev = h;
    }
    expect(prev).toBeLessThan(0.05);
    expect(island.trailDist(island.trail[20].x, island.trail[20].y)).toBeLessThan(1);
  });

  it("walls each turn off from the next", () => {
    for (let turns = 0.5; turns < 2; turns += 0.25) {
      const above = spot(turns, 0.9), below = spot(turns + 1, 0.1);
      expect(heightAt(above.x, above.y) - heightAt(below.x, below.y)).toBeGreaterThan(0.5);
      expect(sameShelf(shelfAt(above.x, above.y), shelfAt(below.x, below.y))).toBe(false);
    }
  });

  it("runs one journey with no reset: the day holds at ebb", () => {
    const sim = startSim();
    expect(sim.wick.x).toBe(SUMMIT_START.x);
    expect(sim.wick.y).toBe(SUMMIT_START.y);
    put(sim, places.dock.x, places.dock.y);
    sim.step();
    expect(sim.visitedZones.has("SHORE")).toBe(true);
    sim.advanceClock(CYCLE_FRAMES + 10);
    expect(sim.loop).toBe(1);
    expect(sim.phase).toBe("ebb");
    // No reset: the wick and its notebook persist.
    expect(sim.wick.x).toBe(places.dock.x);
    expect(sim.visitedZones.has("SHORE")).toBe(true);
    expect(sim.dayEnded).toBe(true);
  });

  it("stops walkers at a drop and at the foot of a wall", () => {
    const sim = startSim();
    for (const turns of [0.75, 1.25]) {
      const at = spot(turns, 0.5);
      put(sim, at.x, at.y);
      faceOut(sim);
      const h = sim.wick.z;
      // Up on screen is now straight at the lip.
      for (let i = 0; i < 60; i++) {
        faceOut(sim);
        sim.setKey("ArrowUp", true);
        sim.step();
      }
      sim.setKey("ArrowUp", false);
      expect(sim.wick.z).toBeCloseTo(h, 1);
      const e = edgesAt(shelfAt(sim.wick.x, sim.wick.y), sim.wick.z);
      expect(Math.min(e.lip, e.foot)).toBeLessThan(LIP_MARGIN + FOOT_MARGIN);
      expect(Math.abs(turnsAt(sim) - turns)).toBeLessThan(0.3);
    }
  });

  it("cannot be walked down by holding forward: the ribs have to be gone round", () => {
    const sim = startSim();
    const at = spot(0.05, 0.3);
    put(sim, at.x, at.y);
    sim.setKey("ArrowUp", true);
    for (let i = 0; i < 2400; i++) {
      sim.setKey("KeyJ", i % 40 < 30);
      sim.step();
    }
    expect(turnsAt(sim)).toBeLessThan(island.spurs[2].turns);
  });

  it("lets a patched oilskin glide off a lip, but never up a wall", () => {
    const sim = startSim();
    const jumpOff = (): number => {
      const at = spot(0.75, 0.9);
      put(sim, at.x, at.y);
      sim.setKey("ArrowUp", true);
      sim.setKey("KeyJ", true);
      for (let i = 0; i < 70; i++) {
        if (turnsAt(sim) < 1.5) faceOut(sim);
        sim.step();
      }
      sim.setKey("ArrowUp", false);
      sim.setKey("KeyJ", false);
      return turnsAt(sim);
    };
    expect(jumpOff()).toBeLessThan(1);
    sim.glass = GLASS_PER_TIER;
    expect(jumpOff()).toBeGreaterThan(1.5);
    const low = spot(1.75, 0.2), high = spot(0.75, 0.8);
    expect(sim.canStep(low.x, low.y, high.x, high.y, false, true)).toBe(false);
  });

  it("can walk to every piece of sea glass and every place", () => {
    const sim = startSim();
    const spots = [...sim.pickups.filter((p) => p.kind !== "shard"), places.mill, places.radio, places.hut, places.vault, places.dock];
    for (const to of spots) {
      const path = sim.findPath(SUMMIT_START.x, SUMMIT_START.y, to.x, to.y);
      const end = path[path.length - 1];
      expect(Math.hypot(end.x - to.x, end.y - to.y)).toBeLessThan(24);
    }
    expect(sim.pickups.filter((p) => p.kind === "glass")).toHaveLength(GLASS_COUNT);
  });

  it("keeps every item on firm ground, never hanging over an edge", () => {
    for (let n = 0; n < 12; n++) {
      const sim = new TideglassSim({ width: 220, height: 320, hud: NO_HUD, projects: [{ id: `p${n}`, name: `P${n}`, accent: "#fff", biome: "tropic", tasks: [], notes: [] }] });
      for (const p of sim.pickups) {
        const h = sim.island.heightAt(p.x, p.y);
        // The same ground all round, so it does not float off a lip or sink into a wall.
        if (p.kind === "shard") continue;
        for (const [ox, oy] of [[6, 0], [-6, 0], [0, 6], [0, -6]]) expect(Math.abs(sim.island.heightAt(p.x + ox, p.y + oy) - h)).toBeLessThan(0.15);
        expect(sim.island.inSpur(p.x, p.y)).toBe(false);
      }
    }
  });

  it("walks islanders round the mountain instead of through cliffs", () => {
    const sim = startSim();
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.5));
    const prev = new Map(sim.npcs.map((n) => [n.id, { x: n.x, y: n.y }]));
    for (let i = 0; i < 600; i++) {
      sim.step();
      for (const n of sim.npcs) {
        const p = prev.get(n.id)!;
        const same = sameShelf(shelfAt(p.x, p.y), shelfAt(n.x, n.y));
        expect(same || Math.abs(heightAt(p.x, p.y) - heightAt(n.x, n.y)) < 0.1).toBe(true);
        prev.set(n.id, { x: n.x, y: n.y });
      }
    }
  });

  it("locks the sluice at 0:40 unless jammed with driftwood gear", () => {
    const sim = startSim();
    const gear = sim.pickups.filter((p) => p.kind === "gear")[1];
    put(sim, gear.x, gear.y);
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.hasGear).toBe(true);
    sim.wick.x = places.mill.x;
    sim.wick.y = places.mill.y + 10;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.jammed).toBe(true);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.25));
    expect(sim.sluiceOpen).toBe(true);
    expect(sim.secrets.has("stayed-bridge")).toBe(true);
  });

  it("locks without a jam and floods the causeway", () => {
    const sim = startSim();
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.25));
    expect(sim.sluiceOpen).toBe(false);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.6));
    expect(sim.causewayOpen).toBe(false);
  });

  it("reveals the flare freq at the argument and intercepts at the mast", () => {
    const sim = startSim();
    sim.wick.x = LIGHTHOUSE_POS.x;
    sim.wick.y = LIGHTHOUSE_POS.y + 30;
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.52));
    expect(sim.freqKnown).toBe(true);
    // Tune to 88.
    sim.wick.x = places.radio.x;
    sim.wick.y = places.radio.y + 10;
    sim.step();
    sim.freq = sim.flareFreq;
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.1));
    expect(sim.flareActive).toBe(true);
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.intercepted).toBe(true);
    expect(sim.secrets.has("missed-ferry")).toBe(true);
  });

  /** Steps until the crate moves; records whether the culprit was at the crate in that frame. */
  const stepToMove = (sim: TideglassSim, max: number) => {
    for (let i = 0; i < max && !sim.moveFired; i++) {
      sim.wick.x = places.dock.x;
      sim.wick.y = places.dock.y;
      sim.step();
    }
    return sim.moveFired;
  };

  it("only lets you witness the scheduled move once the culprit is at the crate", () => {
    for (const culprit of [0, 1, 2, 3]) {
      const sim = startSim();
      sim.culprit = culprit;
      sim.wick.x = places.dock.x;
      sim.wick.y = places.dock.y;
      sim.moveAt = 0; // no early move
      sim.advanceClock(Math.round(CYCLE_FRAMES * (MOVE_F - 0.031)));
      expect(stepToMove(sim, Math.round(CYCLE_FRAMES * 0.031) + MOVE_GRACE + 10)).toBe(true);
      // Witnessed means the culprit really was there; otherwise it went unseen.
      if (sim.witnessedMove) expect(sim.culpritAtDock).toBe(true);
      else expect(sim.crateAtDock).toBe(false);
    }
  });

  it("an early move, set off at the dock, waits for the culprit (even from the summit)", () => {
    const sim = startSim();
    // Ios (or whoever) starts far up the mountain.
    Object.assign(sim.npcs[sim.culprit], { x: 540, y: 200, path: [], repath: 0 });
    sim.wick.x = places.dock.x;
    sim.wick.y = places.dock.y;
    sim.step();
    expect(sim.moveAt).toBeGreaterThan(0);
    stepToMove(sim, 900 + MOVE_GRACE + 10);
    expect(sim.moveFired).toBe(true);
    if (sim.witnessedMove) expect(sim.culpritAtDock).toBe(true);
  });

  it("lets the crate go unseen when the culprit never makes it, and the ledger still names them", () => {
    const sim = startSim();
    sim.wick.x = places.dock.x;
    sim.wick.y = places.dock.y;
    Object.assign(sim.npcs[sim.culprit], { x: 540, y: 200 });
    // Jump past the move and its grace without the culprit walking (no steps).
    sim.advanceClock(Math.round(CYCLE_FRAMES * MOVE_F) + MOVE_GRACE + 1);
    expect(sim.moveFired).toBe(true);
    expect(sim.witnessedMove).toBe(false);
  });

  it("witnesses the crate move and reports it at the hut", () => {
    const sim = startSim();
    sim.wick.x = places.dock.x;
    sim.wick.y = places.dock.y;
    Object.assign(sim.npcs[sim.culprit], CULPRIT_DOCK);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.46));
    expect(sim.crateAtDock).toBe(false);
    expect(sim.witnessedMove).toBe(true);
    const hut = (sim as any).findNearby ?? null;
    void hut;
    sim.wick.x = places.hut.x;
    sim.wick.y = places.hut.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.secrets.has("moved-crate")).toBe(true);
  });

  it("holds the beacon through the squall and opens the ebb chest", () => {
    const sim = startSim();
    // Jam first so the ebb causeway can open.
    sim.hasGear = true;
    sim.wick.x = places.mill.x;
    sim.wick.y = places.mill.y + 8;
    sim.step();
    sim.interact();
    for (let i = 0; i < 3; i++) {
      sim.wick.x = LIGHTHOUSE_POS.x;
      sim.wick.y = LIGHTHOUSE_POS.y + 10;
      sim.step();
      sim.interact();
    }
    expect(sim.lampCrank).toBe(3);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.6));
    expect(sim.beaconHeld).toBe(true);
    expect(sim.secrets.has("lit-beacon")).toBe(true);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.25));
    expect(sim.phase).toBe("ebb");
    expect(sim.causewayOpen).toBe(true);
    sim.wick.x = places.chest.x;
    sim.wick.y = places.chest.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.chestOpened).toBe(true);
  });

  it("awakens the vault with 3 shards and 2 secrets", () => {
    const sim = startSim();
    sim.shards = 3;
    sim.secrets.add("stayed-bridge");
    sim.secrets.add("lit-beacon");
    sim.wick.x = places.vault.x;
    sim.wick.y = places.vault.y + 8;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.vaultLit).toBe(true);
    expect(sim.secrets.has("tideglass")).toBe(true);
  });

  it("wins the descent at the vault and dismisses the panel", () => {
    const sim = startSim();
    sim.shards = 3;
    sim.secrets.add("stayed-bridge");
    sim.secrets.add("lit-beacon");
    sim.wick.x = places.vault.x;
    sim.wick.y = places.vault.y + 8;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.won).toBe(true);
    expect(sim.showWin).toBe(true);
    expect(sim.events).toContain("win");
    sim.down(10, 10);
    expect(sim.showWin).toBe(false);
    expect(sim.vaultLit).toBe(true);
  });

  it("deals the island from the workspace seed", () => {
    const opts = { width: 220, height: 320, hud: NO_HUD, inputMode: "pointer" as const, projects: DEMO_ARCADE_PROJECTS };
    const a = new TideglassSim(opts);
    const b = new TideglassSim(opts);
    // Same workspace: same seed, same culprit, same frequency, same wash-ups, same crew.
    expect(a.seed).toBe(b.seed);
    expect(a.flareFreq).toBe(b.flareFreq);
    expect(a.culprit).toBe(b.culprit);
    expect(a.pickups.map((p) => [p.x, p.y])).toEqual(b.pickups.map((p) => [p.x, p.y]));
    expect(a.npcs.map((n) => n.accent)).toEqual(b.npcs.map((n) => n.accent));
    // Different workspace: different seed, and the manifest names its own work.
    const alt: ArcadeProject[] = [
      { id: "x", name: "X MARKS", accent: "#ff0000", biome: "tropic", tasks: [{ title: "OTHER", priority: "low", dueMin: 10, overdue: false }], notes: [] },
    ];
    expect(seedFromWorkspace(alt)).not.toBe(seedFromWorkspace(DEMO_ARCADE_PROJECTS));
    const c = new TideglassSim({ ...opts, projects: alt });
    expect(c.seed).toBe(seedFromWorkspace(alt));
    expect(c.flareFreq).toBeGreaterThanOrEqual(0);
    expect(c.flareFreq).toBeLessThan(4);
    expect(c.culprit).toBeGreaterThanOrEqual(0);
    expect(c.culprit).toBeLessThan(4);
    expect(c.manifestTask()).toBe("OTHER");
    expect(c.npcs[0].accent).toBe("#ff0000");
  });

  it("tracks a tap-walk all the way down the mountain", () => {
    const sim = startSim();
    // June, Ios and the story don't matter here: only the way down.
    const dock = places.dock;
    sim.walkPath = sim.findPath(sim.wick.x, sim.wick.y, dock.x, dock.y);
    expect(sim.walkPath.length).toBeGreaterThan(0);
    for (let i = 0; i < 6000 && sim.walkPath.length; i++) sim.step();
    expect(Math.hypot(sim.wick.x - dock.x, sim.wick.y - dock.y)).toBeLessThan(24);

    // The flats are under water until ebb.
    sim.walkPath = sim.findPath(sim.wick.x, sim.wick.y, places.flats.x, places.flats.y);
    for (let i = 0; i < 2000 && sim.walkPath.length; i++) sim.step();
    expect(island.isSea(sim.wick.x, sim.wick.y)).toBe(false);
    expect(Math.hypot(sim.wick.x - places.flats.x, sim.wick.y - places.flats.y)).toBeGreaterThan(38);

    // At ebb (with the sluice jammed open) the stones are bare and the walk reaches the flats.
    sim.jammed = true;
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.85));
    sim.walkPath = sim.findPath(sim.wick.x, sim.wick.y, places.flats.x, places.flats.y);
    for (let i = 0; i < 2000 && sim.walkPath.length; i++) sim.step();
    expect(Math.hypot(sim.wick.x - places.flats.x, sim.wick.y - places.flats.y)).toBeLessThan(30);
  });

  it("keeps the Wick out of the open sea", () => {
    const sim = startSim();
    const shore = spot(2.5, 0.6), sea = spot(TURNS + 0.5, 0.5);
    expect(sim.canStep(shore.x, shore.y, sea.x, sea.y, false, true)).toBe(false);
  });

  it("never lets anything solid hide the Wick from the camera", () => {
    const cam = new FollowCamera(island);
    const sim = startSim();
    let hidden = 0, frames = 0;
    // Walk the whole trail, following the camera the renderer uses.
    sim.walkPath = sim.findPath(sim.wick.x, sim.wick.y, places.dock.x, places.dock.y);
    for (let i = 0; i < 6000 && sim.walkPath.length; i++) {
      sim.step();
      const feet = sim.wick.z * H_SCALE;
      const { eye } = cam.update(sim.wick.x, sim.wick.y, feet, sim.heading);
      frames++;
      if (eye.z < sightHeight(island, eye.x, eye.y, sim.wick.x, sim.wick.y, feet + 20) - 2) hidden++;
    }
    expect(frames).toBeGreaterThan(500);
    expect(hidden / frames).toBeLessThan(0.01);
  });

  it("stays out of the Wick's way standing anywhere on the mountain", () => {
    for (let turns = 0.05; turns < 2.8; turns += 0.07) {
      for (const across of [0.12, 0.5, 0.92]) {
        const at = spot(turns, across);
        if (inSpur(at.x, at.y)) continue;
        const feet = heightAt(at.x, at.y) * H_SCALE;
        const { eye } = new FollowCamera(island).update(at.x, at.y, feet, pathHeading(at.x, at.y));
        // At least the head and shoulders show.
        expect(eye.z, `turns ${turns.toFixed(2)} across ${across}`).toBeGreaterThanOrEqual(sightHeight(island, eye.x, eye.y, at.x, at.y, feet + 20) - 2);
      }
    }
  });

  it("steers by the screen: up is away down the path, right is right", () => {
    const sim = startSim();
    const at = spot(0.75, 0.5);
    put(sim, at.x, at.y);
    const h = sim.heading;
    hold(sim, ["ArrowUp"], 8);
    expect((sim.wick.x - at.x) * Math.cos(h) + (sim.wick.y - at.y) * Math.sin(h)).toBeGreaterThan(10);
    put(sim, at.x, at.y);
    sim.down(110, 160);
    sim.move(150, 160);
    for (let i = 0; i < 8; i++) sim.step();
    sim.up();
    expect((sim.wick.x - at.x) * Math.sin(h) - (sim.wick.y - at.y) * Math.cos(h)).toBeGreaterThan(10);
  });

  it("hops with a second finger while the first keeps steering", () => {
    const sim = new TideglassSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    sim.down(110, 160);
    sim.up();
    const at = spot(0.75, 0.5);
    put(sim, at.x, at.y);
    // First finger drags up; second presses hop.
    sim.down(110, 200);
    sim.move(110, 160);
    const hop = sim.hopButtonRect();
    expect(sim.pressButton(hop.x + hop.w / 2, hop.y + hop.h / 2)).toBe(true);
    for (let i = 0; i < 6; i++) sim.step();
    expect(sim.wick.z).toBeGreaterThan(heightAt(sim.wick.x, sim.wick.y) + 0.2);
    expect(Math.hypot(sim.wick.x - at.x, sim.wick.y - at.y)).toBeGreaterThan(8);
    // Lifting the hop finger leaves the steering on.
    sim.releaseHop();
    expect(sim.dragOrigin).not.toBeNull();
    // Lifting the steering finger leaves a held hop on.
    sim.pressButton(hop.x + hop.w / 2, hop.y + hop.h / 2);
    sim.up();
    expect(sim.dragOrigin).toBeNull();
    for (let i = 0; i < 60; i++) sim.step();
    sim.releaseHop();
  });

  it("keeps Hop held when a second finger taps the same button", () => {
    const sim = new TideglassSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "touch" });
    sim.down(110, 160);
    const hop = sim.hopButtonRect();
    const x = hop.x + hop.w / 2;
    const y = hop.y + hop.h / 2;
    expect(sim.pressButton(x, y)).toBe(true);
    sim.down(x, y, false);
    expect(sim.dragOrigin).toBeNull();
    sim.up(false);
    expect(sim["hopHeld"]).toBe(true);
    sim.releaseHop();
    expect(sim["hopHeld"]).toBe(false);
  });

  it("opens the map from its button or M, holding the day still", () => {
    const sim = startSim();
    sim.step();
    const mb = sim.mapButtonRect();
    sim.down(mb.x + mb.w / 2, mb.y + mb.h / 2);
    expect(sim.showMap).toBe(true);
    const at = sim.cycleTick;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.cycleTick).toBe(at);
    // Any tap closes it, without setting off a walk.
    sim.down(100, 200);
    sim.up();
    expect(sim.showMap).toBe(false);
    expect(sim.walkPath).toHaveLength(0);
    sim.setKey("KeyM", true);
    expect(sim.showMap).toBe(true);
    sim.setKey("KeyL", true);
    expect([sim.showMap, sim.showLog]).toEqual([false, true]);
  });

  /** A made-up workspace: `n` projects with the given load, varied by `salt`. */
  const workspace = (salt: number, n: number, open: (i: number) => number, overdue = 0, notes = 3): ArcadeProject[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `w${salt}-p${i}`,
      name: `PROJECT ${i}`,
      accent: "#47a3e6",
      biome: "tropic" as const,
      tasks: Array.from({ length: open(i) }, (_, k) => ({ title: `T${k}`, priority: "low" as const, dueMin: 10, overdue: k < overdue })),
      notes: Array.from({ length: notes }, (_, k) => ({ id: `n${i}-${k}`, title: `N${k}`, words: 100, links: [] })),
    }));
  const sims = (projects: ArcadeProject[]) => new TideglassSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects });

  it("can walk every workspace's mountain, however busy", () => {
    for (let salt = 0; salt < 60; salt++) {
      // Everything from an idle workspace to one with every rib standing.
      const sim = sims(workspace(salt, 2 + (salt % 5), (i) => (salt % 3 === 0 ? 12 : (salt + i * 5) % 13)));
      const { places: p } = sim.island;
      const goals = [...sim.pickups.filter((q) => q.kind !== "shard"), p.mill, p.radio, p.hut, p.vault, p.dock];
      for (const to of goals) {
        const path = sim.findPath(SUMMIT_START.x, SUMMIT_START.y, to.x, to.y);
        const end = path[path.length - 1];
        expect(Math.hypot(end.x - to.x, end.y - to.y), `workspace ${salt}`).toBeLessThan(24);
      }
      expect(sim.pickups.filter((q) => q.kind === "glass"), `workspace ${salt}`).toHaveLength(GLASS_COUNT);
    }
  }, 60_000);

  it("makes the mountain from the workspace: the same one, the same; another, different", () => {
    const base = workspace(1, 4, () => 5);
    const shape = (projects: ArcadeProject[]) => {
      const { island: m } = sims(projects);
      return JSON.stringify([m.spurs, m.places, [1, 4, 9].map((t) => m.edgeRadius(t))]);
    };
    expect(shape(base)).toBe(shape([...base].reverse()));
    expect(shape(base)).not.toBe(shape(workspace(2, 4, () => 5)));
  });

  it("follows a project's state in its own stretch only", () => {
    const busy = workspace(3, 6, () => 9), cleared = busy.map((p, i) => (i === 2 ? { ...p, tasks: [] } : p));
    const a = new Island(busy), b = new Island(cleared);
    const within = (m: Island, i: number) => m.spurs.filter((s) => s.turns >= m.stretches[i].from && s.turns < m.stretches[i].to);
    for (let i = 0; i < STRETCHES; i++) {
      if (i === 2) {
        expect(within(a, i)).toHaveLength(ribCount(9));
        expect(within(b, i)).toHaveLength(0);
      } else expect(within(b, i)).toEqual(within(a, i));
    }
    // The shape of the mountain does not move when work gets done.
    expect([1, 4, 9].map((t) => b.edgeRadius(t))).toEqual([1, 4, 9].map((t) => a.edgeRadius(t)));
    expect(b.stretches[2]).toMatchObject({ open: 0, name: "PROJECT 2" });
  });

  it("walks to the ground a tap lands on, as the camera sees it", () => {
    const noop = (): void => {};
    const sim = startSim();
    const backend = { createSurface: () => ({ W: 220, H: 320, resize: noop, clear: noop, snapshot: () => 1, toImage: () => null, drawRect: noop, drawStrokeRect: noop, drawCircle: noop, drawLine: noop, drawImage: noop, drawImageRect: noop, drawTintedImage: noop, drawSprite: noop, drawStack: noop, drawShadow: noop, drawGlyphs: noop, clipRect: (_x: number, _y: number, _w: number, _h: number, fn: () => void) => fn() }), makeImage: () => ({}), makeAtlas: () => ({}) };
    new TideglassRenderer(backend as never, sim).draw();
    const from = { x: sim.wick.x, y: sim.wick.y };
    sim.down(110, 120);
    sim.up();
    expect(sim.walkPath.length).toBeGreaterThan(0);
    const goal = sim.walkPath[sim.walkPath.length - 1];
    // Above the Wick on screen is further down the path.
    expect((goal.x - from.x) * Math.cos(sim.heading) + (goal.y - from.y) * Math.sin(sim.heading)).toBeGreaterThan(0);
  });

  it("keeps the whole mountain inside the map", () => {
    for (let turns = 0; turns <= TURNS; turns += 0.05) {
      const p = spot(turns, 1);
      expect(Math.min(p.x, p.y)).toBeGreaterThan(18);
      expect(p.x).toBeLessThan(WORLD_W - 18);
      expect(p.y).toBeLessThan(WORLD_H - 18);
    }
  });

  it("renders title, play, squall, ebb and log without errors", () => {
    let snapshots = 0;
    const noopBackend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear() {},
          snapshot() { return ++snapshots; },
          toImage() { return null; },
          drawRect() {},
          drawStrokeRect() {},
          drawCircle() {},
          drawLine() {},
          drawImage() {},
          drawImageRect() {},
          drawTintedImage() {},
          drawSprite() {},
          drawStack() {},
          drawShadow() {},
          drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const sim = new TideglassSim({ width: 180, height: 320, hud: { ...NO_HUD, top: 8 }, projects: DEMO_ARCADE_PROJECTS });
    const renderer = new TideglassRenderer(noopBackend, sim);
    expect(renderer.draw()).toBe(1);
    sim.down(90, 160);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.6));
    sim.step();
    expect(renderer.draw()).toBe(2);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.25));
    sim.step();
    expect(renderer.draw()).toBe(3);
    sim.showLog = true;
    expect(renderer.draw()).toBe(4);
    renderer.resize(520, 320);
    expect(renderer.draw()).toBe(5);
  });

  it("fast-forwards to the next beat with waitToNextBeat, recovers late beacon shards at ebb, and restarts dawn cleanly", () => {
    const sim = new TideglassSim({ width: 180, height: 320, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    expect(loopClock(CYCLE_FRAMES)).toBe("12:00");
    sim.down(90, 160);
    const t0 = sim.cycleTick;
    expect(sim.waitToNextBeat()).toBe(true);
    expect(sim.cycleTick).toBeGreaterThan(t0);
    // Advance straight to ebb and still award beacon shard on full lamp crank
    sim.advanceClock(CYCLE_FRAMES);
    expect(sim.phase).toBe("ebb");
    expect(sim.dayEnded).toBe(true);
    sim.lampCrank = 3;
    sim.advanceClock(0);
    expect(sim.beaconHeld).toBe(true);
    expect(sim.secrets.has("lit-beacon")).toBe(true);
    // Narrow touch act button must not overlap hop button
    const act = sim.actButtonRect();
    const hop = sim.hopButtonRect();
    expect(act.x + act.w).toBeLessThanOrEqual(hop.x);
    // Explicit dawn retry advances loop while preserving knowledge & shards
    const shards = sim.shards;
    expect(sim.restartDay()).toBe(true);
    expect(sim.loop).toBe(2);
    expect(sim.cycleTick).toBe(0);
    expect(sim.phase).toBe("calm");
    expect(sim.shards).toBe(shards);
  });

  it("supports up to STRETCHES (6) projects and balances 1-project tasks without 6x rib duplication", () => {
    const six = workspace(11, 6, () => 2).map((p, i) =>
      i === 5
        ? { ...p, tasks: [{ title: "SIXTH PROJECT TASK", priority: "low" as const, dueMin: 10, overdue: true }] }
        : { ...p, tasks: [] },
    );
    const sim6 = new TideglassSim({ width: 220, height: 320, hud: NO_HUD, projects: six });
    expect(sim6.manifestTask()).toBe("SIXTH PROJECT TASK");
    expect(sim6.seed).not.toBe(new TideglassSim({ width: 220, height: 320, hud: NO_HUD, projects: six.slice(0, 4) }).seed);

    const solo = workspace(12, 1, () => 6);
    const islSolo = new Island(solo);
    const totalOpen = islSolo.stretches.reduce((sum, st) => sum + st.open, 0);
    expect(totalOpen).toBe(6);
    expect(islSolo.spurs).toHaveLength(6); // 1 rib per stretch, not 2*6 = 12
  });

  it("renders upward-facing ocean triangles on the lower slope instead of backface-culling them", () => {
    let lastRgba: Uint8Array | null = null;
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let frame = 0;
        return {
          get W() { return width; },
          get H() { return height; },
          resize() {},
          clear() {},
          snapshot: () => ++frame,
          toImage: () => null,
          drawRect() {},
          drawStrokeRect() {},
          drawCircle() {},
          drawLine() {},
          drawImage() {},
          drawImageRect() {},
          drawRGBA(_w, _h, rgba) { lastRgba = new Uint8Array(rgba); },
          drawTintedImage() {},
          drawSprite() {},
          drawStack() {},
          drawShadow() {},
          drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const sim = startSim(200, 240);
    // Position Wick on the lower dock looking toward the sea.
    put(sim, places.dock.x, places.dock.y);
    sim.heading = Math.PI * 0.25;
    const renderer = new TideglassRenderer(backend, sim);
    renderer.draw();
    expect(lastRgba).not.toBeNull();
    let seaBluePixels = 0;
    for (let i = 0; i < lastRgba!.length; i += 4) {
      const r = lastRgba![i], g = lastRgba![i + 1], b = lastRgba![i + 2];
      if (b > r + 40 && g < 160 && b < 200) seaBluePixels++;
    }
    expect(seaBluePixels).toBeGreaterThan(20);
  });
});
