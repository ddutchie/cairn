import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS, type ArcadeProject } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { BasecampRenderer } from "@cairn/shared/arcade/basecamp/render";
import {
  BasecampSim,
  CYCLE_FRAMES,
  MONUMENT_SPARKS,
  MONUMENT_TIMBER,
  UPGRADE_TIMBER,
} from "@cairn/shared/arcade/basecamp/sim";

function startSim(width = 220, height = 320, inputMode: "touch" | "pointer" = "pointer", projects = DEMO_ARCADE_PROJECTS): BasecampSim {
  const sim = new BasecampSim({ width, height, hud: NO_HUD, inputMode, projects });
  sim.down(width / 2, height / 2);
  expect(sim.state).toBe("play");
  return sim;
}

describe("BasecampSim", () => {
  it("scales seeded procedural valley across 1, 5, and 8 projects deterministically", () => {
    const p1 = DEMO_ARCADE_PROJECTS.slice(0, 1);
    const p8: ArcadeProject[] = Array.from({ length: 8 }, (_, i) => ({
      id: `proj-${i}`,
      name: `CAMP ${i}`,
      accent: "#47a3e6",
      biome: "tropic",
      tasks: [{ title: `Task ${i}`, priority: "medium", dueMin: 60, overdue: i % 2 === 0 }],
      notes: [{ id: `n-${i}`, title: `Archive Note ${i}`, words: 120, links: [] }],
    }));

    const s1 = new BasecampSim({ width: 220, height: 320, hud: NO_HUD, projects: p1 });
    expect(s1.lodges).toHaveLength(1);
    expect(s1.worldW).toBe(420);

    const s8a = new BasecampSim({ width: 220, height: 320, hud: NO_HUD, projects: p8 });
    const s8b = new BasecampSim({ width: 220, height: 320, hud: NO_HUD, projects: p8 });
    expect(s8a.lodges).toHaveLength(8);
    expect(s8a.worldW).toBe(480);
    expect(s8a.seed).toBe(s8b.seed);
    expect(s8a.lodges.map((l) => [l.x, l.y])).toEqual(s8b.lodges.map((l) => [l.x, l.y]));
    expect(s8a.cairnPos).not.toEqual(s1.cairnPos);
  });

  it("grows a bramble from a known overdue workspace task", () => {
    const late = { title: "FILE THE TAX RETURN", priority: "high" as const, dueMin: -120, overdue: true };
    const projects = DEMO_ARCADE_PROJECTS.map((p, i) => (i === 0 ? { ...p, tasks: [late, ...p.tasks] } : p));
    const sim = new BasecampSim({ width: 220, height: 320, hud: NO_HUD, inputMode: "pointer", projects });
    const b = sim.brambles.find((x) => x.title === late.title);
    expect(b).toBeDefined();
    expect(b!.overdue).toBe(true);
  });

  it("moves the Warden with WASD, blocks solid obstacles, and quick-tap walks", () => {
    const sim = startSim(240, 320, "pointer");
    const startY = sim.warden.y;
    sim.setKey("ArrowDown", true);
    for (let i = 0; i < 12; i++) sim.step();
    sim.setKey("ArrowDown", false);
    expect(sim.warden.y).toBeGreaterThan(startY);

    // Quick tap to set walkTarget
    const beforeX = sim.warden.x;
    sim.down(200, 160);
    sim.up();
    for (let i = 0; i < 12; i++) sim.step();
    expect(sim.warden.x).toBeGreaterThan(beforeX);

    // Cannot walk straight through a lodge core
    const lodge = sim.lodges[0];
    sim.warden.x = lodge.x;
    sim.warden.y = lodge.y + 13;
    sim.setKey("KeyW", true);
    for (let i = 0; i < 20; i++) sim.step();
    sim.setKey("KeyW", false);
    expect(Math.hypot(sim.warden.x - lodge.x, sim.warden.y - lodge.y)).toBeGreaterThanOrEqual(10.5);
  });

  it("fast-forwards cleanly between Dawn, Noon, Dusk, and Night via Sundial / wait button / KeyT", () => {
    const sim = startSim();
    expect(sim.phase).toBe("dawn");

    const wb = sim.waitButtonRect();
    sim.down(wb.x + 4, wb.y + 4);
    expect(sim.phase).toBe("noon");

    sim.setKey("KeyT", true);
    expect(sim.phase).toBe("dusk");

    sim.warden.x = sim.sundialPos.x;
    sim.warden.y = sim.sundialPos.y + 10;
    sim.step();
    expect(sim.nearby?.kind).toBe("sundial");
    expect(sim.interact()).toBe(true);
    expect(sim.phase).toBe("night");

    expect(sim.waitToNextPhase()).toBe(true);
    expect(sim.phase).toBe("dawn");
    expect(sim.day).toBe(2);
    expect(sim.state).toBe("play");
  });

  it("drains the pond when Sluice opens and reveals the Sunken Chest at Night", () => {
    const sim = startSim();
    sim.warden.x = sim.sluicePos.x;
    sim.warden.y = sim.sluicePos.y + 10;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.sluiceOpen).toBe(true);
    expect(sim.causewayOpen).toBe(false);

    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.8));
    expect(sim.phase).toBe("night");
    expect(sim.causewayOpen).toBe(true);

    sim.warden.x = sim.chestPos.x;
    sim.warden.y = sim.chestPos.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.chestOpened).toBe(true);
    expect(sim.secrets.has("causeway")).toBe(true);
  });

  it("unlocks Dusk Broadcast when East Bell rings at Dusk and South Tower is tuned", () => {
    const sim = startSim();
    sim.advanceClock(Math.round(CYCLE_FRAMES * 0.55));
    expect(sim.phase).toBe("dusk");

    sim.warden.x = sim.bellPos.x;
    sim.warden.y = sim.bellPos.y + 10;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.duskBellRung).toBe(true);

    sim.warden.x = sim.radioPos.x;
    sim.warden.y = sim.radioPos.y + 10;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.secrets.has("dusk-bell")).toBe(true);
  });

  it("clears brambles, builds Workshops (Lvl 2) and Archive Monuments (Lvl 3), and awakens the Fifth Cairn", () => {
    const sim = startSim();
    const lb = sim.logButtonRect();
    sim.down(lb.x + 2, lb.y + 2);
    expect(sim.showLog).toBe(true);
    expect(sim.setKey("Escape", true)).toBe(true);
    expect(sim.showLog).toBe(false);
    expect(sim.setKey("Escape", true)).toBe(false);

    // Clear a bramble
    const bramble = sim.brambles[0];
    sim.warden.x = bramble.x;
    sim.warden.y = bramble.y;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(bramble.cleared).toBe(true);

    // Upgrade 3 lodges to Lvl 2 Workshops -> unlocks THRIVING VALLEY
    sim.timber = UPGRADE_TIMBER * 3 + MONUMENT_TIMBER;
    sim.sparks = MONUMENT_SPARKS + 3;
    for (let i = 0; i < 3; i++) {
      const l = sim.lodges[i];
      sim.warden.x = l.x;
      sim.warden.y = l.y + 12;
      sim.step();
      expect(sim.interact()).toBe(true);
      expect(l.level).toBe(2);
    }
    expect(sim.secrets.has("workshops")).toBe(true);

    // Raise lodge 0 into a Lvl 3 Archive Monument -> unlocks VALLEY ARCHIVE
    const archive = sim.lodges[0];
    sim.warden.x = archive.x;
    sim.warden.y = archive.y + 12;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(archive.level).toBe(3);
    expect(sim.monumentsCount).toBe(1);
    expect(sim.secrets.has("monument")).toBe(true);

    // Awaken Fifth Cairn with 3 sparks + >=2 secrets
    sim.warden.x = sim.cairnPos.x;
    sim.warden.y = sim.cairnPos.y + 10;
    sim.step();
    expect(sim.interact()).toBe(true);
    expect(sim.cairnAwakened).toBe(true);
    expect(sim.secrets.has("cairn")).toBe(true);
    expect(sim.score).toBeGreaterThan(1000);
  });

  it("centers wide viewports and never calls drawImageRect with negative source coordinates during shake", () => {
    let snapshots = 0;
    const srcCoords: { sx: number; sy: number }[] = [];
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
          drawImageRect(_img, sx, sy) { srcCoords.push({ sx, sy }); },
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

    const sim = new BasecampSim({ width: 180, height: 320, hud: { ...NO_HUD, top: 8 }, projects: DEMO_ARCADE_PROJECTS });
    const renderer = new BasecampRenderer(noopBackend, sim);
    expect(renderer.draw()).toBe(1);

    // Wide Duo layout centers valley (camX < 0) and clamps drawImageRect safely even with active shake
    sim.down(90, 160);
    sim.warden.x = 24;
    sim.shake = 6;
    sim.step();
    renderer.resize(520, 320);
    expect(sim.camX).toBeLessThan(0);
    expect(renderer.draw()).toBe(2);

    sim.showLog = true;
    expect(renderer.draw()).toBe(3);

    for (const c of srcCoords) {
      expect(c.sx).toBeGreaterThanOrEqual(0);
      expect(c.sy).toBeGreaterThanOrEqual(0);
    }
  });
});
