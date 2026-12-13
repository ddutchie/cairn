import { describe, expect, it } from "vitest";
import { BONE_PILE_TICKS, DANCE_BEAT, DANCE_PHRASE, danceBeat, type SkeletonBrain } from "./foes/skeleton";
import { planCaveEncounter } from "./cave-encounters";
import { LURKER_BURST_R, type LurkerBrain } from "./foes/lurker";
import { THIEF_ESCAPE, THIEF_STEAL, type ThiefBrain } from "./foes/thief";
import { LittleFireSim, type Enemy } from "./sim";
import { championChance, championName, rollChampion } from "./champions";
import { FOES, foeIgnored } from "./foes";

type Hit = { damageEnemy(e: Enemy, dmg: number, kx: number, ky: number, fromHero?: boolean): void };
const hit = (sim: LittleFireSim, e: Enemy, dmg: number) => (sim as unknown as Hit).damageEnemy(e, dmg, 0, 0, true);

function field(): LittleFireSim {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  sim.startGame("melee");
  sim.enemies = [];
  Object.assign(sim.hero, { x: 0, y: 60, attackCd: 1e6 });
  return sim;
}

describe("melee feedback", () => {
  it("confirms one cleave and no damage on protected bones", () => {
    const sim = field();
    sim.weapon = "deep";
    const brute = sim.spawnWaveEnemy("brute");
    hit(sim, brute, 1);
    hit(sim, sim.spawnWaveEnemy("imp"), 1);
    expect(brute.hitWeight).toBeGreaterThan(1);
    expect(sim.events.filter(e => e === "hit-maul")).toHaveLength(1);
    const bones = sim.spawnWaveEnemy("skeleton");
    Object.assign(bones.brain!, { pile: 10, guarded: true });
    sim.events.length = 0;
    hit(sim, bones, 10);
    expect(bones.hitFlash).toBe(0);
    expect(sim.events).not.toContain("hit-maul");
    expect(sim.pops.at(-1)?.text).toBe("BLOCKED");
  });

  it("projects contact onto the enemy's side at the moment of impact", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("brute");
    Object.assign(e, { x: 0, y: 70, yaw: 0 });
    const combat = sim as unknown as Hit;
    combat.damageEnemy(e, 1, 1, 0);
    expect(e.hitSide).toBeCloseTo(-1);
    e.yaw = Math.PI / 2;
    combat.damageEnemy(e, 1, 1, 0);
    expect(e.hitSide).toBeCloseTo(0);
    combat.damageEnemy(e, 1, 0, 2);
    expect(e.hitSide).toBeCloseTo(1);
    hit(sim, e, 1);
    expect(e.hitSide).toBe(0);
  });

  it("weights the maul, caps a cleave and keeps calm mode still", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("brute");
    hit(sim, e, 2);
    const light = sim.shake;
    expect(light).toBeGreaterThan(0);
    expect(sim.events).toContain("hit-blade");
    sim.weapon = "deep";
    hit(sim, e, 2);
    const heavy = sim.shake;
    expect(heavy).toBeGreaterThan(light);
    expect(sim.events).toContain("hit-maul");
    hit(sim, e, 2);
    expect(sim.shake).toBe(heavy);
    sim.shake = 0;
    sim.calm = true;
    hit(sim, e, 2);
    expect(sim.shake).toBe(0);
  });
});

