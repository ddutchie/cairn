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
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { PostFx, type PostGrade } from "../pixel/post";
import { FootprintTrail, type FootprintKind } from "../pixel/trails";
import { GroundFog, WakeField, type WakeClearing } from "../pixel/wake";
import { VoxelParticles, drawVoxelPlume, type RGB } from "../pixel/voxels";
import { WeatherFx, type WeatherLight } from "../pixel/weather";
import { bannerMesh } from "../pixel/lowpoly";
import { propMesh } from "../pixel/props";
import { getFlora } from "../pixel/flora";
import { projectToScreen, sightlineOccluded } from "../pixel/camera3d";
import { buildRig, drawRig, HUMANOID_PARTS, HUMANOID_SLOTS, humanoidPose, type RigKit, posePart } from "../pixel/rig";
import { FxTicker } from "../pixel/scene3d";
import { Framebuffer3D, ensureFB, makeCam3D, meshFromModel, raycastHeightfield, worldToScreen, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { makeModel } from "../pixel/models";
import { hash2, mulberry32 } from "../pixel/terrain";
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
import { CYCLE_FRAMES, GLASS_COUNT, GLASS_PER_TIER, loopClock, type TideglassPhase, type TideglassSim } from "./sim";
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
const PROP_RANGE2 = PROP_RANGE * PROP_RANGE;
const DETAIL_RANGE = 330;
const DETAIL_RANGE2 = DETAIL_RANGE * DETAIL_RANGE;
const SHAD_COS = new Float64Array(8);
const SHAD_SIN = new Float64Array(8);
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * TAU;
  SHAD_COS[i] = Math.cos(a);
  SHAD_SIN[i] = Math.sin(a);
}
const SHAD_X = new Float64Array(8);
const SHAD_Y = new Float64Array(8);
const SHAD_Z = new Float64Array(8);
/** Tree wind by phase (sway units, like A Little Fire's `treeWind`). */
const TG_WIND: Record<TideglassPhase, number> = { calm: -0.6, wind: -1.8, squall: -3, ebb: -1 };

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

/** Colour grade per phase (realism slice 17b): bright calm, golden wind, steely squall, violet ebb. */
const TG_GRADE: Record<TideglassPhase, PostGrade> = {
  calm: { lift: [0, 0.005, 0.01], gamma: [1, 1, 1], gain: [1, 1, 1.02], sat: 1.06, filmic: 0.45 },
  wind: { lift: [0.01, 0.005, 0], gamma: [1.03, 1, 0.97], gain: [1.04, 1.01, 0.96], sat: 1.1, filmic: 0.6 },
  squall: { lift: [0.01, 0.02, 0.04], gamma: [0.92, 0.95, 1], gain: [0.96, 0.99, 1.04], sat: 0.8, filmic: 0.7 },
  ebb: { lift: [0.02, 0.01, 0.05], gamma: [0.95, 0.93, 1], gain: [1, 0.97, 1.05], sat: 0.9, filmic: 0.75 },
};

