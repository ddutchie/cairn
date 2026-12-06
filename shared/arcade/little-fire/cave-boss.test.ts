import { titanBrain } from "./foes";
import { describe, expect, it } from "vitest";
import { buildCave, CAVE_TILE, caveCellKey } from "./cave";
import { caveAttackHits, caveBossFollowUp, caveBossFor, type CaveBossAttack } from "./cave-boss";
import { CAVE_STEP } from "./cave-relief";
import { CAVE_BOSS_DAZE, LittleFireSim, type Enemy } from "./sim";

const base = { x: 0, y: 0, dx: 0, dy: 1, reach: 60, duration: 50, remaining: 50, z: 0 };

/** A cavern boss in its sanctum, still and harmless until a test sets it going. */
function sanctum(archetype: number): { sim: LittleFireSim; boss: Enemy } {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  sim.startGame("range");
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.enterCave()).toBe(true);
  const cave = sim.cave!;
  cave.index = cave.regions.length - 1;
  sim.enemies.length = 0;
  (sim as unknown as { startCaveEncounter(): void }).startCaveEncounter();
  // These test the boss's blows, not the camera's look at it.
  sim.skipCutaway();
  const boss = sim.enemies.find(e => e.caveBoss)!;
  boss.caveBoss = caveBossFor(archetype);
  boss.speed = 0;
  titanBrain(boss)!.slamCd = 0;
  Object.assign(sim.hero, { hp: 999, maxHp: 999, attackCd: 1e6 });
  return { sim, boss };
}

describe("cavern bosses", () => {
  it("keeps ground blows on their own level, while cast blows reach any ledge", () => {
    for (const shape of ["slam", "ring", "line"] as const) {
      const at = shape === "ring" ? 40 : 20;
      expect(caveAttackHits({ ...base, shape }, 0, at, 0), shape).toBe(true);
      expect(caveAttackHits({ ...base, shape }, 0, at, CAVE_STEP), shape).toBe(true);
      expect(caveAttackHits({ ...base, shape }, 0, at, 12), shape).toBe(false);
    }
    expect(caveAttackHits({ ...base, shape: "mark" }, 0, 20, 12)).toBe(true);
    expect(caveAttackHits({ ...base, shape: "cross" }, 0, 20, 12)).toBe(true);
  });

  it("chains a phase-two follow-up shaped to catch the dodge", () => {
    const follow = (index: number, previous: CaveBossAttack, step = 0) =>
      caveBossFollowUp(caveBossFor(index), previous, step, 0, 0, 0, 50);
    // Guardian: a slam, then a ring that reaches past where the hero stepped back to.
    const ring = follow(0, { ...base, shape: "slam", reach: 53 })!;
    expect(ring.shape).toBe("ring");
    expect(caveAttackHits(ring, 0, 70)).toBe(true);
    expect(follow(0, ring, 1)).toBeNull();
    // Reaver: a ring, then a slam on the hole in its middle.
    const slam = follow(3, { ...base, shape: "ring", reach: 74 })!;
    expect(slam.shape).toBe("slam");
    expect(caveAttackHits(slam, 0, 10)).toBe(true);
    // Hexer: three marks in all, each landing on the hero.
    const mark = { ...base, shape: "mark" as const, reach: 27 };
    expect(follow(2, mark, 0)).toMatchObject({ shape: "mark", x: 0, y: 50 });
    expect(follow(2, mark, 1)).not.toBeNull();
    expect(follow(2, mark, 2)).toBeNull();
    // Sentinel: the second cross turns to the diagonals.
    const cross = follow(4, { ...base, shape: "cross", reach: 83 })!;
    expect(caveAttackHits(cross, 30, 30)).toBe(true);
    expect(caveAttackHits(cross, 0, 40)).toBe(false);
    // Every follow-up gathers faster than an opening blow.
    expect(cross.duration).toBeLessThan(caveBossFor(4).windup);
  });

  it("raises two climbable daises in every sanctum", () => {
    for (let seed = 0; seed < 12; seed++) {
      const cave = buildCave(seed);
      const last = cave.regions[cave.regions.length - 1];
      let raised = 0;
      for (const cell of cave.world.floor.values()) {
        if (cell.z - cell.base >= 12 && Math.abs(cell.y + CAVE_TILE / 2 - last.origin) < last.depth) raised++;
      }
      expect(raised, `seed ${seed}`).toBeGreaterThan(20);
      expect(last.name).toBe("GUARDIAN'S SANCTUM");
    }
  });

  it("follows a missed blow with another once enraged, but not after a hit", () => {
    const { sim, boss } = sanctum(0);
    titanBrain(boss)!.enraged = true;
    Object.assign(sim.hero, { x: boss.x, y: boss.y - 100 });
    boss.caveAttack = { ...base, shape: "slam", x: boss.x, y: boss.y, reach: 53, remaining: 1, z: sim.surfaceZ(boss.x, boss.y) };
    sim.step();
    expect(boss.caveAttack?.shape).toBe("ring");
    // Standing in the slam this time: knocked down, and the boss recovers instead.
    const again = sanctum(0);
    titanBrain(again.boss)!.enraged = true;
    Object.assign(again.sim.hero, { x: again.boss.x, y: again.boss.y - 20 });
    again.boss.caveAttack = { ...base, shape: "slam", x: again.boss.x, y: again.boss.y, reach: 53, remaining: 1, z: again.sim.surfaceZ(again.boss.x, again.boss.y) };
    again.sim.step();
    expect(again.boss.caveAttack).toBeUndefined();
    expect(again.sim.hero.knockdownTimer).toBeGreaterThan(0);
  });

  it("staggers a charging boss that runs into rock, leaving it open", () => {
    const { sim, boss } = sanctum(1);
    const floor = sim.cave!.world.floor;
    // Aim the charge at the nearest wall, away from the hero.
    let wallStep = 0;
    for (let step = 6; step < 400; step += 6) {
      if (!floor.has(caveCellKey(Math.floor((boss.x - step) / CAVE_TILE), Math.floor(boss.y / CAVE_TILE)))) {
        wallStep = step;
        break;
      }
    }
    expect(wallStep).toBeGreaterThan(0);
    Object.assign(sim.hero, { x: boss.x + 60, y: boss.y });
    const attack: CaveBossAttack = { ...base, shape: "line", x: boss.x, y: boss.y, dx: -1, dy: 0, reach: wallStep + 60, remaining: 1 };
    (sim as unknown as { beginCaveAttack(e: Enemy, a: CaveBossAttack): void }).beginCaveAttack(boss, attack);
    expect(attack.blocked).toBe(true);
    attack.remaining = 1;
    sim.step();
    expect(boss.caveDazed).toBe(CAVE_BOSS_DAZE);
    const hurt = (sim as unknown as { damageEnemy(e: Enemy, d: number, kx: number, ky: number): void });
    const blow = () => {
      const hp = boss.hp;
      hurt.damageEnemy.call(sim, boss, 20, 0, 0);
      return hp - boss.hp;
    };
    const dazed = blow();
    boss.caveDazed = 0;
    expect(dazed).toBe(Math.round(blow() * 1.5));
  });
});
