/**
 * The village through its three stages: cottages, burning pyre, and ruined remnants.
 */
import { laneProp, marketAwning, norseRoof, portal, stockade, watchTower, yardProp } from "./norse";
import { clamp } from "../../pixel/kinds";
import { propMesh } from "../../pixel/props";
import { CLEARING_R, roofRise, yardOf, chimneyOf, cottageSize, doorOf, ruinSign, type Cottage, type Village, type VillageStage } from "../systems/village";
import type { Mesh3D, Tri3D } from "../../pixel/raster3d";
import type { CampFrame } from "./camp";

/** Cottage colours by variant: boards and structural timber. Sizes live with the village (`COTTAGE_SIZES`). */
const COTTAGE_PAINT = [
  { wall: [164, 112, 70], timber: [96, 66, 42] },
  { wall: [145, 101, 67], timber: [84, 62, 46] },
  { wall: [180, 134, 83], timber: [110, 76, 46] },
] as const;

/**
 * A baked village box: static geometry plus how its glow animates.
 * The village never moves within a stage — only glow flickers — so the
 * whole village is recorded once per (world, stage) and replayed per frame.
 * Culling stays live: each box carries its object's cull test.
 */
interface VillageBox {
  x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
  r: number; g: number; b: number; unlit: boolean;
  /** Glow kind: 0 = fixed e0; 1 = e0 + e1·sin(t·e2+e3); 2 = lantern flicker (e1 = cottage id). */
  ek: 0 | 1 | 2; e0: number; e1: number; e2: number; e3: number;
  /** Cull group: 0 = cottage radius (propR2+900 about gx,gy), 1 = near (propR2), 2 = always. */
  gk: 0 | 1 | 2; gx: number; gy: number;
}

interface VillageBeamWork {
  x: number; y: number; c: Cottage;
}

interface VillageTimberItem {
  dry: Mesh3D;
  snowy: Mesh3D;
  x: number; y: number; z: number; yaw: number; r: number; top: number; scale: number;
}

interface VillageBake {
  key: string;
  boxes: VillageBox[];
  /** Glowing/animated subset of `boxes` (`ek !== 0`), iterated when `mesh` carries the static ones. */
  glowBoxes: VillageBox[];
  beams: VillageBeamWork[];
  /** Standing-stage fence runs: the decor fence model, baked into the static mesh. */
  fenceRuns: VillageFenceRun[];
  /** Pre-placed timberwork meshes (heights, angles and spans computed once per stage). */
  timberwork: VillageTimberItem[];
  /** Lazily baked static resident mesh for all timberwork (dry / snowy). */
  timberDry?: Mesh3D | null;
  timberSnowy?: Mesh3D | null;
  /** Two-phase resident meshes for pulsing `glowBoxes` (even/odd boxes flicker out of phase). */
  glowMeshes: (Mesh3D | null)[];
  glowHasLantern: boolean;
  /** Cached intact, un-shaken fallen beams (wood + burning seams), rebuilt only when a beam breaks/shakes. */
  beamMask: number;
  beamMesh: Mesh3D | null;
  beamGlowMesh: Mesh3D | null;
  burning: boolean;
  /** Static (non-glowing) boxes + fence models as one resident mesh: geometry uploads once, one instance a frame. */
  mesh: Mesh3D | null;
}

/** One village fence run: rendered as the shared decor fence model (17u span). */
interface VillageFenceRun {
  ax: number; ay: number; bx: number; by: number; za: number; zb: number;
  /** Charred (burning stage): baked/drawn darkened. */
  char: boolean;
}

/** The roadside fence model, shared with terrain + decor: thin yawed rails, not boxes. */
const VILLAGE_FENCE_MESH = propMesh("fence", 0);
/** The model's span: runs scale to it (village runs are ~8u, so about half scale). */
const FENCE_MODEL_SPAN = 17;

/** Yawed rigid transform of one fence model into world space (colors ride through, optionally darkened). */
function fenceModelTris(m: Mesh3D, yaw: number, sc: number, tx: number, ty: number, tz: number, out: Tri3D[], mul = 1): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const t of m.tris) {
    out.push({
      ax: (t.ax * c - t.ay * s) * sc + tx, ay: (t.ax * s + t.ay * c) * sc + ty, az: t.az * sc + tz,
      bx: (t.bx * c - t.by * s) * sc + tx, by: (t.bx * s + t.by * c) * sc + ty, bz: t.bz * sc + tz,
      cx: (t.cx * c - t.cy * s) * sc + tx, cy: (t.cx * s + t.cy * c) * sc + ty, cz: t.cz * sc + tz,
      r: Math.round(t.r * mul), g: Math.round(t.g * mul), b: Math.round(t.b * mul), finish: t.finish,
    });
  }
}

/** Fence run placement shared by the static bake and the software fallback. */
function fenceRunPlacement(r: VillageFenceRun): { mx: number; my: number; tz: number; yaw: number; sc: number } {
  const dx = r.bx - r.ax, dy = r.by - r.ay;
  const len = Math.hypot(dx, dy) || 1;
  return {
    mx: (r.ax + r.bx) * 0.5, my: (r.ay + r.by) * 0.5, tz: Math.min(r.za, r.zb) - 0.4,
    yaw: Math.atan2(dy, dx),
    // Never miniature: short gate fragments render at 3/4 scale and overhang
    // a little instead of shrinking to toys.
    sc: Math.max(len, FENCE_MODEL_SPAN * 0.75) / FENCE_MODEL_SPAN,
  };
}

/** World-space identity for the static village mesh (verts are already placed). */
const VILLAGE_IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

/** drawBox's 12 tris for one box, with its face shading — the static mesh path. */
export function boxTris(b: Pick<VillageBox, "x0" | "y0" | "z0" | "x1" | "y1" | "z1" | "r" | "g" | "b"> & Partial<VillageBox>, out: Tri3D[]): void {
  const { x0, y0, z0, x1, y1, z1, r, g, b: bb } = b;
  const sh = (v: number, k: number) => Math.round(v * k);
  const fr = sh(r, 0.84), fg = sh(g, 0.84), fb = sh(bb, 0.84);
  const sr = sh(r, 0.72), sg = sh(g, 0.72), sb = sh(bb, 0.72);
  const T = (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, cr: number, cg: number, cb: number) =>
    out.push({ ax, ay, az, bx, by, bz, cx, cy, cz, r: cr, g: cg, b: cb });
  T(x0, y0, z1, x1, y0, z1, x1, y1, z1, r, g, bb);
  T(x0, y0, z1, x1, y1, z1, x0, y1, z1, r, g, bb);
  T(x0, y0, z0, x1, y0, z0, x1, y0, z1, fr, fg, fb);
  T(x0, y0, z0, x1, y0, z1, x0, y0, z1, fr, fg, fb);
  T(x1, y1, z0, x0, y1, z0, x0, y1, z1, fr, fg, fb);
  T(x1, y1, z0, x0, y1, z1, x1, y1, z1, fr, fg, fb);
  T(x0, y1, z0, x0, y0, z0, x0, y0, z1, sr, sg, sb);
  T(x0, y1, z0, x0, y0, z1, x0, y1, z1, sr, sg, sb);
  T(x1, y0, z0, x1, y1, z0, x1, y1, z1, sr, sg, sb);
  T(x1, y0, z0, x1, y1, z1, x1, y0, z1, sr, sg, sb);
}

