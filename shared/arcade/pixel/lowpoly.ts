/**
 * Low-poly mesh builder for the software rasterizer (`raster3d.ts`).
 *
 * Voxel models (`meshFromModel`) are right for characters, but scenery built
 * from voxels costs hundreds to thousands of triangles a piece. These
 * primitives build trees, rocks and crags from a few dozen faceted triangles,
 * flat-shaded at build time with the same light as voxel meshes (from the
 * north-west, above), so both kinds of mesh sit together in one scene.
 *
 * Mesh space: +Z up, the base on z = 0, centred on the Z axis.
 */

import { FINISH, type Mesh3D, type Tri3D } from "./raster3d";
import { mulberry32, rgb } from "./terrain";

type V3 = [number, number, number];

/** The voxel meshes' light: tops brightest, the south and east sides darkest. */
const LIGHT: V3 = (() => {
  const v: V3 = [-0.42, -0.5, 0.76], l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

export interface FaceStyle {
  /** Base colour. */
  c: string;
  /** Colour for faces turned up (normal z above `topAt`): snow, moss, ash. */
  top?: string;
  topAt?: number;
  /** Random brightness spread per face, 0..1 (default 0.06). */
  vary?: number;
  /** `FINISH` (GPU only): how it glints, mirrors what is round it, and lets light through. */
  finish?: keyof typeof FINISH;
}

/**
 * Per-shape hooks (realism slice 18, after cinderwatch's soup builder):
 * `deform` moves each vertex (mesh space, in place) before faces are cut, so
 * a cone's hem can be ragged or a blob flattened; `falloff` returns 0..1 at a
 * face centre and darkens toward 0 (baked core AO: 0.62 + 0.38·f); `sway`
 * returns 0..1 per vertex (0 = rooted, 1 = moves fully with the wind).
 */
export interface ShapeOpts {
  deform?: (v: V3) => void;
  falloff?: (v: V3) => number;
  sway?: (v: V3) => number;
}

/** A tri plus its three vertex sway weights while building. */
type BuildTri = Tri3D & { sw?: V3 };

export class LowPoly {
  readonly tris: BuildTri[] = [];
  /** Hooks of the primitive being built (set by `shape`). */
  private cur: ShapeOpts | null = null;
  private anySway = false;

  /** Run `build` with `opts` active for every triangle it emits. */
  shape(opts: ShapeOpts | undefined, build: () => void): void {
    if (!opts) return build();
    const prev = this.cur;
    this.cur = opts;
    try {
      build();
    } finally {
      this.cur = prev;
    }
  }
  constructor(
    private readonly rand: () => number,
    /** When true, skip the baked N·L shade so the forward rig lights the mesh (keeps top-colour picks + vary). */
    private readonly flat = false,
  ) {}

  /** One flat-shaded triangle, wound to face away from `inside`; `both` adds the back face too. */
  tri(a: V3, b: V3, c: V3, style: FaceStyle, inside: V3 | null, both = false): void {
    const def = this.cur?.deform;
    if (def) {
      a = [a[0], a[1], a[2]]; b = [b[0], b[1], b[2]]; c = [c[0], c[1], c[2]];
      def(a); def(b); def(c);
    }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) return;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    if (inside) {
      const mx = (a[0] + b[0] + c[0]) / 3 - inside[0], my = (a[1] + b[1] + c[1]) / 3 - inside[1], mz = (a[2] + b[2] + c[2]) / 3 - inside[2];
      if (nx * mx + ny * my + nz * mz < 0) {
        [b, c] = [c, b];
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }
    this.face(a, b, c, nx, ny, nz, style);
    if (both) this.face(a, c, b, -nx, -ny, -nz, style);
  }

  private face(a: V3, b: V3, c: V3, nx: number, ny: number, nz: number, style: FaceStyle): void {
    const base = rgb(style.top && nz > (style.topAt ?? 0.62) ? style.top : style.c);
    const lit = this.flat ? 1 : Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    let k = (this.flat ? 1 : 0.66 + lit * 0.42) * (1 + (this.rand() - 0.5) * 2 * (style.vary ?? 0.06));
    const cur = this.cur;
    if (cur?.falloff) {
      const f = Math.max(0, Math.min(1, cur.falloff([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3])));
      k *= 0.62 + 0.38 * f;
    }
    const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
    const t: BuildTri = { ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], cx: c[0], cy: c[1], cz: c[2], r: ch(base[0]), g: ch(base[1]), b: ch(base[2]) };
    if (style.finish) t.finish = FINISH[style.finish];
    if (cur?.sway) {
      t.sw = [cur.sway(a), cur.sway(b), cur.sway(c)];
      this.anySway = true;
    }
    this.tris.push(t);
  }

  /**
   * A tapered column from (x, y, z0) up `h`: `sides`-gon of radius r0 at the
   * base to r1 at the top (0 makes a cone), with a top cap. `lean` shifts the
   * top; `jitter` roughens the rings (for rock).
   */
  column(x: number, y: number, z0: number, r0: number, r1: number, h: number, sides: number, style: FaceStyle, opts: ShapeOpts & { lean?: [number, number]; jitter?: number; spin?: number; cap?: boolean } = {}): void {
    this.shape(opts, () => this.columnImpl(x, y, z0, r0, r1, h, sides, style, opts));
  }

  private columnImpl(x: number, y: number, z0: number, r0: number, r1: number, h: number, sides: number, style: FaceStyle, opts: { lean?: [number, number]; jitter?: number; spin?: number; cap?: boolean }): void {
    const j = opts.jitter ?? 0, [lx, ly] = opts.lean ?? [0, 0], spin = opts.spin ?? this.rand() * Math.PI * 2;
    const ring = (r: number, z: number, ox: number, oy: number): V3[] =>
      Array.from({ length: sides }, (_, i) => {
        const a = spin + (i / sides) * Math.PI * 2, rr = r * (1 + (this.rand() - 0.5) * j);
        return [x + ox + Math.cos(a) * rr, y + oy + Math.sin(a) * rr, z + (this.rand() - 0.5) * j * h * 0.3] as V3;
      });
    const lo = ring(r0, z0, 0, 0), top = z0 + h;
    const inside: V3 = [x + lx / 2, y + ly / 2, z0 + h / 2];
    if (r1 <= 0.01) {
      const apex: V3 = [x + lx, y + ly, top];
      for (let i = 0; i < sides; i++) this.tri(lo[i], lo[(i + 1) % sides], apex, style, inside);
      return;
    }
    const hi = ring(r1, top, lx, ly);
    for (let i = 0; i < sides; i++) {
      const k = (i + 1) % sides;
      this.tri(lo[i], lo[k], hi[k], style, inside);
      this.tri(lo[i], hi[k], hi[i], style, inside);
    }
    if (opts.cap !== false) {
      const mid: V3 = [x + lx, y + ly, top];
      for (let i = 0; i < sides; i++) this.tri(hi[i], hi[(i + 1) % sides], mid, style, [mid[0], mid[1], top - 1]);
    }
  }

  /**
   * A tapered column between two arbitrary points (branch, root, limb):
   * radius r0 at `a` to r1 at `b` (0 = point), capped at `b` unless `cap` is
   * false. `column` is the vertical case.
   */
  seg(a: V3, b: V3, r0: number, r1: number, sides: number, style: FaceStyle, opts: ShapeOpts & { cap?: boolean } = {}): void {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const ax = dx / len, ay = dy / len, az = dz / len;
    // Basis perpendicular to the axis (any helper not parallel to it).
    const hx = Math.abs(az) < 0.9 ? 0 : 1, hz = Math.abs(az) < 0.9 ? 1 : 0;
    let ux = ay * hz - az * 0, uy = az * hx - ax * hz, uz = ax * 0 - ay * hx;
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul; uy /= ul; uz /= ul;
    const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
    const spin = this.rand() * Math.PI * 2;
    const ring = (p: V3, r: number): V3[] =>
      Array.from({ length: sides }, (_, i) => {
        const t = spin + (i / sides) * Math.PI * 2, c = Math.cos(t) * r, sn = Math.sin(t) * r;
        return [p[0] + ux * c + vx * sn, p[1] + uy * c + vy * sn, p[2] + uz * c + vz * sn] as V3;
      });
    const inside: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    this.shape(opts, () => {
      const lo = ring(a, r0);
      if (r1 <= 0.01) {
        for (let i = 0; i < sides; i++) this.tri(lo[i], lo[(i + 1) % sides], b, style, inside);
        return;
      }
      const hi = ring(b, r1);
      for (let i = 0; i < sides; i++) {
        const k = (i + 1) % sides;
        this.tri(lo[i], lo[k], hi[k], style, inside);
        this.tri(lo[i], hi[k], hi[i], style, inside);
      }
      if (opts.cap !== false) {
        const back: V3 = [b[0] - ax, b[1] - ay, b[2] - az];
        for (let i = 0; i < sides; i++) this.tri(hi[i], hi[(i + 1) % sides], b, style, back);
      }
    });
  }

  /** A faceted lump: an octahedron (detail 0) or icosahedron (detail 1), squashed to its radii and roughened. */
  /**
   * Box centred on (x, y) from z0 up, `sx`×`sy`×`h`, turned `yaw` about its
   * own vertical axis and optionally tipped `tilt` (rad, about local x).
   */
  box(x: number, y: number, z0: number, sx: number, sy: number, h: number, style: FaceStyle, yaw = 0, tilt = 0, opts?: ShapeOpts): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const P = (lx: number, ly: number, lz: number): V3 => {
      const ty = ly * ct - lz * st, tz = ly * st + lz * ct;
      return [x + lx * c - ty * s, y + lx * s + ty * c, z0 + tz];
    };
    const hx = sx / 2, hy = sy / 2;
    const v = [P(-hx, -hy, 0), P(hx, -hy, 0), P(hx, hy, 0), P(-hx, hy, 0), P(-hx, -hy, h), P(hx, -hy, h), P(hx, hy, h), P(-hx, hy, h)];
    const inside = P(0, 0, h / 2);
    const quads = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    this.shape(opts, () => {
      for (const [a, b, cc, d] of quads) {
        this.tri(v[a], v[b], v[cc], style, inside);
        this.tri(v[a], v[cc], v[d], style, inside);
      }
    });
  }

  blob(x: number, y: number, z: number, rx: number, ry: number, rz: number, style: FaceStyle, detail: 0 | 1 = 1, jitter = 0.22, opts?: ShapeOpts): void {
    this.shape(opts, () => this.blobImpl(x, y, z, rx, ry, rz, style, detail, jitter));
  }

  private blobImpl(x: number, y: number, z: number, rx: number, ry: number, rz: number, style: FaceStyle, detail: 0 | 1, jitter: number): void {
    const base: V3[] = detail
      ? (() => {
          const t = (1 + Math.sqrt(5)) / 2, s = Math.hypot(1, t);
          const v: V3[] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
          return v.map(([a, b, c]) => [a / s, b / s, c / s] as V3);
        })()
      : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const faces: [number, number, number][] = detail
      ? [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
      : [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
    const spin = this.rand() * Math.PI * 2, cs = Math.cos(spin), sn = Math.sin(spin);
    const pts = base.map(([a, b, c]) => {
      const k = 1 + (this.rand() - 0.5) * 2 * jitter, ax = a * cs - b * sn, by = a * sn + b * cs;
      return [x + ax * rx * k, y + by * ry * k, z + c * rz * k] as V3;
    });
    for (const [a, b, c] of faces) this.tri(pts[a], pts[b], pts[c], style, [x, y, z]);
  }

  /** A palm frond or leaf: a drooping diamond, seen from both sides. */
  frond(x: number, y: number, z: number, ang: number, len: number, width: number, droop: number, style: FaceStyle, opts?: ShapeOpts): void {
    this.shape(opts, () => this.frondImpl(x, y, z, ang, len, width, droop, style));
  }

  private frondImpl(x: number, y: number, z: number, ang: number, len: number, width: number, droop: number, style: FaceStyle): void {
    const dx = Math.cos(ang), dy = Math.sin(ang), px = -dy * width, py = dx * width;
    // A diamond bent along its spine: the arch up from the root, the drop to the tip.
    const mid: V3 = [x + dx * len * 0.5, y + dy * len * 0.5, z + len * 0.1];
    const tip: V3 = [x + dx * len, y + dy * len, z - droop];
    const root: V3 = [x, y, z];
    const ml: V3 = [mid[0] + px, mid[1] + py, mid[2] - width * 0.4], mr: V3 = [mid[0] - px, mid[1] - py, mid[2] - width * 0.4];
    this.tri(root, ml, tip, style, null, true);
    this.tri(root, tip, mr, style, null, true);
  }

  /**
   * A hanging cloth panel (banner, flag, flap), after cinderwatch's
   * `clothPanel`: an `nx`×`ny` double-sided grid in the x–z plane at `y`,
   * from x0..x1, hanging `len` down from `top`. The bottom two rows lose
   * random cells (`rag`, 0..1) and every other bottom cell, for a frayed hem.
   * `emblem` colours the inner cells of rows 1–2. Sway weight rises toward the
   * hem as (row / ny)^1.3, so the top edge stays pinned to its pole.
   */
  cloth(x0: number, x1: number, y: number, top: number, len: number, nx: number, ny: number, style: FaceStyle, opts: { emblem?: FaceStyle; rag?: number; billow?: number } = {}): void {
    const rag = opts.rag ?? 0.4, billow = opts.billow ?? 0.6;
    const zAt = (j: number) => top - (len * j) / ny;
    const w = (j: number) => Math.pow(j / ny, 1.3);
    // A gentle belly so the flat panel catches the light unevenly.
    const yAt = (i: number, j: number) => y + Math.sin((i / nx) * Math.PI) * billow * w(j) * 2;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (j >= ny - 2 && this.rand() < rag) continue;
        if (j === ny - 1 && i & 1) continue;
        const xa = x0 + ((x1 - x0) * i) / nx, xb = x0 + ((x1 - x0) * (i + 1)) / nx;
        const st = opts.emblem && i >= 1 && i < nx - 1 && j >= 1 && j <= 2 ? opts.emblem : style;
        const p00: V3 = [xa, yAt(i, j), zAt(j)], p10: V3 = [xb, yAt(i + 1, j), zAt(j)];
        const p01: V3 = [xa, yAt(i, j + 1), zAt(j + 1)], p11: V3 = [xb, yAt(i + 1, j + 1), zAt(j + 1)];
        this.shape({ sway: (v) => Math.pow(Math.max(0, Math.min(1, (top - v[2]) / len)), 1.3) }, () => {
          this.tri(p00, p10, p11, st, null, true);
          this.tri(p00, p11, p01, st, null, true);
        });
      }
    }
  }

  build(): Mesh3D {
    let z0 = Infinity, z1 = -Infinity;
    for (const t of this.tris) {
      z0 = Math.min(z0, t.az, t.bz, t.cz);
      z1 = Math.max(z1, t.az, t.bz, t.cz);
    }
    const cz = (z0 + z1) / 2;
    let rad = 0;
    for (const t of this.tris) {
      rad = Math.max(rad, Math.hypot(t.ax, t.ay, t.az - cz), Math.hypot(t.bx, t.by, t.bz - cz), Math.hypot(t.cx, t.cy, t.cz - cz));
    }
    const anySway = this.anySway;
    // Sway weights ride in a flat array (3 per tri); tris without a sway hook are rooted (0).
    const pack = (list: BuildTri[]): Mesh3D => {
      const tris: Tri3D[] = [];
      const sway = anySway ? new Float32Array(list.length * 3) : undefined;
      list.forEach((t, i) => {
        const { sw, ...tri } = t;
        tris.push(tri);
        if (sway && sw) sway.set(sw, i * 3);
      });
      return sway ? { tris, cz, rad, sway } : { tris, cz, rad };
    };
    const mesh = pack(this.tris);
    // Far away, the biggest faces carry the shape: keep the largest third.
    if (this.tris.length > 24) {
      const area = (t: Tri3D) => {
        const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az, vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
        return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      };
      const keep = Math.max(12, Math.round(this.tris.length / 3));
      mesh.lod = pack([...this.tris].sort((a, b) => area(b) - area(a)).slice(0, keep));
    }
    return mesh;
  }
}

const bannerCache = new Map<string, Mesh3D>();

/**
 * A banner (realism slice 20): a leaning pole with a crossbar and a ragged cloth
 * hanging from it in `col`, with an `emblem` band. Cloth sways, pole rooted.
 */
export function bannerMesh(col: string, emblem = "#f2e4c4"): Mesh3D {
  const key = col + emblem;
  const hit = bannerCache.get(key);
  if (hit) return hit;
  const lp = new LowPoly(mulberry32(77), true);
  const pole = { c: "#4a3220", vary: 0.04 };
  lp.seg([0, 0, -1], [0, 0, 30], 0.8, 0.6, 4, pole, { sway: () => 0 });
  lp.seg([-0.5, 0, 28], [10, 0, 28], 0.45, 0.4, 4, pole, { sway: () => 0 });
  lp.cloth(0.6, 9.6, 0, 27.6, 15, 4, 6, { c: col, vary: 0.07 }, { emblem: { c: emblem, vary: 0.05 }, rag: 0.4 });
  const m = lp.build();
  m.lod = undefined; // thin cloth vanishes in a by-area LOD
  bannerCache.set(key, m);
  return m;
}
