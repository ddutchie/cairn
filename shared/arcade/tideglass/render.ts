/**
 * Tideglass 3D renderer — real perspective 3D mountain traversal via
 * our shared Software 3D Z-buffer rasterizer (`Framebuffer3D`).
 *
 * Renders a chunky low-res 3D world (A Short Hike style) with a shoulder
 * camera (`camera.ts`) looking down the path, the mountain from `mesh.ts`,
 * 3D voxel meshes converted from `models.ts`, distance fog, and crisp 2D HUD
 * overlays.
 */

import { textWidth } from "../pixel/font";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { Framebuffer3D, fbSizeFor, makeCam3D, meshFromModel, screenRay, worldToCam, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { makeModel } from "../pixel/models";
import { hash2 } from "../pixel/terrain";
import { FollowCamera } from "./camera";
import { mountainChunks } from "./mesh";
import {
  BRIDGE_MODEL,
  CHEST_MODEL,
  CRATE_MODEL,
  DOCK_MODEL,
  GEAR_MODEL,
  LIGHTHOUSE_MODEL,
  MILL_MODEL,
  RADIO_MODEL,
  SHARD_MODEL,
  SIGN_MODEL,
  VAULT_MODEL,
  buildTideglassPineMesh,
  buildTideglassRockMesh,
  buildTideglassRubbleMesh,
  buildTideglassSnagMesh,
  flagModel,
  hutModel,
  npcModel,
  wickModel,
} from "./models";
import { CYCLE_FRAMES, GLASS_COUNT, type TideglassPhase, type TideglassSim } from "./sim";
import {
  altZone,
  type AltZone,
  CENTER,
  CHANNEL_REACH,
  CHANNEL_TURNS,
  edgesAt,
  H_SCALE,
  LIGHTHOUSE_POS,
  polarPoint,
  profile,
  SEA_LEVEL,
  spurSpan,
  TAU,
  TURNS,
  WORLD_H,
  WORLD_W,
} from "./terrain";

/** Nothing further than this from the Wick is drawn; the fog has it by then. */
const DRAW_RANGE = 760;
/** Scenery is smaller than a pixel or two beyond this, and past this the ground is drawn coarser. */
const PROP_RANGE = 600;
const DETAIL_RANGE = 330;

const CLOUD_MODEL = makeModel(9, 5, 4, (x, y, z) => {
  const dx = (x - 4) / 4, dy = (y - 2) / 2, dz = (z - 1.5) / 1.8;
  if (dx * dx + dy * dy + dz * dz > 1.05) return null;
  return z >= 2 ? "#ffffff" : z === 1 ? "#e6f2fc" : "#c8dcee";
});

const PHASE_LABEL: Record<TideglassPhase, { label: string; col: string; skyTop: [number, number, number]; skyHor: [number, number, number] }> = {
  calm: { label: "CALM", col: "#a8f4e8", skyTop: [52, 128, 196], skyHor: [176, 224, 240] },
  wind: { label: "WIND", col: "#fff2a0", skyTop: [68, 114, 178], skyHor: [224, 210, 176] },
  squall: { label: "SQUALL", col: "#ff9e44", skyTop: [24, 38, 72], skyHor: [76, 102, 138] },
  ebb: { label: "EBB", col: "#8fb8ff", skyTop: [14, 24, 54], skyHor: [56, 86, 132] },
};

/** Light over the island through the day. */
const PHASE_TINT: Record<TideglassPhase, [number, number, number]> = {
  calm: [1, 1, 1],
  wind: [1.05, 0.97, 0.88],
  squall: [0.6, 0.66, 0.8],
  ebb: [0.72, 0.7, 0.92],
};

const GLASS_MODEL = makeModel(3, 3, 5, (x, y, z) => {
  const r = Math.abs(x - 1) + Math.abs(y - 1);
  if (z === 0 || z === 4) return r === 0 ? "#bff8ff" : null;
  return r <= 1 ? (z === 2 && r === 0 ? "#ffffff" : (x + z) % 2 ? "#6fe0f0" : "#9ff2fa") : null;
});

/** How much of the world the map spans from the summit. */
const MAP_SPAN = 700;
const ZONE_COLOUR: Record<AltZone, string> = { PEAK: "#e6eefc", ALPINE: "#9aa8c4", FOREST: "#58b06c", SHORE: "#e0c88c" };
export class TideglassRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: TideglassSim;
  private fb: Framebuffer3D;
  private lastCam: Cam3D | null = null;
  private readonly follow: FollowCamera;
  /** The middle of the shelf all the way down, for the map. */
  private readonly mapPath: { x: number; y: number; turns: number; zone: AltZone }[];

  /** Standing, and the two halves of a stride. */
  private readonly wickMeshes: Mesh3D[];
  private lastStride = 0;
  private readonly lightMesh: Mesh3D;
  private readonly millMesh: Mesh3D;
  private readonly radioMesh: Mesh3D;
  private readonly dockMesh: Mesh3D;
  private readonly chestMesh: Mesh3D;
  private readonly vaultMesh: Mesh3D;
  private readonly crateMesh: Mesh3D;
  private readonly gearMesh: Mesh3D;
  private readonly shardMesh: Mesh3D;
  private readonly pineMesh: Mesh3D;
  private readonly rockMesh: Mesh3D;
  private readonly signMesh: Mesh3D;
  private readonly bridgeMesh: Mesh3D;
  private readonly cloudMesh: Mesh3D;
  private readonly glassMesh: Mesh3D;
  private readonly huts = new Map<string, Mesh3D>();
  private readonly npcsMap = new Map<string, Mesh3D>();
  private readonly trees: [number, number][];
  /** Broken pines and fallen rock where work is overdue. */
  private readonly snags: [number, number][];
  private readonly rubble: [number, number][];
  /** Where each project's stretch begins: its flag, name and colour. */
  private readonly ground = new Map<number, number>();
  private readonly flags: { x: number; y: number; name: string; accent: string; mesh: Mesh3D }[];
  private readonly snagMesh: Mesh3D;
  private readonly rubbleMesh: Mesh3D;
  private readonly rocks: [number, number][];
  /** Broken rock along the lips: x, y, size. */
  private readonly lipRocks: [number, number, number][];

  constructor(backend: PixelBackend<Img, Frame>, sim: TideglassSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    const island = sim.island;
    this.follow = new FollowCamera(island);
    this.mapPath = Array.from({ length: TURNS * 20 + 1 }, (_, i) => {
      const turns = i / 20;
      return { ...island.spot(turns, 0.5), turns, zone: altZone(profile(turns)) };
    });
    this.fb = this.allocFB(sim.W, sim.H);
    sim.raycast = (sx, sy) => this.pickWorld(sx, sy);

    this.wickMeshes = ([0, 1, 2] as const).map((pose) => {
      const mesh = meshFromModel(wickModel(pose), 1.3, 1.3);
      // Never the half-size stand-in: this is the one thing always looked at.
      mesh.lod = undefined;
      return mesh;
    });
    this.lightMesh = meshFromModel(LIGHTHOUSE_MODEL, 2.2, 2.4);
    this.millMesh = meshFromModel(MILL_MODEL, 2.0, 2.0);
    this.radioMesh = meshFromModel(RADIO_MODEL, 2.0, 2.2);
    this.dockMesh = meshFromModel(DOCK_MODEL, 2.0, 1.8);
    this.chestMesh = meshFromModel(CHEST_MODEL, 1.4, 1.4);
    this.vaultMesh = meshFromModel(VAULT_MODEL, 2.0, 2.0);
    this.crateMesh = meshFromModel(CRATE_MODEL, 1.4, 1.4);
    this.gearMesh = meshFromModel(GEAR_MODEL, 1.3, 1.3);
    this.shardMesh = meshFromModel(SHARD_MODEL, 1.5, 1.6);
    this.pineMesh = buildTideglassPineMesh();
    this.rockMesh = buildTideglassRockMesh();
    this.signMesh = meshFromModel(SIGN_MODEL, 1.4, 1.5);
    this.bridgeMesh = meshFromModel(BRIDGE_MODEL, 2.4, 1.8);
    this.cloudMesh = meshFromModel(CLOUD_MODEL, 5.5, 4.0);
    this.glassMesh = meshFromModel(GLASS_MODEL, 1.3, 1.3);
    this.snagMesh = buildTideglassSnagMesh();
    this.rubbleMesh = buildTideglassRubbleMesh();

    const landmarks = [LIGHTHOUSE_POS, ...Object.values(island.places)];
    /** Firm ground off the trail, away from walls, drops, ribs and places. */
    const clearSpot = (x: number, y: number): boolean => {
      if (island.trailDist(x, y) < 24 || landmarks.some((p) => Math.hypot(x - p.x, y - p.y) < 42)) return false;
      const edges = edgesAt(island.shelfAt(x, y), island.heightAt(x, y));
      return edges.foot > 14 && edges.lip > 14 && ![[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16]].some(([ox, oy]) => island.inSpur(x + ox, y + oy));
    };
    const taken: [number, number][] = [];
    /**
     * Up to `count` things between two points of the path. Each stretch draws
     * from its own numbers, so a change in one project moves nothing elsewhere,
     * and one more of something only adds it.
     */
    const scatter = (from: number, to: number, count: number, salt: number): [number, number][] => {
      const out: [number, number][] = [];
      for (let i = 0; i < count * 10 && out.length < count; i++) {
        const turns = clamp(from + hash2(i, salt, island.seed & 1023) * (to - from), 0.05, 2.8);
        const p = island.spot(turns, 0.08 + hash2(i, salt + 12, island.seed & 1023) * 0.84);
        if (!clearSpot(p.x, p.y) || taken.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < 20)) continue;
        out.push([Math.round(p.x), Math.round(p.y)]);
        taken.push(out[out.length - 1]);
      }
      return out;
    };
    this.trees = [];
    this.rocks = [];
    this.snags = [];
    this.rubble = [];
    island.stretches.forEach((st, k) => {
      // Overdue work first, so it keeps its place however the pines grow.
      const trouble = Math.min(st.overdue, 5);
      this.rubble.push(...scatter(st.from, st.to, trouble, 71 + k * 97));
      this.snags.push(...scatter(st.from, st.to, trouble, 83 + k * 97));
      this.rocks.push(...scatter(st.from, st.to, 5, 37 + k * 97));
      // Notes grow into pines.
      this.trees.push(...scatter(st.from, st.to, 3 + Math.min(st.notes, 8) * 2, 11 + k * 97));
    });
    // One flag where each project's ground begins (a project may hold two stretches).
    this.flags = island.stretches.filter((st, i) => st.name !== island.stretches[i - 1]?.name).map((st) => {
      const turns = st.from + 0.07;
      const p = island.spot(turns, clamp(island.trailAcross(turns) + 0.2, 0.15, 0.88));
      return { ...p, name: st.name, accent: st.accent, mesh: meshFromModel(flagModel(st.accent), 1.8, 1.9) };
    });
    this.lipRocks = [];
    for (let i = 0, phi = 0.4; phi < TURNS * TAU; i++) {
      const outer = this.sim.island.edgeRadius(phi + TAU);
      const j = hash2(i, 5, 43);
      const p = polarPoint(phi, outer - 9);
      const edges = edgesAt(this.sim.island.shelfAt(p.x, p.y), this.sim.island.heightAt(p.x, p.y));
      if (edges.lip < 20 && this.sim.island.trailDist(p.x, p.y) > 18 && !this.sim.island.inSpur(p.x, p.y)) this.lipRocks.push([p.x, p.y, 0.32 + j * 0.28]);
      phi += (64 + j * 50) / outer;
    }
  }

  private allocFB(w: number, h: number): Framebuffer3D {
    const size = fbSizeFor(w, h);
    return new Framebuffer3D(size.w, size.h);
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = this.allocFB(width, height);
  }

  private hutMesh(accent: string): Mesh3D {
    let m = this.huts.get(accent);
    if (!m) {
      m = meshFromModel(hutModel(accent), 2.0, 2.0);
      this.huts.set(accent, m);
    }
    return m;
  }

  private npcMesh(accent: string): Mesh3D {
    let m = this.npcsMap.get(accent);
    if (!m) {
      m = meshFromModel(npcModel(accent), 1.35, 1.45);
      this.npcsMap.set(accent, m);
    }
    return m;
  }

  private buildCam(): Cam3D {
    const s = this.sim;
    const feet = Math.max(this.sim.island.heightAt(s.wick.x, s.wick.y), s.wick.z) * H_SCALE;
    const jx = s.shake > 0 && !s.calm ? (s.rand() * 2 - 1) * s.shake * 1.4 : 0;
    const jz = s.shake > 0 && !s.calm ? (s.rand() * 2 - 1) * s.shake * 0.8 : 0;
    const { eye, target } = this.follow.update(s.wick.x, s.wick.y, feet, s.heading);
    return makeCam3D({ x: eye.x + jx, y: eye.y, z: eye.z + jz }, target, this.fb.w, this.fb.h, 55, 8, 860);
  }

  /** Raycast from full-screen (sx, sy) onto the 3D mountain heightfield. */
  pickWorld(sx: number, sy: number): { x: number; y: number } | null {
    const cam = this.lastCam ?? this.buildCam();
    const rx = (sx / Math.max(1, this.W)) * this.fb.w;
    const ry = (sy / Math.max(1, this.H)) * this.fb.h;
    const ray = screenRay(cam, rx, ry);
    let prevT = 10;
    for (let t = 20; t <= 820; t += 14) {
      const px = ray.origin.x + ray.dir.x * t;
      const py = ray.origin.y + ray.dir.y * t;
      const pz = ray.origin.z + ray.dir.z * t;
      const hz = this.sim.island.heightAt(px, py) * H_SCALE;
      if (pz <= hz) {
        // Binary refine between prevT and t.
        let lo = prevT, hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) * 0.5;
          const mx = ray.origin.x + ray.dir.x * mid;
          const my = ray.origin.y + ray.dir.y * mid;
          const mz = ray.origin.z + ray.dir.z * mid;
          if (mz <= this.sim.island.heightAt(mx, my) * H_SCALE) hi = mid;
          else lo = mid;
        }
        const hitT = (lo + hi) * 0.5;
        return {
          x: clamp(ray.origin.x + ray.dir.x * hitT, 20, WORLD_W - 20),
          y: clamp(ray.origin.y + ray.dir.y * hitT, 20, WORLD_H - 20),
        };
      }
      prevT = t;
    }
    return null;
  }

  /** Project a world point to full-screen 2D (for labels/rings). */
  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number): { x: number; y: number; z: number } | null {
    const c = worldToCam(cam, wx, wy, wz);
    if (c.z < cam.near || c.z > cam.far) return null;
    const inv = cam.focal / c.z;
    const fx = cam.hw + c.x * inv;
    const fy = cam.hh - c.y * inv;
    return {
      x: (fx / this.fb.w) * this.W,
      y: (fy / this.fb.h) * this.H,
      z: c.z,
    };
  }

  private drawTerrain3D(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const [tr, tg, tb] = PHASE_TINT[s.phase];
    const tint = (v: number, k: number): number => Math.min(255, v * k);

    // The mountain: only the chunks in view.
    for (const full of mountainChunks(this.sim.island)) {
      const away = Math.hypot(full.x - s.wick.x, full.y - s.wick.y) - full.rad;
      if (away > DRAW_RANGE || fb.sphereHidden(cam, full.x, full.y, full.z, full.rad)) continue;
      const c = away > DETAIL_RANGE && full.far ? full.far : full;
      const v = c.v;
      for (let i = 0, o = 0; i < c.col.length; i++, o += 9) {
        const col = c.col[i];
        fb.drawTri(cam, v[o], v[o + 1], v[o + 2], v[o + 3], v[o + 4], v[o + 5], v[o + 6], v[o + 7], v[o + 8],
          tint((col >> 16) & 255, tr), tint((col >> 8) & 255, tg), tint(col & 255, tb), true);
      }
    }

    // The sea, drawn after the land so most of what lies under it costs only a depth test.
    const seaZ = 1.2;
    const swell = s.calm ? 0 : s.t * 0.04;
    const step = 80;
    const near = Math.floor((s.wick.x - DRAW_RANGE) / step) * step, top = Math.floor((s.wick.y - DRAW_RANGE) / step) * step;
    for (let y = top; y < s.wick.y + DRAW_RANGE; y += step) {
      for (let x = near; x < s.wick.x + DRAW_RANGE; x += step) {
        // Well inside the mountain there is no sea to see.
        if (Math.hypot(x + step / 2 - CENTER.x, y + step / 2 - CENTER.y) < 500) continue;
        if (fb.sphereHidden(cam, x + step / 2, y + step / 2, seaZ, step * 0.71)) continue;
        const w = Math.sin(swell + x * 0.021 + y * 0.017) * 9;
        const r = clamp((26 + w * 0.5) * tr, 0, 255), g = clamp((92 + w) * tg, 0, 255), b = clamp((128 + w) * tb, 0, 255);
        fb.drawTri(cam, x, y, seaZ, x + step, y, seaZ, x + step, y + step, seaZ, r, g, b, true);
        fb.drawTri(cam, x, y, seaZ, x + step, y + step, seaZ, x, y + step, seaZ, r * 0.95, g * 0.96, b * 0.97, true);
      }
    }

    // Low water bares the sandbar the chest sits on, and stepping stones along the drowned trail.
    if (s.causewayOpen) {
      const R = 30, N = 12;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU, b = ((i + 1) / N) * TAU;
        fb.drawTri(cam, this.sim.island.places.flats.x, this.sim.island.places.flats.y, 2.2, this.sim.island.places.flats.x + Math.cos(a) * R, this.sim.island.places.flats.y + Math.sin(a) * R, 1.4,
          this.sim.island.places.flats.x + Math.cos(b) * R, this.sim.island.places.flats.y + Math.sin(b) * R, 1.4, 186 * tr, 170 * tg, 126 * tb, true);
      }
      for (let i = 0; i + 1 < this.sim.island.trail.length; i++) {
        const a = this.sim.island.trail[i], b = this.sim.island.trail[i + 1];
        if (Math.hypot(a.x - s.wick.x, a.y - s.wick.y) > DRAW_RANGE) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let d = 0; d < len; d += 13) {
          const x = a.x + ((b.x - a.x) * d) / len, y = a.y + ((b.y - a.y) * d) / len;
          if (!this.sim.island.onCauseway(x, y) || this.sim.island.heightAt(x, y) >= SEA_LEVEL * 2) continue;
          const j = hash2(Math.round(x), Math.round(y), 11);
          const r = 5 + j * 2;
          fb.drawBox(cam, x - r, y - r * 0.8, 0, x + r, y + r * 0.8, seaZ + 1.6, 150 * tr, 140 * tg, 120 * tb);
        }
      }
    }

    this.drawStream(cam);
  }

  /** The mill stream: water down from the wall, to the dry outer ledge. */
  private drawStream(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const [tr, tg, tb] = PHASE_TINT[s.phase];
    const phi = CHANNEL_TURNS * TAU;
    const inner = this.sim.island.edgeRadius(phi), width = this.sim.island.edgeRadius(phi + TAU) - inner;
    const half = 12 / (inner + width / 2);
    const corner = (dphi: number, across: number): [number, number, number] => {
      const p = polarPoint(phi + dphi, inner + width * across);
      return [p.x, p.y, this.sim.island.heightAt(p.x, p.y) * H_SCALE + 1.4];
    };
    const SEGS = 6;
    for (let k = 0; k < SEGS; k++) {
      const a0 = (CHANNEL_REACH * k) / SEGS, a1 = (CHANNEL_REACH * (k + 1)) / SEGS;
      const a = corner(-half, a0), b = corner(half, a0), c = corner(half, a1), d = corner(-half, a1);
      // Ripples run outward, from the wall to where it sinks into the rock.
      const w = s.calm ? 0 : Math.sin(s.t * 0.1 - k * 1.3) * 14;
      const r = (44 + w) * tr, g = (118 + w) * tg, bl = (164 + w) * tb;
      fb.drawTri(cam, ...a, ...b, ...c, r, g, bl, true);
      fb.drawTri(cam, ...a, ...c, ...d, r, g, bl, true);
    }
  }

  /**
   * The ground's height at a point, kept: the mountain never changes, props
   * stand still, and each one asks for nine of these a frame.
   */
  private groundZ(x: number, y: number): number {
    const key = Math.round(x * 4) * 8192 + Math.round(y * 4);
    let z = this.ground.get(key);
    if (z === undefined) {
      // Walkers add points as they go, so start over now and then.
      if (this.ground.size > 20000) this.ground.clear();
      z = this.sim.island.heightAt(x, y) * H_SCALE;
      this.ground.set(key, z);
    }
    return z;
  }

  private drawShadow3D(cam: Cam3D, wx: number, wy: number, r: number): void {
    const zc = this.groundZ(wx, wy) + 2.4;
    const N = 8;
    for (let i = 0; i < N; i++) {
      // A shadow hanging over an edge would float in the air, so it stops there.
      const a0 = (i / N) * Math.PI * 2;
      const a1 = ((i + 1) / N) * Math.PI * 2;
      const x0 = wx + Math.cos(a0) * r, y0 = wy + Math.sin(a0) * r;
      const x1 = wx + Math.cos(a1) * r, y1 = wy + Math.sin(a1) * r;
      const z0 = this.groundZ(x0, y0) + 2.4;
      const z1 = this.groundZ(x1, y1) + 2.4;
      if (Math.abs(z0 - zc) > 10 || Math.abs(z1 - zc) > 10) continue;
      this.fb.drawTri(cam, wx, wy, zc, x1, y1, z1, x0, y0, z0, 16, 24, 42, true);
    }
  }

  draw(): Frame {
    const s = this.sim;
    const pl = PHASE_LABEL[s.phase];
    const fb = this.fb;
    fb.fogR = pl.skyHor[0];
    fb.fogG = pl.skyHor[1];
    fb.fogB = pl.skyHor[2];
    fb.clearSky(pl.skyTop[0], pl.skyTop[1], pl.skyTop[2], pl.skyHor[0], pl.skyHor[1], pl.skyHor[2], 0.36);

    const cam = this.buildCam();
    this.lastCam = cam;

    // 1. 3D Mountain terrain + Ocean
    this.drawTerrain3D(cam);

    // 2. 3D Landmarks, trees, rocks, pickups, NPCs, and Wick
    const pt = PHASE_TINT[s.phase];
    const propTint = (pt[0] + pt[1] + pt[2]) / 3;
    // The line from the eye to the Wick, on the ground: whatever stands on it is drawn see-through.
    const sx = s.wick.x - cam.ex, sy = s.wick.y - cam.ey, len2 = sx * sx + sy * sy || 1;
    const drawProp = (x: number, y: number, mesh: Mesh3D, yaw = 0, scale = 1, lift = 0, shadowR = 8, tint = propTint) => {
      if (Math.hypot(x - s.wick.x, y - s.wick.y) > PROP_RANGE) return;
      const gz = this.groundZ(x, y);
      // Out of view, shadow and all.
      if (fb.sphereHidden(cam, x, y, gz + lift + mesh.cz * scale, mesh.rad * scale + shadowR + Math.abs(lift))) return;
      if (shadowR > 0) this.drawShadow3D(cam, x, y, shadowR);
      const t = ((x - cam.ex) * sx + (y - cam.ey) * sy) / len2;
      // Short of the Wick, within the prop's width of the sight line, and tall enough to reach it.
      fb.stipple = t > 0 && t < 0.97 && Math.abs((x - cam.ex) * sy - (y - cam.ey) * sx) / Math.sqrt(len2) < mesh.rad * scale * 0.6 + 7 &&
        gz + lift + mesh.cz * 2 * scale > cam.ez + (s.wick.z * H_SCALE + 10 - cam.ez) * t - 6;
      fb.drawMesh(cam, mesh, x, y, gz + lift, yaw, scale, tint);
      fb.stipple = false;
    };

    drawProp(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, this.lightMesh, 0, 1, 0, 12);
    if (s.lampCrank >= 3 || s.beaconHeld) {
      const lh = this.sim.island.heightAt(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y) * H_SCALE + 44;
      const ba = s.t * 0.03;
      const bx1 = LIGHTHOUSE_POS.x + Math.cos(ba - 0.14) * 140;
      const by1 = LIGHTHOUSE_POS.y + Math.sin(ba - 0.14) * 140;
      const bx2 = LIGHTHOUSE_POS.x + Math.cos(ba + 0.14) * 140;
      const by2 = LIGHTHOUSE_POS.y + Math.sin(ba + 0.14) * 140;
      fb.drawTri(cam, LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, lh, bx1, by1, lh - 18, bx2, by2, lh - 18, 255, 240, 158, true);
    }
    drawProp(this.sim.island.places.mill.x, this.sim.island.places.mill.y, this.millMesh, this.sim.island.pathHeading(this.sim.island.places.mill.x, this.sim.island.places.mill.y), 1, 0, 11);
    if (s.bridgeDown) {
      const b = this.sim.island.spot(CHANNEL_TURNS, this.sim.island.trailAcross(CHANNEL_TURNS));
      drawProp(b.x, b.y, this.bridgeMesh, this.sim.island.pathHeading(b.x, b.y), 1, 1, 0);
    }
    drawProp(this.sim.island.places.radio.x, this.sim.island.places.radio.y, this.radioMesh, 0, 1, 0, 9);
    drawProp(this.sim.island.places.dock.x, this.sim.island.places.dock.y, this.dockMesh, this.sim.island.pathHeading(this.sim.island.places.dock.x, this.sim.island.places.dock.y), 1, 0, 0);
    drawProp(this.sim.island.places.hut.x, this.sim.island.places.hut.y, this.hutMesh(s.islandAccent), this.sim.island.pathHeading(this.sim.island.places.hut.x, this.sim.island.places.hut.y), 1, 0, 11);
    drawProp(this.sim.island.places.vault.x, this.sim.island.places.vault.y, this.vaultMesh, this.sim.island.pathHeading(this.sim.island.places.vault.x, this.sim.island.places.vault.y), 1, 0, 10);
    for (const [x, y, size] of this.lipRocks) drawProp(x, y, this.rockMesh, size * 17, size, 0, 0);
    // A sign and a stone cairn on the open side before each rib.
    for (const spur of this.sim.island.spurs) {
      const open = spur.from === "in" ? 0.9 : 0.1;
      const sign = this.sim.island.spot(spur.turns - 0.05, open);
      drawProp(sign.x, sign.y, this.signMesh, this.sim.island.pathHeading(sign.x, sign.y) - Math.PI / 2, 1, 0, 3);
      const cairn = this.sim.island.spot(spur.turns - 0.025, open);
      drawProp(cairn.x, cairn.y, this.rockMesh, 0.6, 0.5, 0, 4);
      drawProp(cairn.x, cairn.y, this.rockMesh, 1.9, 0.32, 8, 0);
    }
    if (!s.chestOpened) drawProp(this.sim.island.places.chest.x, this.sim.island.places.chest.y, this.chestMesh, 0, 1, s.causewayOpen ? 1.4 : 0, 0);
    const cratePos = s.crateAtDock ? this.sim.island.spot(2.488, 0.5) : this.sim.island.spot(2.93, 0.7);
    drawProp(cratePos.x, cratePos.y, this.crateMesh, 0.2, 1, 0, 6);

    for (const pk of s.pickups) {
      if (pk.taken) continue;
      if (pk.kind === "shard" && !(s.phase === "ebb" && s.causewayOpen)) continue;
      const bob = Math.sin(pk.bob) * 3 + 2;
      if (pk.kind === "glass") {
        // Sea glass glints: brighter on the beat so it catches the eye from a turn away.
        const glint = 1.05 + Math.max(0, Math.sin(pk.bob * 0.7)) * 0.35;
        drawProp(pk.x, pk.y, this.glassMesh, s.t * 0.06, 1, bob + 3, 3, glint);
        continue;
      }
      drawProp(pk.x, pk.y, pk.kind === "gear" ? this.gearMesh : this.shardMesh, s.t * 0.04, 1, bob, 4);
    }

    for (const [px, py] of this.trees) {
      const sway = Math.sin(s.t * 0.03 + px * 0.05) * 0.05;
      drawProp(px, py, this.pineMesh, sway, 1, 0, 7);
    }
    for (const [rx, ry] of this.rocks) {
      drawProp(rx, ry, this.rockMesh, 0, 1, 0, 6);
    }
    for (const [x, y] of this.snags) drawProp(x, y, this.snagMesh, x * 0.7, 1, 0, 5);
    for (const [x, y] of this.rubble) drawProp(x, y, this.rubbleMesh, y * 0.7, 1, 0, 7);
    for (const f of this.flags) drawProp(f.x, f.y, f.mesh, s.island.pathHeading(f.x, f.y) - Math.PI / 2, 1, 0, 4);

    for (const n of s.npcs) {
      if (n.gone) continue;
      drawProp(n.x, n.y, this.npcMesh(n.accent), n.a, 1, 0, 5);
    }

    // Wick + 3D ground shadow + spread oilskin glider wings when soaring
    {
      const gz = this.sim.island.heightAt(s.wick.x, s.wick.y) * H_SCALE;
      const wz = Math.max(gz, s.wick.z * H_SCALE);
      const airH = Math.max(0, wz - gz);
      const shR = clamp(7 - airH * 0.05, 3, 7);
      this.drawShadow3D(cam, s.wick.x, s.wick.y, shR);
      // The stride only plays while the phase is advancing; in the air the legs stay apart.
      const walking = s.wick.walkPhase > this.lastStride + 0.01;
      this.lastStride = s.wick.walkPhase;
      const swing = Math.sin(s.wick.walkPhase);
      const pose = s.wick.air > 0 ? 1 : !walking || Math.abs(swing) < 0.35 ? 0 : swing > 0 ? 1 : 2;
      const bob = walking && s.wick.air === 0 ? Math.abs(swing) * 1.4 : 0;
      fb.drawMesh(cam, this.wickMeshes[pose], s.wick.x, s.wick.y, wz + bob, s.wick.a, 1);
      if (s.wick.gliding) {
        const wingZ = wz + 15;
        const c = Math.cos(s.wick.a), sn = Math.sin(s.wick.a);
        const lx = s.wick.x - c * 14, ly = s.wick.y - sn * 14;
        const rx = s.wick.x + c * 14, ry = s.wick.y + sn * 14;
        const bx = s.wick.x + sn * 8, by = s.wick.y - c * 8;
        fb.drawTri(cam, s.wick.x, s.wick.y, wingZ + 2, lx, ly, wingZ - 1, bx, by, wingZ, 232, 163, 61, true);
        fb.drawTri(cam, s.wick.x, s.wick.y, wingZ + 2, rx, ry, wingZ - 1, bx, by, wingZ, 245, 198, 96, true);
      }
    }

    // 3. Puffy 3D voxel clouds floating far ahead in the sky (never clipping camera)
    if (!s.calm) {
      for (let i = 0; i < 9; i++) {
        const cx = ((i * 230 + s.t * 0.22) % (WORLD_W + 320)) - 160;
        const cy = (i * 331 + 120) % WORLD_H;
        // Only well off, so a cloud never fills the view.
        const d = Math.hypot(cx - s.wick.x, cy - s.wick.y);
        if (d < 260 || d > DRAW_RANGE) continue;
        fb.drawMesh(cam, this.cloudMesh, cx, cy, 310 + (i % 3) * 20, 0, 1);
      }
    }

    // Blit chunky 3D framebuffer scaled nearest-neighbor to full canvas
    const img = this.makeImage(fb.w, fb.h, fb.rgba);
    this.imageRect(img, 0, 0, fb.w, fb.h, 0, 0, this.W, this.H);

    // 4. Crisp 2D projected overlays (NPC names, speech, pops, rain)
    for (const n of s.npcs) {
      if (n.gone) continue;
      const sp = this.toScreen2D(cam, n.x, n.y, this.sim.island.heightAt(n.x, n.y) * H_SCALE + 20);
      if (!sp) continue;
      this.textC(n.name, sp.x, sp.y - 6, n.accent);
      if (n.sayTimer > 0) {
        const msg = n.say.slice(0, 30);
        const wpx = textWidth(msg, 1) + 8;
        this.rect(sp.x - wpx / 2, sp.y - 20, wpx, 11, INK, 0.85);
        this.text(msg, sp.x - wpx / 2 + 4, sp.y - 17, "#ffffff");
      }
    }
    // A project's name flies over its flag as the Wick comes up to it.
    for (const f of this.flags) {
      if (!f.name || Math.hypot(f.x - s.wick.x, f.y - s.wick.y) > 230) continue;
      const sp = this.toScreen2D(cam, f.x, f.y, s.island.heightAt(f.x, f.y) * H_SCALE + 36);
      if (sp) this.textC(PixelPainter.clip(f.name, 18), sp.x, sp.y - 6, f.accent);
    }
    for (const p of s.pops) {
      if (!p.text || (p.life < 20 && (p.life & 2))) continue;
      const sp = this.toScreen2D(cam, p.x, p.y, this.sim.island.heightAt(p.x, p.y) * H_SCALE + 16);
      if (sp) this.textC(p.text.slice(0, 26), sp.x, sp.y, p.color);
    }
    if (s.phase === "squall" && !s.calm) {
      for (let i = 0; i < 28; i++) {
        const x = ((i * 67 + s.t * 3) % (this.W + 20)) - 10;
        const y = ((i * 41 + s.t * 7) % (this.H + 20)) - 10;
        this.line(x, y, x - 3, y + 7, "#8fb8ff", 0.45);
      }
    }

    if (s.flash > 0 && !s.calm) {
      this.rect(0, 0, this.W, this.H, "#ffffff", clamp(s.flash / 8, 0, 0.55));
    }

    this.drawHud(cam);
    if (s.bannerTimer > 0 && s.state === "play") {
      const f = hudFrame(s.hud, this.W, this.H);
      const by = f.top.y + 44;
      this.band(by - 2, 13, 0.55);
      this.textC(s.bannerText.slice(0, 40), f.content.cx, by + 2, s.bannerColor);
    }
    if (s.state === "title") this.drawTitle();
    else if (s.showLog) this.drawLog();
    else if (s.showMap) this.drawMap();
    else if (s.nearby) this.drawAct();
    if (s.showWin) this.drawWin();

    return this.snapshot();
  }

  private drawHud(cam: Cam3D): void {
    const s = this.sim;
    if (s.state !== "play") return;
    const f = hudFrame(s.hud, this.W, this.H);
    const pl = PHASE_LABEL[s.phase];
    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;

    this.band(0, ty + 31, 0.62);
    this.text(this.clock(), lx, ty, "#ffffff");
    this.text(pl.label, lx + 24, ty, pl.col);
    const lb = s.logButtonRect();
    this.rect(lb.x, lb.y, lb.w, lb.h, s.showLog ? "#fff2a0" : INK, s.showLog ? 1 : 0.85);
    this.strokeRect(lb.x, lb.y, lb.w, lb.h, "#fff2a0", 0.7);
    this.textC(`LOG ${s.secrets.size}/5`, lb.x + lb.w / 2, lb.y + 3, s.showLog ? INK : "#fff2a0", 1, null);

    const sh = `SH ${s.shards}/3`;
    this.text(sh, lb.x - textWidth(sh) - 6, ty + 1, "#a8f4e8");

    const gl = `GLASS ${s.glass}/${GLASS_COUNT}`;
    this.text(gl, lx, ty + 9, "#8ff0ff");
    const sc = String(s.score).padStart(5, "0");
    this.text(sc, rx - textWidth(sc), ty + 9, "#fff2a0");
    const beat = s.nextBeat();
    if (beat) {
      const room = Math.floor((rx - textWidth(sc) - 6 - (lx + textWidth(gl) + 6)) / 4);
      const msg = PixelPainter.clip(`${beat.label} ${beat.at}`, room);
      this.textC(msg, (lx + textWidth(gl) + rx - textWidth(sc)) / 2, ty + 9, "#c7e4ff");
    }

    const frac = Math.min(s.cycleTick / CYCLE_FRAMES, 1);
    this.rect(lx, ty + 17, rx - lx, 2, INK);
    this.rect(lx, ty + 17, Math.round((rx - lx) * frac), 2, pl.col);

    this.drawCompass(cam, lx, rx, ty + 22);

    const mb = s.mapButtonRect();
    this.rect(mb.x, mb.y, mb.w, mb.h, s.showMap ? "#fff2a0" : INK, s.showMap ? 1 : 0.7);
    this.strokeRect(mb.x, mb.y, mb.w, mb.h, "#c7e4ff", 0.6);
    this.textC("MAP", mb.x + mb.w / 2, mb.y + 3, s.showMap ? INK : "#c7e4ff", 1, null);

    // Oilskin: how much glide is left, shown while it matters.
    const max = s.glideMax;
    if (s.wick.gliding || s.wick.glide < max) {
      const w = 44, x0 = Math.round(f.content.cx - w / 2), y0 = f.bottom.y - (s.nearby ? 32 : 10);
      const k = s.wick.glide / max;
      this.rect(x0 - 1, y0 - 1, w + 2, 4, INK, 0.8);
      this.rect(x0, y0, Math.round(w * k), 2, k < 0.25 ? "#ff9e44" : "#e8a33d");
    }

    if (s.inputMode === "touch") {
      const hb = s.hopButtonRect();
      const held = s.wick.gliding;
      this.circle(hb.x + hb.w / 2, hb.y + hb.h / 2, hb.w / 2, INK, held ? 0.9 : 0.6);
      this.circle(hb.x + hb.w / 2, hb.y + hb.h / 2, hb.w / 2, held ? "#e8a33d" : "#a8f4e8", 0.85, true);
      this.textC(held ? "GLIDE" : "HOP", hb.x + hb.w / 2, hb.y + hb.h / 2 - 2, held ? "#e8a33d" : "#ffffff", 1, null);
    }

    if (s.t < 300 && !s.nearby && ((s.t >> 5) & 1)) {
      const hint = s.inputMode === "pointer" ? "WASD MOVE · SPACE GLIDE · M MAP · L LOG" : "TAP TO WALK · HOLD HOP TO GLIDE";
      this.textC(hint, f.content.cx, f.bottom.y - 20, "#c7e4ff");
    }
  }

  /**
   * A strip of known places by bearing from where the camera looks: hot ones
   * (their moment is now) glow and carry a label; off-strip ones pin to the
   * edge with an arrow.
   */
  private drawCompass(cam: Cam3D, lx: number, rx: number, y: number): void {
    const s = this.sim;
    const mid = (lx + rx) / 2, half = (rx - lx) / 2 - 6;
    this.rect(lx, y + 3, rx - lx, 1, "#c7e4ff", 0.35);
    this.rect(Math.round(mid), y + 1, 1, 5, "#c7e4ff", 0.6);
    const leads = s.leads().sort((a, b) => Number(a.hot) - Number(b.hot));
    for (const l of leads) {
      // Bearing in the camera's ground plane: positive is to the right of the view.
      const dx = l.x - s.wick.x, dy = l.y - s.wick.y;
      const a = Math.atan2(dx * cam.rx + dy * cam.ry, dx * cam.fx + dy * cam.fy);
      const k = a / (Math.PI / 2);
      const edge = Math.abs(k) > 1;
      const px = Math.round(mid + clamp(k, -1, 1) * half);
      const near = Math.hypot(l.x - s.wick.x, l.y - s.wick.y) < 40;
      const col = l.hot ? "#fff2a0" : near ? "#8dff9a" : "#a8b8d0";
      const pulse = l.hot && !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
      if (edge) {
        this.text(k < 0 ? "<" : ">", px - 1, y, col);
      } else {
        this.rect(px - 1 - pulse, y + 1 - pulse, 3 + pulse * 2, 5 + pulse * 2, col);
        this.px(px, y + 3, INK);
      }
      if (l.hot || (!edge && Math.abs(k) < 0.15)) {
        const lbx = clamp(px, lx + textWidth(l.label) / 2, rx - textWidth(l.label) / 2);
        this.textC(l.label, lbx, y + 8, col);
      }
    }
  }

  private clock(): string {
    const cyc = this.sim.cycleTick % CYCLE_FRAMES;
    const sec = Math.floor(cyc / 60);
    return `${(sec / 60) | 0}:${String(sec % 60).padStart(2, "0")}`;
  }

  private drawAct(): void {
    const s = this.sim;
    if (!s.nearby || s.reading || s.state !== "play") return;
    const r = s.actButtonRect();
    this.rect(r.x, r.y, r.w, r.h, INK, 0.88);
    this.strokeRect(r.x, r.y, r.w, r.h, s.nearby.urgent ? "#fff2a0" : "#2ec4b6");
    const label = PixelPainter.clip(s.nearby.prompt, Math.floor((r.w - 10) / 4));
    const msg = s.inputMode === "pointer" ? `${label} (E)` : label;
    this.textC(PixelPainter.clip(msg, Math.floor((r.w - 6) / 4)), r.x + r.w / 2, r.y + 4, "#ffffff");
    this.textC(s.inputMode === "pointer" ? "PRESS SPACE OR E" : "TAP HERE", r.x + r.w / 2, r.y + 12, s.nearby.urgent ? "#fff2a0" : "#a8f4e8", 1, null);
  }

  private drawTitle(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const top = Math.max(44, s.hud.top + 28);
    this.band(top, 70, 0.58);
    this.textC("ONE MOUNTAIN, ONE DAY", cx, top + 6, "#c7e4ff");
    this.textC("TIDEGLASS", cx, top + 18, "#fff2a0", 3);
    this.textC(s.inputMode === "pointer" ? "SUMMIT TO SHORE · HOLD SPACE TO GLIDE" : "SUMMIT TO SHORE · HOLD HOP TO GLIDE", cx, top + 44, "#e6eefc");
    this.textC("SEA GLASS BY THE DROPS · FIVE SECRETS", cx, top + 54, "#a8f4e8");

    const bot = this.H - s.hud.bottom - 70;
    this.band(bot, 46, 0.58);
    this.textC("NO GRIND · NO RESET · ONE DESCENT", cx, bot + 6, "#ff9e44");
    this.textC("DISCOVER WHAT EACH ISLANDER KNOWS", cx, bot + 16, "#fff2a0");
    if ((s.t >> 5) & 1) {
      this.textC(s.inputMode === "pointer" ? "CLICK OR SPACE TO DESCEND" : "TAP TO DESCEND", cx, bot + 30, "#ffffff");
    }
    this.textC(`BEST ${s.best}`, cx, this.H - s.hud.bottom - 16, "#c7d0e6");
  }

  private drawWin(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const w = Math.min(210, f.content.rx - f.content.lx - 16);
    const h = 92;
    const x = Math.round((f.content.lx + f.content.rx - w) / 2);
    const y = Math.round((f.top.y + f.bottom.y - h) / 2);
    this.rect(x - 2, y - 2, w + 4, h + 4, INK, 0.92);
    this.strokeRect(x - 2, y - 2, w + 4, h + 4, "#fff2a0");
    this.textC("DESCENT COMPLETE", f.content.cx, y + 8, "#fff2a0", 2);
    this.textC(`SCORE ${s.score} · BEST ${s.best}`, f.content.cx, y + 30, "#a8f4e8");
    this.textC(`${s.secrets.size}/5 SECRETS · KEEP WANDERING`, f.content.cx, y + 42, "#8fb8ff");
    if ((s.t >> 5) & 1) this.textC(s.inputMode === "pointer" ? "CLICK OR SPACE TO CONTINUE" : "TAP TO CONTINUE", f.content.cx, y + 58, "#ffffff");
  }

  /**
   * The mountain from above, north up: the path winding out and down from the
   * lighthouse, coloured as far as the Wick has been, its ribs, the places
   * known, and the Wick.
   */
  private drawMap(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    this.rect(0, 0, this.W, this.H, INK, 0.88);
    const top = f.top.y + 38;
    const R = Math.floor(Math.max(30, Math.min((f.content.rx - f.content.lx) / 2 - 6, (f.bottom.y - top - 62) / 2)));
    const cy = top + 14 + R;
    const k = R / MAP_SPAN;
    const at = (p: { x: number; y: number }): [number, number] => [cx + (p.x - CENTER.x) * k, cy + (p.y - CENTER.y) * k];
    this.textC("THE MOUNTAIN", cx, top, "#fff2a0");
    for (let i = 0; i + 1 < this.mapPath.length; i++) {
      const a = this.mapPath[i], b = this.mapPath[i + 1];
      const [x0, y0] = at(a), [x1, y1] = at(b);
      const col = a.turns < s.walked ? ZONE_COLOUR[a.zone] : "#4a5670";
      this.line(x0, y0, x1, y1, col);
      this.line(x0 + 0.8, y0 + 0.8, x1 + 0.8, y1 + 0.8, col);
    }
    // Ribs, drawn from the side they reach out from, so the way round shows.
    for (const spur of this.sim.island.spurs) {
      if (spur.turns > s.walked + 0.3) continue;
      const [lo, hi] = spurSpan(spur);
      this.line(...at(this.sim.island.spot(spur.turns, lo)), ...at(this.sim.island.spot(spur.turns, hi)), "#c9906a");
    }
    for (const f of this.flags) {
      const [x, y] = at(f);
      this.rect(Math.round(x), Math.round(y) - 4, 1, 5, "#c7e4ff");
      this.rect(Math.round(x) + 1, Math.round(y) - 4, 3, 2, f.accent);
    }
    for (const l of s.leads()) {
      const [x, y] = at(l);
      const col = l.hot ? "#fff2a0" : "#8dff9a";
      const big = l.hot && !s.calm && (s.t >> 4) & 1 ? 1 : 0;
      this.rect(Math.round(x) - 1 - big, Math.round(y) - 1 - big, 3 + big * 2, 3 + big * 2, col);
      const w = textWidth(l.label);
      this.text(l.label, Math.round(clamp(x - w / 2, f.content.lx, f.content.rx - w)), Math.round(y) + 4, col);
    }
    const [wx, wy] = at(s.wick);
    const beat = !s.calm && (s.t >> 4) & 1 ? 1 : 0;
    this.circle(wx, wy, 3.5 + beat, "#ffffff");
    this.circle(wx, wy, 2.2 + beat, "#e8332a");
    const zone = altZone(this.sim.island.heightAt(s.wick.x, s.wick.y));
    const stretch = s.island.stretchAt(Math.max(0, s.island.shelfAt(s.wick.x, s.wick.y).phi / TAU));
    this.textC(`YOU ARE IN THE ${zone === "PEAK" ? "PEAKS" : zone}`, cx, cy + R + 8, ZONE_COLOUR[zone]);
    if (stretch.name) {
      // The loaders hand over at most twelve open tasks a project.
      const state = stretch.open === 0 ? "ALL CLEAR" : `${stretch.open}${stretch.open >= 12 ? "+" : ""} OPEN${stretch.overdue ? ` · ${stretch.overdue} OVERDUE` : ""}`;
      this.textC(PixelPainter.clip(`${stretch.name}: ${state}`, Math.floor((f.content.rx - f.content.lx) / 4)), cx, cy + R + 18, stretch.accent);
    }
    if ((s.t >> 5) & 1) this.textC(s.inputMode === "pointer" ? "CLICK OR M TO CLOSE" : "TAP TO CLOSE", cx, cy + R + 30, "#ffffff");
  }

  private drawLog(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const x = f.content.lx + 6, y = f.top.y + 22, w = f.content.rx - f.content.lx - 12, h = Math.min(220, f.bottom.y - f.top.y - 60);
    this.rect(x - 3, y - 14, w + 6, h + 30, INK, 0.92);
    this.text("BRASS NOTEBOOK", x, y - 10, "#fff2a0");
    this.text(`L${s.loop} ${this.clock()} · ${s.secrets.size}/5 SECRETS`, x, y, "#8fb8ff");
    // The secrets (and their clues, the vault's among them) get their room first; recent notes fill what's left.
    const secrets = s.getSecretList();
    const secretsH = secrets.reduce((a, g) => a + (g.unlocked ? 11 : 21), 0);
    const fit = Math.max(0, Math.min(11, Math.floor((h - secretsH - 16) / 11)));
    const rows = fit ? s.notes.slice(-fit) : [];
    rows.forEach((n, i) => {
      const mm = `${Math.floor((n.f * 720) / 60)}:${String(Math.floor(n.f * 720) % 60).padStart(2, "0")}`;
      this.text(`L${n.loop} ${mm} ${n.text.slice(0, 30)}`, x, y + 12 + i * 11, "#c7e4ff");
    });
    let sy = y + 12 + rows.length * 11 + 4;
    for (const g of secrets) {
      this.text(`${g.unlocked ? "*" : "-"} ${g.title}`, x, sy, g.unlocked ? "#8dff9a" : "#5b6b82");
      if (!g.unlocked) this.text(g.clue.slice(0, 34), x + 8, sy + 9, "#3d4a63");
      sy += g.unlocked ? 11 : 21;
      if (sy > y + h) break;
    }
  }
}
