/**
 * Set dressing placement (slice 24), part of the world: a jittered grid with a
 * zone-weighted pick per cell, kept off water, paths and the camps. Uses
 * position hashes only (not the world RNG), so adding it never shifts the
 * rest of the world. Large props (well, statue, cart) block movement and
 * cast contact shade in the ground bake.
 *
 * Pure TypeScript, no DOM.
 */
import { LARGE_PROPS, type PropKind } from "../pixel/props";
import { hash2 } from "../pixel/terrain";
import { propFor } from "./biomes";
import type { TerrainZone } from "./sim";

export interface DecorProp {
  kind: PropKind;
  v: number;
  x: number; y: number; z: number;
  yaw: number;
  s: number;
}

export interface DecorSource {
  seed?: number;
  zoneAt(x: number, y: number): TerrainZone;
  isWater(x: number, y: number): boolean;
  isDirtPath(x: number, y: number): boolean;
  groundHeight(x: number, y: number): number;
  fire: { x: number; y: number };
  tent: { x: number; y: number };
  trees: { x: number; y: number }[];
  rocks: { x: number; y: number }[];
  npcs: { fireX: number; fireY: number }[];
}

/** Collision and shade radius of a blocking prop at scale `s`, or 0 if it doesn't block. */
export function decorRadius(d: DecorProp): number {
  return d.kind === "well" ? 7 * d.s : d.kind === "statue" ? 5.5 * d.s : d.kind === "cart" ? 8 * d.s : 0;
}

export function placeDecor(s: DecorSource, worldR: number): DecorProp[] {
  const out: DecorProp[] = [];
  const CELL = 34, lim = worldR - 18;
  const salt = ((s.seed ?? 0) >>> 0) % 9973;
  const blockers = [...s.trees.map((t) => [t.x, t.y, 12]), ...s.rocks.map((r) => [r.x, r.y, 14]), ...s.npcs.map((n) => [n.fireX, n.fireY, 30])];
  for (let gx = -lim; gx < lim; gx += CELL) {
    for (let gy = -lim; gy < lim; gy += CELL) {
      const i = Math.round(gx / CELL), j = Math.round(gy / CELL);
      const x = gx + hash2(i, j, 201 + salt) * CELL, y = gy + hash2(i, j, 202 + salt) * CELL;
      if (Math.abs(x) > lim || Math.abs(y) > lim) continue;
      let kind = propFor(s.zoneAt(x, y), hash2(i, j, 203 + salt), hash2(i, j, 204 + salt));
      if (!kind && Math.max(Math.abs(x), Math.abs(y)) > worldR - 200 && hash2(i, j, 209 + salt) < 0.45) {
        const edgePick = hash2(i, j, 210 + salt);
        kind = edgePick < 0.42 ? "tuft" : edgePick < 0.68 ? "shroom" : edgePick < 0.86 ? "cairn" : "log";
      }
      if (!kind || s.isWater(x, y) || Math.hypot(x - s.fire.x, y - s.fire.y) < 40 || Math.hypot(x - s.tent.x, y - s.tent.y) < 24) continue;
      if ((s.isWater(x + 18, y) || s.isWater(x - 18, y) || s.isWater(x, y + 18) || s.isWater(x, y - 18)) && hash2(i, j, 208 + salt) < 0.65) {
        kind = "reeds";
      }
      if (LARGE_PROPS.has(kind) || kind === "fence" || kind === "web") {
        if (s.isDirtPath(x, y)) continue;
      }
      if (blockers.some(([bx, by, br]) => Math.hypot(x - bx, y - by) < br)) continue;
      out.push({
        kind,
        v: Math.floor(hash2(i, j, 205 + salt) * 4),
        x,
        y,
        z: s.groundHeight(x, y),
        yaw: hash2(i, j, 206 + salt) * Math.PI * 2,
        s: (kind === "tuft" || kind === "reeds" ? 1 : 1.3) + hash2(i, j, 207 + salt) * 0.3,
      });
    }
  }
  return out;
}
