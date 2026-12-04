/**
 * Valhalla's afterlife: the world's meshes burn. Small voxel flames (the same
 * fire as the campfire and torches) sit on the upper vertices of a mesh,
 * spread out across it: a tree's crown, a bridge's rails, the tent's ridge.
 */
import type { Cam3D, Framebuffer3D, Mesh3D } from "../../pixel/raster3d";
import { hash2 } from "../../pixel/terrain";
import { drawVoxelFlame } from "../../pixel/voxels";

type Point = readonly [number, number, number];

/** How a wooden thing darkens under its flames: a tint for `drawMesh`. */
export function charTint(k: number): number {
  return 1 - 0.5 * k;
}

const pointCache = new WeakMap<Mesh3D, Map<string, readonly Point[]>>();

/**
 * Up to `count` of `mesh`'s vertices from its upper part (above `topFrac` of
 * its height), spread as far apart as they go: the highest first, then each
 * next one the farthest from those already taken.
 */
export function flamePoints(mesh: Mesh3D, count: number, topFrac = 0.4): readonly Point[] {
  let byKey = pointCache.get(mesh);
  if (!byKey) pointCache.set(mesh, byKey = new Map());
  const key = `${count}:${topFrac}`;
  const hit = byKey.get(key);
  if (hit) return hit;
  const verts = new Map<string, Point>();
  for (const t of mesh.tris) {
    for (const v of [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]] as Point[]) {
      verts.set(v.map(n => Math.round(n * 2)).join(","), v);
    }
  }
  const all = [...verts.values()];
  let lo = Infinity, hi = -Infinity;
  for (const v of all) { lo = Math.min(lo, v[2]); hi = Math.max(hi, v[2]); }
  const upper = all.filter(v => v[2] >= lo + (hi - lo) * topFrac);
  const picked: Point[] = [];
  if (upper.length) picked.push(upper.reduce((a, b) => (b[2] > a[2] ? b : a)));
  const dist = upper.map(() => Infinity);
  while (picked.length < Math.min(count, upper.length)) {
    const last = picked[picked.length - 1];
    let best = -1, bestD = -1;
    for (let i = 0; i < upper.length; i++) {
      const v = upper[i];
      dist[i] = Math.min(dist[i], (v[0] - last[0]) ** 2 + (v[1] - last[1]) ** 2 + (v[2] - last[2]) ** 2);
      if (dist[i] > bestD) { bestD = dist[i]; best = i; }
    }
    if (bestD <= 4) break;
    picked.push(upper[best]);
  }
  byKey.set(key, picked);
  return picked;
}

export interface MeshFlameOpts {
  /** How many flames, at most. */
  count: number;
  /** Flame size at full afterlife; the campfire is 1. */
  size: number;
  /** Lowest share of the mesh's height a flame sits at. */
  topFrac?: number;
  /** Bend the flames with the framebuffer's sway (trees, in the wind). */
  sway?: boolean;
}

/** Sets `mesh`, drawn at (x, y, z) turned `yaw` and scaled `scale`, alight, `k` of the way into the afterlife. */
export function drawMeshFlames(
  fb: Framebuffer3D, cam: Cam3D, s: { t: number; calm: boolean; daylight: number },
  mesh: Mesh3D, x: number, y: number, z: number, yaw: number, scale: number, k: number, o: MeshFlameOpts,
): void {
  if (k <= 0.05) return;
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const swayH = fb.swayH || 1;
  const size = o.size * k;
  const pts = flamePoints(mesh, o.count, o.topFrac);
  for (let i = 0; i < pts.length; i++) {
    const [px, py, pz] = pts[i];
    let wx = (px * c - py * sn) * scale + x;
    let wy = (px * sn + py * c) * scale + y;
    if (o.sway) {
      const h = (pz * scale) / swayH;
      wx += fb.swayX * h * h;
      wy += fb.swayY * h * h;
    }
    drawVoxelFlame(fb, cam, {
      x: wx,
      y: wy,
      baseZ: pz * scale + z - 0.6,
      size,
      heat: 0.55 + 0.35 * hash2(i, Math.round(x), 7),
      glowK: 0.75 * k,
      daylight: s.daylight,
      windX: o.sway ? fb.swayX * 2.5 : -0.6,
      windY: o.sway ? fb.swayY * 2.5 : 0,
      t: s.t,
      calm: s.calm,
      emberBed: false,
      smoke: false,
      lite: true,
    });
  }
}
