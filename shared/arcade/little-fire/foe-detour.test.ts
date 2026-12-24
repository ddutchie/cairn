import { describe, expect, it } from "vitest";
import { BENCH_WORLD_SEED } from "./bench";
import { detourStep, type FoeProgress } from "./foe-detour";
import { THIEF_ESCAPE, type ThiefBrain } from "./foes/thief";
import { LittleFireSim, type Enemy } from "./sim";

/** Private parts of the sim this test drives directly. */
interface Inner {
  seed: number;
  buildWorld(): void;
  foeSystem: { stepEnemies(): void; isEnemyBlocked(x: number, y: number): boolean };
}

function world(seed: number) {
  const sim = new LittleFireSim({ width: 320, height: 180, standalone: true });
  sim.standaloneSeed = BENCH_WORLD_SEED;
  sim.startGame("melee");
  const inner = sim as unknown as Inner;
  inner.seed = seed;
  inner.buildWorld();
  sim.setPhase("night");
  return { sim, inner };
}

/** Walk one foe alone until `there`, and say whether it got there in good time. */
function walks({ sim, inner }: ReturnType<typeof world>, foe: Enemy, distance: number, there: () => boolean): boolean {
  sim.enemies.length = 0;
  sim.enemies.push(foe);
  const limit = (distance / foe.speed) * 3 + 1100;
  for (let t = 0; t < limit; t++) {
    foe.hp = foe.maxHp;
    sim.hero.hp = sim.hero.maxHp;
    sim.hero.x = sim.fire.x;
    sim.hero.y = sim.fire.y + 30;
    sim.fire.fuel = sim.fire.maxFuel;
    inner.foeSystem.stepEnemies();
    if (there()) return true;
  }
  return false;
}

describe("foes find their way", () => {
  // The second and third worlds held foes in rock pockets when steering was all they had.
  it.each([1000, 1154, 1231])("from behind every rock and around every bridge in world %i", (seed) => {
    const w = world(seed), { sim, inner } = w;
    const starts: { x: number; y: number }[] = [];
    for (const r of sim.rocks) {
      const d = Math.hypot(r.x, r.y);
      if (r.kind === "flower" || d < 90 || d > 620) continue;
      const away = Math.atan2(r.y, r.x), gap = (r.kind === "crag" ? 14 : 10) * r.scale + 9;
      for (const turn of [-0.5, 0.5]) starts.push({ x: r.x + Math.cos(away + turn) * gap, y: r.y + Math.sin(away + turn) * gap });
    }
    for (const b of sim.bridges) for (let k = 0; k < 12; k++) {
      const a = (k / 6) * Math.PI, d = 30 + (k % 4) * 22;
      starts.push({ x: b.x + Math.cos(a) * d, y: b.y + Math.sin(a) * d });
    }
    const stuck: string[] = [];
    for (const s of starts) {
      if (inner.foeSystem.isEnemyBlocked(s.x, s.y)) continue;
      const foe = Object.assign(sim.spawnWaveEnemy("imp"), s);
      const near = () => Math.hypot(foe.x - sim.fire.x, foe.y - sim.fire.y) < 62;
      if (!walks(w, foe, Math.hypot(s.x, s.y), near)) stuck.push(`${s.x.toFixed(0)},${s.y.toFixed(0)}`);
    }
    expect(starts.length).toBeGreaterThan(50);
    expect(stuck).toEqual([]);
  }, 30_000);

  it("gets a thief with its sack away from every side of the fire", () => {
    const w = world(1000), { sim } = w;
    const stuck: number[] = [];
    for (let k = 0; k < 36; k++) {
      const a = (k / 18) * Math.PI;
      const foe = Object.assign(sim.spawnWaveEnemy("thief"), { x: Math.cos(a) * 80, y: Math.sin(a) * 80 });
      (foe.brain as ThiefBrain).carry = 22;
      if (!walks(w, foe, THIEF_ESCAPE, () => !sim.enemies.length || Math.hypot(foe.x, foe.y) > THIEF_ESCAPE)) stuck.push(k);
    }
    expect(stuck).toEqual([]);
  }, 30_000);

  it("drops a way round when the foe is knocked off it, or its target is somewhere else", () => {
    const yes = () => true;
    const onRoute = (): { x: number; y: number; progress?: FoeProgress } => ({
      x: 0, y: 0, progress: { tx: 200, ty: 0, best: 200, idle: 0, route: [{ x: 9, y: 9 }, { x: 18, y: 9 }], ttl: 100 },
    });
    expect(detourStep(onRoute(), 210, 0, false, yes, yes)).toEqual({ x: 9, y: 9 });
    expect(detourStep(Object.assign(onRoute(), { x: -30 }), 200, 0, false, yes, yes)).toBeNull();
    expect(detourStep(onRoute(), -200, 0, false, yes, yes)).toBeNull();
  });
});
