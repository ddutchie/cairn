import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import type { Mesh3D } from "../../../pixel/raster3d";
import { mulberry32 } from "../../../pixel/terrain";
import type { Trail } from "../../realm-trail";
import type { FrameCtx } from "../frame";
import { buildNoLod } from "./shared";

type Point = [number, number, number];
type Palette = readonly [string, string, string, string];
const cache = new WeakMap<Trail, Map<number, Mesh3D>>();

/** Rim, paving, abutments and the exposed rock below each trail share seam vertices. */
export function trailTile(trail: Trail, mid: number, colors: Palette, setting: "lava" | "ice" | "hill" | "forge" | "crypt" | "sky"): Mesh3D {
  let tiles = cache.get(trail);
  if (!tiles) { tiles = new Map(); cache.set(trail, tiles); }
  const hit = tiles.get(mid);
  if (hit) return hit;
  const roll = mulberry32(0x43616d70 + mid);
  const m = new LowPoly(roll, true);
  const half = trail.step / 2, cx = trail.center(mid);
  const cz = trail.edge(mid, 1).z;
  const base: FaceStyle = { c: colors[2], vary: 0.09 };
  if (setting === "lava") {
    m.box(0, 0, -18, 400, trail.step + 1, 3, { c: "#ff5218", vary: 0.08 });
    for (let i = 0; i < 4; i++) {
      const x = roll() * 300 - 150;
      m.blob(x, 0, -15, 8 + roll() * 10, 6, 3, { c: "#341f21" }, 0, 0.2);
    }
  }
  for (const side of [-1, 1] as const) {
    const a = trail.edge(mid - half, side), b = trail.edge(mid + half, side);
    const rim: FaceStyle = { c: side < 0 ? colors[0] : colors[1], vary: 0.05 };
    const top: FaceStyle = { c: side < 0 ? colors[2] : colors[3], vary: 0.06 };
    function point(t: number, k: number, z: number): Point {
      const x0 = a.inner + (a.outer - a.inner) * t;
      const x1 = b.inner + (b.outer - b.inner) * t;
      return [x0 + k * (x1 - x0) - cx, (k * 2 - 1) * half, a.z + k * (b.z - a.z) - cz + z];
    }
    const inside = point(0.5, 0.5, -5);
    function quad(p: Point, q: Point, r: Point, s: Point, style: FaceStyle) {
      m.tri(p, q, r, style, inside);
      m.tri(p, r, s, style, inside);
    }
    for (const [l, r] of [[0, 0.055], [0.055, 0.945], [0.945, 1]]) {
      quad(point(l, 0, 0), point(r, 0, 0), point(r, 1, 0), point(l, 1, 0), l === 0 || r === 1 ? rim : top);
    }
    for (const t of [0, 1]) {
      quad(point(t, 0, 0), point(t, 1, 0), point(t, 1, -18), point(t, 0, -18), base);
    }
    const [x, y, z] = point(1, 0.5, 0);
    const index = Math.floor(mid / trail.step);
    if (setting === "lava" || setting === "ice" || setting === "hill") {
      const stone = { c: setting === "lava" ? "#2a2027" : setting === "ice" ? "#6690ad" : "#423f38" };
      m.blob(x + side * 11, y, z - 7, 13, 14, 8 + roll() * 9, stone, 0, 0.2);
      if (index % 3 !== 1) m.column(x + side * 8, y, z - 5, 6, 1.5, 18 + roll() * 16, 6, stone, { lean: [side * 4, 0] });
    }
    if (setting === "forge") {
      for (const t of [0.22, 0.78]) {
        quad(point(t, 0, 0.3), point(t + 0.03, 0, 0.3), point(t + 0.03, 1, 0.3), point(t, 1, 0.3), rim);
      }
      m.box(x, y, z - 1, 6, 8, index % 3 === 0 ? 36 : 12, base);
    }
    if (setting === "crypt" && index % 2 === 0) {
      m.column(x, y, z - 2, 4, 2.5, 29, 6, { c: "#8e8894" });
      m.column(x, y, z + 26, 2.5, 1, 10, 5, rim, { lean: [-side * 8, 0] });
    }
    if (setting === "sky") {
      quad(point(0.44, 0, 0.2), point(0.56, 0, 0.2), point(0.56, 1, 0.2), point(0.44, 1, 0.2), rim);
    }
    m.column(x, y, z - 17, 5, 2.6, 19 + roll() * 4, 5, base);
    if (Math.floor(mid / trail.step) % 3 === 0) {
      m.column(x, y, z, 2.6, 1.8, 9, 5, base);
      m.box(x, y, z + 8, 4, 4, 2, rim);
    }
  }
  const mesh = buildNoLod(m);
  tiles.set(mid, mesh);
  return mesh;
}

export function trailSigns(f: FrameCtx, trail: Trail, y: number) {
  const d = trail.start - f.sim.hero.y;
  if (d > 135 || d < -48) return;
  const cx = Math.round(f.W / 2);
  f.rect(cx - 92, y, 184, 12, "#14121e", 0.88);
  f.textC("< " + trail.labels[0], cx - 46, y + 3, "#ffe0a8");
  f.textC(trail.labels[1] + " >", cx + 46, y + 3, "#b4e8ff");
}
