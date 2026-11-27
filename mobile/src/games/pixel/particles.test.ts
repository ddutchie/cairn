import { describe, expect, it } from "vitest";
import { ParticleBatch } from "@cairn/shared/arcade/pixel/particles";
import { mulberry32 } from "@cairn/shared/arcade/pixel/terrain";

const mk = (seed = 7, cap = 96) => new ParticleBatch(mulberry32(seed), cap);

function counter() {
  const calls: { k: string; color: string; alpha?: number }[] = [];
  return {
    calls,
    canvas: {
      circle: (cx: number, cy: number, r: number, color: string, alpha?: number, stroke?: boolean) => {
        calls.push({ k: stroke ? "ring" : "circle", color, alpha });
      },
      rect: (x: number, y: number, w: number, h: number, color: string, alpha?: number) => {
        calls.push({ k: "rect", color, alpha });
      },
    },
  };
}

describe("ParticleBatch", () => {
  it("caps live particles, oldest die first", () => {
    const b = mk(7, 10);
    b.burst(0, 0, 30, ["#fff"]);
    expect(b.count).toBe(10);
    for (let i = 0; i < 200; i++) b.update();
    expect(b.count).toBe(0);
  });

  it("expires every kind on schedule", () => {
    const b = mk();
    b.spark(0, 0, 0, 0, "#fff", 1, 5);
    b.puff(0, 0);
    b.confetti(0, 0, 10, ["#fff"], 3);
    b.ring(0, 0, "#fff");
    b.mote(0, 0);
    const n = b.count;
    expect(n).toBeGreaterThan(4);
    for (let i = 0; i < 200; i++) b.update();
    expect(b.count).toBe(0);
  });

  it("replays deterministically under a fixed seed", () => {
    const run = () => {
      const b = mk(99);
      b.burst(10, 20, 8, ["#fff", "#000"]);
      b.confetti(0, 0, 40, ["#fff"]);
      b.puff(5, 5);
      for (let i = 0; i < 10; i++) b.update();
      return b.parts.map((p) => [p.x, p.y, p.life, p.kind].join(",")).join("|");
    };
    expect(run()).toBe(run());
  });

  it("costs at most one painter call per particle", () => {
    const b = mk();
    b.burst(0, 0, 12, ["#fff"]);
    b.confetti(0, 0, 40, ["#fff", "#000"], 10);
    b.puff(0, 0);
    b.ring(0, 0, "#fff");
    b.mote(0, 0);
    const { calls, canvas } = counter();
    b.draw(canvas, 3, 4);
    expect(calls.length).toBe(b.count);
    expect(calls.filter((c) => c.k === "ring").length).toBe(1);
  });

  it("grows rings and fades them out", () => {
    const b = mk();
    b.ring(0, 0, "#ffe066", 26, 30);
    const { calls, canvas } = counter();
    b.draw(canvas, 0, 0);
    const start = calls[0].alpha ?? 1;
    for (let i = 0; i < 20; i++) b.update();
    const { calls: calls2, canvas: canvas2 } = counter();
    (b as { draw(c: typeof canvas, ox?: number, oy?: number): void }).draw(canvas2, 0, 0);
    expect((calls2[0].alpha ?? 1)).toBeLessThan(start);
    expect(b.parts[0].size).toBeGreaterThan(2);
  });
});