const villageBakes = new WeakMap<object, VillageBake>();

function villageKey(s: { worldVersion: number }, stage: VillageStage, cutKind: string, noteRead: boolean): string {
  return `${s.worldVersion}:${stage}:${cutKind}:${noteRead ? 1 : 0}`;
}

/**
 * The village through the run: half-timbered cottages on stone footings with
 * lit windows (Act I), charred walls, glowing beams and ember patches (Act II),
 * then low cold remnants with grass back between them (Act III on). The
 * square, lanes and road are dirt path in the ground bake. Cottages are drawn
 * square to the world; only the fallen beams turn with their yaw.
 */
export function drawVillage(f: CampFrame): void {
  const s = f.sim, v = s.village;
  if (!v) return;
  if ((v.x - f.cx) ** 2 + (v.y - f.cy) ** 2 > (Math.sqrt(f.propR2) + CLEARING_R) ** 2) return;
  const stage = s.villageStage;
  const cutKind = s.cutaway?.kind ?? "";
  const key = villageKey(s, stage, cutKind, !!v.noteRead);
  let bake = villageBakes.get(v);
  if (!bake || bake.key !== key) {
    bake = buildVillageBake(f, v, stage, cutKind);
    bake.key = key;
    villageBakes.set(v, bake);
  }
  replayVillage(f, bake);
  drawTimberwork(f, v, bake);
}

/** Shared local meshes can change snow cover without rebuilding the village bake. */
function buildTimberwork(f: CampFrame, v: Village, stage: VillageStage): VillageTimberItem[] {
  const s = f.sim;
  const items: VillageTimberItem[] = [];
  const push = (dry: Mesh3D, snowy: Mesh3D, x: number, y: number, z: number, yaw: number, r: number, top: number, scale = 1) => {
    items.push({ dry, snowy, x, y, z, yaw, r, top, scale });
  };
  for (const p of s.villageDressing?.props ?? []) {
    if (p.kind === "cart" || p.kind === "rack") {
      const m = laneProp(p.kind, stage !== "standing");
      push(m, m, p.x, p.y, f.heightAt(p.x, p.y), p.yaw, 11, 15);
    } else if (stage === "standing" && p.kind !== "hay") {
      push(yardProp(p.kind, false), yardProp(p.kind, true), p.x, p.y, f.heightAt(p.x, p.y), p.kind === "well" ? 0 : p.yaw, 8, p.kind === "well" ? 19 : 8);
    }
  }
  if (stage !== "standing") return items;
  for (const c of v.cottages) {
    const sz = cottageSize(c);
    const d = doorOf(c, v);
    const pm = portal(c.variant);
    push(pm, pm, d.x, d.y, c.z, Math.atan2(-d.nx, d.ny), 12, 21);
    push(norseRoof(c, false), norseRoof(c, true), c.x, c.y, c.z + sz.h, sz.hx >= sz.hy ? 0 : Math.PI / 2,
      Math.max(sz.hx, sz.hy), roofRise(c) + (c.variant === 3 ? 17 : 6));
  }
  if (v.stall) {
    const aw = marketAwning();
    push(aw, aw, v.stall.x, v.stall.y, v.stall.z, 0, 13, 27);
  }
  for (const fe of s.villageDressing?.fences ?? []) {
    if (!fe.outer) continue;
    const x = (fe.ax + fe.bx) / 2, y = (fe.ay + fe.by) / 2;
    const dx = fe.bx - fe.ax, dy = fe.by - fe.ay;
    push(stockade(false), stockade(true), x, y, f.heightAt(x, y), Math.atan2(dy, dx), 9, 20, Math.hypot(dx, dy) / FENCE_MODEL_SPAN);
  }
  const dx = Math.cos(v.bearing), dy = Math.sin(v.bearing);
  const x = v.x - dx * (CLEARING_R - 25) + dy * 26, y = v.y - dy * (CLEARING_R - 25) - dx * 26;
  push(watchTower(false), watchTower(true), x, y, f.heightAt(x, y), v.bearing + Math.PI, 13, 53);
  return items;
}

export function meshFromTris(tris: Tri3D[]): Mesh3D | null {
  if (!tris.length) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (t.ax < x0) x0 = t.ax; if (t.bx < x0) x0 = t.bx; if (t.cx < x0) x0 = t.cx;
    if (t.ay < y0) y0 = t.ay; if (t.by < y0) y0 = t.by; if (t.cy < y0) y0 = t.cy;
    if (t.az < z0) z0 = t.az; if (t.bz < z0) z0 = t.bz; if (t.cz < z0) z0 = t.cz;
    if (t.ax > x1) x1 = t.ax; if (t.bx > x1) x1 = t.bx; if (t.cx > x1) x1 = t.cx;
    if (t.ay > y1) y1 = t.ay; if (t.by > y1) y1 = t.by; if (t.cy > y1) y1 = t.cy;
    if (t.az > z1) z1 = t.az; if (t.bz > z1) z1 = t.bz; if (t.cz > z1) z1 = t.cz;
  }
  return {
    tris,
    cz: (z0 + z1) / 2,
    rad: Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2) * 0.5,
  };
}

function bakeTimberMesh(items: readonly VillageTimberItem[], snowy: boolean): Mesh3D | null {
  const tris: Tri3D[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    fenceModelTris(snowy ? it.snowy : it.dry, it.yaw, it.scale, it.x, it.y, it.z, tris);
  }
  return meshFromTris(tris);
}

function drawTimberwork(f: CampFrame, v: Village, bake: VillageBake): void {
  const { fb, cam, sim: s } = f;
  const items = bake.timberwork;
  const snowy = s.snowCover > .28;
  if (fb.gpuOnly && fb.drawResidentMesh && items.length >= 6) {
    let anyFade = false;
    if ((v.x - f.cx) ** 2 + (v.y - f.cy) ** 2 <= (CLEARING_R + 60) ** 2) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (f.foregroundFade(cam, f.cx, f.cy, f.cz, it.x, it.y, it.z + it.top, it.r) !== "none") {
          anyFade = true;
          break;
        }
      }
    }
    if (!anyFade) {
      let mesh = snowy ? bake.timberSnowy : bake.timberDry;
      if (mesh === undefined) {
        mesh = bakeTimberMesh(items, snowy);
        if (snowy) bake.timberSnowy = mesh;
        else bake.timberDry = mesh;
      }
      if (mesh) {
        fb.recordCam = cam;
        if (fb.drawResidentMesh(mesh, VILLAGE_IDENT, 1, 0, 1, fb.lights !== null, 0, 0, 0, 0, 0, 0)) {
          return;
        }
      }
    }
  }
  const maxR2 = f.propR2 + 900;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if ((it.x - f.cx) ** 2 + (it.y - f.cy) ** 2 > maxR2) continue;
    const fade = f.foregroundFade(cam, f.cx, f.cy, f.cz, it.x, it.y, it.z + it.top, it.r);
    if (fade === "hide") continue;
    fb.stipple = fade === "stipple";
    fb.drawMesh(cam, snowy ? it.snowy : it.dry, it.x, it.y, it.z, it.yaw, it.scale);
    fb.stipple = false;
  }
}

