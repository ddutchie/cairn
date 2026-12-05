import { describe, expect, it } from "vitest";
import { SlowMotion } from "./slow-motion";

describe("SlowMotion", () => {
  it("runs gameplay on the scale's share of ticks, evenly, then full speed", () => {
    const slow = new SlowMotion();
    slow.start(100, 0.3, 0.5);
    let runs = 0;
    for (let i = 0; i < 50; i++) if (slow.tick()) runs++;
    expect(runs).toBeGreaterThanOrEqual(14);
    expect(runs).toBeLessThanOrEqual(16);
    for (let i = 0; i < 50; i++) slow.tick();
    expect(slow.active).toBe(false);
    expect(slow.scale).toBe(1);
    expect(slow.tick()).toBe(true);
  });

  it("eases back up to full speed without a jump", () => {
    const slow = new SlowMotion();
    slow.start(60, 0.25, 0.3);
    let last = slow.scale;
    while (slow.active) {
      slow.tick();
      expect(slow.scale).toBeGreaterThanOrEqual(last - 1e-9);
      expect(slow.scale - last).toBeLessThan(0.1);
      last = slow.scale;
    }
  });

  it("pushes the camera in, then back out, only with a focus", () => {
    const slow = new SlowMotion();
    slow.start(100, 0.3, 0.3);
    slow.tick();
    expect(slow.push).toBe(0);
    slow.start(100, 0.2, 0.3, { x: 1, y: 2, z: 3 });
    const pushes: number[] = [];
    while (slow.active) { pushes.push(slow.push); slow.tick(); }
    expect(Math.max(...pushes)).toBe(1);
    expect(pushes[pushes.length - 1]).toBeLessThan(0.1);
    expect(slow.focus).toBeNull();
  });

  it("keeps the stronger moment when a weaker one starts during it", () => {
    const slow = new SlowMotion();
    slow.start(100, 0.3, 0.3, { x: 0, y: 0, z: 0 });
    slow.start(40, 0.5);
    expect(slow.scale).toBe(0.3);
    expect(slow.focus).not.toBeNull();
  });
});
