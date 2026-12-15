import { describe, expect, it } from "vitest";
import { CharacterRigs } from "./character-rigs";
import { FOES } from "./foes";
import type { FoeKind } from "./models";
import { evaluateFoe } from "./passes/foes";
import { STRIKE_TICKS } from "./foes/types";
import { showcaseFoe, stageMove } from "./foes/showcase";
import type { Enemy } from "./sim";

const KINDS = Object.keys(FOES) as FoeKind[];

function foe(kind: FoeKind, over: Partial<Enemy> = {}): Enemy {
  return { id: 3, kind, brain: FOES[kind].brain?.(3), x: 0, y: 0, z: 0, yaw: 0, hitFlash: 0, attackCd: 0, windup: 0, windupMax: 0, ...over } as unknown as Enemy;
}

const finite = (n: number) => Number.isFinite(n);

describe("one pose path for every foe", () => {
  const rigs = new CharacterRigs();
  it("settles stopped feet, holds through windup and resumes on travel", () => {
    const e = foe("brute", { speed: 1 });
    const rig = rigs.foeRig("brute");
    const leg = (animT: number) => evaluateFoe({ sim: { calm: false, animT } }, e, rig, {}).pose.parts[rig.slots.legL!].pitch;
    expect(Math.abs(leg(0))).toBe(0);
    e.x += 4;
    const walking = leg(4);
    expect(Math.abs(walking)).toBeGreaterThan(0.1);
    expect(leg(4)).toBe(walking);
    expect(Math.abs(leg(8))).toBe(0);
    e.windup = e.windupMax = 24;
    e.x += 2;
    expect(Math.abs(leg(10))).toBe(0);
    e.windup = 0;
    e.x += 4;
    expect(Math.abs(leg(14))).toBeGreaterThan(0.1);
  });

  it("holds the last windup pose and releases on the strike tick", () => {
    const rig = rigs.foeRig("brute");
    const arm = (windup: number, struck = 0) => evaluateFoe(
      { sim: { calm: false, animT: 0 } }, foe("brute", { windup, windupMax: 24, struck }), rig, { moving: false },
    ).pose.parts[rig.slots.armR!].pitch;
    expect(arm(3)).toBe(arm(1));
    expect(arm(1)).toBeLessThan(arm(12));
    expect(arm(0, STRIKE_TICKS)).toBeGreaterThan(arm(1));
  });

  it("keeps heavy foes steadier on impact and suppresses recoil in calm mode", () => {
    const body = (kind: FoeKind, hitFlash: number, calm = false) => evaluateFoe(
      { sim: { calm, animT: 0 } }, foe(kind, { hitFlash }), rigs.foeRig(kind), { moving: true },
    ).pose.parts[0];
    expect(Math.abs(body("brute", 8).roll)).toBeLessThan(Math.abs(body("thief", 8).roll));
    expect(body("brute", 8, true)).toEqual(body("brute", 0, true));
  });

  it("leans with lateral hits but preserves a committed warning", () => {
    const roll = (hitSide: number, windup = 0) => evaluateFoe(
      { sim: { calm: false, animT: 0 } },
      foe("brute", { hitFlash: 8, hitSide, windup, windupMax: 24 }), rigs.foeRig("brute"), { moving: false },
    ).pose.parts[0].roll;
    expect(roll(-1)).toBeLessThan(roll(0));
    expect(roll(1)).toBeGreaterThan(roll(0));
    expect(roll(-1, 8)).toBe(roll(1, 8));
  });

  it("heats the brute's fists through windup and resets on interruption", () => {
    const rig = rigs.foeRig("brute");
    const heat = (windup: number) => evaluateFoe(
      { sim: { calm: false, animT: 0 } }, foe("brute", { windup, windupMax: 24 }), rig, { moving: false },
    ).glow;
    expect(heat(12)).toBeGreaterThan(heat(24));
    expect(heat(1)).toBeGreaterThan(heat(12));
    expect(heat(0)).toBe(1);
  });
  for (const kind of KINDS) {
    it(`${kind}: poses finitely in every frame state, above ground and below`, () => {
      for (const cave of [false, true]) {
        const rig = rigs.foeRig(kind, cave);
        for (const calm of [false, true]) {
          for (const state of [{}, { hitFlash: 6 }, { windup: 5, windupMax: 20 }]) {
            for (let t = 0; t < 120; t += 7) {
              const look = evaluateFoe({ sim: { calm, animT: t } }, foe(kind, state), rig, { moving: true });
              expect(look.pose.parts.length).toBe(rig.kit.parts.length);
              expect(finite(look.pose.lift) && finite(look.pitch) && finite(look.squash) && finite(look.glow)).toBe(true);
              for (const p of look.pose.parts) expect(finite(p.pitch) && finite(p.roll) && finite(p.yaw)).toBe(true);
            }
          }
        }
      }
    });
  }

  it("gives the same pose for the same foe on the surface rig and the cave rig", () => {
    for (const kind of KINDS) {
      const a = evaluateFoe({ sim: { calm: false, animT: 40 } }, foe(kind), rigs.foeRig(kind, false), { moving: true });
      const b = evaluateFoe({ sim: { calm: false, animT: 40 } }, foe(kind), rigs.foeRig(kind, true), { moving: true });
      expect(b.pose).toEqual(a.pose);
      expect(b.pitch).toBe(a.pitch);
    }
  });

  it("holds a sleeper and a planted foe's legs still", () => {
    const rig = rigs.foeRig("skeleton", true);
    for (const kind of KINDS) {
      const sleeper = foe(kind);
      const at = (t: number) => evaluateFoe({ sim: { calm: false, animT: t } }, sleeper, rigs.foeRig(kind, true), { moving: true, asleep: true }).pose;
      expect(at(10), kind).toEqual(at(30));
    }
    const pile = foe("skeleton");
    (pile.brain as { pile: number }).pile = 100;
    expect(evaluateFoe({ sim: { calm: false, animT: 5 } }, pile, rig, { moving: true }).pose.lift).toBe(-6);
  });
});

