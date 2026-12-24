import { describe, expect, it } from "vitest";
import { ROCK_REACH, rockRadius, rocksNear } from "./rock-collision";
import type { RockProp } from "./sim";

const KINDS: RockProp["kind"][] = ["rock", "flower", "cavern-arch", "crystal", "crag", "ruin", "runestone"];
const rocks: RockProp[] = Array.from({ length: 210 }, (_, i) => ({
  x: ((i * 7919) % 1000) - 500, y: ((i * 104729) % 1000) - 500, z: 0, kind: KINDS[i % KINDS.length], variant: i % 5, scale: 0.7 + (i % 9) * 0.2, yaw: 0,
}));

describe("rocksNear", () => {
  it("finds every rock that blocks a spot, and drops the ones cleared away", () => {
    const hits = (list: readonly RockProp[], x: number, y: number) =>
      list.filter(r => r.kind !== "flower" && (Math.hypot(x - r.x, y - r.y) < rockRadius(r) || (Math.abs(x - r.x) <= ROCK_REACH && Math.abs(y - r.y) <= ROCK_REACH)));
    const same = () => {
      let found = 0;
      for (let x = -540; x <= 540; x += 13) for (let y = -540; y <= 540; y += 11) {
        const all = hits(rocks, x, y);
        expect(hits(rocksNear(rocks, x, y), x, y)).toEqual(all);
        found += all.length;
      }
      return found;
    };
    const before = same();
    rocks.splice(40, 60);
    expect(same()).toBeLessThan(before);
  });
});
