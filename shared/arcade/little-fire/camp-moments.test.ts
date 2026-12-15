import { expect, it } from "vitest";
import { LittleFireSim } from "./sim";
import { bargainAge, CampMoments } from "./systems/camp-moments";

function visit(id: string) {
  const sim = new LittleFireSim({ width: 288, height: 162, standalone: true });
  sim.startGame("magic");
  const npc = sim.npcs.find(n => n.id === id)!;
  Object.assign(sim.hero, { x: npc.x, y: npc.y - 15, yaw: 0 });
  const calls: string[] = [];
  const ctx = { t: 0, hero: sim.hero, npcs: sim.npcs, calm: false, soundAt: (name: string) => { calls.push(name); } };
  const moments = new CampMoments();
  function step(t: number, talking = false) {
    ctx.t = t;
    moments.step(ctx, talking);
  }
  return { npc, sim, moments, calls, ctx, step };
}

it("holds the forge beat for speech and cancels a pending roll in calm mode", () => {
  const { moments, npc, step, calls, ctx } = visit("smith");
  moments.upgrade(npc, 0);
  step(35, true);
  expect(calls).toEqual([]);
  step(36);
  step(60);
  expect(calls).toEqual(["amb-anvil", "amb-thunder"]);
  moments.upgrade(npc, 510);
  step(540);
  ctx.calm = true;
  step(564);
  expect(calls).toHaveLength(3);
});

it("answers a turn away once, even if the hero turns back immediately", () => {
  const { step, ctx, calls } = visit("keeper");
  for (const t of [0, 75]) {
    ctx.hero.yaw = 0;
    step(t);
    ctx.hero.yaw = Math.PI;
    step(t + 1);
    step(t + 6);
    step(t + 37);
  }
  expect(calls).toEqual(["amb-raven", "amb-raven-reply"]);
});

it("lights the thread only after a paid upgrade", () => {
  const { sim, npc } = visit("mystic");
  sim.hero.wood = 0;
  expect(sim.tradeWithNpc("upgrade", npc)).toBe(false);
  expect(bargainAge(npc, sim.t)).toBe(Infinity);
  sim.hero.wood = sim.npcUpgradeCost(npc);
  expect(sim.tradeWithNpc("upgrade", npc)).toBe(true);
  expect(bargainAge(npc, sim.t)).toBe(0);
  expect(sim.upgrades.wisp).toBe(1);
});
