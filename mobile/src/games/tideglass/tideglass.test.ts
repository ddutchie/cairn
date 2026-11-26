import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS, type ArcadeProject } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { TideglassRenderer } from "@cairn/shared/arcade/tideglass/render";
import {
  CHEST_POS,
  CLIFFS,
  CYCLE_FRAMES,
  isSea,
  GLASS_COUNT,
  GLASS_PER_TIER,
  RAMP_LENGTH,
  levelOf,
  lipY,
  CULPRIT_DOCK,
  DOCK_POS,
  MOVE_F,
  MOVE_GRACE,
  HUT_POS,
  LIGHTHOUSE_POS,
  MILL_POS,
  RADIO_POS,
  SUMMIT_START,
  TRAIL,
  TideglassSim,
  VAULT_POS,
  WORLD_W,
  altZone,
  heightAt,
  seedFromWorkspace,
  trailDist,
} from "@cairn/shared/arcade/tideglass/sim";
import { project } from "@cairn/shared/arcade/pixel/volume";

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

  it("falls from summit to shore: height drops and zones read top to bottom", () => {
    expect(heightAt(540, 120)).toBeGreaterThan(heightAt(540, 640));
    expect(heightAt(540, 640)).toBeGreaterThan(heightAt(540, 1180));
    expect(altZone(heightAt(540, 120))).toBe("PEAK");
    expect(altZone(heightAt(540, 640))).toBe("ALPINE");
    expect(altZone(heightAt(540, 1180))).toBe("SHORE");
    expect(trailDist(TRAIL[2].x, TRAIL[2].y)).toBeLessThan(1);
  });

  it("runs one journey with no reset: the day holds at ebb", () => {
    const sim = startSim();
    expect(sim.wick.x).toBe(SUMMIT_START.x);
    expect(sim.wick.y).toBe(SUMMIT_START.y);
    sim.wick.x = 540;
    sim.wick.y = 1180;
    sim.step();
    expect(sim.visitedZones.has("SHORE")).toBe(true);
    sim.advanceClock(CYCLE_FRAMES + 10);
    expect(sim.loop).toBe(1);
    expect(sim.phase).toBe("ebb");
    // No reset: the wick and its notebook persist.
    expect(sim.wick.x).toBe(540);
    expect(sim.visitedZones.has("SHORE")).toBe(true);
    expect(sim.dayEnded).toBe(true);
  });

  const [first] = CLIFFS;
  const canyon = (first.gap0 + first.gap1) / 2;

  /** Holds one arrow for a while and reports where the Wick ends up. */
  const hold = (sim: TideglassSim, key: "ArrowUp" | "ArrowDown", frames: number): number => {
    sim.setKey(key, true);
    for (let i = 0; i < frames; i++) sim.step();
    sim.setKey(key, false);
    return sim.wick.y;
  };
  const put = (sim: TideglassSim, x: number, y: number): void => {
    Object.assign(sim.wick, { x, y, z: heightAt(x, y), vz: 0, air: 0 });
  };

  it("stops walkers at a cliff both ways; the canyon goes through", () => {
    const sim = startSim();
    put(sim, 120, 250);
    expect(levelOf(sim.wick.x, hold(sim, "ArrowDown", 90))).toBe(0);
    put(sim, 120, 340);
    expect(levelOf(sim.wick.x, hold(sim, "ArrowUp", 90))).toBe(1);
    put(sim, canyon, 190);
    expect(hold(sim, "ArrowDown", 90)).toBeGreaterThan(first.y);
    expect(hold(sim, "ArrowUp", 120)).toBeLessThan(first.y - RAMP_LENGTH);
  });

  it("cannot reach the shore by holding downhill and hopping", () => {
    for (let x = 40; x < WORLD_W - 40; x += 40) {
      const sim = startSim();
      put(sim, x, 150);
      sim.setKey("ArrowDown", true);
      for (let i = 0; i < 900; i++) {
        sim.setKey("KeyJ", i % 40 < 30);
        sim.step();
      }
      // Standing in a canyon's line carries you one ledge down, never to the bottom.
      expect(levelOf(sim.wick.x, sim.wick.y)).toBeLessThanOrEqual(1);
    }
  });

  it("drops each cliff by its own canyon, alternating sides", () => {
    for (let i = 1; i < CLIFFS.length; i++) {
      const a = CLIFFS[i - 1], b = CLIFFS[i];
      expect(Math.abs((a.gap0 + a.gap1) / 2 - (b.gap0 + b.gap1) / 2)).toBeGreaterThan(300);
    }
    for (const c of CLIFFS) expect(heightAt(100, c.y - 40) - heightAt(100, c.y + 40)).toBeGreaterThan(0.5);
  });

  it("lets a patched oilskin glide off a cliff, but never up one", () => {
    const sim = startSim();
    const jumpOff = (): number => {
      put(sim, 120, 255);
      sim.setKey("ArrowDown", true);
      sim.setKey("KeyJ", true);
      for (let i = 0; i < 70; i++) sim.step();
      sim.setKey("ArrowDown", false);
      sim.setKey("KeyJ", false);
      return levelOf(sim.wick.x, sim.wick.y);
    };
    expect(jumpOff()).toBe(0);
    sim.glass = GLASS_PER_TIER;
    expect(jumpOff()).toBe(1);
    expect(sim.canStep(120, 300, 120, 250, false, true)).toBe(false);
  });

  it("can walk to every piece of sea glass and every place", () => {
    const sim = startSim();
    const spots = [...sim.pickups.filter((p) => p.kind !== "shard"), MILL_POS, RADIO_POS, HUT_POS, VAULT_POS, DOCK_POS];
    for (const spot of spots) {
      const path = sim.findPath(SUMMIT_START.x, SUMMIT_START.y, spot.x, spot.y);
      const end = path[path.length - 1];
      expect(Math.hypot(end.x - spot.x, end.y - spot.y)).toBeLessThan(24);
    }
    expect(sim.pickups.filter((p) => p.kind === "glass")).toHaveLength(GLASS_COUNT);
  });

  it("walks islanders along the trail instead of through cliffs", () => {
    const sim = startSim();
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.5));
    const prev = new Map(sim.npcs.map((n) => [n.id, { x: n.x, y: n.y }]));
    for (let i = 0; i < 200; i++) {
      sim.step();
      for (const n of sim.npcs) {
        expect(n.x).toBeGreaterThanOrEqual(10);
        expect(n.x).toBeLessThanOrEqual(WORLD_W + 60);
        const p = prev.get(n.id)!;
        // A cliff is only ever crossed inside its canyon.
        for (const c of CLIFFS) {
          if (p.y < lipY(c, p.x) !== n.y < lipY(c, n.x)) {
            expect(n.x).toBeGreaterThanOrEqual(c.gap0 - 2);
            expect(n.x).toBeLessThanOrEqual(c.gap1 + 2);
          }
        }
        prev.set(n.id, { x: n.x, y: n.y });
      }
    }
  });

  it("locks the sluice at 0:40 unless jammed with driftwood gear", () => {
    const sim = startSim();
    sim.wick.x = MILL_POS.x - 22;
    sim.wick.y = MILL_POS.y + 26;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.hasGear).toBe(true);
    sim.wick.x = MILL_POS.x;
    sim.wick.y = MILL_POS.y + 10;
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
    sim.wick.x = RADIO_POS.x;
    sim.wick.y = RADIO_POS.y + 10;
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
      sim.wick.x = DOCK_POS.x;
      sim.wick.y = DOCK_POS.y;
      sim.step();
    }
    return sim.moveFired;
  };

  it("only lets you witness the scheduled move once the culprit is at the crate", () => {
    for (const culprit of [0, 1, 2, 3]) {
      const sim = startSim();
      sim.culprit = culprit;
      sim.wick.x = DOCK_POS.x;
      sim.wick.y = DOCK_POS.y;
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
    sim.wick.x = DOCK_POS.x;
    sim.wick.y = DOCK_POS.y;
    sim.step();
    expect(sim.moveAt).toBeGreaterThan(0);
    stepToMove(sim, 900 + MOVE_GRACE + 10);
    expect(sim.moveFired).toBe(true);
    if (sim.witnessedMove) expect(sim.culpritAtDock).toBe(true);
  });

  it("lets the crate go unseen when the culprit never makes it, and the ledger still names them", () => {
    const sim = startSim();
    sim.wick.x = DOCK_POS.x;
    sim.wick.y = DOCK_POS.y;
    Object.assign(sim.npcs[sim.culprit], { x: 540, y: 200 });
    // Jump past the move and its grace without the culprit walking (no steps).
    sim.advanceClock(Math.round(CYCLE_FRAMES * MOVE_F) + MOVE_GRACE + 1);
    expect(sim.moveFired).toBe(true);
    expect(sim.witnessedMove).toBe(false);
  });

  it("witnesses the crate move and reports it at the hut", () => {
    const sim = startSim();
    sim.wick.x = DOCK_POS.x;
    sim.wick.y = DOCK_POS.y;
    Object.assign(sim.npcs[sim.culprit], CULPRIT_DOCK);
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.46));
    expect(sim.crateAtDock).toBe(false);
    expect(sim.witnessedMove).toBe(true);
    const hut = (sim as any).findNearby ?? null;
    void hut;
    sim.wick.x = HUT_POS.x;
    sim.wick.y = HUT_POS.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.secrets.has("moved-crate")).toBe(true);
  });

  it("holds the beacon through the squall and opens the ebb chest", () => {
    const sim = startSim();
    // Jam first so the ebb causeway can open.
    sim.hasGear = true;
    sim.wick.x = MILL_POS.x;
    sim.wick.y = MILL_POS.y + 8;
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
    sim.wick.x = CHEST_POS.x;
    sim.wick.y = CHEST_POS.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.chestOpened).toBe(true);
  });

  it("awakens the vault with 3 shards and 2 secrets", () => {
    const sim = startSim();
    sim.shards = 3;
    sim.secrets.add("stayed-bridge");
    sim.secrets.add("lit-beacon");
    sim.wick.x = VAULT_POS.x;
    sim.wick.y = VAULT_POS.y + 8;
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
    sim.wick.x = VAULT_POS.x;
    sim.wick.y = VAULT_POS.y + 8;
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

  it("tracks a full tap-walk down the fall line", () => {
    const sim = startSim();
    sim.wick.x = 540;
    sim.wick.y = 200;
    sim.step();
    sim.walkPath = sim.findPath(540, 200, 540, 1180);
    expect(sim.walkPath.length).toBeGreaterThan(0);
    const onScreen = (): boolean => {
      const p = project(sim.wick.x, sim.wick.y, heightAt(sim.wick.x, sim.wick.y));
      return p.vx >= sim.camVX && p.vx <= sim.camVX + sim.W && p.vy >= sim.camVY && p.vy <= sim.camVY + sim.H;
    };
    for (let i = 0; i < 1500 && sim.walkPath.length; i++) {
      sim.step();
      expect(onScreen()).toBe(true);
    }
    // Stops at the shore: the causeway to the flats is under water until ebb.
    expect(sim.walkPath.length).toBe(0);
    expect(isSea(sim.wick.x, sim.wick.y)).toBe(false);
    expect(Math.hypot(sim.wick.x - 540, sim.wick.y - 1180)).toBeGreaterThan(80);

    // At ebb (with the sluice jammed open) the stones are bare and the walk reaches the flats.
    sim.jammed = true;
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.85));
    sim.walkPath = sim.findPath(sim.wick.x, sim.wick.y, 540, 1180);
    for (let i = 0; i < 1500 && sim.walkPath.length; i++) sim.step();
    expect(Math.hypot(sim.wick.x - 540, sim.wick.y - 1180)).toBeLessThan(40);
  });

  it("keeps the Wick out of the open sea", () => {
    const sim = startSim();
    sim.wick.x = 600;
    sim.wick.y = 985;
    expect(sim.canStep(600, 985, 1040, 1300)).toBe(false);
    expect(sim.canStep(640, 1010, 650, 1020)).toBe(!isSea(650, 1020));
  });

  it("keeps the wick on screen everywhere on the map", () => {
    const sim = startSim();
    const spots: [number, number][] = [
      [540, 170], [240, 420], [840, 420], [540, 640], [220, 900],
      [850, 1030], [540, 1180], [60, 60], [1020, 1260], [1020, 100], [60, 1260],
    ];
    for (const [x, y] of spots) {
      sim.wick.x = x;
      sim.wick.y = y;
      sim.step();
      const p = project(x, y, heightAt(x, y));
      expect(p.vx).toBeGreaterThanOrEqual(sim.camVX);
      expect(p.vx).toBeLessThanOrEqual(sim.camVX + sim.W);
      expect(p.vy).toBeGreaterThanOrEqual(sim.camVY);
      expect(p.vy).toBeLessThanOrEqual(sim.camVY + sim.H);
    }
  });

  it("frames the summit vista: lighthouse and trailhead on screen", () => {
    for (const [W, H] of [[220, 320], [180, 320], [520, 320]] as const) {
      const sim = new TideglassSim({ width: W, height: H, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.down(W / 2, H / 2);
      for (const [x, y] of [[LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y], [SUMMIT_START.x, SUMMIT_START.y], [TRAIL[1].x, TRAIL[1].y]] as const) {
        const p = project(x, y, heightAt(x, y));
        // Sprites have width; allow a few px of bleed at the frame edge.
        expect(p.vx).toBeGreaterThanOrEqual(sim.camVX - 4);
        expect(p.vx).toBeLessThanOrEqual(sim.camVX + W + 4);
        expect(p.vy).toBeGreaterThanOrEqual(sim.camVY - 4);
        expect(p.vy).toBeLessThanOrEqual(sim.camVY + H + 4);
      }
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
});
