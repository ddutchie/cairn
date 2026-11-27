/**
 * GPU port baker (Phase 2): recorded game tris → per-rig shader soups.
 *
 * The recorder (`Framebuffer3D.record`) captures whatever the game drew —
 * terrain, meshes, boxes, shadows — with the exact lighting inputs the CPU
 * used. This module groups records by lights rig (the game toggles rigs
 * mid-frame) and expands world-space geometry into the flat attributes the
 * port shader consumes. No game logic is reimplemented here.
 */

import type { LightRig, PortSky, PortTri } from "../pixel/raster3d";
import type { RigUniforms } from "./shaders";

/** Same mapping the spike uses, for arbitrary game rigs (null = unlit). */
export function portRig(rig: LightRig | null): RigUniforms | null {
  if (!rig) return null;
  return {
    ambient: [rig.ambientR, rig.ambientG, rig.ambientB],
    ground: [rig.groundR ?? rig.ambientR, rig.groundG ?? rig.ambientG, rig.groundB ?? rig.ambientB],
    sunDir: [rig.sunDirX, rig.sunDirY, rig.sunDirZ],
    sunCol: [rig.sunR, rig.sunG, rig.sunB],
    hasFill: rig.fillDirX !== undefined && rig.fillR !== undefined ? 1 : 0,
    fillDir: [rig.fillDirX ?? 0, rig.fillDirY ?? 0, rig.fillDirZ ?? 0],
    fillCol: [rig.fillR ?? 0, rig.fillG ?? 0, rig.fillB ?? 0],
    pts: rig.points.slice(0, 8).map((p) => ({
      pos: [p.x, p.y, p.z] as [number, number, number],
      col: [p.r, p.g, p.b] as [number, number, number],
      prm: [p.intensity, 1 / p.range, p.range * p.range] as [number, number, number],
    })),
  };
}

/** One rig group: a single uniform set + one draw (static) or stream (dynamic). */
export interface PortGroup {
  rig: LightRig | null;
  /** World-space positions, 3 verts per tri. */
  pos: Float32Array;
  /** Tri centroid (lighting anchor), same for all 3 verts. */
  ctr: Float32Array;
  /** Face normal (world), same for all 3 verts. */
  nrm: Float32Array;
  /** Base color (tinted, pre-lighting, pre-grade), 0..255. */
  base: Float32Array;
  /** Precomputed lighting lr,lg,lb (zeros when the shader runs litAt). */
  preA: Float32Array;
  /** Precomputed specular sr,sg,sb (zeros when the shader runs litAt). */
  preB: Float32Array;
  /** Per-tri mist result: mist, mistR, mistG, mistB. */
  mist: Float32Array;
  /** Per-tri flags: lit, hasPre, maxPoints, stipple. */
  flags: Float32Array;
  /** Per-tri emission: emit, sunMul, spec, shin. */
  emit: Float32Array;
  triCount: number;
}

export interface PortSoup {
  groups: PortGroup[];
  /** Trigs recorded (kept by the CPU keep rules; no sliver filtering needed). */
  triCount: number;
}

export function bakePortSoup(records: PortTri[]): PortSoup {
  const byRig = new Map<LightRig | null, PortTri[]>();
  for (const t of records) {
    const list = byRig.get(t.lights);
    if (list) list.push(t);
    else byRig.set(t.lights, [t]);
  }
  const groups: PortGroup[] = [];
  let triCount = 0;
  for (const [rig, tris] of byRig) {
    const n = tris.length;
    const g: PortGroup = {
      rig,
      pos: new Float32Array(n * 9), ctr: new Float32Array(n * 9), nrm: new Float32Array(n * 9),
      base: new Float32Array(n * 9), preA: new Float32Array(n * 9), preB: new Float32Array(n * 9),
      mist: new Float32Array(n * 12), flags: new Float32Array(n * 12), emit: new Float32Array(n * 12),
      triCount: n,
    };
    for (let i = 0; i < n; i++) {
      const t = tris[i];
      const vo = i * 9, fo = i * 12;
      g.pos[vo] = t.ax; g.pos[vo + 1] = t.ay; g.pos[vo + 2] = t.az;
      g.pos[vo + 3] = t.bx; g.pos[vo + 4] = t.by; g.pos[vo + 5] = t.bz;
      g.pos[vo + 6] = t.cx; g.pos[vo + 7] = t.cy; g.pos[vo + 8] = t.cz;
      const mx = (t.ax + t.bx + t.cx) / 3, my = (t.ay + t.by + t.cy) / 3, mz = (t.az + t.bz + t.cz) / 3;
      const e1x = t.bx - t.ax, e1y = t.by - t.ay, e1z = t.bz - t.az;
      const e2x = t.cx - t.ax, e2y = t.cy - t.ay, e2z = t.cz - t.az;
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl > 1e-9) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 0; nz = 1; }
      for (let k = 0; k < 3; k++) {
        g.ctr[vo + k * 3] = mx; g.ctr[vo + k * 3 + 1] = my; g.ctr[vo + k * 3 + 2] = mz;
        g.nrm[vo + k * 3] = nx; g.nrm[vo + k * 3 + 1] = ny; g.nrm[vo + k * 3 + 2] = nz;
        g.base[vo + k * 3] = t.r; g.base[vo + k * 3 + 1] = t.g; g.base[vo + k * 3 + 2] = t.b;
        if (t.pre) {
          g.preA[vo + k * 3] = t.pre.lr; g.preA[vo + k * 3 + 1] = t.pre.lg; g.preA[vo + k * 3 + 2] = t.pre.lb;
          g.preB[vo + k * 3] = t.pre.sr; g.preB[vo + k * 3 + 1] = t.pre.sg; g.preB[vo + k * 3 + 2] = t.pre.sb;
        }
        g.mist[fo + k * 4] = t.mist; g.mist[fo + k * 4 + 1] = t.mistR;
        g.mist[fo + k * 4 + 2] = t.mistG; g.mist[fo + k * 4 + 3] = t.mistB;
        g.flags[fo + k * 4] = t.lights ? 1 : 0; g.flags[fo + k * 4 + 1] = t.pre ? 1 : 0;
        g.flags[fo + k * 4 + 2] = t.maxPoints; g.flags[fo + k * 4 + 3] = t.stipple ? 1 : 0;
        g.emit[fo + k * 4] = t.emit; g.emit[fo + k * 4 + 1] = t.sunMul;
        g.emit[fo + k * 4 + 2] = t.spec; g.emit[fo + k * 4 + 3] = t.shin;
      }
    }
    groups.push(g);
    triCount += n;
  }
  return { groups, triCount };
}

export type { PortSky };
