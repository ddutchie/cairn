import { describe, expect, it } from "vitest";
import { CAVE_TILE, caveCellKey } from "./cave";
import { CaveFlow } from "./cave-nav";
import { CharacterRigs, FOE_RIG_SCALE } from "./character-rigs";
import { STALKER_CROUCH, type StalkerBrain, type FoeCtx } from "./foes";
import { castWard } from "./foes/shaman";
import type { FoeKind } from "./models";
import { FROST_SLOW } from "./skills";
import { LittleFireSim, SPIT_WINDUP, type Enemy } from "./sim";

/** A daytime field with the hero by the fire and no wave running. */
function field(): LittleFireSim {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  sim.startGame("melee");
  sim.enemies = [];
  Object.assign(sim.hero, { x: 0, y: 60, attackCd: 1e6 });
  return sim;
}

function foe(sim: LittleFireSim, kind: Enemy["kind"], dx: number, dy: number): Enemy {
  const e = sim.spawnWaveEnemy(kind);
  Object.assign(e, { x: sim.hero.x + dx, y: sim.hero.y + dy, speed: 0, attackCd: 0, hp: 999, maxHp: 999 });
  return e;
}

describe("A Little Fire foes", () => {
  it("gives every kind, above and below ground, glowing parts that read at night", () => {
    const rigs = new CharacterRigs();
    for (const kind of Object.keys(FOE_RIG_SCALE) as FoeKind[]) {
      for (const cave of [false, true]) {
        const tris = rigs.foeRig(kind, cave).kit.parts.flatMap(part => part.mesh.tris);
        expect(tris.filter(tri => tri.emit).length, `${kind}${cave ? " (cave)" : ""}`).toBeGreaterThan(10);
      }
    }
  });

  it("lands a stalker before the bite tell and lets the hero dodge", () => {
    const sim = field();
    const wolf = foe(sim, "stalker", 50, 0);
    const brain = wolf.brain as StalkerBrain;
    brain.cooldown = 0;
    sim.step();
    expect(brain.crouch).toBe(STALKER_CROUCH);
    expect(wolf.yaw).toBeCloseTo(-Math.PI / 2);
    for (let i = 0; i < STALKER_CROUCH; i++) sim.step();
    expect(brain.crouch).toBe(0);
    expect(brain.pounce).toBeGreaterThan(0);
    sim.hero.x = wolf.x - 15;
    const hp = sim.hero.hp;
    sim.step();
    expect(wolf.windup).toBeGreaterThan(0);
    expect(brain.pounce).toBe(0);
    sim.hero.x -= 40;
    for (let i = wolf.windup!; i > 0; i--) sim.step();
    expect(wolf.struck).toBeGreaterThan(0);
    expect(sim.hero.hp).toBe(hp);
    expect(brain.cooldown).toBeGreaterThan(0);
  });

  it.each([["brute", 10], ["imp", 4]] as const)("holds a missed %s strike before turning to pursue", (kind, ticks) => {
    const sim = field();
    const e = foe(sim, kind, 12, 0);
    e.speed = 1;
    e.aggroTimer = 100;
    e.windup = e.windupMax = 1;
    sim.hero.x -= 18;
    const hp = sim.hero.hp;
    sim.step();
    const impact = [e.x, e.y, e.yaw];
    sim.hero.y += 20;
    for (let i = 1; i < ticks; i++) {
      sim.step();
      expect([e.x, e.y, e.yaw]).toEqual(impact);
    }
    expect(sim.hero.hp).toBe(hp);
    sim.step();
    expect(e.y).toBeGreaterThan(impact[1]);
    expect(e.attackCd).toBe(45 - ticks);
  });

  it.each(["windup", "pinned", "struck"] as const)("makes the pack yield during %s", state => {
    const sim = field();
    const a = foe(sim, "brute", 32, 0);
    const b = foe(sim, "imp", 38, 0);
    a[state] = 8;
    sim.step();
    expect(a.x).toBe(32);
    expect(b.x).toBeGreaterThan(38);
  });

  it("fans out behind a camp attacker but keeps a clear approach direct", () => {
    for (const crowded of [false, true]) {
      const sim = field();
      sim.hero.y = 160;
      const rear = foe(sim, "brute", 0, 0);
      Object.assign(rear, { x: sim.fire.x, y: sim.fire.y + 40, speed: 0.8 });
      if (crowded) Object.assign(foe(sim, "brute", 0, 0), { x: sim.fire.x, y: sim.fire.y + 20 });
      sim.step();
      expect(Math.abs(rear.x - sim.fire.x) > 0.1).toBe(crowded);
      for (let i = 0; i < 60; i++) sim.step();
      expect(Math.hypot(rear.x - sim.fire.x, rear.y - sim.fire.y)).toBeLessThanOrEqual(22);
    }
  });

  it("keeps an imp focused across the notice boundary until the hero pulls clear", () => {
    const sim = field();
    const imp = foe(sim, "imp", 0, 0);
    imp.y = sim.fire.y + 80;
    imp.aggroTimer = 0;
    const facesHero = (distance: number) => {
      sim.hero.y = imp.y + distance;
      sim.step();
      return Math.cos(imp.yaw) > 0;
    };
    expect(facesHero(74)).toBe(false);
    expect(facesHero(71)).toBe(true);
    expect(facesHero(74)).toBe(true);
    expect(facesHero(81)).toBe(false);
    expect(facesHero(74)).toBe(false);
    imp.aggroTimer = 30;
    expect(facesHero(105)).toBe(true);
  });

  it("winds up every melee strike, and the hero can step out of its reach", () => {
    for (const dodge of [false, true]) {
      const sim = field();
      const imp = foe(sim, "imp", 10, 0);
      const hp = sim.hero.hp;
      for (let i = 0; i < 4 && !imp.windup; i++) sim.step();
      expect(imp.windup).toBeGreaterThan(0);
      expect(sim.hero.hp).toBe(hp);
      if (dodge) sim.hero.x += 40;
      for (let i = 0; i < 20; i++) sim.step();
      expect(sim.hero.hp < hp).toBe(!dodge);
    }
  });

  it("lobs a spitter's glob at the spot it marked, so moving off it dodges", () => {
    for (const dodge of [false, true]) {
      const sim = field();
      const spitter = foe(sim, "spitter", 0, 80);
      const hp = sim.hero.hp;
      for (let i = 0; i < 4 && !spitter.aim; i++) sim.step();
      expect(spitter.aim).toBeTruthy();
      expect(spitter.windupMax).toBe(SPIT_WINDUP);
      if (dodge) sim.hero.x += 40;
      for (let i = 0; i < SPIT_WINDUP + 60; i++) sim.step();
      expect(sim.foeShots).toHaveLength(0);
      expect(sim.hero.hp < hp).toBe(!dodge);
    }
  });

  it("slows a chilled bat on its flying movement path", () => {
    const distance = (chilled: number) => {
      const sim = field();
      const bat = foe(sim, "bat", 0, 100);
      bat.speed = 2;
      bat.chilled = chilled;
      const { x, y } = bat;
      sim.step();
      return Math.hypot(bat.x - x, bat.y - y);
    };
    const normal = distance(0);
    expect(normal).toBeCloseTo(2);
    expect(distance(20)).toBeCloseTo(normal * FROST_SLOW);
  });

  it("lets a shaman ward its allies so they take half damage", () => {
    const sim = field();
    const brute = foe(sim, "brute", 60, 60);
    const shaman = foe(sim, "shaman", 90, 60);
    const hit = (e: Enemy) => {
      const before = e.hp;
      (sim as unknown as { damageEnemy(e: Enemy, d: number, kx: number, ky: number): void }).damageEnemy(e, 20, 0, 0);
      return before - e.hp;
    };
    expect(hit(brute)).toBe(20);
    castWard(shaman, (sim as unknown as { foeSystem: { foeCtx: FoeCtx } }).foeSystem.foeCtx);
    expect(brute.warded).toBeGreaterThan(0);
    expect(hit(brute)).toBe(10);
  });

  it("routes a crawler up a cliff that walkers must go round", () => {
    // Two floor levels 18 apart, joined only by a ramp at the far east end.
    const ramp = [0, 0, 0, 6, 12, 18];
    const floor = new Map<number, { x: number; y: number; z: number }>();
    for (let c = 0; c < 10; c++) {
      for (let r = 0; r < 6; r++) {
        floor.set(caveCellKey(c, r), { x: c * CAVE_TILE, y: r * CAVE_TILE, z: c === 9 ? ramp[r] : r < 3 ? 0 : 18 });
      }
    }
    const open = () => true;
    const walk = new CaveFlow(), climb = new CaveFlow(Infinity);
    walk.build(floor, 2 * CAVE_TILE, 5 * CAVE_TILE, 64, open);
    climb.build(floor, 2 * CAVE_TILE, 5 * CAVE_TILE, 64, open);
    const start = caveCellKey(2, 0);
    expect(climb.dist.get(start)).toBe(5);
    expect(walk.dist.get(start)! > 10).toBe(true);
  });
});

