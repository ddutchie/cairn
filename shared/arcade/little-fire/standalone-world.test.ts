import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { arcadeFx, DEFAULT_ARCADE_FX, setArcadeFx } from "../pixel/fx-settings";
import { LittleFireSim } from "./sim";
import { generateStandaloneWorld } from "./standalone-world";

describe("standalone world & controller input", () => {
  it("generates deterministic lore regions for a fixed seed", () => {
    const a = generateStandaloneWorld(42);
    const b = generateStandaloneWorld(42);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(4);
    expect(a.length).toBeLessThanOrEqual(6);
    for (const p of a) {
      expect(p.tasks.length).toBeGreaterThanOrEqual(3);
      expect(p.notes.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("uses non-workspace data in standalone mode and re-seeds on a new run", () => {
    const sim = new LittleFireSim({ width: 320, height: 180, standalone: true });
    expect(sim.projects).not.toEqual(DEMO_DATA.projects);
    const titleIds = sim.projects.map((p) => p.id);

    sim.startGame();
    expect(sim.state).toBe("play");
    expect(sim.projects.map((p) => p.id)).not.toEqual(titleIds);
  });

  it("preserves saved projects when continuing a standalone save", () => {
    const first = new LittleFireSim({ width: 320, height: 180, standalone: true });
    first.startGame();
    const savedProjects = first.projects.map((p) => p.id);
    let captured: unknown = null;
    first.suspend();
    first.persist((save) => {
      captured = save;
      return true;
    });
    expect(captured).toBeTruthy();

    const resumed = new LittleFireSim({
      width: 320,
      height: 180,
      standalone: true,
      save: captured,
    });
    expect(resumed.savedRun).not.toBeNull();
    expect(resumed.continueRun()).toBe(true);
    expect(resumed.state).toBe("play");
    expect(resumed.projects.map((p) => p.id)).toEqual(savedProjects);
  });

  it("respects deadzone and moves the hero with analog stick input", () => {
    const sim = new LittleFireSim({ width: 320, height: 180, standalone: true });
    sim.startGame();
    const x0 = sim.hero.x;
    const y0 = sim.hero.y;

    // Inside deadzone (0.16): no movement
    sim.setStick(0.08, 0.05);
    for (let i = 0; i < 6; i++) sim.step();
    expect(sim.hero.x).toBeCloseTo(x0, 3);
    expect(sim.hero.y).toBeCloseTo(y0, 3);

    // Outside deadzone: moves smoothly along arbitrary 360-degree stick angle (22.5 deg)
    const angle = Math.PI / 8;
    sim.setStick(Math.cos(angle), Math.sin(angle));
    for (let i = 0; i < 12; i++) sim.step();
    const dx = sim.hero.x - x0;
    const dy = sim.hero.y - y0;
    expect(Math.hypot(dx, dy)).toBeGreaterThan(1);
    // Heading should match the 22.5° stick vector, not snap to 0° or 45°
    expect(Math.atan2(dy, dx)).toBeCloseTo(angle, 1);

    // Release stick
    sim.setStick(0, 0);
  });

  it("clears held movement keys and stick when opening a menu", () => {
    const sim = new LittleFireSim({ width: 320, height: 180, standalone: true });
    sim.startGame();

    // Hold left via keyboard AND stick, then open Map while still held
    sim.setKey("ArrowLeft", true);
    sim.setStick(-1, 0);
    sim.setKey("KeyM", true);
    sim.setKey("KeyM", false);
    expect(sim.showMap).toBe(true);

    // Release ArrowLeft while map is open, then close map
    sim.setKey("ArrowLeft", false);
    sim.setKey("Escape", true);
    sim.setKey("Escape", false);
    expect(sim.showMap).toBe(false);

    // Hero must remain stationary after closing the menu
    const xAfter = sim.hero.x;
    const yAfter = sim.hero.y;
    for (let i = 0; i < 12; i++) sim.step();
    expect(sim.hero.x).toBeCloseTo(xAfter, 3);
    expect(sim.hero.y).toBeCloseTo(yAfter, 3);
  });

  it("opens and navigates the live Graphics Settings menu", () => {
    setArcadeFx({ ...DEFAULT_ARCADE_FX, quality: "high" });
    const sim = new LittleFireSim({ width: 320, height: 180, standalone: true });
    sim.setControllerConnected(true);
    expect(sim.controllerConnected).toBe(true);

    // Open on title screen via KeyG
    sim.setKey("KeyG", true);
    expect(sim.showSettings).toBe(true);
    expect(sim.settingsFocus).toBe(0);

    // Row 0 is QUALITY: high -> low on Right/A
    sim.setKey("ArrowRight", true);
    expect(arcadeFx().quality).toBe("low");

    // Move down to RESOLUTION (crisp: 0 -> 2 -> 4)
    sim.setKey("ArrowDown", true);
    expect(sim.settingsFocus).toBe(1);
    sim.setKey("Space", true);
    expect(arcadeFx().crisp).toBe(2);

    // Close via Escape (controller B)
    sim.setKey("Escape", true);
    expect(sim.showSettings).toBe(false);

    // Restore defaults
    setArcadeFx({ ...DEFAULT_ARCADE_FX });
  });
});
