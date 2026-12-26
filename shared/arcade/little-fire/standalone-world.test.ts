import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { arcadeFx, DEFAULT_ARCADE_FX, setArcadeFx } from "../pixel/fx-settings";
import { LittleFireSim } from "./sim";
import { generateStandaloneWorld, OMEN_LENGTH } from "./standalone-world";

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
    setArcadeFx({ ...DEFAULT_ARCADE_FX, quality: "high", crisp: 0, res3d: "game", upscale: false });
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

    // Move down to RESOLUTION (PIXEL -> TAAU 67% -> NATIVE)
    sim.setKey("ArrowDown", true);
    expect(sim.settingsFocus).toBe(1);
    sim.setKey("Space", true);
    expect(arcadeFx()).toMatchObject({ crisp: 3, res3d: "full", upscale: true, taa: true });
    sim.setKey("Space", false);
    sim.setKey("Space", true);
    expect(arcadeFx()).toMatchObject({ crisp: 2, res3d: "full", upscale: false });

    // Close via Escape (controller B)
    sim.setKey("Escape", true);
    expect(sim.showSettings).toBe(false);

    // Restore defaults
    setArcadeFx({ ...DEFAULT_ARCADE_FX });
  });

  it("navigates title screen GFX, NEW RUN, and shortcuts with controller and Siri Remote", () => {
    const first = new LittleFireSim({ width: 418, height: 240, standalone: true });
    first.startGame();
    let captured: unknown = null;
    first.suspend();
    first.persist((save) => {
      captured = save;
      return true;
    });

    const sim = new LittleFireSim({
      width: 418,
      height: 240,
      standalone: true,
      controller: "remote",
      save: captured,
    });
    expect(sim.titleFocus).toBe("class");

    // Swipe Up on Siri Remote focuses GFX pill; OK (Space) opens Graphics Settings; Play/Pause (KeyC) closes it
    sim.setKey("ArrowUp", true);
    expect(sim.titleFocus).toBe("gfx");
    sim.setKey("Space", true);
    expect(sim.showSettings).toBe(true);
    sim.setKey("KeyC", true);
    expect(sim.showSettings).toBe(false);

    // Swipe Down back to class, then Down again to NEW RUN
    sim.setKey("ArrowDown", true);
    expect(sim.titleFocus).toBe("class");
    sim.setKey("ArrowDown", true);
    expect(sim.titleFocus).toBe("new-run");
    sim.setKey("Space", true);
    expect(sim.confirmNewRun).toBe(true);
    // Back (Escape) cancels confirmNewRun and returns focus to class
    sim.setKey("Escape", true);
    expect(sim.confirmNewRun).toBe(false);
    expect(sim.titleFocus).toBe("class");

    // Gamepad Menu (KeyM) and Y (KeyC) also open and close Graphics Settings on title
    sim.setControllerConnected("gamepad");
    sim.setKey("KeyM", true);
    expect(sim.showSettings).toBe(true);
    sim.setKey("KeyM", true);
    expect(sim.showSettings).toBe(false);
    sim.setKey("KeyC", true);
    expect(sim.showSettings).toBe(true);
    sim.setKey("Escape", true);
    expect(sim.showSettings).toBe(false);
  });

  it("unifies Map and Hero into a single tabbed menu with direct tab shortcuts and WASD support", () => {
    const sim = new LittleFireSim({ width: 418, height: 240, standalone: true });
    sim.startGame();

    // KeyM opens the unified menu directly on the WORLD page
    sim.setKey("KeyM", true);
    sim.setKey("KeyM", false);
    expect(sim.showSheet).toBe(true);
    expect(sim.showMap).toBe(true);
    expect(sim.sheetTab).toBe("world");

    // Down moves through the places; TabPrev (LB / Shift+Tab) goes back to the hero
    sim.npcs[0].discovered = true;
    const before = sim.chosenPlace.id;
    sim.setKey("KeyS", true);
    expect(sim.chosenPlace.id).not.toBe(before);
    sim.setKey("TabPrev", true);
    sim.setKey("TabPrev", false);
    expect(sim.sheetTab).toBe("hero");
    expect(sim.showMap).toBe(false);

    // KeyM from another tab jumps straight to MAP; KeyM on MAP closes the menu
    sim.setKey("KeyM", true);
    sim.setKey("KeyM", false);
    expect(sim.showSheet).toBe(true);
    expect(sim.sheetTab).toBe("world");
    sim.setKey("KeyM", true);
    sim.setKey("KeyM", false);
    expect(sim.showSheet).toBe(false);
    expect(sim.showMap).toBe(false);

    // Opening HERO after closing MAP opens on the HERO tab (not lingering on MAP)
    sim.setKey("KeyC", true);
    sim.setKey("KeyC", false);
    expect(sim.showSheet).toBe(true);
    expect(sim.sheetTab).toBe("hero");
    sim.setKey("KeyC", true);
    sim.setKey("KeyC", false);
    expect(sim.showSheet).toBe(false);
  });

  it("hides the in-game GFX menu, tab, and shortcuts when nativeHideGraphicsMenu is set (embedded iOS)", () => {
    const g = globalThis as { nativeHideGraphicsMenu?: boolean };
    g.nativeHideGraphicsMenu = true;
    try {
      const sim = new LittleFireSim({ width: 418, height: 240, standalone: false });
      expect(sim.hideGraphicsMenu).toBe(true);

      // Title screen: Up skips GFX, shortcuts and tap don't open settings
      sim.setKey("ArrowUp", true);
      expect(sim.titleFocus).toBe("class");
      sim.setKey("KeyG", true);
      sim.setKey("KeyM", true);
      sim.setKey("KeyC", true);
      const r = sim.settingsButtonRect();
      sim.down(r.x + r.w / 2, r.y + r.h / 2);
      expect(sim.showSettings).toBe(false);

      // In-game sheet: leaves the settings page out
      sim.startGame();
      sim.setKey("KeyG", true);
      expect(sim.showSheet).toBe(false);
      sim.setKey("KeyC", true);
      sim.setKey("KeyC", false);
      expect(sim.sheetLayout().settings).toBeNull();
      const seen: string[] = [];
      for (let i = 0; i < 2; i++) {
        seen.push(sim.sheetTab);
        sim.setKey("Tab", true);
        sim.setKey("Tab", false);
      }
      expect(seen).toEqual(["hero", "world"]);
      expect(sim.sheetTab).toBe("hero");

      // A host with no settings of its own leaves sound and vibration here, and no graphics.
      const alone = new LittleFireSim({ width: 230, height: 335, standalone: true, edgeToEdge: true, soundSettings: true });
      alone.startGame();
      alone.setKey("KeyC", true);
      const tab = alone.sheetLayout().settings!;
      alone.down(tab.x + 2, tab.y + 2);
      expect(alone.sheetTab).toBe("settings");
      expect(alone.sheetLayout().settingRows.map(row => row.def.id)).toEqual(["musicVolume", "ambienceVolume", "sfxVolume", "vibration"]);
      // The rows stand under the live view of the hero.
      const { portrait, window, settingRows } = alone.sheetLayout();
      expect(portrait).toBe(true);
      expect(settingRows[0].y).toBeGreaterThan(window.y + window.h);
      const row = settingRows[3], was = arcadeFx().vibration;
      alone.down(row.x + 2, row.y + 2);
      expect(arcadeFx().vibration).toBe(!was);
      setArcadeFx({ vibration: was });
    } finally {
      delete g.nativeHideGraphicsMenu;
    }
  });

  it("gives every foe of a run its own name, short enough to show", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const names = generateStandaloneWorld(seed).flatMap(p => p.tasks.map(t => t.title));
      expect(new Set(names).size).toBe(names.length);
      for (const name of names) { expect(name.length).toBeLessThanOrEqual(OMEN_LENGTH); seen.add(name); }
    }
    expect(seen.size).toBeGreaterThan(500);
  });
});