describe("kill shots", () => {
  const kill = (sim: LittleFireSim, e: Enemy) => {
    e.hp = 1;
    (sim as unknown as { damageEnemy(e: Enemy, d: number, kx: number, ky: number): void }).damageEnemy(e, 50, 0, 1);
  };

  it("slows time and pushes in when a titan falls, but not for a common foe", () => {
    const sim = field();
    kill(sim, foe(sim, "brute", 20, 0));
    expect(sim.slow.focus).toBeNull();
    const titan = foe(sim, "titan", 30, 0);
    titan.isBoss = true;
    kill(sim, titan);
    expect(sim.slow.active).toBe(true);
    expect(sim.slow.focus?.x).toBeCloseTo(titan.x);
    expect(sim.slow.scale).toBeLessThan(0.5);
  });

  it("runs gameplay slower, while the effects clock still moves every tick", () => {
    const sim = field();
    const titan = foe(sim, "titan", 30, 0);
    titan.isBoss = true;
    kill(sim, titan);
    sim.hitstop = 0;
    const anim = sim.animT, fx = sim.fxT;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.animT - anim).toBeLessThan(10);
    expect(sim.fxT).toBeGreaterThan(fx);
  });

  it("does not chain two in a row, nor play under Reduce Motion", () => {
    const sim = field();
    const a = foe(sim, "titan", 30, 0), b = foe(sim, "titan", -30, 0);
    a.isBoss = b.isBoss = true;
    expect(sim.killShot(a.x, a.y, 0, 100)).toBe(true);
    expect(sim.killShot(b.x, b.y, 0, 100)).toBe(false);
    const calm = field();
    Object.assign(calm, { calm: true });
    expect(calm.killShot(0, 0, 0, 100)).toBe(false);
  });
});