describe("idle figures", () => {
  it("breathes and glances when still, and does nothing mid-walk", async () => {
    const { idleLayer, IDLE_GLANCE_EVERY, humanoidPose } = await import("../pixel/rig");
    const { CharacterRigs } = await import("./character-rigs");
    const kit = new CharacterRigs().heroRig("melee", "clothes", "standard");
    const at = (t: number, still: number) => {
      const pose = humanoidPose(kit.parts.length, kit.slot, 0, 0, -1, 0);
      idleLayer(pose, kit.slot, t, still);
      return pose;
    };
    const base = humanoidPose(kit.parts.length, kit.slot, 0, 0, -1, 0);
    expect(at(40, 0)).toEqual(base);
    expect(at(22, 1).lift).not.toBe(at(67, 1).lift);
    const head = kit.slot.head!;
    // Mid-glance the head turns; the next glance turns the other way.
    const a = at(55, 1).parts[head].yaw, b = at(IDLE_GLANCE_EVERY + 55, 1).parts[head].yaw;
    expect(Math.abs(a)).toBeGreaterThan(0.4);
    expect(Math.sign(a)).toBe(-Math.sign(b));
  });
});

describe("idle foes", () => {
  it("an upright foe standing still breathes; a sleeper does not", () => {
    const rigs = new CharacterRigs();
    const fr = rigs.foeRig("brute", false);
    const foe = { id: 3, kind: "brute", x: 0, y: 0, z: 0, yaw: 0, hitFlash: 0, attackCd: 0 } as never;
    const lift = (t: number, asleep: boolean) => evaluateFoe({ sim: { calm: false, animT: t } }, foe, fr, { moving: false, asleep }).pose.lift;
    expect(lift(20, false)).not.toBe(lift(65, false));
    expect(lift(20, true)).toBe(lift(65, true));
  });
});

