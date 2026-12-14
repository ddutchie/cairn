import { describe, expect, it } from "vitest";
import { CueGate, LoudnessBudget, panStep, REPEAT_MS, voiceToSteal } from "./mix";

describe("mix rules", () => {
  it("drops a repeat from the same side, but not from the other side or later", () => {
    const gate = new CueGate();
    expect(gate.allow("step-stone", 0, 1000)).toBe(true);
    expect(gate.allow("step-stone", 0.1, 1010)).toBe(false);
    expect(gate.allow("step-stone", -0.8, 1010)).toBe(true);
    expect(gate.allow("step-stone", 0, 1000 + REPEAT_MS)).toBe(true);
  });

  it("lets every weapon release and chop through", () => {
    const gate = new CueGate();
    for (let i = 0; i < 4; i++) expect(gate.allow("fire-bow", 0, 1000)).toBe(true);
    for (let i = 0; i < 4; i++) expect(gate.allow("chop", 0, 1000)).toBe(true);
  });

  it("quantizes pan into five steps", () => {
    expect([-1, -0.6, -0.1, 0.3, 0.9].map(panStep)).toEqual([-1, -0.5, -0, 0.5, 1]);
  });

  it("turns a pile-up down, recovers, and never ducks warnings", () => {
    const budget = new LoudnessBudget();
    const scales = Array.from({ length: 8 }, () => budget.admit(1, 1000));
    expect(scales[0]).toBe(1);
    expect(scales[7]).toBeLessThan(0.5);
    expect(scales[7]).toBeGreaterThanOrEqual(0.35);
    expect(budget.admit(1, 1000, 3)).toBe(1);
    expect(budget.admit(1, 2000)).toBe(1);
  });

  it("steals the lowest-priority, oldest voice, and refuses to steal a more important one", () => {
    const voices = [{ priority: 1, started: 5 }, { priority: 0, started: 9 }, { priority: 0, started: 3 }];
    expect(voiceToSteal(voices, 1)).toBe(voices[2]);
    expect(voiceToSteal([{ priority: 3, started: 1 }], 1)).toBeUndefined();
  });
});

it("isolates impact bursts from footsteps, dialogue and the player's actions", () => {
  const b = new LoudnessBudget();
  for (let i = 0; i < 8; i++) b.admit(1, 0, 1, "hit-bow");
  expect(b.admit(1, 0, 1, "foe-melee-strike")).toBeLessThan(.6);
  expect(b.admit(1, 0, 0, "step-stone")).toBe(1);
  expect(b.admit(1, 0, 1, "voice-smith-a")).toBe(1);
  expect(b.admit(1, 0, 2, "fire-bow")).toBe(1);
  b.reset();
  expect(b.admit(1, 0, 1, "hit-bow")).toBe(1);
});