describe("bone dancers", () => {
  it("keep one four-beat phrase off the clock, so a troupe moves as one", () => {
    expect(danceBeat(0).beat).toBe(0);
    expect(danceBeat(DANCE_BEAT * 3).beat).toBe(3);
    expect(danceBeat(DANCE_BEAT * DANCE_PHRASE).beat).toBe(0);
    const sim = field();
    const a = sim.spawnWaveEnemy("skeleton"), b = sim.spawnWaveEnemy("skeleton");
    Object.assign(a, { x: -60, y: 200 });
    Object.assign(b, { x: 60, y: 200 });
    for (let i = 0; i < 30; i++) sim.step();
    expect((a.brain as SkeletonBrain).beat).toBe((b.brain as SkeletonBrain).beat);
  });

  it("collapse into bones on their first killing blow, and rise again if left", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("skeleton");
    Object.assign(e, { x: 0, y: 200, hp: 10, maxHp: 20 });
    hit(sim, e, 50);
    const brain = e.brain as SkeletonBrain;
    expect(e.hp).toBe(1);
    expect(brain.pile).toBe(BONE_PILE_TICKS);
    for (let i = 0; i < BONE_PILE_TICKS + 2; i++) sim.step();
    expect(brain.pile).toBe(0);
    expect(e.hp).toBe(12);
    // The second time is for good.
    hit(sim, e, 50);
    expect(e.hp).toBeLessThanOrEqual(0);
  });

  it("die to any blow on the pile", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("skeleton");
    Object.assign(e, { x: 0, y: 200, hp: 10, maxHp: 20 });
    hit(sim, e, 50);
    hit(sim, e, 1);
    expect(e.hp).toBeLessThanOrEqual(0);
  });

  it("keep rising, untouchable as bones, while their shaman lives", () => {
    const sim = field();
    const caller = sim.spawnWaveEnemy("shaman");
    Object.assign(caller, { x: 80, y: 260, speed: 0 });
    const e = sim.spawnWaveEnemy("skeleton");
    Object.assign(e, { x: 0, y: 260, hp: 10, maxHp: 20 });
    sim.step();
    const brain = e.brain as SkeletonBrain;
    for (let round = 0; round < 3; round++) {
      hit(sim, e, 50);
      expect(brain.pile).toBe(BONE_PILE_TICKS);
      expect(foeIgnored(e)).toBe(true);
      hit(sim, e, 999);
      expect(e.hp).toBe(1);
      for (let i = 0; i < BONE_PILE_TICKS + 2; i++) sim.step();
      expect(e.hp).toBe(12);
    }
    // With the caller dead the bones can be finished.
    hit(sim, caller, 9999);
    hit(sim, e, 50);
    // A kill holds the world a few frames (hit-stop) before the foes step again.
    for (let i = 0; i < 4; i++) sim.step();
    expect(foeIgnored(e)).toBe(false);
    hit(sim, e, 1);
    expect(e.hp).toBeLessThanOrEqual(0);
  });

  it("dance in a cavern hall from the second chamber on", () => {
    const roll = () => 0.99;
    expect(planCaveEncounter("hall", 0, roll).foes.some(f => f.kind === "skeleton")).toBe(false);
    const troupe = planCaveEncounter("hall", 1, roll).foes.filter(f => f.kind === "skeleton");
    expect(troupe).toHaveLength(3);
    expect(troupe.every(f => f.dormant)).toBe(true);
    expect(planCaveEncounter("hall", 1, roll).foes.filter(f => f.kind === "shaman")).toHaveLength(1);
  });

  it("send reinforcement waves from the second fight on, and more of them deeper and later", () => {
    const roll = () => 0.5;
    expect(planCaveEncounter("hall", 1, roll).waves).toHaveLength(0);
    expect(planCaveEncounter("hall", 1, roll, 3).waves).toHaveLength(1);
    expect(planCaveEncounter("hall", 2, roll).waves).toHaveLength(1);
    expect(planCaveEncounter("hall", 5, roll).waves).toHaveLength(2);
    expect(planCaveEncounter("hall", 3, roll, 5).waves).toHaveLength(2);
    // A burrow room is pressure enough.
    expect(planCaveEncounter("hall", 5, roll, 9, "anchor").waves).toHaveLength(0);
    // Reinforcements arrive awake.
    expect(planCaveEncounter("hall", 5, roll).waves.flat().every(f => !f.dormant)).toBe(true);
  });
});

