import { caveTileKey } from "@cairn/shared/arcade/little-fire/cave";
import { bucketCaveScenery, CAVE_DRIP_LAND_TICK } from "@cairn/shared/arcade/little-fire/cave-scenery";
import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS, type ArcadeProject } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { dropHop, fireLightAtten, LittleFireRenderer, pickWeather, rigSun, sunVisibility } from "@cairn/shared/arcade/little-fire/render";
import { Autopilot, playNight } from "@cairn/shared/arcade/little-fire/autopilot";
import { buildFirePitMesh, type HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { bridgeBounds, CYCLE_FRAMES, FIRE_START, LittleFireSim, TORCH_COST, TREE_RESPAWN_FRAMES, type BridgeSpec } from "@cairn/shared/arcade/little-fire/sim";
import { titanBrain, type BatBrain, type StalkerBrain } from "@cairn/shared/arcade/little-fire/foes/index";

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
  it("casts with a separate touch without interrupting a steering drag", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("magic");
    sim.trees = [];
    sim.hero.x = 40;
    sim.hero.y = 0;
    sim.down(55, 140);
    sim.move(85, 140);
    sim.step();
    const beforeCast = sim.hero.x;
    expect(beforeCast).toBeGreaterThan(40);

    const { x, y } = sim.actionButtonRect();
    expect(sim.pressActionButton(x + 10, y + 10)).toBe(true);
    expect(sim.events).toContain("fire-magic");
    expect(sim.pressActionButton(x + 10, y + 10)).toBe(true);
    expect(sim.events.filter(event => event === "fire-magic")).toHaveLength(1);
    sim.step();
    expect(sim.hero.x).toBeGreaterThan(beforeCast);

    // Held longer than a swipe, letting go just stops.
    for (let i = 0; i < 15; i++) sim.step();
    sim.up();
    const afterRelease = sim.hero.x;
    sim.step();
    expect(sim.hero.x).toBe(afterRelease);
  });

  it("plays a cave drop when it lands and no longer plays it on the drained lake", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.caveEntrance = { x: sim.hero.x, y: sim.hero.y, z: 0 };
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const { x, y } = sim.hero;
    cave.scenery.drips = bucketCaveScenery([{ x, y, phase: 0 }]);
    sim.animT = CAVE_DRIP_LAND_TICK - 2;
    sim.step();
    expect(sim.soundCues.some(cue => cue.event.startsWith("water-drop-"))).toBe(false);
    sim.step();
    expect(sim.soundCues.some(cue => cue.event.startsWith("water-drop-"))).toBe(true);

    cave.sluice.drained = true;
    cave.sluice.lakeCells.add(caveTileKey(x, y));
    sim.soundCues.length = 0;
    sim.animT = CAVE_DRIP_LAND_TICK - 1;
    sim.step();
    expect(sim.soundCues.some(cue => cue.event.startsWith("water-drop-"))).toBe(false);
  });

  it("triggers footsteps at the walking animation's contact phase", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.hero.x = 40;
    sim.hero.y = 0;
    sim.hero.walkPhase = Math.PI - 0.1;
    sim.step();
    expect(sim.soundCues.some(cue => cue.event.startsWith("step-"))).toBe(false);
    sim.setKey("KeyD", true);
    sim.step();
    expect(sim.hero.walkPhase).toBeGreaterThan(Math.PI);
    expect(sim.soundCues.some(cue => cue.event.startsWith("step-"))).toBe(true);
  });

  it("pans the campfire to the listener's left or right", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.npcs = [];
    sim.rimNomad = null;
    sim.rocks = [];
    sim.hero.y = 0;
    sim.hero.x = 45;
    expect(sim.ambience.firePan).toBeLessThan(-0.5);
    sim.hero.x = -45;
    expect(sim.ambience.firePan).toBeGreaterThan(0.5);
  });

  it("layers night insects, rain and rising dread into the ambience", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.enemies = [];
    sim.weather = "clear";
    sim.setPhase("night");
    const calm = sim.ambience;
    expect(calm.night).toBeGreaterThan(0.5);
    expect(calm.rain).toBe(0);
    expect(calm.dread).toBe(0);
    sim.weather = "squall";
    expect(sim.ambience.rain).toBeGreaterThan(0.5);
    expect(sim.ambience.night!).toBeLessThan(calm.night!);
    sim.weather = "snow";
    expect(sim.ambience.night).toBe(0);
    for (let i = 0; i < 3; i++) {
      const boss = sim.spawnBoss();
      sim.skipCutaway();
      Object.assign(boss, { x: sim.hero.x + 30 + i, y: sim.hero.y });
    }
    expect(sim.ambience.tension!).toBeGreaterThan(calm.tension!);
    expect(sim.ambience.dread!).toBeGreaterThan(0.5);
    sim.setPhase("day");
    sim.enemies = [];
    expect(sim.ambience.night).toBe(0);
  });

  it("gives Little Fire its own deaths, hits, warnings and stingers", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.enemies = [];
    sim.setPhase("night");
    expect(sim.events).toContain("sting-night");
    // A heartbeat under 30% health.
    sim.events.length = 0;
    sim.hero.hp = Math.floor(sim.hero.maxHp * 0.2);
    for (let i = 0; i < 80; i++) sim.step();
    expect(sim.events).toContain("heartbeat");
    // The campfire sputters when it runs low.
    sim.hero.hp = sim.hero.maxHp;
    sim.hero.x = sim.fire.x + 10;
    sim.hero.y = sim.fire.y;
    sim.fire.fuel = sim.fire.maxFuel * 0.1;
    const cues: string[] = [];
    for (let i = 0; i < 300; i++) {
      sim.step();
      cues.push(...sim.soundCues.map(cue => cue.event));
      sim.soundCues.length = 0;
    }
    expect(cues).toContain("fire-sputter");
    // UI toggles click, and nothing in Little Fire falls back on the shared "log" or "kill" names.
    sim.events.length = 0;
    sim.setKey("KeyM", true);
    expect(sim.events).toContain("panel");
    expect(sim.events).not.toContain("log");
  });

  it("has wanderers hum, grunt and babble their lines, and penguins noot", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const npc = sim.npcs[0];
    sim.hero.x = npc.x + 12;
    sim.hero.y = npc.y;
    const heard: string[] = [];
    const listen = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        sim.step();
        heard.push(...sim.soundCues.map(cue => cue.event));
        sim.soundCues.length = 0;
      }
    };
    listen(30);
    // Walking up to a camp, the wanderer greets you in their own voice.
    expect(heard.some(e => e.startsWith(`voice-${npc.id}-`) && !e.endsWith("hum") && !e.endsWith("huh"))).toBe(true);
    // Their babble keeps going while the trade close-up holds the world still.
    (sim as unknown as { openNpcTrade(n: typeof npc): void }).openNpcTrade(npc);
    // A camp with nothing invested yet asks; a working camp hums.
    expect(sim.soundCues.map(cue => cue.event)).toContain(`voice-${npc.id}-ask`);
    sim.soundCues.length = 0;
    sim.npcTrade = null;
    npc.level = 1;
    (sim as unknown as { openNpcTrade(n: typeof npc): void }).openNpcTrade(npc);
    expect(sim.soundCues.map(cue => cue.event)).toContain(`voice-${npc.id}-hum`);
    (sim as unknown as { setNpcSay(n: typeof npc, text: string): void }).setNpcSay(npc, "GOOD TIMBER FOR THE HEARTH");
    heard.length = 0;
    listen(60);
    expect(heard.filter(e => e.startsWith(`voice-${npc.id}-`)).length).toBeGreaterThanOrEqual(4);

    // A penguin by the fire noots when danger sends it off.
    sim.npcTrade = null;
    const peng = { id: 99, x: sim.fire.x + 8, y: sim.fire.y, z: 0, yaw: 0, state: "cozy" as const, spotAngle: 0, spotDist: 8,
      cozyTimer: 500, carryingEmber: false, waddlePhase: 0, hopTimer: 0, homeX: 200, homeY: 200 };
    sim.penguins = [peng];
    sim.hero.x = sim.fire.x - 20;
    sim.hero.y = sim.fire.y;
    const foe = sim.spawnBoss();
    sim.skipCutaway();
    Object.assign(foe, { x: peng.x + 10, y: peng.y });
    heard.length = 0;
    listen(2);
    expect(heard).toContain("penguin-noot");
  });

  it("schedules distant calls around the hero", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.weather = "clear";
    sim.enemies = [];
    const calls: string[] = [];
    for (let i = 0; i < 900; i++) {
      sim.step();
      calls.push(...sim.soundCues.map(cue => cue.event).filter(e => e.startsWith("amb-")));
      sim.soundCues.length = 0;
      sim.enemies = [];
    }
    expect(calls.length).toBeGreaterThan(0);
  });

  it("sounds a missed Titan slam without a hero damage cue", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.hero.x = 100;
    sim.hero.y = 0;
    sim.hero.attackCd = 30;
    const boss = sim.spawnBoss();
    sim.skipCutaway();
    Object.assign(boss, { x: 0, y: 0 });
    Object.assign(titanBrain(boss)!, { slamWindup: 1, slamRadius: 76 });
    sim.step();
    expect(sim.soundCues.map(cue => cue.event)).toContain("foe-titan-slam");
    expect(sim.events).not.toContain("hurt");
  });

  it("emits a distinct ignition cue when an unlit fire is fed", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("magic");
    sim.fire.lit = false;
    expect(sim.feedFire()).toBe(true);
    expect(sim.soundCues.map(cue => cue.event)).toContain("world-fire-light");
  });

  it("changes the weapon cue and ambience when entering a cave", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.trees = [];
    expect(sim.ambience.fire).toBeGreaterThan(0);
    expect(sim.ambience.space).toBe("open");
    expect(sim.performAction(sim.hero.x, sim.hero.y + 20)).toBe(true);
    expect(sim.events).toContain("fire-bow");

    sim.caveEntrance = { x: sim.hero.x, y: sim.hero.y, z: 0 };
    expect(sim.enterCave()).toBe(true);
    expect(sim.ambience.cave).toBeGreaterThan(0);
    expect(sim.ambience.wind).toBeUndefined();
    // Underground the weapon is the same sound, heard through the cave's reverb.
    expect(sim.ambience.space).toBe("cave");
    expect(sim.ambience.crypt).toBe(0);
    expect(sim.ambience.river).toBeUndefined();
    sim.events.length = 0;
    sim.hero.attackCd = 0;
    expect(sim.performAction(sim.hero.x, sim.hero.y + 20)).toBe(true);
    expect(sim.events).toContain("fire-bow");
  });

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
    sim.hero.y = closeTree.y - 10;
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

  it("rails bridge sides: heroes and foes enter only through the mouths, and stalled foes still cross", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("melee");
    const internal = sim as unknown as {
      crossesBridgeRail(px: number, py: number, nx: number, ny: number): boolean;
      canWalkTo(x: number, y: number): boolean;
      isEnemyBlocked(x: number, y: number): boolean;
      bridgeDeckAt(x: number, y: number): { onBridge: boolean; bridge?: BridgeSpec };
      nearestOpen(x: number, y: number, r: number, blocked: (x: number, y: number) => boolean): { x: number; y: number } | null;
      spawnWaveEnemy(kind?: string): { x: number; y: number };
    };
    const b = sim.bridges[0];
    expect(b.yaw).toBe(0);
    const { halfW: hw, halfLen: hl } = bridgeBounds(b);

    // Pure geometry: side cuts blocked, end entries and deck strolls allowed.
    expect(internal.crossesBridgeRail(b.x - 30, b.y, b.x, b.y)).toBe(true);
    expect(internal.crossesBridgeRail(b.x - 30, b.y, b.x + 30, b.y)).toBe(true);
    expect(internal.bridgeDeckAt(b.x + hw + 1, b.y).onBridge).toBe(false);
    expect(internal.canWalkTo(b.x + b.halfW, b.y)).toBe(false);

    // An approach along the outside cannot gain the bridge's water exemption.
    sim.hero.x = b.x + b.halfW;
    sim.hero.y = b.y + hl + 20;
    sim.setKey("ArrowDown", true);
    for (let i = 0; i < 85; i++) sim.step();
    sim.setKey("ArrowDown", false);
    expect(sim.hero.y).toBeGreaterThan(b.y);
    expect(internal.bridgeDeckAt(sim.hero.x, sim.hero.y).onBridge).toBe(false);
    expect(internal.crossesBridgeRail(b.x, b.y - 60, b.x, b.y)).toBe(false);
    expect(internal.crossesBridgeRail(b.x, b.y, b.x + 5, b.y)).toBe(false);
    expect(internal.crossesBridgeRail(b.x - 30, b.y + 60, b.x - 40, b.y + 70)).toBe(false);
    // Rail-span side exit blocked; open mouth strip beyond the last posts is free.
    expect(internal.crossesBridgeRail(b.x, b.y - (b.halfLen - 3), b.x - 30, b.y - (b.halfLen - 3))).toBe(true);
    expect(internal.crossesBridgeRail(b.x, b.y - (b.halfLen + 4), b.x - 30, b.y - (b.halfLen + 4))).toBe(false);

    // A blocked mouth waypoint gets nudged to open ground (tent radius is blocked).
    const rescued = internal.nearestOpen(sim.tent.x, sim.tent.y, 26, (x, y) => internal.isEnemyBlocked(x, y))!;
    expect(rescued).toBeTruthy();
    expect(internal.isEnemyBlocked(rescued.x, rescued.y)).toBe(false);

    // Hero funnel: tap-to-walk at the deck from the bank slides around the rail
    // and in through the mouth — never clipping the side.
    let hx = b.x - 30, hy = b.y + 60;
    while (!internal.canWalkTo(hx, hy) && hy < b.y + 140) hy += 5;
    expect(internal.canWalkTo(hx, hy)).toBe(true);
    sim.hero.x = hx;
    sim.hero.y = hy;
    sim.hero.z = sim.surfaceZ(hx, hy);
    sim.moveTarget = { x: b.x, y: b.y };
    // Off-deck -> on-deck transitions must come longitudinally from beyond an end.
    const assertCleanEntries = (prev: { x: number; y: number }, cur: { x: number; y: number }) => {
      const wasOn = internal.bridgeDeckAt(prev.x, prev.y).onBridge;
      const nowOn = internal.bridgeDeckAt(cur.x, cur.y).onBridge;
      if (!wasOn && nowOn) expect(Math.abs(prev.y - b.y)).toBeGreaterThanOrEqual(hl);
    };
    let prev = { x: hx, y: hy };
    let arrived = false;
    for (let i = 0; i < 900 && !arrived; i++) {
      sim.fire.fuel = sim.fire.maxFuel;
      sim.step();
      const cur = { x: sim.hero.x, y: sim.hero.y };
      assertCleanEntries(prev, cur);
      prev = cur;
      if (Math.hypot(cur.x - b.x, cur.y - b.y) < 12) arrived = true;
    }
    expect(arrived).toBe(true);

    // Foe crossing: a brute forced onto the far bank still reaches the camp side.
    const sim2 = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim2.startGame("melee");
    const internal2 = sim2 as unknown as typeof internal;
    const br = sim2.bridges[0];
    const foe = internal2.spawnWaveEnemy("brute");
    foe.x = br.x + 12;
    foe.y = br.y + sim2.riverSide * (br.halfLen + 90);
    // Keep the hero away so the brute keeps the fire as its target.
    sim2.hero.x = 900;
    sim2.hero.y = 900;
    let fprev = { x: foe.x, y: foe.y };
    let crossed = false;
    for (let i = 0; i < 600; i++) {
      sim2.fire.fuel = sim2.fire.maxFuel;
      sim2.hero.hp = sim2.hero.maxHp;
      sim2.step();
      const fcur = { x: foe.x, y: foe.y };
      const wasOn = internal2.bridgeDeckAt(fprev.x, fprev.y).onBridge;
      const onBridge = internal2.bridgeDeckAt(fcur.x, fcur.y).bridge;
      if (!wasOn && onBridge) {
        crossed = true;
        expect(Math.abs(fprev.y - onBridge.y)).toBeGreaterThanOrEqual(bridgeBounds(onBridge).halfLen);
      }
      fprev = fcur;
    }
    expect(crossed).toBe(true);
    expect((foe.y - sim2.riverCenterY(foe.x)) * sim2.riverSide).toBeLessThan(0);
    // Clearing the centerline is insufficient: the foe must finish the exit
    // waypoint and reach the camp, instead of stopping near our bridge mouth.
    expect(Math.hypot(foe.x - sim2.fire.x, foe.y - sim2.fire.y)).toBeLessThan(40);
  });

  it("slides a held drag around the near rail end and onto the bridge", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    const b = sim.bridges[0];
    const { halfW, railLen } = bridgeBounds(b);
    sim.hero.x = b.x - halfW - 7;
    sim.hero.y = b.y - railLen + 4;
    expect(sim.canWalkTo(sim.hero.x, sim.hero.y)).toBe(true);

    sim.down(102, 118);
    sim.move(135, 109);
    let entered = false;
    for (let i = 0; i < 30; i++) {
      const { x, y } = sim.hero;
      sim.step();
      expect(sim.crossesBridgeRail(x, y, sim.hero.x, sim.hero.y)).toBe(false);
      if (sim.bridgeDeckAt(sim.hero.x, sim.hero.y).bridge === b) {
        entered = true;
        break;
      }
    }
    expect(entered).toBe(true);

    sim.move(102, 83);
    for (let i = 0; i < 48; i++) sim.step();
    sim.up();
    expect(sim.hero.y).toBeGreaterThan(b.y + b.halfLen);
  });

  it("orbits the death cam around what ended the run, and retries only from the button", () => {
    const backend = makeNoopBackend();
    // Fire-out death focuses the dead fire
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.hero.x = 200;
    sim.hero.y = 200;
    sim.fire.fuel = 0.001;
    sim.step();
    expect(sim.state).toBe("over");
    expect(sim.overFocus).toBe("fire");
    const ren = new LittleFireRenderer(backend, sim);
    expect(ren.draw()).toBe(1);
    // Orbit + zoom settle over a few frames without errors
    for (let i = 0; i < 60; i++) sim.step();
    expect(ren.draw()).toBe(2);

    // Tap away from the retry button: stays on the death shot
    sim.down(5, 5);
    expect(sim.state).toBe("over");
    // Tap the retry button: back to character selection
    const rb = sim.retryButtonRect();
    expect(rb.y + rb.h).toBeLessThanOrEqual(320);
    sim.down(rb.x + rb.w / 2, rb.y + rb.h / 2);
    expect(sim.state).toBe("title");

    // Hero death focuses the fallen hero
    const sim2 = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim2.startGame("melee");
    const foe = sim2.spawnWaveEnemy("imp");
    foe.x = sim2.hero.x;
    foe.y = sim2.hero.y + 10;
    foe.attackCd = 0;
    sim2.hero.hp = 1;
    sim2.hero.attackCd = 60;
    for (let i = 0; i < 60 && sim2.state === "play"; i++) {
      sim2.fire.fuel = 100;
      sim2.step();
    }
    expect(sim2.state).toBe("over");
    expect(sim2.overFocus).toBe("hero");
    const ren2 = new LittleFireRenderer(makeNoopBackend(), sim2);
    expect(ren2.draw()).toBe(1);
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
    expect(simA.tradeWithNpc("upgrade", smith, { showUnlock: false })).toBe(true);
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
    // The open menu covers the button, so the way out is the menu's own.
    const { close } = sim.sheetLayout();
    sim.down(close.x + close.w / 2, close.y + close.h / 2);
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

  it("falls back to CPU post when the GPU hook throws (and latches after one try)", () => {
    const backend = makeNoopBackend();
    let calls = 0;
    (backend as unknown as Record<string, unknown>).postProcess = () => {
      calls++;
      throw new Error("no gpu here");
    };
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    const renderer = new LittleFireRenderer(backend, sim);
    sim.startGame("magic");
    for (let i = 0; i < 30; i++) sim.step();
    expect(renderer.draw()).toBe(1);
    expect(renderer.draw()).toBe(2);
    expect(calls).toBe(1);
  });

  it("caps particles and tags embers, smoke, fireflies and leaves by kind", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    for (let i = 0; i < 400; i++) sim.step();
    expect(sim.particles.length).toBeGreaterThan(0);
    expect(sim.particles.length).toBeLessThanOrEqual(160);
    expect(sim.particles.some((p) => p.kind === "ember")).toBe(true);
    // A squall on a lit fire makes steam; a calm night still keeps embers typed
    sim.weather = "squall";
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.particles.some((p) => p.kind === "smoke")).toBe(true);
    expect(sim.particles.length).toBeLessThanOrEqual(160);
  });

  it("draws billboard flames, pools, typed particles and grade at deep night", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    // Deep night with every particle kind alive at once
    sim.cycleTick = Math.floor(CYCLE_FRAMES * 0.8);
    const kinds = ["box", "ember", "smoke", "spark", "firefly", "leaf"] as const;
    kinds.forEach((kind, i) => {
      sim.particles.push({
        x: sim.hero.x + i * 6, y: sim.hero.y, z: 10 + i * 2,
        vx: 0, vy: 0, vz: 0, size: 2, color: "#ffb347", life: 30, maxLife: 30, kind,
      });
    });
    const renderer = new LittleFireRenderer(backend, sim);
    expect(renderer.draw()).toBe(1);
    for (let i = 0; i < 30; i++) sim.step();
    expect(renderer.draw()).toBe(2);
  });
  it("freezes the clock on P or phase-label tap and jumps phases on N or bar tap", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    sim.setKey("KeyP", true);
    expect(sim.frozen).toBe(true);
    const tick = sim.cycleTick, t = sim.t;
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.cycleTick).toBe(tick);
    expect(sim.t).toBe(t);
    // N cycles day -> dusk -> night, jumping the stopped clock to each phase
    sim.setKey("KeyN", true);
    expect(sim.phase).toBe("dusk");
    expect(sim.cycleTick).toBeGreaterThan(tick);
    const duskTick = sim.cycleTick;
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.cycleTick).toBe(duskTick);
    sim.setKey("KeyN", true);
    expect(sim.phase).toBe("night");
    expect(sim.daylight).toBeLessThan(0.2);
    sim.setKey("KeyN", true);
    expect(sim.phase).toBe("day");
    expect(sim.daylight).toBe(1);
    // Unfreeze resumes the clock
    sim.setKey("KeyP", true);
    expect(sim.frozen).toBe(false);
    sim.step();
    expect(sim.cycleTick).toBeGreaterThan(tick);
  });

  it.each(["touch", "pointer"] as const)("freezes and inspects the phase with %s input", (inputMode) => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode, projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    expect(sim.showColliders).toBe(false);
    const pr = sim.phaseRect();
    sim.down(pr.x + 2, pr.y + 2);
    expect(sim.frozen).toBe(true);
    expect(sim.showColliders).toBe(inputMode === "touch");
    const cb = sim.cycleBarRect();
    sim.down(cb.x + 4, cb.y + 2);
    expect(sim.phase).toBe("dusk");
    sim.down(pr.x + 2, pr.y + 2);
    expect(sim.frozen).toBe(false);
    expect(sim.showColliders).toBe(false);
    if (inputMode === "pointer") {
      sim.setKey("Backquote", true);
      expect(sim.showColliders).toBe(true);
      sim.setKey("Backquote", true);
      expect(sim.showColliders).toBe(false);
    }
  });

  it("sends the sun across the sky: high white noon, low amber dusk, dim blue night", () => {
    const noon = rigSun(1, 0.3);
    const dusk = rigSun(0.675, 0.61);
    const night = rigSun(0.16, 0.8);
    // Elevation drops through the evening.
    expect(noon.dirZ).toBeGreaterThan(0.8);
    expect(noon.dirZ).toBeGreaterThan(dusk.dirZ + 0.4);
    expect(dusk.dirZ).toBeLessThan(0.3);
    // Noon is near-white; dusk spreads red above green above blue.
    expect(noon.g / noon.r).toBeGreaterThan(0.95);
    expect(noon.b / noon.r).toBeGreaterThan(0.9);
    expect(dusk.r - dusk.g).toBeGreaterThan(noon.r - noon.g + 0.03);
    expect(dusk.g).toBeGreaterThan(dusk.b);
    // The sun sets in the west and rises in the east at the same brightness.
    expect(rigSun(0.5, 0.6).dirX).toBeLessThan(-0.5);
    expect(rigSun(0.5, 0.95).dirX).toBeGreaterThan(0.5);
    // Night hands over to dim blue moonlight.
    expect(night.b).toBeGreaterThan(night.r);
    expect(night.r).toBeLessThan(0.15);
    // Continuous along the real daily path (sim-driven daylight): no visible
    // snap besides the phase jumps the sim itself makes.
    {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      // Step every real frame: bounds the dawn handover swing and the
      // nightfall ease at exactly the granularity the player sees.
      let prev = rigSun(1, 0);
      for (let i = 0; i <= CYCLE_FRAMES; i++) {
        sim.cycleTick = i;
        const cur = rigSun(sim.daylight, i / CYCLE_FRAMES);
        expect(Math.abs(cur.r - prev.r)).toBeLessThan(0.01);
        expect(Math.abs(cur.dirZ - prev.dirZ)).toBeLessThan(0.02);
        // Dawn handover peaks ~0.04/tick mid-swing; anything near 1.0 is a teleport.
        expect(Math.abs(cur.dirX - prev.dirX)).toBeLessThan(0.06);
        prev = cur;
      }
    }
  });

  it("attenuates fire light in full daylight so sun dominates and restores full hearth warmth by night", () => {
    const day = fireLightAtten(1);
    const dusk = fireLightAtten(0.6);
    const night = fireLightAtten(0.16);

    expect(day.fire).toBeLessThanOrEqual(0.1);
    expect(day.range).toBeLessThan(0.5);
    expect(day.aura).toBe(0);
    expect(day.bloom).toBeLessThan(0.08);
    expect(day.glint).toBe(0);
    expect(day.shadow).toBe(0);

    for (const key of ["fire", "range", "aura", "bloom", "glint"] as const) {
      expect(dusk[key]).toBeGreaterThan(day[key]);
      expect(night[key]).toBeGreaterThan(dusk[key]);
    }

    expect(night.fire).toBeGreaterThanOrEqual(0.9);
    expect(night.range).toBe(1);
    expect(night.aura).toBeGreaterThanOrEqual(0.9);
    expect(night.glint).toBe(1);
    expect(night.shadow).toBe(1);
  });

  it("scorches the earth on arcane kills, caps decals and fades them", () => {
    const mk = (cls: "magic" | "melee") => {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.startGame(cls);
      return sim;
    };
    // Public API: cap at 12, TTL expiry.
    const sim = mk("magic");
    for (let i = 0; i < 15; i++) sim.addScorch(i * 10, 0, 20, 100);
    expect(sim.scorches.length).toBe(12);
    for (let i = 0; i < 120; i++) sim.step();
    expect(sim.scorches.length).toBe(0);
    // A real magic kill leaves a mark; a melee kill does not.
    for (const cls of ["magic", "melee"] as const) {
      const g = mk(cls);
      g.enemies.push({
        id: 999, kind: "imp", x: g.hero.x + 10, y: g.hero.y, z: g.hero.z,
        vx: 0, vy: 0, yaw: 0, hp: 1, maxHp: 1, speed: 0, damage: 0,
        hitFlash: 0, attackCd: 0, accent: "#ff4d6d",
      });
      expect(g.performAction()).toBe(true);
      for (let i = 0; i < 60 && g.enemies.some((e) => e.id === 999); i++) g.step();
      expect(g.enemies.some((e) => e.id === 999)).toBe(false);
      expect(g.scorches.length).toBe(cls === "magic" ? 1 : 0);
    }
  });

  it("marches sun-visibility rays: open ground stays lit, canyon walls shadow", () => {
    const flat = () => 0;
    expect(sunVisibility(flat, 0, 0, 1, 0, 0, 10)).toBe(1);
    expect(sunVisibility(flat, 0, 0, -1, 0, 0, 10)).toBe(1);
    // A ridge east of the point blocks the low eastern sun.
    const ridge = (x: number) => (x > 20 && x < 60 ? 40 : 0);
    expect(sunVisibility(ridge, 0.9, 0, 0.2, 0, 0, 5)).toBe(0.25);
    // Same ridge, sun overhead: no shadow.
    expect(sunVisibility(ridge, 0, 0, 1, 0, 0, 5)).toBe(1);
  });

  it("eases the nightfall instead of snapping 0.35 to 0.16 in one frame", () => {    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const at = (frac: number) => {
      sim.cycleTick = Math.floor(CYCLE_FRAMES * frac);
      return sim.daylight;
    };
    expect(at(0.659)).toBeGreaterThan(0.34);
    expect(at(0.661)).toBeGreaterThan(0.3);
    expect(Math.abs(at(0.659) - at(0.665))).toBeLessThan(0.06);
    expect(at(0.8)).toBeCloseTo(0.16, 5);
  });

  it("lights frozen dusk lower, warmer and western than frozen noon", () => {
    const backend = makeNoopBackend();
    const mk = () => {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.startGame("magic");
      return { sim, renderer: new LittleFireRenderer(backend, sim) as unknown as { draw(): unknown; fb: { lights: { sunDirX: number; sunDirZ: number; sunR: number; sunG: number; sunB: number } | null } } };
    };
    // True noon: mid-way through the lit span.
    const noon = mk();
    noon.sim.setPhase("day");
    noon.sim.cycleTick = Math.floor(CYCLE_FRAMES * 0.3);
    noon.renderer.draw();
    const dusk = mk();
    dusk.sim.setPhase("dusk");
    dusk.renderer.draw();
    const nl = noon.renderer.fb.lights!, dl = dusk.renderer.fb.lights!;
    expect(nl.sunDirZ).toBeGreaterThan(0.7);
    expect(dl.sunDirZ).toBeLessThan(0.3);
    expect(dl.sunR - dl.sunB).toBeGreaterThan(nl.sunR - nl.sunB + 0.03);
    // Rotation proof end to end: dawn rises east, dusk sets west.
    const dawn = mk();
    dawn.sim.setPhase("day");
    dawn.renderer.draw();
    expect(dawn.renderer.fb.lights!.sunDirX).toBeGreaterThan(0.5);
    expect(dl.sunDirX).toBeLessThan(-0.5);
  });
});

