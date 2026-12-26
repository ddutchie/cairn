import { expect, it, vi } from "vitest";

vi.mock("./pixel/canvas-backend", () => ({ gpuSync: () => true }));
const { richest, SlowWatch } = await import("./auto-quality");

/** The look chosen on a device where each costs `ms`, and which were timed. */
async function choose(ms: (number | null)[], budget = 7) {
  const timed: number[] = [];
  const look = await richest(ms.length, 2, budget, async i => { timed.push(i); return ms[i]; });
  return { look, timed };
}

it("goes up while the picture still fits", async () => {
  expect(await choose([1, 2, 3, 5, 9])).toEqual({ look: 3, timed: [2, 3, 4] });
  expect((await choose([1, 1, 1, 1, 1])).look).toBe(4);
});

it("goes down until it fits, and settles for the cheapest", async () => {
  expect(await choose([2, 6, 12, 20, 30])).toEqual({ look: 1, timed: [2, 1] });
  expect((await choose([9, 14, 20, 40, 60])).look).toBe(0);
  // Barely over is no reason for the plainest picture.
  expect((await choose([7, 8, 9, 14, 20])).look).toBe(1);
});

it("wastes no time on a device with no real GPU", async () => {
  expect(await choose([90, 200, 400, 900, 2000])).toEqual({ look: 0, timed: [2] });
});

it("says nothing where it can't time, and keeps what it has when time runs out", async () => {
  expect((await choose([null, null, null, null, null])).look).toBeNull();
  expect((await choose([1, 2, 3, null, null])).look).toBe(2);
});

it("asks for a check when play stays slow, not at one long stall", () => {
  const run = (gap: (i: number) => number, frames: number) => {
    const watch = new SlowWatch();
    return Array.from({ length: frames }, (_, i) => watch.frame(gap(i))).filter(Boolean).length;
  };
  expect(run(() => 16.7, 2000)).toBe(0);
  expect(run(i => (i === 40 ? 900 : 16.7), 2000)).toBe(0);
  expect(run(() => 33, 400)).toBe(1);
  // Then it leaves it for half a minute.
  expect(run(() => 33, 180 + 700)).toBe(1);
});
