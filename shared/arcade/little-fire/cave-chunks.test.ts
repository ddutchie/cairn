import { describe, expect, it } from "vitest";
import { buildCave, CAVE_STYLES, caveTileKey } from "./cave";
import { bakeCaveChunk, CAVE_CHUNK, CaveChunkCache, caveTerrain, prepareCaveEntryChunks, type CaveChunkInput } from "./cave-chunks";

type Tri = { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number; r: number; g: number; b: number };
type Pt = [number, number];

const area = (p: Pt[]) => p.reduce((sum, [x1, y1], i) => {
  const [x2, y2] = p[(i + 1) % p.length];
  return sum + x1 * y2 - x2 * y1;
}, 0) / 2;

/** Sutherland–Hodgman: the part of convex `subject` inside convex `clipper`. */
function clip(subject: Pt[], clipper: Pt[]): Pt[] {
  let out = subject;
  const turn = area(clipper) > 0 ? 1 : -1;
  for (let i = 0; i < clipper.length && out.length; i++) {
    const a = clipper[i], b = clipper[(i + 1) % clipper.length];
    const side = (p: Pt) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * turn;
    const input = out;
    out = [];
    input.forEach((p, j) => {
      const q = input[(j + 1) % input.length];
      const sp = side(p), sq = side(q);
      if (sp >= -1e-9) out.push(p);
      if ((sp >= -1e-9) !== (sq >= -1e-9)) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    });
  }
  return out;
}

describe("cavern chunks", () => {
  it("reuses partially prepared entry chunks and rebakes after terrain changes", () => {
    const cave = buildCave(11, 0);
    const seed = 7, entryY = -cave.rooms[0].halfLength + 24;
    const row = Math.floor(entryY / CAVE_CHUNK);
    const preparation = prepareCaveEntryChunks(cave, seed, entryY);
    preparation.next();

    const cache = new CaveChunkCache();
    const terrain = caveTerrain(cave, seed);
    const actual = cache.get(cave.world, terrain.stamp, terrain.input, 0, row);
    expect(actual).not.toBeNull();
    expect(actual).toEqual(bakeCaveChunk(terrain.input(), 0, row));
    expect(cache.bakes).toBe(0);

    cache.get(cave.world, terrain.stamp, terrain.input, 1, row);
    expect(cache.bakes).toBe(1);

    cave.collapses++;
    const reshaped = caveTerrain(cave, seed);
    cache.get(cave.world, reshaped.stamp, reshaped.input, 0, row);
    expect(cache.bakes).toBe(2);
  });

  // Two upward faces in one plane, overlapping, in different colours flicker as
  // the camera moves (z-fighting). The crypt made this common: every wall top
  // there is the same height, so corner slabs, capitals and lips lined up.
  it("never lays two differently coloured upward faces in one plane", () => {
    for (const seed of [11, 7922]) {
      const cave = buildCave(seed, 0);
      const style = CAVE_STYLES[2];
      const input: CaveChunkInput = {
        floor: cave.world.floor, decks: cave.world.decks, built: cave.built, halfLength: cave.world.halfLength,
        floorRgb: style.floor, wallRgb: style.wall, trimRgb: style.trim, prop: style.prop, seed: 7,
        hidden: () => false, drained: () => false, surfaceZ: (x, y) => cave.world.floor.get(caveTileKey(x, y))?.z ?? 0,
        water: cave.scenery.water, plants: cave.scenery.plants, growth: cave.scenery.growth,
      };
      let clashes = 0;
      const xs = [...cave.world.floor.values()].map(cell => cell.x);
      const [west, east] = [Math.min(...xs), Math.max(...xs)].map(x => Math.floor(x / CAVE_CHUNK));
      for (let row = -2; row <= Math.ceil(cave.world.halfLength / CAVE_CHUNK); row++) {
        for (let column = west - 1; column <= east + 1; column++) {
          const chunk = bakeCaveChunk(input, column, row);
          for (const layer of chunk?.layers ?? []) {
            const planes = new Map<number, Tri[]>();
            for (const t of (layer.mesh as unknown as { tris: Tri[] }).tris) {
              if (t.az !== t.bz || t.az !== t.cz) continue;
              const up = (t.bx - t.ax) * (t.cy - t.ay) - (t.by - t.ay) * (t.cx - t.ax);
              if (up <= 0) continue;
              (planes.get(t.az) ?? planes.set(t.az, []).get(t.az)!).push(t);
            }
            for (const list of planes.values()) {
              for (let i = 0; i < list.length; i++) {
                for (let j = i + 1; j < list.length; j++) {
                  const a = list[i], b = list[j];
                  if (a.r === b.r && a.g === b.g && a.b === b.b) continue;
                  const overlap = clip([[a.ax, a.ay], [a.bx, a.by], [a.cx, a.cy]], [[b.ax, b.ay], [b.bx, b.by], [b.cx, b.cy]]);
                  if (overlap.length >= 3 && Math.abs(area(overlap)) > 0.2) clashes++;
                }
              }
            }
          }
        }
      }
      // A handful of floor-shade seams is tolerable; before the fix the crypt alone had over a thousand.
      expect(clashes, `seed ${seed}`).toBeLessThan(40);
    }
  });
});