describe("little-fire weather pick (slice 15)", () => {
  it("rains in a squall, snows above the snow line, ash drifts in the crags", () => {
    expect(pickWeather("squall", "woods", 5).type).toBe("rain");
    expect(pickWeather("squall", "crags", 25).type).toBe("snow");
    expect(pickWeather("snow", "clearing", 0).type).toBe("snow");
    expect(pickWeather("clear", "crags", 10).type).toBe("ash");
    expect(pickWeather("breeze", "crags", 10).intensity).toBeGreaterThan(pickWeather("clear", "crags", 10).intensity);
    expect(pickWeather("clear", "woods", 5).type).toBe("none");
  });

  it("combat feel: knockback scales with mass, kills hold for hitstop, Calm skips it", () => {
    const start = (calm: boolean) => {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.setKey("Space", true);
      sim.calm = calm;
      return sim;
    };
    const sim = start(false) as unknown as {
      spawnWaveEnemy(): void; enemies: { kind: string; x: number; hp: number; maxHp: number }[];
      damageEnemy(e: unknown, d: number, kx: number, ky: number): void;
      deaths: { kind: string }[]; hitstop: number; t: number; step(): void; cycleTick: number;
    };
    for (let i = 0; i < 12; i++) sim.spawnWaveEnemy();
    const brute = sim.enemies.find((e) => e.kind === "brute");
    const imp = sim.enemies.find((e) => e.kind === "imp");
    if (brute && imp) {
      const bx = brute.x, ix = imp.x;
      sim.damageEnemy(brute, 0, 1, 0);
      sim.damageEnemy(imp, 0, 1, 0);
      expect(imp.x - ix).toBeGreaterThan(brute.x - bx);
    }
    const e = sim.enemies[0];
    sim.damageEnemy(e, e.hp + 1, 1, 0);
    expect(sim.deaths.map((d) => d.kind)).toEqual([e.kind]);
    expect(sim.hitstop).toBeGreaterThan(0);
    const clock = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(clock);

    const calm = start(true) as unknown as typeof sim;
    calm.spawnWaveEnemy();
    calm.damageEnemy(calm.enemies[0], 999, 1, 0);
    expect(calm.hitstop).toBe(0);
    expect(calm.deaths).toHaveLength(1);
  });

  it("loot drops hop three times, smaller each time, then rest", () => {
    expect(dropHop(0)).toBe(0);
    const peaks = [7, 21, 35].map(dropHop);
    expect(peaks[0]).toBeGreaterThan(peaks[1]);
    expect(peaks[1]).toBeGreaterThan(peaks[2]);
    expect(dropHop(42)).toBe(0);
  });

  it("ambience: crackles by the fire, quiet tension by day, wind with the weather", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.setKey("Space", true);
    const near = sim.ambience;
    expect(near.fire).toBeGreaterThan(0.3);
    expect(near.tension).toBe(0);
    sim.hero.x += 400;
    expect(sim.ambience.fire).toBe(0);
    sim.weather = "squall";
    expect(sim.ambience.wind).toBeGreaterThan(near.wind!);
  });

  it("bumps the world version when a run rebuilds the world (render caches key on it)", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const v = sim.worldVersion;
    sim.setKey("Space", true);
    expect(sim.worldVersion).toBe(v + 1);
  });

  it("places set dressing with the world; large props block movement", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const other = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    expect(sim.decor.length).toBeGreaterThan(50);
    expect(sim.decor).toEqual(other.decor);
    const walk = sim as unknown as { canWalkTo(x: number, y: number): boolean };
    const big = sim.decor.find((d) => d.kind === "well" || d.kind === "statue" || d.kind === "cart");
    if (big) expect(walk.canWalkTo(big.x, big.y)).toBe(false);
    const tuft = sim.decor.find((d) => d.kind === "tuft" && walk.canWalkTo(d.x + 0.5, d.y));
    expect(tuft).toBeTruthy();
    for (const t of sim.trees) for (const d of sim.decor) expect(Math.hypot(t.x - d.x, t.y - d.y)).toBeGreaterThanOrEqual(12);
  });

  it("keeps full geometry (no LOD) on fire pit stones", () => {
    expect(buildFirePitMesh(true).lod).toBeUndefined();
    expect(buildFirePitMesh(false).lod).toBeUndefined();
  });

  it("slowly drains NPC wood stacks, fades upgrades when empty, and accepts 1-wood top-ups", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("melee");
    const smith = sim.npcs.find((n) => n.id === "smith")!;
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY - 16;
    sim.hero.wood = 4;
    expect(sim.tradeWithNpc("upgrade", smith, { showUnlock: false })).toBe(true);
    expect(smith.level).toBe(1);
    expect(smith.stackFuel).toBe(100);
    expect(sim.upgrades.power).toBe(1);

    // A top-up is available even while carrying enough wood to upgrade.
    smith.stackFuel = 40;
    sim.hero.wood = 6;
    expect(sim.npcTradeOptions(smith).upgrade.enabled).toBe(true);
    expect(sim.tradeWithNpc("topup", smith)).toBe(true);
    expect(smith.level).toBe(1);
    expect(smith.stackFuel).toBe(85);
    expect(sim.hero.wood).toBe(5);

    // Exhaust stack completely -> craft drops back down a tier & syncs upgrade stats
    smith.stackFuel = 0.001;
    sim.fire.fuel = 100;
    sim.step();
    expect(smith.level).toBe(0);
    expect(sim.upgrades.power).toBe(0);
  });

  it("caps wood drops, expires stale ground logs, and spawns/claims daytime rim events", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    const internal = sim as unknown as { pushDrop(d: { id: number; x: number; y: number; z: number; vx: number; vy: number; bob: number; ttl?: number }): void };
    for (let i = 0; i < 36; i++) {
      internal.pushDrop({ id: 900 + i, x: 180 + i, y: 0, z: 0, vx: 0, vy: 0, bob: 0, ttl: 2 });
    }
    expect(sim.drops.length).toBe(28);
    sim.step();
    sim.step();
    expect(sim.drops).toHaveLength(0);

    // Daytime edge events stay quiet on Day 1 (avoiding early snowball) and spawn at cycleTick 650 from Day 2+
    sim.cycleTick = 649;
    sim.step();
    expect(sim.edgeEvent).toBeNull();
    sim.day = 2;
    sim.cycleTick = 649;
    sim.step();
    expect(sim.edgeEvent).not.toBeNull();
    const ev = sim.edgeEvent!;
    const smith = sim.npcs.find((n) => n.id === "smith")!;
    smith.level = smith.maxLevel;
    sim.hero.x = ev.x;
    sim.hero.y = ev.y;
    expect(sim.claimEdgeEvent()).toBe(true);
    expect(sim.edgeEvent).toBeNull();
    expect(sim.edgeEventsClaimed).toBe(1);
    expect(Object.values(sim.boons).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("toggles HERO character sheet via KeyC or button, pauses clock, and renders cleanly", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("range");
    const sb = sim.sheetButtonRect();
    sim.down(sb.x + sb.w / 2, sb.y + sb.h / 2);
    expect(sim.showSheet).toBe(true);
    const tick = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(tick);
    expect(ren.draw()).toBe(1);
    sim.setKey("KeyC", true);
    expect(sim.showSheet).toBe(false);
  });

  it("populates outer map edges and corners with woods, outcrops, and undergrowth", () => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, projects: DEMO_ARCADE_PROJECTS });
    const edgeTrees = sim.trees.filter((tr) => Math.max(Math.abs(tr.x), Math.abs(tr.y)) >= 800);
    const cornerTrees = sim.trees.filter((tr) => Math.abs(tr.x) > 720 && Math.abs(tr.y) > 720);
    const edgeRocks = sim.rocks.filter((rk) => Math.max(Math.abs(rk.x), Math.abs(rk.y)) >= 800);
    const cornerDecor = sim.decor.filter((d) => Math.abs(d.x) > 720 && Math.abs(d.y) > 720);

    expect(edgeTrees.length).toBeGreaterThan(35);
    expect(cornerTrees.length).toBeGreaterThan(15);
    expect(edgeRocks.length).toBeGreaterThan(18);
    expect(cornerDecor.length).toBeGreaterThan(15);
    for (const t of sim.trees) {
      for (const d of sim.decor) expect(Math.hypot(t.x - d.x, t.y - d.y)).toBeGreaterThanOrEqual(12);
    }
  });

  it("varies terrain heights, undergrowth, biome quadrants and river side across workspaces while keeping geometry valid", () => {
    const mkProj = (id: string, name: string): ArcadeProject[] => [
      { id, name, accent: "#2ec4b6", biome: "tropic", tasks: [{ id: "t1", title: `${name} task`, priority: "high", dueMin: 120, overdue: false }], notes: [{ id: "n1", title: `${name} Note`, words: 100, links: [] }] },
      { id: `${id}-2`, name: `${name} TWO`, accent: "#ff9e44", biome: "volcano", tasks: [], notes: [] },
    ];
    const sims = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"].map(
      (tag, idx) => new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: mkProj(`ws-${tag}-${idx}`, tag.toUpperCase()) }),
    );
    const sameAsFirst = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: mkProj("ws-alpha-0", "ALPHA") });

    // Same workspace stays deterministic
    expect(sims[0].seed).toBe(sameAsFirst.seed);
    expect(sims[0].groundHeight(220, 220)).toBe(sameAsFirst.groundHeight(220, 220));
    expect(sims[0].biomeQuadrants).toEqual(sameAsFirst.biomeQuadrants);
    expect(sims[0].riverSide).toBe(sameAsFirst.riverSide);

    // Different workspaces vary hills, set dressing, river side and biome quadrant layout
    const heights = new Set(sims.map((s) => s.groundHeight(220, 220)));
    const sides = new Set(sims.map((s) => s.riverSide));
    const layouts = new Set(sims.map((s) => `${s.biomeQuadrants.cavern}-${s.biomeQuadrants.crags}-${s.biomeQuadrants.ruins}-${s.biomeQuadrants.hollow}`));
    expect(heights.size).toBeGreaterThanOrEqual(4);
    expect(sides.size).toBe(2);
    expect(layouts.size).toBeGreaterThanOrEqual(3);
    expect(sims[0].decor).not.toEqual(sims[1].decor);

    // Every workspace keeps spawn, central fire, bridges and NPC camps dry & walkable
    for (const s of sims) {
      expect(s.isWater(s.hero.x, s.hero.y)).toBe(false);
      expect(s.isWater(s.fire.x, s.fire.y)).toBe(false);
      for (const b of s.bridges) expect(s.bridgeDeckAt(b.x, b.y).onBridge).toBe(true);
      for (const n of s.npcs) {
        expect(s.isWater(n.fireX, n.fireY)).toBe(false);
        expect(s.zoneAt(n.fireX, n.fireY)).toBe(n.zone);
      }
    }
  });

  it("places Bram the nomadic outer-rim Peddler, offers zero-upkeep daily bargains, and relocates at dawn", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("magic");

    // Through Act I Bram keeps the village; at Act II's dawn it has burned and he takes to the rim.
    sim.day = 3;
    sim.fire.fuel = 100;
    sim.cycleTick = CYCLE_FRAMES - 1;
    sim.step();
    expect(sim.day).toBe(4);
    sim.skipCutaway();
    sim.storyCard = null;
    // The World Tree's root rises once the card is away, and holds the clock while the camera looks.
    sim.step();
    sim.skipCutaway();

    const nm = sim.rimNomad!;
    expect(nm).not.toBeNull();
    expect(Math.hypot(nm.fireX, nm.fireY)).toBeGreaterThanOrEqual(660);
    expect(sim.isWater(nm.fireX, nm.fireY)).toBe(false);
    expect(sim.isWater(nm.x, nm.y)).toBe(false);

    // Drained inner NPC craft can be refilled all at once via stoke-all bargain
    const smith = sim.npcs.find((n) => n.id === "smith")!;
    smith.level = 2;
    smith.stackFuel = 18;
    const relocated = sim.relocateRimNomad("stoke-all");
    sim.hero.x = relocated.x;
    sim.hero.y = relocated.y;
    sim.hero.wood = 8;
    sim.step();
    expect(sim.nearbyRimNomad).not.toBeNull();
    expect(sim.tradeWithRimNomad()).toBe(true);
    expect(smith.stackFuel).toBe(smith.stackMax);
    expect(sim.rimNomad!.tradedToday).toBe(true);
    expect(sim.hero.wood).toBe(3);

    // Only one bargain per day
    sim.hero.wood = 8;
    expect(sim.tradeWithRimNomad()).toBe(false);

    // Renders cleanly in 3D, Forest Map, and Character Sheet
    sim.showMap = true;
    expect(ren.draw()).toBe(1);
    sim.showMap = false;
    sim.showSheet = true;
    expect(ren.draw()).toBe(2);
    sim.showSheet = false;

    // Dawn moves Bram to a different outer-rim camp & resets daily trade
    const prevDirX = Math.sign(sim.rimNomad!.fireX || 1);
    const prevDirY = Math.sign(sim.rimNomad!.fireY || 1);
    sim.fire.fuel = 100;
    sim.cycleTick = CYCLE_FRAMES - 1;
    sim.step();
    const nextNm = sim.rimNomad!;
    expect(nextNm.tradedToday).toBe(false);
    expect(Math.sign(nextNm.fireX || 1) === prevDirX && Math.sign(nextNm.fireY || 1) === prevDirY).toBe(false);
  });

  it("spawns the Cinder Titan boss on Night 3+ with telegraphed Ground Slam that knocks the hero on their back for 1s", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("melee");
    sim.fire.fuel = 100;

    // Night 3 auto-spawns a Cinder Titan once wave budget passes 65%
    sim.day = 3;
    sim.cycleTick = Math.floor(CYCLE_FRAMES * 0.66) - 1;
    for (let i = 0; i < 650 && !sim.enemies.some((e) => e.isBoss); i++) {
      sim.fire.fuel = 100;
      sim.hero.hp = sim.hero.maxHp;
      sim.step();
    }
    const autoBoss = sim.enemies.find((e) => e.isBoss)!;
    expect(autoBoss).toBeDefined();
    expect(autoBoss.kind).toBe("titan");
    expect(autoBoss.maxHp).toBeGreaterThanOrEqual(345);

    // Direct Ground Slam test: place Titan close to hero with slamCd ready
    sim.startGame("range");
    const boss = sim.spawnBoss();
    sim.skipCutaway();
    boss.x = sim.hero.x;
    boss.y = sim.hero.y + 32;
    titanBrain(boss)!.slamCd = 0;

    // Next step starts the 44-tick windup telegraph without dealing damage yet
    sim.step();
    expect(titanBrain(boss)!.slamWindup).toBe(44);
    expect(sim.hero.knockdownTimer).toBe(0);
    const hpBeforeSlam = sim.hero.hp;
    expect(ren.draw()).toBe(1);

    // Finish windup -> Ground Slam fires shockwave, hurts hero, and puts them on their back for 45 ticks
    for (let i = 0; i < 44; i++) sim.step();
    expect(titanBrain(boss)!.slamWindup).toBe(0);
    expect(titanBrain(boss)!.slamRecover).toBe(28);
    expect(sim.shockwaves).toHaveLength(1);
    expect(sim.hero.hp).toBeLessThan(hpBeforeSlam);
    expect(sim.hero.knockdownTimer).toBe(45);
    expect(sim.hero.knockGrace).toBe(150);
    // Mid-knockdown: movement & actions are locked while lying on back
    expect(sim.performAction()).toBe(false);
    expect(ren.draw()).toBe(2);

    // After 45 ticks hero stands back up cleanly
    for (let i = 0; i < 45; i++) sim.step();
    expect(sim.hero.knockdownTimer).toBe(0);

    // Stepping outside slamRadius during windup dodges both damage and knockdown
    const boss2 = sim.spawnBoss();
    sim.skipCutaway();
    boss2.x = sim.hero.x;
    boss2.y = sim.hero.y + 35;
    titanBrain(boss2)!.slamCd = 0;
    sim.step();
    expect(titanBrain(boss2)!.slamWindup).toBe(44);
    sim.hero.y -= 90;
    const hpDodged = sim.hero.hp;
    for (let i = 0; i < 44; i++) sim.step();
    expect(sim.hero.hp).toBe(hpDodged);
    expect(sim.hero.knockdownTimer).toBe(0);

    // Slaying the Titan awards +350 score and drops 3 logs
    const scoreBeforeKill = sim.score;
    const dropsBeforeKill = sim.drops.length;
    boss2.hp = 1;
    const dmg = sim as unknown as { damageEnemy(e: typeof boss2, d: number, kx: number, ky: number): void };
    dmg.damageEnemy(boss2, 10, 0, 1);
    expect(sim.score - scoreBeforeKill).toBe(350);
    expect(sim.drops.length - dropsBeforeKill).toBe(3);
  });

  it("keeps the central clearing road approach clear of crag walls and steers enemies smoothly around stones", () => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("magic");
    // No crags block the direct central clearing approach between camp and river; a single slim runestone stands there
    const centralBlockingCrags = sim.rocks.filter(
      (r) => r.kind === "crag" && Math.abs(r.x) < 55 && Math.abs(r.y) < 95,
    );
    expect(centralBlockingCrags).toHaveLength(0);
    expect(sim.rocks.some((r) => r.kind === "runestone" && r.x === 4 && r.y === 76 * sim.riverSide)).toBe(true);

    // Place a brute directly behind a pair of crag stones blocking the straight line to the fire
    sim.hero.x = 300;
    sim.hero.y = 300;
    sim.rocks.push(
      { x: -12, y: 72, z: 0, kind: "crag", variant: 0, scale: 1.0, yaw: 0 },
      { x: 14, y: 72, z: 0, kind: "crag", variant: 0, scale: 1.0, yaw: 0 },
    );
    sim.enemies.push({
      id: 777,
      kind: "brute",
      x: 1,
      y: 105,
      z: 0,
      vx: 0,
      vy: 0,
      yaw: Math.PI,
      hp: 80,
      maxHp: 80,
      speed: 1.0,
      damage: 10,
      hitFlash: 0,
      attackCd: 0,
      accent: "#ff4d6d",
    });
    for (let i = 0; i < 200; i++) {
      sim.fire.fuel = 100;
      sim.step();
    }
    const brute = sim.enemies.find((e) => e.id === 777)!;
    expect(brute).toBeDefined();
    expect(Math.hypot(brute.x - sim.fire.x, brute.y - sim.fire.y)).toBeLessThan(35);
  });

  it("ensures the Night 3 Cinder Titan survives upgraded hero + turrets long enough to execute a Ground Slam across all 3 classes", () => {
    for (const cls of ["range", "magic", "melee"] as const) {
      const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
      sim.startGame(cls);
      sim.day = 3;
      sim.upgrades = { power: 2, boots: 1, hearth: 1, wisp: 2 };
      sim.boons = { meteor: 1, waystone: 0, heartwood: 0, lantern: 0 };
      sim.syncUpgradeStats();
      sim.fire.fuel = sim.fire.maxFuel;

      // Plant 2 torches on the clearing perimeter
      sim.torches.push(
        { id: 9001, x: 95, y: 0, z: 0, nightsLeft: 2, cd: 0 },
        { id: 9002, x: -95, y: 0, z: 0, nightsLeft: 2, cd: 0 },
      );

      // Spawn the boss at a clear approach position on the near side of the river
      const boss = sim.spawnBoss();
      sim.skipCutaway();
      boss.x = 0;
      boss.y = -sim.riverSide * 190;
      boss.z = sim.surfaceZ(boss.x, boss.y);

      // Place hero defending the campfire (melee steps forward to engage, ranged/magic stands near camp)
      sim.hero.x = 0;
      sim.hero.y = cls === "melee" ? -sim.riverSide * 85 : -sim.riverSide * 38;
      sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);

      let slamStarted = false;
      let slamFired = false;
      for (let tick = 0; tick < 600 && boss.hp > 0; tick++) {
        sim.fire.fuel = sim.fire.maxFuel;
        sim.hero.hp = sim.hero.maxHp;
        sim.step();
        if (titanBrain(boss)!.slamWindup > 0) slamStarted = true;
        if (sim.shockwaves.length > 0) slamFired = true;
      }

      expect(slamStarted, `${cls} should see Titan wind up a Ground Slam`).toBe(true);
      expect(slamFired, `${cls} should see Titan complete a Ground Slam shockwave`).toBe(true);
    }
  });

  it("gives the Titan windup super-armor, knockback immunity, Cinder Charge when kited, and Phase 2 enrage", () => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.day = 3;
    const boss = sim.spawnBoss();
    sim.skipCutaway();
    const internal = sim as unknown as {
      damageEnemy(e: typeof boss, dmg: number, kx: number, ky: number, fromHero?: boolean, fromTurret?: boolean): void;
    };

    // Turret damage is halved on bosses
    const hp0 = boss.hp;
    internal.damageEnemy(boss, 20, 1, 0, false, true);
    expect(hp0 - boss.hp).toBe(10);

    // During slam windup: super-armor reduces damage to 55% and knockback is ignored
    titanBrain(boss)!.slamWindup = 44;
    const bx = boss.x, by = boss.y, hpBeforeWindup = boss.hp;
    internal.damageEnemy(boss, 20, 1, 0, true, false);
    expect(hpBeforeWindup - boss.hp).toBe(11);
    expect(boss.x).toBe(bx);
    expect(boss.y).toBe(by);

    // Poking from afar triggers Cinder Charge gap-closer
    titanBrain(boss)!.slamWindup = 0;
    titanBrain(boss)!.chargeCd = 0;
    boss.x = sim.hero.x;
    boss.y = sim.hero.y + 110;
    for (let k = 0; k < 3; k++) internal.damageEnemy(boss, 10, 0, 1, true, false);
    sim.step();
    expect(titanBrain(boss)!.chargeTimer).toBeGreaterThan(0);

    // Dropping below 50% HP triggers Phase 2 Enrage
    expect(titanBrain(boss)!.enraged).toBe(false);
    internal.damageEnemy(boss, Math.ceil(boss.maxHp * 0.55), 0, 1, true, false);
    expect(titanBrain(boss)!.enraged).toBe(true);
  });

  it("differentiates enemy AI archetypes (Stalker hunt/lunge, Brute fire-focus, separation, and bridge crossing)", () => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    sim.startGame("range");
    sim.day = 3;

    // From 80 units away, the stalker crouches to telegraph its lunge.
    sim.hero.x = 120;
    sim.hero.y = 0;
    // Keep the hero's automatic shots from knocking the stalker back mid-crouch.
    sim.hero.attackCd = 60;
    const stalker = sim.spawnWaveEnemy("stalker");
    stalker.x = 40;
    stalker.y = 0;
    const brain = stalker.brain as StalkerBrain;
    brain.cooldown = 0;
    sim.step();
    expect(brain.crouch).toBe(16);
    expect(sim.soundCues.map(cue => cue.event)).toContain("foe-stalker-tell");
    expect(brain.pounce).toBe(0);
    for (let i = 0; i < 15; i++) sim.step();
    expect(brain.crouch).toBe(1);
    expect(brain.pounce).toBe(0);
    expect(stalker.x).toBe(40);
    expect(stalker.y).toBe(0);
    sim.step();
    expect(brain.crouch).toBe(0);
    expect(sim.soundCues.map(cue => cue.event)).toContain("foe-stalker-pounce");
    expect(brain.pounce).toBeGreaterThan(0);
    expect(stalker.x).toBeGreaterThan(40); // moved east toward hero, not west toward fire

    // Brute ignores hero 65 units away and marches straight toward campfire
    sim.hero.attackCd = 0;
    sim.enemies = [];
    const brute = sim.spawnWaveEnemy("brute");
    brute.x = 60;
    brute.y = 0;
    const beforeFireD = Math.hypot(brute.x, brute.y);
    for (let i = 0; i < 15; i++) sim.step();
    expect(Math.hypot(brute.x, brute.y)).toBeLessThan(beforeFireD);

    // Pairwise separation pushes overlapping imps apart
    sim.enemies = [];
    const impA = sim.spawnWaveEnemy("imp");
    const impB = sim.spawnWaveEnemy("imp");
    impA.x = -80; impA.y = -80;
    impB.x = -80; impB.y = -80;
    for (let i = 0; i < 12; i++) sim.step();
    expect(Math.hypot(impA.x - impB.x, impA.y - impB.y)).toBeGreaterThan(2);

    // River crossing: enemy placed across the river crosses a bridge cleanly toward camp
    sim.enemies = [];
    sim.hero.x = 300;
    sim.hero.y = 300;
    const br = sim.bridges[0];
    const walker = sim.spawnWaveEnemy("stalker");
    walker.x = br.x + 12;
    walker.y = br.y + sim.riverSide * (br.halfLen + 35);
    for (let i = 0; i < 240; i++) {
      sim.fire.fuel = 100;
      sim.step();
    }
    // Should now be on the camp side of the river (same sign as 0 relative to riverCenterY)
    const onCampSide = (walker.y - sim.riverCenterY(walker.x)) * sim.riverSide < 0;
    expect(onCampSide).toBe(true);
  });

  it("spawns flying Dusk Bats that cross water unimpeded, swoop low to attack, and render cleanly", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("melee");
    sim.day = 2;

    const bat = sim.spawnWaveEnemy("bat");
    const brain = bat.brain as BatBrain;
    expect(brain.altitude).toBeGreaterThanOrEqual(15);

    // Place bat right over the river channel: flying enemies cross water freely
    const riverX = 0;
    const riverY = sim.riverCenterY(riverX);
    bat.x = riverX;
    bat.y = riverY;
    const distBefore = Math.hypot(bat.x - sim.hero.x, bat.y - sim.hero.y);
    for (let i = 0; i < 15; i++) sim.step();
    expect(Math.hypot(bat.x - sim.hero.x, bat.y - sim.hero.y)).toBeLessThan(distBefore);
    expect(ren.draw()).toBe(1);

    // When close to hero, bat dives low and Melee Warden can cleave it during its swoop
    bat.x = sim.hero.x;
    bat.y = sim.hero.y + 46;
    brain.altitude = 18;
    bat.attackCd = 0;
    brain.swoopPhase = "cruise";
    const hpBefore = bat.hp;
    let minAlt = brain.altitude;
    for (let i = 0; i < 20 && bat.hp > 0; i++) {
      sim.step();
      minAlt = Math.min(minAlt, brain.altitude);
    }
    expect(minAlt).toBeLessThanOrEqual(10);
    expect(bat.hp).toBeLessThan(hpBefore);
  });

  it("invites cozy campfire penguins that warm up, sometimes leave with an ember, can be shooed to recover it, and never take combat damage", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("range");
    sim.fire.fuel = 80;

    // Spawn a penguin near camp and let it waddle into cozy state
    const peng = sim.spawnPenguin();
    peng.x = 38;
    peng.y = 0;
    peng.spotAngle = 0;
    peng.spotDist = 26;
    for (let i = 0; i < 40 && peng.state === "approach"; i++) sim.step();
    expect(peng.state).toBe("cozy");
    expect(ren.draw()).toBe(1);

    // Auto-attack and wisps never target penguins
    sim.upgrades.wisp = 2;
    sim.hero.x = peng.x + 15;
    sim.hero.y = peng.y;
    sim.hero.attackCd = 0;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.projectiles).toHaveLength(0);
    expect(sim.penguins).toContain(peng);

    // Force an ember thief departure and verify hero can playfully recover the ember
    peng.state = "leave";
    peng.carryingEmber = true;
    peng.homeX = 220;
    peng.homeY = 0;
    sim.hero.x = 120;
    sim.hero.y = 120;
    sim.step();
    expect(ren.draw()).toBe(2);

    const fuelBefore = sim.fire.fuel;
    const scoreBefore = sim.score;
    sim.hero.x = peng.x + 8;
    sim.hero.y = peng.y;
    sim.step();
    expect(peng.carryingEmber).toBe(false);
    expect(sim.fire.fuel).toBeGreaterThan(fuelBefore);
    expect(sim.score - scoreBefore).toBe(25);

    // Penguins never walk through the campfire pit even when approaching/leaving across the opposite side
    const crossPeng = sim.spawnPenguin();
    crossPeng.x = -45;
    crossPeng.y = 0;
    crossPeng.spotAngle = 0;
    crossPeng.spotDist = 26;
    crossPeng.homeX = -140;
    crossPeng.homeY = 0;
    let minFireDist = Infinity;
    for (let i = 0; i < 160 && crossPeng.state === "approach"; i++) {
      sim.step();
      minFireDist = Math.min(minFireDist, Math.hypot(crossPeng.x - sim.fire.x, crossPeng.y - sim.fire.y));
    }
    expect(crossPeng.state).toBe("cozy");
    expect(minFireDist).toBeGreaterThanOrEqual(17.9);
    crossPeng.state = "leave";
    for (let i = 0; i < 180 && sim.penguins.includes(crossPeng); i++) {
      sim.step();
      minFireDist = Math.min(minFireDist, Math.hypot(crossPeng.x - sim.fire.x, crossPeng.y - sim.fire.y));
    }
    expect(minFireDist).toBeGreaterThanOrEqual(17.9);
  });

  it("enters ambient Cozy Mode when clicking a campfire penguin, pauses clock/combat with warm ambience, zooms camera, and restores cleanly on exit", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("magic");
    sim.fire.fuel = 80;

    // Place a penguin warming up by the fire and hero further away
    const peng = sim.spawnPenguin();
    peng.x = 26;
    peng.y = 0;
    peng.state = "cozy";
    sim.hero.x = 95;
    sim.hero.y = 40;
    const savedX = sim.hero.x, savedY = sim.hero.y;

    // Clicking the penguin via world raycast enters Cozy Mode
    sim.raycast = () => ({ x: peng.x + 2, y: peng.y });
    sim.down(120, 160);
    sim.up();
    expect(sim.cozyMode).toBe(true);
    expect(sim.cozyPenguinId).toBe(peng.id);
    // Hero sits beside the fire with the penguin
    expect(Math.hypot(sim.hero.x - sim.fire.x, sim.hero.y - sim.fire.y)).toBeLessThan(36);
    // Ambience switches to warm fire crackle with zero tension
    expect(sim.ambience.fire).toBeGreaterThan(0.8);
    expect(sim.ambience.tension).toBe(0);

    // Stepping in Cozy Mode holds clock & fuel while still emitting ambient embers and rendering cleanly
    const tickBefore = sim.cycleTick;
    const fuelBefore = sim.fire.fuel;
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.cycleTick).toBe(tickBefore);
    expect(sim.fire.fuel).toBe(fuelBefore);
    expect(sim.particles.some((p) => p.kind === "ember")).toBe(true);
    expect(ren.draw()).toBe(1);

    // Cozy Mode extends view distance/fog and fades or hides foreground blockers in front of the low camera
    const renInt = ren as unknown as {
      fb: { fogEnd: number };
      lastCam: { ex: number; ey: number; ez: number; fx: number; fy: number; fz: number; far: number };
      horizonPeaks: { x: number; y: number; z: number }[];
      foregroundFade(cam: unknown, fx: number, fy: number, fz: number, ox: number, oy: number, ozTop: number, oRad: number): string;
    };
    const cozyFogEnd = renInt.fb.fogEnd;
    const cam = renInt.lastCam;
    expect(renInt.foregroundFade(cam, 0, 0, 10, cam.ex * 0.9, cam.ey * 0.9, 44, 18)).toBe("hide");
    expect(renInt.foregroundFade(cam, 0, 0, 10, cam.ex * 0.45, cam.ey * 0.45, 38, 12)).toBe("stipple");
    expect(renInt.foregroundFade(cam, 0, 0, 10, -cam.ex * 0.5, -cam.ey * 0.5, 38, 12)).toBe("none");

    // Let the cozy camera glide settle, then the alpine horizon ring must sit grounded ahead of the lens
    const framesBefore = 1;
    for (let i = 0; i < 40; i++) expect(ren.draw()).toBe(framesBefore + 1 + i);
    const peaks = renInt.horizonPeaks;
    expect(peaks.length).toBeGreaterThan(5);
    for (const pk of peaks) {
      // Square ring outside the ±1000 playspace (circular placement would leak into corners)
      const m = Math.max(Math.abs(pk.x), Math.abs(pk.y));
      expect(m).toBeGreaterThanOrEqual(1160);
      expect(m).toBeLessThanOrEqual(1320);
      expect(pk.z).toBe(-4);
    }
    // Every spire base (worst-case horizontal skirt ~= 141) must stay clear of
    // the ±1000 playspace square, measured per-axis since the ring is square.
    for (const pk of peaks) {
      const full = pk as unknown as { x: number; y: number };
      expect(Math.max(Math.abs(full.x), Math.abs(full.y)) - 150).toBeGreaterThan(1000);
    }
    const settledCam = renInt.lastCam;
    const ahead = peaks.some((pk) => {
      const dx = pk.x - settledCam.ex, dy = pk.y - settledCam.ey, dz = pk.z + 120 - settledCam.ez;
      const dist = Math.hypot(dx, dy, dz);
      return dist < settledCam.far && dx * settledCam.fx + dy * settledCam.fy + dz * settledCam.fz > 0;
    });
    expect(ahead).toBe(true);

    // Pressing Escape or clicking exits Cozy Mode and restores the hero's exact prior position
    expect(sim.setKey("Escape", true)).toBe(true);
    expect(sim.cozyMode).toBe(false);
    expect(sim.hero.x).toBe(savedX);
    expect(sim.hero.y).toBe(savedY);
    const framesAfterSettle = 1 + 40;
    expect(ren.draw()).toBe(framesAfterSettle + 1);
    // Once Cozy Mode blends back out under calm, fog returns to normal distance
    sim.calm = true;
    expect(ren.draw()).toBe(framesAfterSettle + 2);
    expect(cozyFogEnd).toBeGreaterThan(renInt.fb.fogEnd);
  });

  it("continues mountain peaks seamlessly beyond the playable world rim without flat green drop-offs", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("magic");

    // Pick a y well clear of the river channel and inspect ground elevation past ±WORLD_R
    const sampleY = -sim.riverSide * 450;
    const hInner = sim.groundHeight(980, sampleY);
    const hOuter = sim.groundHeight(1220, sampleY);
    expect(hOuter).toBeGreaterThan(hInner + 15);

    // Standing right at the western rim renders seamlessly across the ±BAKE_R boundary
    sim.hero.x = -990;
    sim.hero.y = sampleY;
    expect(ren.draw()).toBe(1);
  });

  it("accumulates snow during snowfall, melts warm rings around the campfire and torches, and washes away in rain", () => {
    const backend = makeNoopBackend();
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    const ren = new LittleFireRenderer(backend, sim);
    sim.startGame("magic");

    // Day 10, the Long Winter's first, rolls snow weather on dawn
    sim.day = 9;
    sim.fire.fuel = 100;
    sim.cycleTick = CYCLE_FRAMES - 1;
    sim.step();
    expect(sim.day).toBe(10);
    expect(sim.weather).toBe("snow");
    sim.storyCard = null;

    // Snow accumulates over time during snowfall
    expect(sim.snowCover).toBe(0);
    for (let i = 0; i < 450; i++) {
      sim.fire.fuel = 100;
      sim.step();
    }
    expect(sim.snowCover).toBeGreaterThan(0.45);

    // Campfire melts snow completely near the hearth, while deep woods stay snow-covered
    expect(sim.snowDepthAt(sim.fire.x + 12, sim.fire.y)).toBe(0);
    expect(sim.snowDepthAt(160, 0)).toBeCloseTo(sim.snowCover, 2);

    // Stronger fire fuel expands the warm melt radius
    const fullMeltR = sim.fireMeltRadius;
    sim.fire.fuel = 20;
    expect(sim.fireMeltRadius).toBeLessThan(fullMeltR - 20);
    sim.fire.fuel = 100;

    // Planting a portable Camp Torch in the snowy woods melts a warm ring right around it
    sim.torches.push({ id: 9876, x: 160, y: 0, z: 0, nightsLeft: 2, cd: 0 });
    expect(sim.snowDepthAt(160, 0)).toBe(0);
    expect(ren.draw()).toBe(1);

    // Rain squall washes snow away faster than clear sun
    const beforeRain = sim.snowCover;
    sim.weather = "squall";
    for (let i = 0; i < 120; i++) {
      sim.fire.fuel = 100;
      sim.step();
    }
    expect(sim.snowCover).toBeLessThan(beforeRain - 0.2);
  });
});