type VillagePut = (
  x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
  r: number, g: number, b: number, unlit?: boolean,
  ek?: 0 | 1 | 2, e0?: number, e1?: number, e2?: number, e3?: number,
) => void;

/** Boxes that follow share one cull test: record them under it. */
function villageGroup(out: VillageBox[], gk: 0 | 1 | 2, gx: number, gy: number): VillagePut {
  return (x0, y0, z0, x1, y1, z1, r, g, b, unlit = false,
    ek: 0 | 1 | 2 = 0, e0 = 0, e1 = 0, e2 = 0, e3 = 0) => {
    out.push({ x0, y0, z0, x1, y1, z1, r, g, b, unlit, ek, e0, e1, e2, e3, gk, gx, gy });
  };
}

function replayVillage(f: CampFrame, bake: VillageBake): void {
  const { cam, fb } = f;
  const t = f.sim.t;
  const nightK = clamp((0.6 - f.sim.daylight) / 0.4, 0, 1);
  const cx = f.cx, cy = f.cy;
  const cottageR2 = f.propR2 + 900, nearR2 = f.propR2;
  // The static mesh carries every non-glowing box in one instance; glowing
  // boxes still draw singly so each flickers on its own.
  let staticOk = false;
  if (bake.mesh && fb.drawResidentMesh) {
    if (fb.gpuOnly) fb.recordCam = cam;
    staticOk = fb.drawResidentMesh(bake.mesh, VILLAGE_IDENT, 1, 0, 1, false, 0, 0, 0, 0, 0, 0);
  }
  let gk = -1, gx = 0, gy = 0, show = true;
  let glowOk = false;
  if (staticOk && fb.drawResidentMesh && (bake.glowMeshes[0] || bake.glowMeshes[1])) {
    glowOk = true;
    for (let p = 0; p < 2; p++) {
      const gm = bake.glowMeshes[p];
      if (!gm) continue;
      const emit = bake.glowHasLantern
        ? (0.15 + 0.85 * nightK) * (0.85 + 0.15 * Math.sin(t * 0.21 + p * 2.1) * Math.sin(t * 0.07 + p))
        : 0.48 + 0.35 * Math.sin(t * 0.13 + p * 2.3);
      if (!fb.drawResidentMesh(gm, VILLAGE_IDENT, 1, emit, 1, false, 0, 0, 0, 0, 0, 0)) {
        glowOk = false;
        break;
      }
    }
  }
  if (!glowOk) {
    const list = staticOk ? bake.glowBoxes : bake.boxes;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.gk !== gk || b.gx !== gx || b.gy !== gy) {
        gx = b.gx; gy = b.gy;
        gk = b.gk;
        show = gk === 2 || (b.gx - cx) ** 2 + (b.gy - cy) ** 2 <= (gk === 0 ? cottageR2 : nearR2);
      }
      if (!show) continue;
      const emit = b.ek === 0 ? b.e0
        : b.ek === 1 ? b.e0 + b.e1 * Math.sin(t * b.e2 + b.e3)
        : (0.15 + 0.85 * nightK) * (0.85 + 0.15 * Math.sin(t * 0.21 + b.e1 * 3) * Math.sin(t * 0.07 + b.e1));
      fb.drawBox(cam, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1, b.r, b.g, b.b, b.unlit, emit);
    }
  }
  // Fence runs ride in the static mesh; without one they draw as the shared
  // decor fence model, one yawed instance per run.
  if (!staticOk) {
    for (const r of bake.fenceRuns) {
      if ((r.ax - cx) ** 2 + (r.ay - cy) ** 2 > nearR2) continue;
      const p = fenceRunPlacement(r);
      fb.drawMesh(cam, VILLAGE_FENCE_MESH, p.mx, p.my, p.tz, p.yaw, p.sc, r.char ? 0.7 : 1);
    }
  }
  // Intact, un-shaken beams bake into resident meshes (rebuilt only when a beam breaks or shakes).
  const burning = bake.burning;
  let beamsBakedOk = false;
  if (staticOk && fb.drawResidentMesh && bake.beams.length) {
    let mask = 0;
    let bit = 1;
    let hasShaking = false;
    for (let wi = 0; wi < bake.beams.length; wi++) {
      const c = bake.beams[wi].c;
      for (let bi = 0; bi < c.beams.length; bi++) {
        const bm = c.beams[bi];
        if (bm.hp > 0) {
          if (bm.shake > 0) hasShaking = true;
          else mask |= bit;
        }
        bit = (bit << 1) || 1;
      }
    }
    if (mask !== bake.beamMask) {
      bake.beamMask = mask;
      const woodTris: Tri3D[] = [];
      const glowTris: Tri3D[] = [];
      const [br, bg, bb] = burning ? [44, 32, 26] : [92, 74, 58];
      for (let wi = 0; wi < bake.beams.length; wi++) {
        const c = bake.beams[wi].c;
        for (let bi = 0; bi < c.beams.length; bi++) {
          const bm = c.beams[bi];
          if (bm.hp <= 0 || bm.shake > 0) continue;
          const dx = Math.cos(bm.yaw), dy = Math.sin(bm.yaw);
          for (let k = -4; k <= 4; k++) {
            const px = bm.x + dx * k * 2.4, py = bm.y + dy * k * 2.4;
            const pz = bm.z + 2 + (k + 4) * 0.35;
            boxTris({ x0: px - 1.6, y0: py - 1.6, z0: pz, x1: px + 1.6, y1: py + 1.6, z1: pz + 2.8, r: br, g: bg, b: bb, unlit: false, ek: 0, e0: 0, e1: 0, e2: 0, e3: 0, gk: 0, gx: 0, gy: 0 }, woodTris);
            if (burning && (k + bm.id) % 2 === 0) {
              boxTris({ x0: px - 0.7, y0: py - 0.7, z0: pz + 2.8, x1: px + 0.7, y1: py + 0.7, z1: pz + 3.3, r: 255, g: 130, b: 50, unlit: false, ek: 0, e0: 0, e1: 0, e2: 0, e3: 0, gk: 0, gx: 0, gy: 0 }, glowTris);
            }
          }
        }
      }
      bake.beamMesh = meshFromTris(woodTris);
      bake.beamGlowMesh = meshFromTris(glowTris);
    }
    beamsBakedOk = true;
    if (bake.beamMesh && !fb.drawResidentMesh(bake.beamMesh, VILLAGE_IDENT, 1, 0, 1, false, 0, 0, 0, 0, 0, 0)) {
      beamsBakedOk = false;
    }
    if (beamsBakedOk && burning && bake.beamGlowMesh) {
      const glow = 0.35 + 0.25 * Math.sin(t * 0.09);
      if (!fb.drawResidentMesh(bake.beamGlowMesh, VILLAGE_IDENT, 1, glow, 1, false, 0, 0, 0, 0, 0, 0)) {
        beamsBakedOk = false;
      }
    }
    if (beamsBakedOk && !hasShaking) return;
  }
  for (const w of bake.beams) {
    const c = w.c;
    if ((c.x - cx) ** 2 + (c.y - cy) ** 2 > cottageR2) continue;
    for (const bm of c.beams) {
      if (bm.hp <= 0) continue;
      if (beamsBakedOk && bm.shake <= 0) continue;
      const jig = bm.shake > 0 ? Math.sin(bm.shake * 2.4) * 0.6 : 0;
      const dx = Math.cos(bm.yaw), dy = Math.sin(bm.yaw);
      const glow = burning ? 0.35 + 0.25 * Math.sin(t * 0.09 + bm.id) : 0;
      const [br, bg, bb] = burning ? [44, 32, 26] : [92, 74, 58];
      for (let k = -4; k <= 4; k++) {
        const px = bm.x + dx * k * 2.4 + jig, py = bm.y + dy * k * 2.4;
        const pz = bm.z + 2 + (k + 4) * 0.35;
        fb.drawBox(cam, px - 1.6, py - 1.6, pz, px + 1.6, py + 1.6, pz + 2.8, br, bg, bb);
        // A glowing seam along the top while it smoulders.
        if (burning && (k + bm.id) % 2 === 0) fb.drawBox(cam, px - 0.7, py - 0.7, pz + 2.8, px + 0.7, py + 0.7, pz + 3.3, 255, 130, 50, false, glow);
      }
    }
  }
}
/** A household's striped wool survives the fire. Keep the doorway clear and
 * put the rack opposite the lantern. The cold camp is purely scenic. */