describe("evaluateHero", () => {
  it("eases a stop into the idle and falls back when knocked down", async () => {
    const { evaluateHero } = await import("./passes/hero");
    const hero = { walkPhase: 0, swingTimer: 0, hurtTimer: 0, knockdownTimer: 0, knockdownFrom: 45, forgedSwing: false, yaw: 0 };
    const f = { heroMove: 1, lastWalk: 0, rigs: new CharacterRigs(), sim: { hero, hitstop: 0, calm: false, animT: 0, heroClass: "melee", armor: "clothes", weapon: "standard" } } as never as Parameters<typeof evaluateHero>[0];
    evaluateHero(f);
    expect(f.heroMove).toBeCloseTo(0.75);
    hero.knockdownTimer = 30;
    const look = evaluateHero(f);
    expect(look.pitch).toBeLessThan(0);
    expect(look.down).toBeGreaterThan(0);
  });
});

describe("idle four-legged foes", () => {
  it("a stalker standing still breathes and sniffs", () => {
    const fr = new CharacterRigs().foeRig("stalker", false);
    const foe = showcaseFoe("stalker");
    stageMove(foe, null, 0);
    const look = (t: number) => evaluateFoe({ sim: { calm: false, animT: t } }, foe, fr, { moving: false });
    expect(look(10).pose.lift).not.toBe(look(50).pose.lift);
    // Some time in each glance cycle the head dips to sniff.
    const head = fr.kit.slot.head!;
    const pitches = Array.from({ length: 60 }, (_, i) => look(i * 5).pose.parts[head].pitch);
    expect(Math.max(...pitches) - Math.min(...pitches)).toBeGreaterThan(0.2);
  });
});


it("gives four distinct resting poses and keeps snow out of caves", async () => {
  const { evaluateHero } = await import("./passes/hero");
  const { LittleFireSim } = await import("./sim");
  const sim = new LittleFireSim({ width: 320, height: 180 });
  sim.startGame("range");
  const f = { sim, rigs: new CharacterRigs(), heroMove: 0, lastWalk: sim.hero.walkPhase };
  sim.animT = 65;
  sim.fire.lit = false;
  const poses = new Set<string>();
  for (const cls of ["melee", "keeper", "range", "magic"] as const) {
    sim.heroClass = cls;
    poses.add(JSON.stringify(evaluateHero(f).pose));
  }
  expect(poses.size).toBe(4);
  sim.weather = "snow";
  const cold = evaluateHero(f).pose;
  sim.weather = "clear";
  expect(evaluateHero(f).pose).not.toEqual(cold);
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.enterCave()).toBe(true);
  const sheltered = evaluateHero(f).pose;
  sim.weather = "snow";
  expect(evaluateHero(f).pose).toEqual(sheltered);
});

it("lets a visitor wake a dozing smith and ends the greeting wave", async () => {
  const { campPose } = await import("./passes/npcs");
  const kit = new CharacterRigs().getNpcRig("smith", "#ee9944");
  const pose = (near: boolean, speech: number) => campPose(kit, "smith", 60, 10, near, speech, true, false);
  expect(pose(false, -1).lift).toBeLessThan(pose(true, -1).lift);
  expect(pose(true, 28).parts[kit.slot.armL!].pitch).toBeLessThan(pose(true, 80).parts[kit.slot.armL!].pitch - .7);
});

it("samples a fresh trail once and yields immediately to a pounce or cave pursuit", async () => {
  const { stalker } = await import("./foes/stalker");
  const e = foe("stalker");
  const b = stalker.brain!(e.id);
  const ctx = { hero: { x: 110, y: 0 }, inCave: false, soundAt: () => {} } as unknown as import("./foes/types").FoeCtx;
  const target = (distance: number) => stalker.target!(e, b, ctx, distance, 200);
  expect(target(110)).toBe("hold");
  for (let i = 0; i < 21; i++) target(110);
  expect(target(110)).toBe(true);
  expect(target(180)).toBe(false);
  expect(target(110)).toBe("hold");
  expect(stalker.target!(e, b, { ...ctx, inCave: true }, 110, 200)).toBe(true);
  b.cooldown = 0;
  expect(target(70)).toBe("hold");
  expect(b.crouch).toBeGreaterThan(0);
});