describe("little-fire autopilot survival (difficulty lab)", () => {
  const mk = (_cls: HeroClass) => {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "pointer", projects: DEMO_ARCADE_PROJECTS });
    return sim;
  };

  it("survives night 1 with no upgrades on all classes", () => {
    for (const cls of ["range", "magic", "melee"] as const) {
      const r = playNight(mk(cls), cls, 1, false);
      expect(r.survived, `${cls} night 1 (${r.endState})`).toBe(true);
    }
  });

  it("survives a fully-upgraded night 3 on all classes and meets the Cinder Titan", () => {
    for (const cls of ["range", "magic", "melee"] as const) {
      const sim = mk(cls);
      const r = playNight(sim, cls, 3, true);
      expect(r.survived, `${cls} night 3 (${r.endState})`).toBe(true);
      expect(r.boss, `${cls} never met the boss`).not.toBe("unseen");
    }
  });

  it("works a full dawn-to-dawn day 1: chops wood, feeds the fire, and lives to day 2", () => {
    const sim = mk("range");
    sim.startGame("range");
    const bot = new Autopilot();
    for (let i = 0; i < CYCLE_FRAMES + 600 && sim.state === "play" && sim.day === 1; i++) {
      bot.tick(sim);
      sim.step();
    }
    expect(sim.state).toBe("play");
    expect(sim.day).toBe(2);
    expect(sim.treesChopped).toBeGreaterThan(0);
    expect(sim.fire.lit).toBe(true);
  });
});
