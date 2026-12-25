import { expect, it } from "vitest";
import { createGameOutbox, type GameToHostMsg } from "../bridge";
import { DEFAULT_ARCADE_FX, parseArcadeFx } from "../pixel/fx-settings";
import { FeedbackGate } from "./feedback";
import { LittleFireSim } from "./sim";

it("coalesces hits, interrupts gathering for danger and ignores empty swings", () => {
  const gate = new FeedbackGate();
  expect(gate.take(["fire-blade"], [], 0)).toBeUndefined();
  expect(gate.take(["wood-pickup", "wood-pickup"], [], 1)).toHaveLength(1);
  expect(gate.take(["chop"], [], 20)).toBeUndefined();
  expect(gate.take(["hearth-hit", "hit-maul"], [], 40)?.map(p => p.delayMs)).toEqual([0, 105]);
  expect(gate.take(["hearth-hit"], [], 110)).toBeUndefined();
  expect(gate.take(["hero-hurt", "hearth-hit"], [], 115)?.[0].style).toBe("impactHeavy");
  expect(gate.take(["hit-maul"], [], 360)?.[0].durationMs).toBe(85);
});

it("limits ground impact to nearby slams", () => {
  const gate = new FeedbackGate();
  const slam = { event: "foe-titan-slam", gain: .2, x: 0, y: 0, muffle: 0, pan: 0 } as const;
  expect(gate.take([], [slam], 1)).toBeUndefined();
  expect(gate.take([], [{ ...slam, gain: .8 }], 2)?.[0].durationMs).toBe(165);
});

it("sends distinct fire feedback even with muted audio and respects a saved opt-out", () => {
  const sim = new LittleFireSim({ width: 480, height: 270, standalone: true });
  sim.startGame();
  sim.events.length = 0;
  const messages: GameToHostMsg[] = [];
  const box = createGameOutbox(sim, 0, msg => messages.push(msg), "little-fire");
  sim["fireSystem"].strikeFire(2);
  expect(sim.events).toEqual(["hearth-hit"]);
  box.afterSteps(DEFAULT_ARCADE_FX, false);
  expect(messages.find(m => m.type === "feedback")?.pulses).toHaveLength(2);
  messages.length = 0;
  sim.events.push("hero-hurt");
  box.afterSteps(parseArcadeFx({ vibration: false }), true);
  expect(messages.some(m => m.type === "feedback")).toBe(false);
  expect(messages.some(m => m.type === "events")).toBe(true);
});

it("rumbles on dash, ignores passive fire-impact, and falls back to shared HAPTICS for unranked interaction events", () => {
  const gate = new FeedbackGate();
  expect(gate.take(["fire-impact"], [], 5)).toBeUndefined();
  expect(gate.take(["dash"], [], 10)?.[0].style).toBe("rigid");
  expect(gate.take(["world-heal"], [], 200)?.[0].style).toBe("success");
});

it("lets the flare warning interrupt gathering without buzzing for distant fires", () => {
  const gate = new FeedbackGate();
  expect(gate.take(["feed"], [], 0)).toHaveLength(1);
  expect(gate.take(["world-fire-light"], [], 12)?.map(p => p.delayMs)).toEqual([0, 85]);
  expect(gate.take(["fire-sputter"], [], 20)).toBeUndefined();
  expect(gate.take(["fire-sputter"], [], 180)?.[0].style).toBe("soft");
  const fire = { event: "world-fire-light", gain: .8, x: 1, y: 1, muffle: 0, pan: 0 } as const;
  expect(gate.take([], [fire], 350)).toBeUndefined();
});