function cottageYard(f: CampFrame, c: Cottage, v: Village, stage: VillageStage, put: VillagePut): void {
  const { door: d, x, y } = yardOf(c, v);
  const z = f.heightAt(x, y);
  const cloth = [[47, 125, 134], [172, 71, 47], [92, 98, 160]][c.variant % 3];
  const timber = [106, 71, 43], ash = [52, 43, 39], stripe = [232, 202, 139];
  // Local axes run parallel to the wall and out into the yard.
  const box = (u: number, w: number, h: number, a: number, b: number, height: number, color: number[]) => {
    const px = x + (d.nx ? d.nx * w : u), py = y + (d.ny ? d.ny * w : u);
    const hx = (d.nx ? b : a) / 2, hy = (d.ny ? b : a) / 2;
    put(px - hx, py - hy, z + h, px + hx, py + hy, z + h + height, color[0], color[1], color[2]);
  };
  if (stage === "standing") {
    if (c.variant === 4) {
      // Open forge apron, stone cheeks, coals and a hood.
      for (const u of [-5, 5]) box(u, 2, -1, 2, 7, 15, [77, 72, 69]);
      box(0, 2, 0, 9, 7, 4, [59, 53, 49]);
      box(0, 2, 4, 8, 6, 1.3, [255, 119, 38]);
      box(0, 2, 13, 13, 9, 2, [58, 54, 52]);
      box(0, 1, 15, 5, 5, 11, [88, 81, 77]);
      return;
    }
    if (c.variant === 5) {
      for (let row = 0; row < 3; row++) for (let i = 0; i < 4 - row; i++) {
        const w = i * 3 + row * 1.5;
        box(0, w, row * 2.6, 12, 2.8, 2.7, timber);
        box(6, w, row * 2.6 + .2, .5, 2.3, 2.3, [205, 157, 91]);
      }
      return;
    }
    for (const u of [-3.8, 3.8]) box(u, 0, -1, 1, 1, 10, timber);
    box(0, 0, 8, 9, 1, 1, timber);
    box(0, 0, 3, 6, 1.3, 6.3, cloth);
    box(0, 0, 4, 6.1, 1.5, .85, stripe);
    return;
  }
  if (c.variant === 4) {
    // Ash in the cold forge. Only one stone cheek survived the roof fall.
    box(-5, 2, -1, 2, 7, 9, [74, 70, 66]);
    box(0, 2, 0, 9, 7, 3, ash);
    box(4, 5, 0, 5, 3, 2, [94, 89, 83]);
    return;
  }
  if (c.variant === 5) {
    for (let i = 0; i < 3; i++) box(i * 2, i * 3, 0, 11 - i, 2.4, 1.8, ash);
    return;
  }
  box(-3.8, 0, -1, 1, 1, 5, ash);
  box(0, 0, 0, 8, 1, 1, ash);
  if (stage === "burning") {
    box(-1, 0, 1, 4.8, 2, .55, cloth.map(value => Math.round(value * .57)));
    box(-3, 0, 1, 1, 2.2, .72, ash);
    return;
  }
  if (c.id % 3 !== 0) return;
  box(0, 2.5, -.4, 8, 4, 1.2, cloth);
  box(-2.6, 2.5, .8, .85, 4, .25, stripe);
  box(3, 2.5, .8, 2, 4, 1.3, stripe);
  for (let i = 0; i < 7; i++) {
    const angle = i * Math.PI * 2 / 7;
    box(Math.cos(angle) * 2, 8 + Math.sin(angle) * 2, -.45, 1.5, 1.5, 1.6, [119, 111, 99]);
  }
  box(0, 8, -.3, 2.7, 2.7, .7, ash);
}

