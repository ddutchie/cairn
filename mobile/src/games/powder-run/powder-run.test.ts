import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { PowderRunRenderer } from "@cairn/shared/arcade/powder-run/render";
import { PowderRunSim, RUN_LEN, gradeRun, pipeHeightAt } from "@cairn/shared/arcade/powder-run/sim";

describe("PowderRunSim", () => {
  it("starts a project run and launches into air tricks", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    expect(sim.state).toBe("title");
    sim.down(110, 160);
    expect(sim.state).toBe("intro");
    for (let i = 0; i < 90; i++) sim.step();
    expect(sim.state).toBe("ride");

    const y0 = sim.rider.y;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.rider.y).toBeGreaterThan(y0);

    // Pop an ollie, then throw an air spin to build chain cleanly
    expect(sim.triggerAirTrick()).toBe(true);
    expect(sim.rider.air).toBe(true);
    sim.rider.vz = 3;
    expect(sim.triggerAirTrick("spin-l")).toBe(true);
    expect(sim.triggerAirTrick("flip")).toBe(false); // one trick at a time
    const before = sim.score;
    for (let i = 0; i < 200 && sim.rider.air; i++) sim.step();
    expect(sim.rider.air).toBe(false);
    expect(sim.chain).toBe(1);
    expect(sim.score).toBeGreaterThan(before);
    expect(sim.events).toContain("land");
  });

  it("bails a trick landed mid-rotation and ends the run after three", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    sim.items = [];
    for (let n = 0; n < 3; n++) {
      sim.rider.inv = 0;
      sim.triggerAirTrick(); // ollie: too short for a backflip
      sim.triggerAirTrick("flip");
      for (let i = 0; i < 60 && sim.rider.air; i++) sim.step();
      expect(sim.hearts).toBe(2 - n);
    }
    expect(sim.state).toBe("over");
    expect(sim.events).toContain("bail");
    // Retry rides the same project with full hearts.
    for (let i = 0; i < 60; i++) sim.step();
    sim.down(110, 160);
    expect(sim.state).toBe("intro");
    expect(sim.hearts).toBe(3);
  });

  it("counts air gems toward the grade only once a clean landing banks them", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    sim.items = [];
    const before = sim.collected;
    // Bailed: the held gem is lost, from the score and the grade.
    sim.triggerAirTrick();
    sim.triggerAirTrick("flip");
    sim.heldGems = 100;
    sim.heldCount = 1;
    for (let i = 0; i < 60 && sim.rider.air; i++) sim.step();
    expect(sim.collected).toBe(before);
    // Landed clean: it counts.
    sim.rider.inv = 0;
    sim.triggerAirTrick();
    sim.heldGems = 100;
    sim.heldCount = 1;
    for (let i = 0; i < 60 && sim.rider.air; i++) sim.step();
    expect(sim.collected).toBe(before + 1);
  });

  it("grades a run from collection, time and bails", () => {
    expect(gradeRun(10, 10, 0)).toBe("S");
    expect(gradeRun(8, 10, 1)).toBe("A");
    expect(gradeRun(5, 10, 2)).toBe("B");
    expect(gradeRun(1, 10, 0)).toBe("C");
  });

  it("carves higher on the halfpipe walls than the center floor", () => {
    expect(pipeHeightAt(80, 200)).toBeGreaterThan(pipeHeightAt(0, 200));
  });

  it("clears a project run at the finish", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    sim.rider.y = RUN_LEN - 2;
    sim.step();
    expect(sim.state).toBe("clear");
    expect(sim.events).toContain("clear");
    expect(sim.result?.grade).toMatch(/[SABC]/);
  });

  it("renders 3D halfpipe frames cleanly", () => {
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
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const renderer = new PowderRunRenderer(noopBackend, sim);
    expect(renderer.draw()).toBe(1);
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    expect(renderer.draw()).toBe(2);
  });

  it("grinds a rail into a held trick, and falls into a crevasse it did not jump", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    const r = sim.rider;
    sim.items = [{ id: 1, kind: "rail", x: 0, y: r.y + 20, pr: "low", title: "", taken: false }];
    r.x = 0;
    r.vx = 0;
    for (let i = 0; i < 30 && !sim.grinding; i++) sim.step();
    expect(sim.grinding).not.toBeNull();
    for (let i = 0; i < 300 && (sim.grinding || r.air); i++) sim.step();
    expect(sim.chain).toBe(1);

    sim.items = [{ id: 2, kind: "gap", x: 0, y: r.y + 20, pr: "urgent", title: "", taken: false }];
    r.x = 0;
    r.vx = 0;
    r.inv = 0;
    for (let i = 0; i < 30 && sim.hearts === 3; i++) sim.step();
    expect(sim.hearts).toBe(2);
  });

  it("blocks flat ollie+grab chain farming, gives launch grace frames, stacks 1080 spins, and separates boulders", () => {
    const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    // No boulder overlaps ramps, rails, or gaps
    const features = sim.items.filter((it) => it.kind === "ramp" || it.kind === "rail" || it.kind === "gap");
    for (const b of sim.items.filter((it) => it.kind === "boulder")) {
      for (const f of features) {
        if (f.kind === "rail") expect(b.y >= f.y - 25 && b.y <= f.y + 185 && Math.abs(b.x - f.x) < 22).toBe(false);
        else expect(Math.abs(b.y - f.y) < 40 && Math.abs(b.x - f.x) < 24).toBe(false);
      }
    }
    sim.down(110, 160);
    for (let i = 0; i < 90; i++) sim.step();
    sim.items = [];

    // Flat ollie + grab scores without raising chain
    sim.triggerAirTrick();
    sim.setKey("ArrowLeft", true); // inside launch grace: must NOT trigger spin-l
    sim.step();
    expect(sim.trick).toBeNull();
    sim.setKey("ArrowLeft", false);
    sim.triggerAirTrick("grab");
    for (let i = 0; i < 60 && sim.rider.air; i++) sim.step();
    expect(sim.chain).toBe(0);

    // Three spins in one big jump stack 360 -> 720 -> 1080
    sim.triggerAirTrick();
    sim.rider.vz = 8;
    for (let n = 0; n < 3; n++) {
      expect(sim.triggerAirTrick("spin-r")).toBe(true);
      for (let i = 0; i < 40 && sim.trick; i++) sim.step();
    }
    expect(sim.held).toContain("1080");
  });

  it("modulates chute bends/width by seed & biome and loops 1-project workspaces across >=3 runs", () => {
    const soloTundra = new PowderRunSim({
      width: 220,
      height: 320,
      hud: NO_HUD,
      projects: [{ id: "solo-ice", name: "SOLO ICE", accent: "#a8f4e8", biome: "tundra", tasks: [], notes: [] }],
    });
    const soloVolcano = new PowderRunSim({
      width: 220,
      height: 320,
      hud: NO_HUD,
      projects: [{ id: "solo-lava", name: "SOLO LAVA", accent: "#ff7242", biome: "volcano", tasks: [], notes: [] }],
    });
    expect(soloTundra.chuteCenterX(1600)).not.toBe(soloVolcano.chuteCenterX(1600));
    expect(soloTundra.chuteHalfW(800)).toBeGreaterThan(soloVolcano.chuteHalfW(800));
    expect(soloTundra.totalRuns).toBe(3);

    soloTundra.down(110, 160);
    for (let i = 0; i < 90; i++) soloTundra.step();
    soloTundra.rider.y = RUN_LEN - 2;
    soloTundra.step();
    expect(soloTundra.state).toBe("clear");
    for (let i = 0; i < 160; i++) soloTundra.step();
    expect(soloTundra.levelIdx).toBe(1);
    expect(soloTundra.state).toBe("intro");
  });

  it("lights each phase: high noon, low amber dusk/dawn, lamp pools at night", () => {
    const backend: PixelBackend<unknown, number> = {
      createSurface(width: number, height: number): PixelSurface<unknown, number> {
        return {
          get W() { return width; },
          get H() { return height; },
          resize() {},
          clear() {},
          snapshot: () => 1,
          toImage: () => null,
          drawRect() {}, drawStrokeRect() {}, drawCircle() {}, drawLine() {},
          drawImage() {}, drawImageRect() {}, drawTintedImage() {}, drawSprite() {},
          drawStack() {}, drawShadow() {}, drawGlyphs() {},
          clipRect(_x: number, _y: number, _w: number, _h: number, fn: () => void) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model: Model) => ({ model, image: {}, shadow: {} }),
    };
    type Lights = { sunDirX: number; sunDirZ: number; sunR: number; sunG: number; sunB: number; ambientR: number; points: unknown[] } | null;
    const rig = (levelIdx: number) => {
      const sim = new PowderRunSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.levelIdx = levelIdx;
      const renderer = new PowderRunRenderer(backend, sim) as unknown as { draw(): unknown; fb: { lights: Lights } };
      renderer.draw();
      return renderer.fb.lights!;
    };
    const noon = rig(0);
    const dusk = rig(1);
    const night = rig(2);
    const dawn = rig(3);
    expect(noon.sunDirZ).toBeGreaterThan(0.85);
    expect(noon.sunR).toBeCloseTo(noon.sunG, 1);
    // Dusk and dawn sit low on opposite horizons, amber not white.
    expect(dusk.sunDirZ).toBeLessThan(0.3);
    expect(dusk.sunDirX).toBeLessThan(-0.5);
    expect(dawn.sunDirX).toBeGreaterThan(0.5);
    expect(dusk.sunR - dusk.sunB).toBeGreaterThan(0.15);
    // Night hands to dim blue moonlight plus lamp pools (day has none).
    expect(night.sunR).toBeLessThan(0.2);
    expect(night.sunB).toBeGreaterThan(night.sunR);
    expect(night.points.length).toBeGreaterThan(1);
    expect(noon.points.length).toBe(1);
    // Night is darker overall than noon.
    expect(night.ambientR).toBeLessThan(noon.ambientR);
  });
});
