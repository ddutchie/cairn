/** Trees and loose rocks scattered over what the earlier steps left clear. */
import { WORLD_SCALE as WS } from "../ground";
import { WORLD_R } from "../tuning";
import type { WorldDraft } from "./generate";
import type { BiomeKey } from "./camps";
import type { Terrain } from "./terrain";

/** Trees in three area-uniform rings, plus ancient perimeter and corner woods. */
export function scatterTrees(terrain: Terrain, draft: WorldDraft, rand: () => number): void {
    const specs: { count: number; rMin: number; rMax: number; ring: 0 | 1 | 2; minDist: number }[] = [
      { count: 16, rMin: 74, rMax: 170 * WS, ring: 0, minDist: 32 },
      { count: Math.round(42 * WS * WS), rMin: 172 * WS, rMax: 350 * WS, ring: 1, minDist: 32 },
      { count: Math.round(115 * WS * WS), rMin: 352 * WS, rMax: WORLD_R - 36, ring: 2, minDist: 30 },
    ];

    let treeId = 1;
    const tryPlaceTree = (x: number, y: number, ring: 0 | 1 | 2, minDist: number, minScale = 0.85, scaleSpan = 0.45): boolean => {
      if (terrain.isDirtPath(x, y)) return false;
      const ry = terrain.riverCenterY(x);
      const rd = Math.abs(y - ry);
      const hw = terrain.riverHalfWidth(x);
      if (rd < hw + 10) return false;
      if (terrain.bridges.some((b) => Math.hypot(x - b.x, y - b.y) < 52)) return false;
      if (draft.npcs.some((n) => Math.hypot(x - n.fireX, y - n.fireY) < 52)) return false;
      if (draft.rocks.some((rk) => Math.hypot(x - rk.x, y - rk.y) < 26)) return false;
      if (draft.trees.some((t) => Math.hypot(x - t.x, y - t.y) < minDist)) return false;

      const nearRiver = rd < hw + 75;
      const kind: "oak" | "birch" = nearRiver && rand() < 0.55 ? "birch" : "oak";
      const scale = minScale + rand() * scaleSpan;
      const maxHp = ring === 0 ? 36 : ring === 1 ? 48 : 60;
      const wood = ring === 0 ? 1 : 2;
      draft.trees.push({
        id: treeId++,
        x,
        y,
        z: terrain.groundHeight(x, y),
        kind,
        variant: Math.floor(rand() * 4),
        scale,
        yaw: rand() * Math.PI * 2,
        hp: maxHp,
        maxHp,
        wood,
        ring,
        respawnTimer: 0,
        shake: 0,
      });
      return true;
    };

    for (const sp of specs) {
      let placed = 0;
      const r02 = sp.rMin * sp.rMin;
      const rSpan2 = sp.rMax * sp.rMax - r02;
      for (let tries = 0; tries < sp.count * 18 && placed < sp.count; tries++) {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(r02 + rand() * rSpan2);
        if (tryPlaceTree(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), sp.ring, sp.minDist)) placed++;
      }
    }

    // Perimeter & corner ancient woodland framing the square bounds
    for (let tries = 0, rimPlaced = 0; tries < 95 * 14 && rimPlaced < 95; tries++) {
      const span = WORLD_R - 24;
      const x = Math.round((rand() * 2 - 1) * span);
      const y = Math.round((rand() * 2 - 1) * span);
      if (Math.max(Math.abs(x), Math.abs(y)) < 760 && Math.hypot(x, y) < 840) continue;
      if (tryPlaceTree(x, y, 2, 26, 1.05, 0.5)) rimPlaced++;
    }
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      for (let tries = 0, cPlaced = 0; tries < 40 && cPlaced < 4; tries++) {
        const x = sx * Math.round(740 + rand() * (WORLD_R - 764));
        const y = sy * Math.round(740 + rand() * (WORLD_R - 764));
        if (tryPlaceTree(x, y, 2, 26, 1.05, 0.5)) cPlaced++;
      }
    }
}

/** Boulders, flower clumps and perimeter outcrops in their nearest biome's stone. */
export function scatterRocks(terrain: Terrain, draft: WorldDraft, biomeOrder: BiomeKey[], rand: () => number): void {
    const zc = terrain.zoneCenters;
    for (let i = 0; i < Math.round(135 * WS * WS); i++) {
      const span = WORLD_R - 28;
      const x = Math.round((rand() * 2 - 1) * span);
      const y = Math.round((rand() * 2 - 1) * span);
      if (Math.hypot(x, y) < 46) continue;
      const ry = terrain.riverCenterY(x);
      if (Math.abs(y - ry) < terrain.riverHalfWidth(x) + 4) continue;
      if (terrain.bridges.some((b) => Math.hypot(x - b.x, y - b.y) < 42)) continue;
      if (draft.npcs.some((n) => Math.hypot(x - n.fireX, y - n.fireY) < 40)) continue;
      if (terrain.isDirtPath(x, y)) continue;
      const flowers = rand() < 0.48;
      draft.rocks.push({
        x,
        y,
        z: terrain.groundHeight(x, y),
        kind: flowers ? "flower" : "rock",
        variant: Math.floor(rand() * 4),
        scale: flowers ? 0.9 + rand() * 0.35 : 0.75 + rand() * 0.75,
        yaw: rand() * Math.PI * 2,
      });
    }

    for (let tries = 0, outPlaced = 0; tries < 36 * 12 && outPlaced < 36; tries++) {
      const span = WORLD_R - 20;
      const x = Math.round((rand() * 2 - 1) * span);
      const y = Math.round((rand() * 2 - 1) * span);
      if (Math.max(Math.abs(x), Math.abs(y)) < 830) continue;
      const ry = terrain.riverCenterY(x);
      if (Math.abs(y - ry) < terrain.riverHalfWidth(x) + 8) continue;
      if (terrain.isDirtPath(x, y)) continue;
      if (draft.trees.some((t) => Math.hypot(x - t.x, y - t.y) < 18)) continue;
      let nearBiome: BiomeKey = "cavern";
      let bestBD = Infinity;
      for (const bk of biomeOrder) {
        const d = Math.hypot(x - zc[bk].x, y - zc[bk].y);
        if (d < bestBD) { bestBD = d; nearBiome = bk; }
      }
      const kind =
        nearBiome === "cavern"
          ? outPlaced % 2 ? "rock" : "crystal"
          : nearBiome === "crags"
            ? outPlaced % 2 ? "rock" : "crag"
            : nearBiome === "ruins"
              ? outPlaced % 2 ? "rock" : "ruin"
              : outPlaced % 2 ? "crag" : "crystal";
      draft.rocks.push({
        x,
        y,
        z: terrain.groundHeight(x, y),
        kind,
        variant: outPlaced,
        scale: 1.05 + rand() * 0.5,
        yaw: rand() * Math.PI * 2,
      });
      outPlaced++;
    }
}