function buildVillageBake(f: CampFrame, v: Village, stage: VillageStage, cutKind: string): VillageBake {
  const boxes: VillageBox[] = [];
  const beams: VillageBeamWork[] = [];
  const fenceRuns: VillageFenceRun[] = [];
  const burning = stage === "burning";
  buildVillageDressing(f, stage, v, boxes, fenceRuns);
  const trader = v.stall;
  if (stage !== "standing" && trader) {
    const { x, y, z } = trader;
    const put = villageGroup(boxes, 1, x, y);
    // One snapped mast and the same strip of woven awning, face down in ash.
    put(x - 11, y + 4, z - 1, x - 9, y + 6, z + (burning ? 10 : 4), 59, 42, 31);
    put(x - 9, y - 4, z, x + 8, y + 1, z + 2, 71, 51, 36);
    for (let i = 0; i < 4; i++) {
      const left = x - 9 + i * 4;
      put(left, y - 4 + i, z + 2, left + 4, y + 1, z + 2.6, burning ? 126 : 88, i % 2 ? 47 : 85, 43);
    }
  }
  if (stage === "standing" && trader) {
    const { x, y, z } = trader;
    const put = villageGroup(boxes, 1, x, y);
    for (const side of [-1, 1]) put(x + side * 10 - 1, y + 4, z - 1, x + side * 10 + 1, y + 6, z + 23, 96, 62, 37);
    put(x - 9, y - 6, z, x + 9, y - 3, z + 6, 124, 82, 45);
    for (const dx of [-6, 4]) put(x + dx, y - 6, z + 6, x + dx + 3, y - 3, z + 8, 204, 158, 72);
  }
  if (burning) {
    buildVillagePyre(f, v.x, v.y, cutKind === "village" ? "blazing" : "smoldering", villageGroup(boxes, 2, v.x, v.y));
  } else if (stage === "remnants") {
    buildVillagePyre(f, v.x, v.y, "remnants", villageGroup(boxes, 2, v.x, v.y));
  }
  // Act III on: a charred sign on the square, an ember still glowing in it until it has been read.
  if (stage === "remnants") {
    const put = villageGroup(boxes, 2, v.x, v.y);
    const sg = ruinSign(v), gz = f.heightAt(sg.x, sg.y);
    put(sg.x - 0.8, sg.y - 0.8, gz, sg.x + 0.8, sg.y + 0.8, gz + 12, 46, 38, 34);
    put(sg.x - 5, sg.y - 0.6, gz + 7, sg.x + 5, sg.y + 0.6, gz + 12.5, 70, 58, 50);
    put(sg.x + 2.6, sg.y - 0.7, gz + 11, sg.x + 5, sg.y + 0.7, gz + 12.6, 24, 20, 18);
    if (!v.noteRead) {
      put(sg.x - 1.2, sg.y - 0.8, gz + 9, sg.x + 0.2, sg.y + 0.8, gz + 10.2, 255, 140, 60, false, 1, 0.6, 0.4, 0.09, 0);
    }
  }
  for (const c of v.cottages) {
    const put = villageGroup(boxes, 0, c.x, c.y);
    const sz = cottageSize(c), paint = COTTAGE_PAINT[c.variant % COTTAGE_PAINT.length];
    const door = doorOf(c, v);
    const z = c.z;
    const x0 = c.x - sz.hx, x1 = c.x + sz.hx, y0 = c.y - sz.hy, y1 = c.y + sz.hy;
    /** A box set into the wall with outward normal (nx, ny), `along` from its middle. */
    const onWall = (nx: number, ny: number, along: number, w: number, za: number, zb: number, rgb: readonly number[],
      depth = .7, ek: 0 | 1 | 2 = 0, e0 = 0, e1 = 0, e2 = 0, e3 = 0) => {
      const wx = nx ? c.x + nx * sz.hx : c.x + along, wy = ny ? c.y + ny * sz.hy : c.y + along;
      const hx = nx ? depth : w / 2, hy = ny ? depth : w / 2;
      put(wx - hx, wy - hy, za, wx + hx, wy + hy, zb, rgb[0], rgb[1], rgb[2], false, ek, e0, e1, e2, e3);
    };
    cottageYard(f, c, v, stage, put);
    // Reuse the same joints after the raid. Only the upper course breaks away.
    const standing = stage === "standing";
    const stoneShade = standing ? 122 : stage === "burning" ? 69 : 110;
    const courses = standing ? (c.variant === 4 ? 3 : 2) : 1;
    const sill = z - 1 + courses * 2.7;
    put(x0, y0, z - 1, x1, y1, standing ? z + sz.h : z + 2,
      standing ? 83 : stoneShade - 24, standing ? 50 : stoneShade - 26, standing ? 33 : stoneShade - 29);
    for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const span = nx ? sz.hy : sz.hx;
      const entrance = nx === door.nx && ny === door.ny;
      const opening = c.variant === 3 ? 7 : 4.5;
      // Divide each course into full stones and staggered half stones at the ends.
      const block = (span + 1) * 2 / Math.round((span + 1) / 4);
      for (let row = 0; row < courses; row++) {
        const lo = z - 1 + row * 2.7;
        const edge = span + (nx ? 1 : 0);
        for (let i = 0; ; i++) {
          const start = -edge + (i - (row % 2) * .5) * block;
          if (start >= edge) break;
          let left = Math.max(-edge, start), right = Math.min(edge, start + block);
          if (entrance && row > 0) {
            if (left < -opening) right = Math.min(right, -opening);
            else left = Math.max(left, opening);
          }
          if (right - left < .6) continue;
          const tone = stoneShade + ((i * 17 + row * 11 + c.variant * 7) % 31) - 15;
          onWall(nx, ny, (left + right) / 2, right - left - .25, lo, lo + 2.5,
            [tone - 8, tone, tone + 6], 1 + (tone % 3) * .14);
        }
      }
      if (!standing) continue;
      const [r, g, b] = paint.wall;
      const count = Math.round(span / 2.1), width = span * 2 / count;
      for (let i = 0; i < count; i++) {
        const along = (i + .5) * width - span;
        const shade = ((i * 13 + c.variant * 7) % 27) - 13;
        onWall(nx, ny, along, width - .22, sill, z + sz.h - 1, [r + shade, g + shade, b + shade], .35);
      }
      for (const side of [-1, 1]) {
        const gap = entrance ? opening : 0;
        onWall(nx, ny, side * (span + gap) / 2, span - gap, sill - .3, sill + 1.25, paint.timber);
        if (!entrance) onWall(nx, ny, side * span * .53, 1.6, sill, z + sz.h, paint.timber, .9);
      }
    }
    if (standing) {
      const [tr, tg, tb] = paint.timber;
      // Timber frame: corner posts and a beam under the eaves.
      for (const [px, py] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as const) {
        put(px - 1.25, py - 1.25, sill, px + 1.25, py + 1.25, z + sz.h, tr, tg, tb);
        put(px - 1.5, py - 1.5, sill + 1, px + 1.5, py + 1.5, sill + 2.4, 72, 70, 71);
      }
      put(x0 - 0.4, y0 - 0.4, z + sz.h - 1.6, x1 + 0.4, y1 + 0.4, z + sz.h, tr, tg, tb);
      for (const side of [-1, 1]) {
        const post = c.variant === 3 ? 8 : 5;
        onWall(door.nx, door.ny, side * post, 2, z + 2, z + sz.h, paint.timber);
      }
      // The long sides face the camera even when the entrance is in a gable.
      // A pair of woven sun diamonds frames the centre bay.
      if (c.variant === 3) for (const ny of [-1, 1]) {
        const y = c.y + ny * sz.hy;
        for (const side of [-1, 1]) {
          const x = c.x + side * 20;
          put(x - 5, y - 1, z + 8, x + 5, y + 1, z + 25, 126, 42, 31);
          for (const off of [-6, 6]) put(x + off - 1, y - 1.2, z + 2, x + off + 1, y + 1.2, z + sz.h, tr, tg, tb);
          const front = y + ny * 1.15;
          for (let i = -2; i <= 2; i++) {
            const span = 4 - Math.abs(i) * 1.5;
            put(x - span, front - .2, z + 16 + i * 2, x + span, front + .2, z + 18 + i * 2, 232, 168, 67);
          }
          put(x - 5, front - .2, z + 9, x + 5, front + .2, z + 10, 230, 190, 110);
        }
      }
      // Deep timber thresholds and a pair of steps facing the lane.
      for (let i = 0; i < 2; i++) {
        const x = door.x + door.nx * (2 + i * 3), y = door.y + door.ny * (2 + i * 3);
        const a = door.nx ? 1.5 : 7, b = door.ny ? 1.5 : 7;
        put(x - a, y - b, z - 1, x + a, y + b, z + 2 - i, 116, 81, 50);
      }
      // The door faces the square, with a warm window either side; more windows round the sides.
      onWall(door.nx, door.ny, 0, c.variant === 3 ? 13 : 9, z + 2, z + 19, [84, 56, 36]);
      const doorSpan = door.nx ? sz.hy : sz.hx;
      const windowAt = (nx: number, ny: number, along: number) => {
        onWall(nx, ny, along, 5, z + 9, z + 15, [255, 206, 120], .7, 1, .75, .1, .05, c.id);
        const x = nx ? c.x + nx * (sz.hx + .85) : c.x + along;
        const y = ny ? c.y + ny * (sz.hy + .85) : c.y + along;
        const dx = nx ? .6 : 3.3, dy = ny ? .6 : 3.3;
        for (const h of [8.4, 14.8]) put(x - dx, y - dy, z + h, x + dx, y + dy, z + h + 1, tr, tg, tb);
        put(x - .42, y - .42, z + 9, x + .42, y + .42, z + 15, tr, tg, tb);
      };
      for (const side of [-1, 1]) windowAt(door.nx, door.ny, side * doorSpan * .55);
      windowAt(-door.nx, -door.ny, 0);
      for (const side of [-1, 1]) windowAt(side * door.ny, side * door.nx, 0);
      // A lantern on a post beside the door, lit from dusk.
      {
        const span = door.nx ? sz.hy : sz.hx, out = (door.nx ? sz.hx : sz.hy) + 4, side = (c.id & 1) ? 1 : -1;
        const px = door.nx ? c.x + door.nx * out : c.x + side * span * 0.85;
        const py = door.ny ? c.y + door.ny * out : c.y + side * span * 0.85;
        const pz = f.heightAt(px, py);
        put(px - 0.7, py - 0.7, pz, px + 0.7, py + 0.7, pz + 13, 74, 52, 34);
        const lx = px - door.nx * 2.2, ly = py - door.ny * 2.2;
        put(px - 0.4 - Math.abs(door.nx) * 1.8, py - 0.4 - Math.abs(door.ny) * 1.8, pz + 12.4, px + 0.4 + Math.abs(door.nx) * 0.2, py + 0.4 + Math.abs(door.ny) * 0.2, pz + 13.2, 74, 52, 34);
        put(lx - 1.2, ly - 1.2, pz + 9, lx + 1.2, ly + 1.2, pz + 12, 255, 200, 112, false, 2, 0, c.id);
        put(lx - 1.5, ly - 1.5, pz + 12, lx + 1.5, ly + 1.5, pz + 12.6, 40, 36, 34);
      }
      // A chimney through the roof at one end (its smoke is the sim's).
      const ch = chimneyOf(c);
      put(ch.x - 1.8, ch.y - 1.8, z + sz.h, ch.x + 1.8, ch.y + 1.8, ch.z, 132, 116, 104);
      continue;
    }
    const burning = stage === "burning";
    if (c.variant === 3) {
      // The hall's broken ridge and a strip of the woven wall hanging.
      put(x0, c.y - 2, z + 2, c.x - 5, c.y + 1, z + 5, 55, 39, 31);
      put(x0, c.y - 2, z + 5, x0 + 4, c.y + 1, z + 9, 85, 53, 31);
      put(x0 - 2, c.y - 2, z + 8, x0 + 4, c.y + 1, z + 10, 116, 72, 41);
      put(x0 + 5, y0 + 2, z + 2, x0 + 15, y0 + 9, z + 2.6, 106, 44, 35);
      put(x0 + 8, y0 + 4, z + 2.6, x0 + 12, y0 + 7, z + 3, 172, 112, 52);
    }
    // The walls that are left: posts at the corners and broken runs of wall between, lower once cold.
    const stub = burning ? 1 : 0.5;
    const [wr, wg, wb] = burning ? [58, 46, 40] : [104, 98, 90];
    const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]];
    for (let pi = 0; pi < 4; pi++) {
      const px = corners[pi][0], py = corners[pi][1];
      const h = (7 + ((pi * 5 + c.variant * 3) % 7)) * stub;
      put(px - 1.3, py - 1.3, z + 2, px + 1.3, py + 1.3, z + 2 + h, wr, wg, wb);
    }
    for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const span = nx ? sz.hy : sz.hx;
      for (let k = -2; k <= 2; k++) {
        // A gap where the door was, and here and there where the wall fell.
        if ((nx === door.nx && ny === door.ny && k === 0) || (k * 3 + c.id + nx * 5 + ny * 7) % 4 === 0) continue;
        const h = (2 + ((k + 7 + c.variant) * 3 % 5)) * stub;
        onWall(nx, ny, (k / 2.5) * span, (span / 2.5) * 0.9, z + 2, z + 2 + h, [wr + 8, wg + 6, wb + 4]);
      }
    }
    // Ember patches: flat, flickering glow on the ground beside the beams.
    if (burning) {
      const e = c.embers;
      for (let k = 0; k < 9; k++) {
        const a = k * 2.399 + c.id, r = e.r * (0.25 + ((k * 37) % 10) / 14);
        const ex = e.x + Math.cos(a) * r, ey = e.y + Math.sin(a) * r;
        const gz = f.heightAt(ex, ey);
        put(ex - 1.4, ey - 1.4, gz, ex + 1.4, ey + 1.4, gz + 0.7, 255, 120 + k * 6, 40, false, 1, 0.45, 0.35, 0.13, k * 1.7);
      }
    } else {
      // Grass back between the stones.
      for (let k = 0; k < 6; k++) {
        const a = k * 2.399 + c.id, r = 5 + ((k * 29) % 11);
        const gx = c.x + Math.cos(a) * r, gy = c.y + Math.sin(a) * r;
        const gz = f.heightAt(gx, gy);
        put(gx - 0.8, gy - 0.8, gz, gx + 0.8, gy + 0.8, gz + 2.5 + (k % 3), 96, 150, 70);
      }
    }
    // Fallen beams draw live: their hp and shake change during raids.
    beams.push({ x: c.x, y: c.y, c });
  }
  // Static boxes become one resident mesh: uploaded once, one instance a frame.
  // Only built where a resident-mesh hook exists (native/WebGL record paths);
  // the software rasterizer keeps the per-box fallback.
  let mesh: Mesh3D | null = null;
  if (f.fb.drawResidentMesh) {
    const tris: Tri3D[] = [];
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const eat = (t: Tri3D) => {
      if (t.ax < x0) x0 = t.ax; if (t.bx < x0) x0 = t.bx; if (t.cx < x0) x0 = t.cx;
      if (t.ay < y0) y0 = t.ay; if (t.by < y0) y0 = t.by; if (t.cy < y0) y0 = t.cy;
      if (t.az < z0) z0 = t.az; if (t.bz < z0) z0 = t.bz; if (t.cz < z0) z0 = t.cz;
      if (t.ax > x1) x1 = t.ax; if (t.bx > x1) x1 = t.bx; if (t.cx > x1) x1 = t.cx;
      if (t.ay > y1) y1 = t.ay; if (t.by > y1) y1 = t.by; if (t.cy > y1) y1 = t.cy;
      if (t.az > z1) z1 = t.az; if (t.bz > z1) z1 = t.bz; if (t.cz > z1) z1 = t.cz;
    };
    for (const b of boxes) {
      if (b.ek !== 0) continue;
      boxTris(b, tris);
      if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0; if (b.z0 < z0) z0 = b.z0;
      if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1; if (b.z1 > z1) z1 = b.z1;
    }
    // Standing fence runs bake as the shared decor model, yawed per run
    // (charred in the burning stage).
    for (const r of fenceRuns) {
      const p = fenceRunPlacement(r);
      const before = tris.length;
      fenceModelTris(VILLAGE_FENCE_MESH, p.yaw, p.sc, p.mx, p.my, p.tz, tris, r.char ? 0.7 : 1);
      for (let i = before; i < tris.length; i++) eat(tris[i]);
    }
    if (tris.length) {
      mesh = {
        tris,
        cz: (z0 + z1) / 2,
        rad: Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2) * 0.5,
      };
    }
  }
  const glowBoxes = boxes.filter(b => b.ek !== 0);
  const glowMeshes: (Mesh3D | null)[] = [null, null];
  const glowHasLantern = glowBoxes.some(b => b.ek === 2);
  if (f.fb.drawResidentMesh && glowBoxes.length) {
    const phaseTris: [Tri3D[], Tri3D[]] = [[], []];
    for (let i = 0; i < glowBoxes.length; i++) {
      boxTris(glowBoxes[i], phaseTris[i & 1]);
    }
    glowMeshes[0] = meshFromTris(phaseTris[0]);
    glowMeshes[1] = meshFromTris(phaseTris[1]);
  }
  const timberwork = buildTimberwork(f, v, stage);
  return {
    key: "", boxes, glowBoxes, glowMeshes, glowHasLantern,
    beams, beamMask: -1, beamMesh: null, beamGlowMesh: null,
    fenceRuns, timberwork, burning, mesh,
  };
}