describe("ember thieves", () => {
  it("steal from the fire, flee with it, and spill logs when caught", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("thief");
    Object.assign(e, { x: sim.fire.x + 12, y: sim.fire.y });
    const fuel = sim.fire.fuel;
    sim.step();
    const brain = e.brain as ThiefBrain;
    expect(brain.carry).toBeGreaterThan(0);
    expect(sim.fire.fuel).toBeLessThan(fuel);
    const d0 = Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y);
    for (let i = 0; i < 30; i++) sim.step();
    expect(Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y)).toBeGreaterThan(d0 + 10);
    const drops = sim.drops.length;
    hit(sim, e, 999);
    expect(sim.drops.length).toBe(drops + 2);
  });

  it("get away with the fuel once far enough out", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("thief");
    (e.brain as ThiefBrain).carry = THIEF_STEAL;
    Object.assign(e, { x: sim.fire.x + THIEF_ESCAPE + 5, y: sim.fire.y });
    const slain = sim.foesSlain;
    sim.step();
    expect(e.hp).toBeLessThanOrEqual(0);
    expect(sim.foesSlain).toBe(slain);
  });
});

describe("snow lurkers", () => {
  it("travel buried, and burst out when the hero comes close or strikes the drift", () => {
    const sim = field();
    const e = sim.spawnWaveEnemy("lurker");
    Object.assign(e, { x: sim.hero.x + 120, y: sim.hero.y });
    sim.step();
    expect((e.brain as LurkerBrain).buried).toBe(true);
    e.x = sim.hero.x + LURKER_BURST_R - 5;
    sim.step();
    expect((e.brain as LurkerBrain).buried).toBe(false);

    const struck = sim.spawnWaveEnemy("lurker");
    Object.assign(struck, { x: sim.hero.x - 150, y: sim.hero.y, hp: 500, maxHp: 500 });
    hit(sim, struck, 10);
    expect(struck.hp).toBe(495);
    sim.step();
    expect((struck.brain as LurkerBrain).buried).toBe(false);
  });
});

describe("champions", () => {
  it("roll from night 3, never as titans or thieves, at up to one in ten", () => {
    expect(championChance(2)).toBe(0);
    expect(championChance(30)).toBe(0.1);
    expect(rollChampion("imp", 2, () => 0)).toBeNull();
    expect(rollChampion("titan", 9, () => 0)).toBeNull();
    expect(rollChampion("thief", 9, () => 0)).toBeNull();
    expect(rollChampion("imp", 9, () => 0.99)).toBeNull();
    expect(rollChampion("imp", 9, () => 0)).toBe("swift");
    expect(championName("skeleton", "hulking")).toBe("HULKING DANCER");
  });

  it("take less as warded, pay three times the score, and a brooding one splits into imps", () => {
    const sim = field();
    const warded = sim.spawnWaveEnemy("stalker");
    Object.assign(warded, { x: 0, y: 300, hp: 500, maxHp: 500, champion: "warded" });
    hit(sim, warded, 10);
    expect(warded.hp).toBe(494);

    const brood = sim.spawnWaveEnemy("brute");
    Object.assign(brood, { x: 100, y: 300, hp: 5, maxHp: 5, champion: "brooding" });
    const score = sim.score, foes = sim.enemies.length;
    hit(sim, brood, 50);
    expect(sim.score - score).toBe(3 * FOES.brute.tuning.score);
    const imps = sim.enemies.filter(e => e.kind === "imp");
    expect(imps).toHaveLength(2);
    expect(imps.every(e => !e.champion)).toBe(true);
    expect(sim.enemies.length).toBe(foes + 2);
  });
});

describe("bone piles in the cavern", () => {
  it("fall into the heap over a few ticks and lie flat once down", async () => {
    const { evaluateFoe } = await import("./passes/foes");
    const { CharacterRigs } = await import("./character-rigs");
    const sim = field();
    const e = sim.spawnWaveEnemy("skeleton");
    e.cave = true;
    const rig = new CharacterRigs().foeRig("skeleton", true);
    const at = (animT: number) => evaluateFoe({ sim: { calm: false, animT } }, e, rig, { moving: true }).pose.lift;
    const standing = at(10);
    (e.brain as SkeletonBrain).pile = BONE_PILE_TICKS;
    expect(at(12)).toBe(standing); // the fade starts where it stood
    const falling = at(15);
    expect(falling).toBeLessThan(standing);
    expect(falling).toBeGreaterThan(-6);
    expect(at(40)).toBe(-6);
  });
});
