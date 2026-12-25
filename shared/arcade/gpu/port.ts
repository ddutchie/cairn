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
    pts: rig.points.slice(0, 16).map((p) => ({
      pos: [p.x, p.y, p.z] as [number, number, number],
      col: [p.r, p.g, p.b] as [number, number, number],
      prm: [p.intensity, 1 / p.range, p.range * p.range] as [number, number, number],
      shadow: p.shadow, hole: p.shadowHole, shaft: p.shaft,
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
  /** Per-tri flags: lit (1 + the finish; 0 = unlit), hasPre, maxPoints, stipple. */
  flags: Float32Array;
  /** Per-tri emission: emit, sunMul, spec, shin. */
  emit: Float32Array;
  /** Per-tri world motion since last frame (the mover's; 0 for the static world). */
  vel: Float32Array;
  triCount: number;
}

export interface PortSoup {
  groups: PortGroup[];
  /** Trigs recorded (kept by the CPU keep rules; no sliver filtering needed). */
  triCount: number;
}

/** Reusable per-group backing arrays so steady-state frames allocate zero Float32Arrays. */
export interface PortGroupSlot {
  cap: number;
  preDirty?: boolean;
  pos: Float32Array; ctr: Float32Array; nrm: Float32Array;
  base: Float32Array; preA: Float32Array; preB: Float32Array;
  mist: Float32Array; flags: Float32Array; emit: Float32Array; vel: Float32Array;
}

export interface PortSoupScratch {
  slots: PortGroupSlot[];
  byRig: Map<LightRig | null, PortTri[]>;
  listPool: PortTri[][];
}

export function createPortSoupScratch(): PortSoupScratch {
  return { slots: [], byRig: new Map(), listPool: [] };
}

function allocSlot(cap: number): PortGroupSlot {
  return {
    cap,
    pos: new Float32Array(cap * 9), ctr: new Float32Array(cap * 9), nrm: new Float32Array(cap * 9),
    base: new Float32Array(cap * 9), preA: new Float32Array(cap * 9), preB: new Float32Array(cap * 9),
    mist: new Float32Array(cap * 12), flags: new Float32Array(cap * 12), emit: new Float32Array(cap * 12),
    vel: new Float32Array(cap * 9),
  };
}

export function bakePortSoup(records: PortTri[], scratch?: PortSoupScratch): PortSoup {
  const byRig = scratch ? scratch.byRig : new Map<LightRig | null, PortTri[]>();
  byRig.clear();
  let listIdx = 0;
  for (const t of records) {
    let list = byRig.get(t.lights);
    if (!list) {
      if (scratch) {
        list = scratch.listPool[listIdx];
        if (!list) { list = []; scratch.listPool[listIdx] = list; }
        else list.length = 0;
        listIdx++;
      } else {
        list = [];
      }
      byRig.set(t.lights, list);
    }
    list.push(t);
  }
  const groups: PortGroup[] = [];
  let triCount = 0;
  let slotIdx = 0;
  for (const [rig, tris] of byRig) {
    const n = tris.length;
    let slot: PortGroupSlot;
    if (scratch) {
      let s = scratch.slots[slotIdx];
      if (!s || s.cap < n) {
        s = allocSlot(Math.max(n, s ? s.cap * 2 : 256));
        scratch.slots[slotIdx] = s;
      }
      slotIdx++;
      slot = s;
    } else {
      slot = allocSlot(n);
    }
    const pos = slot.cap === n ? slot.pos : slot.pos.subarray(0, n * 9);
    const ctr = slot.cap === n ? slot.ctr : slot.ctr.subarray(0, n * 9);
    const nrm = slot.cap === n ? slot.nrm : slot.nrm.subarray(0, n * 9);
    const base = slot.cap === n ? slot.base : slot.base.subarray(0, n * 9);
    const preA = slot.cap === n ? slot.preA : slot.preA.subarray(0, n * 9);
    const preB = slot.cap === n ? slot.preB : slot.preB.subarray(0, n * 9);
    const mist = slot.cap === n ? slot.mist : slot.mist.subarray(0, n * 12);
    const flags = slot.cap === n ? slot.flags : slot.flags.subarray(0, n * 12);
    const emit = slot.cap === n ? slot.emit : slot.emit.subarray(0, n * 12);
    const vel = slot.cap === n ? slot.vel : slot.vel.subarray(0, n * 9);
    const g: PortGroup = { rig, pos, ctr, nrm, base, preA, preB, mist, flags, emit, vel, triCount: n };
    const needClearPre = Boolean(slot.preDirty);
    let wrotePre = false;
    for (let i = 0; i < n; i++) {
      const t = tris[i];
      const vo = i * 9, fo = i * 12;
      const ax = t.ax, ay = t.ay, az = t.az;
      const bx = t.bx, by = t.by, bz = t.bz;
      const cx = t.cx, cy = t.cy, cz = t.cz;
      pos[vo] = ax; pos[vo + 1] = ay; pos[vo + 2] = az;
      pos[vo + 3] = bx; pos[vo + 4] = by; pos[vo + 5] = bz;
      pos[vo + 6] = cx; pos[vo + 7] = cy; pos[vo + 8] = cz;
      const mx = (ax + bx + cx) * (1 / 3), my = (ay + by + cy) * (1 / 3), mz = (az + bz + cz) * (1 / 3);
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl > 1e-9) { const inv = 1 / nl; nx *= inv; ny *= inv; nz *= inv; } else { nx = 0; ny = 0; nz = 1; }
      const r = t.r, gr = t.g, b = t.b;
      const tm = t.mist, tmr = t.mistR, tmg = t.mistG, tmb = t.mistB;
      const fl0 = t.lights ? 1 + (t.finish ?? 0) : 0, fl1 = t.pre ? 1 : 0, fl2 = t.maxPoints, fl3 = t.stipple ? 1 : 0;
      const em0 = t.emit, em1 = t.sunMul, em2 = t.spec, em3 = t.shin;
      const mvx = t.mvx, mvy = t.mvy, mvz = t.mvz;

      ctr[vo] = mx; ctr[vo + 1] = my; ctr[vo + 2] = mz;
      ctr[vo + 3] = mx; ctr[vo + 4] = my; ctr[vo + 5] = mz;
      ctr[vo + 6] = mx; ctr[vo + 7] = my; ctr[vo + 8] = mz;

      nrm[vo] = nx; nrm[vo + 1] = ny; nrm[vo + 2] = nz;
      nrm[vo + 3] = nx; nrm[vo + 4] = ny; nrm[vo + 5] = nz;
      nrm[vo + 6] = nx; nrm[vo + 7] = ny; nrm[vo + 8] = nz;

      base[vo] = r; base[vo + 1] = gr; base[vo + 2] = b;
      base[vo + 3] = r; base[vo + 4] = gr; base[vo + 5] = b;
      base[vo + 6] = r; base[vo + 7] = gr; base[vo + 8] = b;

      if (t.pre) {
        wrotePre = true;
        const lr = t.pre.lr, lg = t.pre.lg, lb = t.pre.lb;
        const sr = t.pre.sr, sg = t.pre.sg, sb = t.pre.sb;
        preA[vo] = lr; preA[vo + 1] = lg; preA[vo + 2] = lb;
        preA[vo + 3] = lr; preA[vo + 4] = lg; preA[vo + 5] = lb;
        preA[vo + 6] = lr; preA[vo + 7] = lg; preA[vo + 8] = lb;
        preB[vo] = sr; preB[vo + 1] = sg; preB[vo + 2] = sb;
        preB[vo + 3] = sr; preB[vo + 4] = sg; preB[vo + 5] = sb;
        preB[vo + 6] = sr; preB[vo + 7] = sg; preB[vo + 8] = sb;
      } else if (needClearPre) {
        preA[vo] = 0; preA[vo + 1] = 0; preA[vo + 2] = 0;
        preA[vo + 3] = 0; preA[vo + 4] = 0; preA[vo + 5] = 0;
        preA[vo + 6] = 0; preA[vo + 7] = 0; preA[vo + 8] = 0;
        preB[vo] = 0; preB[vo + 1] = 0; preB[vo + 2] = 0;
        preB[vo + 3] = 0; preB[vo + 4] = 0; preB[vo + 5] = 0;
        preB[vo + 6] = 0; preB[vo + 7] = 0; preB[vo + 8] = 0;
      }

      mist[fo] = tm; mist[fo + 1] = tmr; mist[fo + 2] = tmg; mist[fo + 3] = tmb;
      mist[fo + 4] = tm; mist[fo + 5] = tmr; mist[fo + 6] = tmg; mist[fo + 7] = tmb;
      mist[fo + 8] = tm; mist[fo + 9] = tmr; mist[fo + 10] = tmg; mist[fo + 11] = tmb;

      flags[fo] = fl0; flags[fo + 1] = fl1; flags[fo + 2] = fl2; flags[fo + 3] = fl3;
      flags[fo + 4] = fl0; flags[fo + 5] = fl1; flags[fo + 6] = fl2; flags[fo + 7] = fl3;
      flags[fo + 8] = fl0; flags[fo + 9] = fl1; flags[fo + 10] = fl2; flags[fo + 11] = fl3;

      emit[fo] = em0; emit[fo + 1] = em1; emit[fo + 2] = em2; emit[fo + 3] = em3;
      emit[fo + 4] = em0; emit[fo + 5] = em1; emit[fo + 6] = em2; emit[fo + 7] = em3;
      emit[fo + 8] = em0; emit[fo + 9] = em1; emit[fo + 10] = em2; emit[fo + 11] = em3;

      vel[vo] = mvx; vel[vo + 1] = mvy; vel[vo + 2] = mvz;
      vel[vo + 3] = mvx; vel[vo + 4] = mvy; vel[vo + 5] = mvz;
      vel[vo + 6] = mvx; vel[vo + 7] = mvy; vel[vo + 8] = mvz;
    }
    slot.preDirty = wrotePre;
    groups.push(g);
    triCount += n;
  }
  return { groups, triCount };
}

export type { PortSky };