/** The village square's timber pyre: blazing in the Act II cutaway, smoldering through Act II, and charred remnants after. */
function buildVillagePyre(f: CampFrame, x: number, y: number, mode: "blazing" | "smoldering" | "remnants", put: VillagePut): void {
  const z = f.heightAt(x, y);
  if (mode === "blazing") {
    put(x - 1, y - 1, z, x + 1, y + 1, z + 49, 65, 43, 30);
    put(x - 1.7, y - 1.3, z + 46, x + 1.7, y + 1.3, z + 51, 45, 33, 27);
    for (let i = 0; i < 6; i++) {
      const length = 13 - i * 1.6, spread = 8 - i * 1.1, h = z + i * 2.85;
      const width = 1.65 - i * 0.09;
      for (const side of [-1, 1]) {
        const offset = side * spread;
        if (i % 2 === 0) {
          put(x - length, y + offset - width, h, x + length, y + offset + width, h + 2.8, 82 + i * 4, 48 + i * 3, 28);
          put(x + length - 0.3, y + offset - width + 0.2, h + 0.2, x + length + 0.1, y + offset + width - 0.2, h + 2.6, 142, 85, 44);
        } else {
          put(x + offset - width, y - length, h, x + offset + width, y + length, h + 2.8, 93 + i * 4, 54 + i * 3, 29);
          put(x + offset - width + 0.2, y - length - 0.1, h + 0.2, x + offset + width - 0.2, y - length + 0.3, h + 2.6, 147, 87, 44);
        }
      }
    }
    return;
  }

  // Charred ash bed under the pyre.
  const ashR = mode === "smoldering" ? 11 : 9.5;
  put(x - ashR, y - ashR, z - 0.2, x + ashR, y + ashR, z + 0.7, 34, 30, 28);
  // Blackened, broken center stake — taller while smoldering, stump once cold.
  const stakeH = mode === "smoldering" ? 31 : 18;
  put(x - 1, y - 1, z, x + 1, y + 1, z + stakeH, 42, 32, 26);
  put(x - 0.7, y - 0.9, z + stakeH - 2, x + 1.1, y + 0.6, z + stakeH + 2.5, 30, 24, 21);

  // Collapsed charred timber tiers: 4 while smoldering in Act II, 2 as cold bandit remnants from Act III on.
  const layers = mode === "smoldering" ? 4 : 2;
  const [cr, cg, cb] = mode === "smoldering" ? [46, 34, 28] : [64, 56, 50];
  for (let i = 0; i < layers; i++) {
    const length = (mode === "smoldering" ? 11.5 : 9.5) - i * 1.7;
    const spread = (mode === "smoldering" ? 7.2 : 6.0) - i * 1.1;
    const h = z + 0.4 + i * 2.4;
    const width = 1.5 - i * 0.1;
    for (const side of [-1, 1]) {
      const offset = side * spread;
      if (i % 2 === 0) {
        put(x - length, y + offset - width, h, x + length, y + offset + width, h + 2.3, cr + i * 2, cg + i * 2, cb + i * 2);
      } else {
        put(x + offset - width, y - length, h, x + offset + width, y + length, h + 2.3, cr + 4 + i * 2, cg + 3 + i * 2, cb + 2 + i * 2);
      }
    }
  }

  // Flickering ember core while smoldering in Act II.
  if (mode === "smoldering") {
    for (let k = 0; k < 7; k++) {
      const a = k * 2.399, r = 1.8 + (k % 4) * 1.7;
      const ex = x + Math.cos(a) * r, ey = y + Math.sin(a) * r;
      put(ex - 1.3, ey - 1.3, z + 0.6, ex + 1.3, ey + 1.3, z + 1.8 + (k % 2) * 0.8, 255, 115 + k * 8, 38, false, 1, 0.5, 0.35, 0.14, k * 1.9);
    }
  }
}