/** Sea mist opacity per phase: rolls in with the squall and lingers through the ebb. */
const TG_MIST: Record<TideglassPhase, number> = { calm: 0.1, wind: 0.14, squall: 0.38, ebb: 0.3 };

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
  private readonly post = new PostFx(4);
  private readonly rain = new WeatherFx(110, 5);
  private readonly wake = new WakeField(16);
  private readonly fog = new GroundFog(22, 13);
  private readonly clearings: WakeClearing[] = [];
  private readonly bendOut = { bx: 0, by: 0, bz: 0 };
  private readonly prints = new FootprintTrail(56);
  private readonly vfx = new VoxelParticles(32, 23);
  private readonly wxLights: WeatherLight[] = [];
  private readonly rainTick = new FxTicker();
  private readonly wakeTick = new FxTicker();
  private prevAir = 0;
  private prevTaken = -1;
  /** Cached static mountain terrain VBO records (rebuilt only when Wick crosses a 40-unit cell or phase changes). */
  private readonly fx = mulberry32(71);
  private staticMountainRecs: import("../pixel/raster3d").PortTri[] = [];
  private staticMountainPool: import("../pixel/raster3d").PortTri[] = [];
  private staticMountainKey = "";
  private staticMountainVer = 0;
  private lastCam: Cam3D | null = null;
  private readonly follow: FollowCamera;
  /** The middle of the shelf all the way down, for the map. */
  private readonly mapPath: { x: number; y: number; turns: number; zone: AltZone }[];

  /** Poseable explorer rig (legs, coat/pack torso, arms, sou'wester head). */
  private readonly wickRig: RigKit;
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
  /** Per tree: species mesh (by altitude) and scale; set dressing (grass on the shore, cairns up high). */
  private treeLook: { mesh: Mesh3D; scale: number; yaw: number; z: number }[] = [];
  private dressing: { x: number; y: number; z: number; mesh: Mesh3D; yaw: number; scale: number; tuft: boolean }[] = [];
  private readonly rockMesh: Mesh3D;
  private readonly signMesh: Mesh3D;
  private readonly bridgeMesh: Mesh3D;
  private readonly cloudMesh: Mesh3D;
  private readonly glassMesh: Mesh3D;
  private readonly huts = new Map<string, Mesh3D>();
  private readonly npcRigs = new Map<string, RigKit>();
  private readonly trees: [number, number][];
  /** Broken pines and fallen rock where work is overdue. */
  private readonly snags: [number, number, number][];
  private readonly rubble: [number, number, number][];
  /** Where each project's stretch begins: its flag, name and colour. */
  private readonly ground = new Map<number, number>();
  private readonly flags: { x: number; y: number; z: number; yaw: number; name: string; accent: string; mesh: Mesh3D }[];
  private readonly snagMesh: Mesh3D;
  private readonly rubbleMesh: Mesh3D;
  private readonly rocks: [number, number, number][];
  /** Broken rock along the lips: x, y, size, z. */
  private readonly lipRocks: [number, number, number, number][];

  constructor(backend: PixelBackend<Img, Frame>, sim: TideglassSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    const island = sim.island;
    this.follow = new FollowCamera(island);
    this.mapPath = Array.from({ length: TURNS * 20 + 1 }, (_, i) => {
      const turns = i / 20;
      return { ...island.spot(turns, 0.5), turns, zone: altZone(profile(turns)) };
    });
    this.fb = ensureFB(null, sim.W, sim.H, 56_000);
    this.fb.enableGlow(true);
    this.fb.dither = 1;
    sim.raycast = (sx, sy) => this.pickWorld(sx, sy);

    this.wickRig = buildRig(wickModel(0), HUMANOID_PARTS, (x, y, z) => {
      if (z < 5) return x < 6 ? 1 : 2;
      if (z >= 12) return 3;
      if (Math.abs(x - 6) >= 4 && y <= 6 && z >= 5 && z <= 10) return x < 6 ? 4 : 5;
      return 0;
    }, 1.3, false);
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
    const rawRocks: [number, number][] = [];
    const rawSnags: [number, number][] = [];
    const rawRubble: [number, number][] = [];
    island.stretches.forEach((st, k) => {
      // Overdue work first, so it keeps its place however the pines grow.
      const trouble = Math.min(st.overdue, 5);
      rawRubble.push(...scatter(st.from, st.to, trouble, 71 + k * 97));
      rawSnags.push(...scatter(st.from, st.to, trouble, 83 + k * 97));
      rawRocks.push(...scatter(st.from, st.to, 5, 37 + k * 97));
      // Notes grow into pines.
      this.trees.push(...scatter(st.from, st.to, 3 + Math.min(st.notes, 8) * 2, 11 + k * 97));
    });
    this.rocks = rawRocks.map(([x, y]) => [x, y, this.groundZ(x, y)]);
    this.snags = rawSnags.map(([x, y]) => [x, y, this.groundZ(x, y)]);
    this.rubble = rawRubble.map(([x, y]) => [x, y, this.groundZ(x, y)]);
    // Trees by altitude (slice 19 flora, baked shade since Tideglass has no
    // light rig): tiered pines up high, broadleaf mixed in through the forest
    // belt, willows trailing along the shore.
    const flora = getFlora(true);
    this.treeLook = this.trees.map(([x, y], i) => {
      const hgt = island.heightAt(x, y), zone = altZone(hgt), z = hgt * H_SCALE, h = hash2(x, y, 19), v = Math.floor(hash2(x, y, 23) * 4);
      if (zone === "SHORE") return { mesh: flora.willow[v % 3], scale: 0.62, yaw: h * TAU, z };
      if (zone === "FOREST" && h < 0.45) return { mesh: flora.broadleaf[v], scale: 0.7, yaw: i, z };
      return { mesh: flora.pine[v], scale: 0.56 + hash2(x, y, 29) * 0.12, yaw: h * TAU, z };
    });
    // Set dressing: dune grass on the shore and forest floor, a few stone
    // cairns marking the high trail. Small and render-only; kept off the trail.
    this.dressing = [];
    for (let i = 0; i < 900 && this.dressing.length < 160; i++) {
      const turns = 0.05 + hash2(i, 401, island.seed & 1023) * 2.75;
      const p = island.spot(turns, 0.06 + hash2(i, 402, island.seed & 1023) * 0.88);
      if (island.trailDist(p.x, p.y) < 14 || landmarks.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 30)) continue;
      const hgt = island.heightAt(p.x, p.y);
      const zone = altZone(hgt);
      const high = zone === "ALPINE" || zone === "PEAK";
      if (high && hash2(i, 403, 7) > 0.12) continue;
      const kind = high ? "cairn" : "tuft";
      this.dressing.push({ x: p.x, y: p.y, z: hgt * H_SCALE, mesh: propMesh(kind, i & 3, true), yaw: hash2(i, 404, 7) * TAU, scale: high ? 1.6 : 1.1 + hash2(i, 405, 7) * 0.5, tuft: !high });
    }

    // One flag where each project's ground begins (a project may hold two stretches).
    this.flags = island.stretches.filter((st, i) => st.name !== island.stretches[i - 1]?.name).map((st) => {
      const turns = st.from + 0.07;
      const p = island.spot(turns, clamp(island.trailAcross(turns) + 0.2, 0.15, 0.88));
      return { ...p, z: this.groundZ(p.x, p.y), yaw: island.pathHeading(p.x, p.y) - Math.PI / 2, name: st.name, accent: st.accent, mesh: meshFromModel(flagModel(st.accent), 1.8, 1.9) };
    });
    this.lipRocks = [];
    for (let i = 0, phi = 0.4; phi < TURNS * TAU; i++) {
      const outer = this.sim.island.edgeRadius(phi + TAU);
      const j = hash2(i, 5, 43);
      const p = polarPoint(phi, outer - 9);
      const edges = edgesAt(this.sim.island.shelfAt(p.x, p.y), this.sim.island.heightAt(p.x, p.y));
      if (edges.lip < 20 && this.sim.island.trailDist(p.x, p.y) > 18 && !this.sim.island.inSpur(p.x, p.y)) this.lipRocks.push([p.x, p.y, 0.32 + j * 0.28, this.groundZ(p.x, p.y)]);
      phi += (64 + j * 50) / outer;
    }
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height, 56_000);
  }

  private hutMesh(accent: string): Mesh3D {
    let m = this.huts.get(accent);
    if (!m) {
      m = meshFromModel(hutModel(accent), 2.0, 2.0);
      this.huts.set(accent, m);
    }
    return m;
  }

  private npcRig(accent: string): RigKit {
    let kit = this.npcRigs.get(accent);
    if (!kit) {
      kit = buildRig(npcModel(accent), HUMANOID_PARTS, (x, _y, z) => {
        if (z < 2) return x < 3 ? 1 : 2;
        if (z >= 6) return 3;
        if (Math.abs(x - 3) >= 2) return x < 3 ? 4 : 5;
        return 0;
      }, 1.35, false);
      this.npcRigs.set(accent, kit);
    }
    return kit;
  }

  private buildCam(alpha = 0): Cam3D {
    const s = this.sim;
    const sub = !s.calm && s.state === "play" ? alpha : 0;
    const wx = s.wick.x + s.wick.vx * sub;
    const wy = s.wick.y + s.wick.vy * sub;
    const feet = Math.max(this.sim.island.heightAt(wx, wy), s.wick.z + s.wick.vz * sub) * H_SCALE;
    const jx = s.shake > 0 && !s.calm ? (this.fx() * 2 - 1) * s.shake * 1.4 : 0;
    const jz = s.shake > 0 && !s.calm ? (this.fx() * 2 - 1) * s.shake * 0.8 : 0;
    const { eye, target } = this.follow.update(wx, wy, feet, s.heading);
    return makeCam3D({ x: eye.x + jx, y: eye.y, z: eye.z + jz }, target, this.fb.w, this.fb.h, 55, 8, this.fb.gpuOnly ? 1050 : 860);
  }

  /** Raycast from full-screen (sx, sy) onto the 3D mountain heightfield. */
  pickWorld(sx: number, sy: number): { x: number; y: number } | null {
    const cam = this.lastCam ?? this.buildCam();
    const hit = raycastHeightfield(cam, sx, sy, this.W, this.H, (x, y) => this.sim.island.heightAt(x, y) * H_SCALE, { start: 10, maxDist: 820, step: 14, refine: 5 });
    return hit ? { x: clamp(hit.x, 20, WORLD_W - 20), y: clamp(hit.y, 20, WORLD_H - 20) } : null;
  }

  /** Project a world point to full-screen 2D (for labels/rings). */
  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number) {
    return projectToScreen(cam, this.fb.w, this.fb.h, this.W, this.H, wx, wy, wz);
  }

  private drawTerrain3D(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const [tr, tg, tb] = PHASE_TINT[s.phase];
    const wx = s.wick.x, wy = s.wick.y;

    const drawRange = fb.gpuOnly ? 920 : DRAW_RANGE;
    const detailRange = fb.gpuOnly ? 640 : DETAIL_RANGE;

    // On GPU, cache the entire mountain terrain in a resident static VBO (`fb.gpuStatic`)
    // rebuilt only when the Wick crosses a 60-unit cell or the phase tint changes.
    if (fb.gpuOnly) {
      const cell = 60;
      const mKey = `tg:${s.island.seed}:${s.phase}:${Math.floor(wx / cell)}:${Math.floor(wy / cell)}`;
      if (mKey !== this.staticMountainKey) {
        this.staticMountainKey = mKey;
        this.staticMountainVer++;
        const recs = this.staticMountainRecs;
        const pool = this.staticMountainPool;
        recs.length = 0;
        const pl = PHASE_LABEL[s.phase];
        const mTop = 8, mDepth = 10, mAmt = TG_MIST[s.phase];
        const mR = pl.skyHor[0], mG = pl.skyHor[1], mB = pl.skyHor[2];
        for (const full of mountainChunks(this.sim.island)) {
          const dx = full.x - wx, dy = full.y - wy, d2 = dx * dx + dy * dy;
          const maxR = drawRange + full.rad + cell;
          if (d2 > maxR * maxR) continue;
          const detR = detailRange + full.rad;
          const c = d2 > detR * detR && full.far ? full.far : full;
          const v = c.v, cols = c.col;
          for (let i = 0, o = 0; i < cols.length; i++, o += 9) {
            const col = cols[i];
            const r = Math.min(255, ((col >> 16) & 255) * tr);
            const g = Math.min(255, ((col >> 8) & 255) * tg);
            const b = Math.min(255, (col & 255) * tb);
            const az = v[o + 2], bz = v[o + 5], cz = v[o + 8];
            const mz = (az + bz + cz) * 0.3333;
            let tm = 0;
            if (mz < mTop) {
              const m = (mTop - mz) / mDepth;
              tm = (m > 1 ? 1 : m) * mAmt;
            }
            const idx = recs.length;
            let t = pool[idx];
            if (!t) {
              t = {
                ax: v[o], ay: v[o + 1], az,
                bx: v[o + 3], by: v[o + 4], bz,
                cx: v[o + 6], cy: v[o + 7], cz,
                r, g, b, lights: null, pre: null,
                emit: 0, spec: 0, shin: 0, sunMul: 1, maxPoints: 0,
                mist: tm, mistR: mR, mistG: mG, mistB: mB, stipple: false, mvx: 0, mvy: 0, mvz: 0,
              };
              pool[idx] = t;
            } else {
              t.ax = v[o]; t.ay = v[o + 1]; t.az = az;
              t.bx = v[o + 3]; t.by = v[o + 4]; t.bz = bz;
              t.cx = v[o + 6]; t.cy = v[o + 7]; t.cz = cz;
              t.r = r; t.g = g; t.b = b;
              t.mist = tm; t.mistR = mR; t.mistG = mG; t.mistB = mB;
            }
            recs.push(t);
          }
        }
      }
      fb.gpuStatic = { key: "tg-mountain", version: this.staticMountainVer, records: this.staticMountainRecs };
    } else {
      // The mountain: only the chunks in view.
      for (const full of mountainChunks(this.sim.island)) {
        const dx = full.x - wx, dy = full.y - wy, d2 = dx * dx + dy * dy;
        const maxR = drawRange + full.rad;
        if (d2 > maxR * maxR || fb.sphereHidden(cam, full.x, full.y, full.z, full.rad)) continue;
        const detR = detailRange + full.rad;
        const c = d2 > detR * detR && full.far ? full.far : full;
        const v = c.v, cols = c.col;
        for (let i = 0, o = 0; i < cols.length; i++, o += 9) {
          const col = cols[i];
          const r = ((col >> 16) & 255) * tr, g = ((col >> 8) & 255) * tg, b = (col & 255) * tb;
          fb.drawTri(cam, v[o], v[o + 1], v[o + 2], v[o + 3], v[o + 4], v[o + 5], v[o + 6], v[o + 7], v[o + 8],
            r > 255 ? 255 : r, g > 255 ? 255 : g, b > 255 ? 255 : b, true);
        }
      }
    }

    // The sea, drawn after the land so most of what lies under it costs only a depth test.
    // Near the explorer, tiles split 2×2 (40×40) for crisper swell facets without extra pixel fill.
    const seaZ = 1.2;
    const swell = s.calm ? 0 : s.t * 0.04;
    const [hr, hg, hb] = PHASE_LABEL[s.phase].skyHor;
    const step = 80, sub = 40, nearSeaR2 = fb.gpuOnly ? 620 * 620 : 340 * 340;
    const near = Math.floor((wx - drawRange) / step) * step, top = Math.floor((wy - drawRange) / step) * step;
    const xMax = wx + drawRange, yMax = wy + drawRange;
    const drawSeaTile = (tx: number, ty: number, sz: number): void => {
      const half = sz * 0.5, tmx = tx + half, tmy = ty + half;
      const w = Math.sin(swell + tmx * 0.038 + tmy * 0.032) * 9 + Math.cos(swell * 1.35 - tmx * 0.026 + tmy * 0.044) * 5;
      const crest = sz < step && w > 10.5 ? 14 : 0;
      const vdx = cam.ex - tmx, vdy = cam.ey - tmy, vdz = cam.ez - seaZ;
      const vz = clamp(vdz / (Math.sqrt(vdx * vdx + vdy * vdy + vdz * vdz) || 1), 0, 1);
      const fres = 1 - vz;
      const fk = 0.07 + 0.3 * fres * fres;
      const r0 = clamp((26 + w * 0.5 + crest) * tr, 0, 255);
      const g0 = clamp((92 + w + crest) * tg, 0, 255);
      const b0 = clamp((128 + w + crest * 0.8) * tb, 0, 255);
      const r = Math.round(r0 + (hr - r0) * fk), g = Math.round(g0 + (hg - g0) * fk), b = Math.round(b0 + (hb - b0) * fk);
      fb.drawTri(cam, tx, ty, seaZ, tx + sz, ty, seaZ, tx + sz, ty + sz, seaZ, r, g, b, false, null, 0, fb.gpuOnly ? 0.85 : 0, fb.gpuOnly ? 16 : 0);
      fb.drawTri(cam, tx, ty, seaZ, tx + sz, ty + sz, seaZ, tx, ty + sz, seaZ, r * 0.95, g * 0.96, b * 0.97, false, null, 0, fb.gpuOnly ? 0.85 : 0, fb.gpuOnly ? 16 : 0);
    };
    for (let y = top; y < yMax; y += step) {
      for (let x = near; x < xMax; x += step) {
        const mx = x + 40, my = y + 40;
        const cdx = mx - CENTER.x, cdy = my - CENTER.y;
        // Well inside the mountain there is no sea to see.
        if (cdx * cdx + cdy * cdy < 250_000) continue;
        if (fb.sphereHidden(cam, mx, my, seaZ, step * 0.71)) continue;
        const ndx = mx - wx, ndy = my - wy;
        if (ndx * ndx + ndy * ndy < nearSeaR2) {
          drawSeaTile(x, y, sub);
          drawSeaTile(x + sub, y, sub);
          drawSeaTile(x, y + sub, sub);
          drawSeaTile(x + sub, y + sub, sub);
        } else {
          drawSeaTile(x, y, step);
        }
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
    const SEGS = 12;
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

  private drawShadow3D(cam: Cam3D, wx: number, wy: number, r: number, zc = this.groundZ(wx, wy)): void {
    const cz = zc + 2.4;
    for (let i = 0; i < 8; i++) {
      const vx = wx + SHAD_COS[i] * r, vy = wy + SHAD_SIN[i] * r;
      SHAD_X[i] = vx;
      SHAD_Y[i] = vy;
      SHAD_Z[i] = this.groundZ(vx, vy) + 2.4;
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) & 7;
      const z0 = SHAD_Z[i], z1 = SHAD_Z[j];
      if (Math.abs(z0 - cz) > 10 || Math.abs(z1 - cz) > 10) continue;
      this.fb.drawTri(cam, wx, wy, cz, SHAD_X[j], SHAD_Y[j], z1, SHAD_X[i], SHAD_Y[i], z0, 16, 24, 42, true);
    }
  }

  draw(alpha = 0): Frame {
    const s = this.sim;
    const pl = PHASE_LABEL[s.phase];
    const fb = this.fb;
    fb.fogR = pl.skyHor[0];
    fb.fogG = pl.skyHor[1];
    fb.fogB = pl.skyHor[2];
    // Realism slice 17b: per-phase grade + sea mist (per tri, in the rasterizer).
    this.post.setGrade(fb, TG_GRADE[s.phase]);
    fb.mist = {
      r: pl.skyHor[0], g: pl.skyHor[1], b: pl.skyHor[2],
      amount: TG_MIST[s.phase], top: 8, depth: 10, near: 140,
      windX: s.calm ? 0 : s.t * 0.006, windY: s.calm ? 0 : s.t * 0.002, patch: 0.35,
    };
    fb.clearSky(pl.skyTop[0], pl.skyTop[1], pl.skyTop[2], pl.skyHor[0], pl.skyHor[1], pl.skyHor[2], 0.36);

    const cam = this.buildCam(alpha);
    this.lastCam = cam;

    const wakeKey = `${s.loop}|${s.state === "play" ? "play" : "other"}`;
    const wakeRes = this.wakeTick.tick(s.t, wakeKey);
    if (wakeRes.reset) {
      this.wake.clear();
      this.fog.clear();
      this.prints.clear();
      this.vfx.clear();
      this.prevAir = 0;
      this.prevTaken = -1;
    }
    const wSteps = wakeRes.steps;
    if (wSteps > 0) {
      this.wake.step(wSteps);
      this.prints.step(wSteps);
    }
    if (s.state === "play") {
      if (s.wick.air === 0) {
        if (Math.abs(s.wick.vx) + Math.abs(s.wick.vy) > 0.1) {
          this.wake.stamp(s.wick.x, s.wick.y, s.wick.vx, s.wick.vy, 22, 0.9, 90, true);
        }
        const wz = altZone(this.sim.island.heightAt(s.wick.x, s.wick.y));
        const pk: FootprintKind | null = wz === "PEAK" ? "snow" : wz === "SHORE" ? "sand" : null;
        if (pk) this.prints.record("wick", s.wick.x, s.wick.y, pk, 340);
      }
      for (const n of s.npcs) {
        if (n.gone) continue;
        this.wake.stamp(n.x, n.y, 0, 0, 16, 0.55, 60, true);
        const nz = altZone(this.sim.island.heightAt(n.x, n.y));
        const npk: FootprintKind | null = nz === "PEAK" ? "snow" : nz === "SHORE" ? "sand" : null;
        if (npk) this.prints.record(`npc:${n.id}`, n.x, n.y, npk, 300);
      }
    }
    this.wake.toClearings(this.clearings);
    if (fb.mist) fb.mist.clearings = this.clearings;

    // 1. 3D Mountain terrain + Ocean
    this.drawTerrain3D(cam);
    this.prints.draw(fb, cam, (x, y) => this.groundZ(x, y), s.wick.x, s.wick.y, DETAIL_RANGE);

    // 2. 3D Landmarks, trees, rocks, pickups, NPCs, and Wick
    const pt = PHASE_TINT[s.phase];
    const propTint = (pt[0] + pt[1] + pt[2]) / 3;
    // The line from the eye to the Wick, on the ground: whatever stands on it is drawn see-through.
    const wx = s.wick.x, wy = s.wick.y;
    const wickEyeZ = s.wick.z * H_SCALE + 10 - cam.ez;
    const drawProp = (x: number, y: number, mesh: Mesh3D, yaw = 0, scale = 1, lift = 0, shadowR = 8, tint = propTint, glow = 0, preZ?: number, swayX = 0, swayY = 0, swayZ = 0) => {
      const dx = x - wx, dy = y - wy, d2 = dx * dx + dy * dy;
      if (d2 > PROP_RANGE2) return;
      const gz = preZ ?? this.groundZ(x, y);
      // Out of view, shadow and all.
      if (fb.sphereHidden(cam, x, y, gz + lift + mesh.cz * scale, mesh.rad * scale + shadowR + Math.abs(lift))) return;
      if (shadowR > 0 && d2 < DETAIL_RANGE2) this.drawShadow3D(cam, x, y, shadowR, gz);
      fb.stipple = sightlineOccluded(cam, wx, wy, wickEyeZ, x, y, gz + lift + mesh.cz * 2 * scale, mesh.rad * scale);
      fb.glowPaint = glow;
      if (swayX !== 0 || swayY !== 0 || swayZ !== 0) {
        fb.swayX = swayX;
        fb.swayY = swayY;
        fb.swayZ = swayZ;
        fb.swayH = (mesh.cz + mesh.rad) * scale;
      }
      fb.drawMesh(cam, mesh, x, y, gz + lift, yaw, scale, tint);
      fb.swayX = fb.swayY = fb.swayZ = 0;
      fb.glowPaint = 0;
      fb.stipple = false;
    };

    drawProp(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, this.lightMesh, 0, 1, 0, 12);
    // Pennant on the lantern gallery (slice 20), in the island's colour; it streams harder as the weather builds.
    if (Math.hypot(LIGHTHOUSE_POS.x - s.wick.x, LIGHTHOUSE_POS.y - s.wick.y) <= PROP_RANGE) {
      const pz = this.groundZ(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y) + 52; // on the lantern roof
      if (!s.calm) {
        const gust = s.phase === "squall" ? 3.4 : s.phase === "wind" ? 2.6 : s.phase === "ebb" ? 1.2 : 0.7;
        fb.swayX = gust * (0.75 + 0.25 * Math.sin(s.t * 0.31));
        fb.swayY = gust * 0.4 * Math.sin(s.t * 0.23);
      }
      fb.drawMesh(cam, bannerMesh(s.islandAccent), LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, pz, Math.atan2(-(cam.ex - LIGHTHOUSE_POS.x), cam.ey - LIGHTHOUSE_POS.y) + 0.45, 0.8, propTint);
      fb.swayX = fb.swayY = 0;
    }
    if (s.lampCrank >= 3 || s.beaconHeld) {
      const lh = this.sim.island.heightAt(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y) * H_SCALE + 44;
      const ba = s.t * 0.03;
      const bx1 = LIGHTHOUSE_POS.x + Math.cos(ba - 0.14) * 140;
      const by1 = LIGHTHOUSE_POS.y + Math.sin(ba - 0.14) * 140;
      const bx2 = LIGHTHOUSE_POS.x + Math.cos(ba + 0.14) * 140;
      const by2 = LIGHTHOUSE_POS.y + Math.sin(ba + 0.14) * 140;
      if (fb.gpuOnly) {
        const dz = -18 / 140;
        const dLen = Math.hypot(Math.cos(ba), Math.sin(ba), dz);
        fb.gpuSpot = {
          x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y, z: lh,
          dx: Math.cos(ba) / dLen, dy: Math.sin(ba) / dLen, dz: dz / dLen,
          cosHalf: 0.96, range: 360,
          r: 1.0, g: 0.92, b: 0.58,
        };
      }
      // On GPU High quality, the real 3D volumetric spotlight cone replaces the flat opaque triangle.
      if (!fb.gpuOnly || arcadeFx().quality !== "high") {
        fb.glowPaint = 200;
        fb.drawTri(cam, LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, lh, bx1, by1, lh - 18, bx2, by2, lh - 18, 255, 240, 158, true);
        fb.glowPaint = 0;
      }
      if ((LIGHTHOUSE_POS.x - wx) ** 2 + (LIGHTHOUSE_POS.y - wy) ** 2 <= PROP_RANGE2) {
        drawVoxelPlume(fb, cam, {
          x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y, baseZ: lh - 3,
          count: 4, height: 11, spread: 1.5, spiral: 5.5,
          size: 0.9, endSize: 0.45, speed: 0.024,
          color: [255, 244, 176], tipColor: [255, 200, 84],
          glow: 215, t: s.t, calm: s.calm,
        });
      }
    }
    drawProp(this.sim.island.places.mill.x, this.sim.island.places.mill.y, this.millMesh, this.sim.island.pathHeading(this.sim.island.places.mill.x, this.sim.island.places.mill.y), 1, 0, 11);
    if (s.bridgeDown) {
      const b = this.sim.island.spot(CHANNEL_TURNS, this.sim.island.trailAcross(CHANNEL_TURNS));
      drawProp(b.x, b.y, this.bridgeMesh, this.sim.island.pathHeading(b.x, b.y), 1, 1, 0);
    }
    drawProp(this.sim.island.places.radio.x, this.sim.island.places.radio.y, this.radioMesh, 0, 1, 0, 9);
    drawProp(this.sim.island.places.dock.x, this.sim.island.places.dock.y, this.dockMesh, this.sim.island.pathHeading(this.sim.island.places.dock.x, this.sim.island.places.dock.y), 1, 0, 0);
    const hut = this.sim.island.places.hut;
    drawProp(hut.x, hut.y, this.hutMesh(s.islandAccent), this.sim.island.pathHeading(hut.x, hut.y), 1, 0, 11);
    if ((hut.x - wx) ** 2 + (hut.y - wy) ** 2 <= PROP_RANGE2) {
      const hutWind = s.calm ? 0 : TG_WIND[s.phase];
      drawVoxelPlume(fb, cam, {
        x: hut.x, y: hut.y, baseZ: this.groundZ(hut.x, hut.y) + 19,
        count: 5, height: 24, spread: 1.8,
        size: 1.1, endSize: 1.9, speed: 0.012,
        windX: hutWind * 2.2, windY: hutWind * 0.7,
        color: [216, 224, 234], tipColor: [176, 188, 204],
        glow: 0, stipple: true, t: s.t, calm: s.calm,
      });
    }
    drawProp(this.sim.island.places.vault.x, this.sim.island.places.vault.y, this.vaultMesh, this.sim.island.pathHeading(this.sim.island.places.vault.x, this.sim.island.places.vault.y), 1, 0, 10);
    for (const [x, y, size, z] of this.lipRocks) drawProp(x, y, this.rockMesh, size * 17, size, 0, 0, propTint, 0, z);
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
      drawProp(pk.x, pk.y, pk.kind === "gear" ? this.gearMesh : this.shardMesh, s.t * 0.04, 1, bob, 4, propTint, pk.kind === "gear" ? 70 : 170);
    }

    // Wind bends crowns by phase (slice 16 sway): light in the calm, hard in the squall.
    const wind = s.calm ? 0 : TG_WIND[s.phase];
    for (let i = 0; i < this.trees.length; i++) {
      const [px, py] = this.trees[i];
      const dx = px - wx, dy = py - wy, d2 = dx * dx + dy * dy;
      if (d2 > PROP_RANGE2) continue;
      const look = this.treeLook[i];
      if (fb.sphereHidden(cam, px, py, look.z + look.mesh.cz * look.scale, look.mesh.rad * look.scale + 11)) continue;
      let swx = 0, swy = 0;
      if (wind) {
        const gust = 0.6 + 0.4 * Math.sin(s.t * 0.04 + px * 0.012 + py * 0.008);
        swx = wind * (gust + 0.15 * Math.sin(s.t * 0.23 + px));
        swy = swx * 0.35;
      }
      drawProp(px, py, look.mesh, look.yaw, look.scale, 0, 7, propTint, 0, look.z, swx, swy);
    }
    for (const d of this.dressing) {
      const dx = d.x - wx, dy = d.y - wy;
      if (dx * dx + dy * dy > DETAIL_RANGE2) continue;
      if (fb.sphereHidden(cam, d.x, d.y, d.z + d.mesh.cz * d.scale, d.mesh.rad * d.scale + 7)) continue;
      let swx = 0, swy = 0, swz = 0;
      if (d.tuft) {
        if (wind) {
          swx = wind * 0.8 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + d.x * 0.05));
          swy = swx * 0.4;
        }
        this.wake.bendAt(d.x, d.y, s.calm, this.bendOut);
        swx += this.bendOut.bx;
        swy += this.bendOut.by;
        swz += this.bendOut.bz;
      }
      drawProp(d.x, d.y, d.mesh, d.yaw, d.scale, 0, d.tuft ? 0 : 4, propTint, 0, d.z, swx, swy, swz);
    }
    for (const [rx, ry, z] of this.rocks) drawProp(rx, ry, this.rockMesh, 0, 1, 0, 6, propTint, 0, z);
    for (const [x, y, z] of this.snags) drawProp(x, y, this.snagMesh, x * 0.7, 1, 0, 5, propTint, 0, z);
    for (const [x, y, z] of this.rubble) drawProp(x, y, this.rubbleMesh, y * 0.7, 1, 0, 7, propTint, 0, z);
    for (const f of this.flags) drawProp(f.x, f.y, f.mesh, f.yaw, 1, 0, 4, propTint, 0, f.z);

    for (const n of s.npcs) {
      if (n.gone) continue;
      const nKit = this.npcRig(n.accent);
      const nPose = humanoidPose(nKit.parts.length, HUMANOID_SLOTS, s.t * 0.08 + n.x, 0, -1, 0);
      if (!s.calm) {
        if (n.sayTimer > 0) {
          posePart(nKit, nPose, "armR")!.pitch = -1.25 + Math.sin(s.t * 0.2) * 0.35;
          posePart(nKit, nPose, "armR")!.roll = 0.35;
          posePart(nKit, nPose, "head")!.yaw = Math.sin(s.t * 0.1) * 0.2;
        } else {
          nPose.parts[0].pitch = Math.sin(s.t * 0.05 + n.x) * 0.04;
        }
      }
      this.drawShadow3D(cam, n.x, n.y, 4.5);
      drawRig(fb, cam, nKit, nPose, n.x, n.y, this.groundZ(n.x, n.y), n.a);
    }

    // Wick + 3D ground shadow + spread oilskin glider wings when soaring
    {
      const gz = this.sim.island.heightAt(s.wick.x, s.wick.y) * H_SCALE;
      const wz = Math.max(gz, s.wick.z * H_SCALE);
      const airH = Math.max(0, wz - gz);
      const shR = clamp(7 - airH * 0.05, 3, 7);
      this.drawShadow3D(cam, s.wick.x, s.wick.y, shR);
      const walking = s.wick.walkPhase > this.lastStride + 0.01;
      this.lastStride = s.wick.walkPhase;
      const wPose = humanoidPose(this.wickRig.parts.length, HUMANOID_SLOTS, s.wick.walkPhase, s.calm || s.wick.air > 0 || !walking ? 0 : 1, -1, 0);
      if (s.wick.gliding) {
        posePart(this.wickRig, wPose, "armL")!.roll = -1.25; posePart(this.wickRig, wPose, "armL")!.pitch = -0.25;
        posePart(this.wickRig, wPose, "armR")!.roll = 1.25; posePart(this.wickRig, wPose, "armR")!.pitch = -0.25;
        posePart(this.wickRig, wPose, "legL")!.pitch = 0.45; posePart(this.wickRig, wPose, "legR")!.pitch = 0.35;
        wPose.parts[0].pitch = 0.25;
        wPose.lift = 0;
      } else if (s.wick.air > 0) {
        posePart(this.wickRig, wPose, "legL")!.pitch = 0.55; posePart(this.wickRig, wPose, "legR")!.pitch = -0.45;
        posePart(this.wickRig, wPose, "armL")!.roll = -0.5; posePart(this.wickRig, wPose, "armR")!.roll = 0.5;
        wPose.lift = 0;
      }
      drawRig(fb, cam, this.wickRig, wPose, s.wick.x, s.wick.y, wz, s.wick.a);
      if (s.wick.gliding) {
        const wingZ = wz + 15;
        const c = Math.cos(s.wick.a), sn = Math.sin(s.wick.a);
        const lx = s.wick.x - c * 14, ly = s.wick.y - sn * 14;
        const rx = s.wick.x + c * 14, ry = s.wick.y + sn * 14;
        const bx = s.wick.x + sn * 8, by = s.wick.y - c * 8;
        fb.drawTri(cam, s.wick.x, s.wick.y, wingZ + 2, lx, ly, wingZ - 1, bx, by, wingZ, 232, 163, 61, true);
        fb.drawTri(cam, s.wick.x, s.wick.y, wingZ + 2, rx, ry, wingZ - 1, bx, by, wingZ, 245, 198, 96, true);
      }

      // Dynamic 3D voxel puffs on touchdown + golden-teal sparkles on pickup
      let takenCount = 0;
      for (let i = 0; i < s.pickups.length; i++) if (s.pickups[i].taken) takenCount++;
      if (!s.calm && s.state === "play") {
        if (this.prevTaken >= 0 && takenCount > this.prevTaken) {
          this.vfx.burst(wx, wy, wz + 10, 8, [[168, 244, 232], [255, 242, 160], [232, 163, 61]], {
            speed: 1.7, lift: 1.2, grav: -0.07, size: 1.05, endSize: 0.4, life: 20, glow: 205,
          });
        }
        if (this.prevAir > 0 && s.wick.air === 0) {
          const zBand = altZone(this.sim.island.heightAt(wx, wy));
          const puffCol: RGB = zBand === "PEAK" ? [236, 244, 252] : zBand === "SHORE" ? [220, 202, 164] : [196, 198, 174];
          this.vfx.burst(wx, wy, gz + 1.5, 5, [puffCol], {
            speed: 1.2, lift: 0.8, grav: -0.09, size: 1.05, endSize: 0.5, life: 16, lit: true, stipple: true, floorZ: gz + 0.5,
          });
        }
      }
      this.prevTaken = takenCount;
      this.prevAir = s.wick.air;
      const vfxWind = s.calm ? 0 : TG_WIND[s.phase];
      if (wSteps > 0) this.vfx.step(wSteps, vfxWind * 0.02, 0, s.calm);
      this.vfx.draw(fb, cam);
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

    // Coastal ground fog (low shore & squall/ebb), squall rain into the framebuffer, then bloom + vignette.
    const { steps } = this.rainTick.tick(s.t);
    const wickAlt = this.sim.island.heightAt(wx, wy);
    const fogDensity = s.phase === "squall" ? 0.48 : s.phase === "ebb" ? 0.34 : wickAlt < 0.7 ? 0.22 : 0;
    if (fogDensity > 0) {
      const fWind = wind * 0.25;
      for (let i = 0; i < wSteps; i++) {
        this.fog.step(wx, wy, 220, fWind, Math.abs(fWind) * 0.2, this.clearings, s.calm, 1);
      }
      this.fog.draw(fb, cam, (x, y) => this.groundZ(x, y), pl.skyHor[0], pl.skyHor[1], pl.skyHor[2], fogDensity);
    }
    for (let i = 0; i < steps; i++) this.rain.step(s.phase === "squall" && !s.calm && arcadeFx().weather ? "rain" : "none", 0.9, -0.8, fb.w, fb.h);
    const wxLights = this.wxLights;
    wxLights.length = 0;
    if (s.lampCrank >= 3 || s.beaconHeld) {
      const sp = worldToScreen(cam, LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y, this.groundZ(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y) + 46, fb.w, fb.h, fb.w, fb.h);
      if (sp && sp.z > 0) wxLights.push({ x: sp.x, y: sp.y, rad: 38, r: 1.2, g: 0.95, b: 0.5, strength: 1.2 });
    }
    this.rain.draw(fb, s.phase === "squall" ? 0.65 : s.phase === "ebb" ? 0.6 : 1, wxLights);
    const dim = s.phase === "squall" || s.phase === "ebb" ? 1 : 0;
    const fx = arcadeFx();
    this.post.apply(fb, { bloom: fx.bloom ? 0.5 + 0.35 * dim : 0, vignette: vignetteFor(s.calm ? 0.8 : 1), grain: s.calm || !fx.grain ? 0 : 120, seed: s.t >> 1 });

    // Blit chunky 3D framebuffer scaled nearest-neighbor to full canvas
    this.blitFB(fb);

    // 4. Crisp 2D projected overlays (NPC names, speech, pops, rain)
    for (const n of s.npcs) {
      if (n.gone) continue;
      const sp = this.toScreen2D(cam, n.x, n.y, this.sim.island.heightAt(n.x, n.y) * H_SCALE + 20);
      if (!sp) continue;
      this.textC(n.name, sp.x, sp.y - 6, n.accent);
      if (n.sayTimer > 0) {
        this.speechBubble(sp.x, sp.y - 20, n.say, {
          elapsed: Math.max(0, n.sayDuration - n.sayTimer),
          calm: s.calm,
        });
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

    if (s.flash > 0 && !s.calm) {
      this.rect(0, 0, this.W, this.H, "#ffffff", clamp(s.flash / 8, 0, 0.55));
    }

    this.drawHud(cam);
    if (s.bannerTimer > 0 && s.state === "play") {
      const f = hudFrame(s.hud, this.W, this.H);
      this.bannerBar(f.top.y + 44, s.bannerText, s.bannerColor, 0.55, 40, f.content.cx, {
        elapsed: Math.max(0, s.bannerDuration - s.bannerTimer),
        calm: s.calm,
        lx: f.content.lx,
        rx: f.content.rx,
      });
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
    this.pill(lb, `LOG ${s.secrets.size}/5`, { active: s.showLog, fg: "#fff2a0", border: "#fff2a0" });

    const sh = `SH ${s.shards}/3`;
    this.text(sh, lb.x - textWidth(sh) - 6, ty + 1, "#a8f4e8");

    const gl = s.canLeap ? `GLASS ${s.glass}/${GLASS_COUNT}` : `GL ${s.glass}/${GLASS_PER_TIER} GLIDE`;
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

    this.drawCompassStrip(cam, lx, rx, ty + 22);

    if (s.cycleTick < CYCLE_FRAMES) {
      this.pill(s.waitButtonRect(), "WAIT", { active: false, fg: "#fff2a0", border: "#fff2a0", alpha: 0.7, borderAlpha: 0.6 });
    } else if (s.dayEnded && !s.won) {
      this.pill(s.waitButtonRect(), "DAWN", { active: true, fg: "#fff2a0", border: "#fff2a0", alpha: 0.85, borderAlpha: 0.85 });
    }
    const mb = s.mapButtonRect();
    this.pill(mb, "MAP", { active: s.showMap, fg: "#c7e4ff", border: "#c7e4ff", alpha: 0.7, borderAlpha: 0.6 });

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
      this.bevelButton(hb, held ? "GLIDE" : "HOP", {
        shape: "dome",
        bg: held ? "#9c621e" : "#235c7a",
        accent: held ? "#ffe08a" : "#8ff0ff",
        fg: held ? "#fff2a0" : "#ffffff",
        active: held,
        depth: 3,
      });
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
  private drawCompassStrip(cam: Cam3D, lx: number, rx: number, y: number): void {
    const s = this.sim;
    const markers = s.leads().map((l) => {
      const near = Math.hypot(l.x - s.wick.x, l.y - s.wick.y) < 40;
      return {
        x: l.x,
        y: l.y,
        label: l.label,
        col: l.hot ? "#fff2a0" : near ? "#8dff9a" : "#a8b8d0",
        hot: l.hot,
      };
    });
    this.drawCompass(y, lx, rx, cam, markers, s.wick.x, s.wick.y, s.calm, s.t, 0, 0.15);
  }

  private clock(): string {
    return loopClock(this.sim.cycleTick);
  }

  private drawAct(): void {
    const s = this.sim;
    if (!s.nearby || s.reading || s.state !== "play") return;
    const r = s.actButtonRect();
    const label = PixelPainter.clip(s.nearby.prompt, Math.floor((r.w - 14) / 4));
    this.actionPill(r, label, s.inputMode === "pointer" ? "PRESS SPACE OR E" : "TAP HERE", {
      border: s.nearby.urgent ? "#fff2a0" : "#42e3d0",
      subFg: s.nearby.urgent ? "#fff2a0" : "#b8fff5",
      keyBadge: s.inputMode === "pointer" ? "E" : null,
    });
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
    this.bevelButton(
      { x: Math.round(cx - 64), y: bot + 25, w: 128, h: 16 },
      s.inputMode === "pointer" ? "CLICK TO DESCEND" : "TAP TO DESCEND",
      { shape: "chamfer", bg: "#245a7c", accent: "#a8f4e8", fg: "#ffffff", keyBadge: s.inputMode === "pointer" ? "SPC" : null, pulse: ((s.t >> 5) & 1) === 1, depth: 3 },
    );
    this.textC(`BEST ${s.best}`, cx, this.H - s.hud.bottom - 16, "#c7d0e6");
  }

  private drawWin(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const w = Math.min(210, f.content.rx - f.content.lx - 16);
    const h = 92;
    const x = Math.round((f.content.lx + f.content.rx - w) / 2);
    const y = Math.round((f.top.y + f.bottom.y - h) / 2);
    this.bevelPanel({ x, y, w, h }, { bg: "#10182b", border: "#fff2a0", accentBar: "#fff2a0", cut: 2 });
    this.textC("DESCENT COMPLETE", f.content.cx, y + 8, "#fff2a0", 2);
    this.textC(`SCORE ${s.score} · BEST ${s.best}`, f.content.cx, y + 30, "#a8f4e8");
    this.textC(`${s.secrets.size}/5 SECRETS · KEEP WANDERING`, f.content.cx, y + 42, "#8fb8ff");
    this.bevelButton(
      { x: Math.round(f.content.cx - 64), y: y + 55, w: 128, h: 16 },
      s.inputMode === "pointer" ? "CLICK TO CONTINUE" : "TAP TO CONTINUE",
      { shape: "chamfer", bg: "#246b56", accent: "#8dff9a", fg: "#ffffff", keyBadge: s.inputMode === "pointer" ? "SPC" : null, pulse: ((s.t >> 5) & 1) === 1, depth: 3 },
    );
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
