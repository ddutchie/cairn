import { describe, expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { DREAM } from "./dream-camp";
import { caveTileKey } from "./cave";
import { FOES } from "./foes";
import type { HeroClass } from "./models";
import { LittleFireSim } from "./sim";
import { buildStage } from "./stage-plan";
import { GREYBOX } from "./greybox";

function entered(cls: HeroClass = "melee") {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch" });
  sim.standaloneSeed = 17;
  sim.startGame(cls);
  sim.day = 13;
  sim.fire.fuel = 90;
  const root = sim.realmSystem.root!;
  Object.assign(sim.hero, { x: root.x, y: root.y - 20 });
  expect(sim.climbWorldTree()).toBe(true);
  Object.assign(sim.hero, { x: DREAM.x - 20, y: DREAM.y, z: 0 });
  for (let i = 0; i < 3; i++) sim.realmSystem.interact();
  expect(sim.realmSystem.enterGreybox()).toBe(true);
  return sim;
}

/** The nearest standing foe. */
const nearest = (sim: LittleFireSim) => sim.enemies.filter(e => e.hp > 0)
  .sort((a, b) => Math.hypot(a.x - sim.hero.x, a.y - sim.hero.y) - Math.hypot(b.x - sim.hero.x, b.y - sim.hero.y))[0];

describe("the grey-box realm room", () => {
  it("reads heights, marks, supports and traps from its plan", () => {
    const { stage, marks } = buildStage(GREYBOX);
    const [spitter] = marks.get("s")!;
    expect(spitter.z).toBe(18);
    expect(stage.world.floor.get(caveTileKey(spitter.x, spitter.y))!.z).toBe(18);
    expect(stage.traps).toHaveLength(1);
    expect(stage.traps[0].lane).toHaveLength(3);
    expect(stage.blocked.size).toBeGreaterThanOrEqual(3);
  });

  it.each(["melee", "range", "magic"] as const)("holds a fight a %s can win, and lose blood in", cls => {
    const sim = entered(cls);
    sim.hero.maxHp = sim.hero.hp = 5000;
    expect(sim.enemies.map(e => e.kind).sort()).toEqual(["brute", "crawler", "imp", "spitter"]);
    let lowest = Infinity, health = 0, stalled = 0;
    for (let i = 0; i < 60 * 90 && sim.realm; i++) {
      sim.realm.ember = Math.max(sim.realm.ember, 10);
      const foe = nearest(sim), goal = foe ?? sim.realm.marks!.get("X")![0];
      // Shots that keep clipping a corner: step closer, as a player would.
      stalled = foe && foe.hp === health ? stalled + 1 : 0;
      health = foe?.hp ?? 0;
      if (!foe || stalled > 120 || Math.hypot(foe.x - sim.hero.x, foe.y - sim.hero.y) > sim.heroAttackRange * 0.8
        || !sim["stageSystem"].lineIsClear(sim.hero.x, sim.hero.y, foe.x, foe.y)) sim.moveTarget = { x: goal.x, y: goal.y };
      sim.step();
      lowest = Math.min(lowest, sim.hero.hp);
      // Nobody leaves the floor or stands in the rock. A bat may pass over a lip.
      if (sim.realm) for (const w of [sim.hero, ...sim.enemies.filter(e => e.hp > 0 && !FOES[e.kind].flies)]) {
        expect(sim.stage!.world.floor.has(caveTileKey(w.x, w.y))).toBe(true);
      }
    }
    expect(sim.realm).toBeNull();
    expect(sim.stage).toBeNull();
    expect(sim.state).toBe("play");
    expect(lowest).toBeLessThan(5000);
  });

  it("sends a grounded foe round by the ramp, and keeps the hero off the cliff", () => {
    const sim = entered();
    const [ledge] = sim.realm!.marks!.get("s")!;
    const imp = sim.enemies.find(e => e.kind === "imp")!;
    sim.enemies = [imp];
    imp.damage = 0;
    // The hero stands on the ledge; east of it the drop is three treads.
    Object.assign(sim.hero, ledge);
    Object.assign(imp, { x: ledge.x + 48, y: ledge.y, z: 0 });
    expect(sim.canWalkTo(ledge.x + 40, ledge.y, false, 18)).toBe(false);
    let low = Infinity;
    for (let i = 0; i < 900 && Math.hypot(imp.x - ledge.x, imp.y - ledge.y) > 20; i++) {
      sim.hero.attackCd = 99;
      sim.step();
      low = Math.min(low, imp.y);
    }
    expect(imp.z).toBe(18);
    // Down past the ramp's foot and back up.
    expect(low).toBeLessThan(ledge.y - 28);
  });

  it("stops shots at a support and strikes with its spikes", () => {
    const sim = entered("range");
    const [pillar] = [...sim.stage!.scenery.pillars.values()].flat();
    expect(sim["stageSystem"].lineIsClear(pillar.x, pillar.y - 30, pillar.x, pillar.y + 30)).toBe(false);
    sim.enemies = [];
    const cell = sim.stage!.traps[0].lane[1], hp = sim.hero.hp;
    Object.assign(sim.hero, { x: cell.x + 6, y: cell.y + 6, z: 0 });
    for (let i = 0; i < 160; i++) sim.step();
    expect(sim.hero.hp).toBeLessThan(hp);
  });

  it("wakes a hero struck down there by the fire", () => {
    const sim = entered();
    sim.hero.hp = 1;
    for (let i = 0; i < 3000 && !sim.storyCard; i++) {
      sim.hero.attackCd = 99;
      sim.step();
    }
    expect(sim.storyCard?.title).toBe("YOU AWAKE BY YOUR FIRE");
    expect(sim.realm).toBeNull();
    expect(sim.fire.lit).toBe(true);
  });
});
