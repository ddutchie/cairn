import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BAKE_N } from "../ground";
import { Terrain } from "../world/terrain";
import { createRenderHeightSampler } from "../world/render-height";
import { createLandCellBuilder, createLandMaterial } from "./land-mesh";
import type { TerrainWork, TerrainWorkResult } from "./terrain-work";
import { TERRAIN_WORKER_SOURCE } from "./terrain-worker-source";

describe("background terrain", () => {
  it("matches synchronous mesh generation across snow, river and rim cells in any build order", () => {
    const seed = 15201;
    const terrain = new Terrain(seed);
    terrain.roads = [[0, 0, 400, 180]];
    const ground = {
      data: Float32Array.from({ length: BAKE_N ** 2 * 4 }, (_, i) => i % 4 === 3 ? 0.8 : 50 + i % 110),
      corner: new Float32Array((BAKE_N + 1) ** 2).fill(0.85),
    };
    const material = { salt: seed % 9973, snowCov: 0.7, heatSources: [{ x: 60, y: 150, r: 41 }] };
    const cells = [
      { x: 60, y: 140, shape: 16, key: 1 },
      { x: 80, y: 140, shape: 8, key: 2 },
      { x: 1060, y: 1080, shape: 0, key: 3 },
      { x: -1040, y: 1020, shape: 4, key: 4 },
    ];
    const work: TerrainWork = {
      world: 2, materialKey: "snow", material, cells,
      snapshot: { seed, terrain, village: null, fireX: 0, fireY: 0, ground },
    };
    const synchronous = createLandCellBuilder(ground,
      createLandMaterial(ground.data, material, (x, y) => terrain.isDirtPath(x, y)),
      createRenderHeightSampler(terrain.createGroundSampler()),
      x => terrain.riverCenterY(x), x => terrain.riverHalfWidth(x), null);
    const expected = cells.map(({ x, y, shape, key }) => synchronous(x, y, shape, key));
    const sandbox: { onmessage?: (event: { data: TerrainWork }) => void; postMessage: (reply: TerrainWorkResult) => void } = {
      postMessage: reply => {
        expect(reply.world).toBe(work.world);
        expect(JSON.stringify(reply.cells)).toBe(JSON.stringify([...expected].reverse()));
      },
    };
    runInNewContext(TERRAIN_WORKER_SOURCE, sandbox);
    expect(typeof sandbox.onmessage).toBe("function");
    sandbox.onmessage?.({ data: { ...work, cells: [...cells].reverse() } });
  });
});