/**
 * The village's fences, gardens, well, woodpiles, barrels and hay. Fire takes
 * the gardens, the stacked wood and most of the fence in Act II; by Act III
 * only posts, the well's stones and weeds are left.
 */
function buildVillageDressing(f: CampFrame, stage: VillageStage, v: Village, boxes: VillageBox[], fenceRuns: VillageFenceRun[]): void {
  const s = f.sim, d = s.villageDressing;
  if (!d || !v) return;
  const standing = stage === "standing", burning = stage === "burning";
  // Fences: posts and two rails; charred and broken in the ruins, bare posts after.
  const [fr, fg, fbl] = standing ? [140, 98, 56] : burning ? [56, 44, 36] : [104, 96, 84];
  for (let i = 0; i < d.fences.length; i++) {
    const fe = d.fences[i];
    if (standing && fe.outer) continue;
    let byHouse = false;
    for (const c of v.cottages) {
      const dx = fe.ax - c.x, dy = fe.ay - c.y;
      if (dx * dx + dy * dy < 34 * 34) { byHouse = true; break; }
    }
    if (burning && (byHouse || i % 3 === 0)) continue;
    if (stage === "remnants" && (byHouse ? i % 2 === 0 : i % 4 === 0)) continue;
    const za = f.heightAt(fe.ax, fe.ay), zb = f.heightAt(fe.bx, fe.by);
    // Standing and burning fences are the shared decor model (baked per run,
    // or one drawMesh on the software path); remnants keep bare post boxes.
    if (stage !== "remnants") {
      fenceRuns.push({ ax: fe.ax, ay: fe.ay, bx: fe.bx, by: fe.by, za, zb, char: burning });
      continue;
    }
    const put = villageGroup(boxes, 1, fe.ax, fe.ay);
    put(fe.ax - 1.2, fe.ay - 1.2, za, fe.ax + 1.2, fe.ay + 1.2, za + 5, fr, fg, fbl);
  }
  for (const [i, p] of d.paving.entries()) {
    const z = f.heightAt(p.x, p.y);
    const shade = (burning ? 74 : 104) + (i * 17 % 35);
    const put = villageGroup(boxes, 1, p.x, p.y);
    put(p.x - p.hx, p.y - p.hy, z - .9, p.x + p.hx, p.y + p.hy, z + .48, shade + 8, shade + 3, shade - 2);
  }
  // Gardens: tilled rows with crops, ash, then weeds.
  for (const g of d.gardens) {
    const put = villageGroup(boxes, 1, (g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2);
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const u = (r + 0.5) / rows;
      for (let k = 0; k < 6; k++) {
        const w = (k + 0.5) / 6;
        const x = g.alongX ? g.x0 + 2 + (g.x1 - g.x0 - 4) * w : g.x0 + 2 + (g.x1 - g.x0 - 4) * u;
        const y = g.alongX ? g.y0 + 2 + (g.y1 - g.y0 - 4) * u : g.y0 + 2 + (g.y1 - g.y0 - 4) * w;
        const z = f.heightAt(x, y);
        if (standing) {
          const half = ((g.alongX ? g.x1 - g.x0 : g.y1 - g.y0) - 4) / 12;
          const dx = g.alongX ? half : 1.36, dy = g.alongX ? 1.36 : half;
          put(x - dx, y - dy, z - .5, x + dx, y + dy, z + .85, 104, 69, 43);
          const crop = (g.cottage + Math.floor(r / 2)) % 3;
          const tall = 2 + ((r + k * 2) % 3) * .65;
          if (crop === 0) {
            // Golden barley with pale ears.
            put(x - .8, y - .8, z + .8, x + .8, y + .8, z + tall + 2, 164, 151, 56);
            put(x - 1, y - 1, z + tall + 2, x + 1, y + 1, z + tall + 4, 237, 190, 76);
          } else if (crop === 1) {
            put(x - 1.5, y - 1.5, z + .8, x + 1.5, y + 1.5, z + tall, 57, 125, 71);
            put(x - 1, y - 1, z + tall, x + 1, y + 1, z + tall + 1, 155, 196, 88);
          } else {
            put(x - 1, y - 1, z + .8, x + 1, y + 1, z + 2, 179, 60, 68);
            put(x - .65, y - .65, z + 2, x + .65, y + .65, z + tall + 1.6, 97, 153, 53);
          }
        } else if (burning) {
          put(x - 1.8, y - 1.8, z, x + 1.8, y + 1.8, z + 0.6, 40, 34, 30);
        } else if ((r + k) % 2 === 0) {
          put(x - 0.9, y - 0.9, z, x + 0.9, y + 0.9, z + 2.5 + (k % 3), 100, 148, 72);
        }
      }
    }
  }
  for (const p of d.props) {
    const put = villageGroup(boxes, 1, p.x, p.y);
    const z = f.heightAt(p.x, p.y);
    if (p.kind === "well") {
      // A ring of stones, posts and a little roof while the village stands.
      const sh = burning ? 74 : 132;
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        const x = p.x + Math.cos(a) * 4.6, y = p.y + Math.sin(a) * 4.6;
        put(x - 1.6, y - 1.6, z, x + 1.6, y + 1.6, z + 4.5 - (k % 2) * 0.6, sh, sh - 4, sh - 10);
      }
      put(p.x - 3.4, p.y - 3.4, z, p.x + 3.4, p.y + 3.4, z + 1, 30, 46, 64);
      if (stage === "remnants") {
        put(p.x + 3.6, p.y - 1, z + 4, p.x + 5.4, p.y + 1, z + 4.8, 96, 140, 70);
        continue;
      }
      const [pr, pg, pb] = standing ? [120, 84, 50] : [48, 38, 32];
      put(p.x - 5, p.y - 0.9, z, p.x - 3.4, p.y + 0.9, z + (standing ? 13 : 7), pr, pg, pb);
      put(p.x + 3.4, p.y - 0.9, z, p.x + 5, p.y + 0.9, z + (standing ? 13 : 5), pr, pg, pb);
      if (standing) {
        put(p.x - 5, p.y - 0.6, z + 11, p.x + 5, p.y + 0.6, z + 12.2, pr, pg, pb);
      }
      continue;
    }
    if (p.kind === "barrel" && burning) {
      for (const [ox, oy] of [[0, 0], [3, 1.5]]) {
        const x = p.x + ox, y = p.y + oy;
        put(x - 1.5, y - 1.5, z, x + 1.5, y + 1.5, z + 2.4, 44, 36, 30);
      }
    }
    if (p.kind === "hay" && standing) {
      put(p.x - 5, p.y - 4, z, p.x + 5, p.y + 4, z + 4, 214, 182, 92);
      put(p.x - 3.6, p.y - 2.8, z + 4, p.x + 3.6, p.y + 2.8, z + 6.5, 226, 196, 104);
    }
  }
}
