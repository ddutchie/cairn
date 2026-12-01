import { describe, expect, it } from "vitest";
import { STEP_MS, StepClock } from "./step-clock";

/** Steps per frame on a `hz` display whose clock is rounded to 1 ms, starting `offset` ms out of line. */
function run(hz: number, offset: number, frames = 3600): number[] {
  const clock = new StepClock();
  clock.advance(offset, 6);
  let last = 0;
  return Array.from({ length: frames }, (_, i) => {
    const now = Math.round(((i + 1) * 1000) / hz);
    const steps = clock.advance(now - last, 6);
    last = now;
    return steps;
  });
}

describe("step clock", () => {
  const offsets = Array.from({ length: 170 }, (_, i) => i / 10);

  it("runs one step a frame at 60 Hz, however the clocks line up", () => {
    for (const offset of offsets) {
      // The first frames may settle the starting offset.
      expect(run(60, offset, 600).slice(2).every((n) => n === 1), `offset ${offset}`).toBe(true);
    }
  });

  it("steps every other frame at 120 Hz", () => {
    for (const offset of offsets) {
      const steps = run(120, offset, 600).slice(2);
      expect(steps.every((n, i) => i === 0 || n + steps[i - 1] === 1), `offset ${offset}`).toBe(true);
    }
  });

  it("keeps 60 steps a second at 144 Hz", () => {
    for (const offset of [0, 1.7, 3.3, 5.1, 6.9]) {
      const steps = run(144, offset, 7200).reduce((a, b) => a + b, 0);
      // 7200 frames at 144 Hz is 50 s: 3000 steps.
      expect(Math.abs(steps / 3000 - 1), `offset ${offset}`).toBeLessThan(0.01);
    }
  });

  it("keeps game time with real time across uneven gaps", () => {
    const clock = new StepClock();
    let steps = 0, played = 0;
    for (let i = 0; i < 6000; i++) {
      const gap = [16, 17, 17, 25, 11, 33, 28][i % 7];
      played += gap;
      steps += clock.advance(gap, 6);
    }
    expect(Math.abs((steps * STEP_MS) / played - 1)).toBeLessThan(0.02);
  });

  it("drops time past the cap", () => {
    const clock = new StepClock();
    expect(clock.advance(100, 3)).toBe(3);
    expect(clock.alpha).toBe(0);
  });
});
