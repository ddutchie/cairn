import { describe, expect, it } from "vitest";
import { makeModel } from "../pixel/models";
import { Framebuffer3D, makeCam3D, meshFromModel } from "../pixel/raster3d";
import { NO_HUD } from "../pixel/hud";
import { drawGlint, drawOutline, GLINT_PERIOD, glintAt } from "./passes/usable";
import { caveUsables, valleyUsables } from "./passes/usables";
import { startOnDay } from "./realm-start";
import { LittleFireSim } from "./sim";

const mesh = meshFromModel(makeModel(6, 6, 6, () => "#884422"), 2);
const spot = { mesh, x: 0, y: 0, z: 0, yaw: 0.3, scale: 1 };

/** Pixels that change when `mark` is drawn over the block, and how many of those lay outside it. */
function marked(mark: (fb: Framebuffer3D, cam: ReturnType<typeof makeCam3D>) => void) {
  const fb = new Framebuffer3D(96, 96), cam = makeCam3D({ x: 0, y: -40, z: 40 }, { x: 0, y: 0, z: 6 }, 96, 96);
  fb.clearSky(0, 0, 0, 0, 0, 0);
  const sky = fb.buf32.slice();
  fb.drawMesh(cam, mesh, 0, 0, 0, spot.yaw);
  const block = fb.buf32.slice();
  mark(fb, cam);
  let on = 0, off = 0;
  fb.buf32.forEach((v, i) => { if (v !== block[i]) { if (block[i] === sky[i]) off++; else on++; } });
  return { on, off };
}

describe("marks on usable things", () => {
  it("sweeps a band across the thing and leaves the rest of it alone", () => {
    const area = marked((fb, cam) => { for (let i = 0; i <= 40; i++) drawGlint(fb, cam, spot, i / 40); }).on;
    const band = marked((fb, cam) => drawGlint(fb, cam, spot, 0.5)).on;
    expect(band).toBeGreaterThan(20);
    expect(band).toBeLessThan(area * 0.5);
    expect(marked((fb, cam) => drawGlint(fb, cam, spot, 0)).on).toBe(0);
  });

  it("outlines round the thing, not over its faces", () => {
    const { on, off } = marked((fb, cam) => drawOutline(fb, cam, spot, true));
    expect(off).toBeGreaterThan(40);
    expect(on).toBeLessThan(off * 0.3);
  });

  it("glints once a period", () => {
    const ticks = Array.from({ length: GLINT_PERIOD }, (_, t) => glintAt(t, -48, 120)).filter(k => k !== null);
    expect(ticks.length).toBeLessThan(GLINT_PERIOD / 4);
    expect(ticks.length).toBeGreaterThan(20);
  });
});

describe("what is marked", () => {
  const valley = () => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch" });
    startOnDay(sim, 13);
    sim.step();
    sim.storyCard = null;
    return sim;
  };
  const stand = (sim: LittleFireSim, x: number, y: number) => Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
  const seen = (sim: LittleFireSim) =>
    valleyUsables({ sim, cx: sim.hero.x, cy: sim.hero.y, propR2: 260 ** 2, pitUnlit: mesh, pitBaseZ: () => 0 });
  const inReach = (sim: LittleFireSim) => (sim.cave ? caveUsables(sim, mesh) : seen(sim)).filter(u => u.near);

  it("is the thing the valley's button uses, one at a time", () => {
    const sim = valley(), door = sim.caveEntrance!, root = sim.realmSystem.root!;
    for (const at of [door, root]) {
      stand(sim, at.x, at.y - 10);
      expect(inReach(sim).map(u => [u.spot.x, u.spot.y])).toEqual([[at.x, at.y]]);
    }
    sim.hero.wood = 0;
    const stone = sim.rocks.find(r => r.kind === "runestone")!;
    stand(sim, stone.x, stone.y - 12);
    expect(inReach(sim).map(u => u.spot.x)).toEqual([stone.x]);
  });

  it("points at the fire pit only while it is out", () => {
    const sim = valley();
    sim.hero.wood = 4;
    sim.fire.fuel = 30;
    stand(sim, sim.fire.x + 16, sim.fire.y - 16);
    expect(inReach(sim)[0].named).toBe(true);
    Object.assign(sim.fire, { lit: false, fuel: 0 });
    expect(inReach(sim)[0].named).toBe(false);
  });

  it("marks a burned village's beams until they are pried loose", () => {
    const sim = valley();
    sim.hero.wood = 0;
    sim.village!.burned = true;
    const beams = sim.village!.cottages.flatMap(c => c.beams), beam = beams.find(b => b.hp > 0)!;
    stand(sim, beam.x, beam.y - 10);
    const near = sim.nearbyBeam!;
    expect(inReach(sim).map(u => [u.spot.x, u.spot.y])).toEqual([[near.x, near.y]]);
    for (const b of beams) b.hp = 0;
    expect(inReach(sim)).toEqual([]);
  });

  it("marks a cave's levers, greys a gate that will not open, and keeps cracked walls secret", () => {
    const sim = valley(), door = sim.caveEntrance!;
    stand(sim, door.x, door.y - 5);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!, { sluice } = cave;
    stand(sim, sluice.x, sluice.y - 16);
    expect(inReach(sim).map(u => u.spot.x)).toEqual([sluice.x]);
    cave.sluice.drained = true;
    expect(inReach(sim).filter(u => u.spot.x === sluice.x)).toEqual([]);
    const locked = cave.gates.find(g => g.lock && !g.openFromFar)!;
    Object.assign(sim.hero, { x: locked.x, y: locked.y - 14, z: locked.z });
    expect(inReach(sim).map(u => u.can)).toEqual([false]);
    const wall = cave.rooms.flatMap(r => r.secrets)[0];
    expect(wall).toBeDefined();
    expect(caveUsables(sim, mesh).some(u => u.spot.x === wall.x && u.spot.y === wall.y)).toBe(false);
  });
});
