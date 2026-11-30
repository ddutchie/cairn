import { describe, expect, it } from "vitest";
import { buildCave, caveBodyAt, CAVE_TILE, caveTileKey } from "./cave";

const SEEDS = Array.from({ length: 16 }, (_, i) => i * 7919 + 3);

describe("cavern layout", () => {
  it("only pools water where it can't run off, never on a ledge or a lone tile", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      const lake = cave.sluice.lakeCells;
      const wet = new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y)));
      for (const cell of cave.world.water) {
        const key = caveTileKey(cell.x, cell.y);
        if (lake.has(key)) continue;
        const z = floor.get(key)!.z;
        expect(z, `seed ${seed} ${cell.x},${cell.y}`).toBeLessThanOrEqual(0);
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const n = floor.get(caveTileKey(cell.x + dx, cell.y + dy));
          if (n) expect(n.z, `seed ${seed}: water spills off ${cell.x},${cell.y}`).toBeGreaterThanOrEqual(z);
        }
        const pooled = [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
          .filter(([dx, dy]) => wet.has(caveTileKey(cell.x + dx, cell.y + dy))).length;
        expect(pooled, `seed ${seed}: lone puddle at ${cell.x},${cell.y}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("sets every ruined courtyard down whole, level and dry", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const wet = new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y)));
      expect(cave.ruins.length % 20, `seed ${seed}`).toBe(0);
      expect(cave.ruins.length, `seed ${seed}`).toBeGreaterThan(0);
      for (const ruin of cave.ruins) {
        const level = cave.world.floor.get(caveTileKey(ruin.x, ruin.y))!.z;
        for (const [dx, dy] of [[-11, -11], [11, -11], [-11, 11], [11, 11], [0, 0]]) {
          const key = caveTileKey(ruin.x + dx, ruin.y + dy);
          expect(cave.world.floor.get(key)?.z, `seed ${seed}`).toBe(level);
          expect(wet.has(key), `seed ${seed}: water under a courtyard stone`).toBe(false);
        }
      }
    }
  });

  it("makes braziers, ward stones, pots and the sluice lever solid", () => {
    const cave = buildCave(11);
    const pot = cave.world.pots[0];
    const ward = cave.wards.find(w => w !== null)!;
    for (const prop of [cave.world.decor[0], ward, cave.sluice, pot]) expect(caveBodyAt(cave, prop.x, prop.y)).toBe(true);
    pot.broken = true;
    expect(caveBodyAt(cave, pot.x, pot.y)).toBe(false);
  });
});
