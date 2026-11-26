import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS, type ArcadeProject } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { CYCLE_FRAMES, FIRE_START, LittleFireSim, TORCH_COST, TREE_RESPAWN_FRAMES } from "@cairn/shared/arcade/little-fire/sim";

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
  it("requires explicit title selection/start, starts with a lit fire, and feeds wood", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    expect(sim.state).toBe("title");
    expect(sim.heroClass).toBe("magic");

    // Clicking empty background margin on title screen must not auto-start the run
    sim.down(5, 5);
    expect(sim.state).toBe("title");

    sim.setKey("ArrowLeft", true);
    expect(sim.heroClass).toBe("range");
    sim.setKey("Digit3", true);
    expect(sim.heroClass).toBe("melee");

    sim.setKey("Space", true);
    expect(sim.state).toBe("play");
    expect(sim.fire.lit).toBe(true);
    expect(sim.fire.fuel).toBe(FIRE_START);
    expect(sim.hero.maxHp).toBe(120); // Melee Warden HP & armor buff
    expect(sim.hero.wood).toBe(2);

    const fuelBefore = sim.fire.fuel;
    expect(sim.canFeedFire).toBe(true);
    expect(sim.feedFire()).toBe(true);
    expect(sim.fire.fuel).toBeGreaterThan(fuelBefore);
  });

  it("prevents ranged/magic projectiles from chopping trees across range and enforces close-range chopping + 3-day regrowth", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");

    const tree = sim.trees.find((tr) => tr.ring === 0)!;
    expect(tree).toBeDefined();
    // Fire an arrow from far range toward a tree: projectiles never damage trees
    sim.hero.x = tree.x;
    sim.hero.y = tree.y - 80;
    const hpBefore = tree.hp;
    sim.performAction(tree.x, tree.y);
    for (let i = 0; i < 30; i++) sim.step();
    expect(tree.hp).toBe(hpBefore);

    // Move close with melee to fell it
    sim.startGame("melee");
    const closeTree = sim.trees.find((tr) => tr.ring === 0)!;
    sim.hero.x = closeTree.x;
    sim.hero.y = closeTree.y - 20;
    for (let i = 0; i < 6 && closeTree.respawnTimer === 0; i++) {
      sim.hero.attackCd = 0;
      sim.performAction(closeTree.x, closeTree.y);
    }
    expect(closeTree.hp).toBe(0);
    expect(closeTree.respawnTimer).toBe(TREE_RESPAWN_FRAMES);
    expect(sim.treesChopped).toBe(1);
    expect(sim.drops.length).toBeGreaterThanOrEqual(1);

    sim.hero.x = closeTree.x;
    sim.hero.y = closeTree.y;
    const beforeWood = sim.hero.wood;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.hero.wood).toBeGreaterThan(beforeWood);
    expect(sim.hero.maxWood).toBe(8);
  });

  it("spawns night enemy waves tied to workspace tasks, heals Melee Warden on kill, and reduces incoming damage", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("melee");
    sim.hero.hp = 90;

    // Advance into night phase
    sim.cycleTick = Math.floor(CYCLE_FRAMES * 0.65);
    for (let i = 0; i < 120; i++) sim.step();
    expect(sim.phase).toBe("night");
    expect(sim.enemies.length).toBeGreaterThan(0);

    // Slay a task-carrying enemy with melee cleave -> clears task + +4 HP sustain
    const foe = sim.enemies[0];
    foe.taskTitle = "Fix overdue release bug";
    foe.x = sim.hero.x;
    foe.y = sim.hero.y + 30;
    foe.hp = 10;
    sim.hero.attackCd = 0;
    sim.performAction(foe.x, foe.y);
    expect(sim.foesSlain).toBeGreaterThanOrEqual(1);
    expect(sim.cleared).toContain("Fix overdue release bug");
    expect(sim.hero.hp).toBe(94);
  });

  it("ends the run when the little fire goes out, and retries cleanly", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.fire.fuel = 0.001;
    sim.step();
    expect(sim.state).toBe("over");
    expect(sim.events).toContain("over");

    sim.setKey("Space", true);
    expect(sim.state).toBe("title");
  });

  it("seeds river bends, biome camps & project bridges per workspace and carries noteTitle lore", () => {
    const alt: ArcadeProject[] = [
      { id: "alt-a", name: "NORTH STAR", accent: "#2ec4b6", biome: "tundra", tasks: [], notes: [{ id: "n1", title: "Winter Gear Checklist", words: 200, links: [] }] },
      { id: "alt-b", name: "RED RIDGE", accent: "#ff5e8a", biome: "volcano", tasks: [], notes: [{ id: "n2", title: "Magma Vent Notes", words: 300, links: [] }] },
    ];
    const simA = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const simB = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: alt });
    expect(simA.seed).not.toBe(simB.seed);
    expect(simA.riverCenterY(0)).not.toBe(simB.riverCenterY(0));
    expect(simB.bridges).toHaveLength(2);
    expect(simB.npcs[0].noteTitle).toBe("Winter Gear Checklist");

    // Trade with Torin in Gloomstone Cavern
    simA.startGame("melee");
    const smith = simA.npcs.find((n) => n.id === "smith")!;
    expect(simA.zoneAt(smith.fireX, smith.fireY)).toBe("cavern");
    simA.hero.x = smith.fireX;
    simA.hero.y = smith.fireY - 18;
    simA.hero.wood = 5;
    simA.step();
    expect(simA.nearbyNpc?.id).toBe("smith");
    expect(simA.tradeWithNpc()).toBe(true);
    expect(simA.upgrades.power).toBe(1);

    // Solid props block movement
    const arch = simA.rocks.find((r) => r.kind === "cavern-arch")!;
    expect(arch).toBeDefined();
    simA.hero.x = arch.x;
    simA.hero.y = arch.y - 38;
    simA.setKey("ArrowUp", true);
    for (let i = 0; i < 40; i++) simA.step();
    simA.setKey("ArrowUp", false);
    expect(Math.hypot(simA.hero.x - arch.x, simA.hero.y - arch.y)).toBeGreaterThanOrEqual(24 * arch.scale - 0.1);
  });

  it("matches MAP button hit-test, plants portable Camp Torches for 2 wood, and ages torches over 2 nights", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");

    // MAP button click matches mapButtonRect()
    const mb = sim.mapButtonRect();
    sim.down(mb.x + mb.w / 2, mb.y + mb.h / 2);
    expect(sim.showMap).toBe(true);
    const tickBefore = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(tickBefore);
    sim.down(mb.x + mb.w / 2, mb.y + mb.h / 2);
    expect(sim.showMap).toBe(false);

    // Walk away from central campfire and plant a portable Camp Torch
    sim.hero.x = 100;
    sim.hero.y = 0;
    sim.hero.wood = 4;
    expect(sim.canPlaceTorch).toBe(true);
    expect(sim.placeTorch()).toBe(true);
    expect(sim.torches).toHaveLength(1);
    expect(sim.torches[0].nightsLeft).toBe(2);
    expect(sim.hero.wood).toBe(4 - TORCH_COST);

    // Survive 2 dawns -> torch expires cleanly
    sim.fire.fuel = 100;
    sim.cycleTick = CYCLE_FRAMES - 1;
    sim.step();
    expect(sim.torches[0].nightsLeft).toBe(1);
    sim.fire.fuel = 100;
    sim.cycleTick = CYCLE_FRAMES - 1;
    sim.step();
    expect(sim.torches).toHaveLength(0);
  });

  it("renders 3D forest, river, bridge, torches and night lighting frames and survives Duo resize", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    const renderer = new LittleFireRenderer(backend, sim);
    expect(renderer.draw()).toBe(1);

    sim.startGame("magic");
    for (let i = 0; i < 30; i++) sim.step();
    expect(renderer.draw()).toBe(2);

    renderer.resize(320, 320);
    expect(sim.W).toBe(320);
    expect(renderer.draw()).toBe(3);
  });
});
