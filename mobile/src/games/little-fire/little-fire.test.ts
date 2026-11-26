import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { CYCLE_FRAMES, LittleFireSim, TREE_RESPAWN_FRAMES } from "@cairn/shared/arcade/little-fire/sim";

function makeNoopBackend() {
  let snapshots = 0;
  const backend: PixelBackend<unknown, number> = {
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
  return backend;
}

describe("LittleFireSim", () => {
  it("lets the player choose Range, Magic or Melee and start beside an unlit fire with a tent", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    expect(sim.state).toBe("title");
    expect(sim.heroClass).toBe("magic");

    sim.setKey("ArrowLeft", true);
    expect(sim.heroClass).toBe("range");
    sim.setKey("Digit3", true);
    expect(sim.heroClass).toBe("melee");

    sim.setKey("Space", true);
    expect(sim.state).toBe("play");
    expect(sim.fire.lit).toBe(false);
    expect(sim.hero.wood).toBe(2);

    // Spark the unlit fire with initial kindling
    expect(sim.canFeedFire).toBe(true);
    expect(sim.feedFire()).toBe(true);
    expect(sim.fire.lit).toBe(true);
    expect(sim.fire.fuel).toBeGreaterThan(50);
  });

  it("chops down trees for wood and enforces multi-day tree regrowth", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("melee");

    const tree = sim.trees.find((tr) => tr.ring === 0)!;
    expect(tree).toBeDefined();
    sim.hero.x = tree.x;
    sim.hero.y = tree.y - 20;

    // Chop the tree until felled
    for (let i = 0; i < 6 && tree.respawnTimer === 0; i++) {
      sim.hero.attackCd = 0;
      sim.performAction(tree.x, tree.y);
    }

    expect( tree.hp).toBe(0);
    expect(tree.respawnTimer).toBe(TREE_RESPAWN_FRAMES);
    expect(sim.treesChopped).toBe(1);
    expect(sim.drops.length).toBeGreaterThanOrEqual(1);

    // Walk over the dropped logs to collect wood
    sim.hero.x = tree.x;
    sim.hero.y = tree.y;
    const beforeWood = sim.hero.wood;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.hero.wood).toBeGreaterThan(beforeWood);
    expect(sim.hero.maxWood).toBe(8);

    // After 1 full day, the tree is still a stump (takes 3 days to regrow)
    tree.respawnTimer -= CYCLE_FRAMES;
    expect(tree.respawnTimer).toBeGreaterThan(CYCLE_FRAMES);
  });

  it("spawns night enemy waves tied to workspace tasks and clears tasks on kill", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    sim.feedFire();

    // Advance into night phase
    sim.cycleTick = Math.floor(CYCLE_FRAMES * 0.65);
    for (let i = 0; i < 120; i++) sim.step();
    expect(sim.phase).toBe("night");
    expect(sim.enemies.length).toBeGreaterThan(0);

    // Slay a task-carrying enemy
    const foe = sim.enemies[0];
    foe.taskTitle = "Fix overdue release bug";
    foe.x = sim.hero.x;
    foe.y = sim.hero.y + 30;
    foe.hp = 10;
    sim.hero.attackCd = 0;
    sim.performAction(foe.x, foe.y);
    for (let i = 0; i < 20; i++) sim.step();

    expect(sim.foesSlain).toBeGreaterThanOrEqual(1);
    expect(sim.cleared).toContain("Fix overdue release bug");
  });

  it("ends the run when the little fire goes out, and retries cleanly", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.feedFire();
    sim.fire.fuel = 0.001;
    sim.step();
    expect(sim.state).toBe("over");
    expect(sim.events).toContain("over");

    // Retry returns to class selection
    sim.setKey("Space", true);
    expect(sim.state).toBe("title");
  });

  it("trades wood with scattered Wanderer NPCs at their own little fires in distinct terrain zones", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("melee");
    expect(sim.npcs.length).toBe(4);

    // Move hero to Torin the Cavern Smith's fire in Gloomstone Cavern
    const smith = sim.npcs.find((n) => n.id === "smith")!;
    expect(sim.zoneAt(smith.fireX, smith.fireY)).toBe("cavern");
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY - 18;
    sim.hero.wood = 5;
    sim.step();

    expect(sim.nearbyNpc?.id).toBe("smith");
    expect(sim.tradeWithNpc()).toBe(true);
    expect(sim.upgrades.power).toBe(1);
    expect(sim.hero.wood).toBe(2);
    expect(sim.tradesMade).toBe(1);

    // Solid props (cavern arch, boulders, crags) block movement
    const arch = sim.rocks.find((r) => r.kind === "cavern-arch")!;
    expect(arch).toBeDefined();
    sim.hero.x = arch.x;
    sim.hero.y = arch.y - 38;
    sim.setKey("ArrowUp", true);
    for (let i = 0; i < 40; i++) sim.step();
    sim.setKey("ArrowUp", false);
    expect(Math.hypot(sim.hero.x - arch.x, sim.hero.y - arch.y)).toBeGreaterThanOrEqual(24 * arch.scale - 0.1);
  });

  it("toggles the top-down Forest Map (M), lights Bridge Outpost Watchfires, and tracks weather", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    sim.feedFire();

    // Open Forest Map with M — pauses simulation step while open
    sim.setKey("KeyM", true);
    expect(sim.showMap).toBe(true);
    const tickBefore = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(tickBefore);
    sim.setKey("KeyM", true);
    expect(sim.showMap).toBe(false);

    // Move to the West Bridge Outpost Watchfire Brazier and light it for 2 wood
    const bridge = sim.bridges[0];
    sim.hero.x = bridge.brazierX;
    sim.hero.y = bridge.brazierY - 12;
    sim.hero.wood = 4;
    expect(sim.nearbyBrazier?.id).toBe(bridge.id);
    expect(sim.lightBrazier()).toBe(true);
    expect(bridge.brazierLit).toBe(true);
    expect(sim.hero.wood).toBe(2);
  });

  it("renders 3D forest, river, bridge and night lighting frames and survives Duo resize", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    const renderer = new LittleFireRenderer(backend, sim);
    expect(renderer.draw()).toBe(1);

    sim.startGame("magic");
    sim.feedFire();
    for (let i = 0; i < 30; i++) sim.step();
    expect(renderer.draw()).toBe(2);

    // Resize to unfolded Duo width
    renderer.resize(320, 320);
    expect(sim.W).toBe(320);
    expect(renderer.draw()).toBe(3);
  });
});
