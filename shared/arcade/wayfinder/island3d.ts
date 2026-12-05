/**
 * The island expedition stage in real 3D, drawn with the shared software
 * rasterizer (`pixel/raster3d.ts`).
 *
 * The island the captain walks is the island seen from the sea: its ground is
 * the sea map's own elevation (`sim.E`) around the landed isle, so the sea and
 * the stage agree. A trail spirals from the beach where the boat put in up to
 * the summit; each step of the expedition's deck is a station on it, with that
 * step's encounter standing a little further up. The camera rides over the
 * captain's shoulder and walks the trail between stations.
 *
 * Landing is a fly-in: the stage starts straight overhead, framed exactly like
 * the sea view (one sea-map pixel per screen pixel), and dives down to the
 * captain's shoulder over `LANDING_FRAMES`.
 */

import { castGroundShadow } from "../pixel/decals";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { LightFlashPool } from "../pixel/flashes";
import { lerpHex } from "../pixel/kinds";
import { PostFx, type PostGrade } from "../pixel/post";
import { buildRig, creaturePose, Debris, drawRig, hoverPose, HUMANOID_PARTS, HUMANOID_SLOTS, humanoidPose, type CreatureSlots, type PartSpec, type RigKit, posePart } from "../pixel/rig";
import { FxTicker } from "../pixel/scene3d";
import { VoxelParticles, drawVoxelFlame, drawVoxelPlume } from "../pixel/voxels";
import { GroundFog } from "../pixel/wake";
import { WeatherFx, type WeatherType } from "../pixel/weather";
import { INK } from "../pixel/painter";
import { Framebuffer3D, ensureFB, makeCam3D, meshFromModel, worldToCam, worldToScreen, type Cam3D, type LightRig, type Mesh3D, type RigPointLight } from "../pixel/raster3d";
import { BIOMES, fbm, hash2, mulberry32, rgb, type BiomeName } from "../pixel/terrain";
import type { Model } from "../pixel/models";
import { LANDING_FRAMES, WALK_FRAMES, isFight, kindAt, type Expedition, type StepKind } from "./expedition";
import { CAIRN_MODEL, CAPTAIN_GLASS_MODEL, CAPTAIN_MODEL, CHEST_MODEL, BOAT_MODEL, FOE_ROSTER, GHOST_FOE, HERMIT_MODEL, ROWBOAT_MODEL, SHRINE_MODEL, SIGN_MODEL, WRECK_MODEL, tentModel } from "./models";
import { buildScenery } from "./scenery3d";
import { DAY_FRAMES, HD, RELIEF, WD, type WayfinderSim } from "./sim";

/** Sky per biome: zenith, horizon, sun, cloud. */
export const STAGE_SKY: Record<BiomeName, [string, string, string, string]> = {
  tropic: ["#3f8fd2", "#b9e3f2", "#fff2a0", "#e6f6ff"],
  desert: ["#4d6fb8", "#f6c48a", "#fff0a8", "#fde3c0"],
  tundra: ["#24447a", "#c8d6e8", "#e6f2ff", "#dfe9f4"],
  volcano: ["#3b2338", "#ef6a24", "#ffb347", "#6e4a46"],
};
/** Ground and trail band indices into `BIOMES[b].bands`. */
export const STAGE_FLOOR: Record<BiomeName, [number, number]> = { tropic: [1, 0], desert: [0, 2], tundra: [4, 0], volcano: [0, 3] };
/** Fog colour per biome: sea mist, dust haze, freezing fog, volcanic smoke. */
export const STAGE_FOG: Record<BiomeName, string> = { tropic: "#cfe6ee", desert: "#e8cfa8", tundra: "#e6eef8", volcano: "#6e5a5a" };

/** Colour grade per biome (realism slices 14/17 on the island stage): lush tropic, sun-baked desert, cold tundra, smouldering volcano. */
export const STAGE_GRADE: Record<BiomeName, PostGrade> = {
  tropic: { lift: [0, 0.005, 0.01], gamma: [1, 0.98, 1], gain: [1.02, 1.03, 1], sat: 1.12, filmic: 0.5 },
  desert: { lift: [0.015, 0.008, 0], gamma: [0.97, 1, 1.05], gain: [1.05, 1.01, 0.94], sat: 1.05, filmic: 0.5 },
  tundra: { lift: [0.01, 0.015, 0.03], gamma: [1.02, 1, 0.97], gain: [0.97, 1, 1.05], sat: 0.85, filmic: 0.5 },
  volcano: { lift: [0.02, 0, 0], gamma: [0.94, 1.02, 1.06], gain: [1.08, 0.97, 0.92], sat: 1.1, filmic: 0.7 },
};
/** Lost islands are moonlit: cool and drained. */
const LOST_GRADE: PostGrade = { lift: [0, 0.01, 0.04], gamma: [1.08, 1.04, 0.96], gain: [0.86, 0.9, 1.02], sat: 0.7, filmic: 0.7 };
/** Weather ashore per biome (rain comes from storms near the boat, drawn by the sea renderer). */
const STAGE_WEATHER: Record<BiomeName, [WeatherType, number]> = { tropic: ["none", 0], desert: ["dust", 0.45], tundra: ["snow", 0.7], volcano: ["ash", 0.8] };
/** Wind on trees and grass per biome (sway units); a storm near doubles it. */
const STAGE_WIND: Record<BiomeName, number> = { tropic: -1.3, desert: -0.6, tundra: -1.1, volcano: -0.7 };

const FOV = 55;
/** The sea map uses tropic water everywhere; the stage's sea matches it. */
const WATER = BIOMES.tropic.water.map((c) => pack(rgb(c)));
/** Coarse ground around the island (the rest of the archipelago), in sea-map pixels per cell. */
const COARSE = 4;
/** How far past the island the walking stage still draws its neighbours, in sea-map pixels. */
const NEIGHBOURS = 70;
/** Camera: how far behind and above the captain, and how far to the right. */
const CAM_BACK = 112, CAM_UP = 27, CAM_SIDE = -12;
/** The captain keeps to the left of the trail, so what waits up it stays in view over the right shoulder. */
const CAP_SIDE = 8;
/** The step's encounter stands this share of a step up the trail from the captain's station. */
const AHEAD = 0.72;
/** How much the walking camera turns toward the encounter ahead (1) rather than down the trail (0). */
const LOOK_AT = 0.8;
/** Props smaller than this on screen (radius, framebuffer pixels) are skipped; under PROP_FULL_PX they use their LOD mesh. */
const PROP_MIN_PX = 3, PROP_FULL_PX = 16;

function pack(c: readonly number[]): number {
  return (c[0] << 16) | (c[1] << 8) | c[2];
}
function packHex(h: string): number {
  return pack(rgb(h));
}
const smooth = (u: number) => u * u * (3 - 2 * u);

interface Grid {
  /** Sea-map pixels per cell. */
  step: number;
  /** Top-left node, in sea-map pixels. */
  px0: number;
  py0: number;
  nx: number;
  ny: number;
  /** Node heights, in 3D units. */
  z: Float32Array;
  /** Drawable land cells: [cell index, colour A, colour B, on the trail corridor] … (a colour of -1 skips that triangle). */
  cells: Int32Array;
  /** Runs of sea along each row: [row, i0, i1, colour] … */
  sea: number[];
}

interface Prop {
  /** Wind weight: trees 1, bushes and tufts less, rock 0 (slice 16 sway). */
  sway?: number;
  mesh: Mesh3D;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
}

interface IslandBake {
  key: string;
  /** 3D units per sea-map pixel on this island. */
  S: number;
  /** Island centre in sea-map pixels: local 3D (0, 0). */
  ox: number;
  oy: number;
  /** Fine ground along the trail, the island's own ground, and the archipelago round it. */
  path: Grid;
  fine: Grid;
  coarse: Grid;
  /** The trail as a dense polyline in local units, with running length (and left/right branches when forked). */
  tx: Float32Array;
  ty: Float32Array;
  tlen: Float32Array;
  txL: Float32Array;
  tyL: Float32Array;
  tlenL: Float32Array;
  txR: Float32Array;
  tyR: Float32Array;
  tlenR: Float32Array;
  stepLen: number;
  props: Prop[];
  /** Pennants on the beach, in the project's colour. */
  beach: { x: number; y: number }[];
  sun: -1 | 1;
}

/** The trail as the ground sees it: sea-map polyline, its graded height, and a bucket index for nearest-point lookups. */
interface TrailShape {
  x: number[];
  y: number[];
  z: number[];
  /** Segment indices per BUCKET-pixel cell, row-major over the trail's box (`bx0`, `by0`, `bw` × `bh` cells). */
  buckets: (number[] | undefined)[];
  bx0: number;
  by0: number;
  bw: number;
  bh: number;
}

const BUCKET = 4;
/** Trail half-width and the bank it's graded into, in stage units. */
const PATH_HALF = 11, PATH_BANK = 16;
/** The fine corridor round the trail: its cell size and reach, in sea-map pixels. */
const PATH_CELL = 0.4, PATH_REACH = 4.2;
/** The fine corridor is drawn this near the camera (stage units); further on, the pixel grid's own trail takes over. */
const PATH_NEAR = 240;

/** Where 2D overlays hang: screen points the renderer draws over the 3D frame. */
export interface StageAnchors {
  /** Above the step's encounter (health bar, fork signs). */
  actorTop: { x: number; y: number } | null;
  /** Foot of the encounter (the shrine's beam, the camp's fire). */
  actorFoot: { x: number; y: number } | null;
  /** The sun on screen (or null when it's behind the camera). */
  sun: { x: number; y: number } | null;
  /** 0 → 1 over the landing fly-in; 1 once the camera is on the captain's shoulder. */
  landing: number;
}

const WF_CAPTAIN_PARTS: PartSpec[] = [
  ...HUMANOID_PARTS.slice(0, 5),
  { name: "armR", parent: 0, pivot: { top: 15 } },
];
/** One list for every creature; each uses the limbs it has (a crab has no tail), so all but the body are optional. */
const WF_CREATURE_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "legsL", parent: 0, pivot: "top", optional: true },
  { name: "legsR", parent: 0, pivot: "top", optional: true },
  { name: "head", parent: 0, pivot: "bottom", optional: true },
  { name: "tail", parent: 0, pivot: "bottom", optional: true },
  { name: "clawL", parent: 0, pivot: "bottom", optional: true },
  { name: "clawR", parent: 0, pivot: "bottom", optional: true },
];
/** The humanoid list for figures without every limb (the robed hermit, a ghost): limbs optional. */
const WF_FIGURE_PARTS: PartSpec[] = HUMANOID_PARTS.map((p, i) => (i ? { ...p, optional: true } : p));
const WF_CREATURE_SLOTS: CreatureSlots = { body: 0, legsL: 1, legsR: 2, head: 3, tail: 4, clawL: 5, clawR: 6 };

export class IslandStage3D {
  fb: Framebuffer3D;
  private W = 0;
  private H = 0;
  private bake: IslandBake | null = null;
  private readonly meshes = new Map<Model, Mesh3D>();
  private readonly rigs = new Map<Model, Map<number, { kind: "human" | "hover" | "creature"; kit: RigKit }>>();
  private readonly tents = new Map<string, Mesh3D>();
  private readonly debris = new Debris(36, mulberry32(31));
  private readonly debrisTick = new FxTicker();
  private readonly fog = new GroundFog(22, 13);
  private readonly fogTick = new FxTicker();
  private readonly flashes = new LightFlashPool(3);
  private readonly flashTick = new FxTicker();
  private cam: Cam3D | null = null;
  private readonly post = new PostFx(4);
  private readonly weather = new WeatherFx(120, 9);
  private readonly vfx = new VoxelParticles(32, 31);
  private readonly weatherTick = new FxTicker();
  private readonly vfxTick = new FxTicker();
  private prevHit = 0;
  private lastFoe: { isle: number; step: number; kit: RigKit; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> } | null = null;

  constructor(private readonly sim: WayfinderSim) {
    this.fb = new Framebuffer3D(1, 1);
    this.fb.enableGlow(true);
    this.fb.glowFloor = Infinity;
    this.fb.dither = 1;
  }

  resize(W: number, H: number): void {
    if (W === this.W && H === this.H) return;
    this.W = W;
    this.H = H;
    this.fb = ensureFB(this.fb, W, H, 40_000);
  }

  private mesh(m: Model): Mesh3D {
    let me = this.meshes.get(m);
    if (!me) {
      me = meshFromModel(m, 1, 1, true);
      this.meshes.set(m, me);
    }
    return me;
  }

  private tent(accent: string): Mesh3D {
    let me = this.tents.get(accent);
    if (!me) {
      me = meshFromModel(tentModel(accent), 1, 1, true);
      this.tents.set(accent, me);
    }
    return me;
  }

  // ── Elevation ──────────────────────────────────────────────────────────────

  /** Sea-map elevation at a fractional sea-map pixel (bilinear; below 0 is sea). */
  private elev(px: number, py: number): number {
    const E = this.sim.E;
    const x = Math.max(0, Math.min(WD - 1.001, px)), y = Math.max(0, Math.min(HD - 1.001, py));
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, o = y0 * WD + x0;
    const a = E[o] + (E[o + 1] - E[o]) * fx, b = E[o + WD] + (E[o + WD + 1] - E[o + WD]) * fx;
    return a + (b - a) * fy;
  }

  /** The island's own ground (stage units) at a sea-map point, before the trail is cut into it. */
  private natural(px: number, py: number, S: number): number {
    const e = this.elev(px, py);
    if (e <= 0) return Math.max(-14, e * 40);
    const detail = (fbm(px * 0.22, py * 0.22, 7) - 0.5) * Math.min(1, e * 2.2);
    return 1.5 + (e * RELIEF * 1.15 + detail * 3.4) * S;
  }

  /** The trail's height at the point `nearTrail` last found. */
  private nearZ = 0;

  /**
   * Distance (sea-map pixels) from a point to the trail, leaving the trail's
   * height at the nearest point in `nearZ`. Only segments within a bucket of
   * the point are searched, so anything further than BUCKET is Infinity.
   * The bake calls this several times a ground node, so it allocates nothing.
   */
  private nearTrail(tr: TrailShape, px: number, py: number): number {
    const bx = Math.floor(px / BUCKET) - tr.bx0, by = Math.floor(py / BUCKET) - tr.by0;
    this.nearZ = 0;
    if (bx < -1 || by < -1 || bx > tr.bw || by > tr.bh) return Infinity;
    const xs = tr.x, ys = tr.y, zs = tr.z, last = xs.length - 1;
    let best = Infinity;
    for (let j = Math.max(0, by - 1); j <= Math.min(tr.bh - 1, by + 1); j++) {
      for (let i = Math.max(0, bx - 1); i <= Math.min(tr.bw - 1, bx + 1); i++) {
        const list = tr.buckets[j * tr.bw + i];
        if (!list) continue;
        for (let n = 0; n < list.length; n++) {
          const k = list[n];
          if (k >= last) continue;
          // Distance to the segment k → k + 1.
          const ax = xs[k], ay = ys[k], sx = xs[k + 1] - ax, sy = ys[k + 1] - ay, l2 = sx * sx + sy * sy || 1;
          const u = Math.max(0, Math.min(1, ((px - ax) * sx + (py - ay) * sy) / l2));
          const qx = ax + sx * u - px, qy = ay + sy * u - py, d2 = qx * qx + qy * qy;
          if (d2 < best) {
            best = d2;
            this.nearZ = zs[k] + (zs[k + 1] - zs[k]) * u;
          }
        }
      }
    }
    return Math.sqrt(best);
  }

  /** Nearest trail across all branches, leaving the closest branch's height in `nearZ`. */
  private nearTrails(trails: readonly TrailShape[], px: number, py: number): number {
    if (trails.length === 1) return this.nearTrail(trails[0], px, py);
    let best = Infinity, bestZ = 0;
    for (let i = 0; i < trails.length; i++) {
      const d = this.nearTrail(trails[i], px, py);
      if (d < best) {
        best = d;
        bestZ = this.nearZ;
      }
    }
    this.nearZ = bestZ;
    return best;
  }

  /** Ground height with the trail graded in: level across its width, banked into the slope beside it. */
  private ground(px: number, py: number, S: number, trails: readonly TrailShape[]): number {
    const n = this.natural(px, py, S), du = this.nearTrails(trails, px, py) * S;
    if (du >= PATH_HALF + PATH_BANK) return n;
    const w = du < PATH_HALF ? 1 : 1 - smooth((du - PATH_HALF) / PATH_BANK);
    return n + (this.nearZ - n) * w;
  }

  /** Ground height under a local 3D point. */
  groundAt(lx: number, ly: number): number {
    const b = this.bake!;
    return Math.max(0, this.ground(b.ox + lx / b.S, b.oy - ly / b.S, b.S, this.trails));
  }

  private trails: TrailShape[] = [];

  // ── Bake ───────────────────────────────────────────────────────────────────

  private biomeAt(px: number, py: number): BiomeName {
    let best: BiomeName = "tropic", bd = Infinity;
    for (const is of this.sim.all) {
      const d = (is.x - px) ** 2 + (is.y - py) ** 2;
      if (d < bd) {
        bd = d;
        best = is.biome;
      }
    }
    return best;
  }

  private seaColour(px: number, py: number): number {
    const NEAR = this.sim.NEAR, o = Math.max(0, Math.min(HD - 1, py | 0)) * WD + Math.max(0, Math.min(WD - 1, px | 0));
    const n = NEAR[o];
    return n > 0.75 ? WATER[3] : n > 0.35 ? WATER[2] : n > 0 ? WATER[1] : WATER[0];
  }

  /**
   * A grid of ground cells over a sea-map rectangle. `keep` picks the cells
   * this grid draws (the others belong to a finer one); `mark` paints the
   * trail (2) and its worn edge (1). Only kept cells' nodes are evaluated.
   */
  private buildGrid(
    px0: number, py0: number, px1: number, py1: number, step: number, S: number, sun: -1 | 1,
    o: { biome: (px: number, py: number) => BiomeName; height: (px: number, py: number) => number; keep?: (px: number, py: number) => boolean; mark?: (px: number, py: number) => number; corridor?: (px: number, py: number) => boolean; sea: boolean; flatAlbedo?: boolean },
  ): Grid {
    const nx = Math.max(2, Math.ceil((px1 - px0) / step) + 1), ny = Math.max(2, Math.ceil((py1 - py0) / step) + 1);
    const z = new Float32Array(nx * ny).fill(NaN), e = new Float32Array(nx * ny).fill(NaN);
    const node = (k: number) => {
      if (Number.isNaN(z[k])) {
        const px = px0 + (k % nx) * step, py = py0 + Math.floor(k / nx) * step;
        e[k] = this.elev(px, py);
        z[k] = o.height(px, py);
      }
    };
    // Light from the sun's side, high: slopes facing it are bright.
    const lx = sun * 0.55, ly = 0.35, lz = 0.76, cs = step * S;
    const flatAlb = Boolean(o.flatAlbedo);
    const cells: number[] = [], sea: number[] = [];
    for (let j = 0; j < ny - 1; j++) {
      let run = -1, runC = -1;
      for (let i = 0; i < nx - 1; i++) {
        const k = j * nx + i, pxc = px0 + (i + 0.5) * step, pyc = py0 + (j + 0.5) * step;
        const keep = o.keep ? o.keep(pxc, pyc) : true;
        let seaC = -1;
        if (keep) {
          node(k);
          node(k + 1);
          node(k + nx);
          node(k + nx + 1);
          const emin = Math.min(e[k], e[k + 1], e[k + nx], e[k + nx + 1]);
          // Sea under the cell (coastal land cells keep it, so the shore meets the water).
          if (o.sea && emin <= 0.02) seaC = this.seaColour(pxc, pyc);
        }
        if (seaC !== runC || run < 0) {
          if (run >= 0 && runC >= 0) sea.push(j, run, i, runC);
          run = i;
          runC = seaC;
        }
        if (!keep) continue;
        const zs = [z[k], z[k + 1], z[k + nx + 1], z[k + nx]];
        if (Math.max(...zs) <= 0.5) continue;
        const biome = o.biome(pxc, pyc), bands = BIOMES[biome].bands, em = (e[k] + e[k + 1] + e[k + nx] + e[k + nx + 1]) / 4;
        const path = o.mark ? o.mark(pxc, pyc) : 0;
        const col = [-1, -1];
        for (let t = 0; t < 2; t++) {
          // Triangle 00-10-11 or 00-11-01; local +y is north (sea-map y runs south).
          const zA = zs[0], zB = t ? zs[2] : zs[1], zC = t ? zs[3] : zs[2];
          if (Math.max(zA, zB, zC) <= 0.5) continue;
          const ux = cs, uy = t ? -cs : 0, uz = zB - zA, vx = t ? 0 : cs, vy = -cs, vz = zC - zA;
          let nxv = uy * vz - uz * vy, nyv = uz * vx - ux * vz, nzv = ux * vy - uy * vx;
          if (nzv < 0) {
            nxv = -nxv;
            nyv = -nyv;
            nzv = -nzv;
          }
          const nl = Math.hypot(nxv, nyv, nzv) || 1;
          const h = hash2(Math.round(pxc * 4) + t, Math.round(pyc * 4), 9);
          // Steep faces are bare rock whatever the height.
          const steep = nzv / nl < 0.55;
          const q = em + (h - 0.5) * 0.06;
          const band = steep && em > 0.08 ? 3 : q < 0.1 ? 0 : q < 0.34 ? 1 : q < 0.6 ? 2 : q < 0.82 ? 3 : 4;
          let c: string;
          if (flatAlb) {
            c = h < 0.22 ? lerpHex(bands[band][1], bands[band][0], 0.35) : h > 0.78 ? lerpHex(bands[band][1], bands[band][2], 0.35) : bands[band][1];
            if (band === 2 && h < 0.18) c = lerpHex(bands[band][1], bands[band][0], 0.45);
            if (biome === "volcano" && band === 1) c = lerpHex(c, bands[0][1], 0.45 + h * 0.35);
            if (path) {
              const p = bands[STAGE_FLOOR[biome][1]];
              c = path === 2 ? lerpHex(p[1], p[2], h < 0.45 ? 0.1 : 0.5) : lerpHex(p[0], INK, 0.18);
            }
          } else {
            const d = (nxv * lx + nyv * ly + nzv * lz) / nl;
            const shade = d > 0.9 ? 2 : d > 0.68 ? 1 : 0;
            c = bands[band][shade];
            if (band === 2 && h < 0.18) c = bands[band][0];
            if (biome === "volcano" && band === 1) c = lerpHex(c, bands[0][shade], 0.45 + h * 0.35);
            if (path) {
              const p = bands[STAGE_FLOOR[biome][1]];
              c = path === 2 ? p[Math.min(2, shade + (h < 0.3 ? 0 : 1))] : lerpHex(p[0], INK, 0.2);
            }
          }
          col[t] = packHex(c);
        }
        if (col[0] >= 0 || col[1] >= 0) cells.push(k, col[0], col[1], o.corridor?.(pxc, pyc) ? 1 : 0);
      }
      if (run >= 0 && runC >= 0) sea.push(j, run, nx - 1, runC);
    }
    for (let k = 0; k < z.length; k++) if (Number.isNaN(z[k])) z[k] = 0;
    return { step, px0, py0, nx, ny, z, cells: Int32Array.from(cells), sea };
  }

  /** The trail: from the beach where the boat put in, spiralling up to the summit. */
  private traceTrail(ox: number, oy: number, r: number, seed: number): { x: number[]; y: number[] } {
    const sim = this.sim;
    // The summit: the highest point near the centre.
    let kx = ox, ky = oy, ke = -1;
    for (let y = Math.round(oy - r); y <= oy + r; y++) {
      for (let x = Math.round(ox - r); x <= ox + r; x++) {
        const ev = this.elev(x, y);
        if (ev > ke) {
          ke = ev;
          kx = x;
          ky = y;
        }
      }
    }
    // The beach: start no further out than the island's own shallows (so a neighbour in between
    // can't claim it), then walk toward the summit until the ground rises out of the sea.
    const dl0 = Math.hypot(kx - sim.boat.x, ky - sim.boat.y) || 1, start = Math.min(dl0, r * 1.7);
    let bx = kx + ((sim.boat.x - kx) / dl0) * start, by = ky + ((sim.boat.y - ky) / dl0) * start;
    const ux = (kx - bx) / start, uy = (ky - by) / start;
    for (let i = 0; i < start * 4 && this.elev(bx, by) < 0.07; i++) {
      bx += ux * 0.25;
      by += uy * 0.25;
    }
    // Spiral in: radius shrinks from the beach to the summit while the angle sweeps round.
    const a0 = Math.atan2(by - ky, bx - kx), r0 = Math.hypot(bx - kx, by - ky);
    const turn = (hash2(seed, 5, 3) < 0.5 ? -1 : 1) * Math.PI * (1.05 + hash2(seed, 6, 3) * 0.35);
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i <= 160; i++) {
      const u = i / 160, a = a0 + turn * smooth(Math.min(1, u * 1.05)), rr = r0 * (1 - u) ** 1.15;
      let x = kx + Math.cos(a) * rr, y = ky + Math.sin(a) * rr;
      // Keep the trail on land: pull points that land in the sea toward the summit.
      for (let k = 0; k < 12 && this.elev(x, y) < 0.06; k++) {
        x += (kx - x) * 0.12;
        y += (ky - y) * 0.12;
      }
      xs.push(x);
      ys.push(y);
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < xs.length - 1; i++) {
        xs[i] = (xs[i - 1] + xs[i] * 2 + xs[i + 1]) / 4;
        ys[i] = (ys[i - 1] + ys[i] * 2 + ys[i + 1]) / 4;
      }
    }
    return { x: xs, y: ys };
  }

  /** The trail's graded height: the ground along it, smoothed and never dipping, so the walk only climbs. */
  private shapeTrail(xs: number[], ys: number[], S: number): TrailShape {
    const n = xs.length;
    let z = xs.map((x, i) => this.natural(x, ys[i], S));
    for (let pass = 0; pass < 3; pass++) z = z.map((_, i) => {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - 6); k <= Math.min(n - 1, i + 6); k++) {
        s += z[k];
        c++;
      }
      return s / c;
    });
    z[0] = Math.max(2.5, z[0]);
    for (let i = 1; i < n; i++) z[i] = Math.max(z[i], z[i - 1]);
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < n; i++) {
      bx0 = Math.min(bx0, Math.floor(xs[i] / BUCKET));
      by0 = Math.min(by0, Math.floor(ys[i] / BUCKET));
      bx1 = Math.max(bx1, Math.floor(xs[i] / BUCKET));
      by1 = Math.max(by1, Math.floor(ys[i] / BUCKET));
    }
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    const buckets: (number[] | undefined)[] = new Array(bw * bh);
    for (let i = 0; i < n; i++) {
      // A segment can sit in two buckets; file it under both ends.
      for (const k of [i, Math.min(n - 1, i + 1)]) {
        const key = (Math.floor(ys[k] / BUCKET) - by0) * bw + Math.floor(xs[k] / BUCKET) - bx0, list = buckets[key];
        if (!list) buckets[key] = [i];
        else if (list[list.length - 1] !== i) list.push(i);
      }
    }
    return { x: xs, y: ys, z, buckets, bx0, by0, bw, bh };
  }

  private bakeIsland(e: Expedition): IslandBake {
    const sim = this.sim, is = sim.all.find((i) => i.i === e.isleIndex) ?? sim.islands[0];
    const forkIdx = e.routes ? e.deck.indexOf("fork") : -1;
    // The trail starts from where the boat put in, so a landing further along the same camera row rebakes it.
    const key = `${e.isleIndex}|${forkIdx}|${this.W}|${this.H}|${sim.camX}|${sim.camY}|${Math.round(sim.boat.x)}|${Math.round(sim.boat.y)}`;
    if (this.bake?.key === key) return this.bake;
    const ox = is.x, oy = is.y, r = is.r;
    // A pending fork adds a station when a route is chosen: reserve it now so the trail never rebakes mid-walk.
    const N = Math.max(1, e.deck.length + (e.routes && forkIdx >= e.step ? 1 : 0));
    const raw = this.traceTrail(ox, oy, r, is.i);
    let lenPx = 0;
    for (let i = 1; i < raw.x.length; i++) lenPx += Math.hypot(raw.x[i] - raw.x[i - 1], raw.y[i] - raw.y[i - 1]);
    // Scale the island so each step is a comfortable walk, whatever the island's size.
    const S = Math.max(9, Math.min(17, (N * 96) / Math.max(1, lenPx)));
    const toLocal = (shape: TrailShape) => {
      const m = shape.x.length, lx = new Float32Array(m), ly = new Float32Array(m), ls = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        lx[i] = (shape.x[i] - ox) * S;
        ly[i] = -(shape.y[i] - oy) * S;
        if (i) ls[i] = ls[i - 1] + Math.hypot(lx[i] - lx[i - 1], ly[i] - ly[i - 1]);
      }
      return { lx, ly, ls };
    };
    const tr = this.shapeTrail(raw.x, raw.y, S);
    const sun: -1 | 1 = hash2(e.isleIndex, 3, 77) < 0.5 ? 1 : -1;
    const n = tr.x.length;
    const { lx: tx, ly: ty, ls: tlen } = toLocal(tr);
    const stepLen = tlen[n - 1] / (N - 1 + AHEAD + 0.12);
    const sSplit = forkIdx >= 0 ? (forkIdx + AHEAD) * stepLen : 0;
    const sJoin = forkIdx >= 0 ? Math.min(tlen[n - 1] * 0.92, (forkIdx + 2.75) * stepLen) : 0;
    const hasFork = forkIdx >= 0 && sJoin > sSplit + stepLen * 0.7;
    const buildBranch = (side: -1 | 1): { shape: TrailShape; j0: number; j1: number } => {
      const xs = raw.x.slice(), ys = raw.y.slice();
      let iLo = n, iHi = -1, j0 = 0, j1 = 0;
      for (let i = 1; i < n - 1; i++) {
        const s = tlen[i];
        if (s <= sSplit || s >= sJoin) continue;
        const u = (s - sSplit) / (sJoin - sSplit);
        const off = Math.pow(Math.sin(Math.PI * u), 0.85) * 32;
        const a = Math.max(0, i - 3), c = Math.min(n - 1, i + 3);
        const fx = raw.x[c] - raw.x[a], fy = raw.y[c] - raw.y[a], fl = Math.hypot(fx, fy) || 1;
        // Stage left (-dy, dx) maps to (fy, -fx) in sea-map coords; right maps to (-fy, fx).
        const nx = (-side * fy) / fl, ny = (side * fx) / fl;
        let px = raw.x[i] + nx * (off / S), py = raw.y[i] + ny * (off / S);
        for (let k = 0; k < 10 && this.elev(px, py) < 0.08; k++) {
          px += (raw.x[i] - px) * 0.18;
          py += (raw.y[i] - py) * 0.18;
        }
        xs[i] = px;
        ys[i] = py;
        if (i < iLo) iLo = i;
        if (i > iHi) iHi = i;
      }
      if (iHi >= iLo) {
        const a = Math.max(1, iLo - 2), bIdx = Math.min(n - 2, iHi + 2);
        j0 = Math.max(0, a - 1);
        j1 = Math.min(n - 1, bIdx + 1);
        for (let pass = 0; pass < 2; pass++) {
          const px = xs.slice(), py = ys.slice();
          for (let i = a; i <= bIdx; i++) {
            xs[i] = (px[i - 1] + px[i] * 2 + px[i + 1]) / 4;
            ys[i] = (py[i - 1] + py[i] * 2 + py[i + 1]) / 4;
            for (let k = 0; k < 6 && this.elev(xs[i], ys[i]) < 0.08; k++) {
              xs[i] += (raw.x[i] - xs[i]) * 0.18;
              ys[i] += (raw.y[i] - ys[i]) * 0.18;
            }
          }
        }
      }
      return { shape: this.shapeTrail(xs, ys, S), j0, j1 };
    };
    const alignBranchLen = (ls: Float32Array, ref: Float32Array, j0: number, j1: number) => {
      if (j1 <= j0) return;
      const r0 = ref[j0], rSpan = ref[j1] - r0;
      const b0 = ls[j0], bSpan = ls[j1] - b0 || 1;
      for (let i = 0; i <= j0; i++) ls[i] = ref[i];
      for (let i = j0 + 1; i < j1; i++) ls[i] = r0 + ((ls[i] - b0) / bSpan) * rSpan;
      for (let i = j1; i < ls.length; i++) ls[i] = ref[i];
    };
    const brL = hasFork ? buildBranch(-1) : null;
    const brR = hasFork ? buildBranch(1) : null;
    const trL = brL ? brL.shape : tr;
    const trR = brR ? brR.shape : tr;
    const { lx: txL, ly: tyL, ls: tlenL } = brL ? toLocal(trL) : { lx: tx, ly: ty, ls: tlen };
    const { lx: txR, ly: tyR, ls: tlenR } = brR ? toLocal(trR) : { lx: tx, ly: ty, ls: tlen };
    if (brL) alignBranchLen(tlenL, tlen, brL.j0, brL.j1);
    if (brR) alignBranchLen(tlenR, tlen, brR.j0, brR.j1);
    this.trails = hasFork ? [trL, trR] : [tr];

    const height = (px: number, py: number) => this.ground(px, py, S, this.trails);
    // A grid cell asks keep, mark and corridor about the same centre: answer repeats from the last lookup.
    let lastX = NaN, lastY = NaN, lastD = 0;
    const dist = (px: number, py: number) => {
      if (px !== lastX || py !== lastY) {
        lastX = px;
        lastY = py;
        lastD = this.nearTrails(this.trails, px, py);
      }
      return lastD;
    };
    const isleBiome = () => is.biome;

    // The trail's corridor at half a sea-map pixel, with the path painted in.
    let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
    for (const shape of this.trails) {
      for (let i = 0; i < shape.x.length; i++) {
        tx0 = Math.min(tx0, shape.x[i]);
        ty0 = Math.min(ty0, shape.y[i]);
        tx1 = Math.max(tx1, shape.x[i]);
        ty1 = Math.max(ty1, shape.y[i]);
      }
    }
    const pathHalfPx = PATH_HALF / S, edgePx = (PATH_HALF + 3.5) / S;
    const path = this.buildGrid(Math.floor(tx0 - PATH_REACH), Math.floor(ty0 - PATH_REACH), tx1 + PATH_REACH, ty1 + PATH_REACH, PATH_CELL, S, sun, {
      biome: isleBiome,
      height,
      keep: (px, py) => dist(px, py) < PATH_REACH,
      mark: (px, py) => {
        const d = dist(px, py);
        return d < pathHalfPx ? 2 : d < edgePx ? 1 : 0;
      },
      corridor: () => true,
      sea: false,
      flatAlbedo: true,
    });
    // The whole island at a pixel a cell; its trail corridor is drawn only beyond PATH_NEAR.
    const reach = Math.ceil(r * 1.45) + 3;
    const fx0 = ox - reach, fy0 = oy - reach, fx1 = ox + reach, fy1 = oy + reach;
    const fine = this.buildGrid(fx0, fy0, fx1, fy1, 1, S, sun, {
      biome: isleBiome,
      height,
      mark: (px, py) => {
        const d = dist(px, py);
        return d < pathHalfPx + 0.25 ? 2 : 0;
      },
      corridor: (px, py) => dist(px, py) < PATH_REACH - 0.8,
      sea: true,
      flatAlbedo: true,
    });
    // The archipelago round it, coarse: the neighbours, and the whole sea view the fly-in starts from.
    const cx0 = Math.max(0, Math.min(sim.camX, ox - NEIGHBOURS)), cy0 = Math.max(0, Math.min(sim.camY, oy - NEIGHBOURS));
    const cx1 = Math.min(WD - 1, Math.max(sim.camX + this.W, ox + NEIGHBOURS)), cy1 = Math.min(HD - 1, Math.max(sim.camY + this.H, oy + NEIGHBOURS));
    const coarse = this.buildGrid(Math.floor(cx0 / COARSE) * COARSE, Math.floor(cy0 / COARSE) * COARSE, cx1, cy1, COARSE, S, sun, {
      biome: (px, py) => this.biomeAt(px, py),
      height: (px, py) => this.natural(px, py, S),
      keep: (px, py) => !(px > fx0 + 1 && px < fx1 - 1 && py > fy0 + 1 && py < fy1 - 1),
      sea: true,
    });

    // Scenery: trees by the shore and on the slopes, boulders and crags up high, tufts along the trail.
    const set = buildScenery(is.biome, is.i), props: Prop[] = [];
    const density = { tropic: 0.1, desert: 0.045, tundra: 0.085, volcano: 0.06 }[is.biome];
    let crags = 0;
    const pick = (list: Mesh3D[], h: number) => list[Math.floor(h * 997) % list.length];
    for (let py = Math.ceil(oy - reach); py < oy + reach; py++) {
      for (let px = Math.ceil(ox - reach); px < ox + reach; px++) {
        const ev = this.elev(px, py);
        if (ev < 0.05) continue;
        const h = hash2(px, py, is.i * 7 + 1), jx = px + hash2(px, py, 3) - 0.5, jy = py + hash2(px, py, 4) - 0.5;
        const du = dist(jx, jy) * S, yaw = hash2(px, py, 5) * 6.283, sc = 0.85 + hash2(px, py, 11) * 0.4;
        const at = (mesh: Mesh3D, scale: number, sway = 0) => props.push({ mesh, x: (jx - ox) * S, y: -(jy - oy) * S, z: 0, yaw, scale, sway });
        if (du < PATH_HALF + 2) continue;
        if (du < PATH_HALF + PATH_BANK) {
          if (h < 0.35) at(pick(set.tuft, h), sc, 0.6);
          else if (h < 0.42) at(pick(set.rock, h), sc * 0.5);
          continue;
        }
        if (ev > 0.55 && crags < 7 && h < 0.03 && du > 70) {
          crags++;
          at(pick(set.crag, h * 30), 0.8 + hash2(px, py, 9) * 0.7);
          continue;
        }
        if (h < 0.025) at(pick(set.rock, h * 40), sc);
        else if (ev > 0.62) {
          if (h < 0.1) at(pick(set.rock, h * 10), sc * 1.2);
        } else if (ev < 0.17) {
          if (h < 0.025 + density * 0.9) at(pick(set.low, h * 13), sc, 1);
        } else if (h < 0.025 + density) at(pick(set.mid, h * 17), sc, 1);
        else if (h < 0.025 + density * 1.7) at(pick(set.bush, h * 19), sc, 0.5);
      }
    }
    const bake: IslandBake = { key, S, ox, oy, path, fine, coarse, tx, ty, tlen, txL, tyL, tlenL, txR, tyR, tlenR, stepLen, props, beach: [], sun };
    this.bake = bake;
    // Seat everything on the ground now the trail is shaped, then bake contact AO underneath.
    for (const p of props) p.z = this.groundAt(p.x, p.y) - 1.5;
    this.shadePropAO(path, props, ox, oy, S);
    this.shadePropAO(fine, props, ox, oy, S);
    const beach = this.along(0.35 * stepLen);
    bake.beach = [-1, 1].map((sgn) => ({ x: beach.x - beach.dy * sgn * 24, y: beach.y + beach.dx * sgn * 24 }));
    return bake;
  }

  /** Darken ground cells under trees, bushes, boulders and crags once per island bake. */
  private shadePropAO(grid: Grid, props: readonly Prop[], ox: number, oy: number, S: number): void {
    const cells = grid.cells, nx = grid.nx, cs = grid.step * S;
    const pxBase = (grid.px0 - ox) * S, pyBase = -(grid.py0 - oy) * S, half = cs * 0.5;
    for (let c = 0; c < cells.length; c += 4) {
      const k = cells[c], i = k % nx, j = (k - i) / nx;
      const cx = pxBase + i * cs + half, cy = pyBase - j * cs - half;
      let ao = 1;
      for (let pIdx = 0; pIdx < props.length; pIdx++) {
        const p = props[pIdx];
        const rad = p.mesh.rad * p.scale;
        if (rad <= 5) continue;
        const rAO = rad * 1.1;
        const dx = cx - p.x, dy = cy - p.y, d2 = dx * dx + dy * dy;
        if (d2 >= rAO * rAO) continue;
        const u = 1 - Math.sqrt(d2) / rAO;
        ao *= 1 - 0.58 * u * u;
      }
      if (ao >= 0.99) continue;
      const shade = (col: number) => {
        if (col < 0) return col;
        return (Math.round(((col >> 16) & 255) * ao) << 16) | (Math.round(((col >> 8) & 255) * ao) << 8) | Math.round((col & 255) * ao);
      };
      cells[c + 1] = shade(cells[c + 1]);
      cells[c + 2] = shade(cells[c + 2]);
    }
  }

  /** Public trail query at running length `s` along `branch` (`-1` left, `0` center, `1` right). */
  trailAt(s: number, branch: -1 | 0 | 1 = 0): { x: number; y: number; dx: number; dy: number } {
    return this.along(s, branch);
  }

  /** Stage-space distance between expedition steps on the current baked island. */
  get trailStepLen(): number {
    return this.bake?.stepLen ?? 0;
  }

  /** A point on the trail (or chosen fork branch) at running length `s`, with its heading. */
  private along(s: number, branch: -1 | 0 | 1 = 0): { x: number; y: number; dx: number; dy: number } {
    const b = this.bake!;
    const tx = branch < 0 ? b.txL : branch > 0 ? b.txR : b.tx;
    const ty = branch < 0 ? b.tyL : branch > 0 ? b.tyR : b.ty;
    const tlen = branch < 0 ? b.tlenL : branch > 0 ? b.tlenR : b.tlen;
    const n = tlen.length;
    s = Math.max(0, Math.min(tlen[n - 1], s));
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (tlen[m] <= s) lo = m;
      else hi = m;
    }
    const seg = tlen[hi] - tlen[lo] || 1, f = (s - tlen[lo]) / seg;
    const x = tx[lo] + (tx[hi] - tx[lo]) * f, y = ty[lo] + (ty[hi] - ty[lo]) * f;
    // Heading from a stretch of trail ahead, so the camera turns smoothly round the bends.
    const a = Math.max(0, lo - 3), z = Math.min(n - 1, hi + 6);
    const hx = tx[z] - tx[a], hy = ty[z] - ty[a], hl = Math.hypot(hx, hy) || 1;
    return { x, y, dx: hx / hl, dy: hy / hl };
  }

  // ── Frame ──────────────────────────────────────────────────────────────────

  /**
   * Draw the stage into `fb` and return where the 2D overlays go. `horizon`
   * is the screen row the horizon should sit on (below the step card).
   */
  render(e: Expedition, horizon: number, shake: { x: number; y: number }, stormy = false): StageAnchors {
    const sim = this.sim, fb = this.fb, W = this.W, H = this.H, t = sim.t;
    const b = this.bakeIsland(e), S = b.S, br = e.forkChoice;
    const sky = STAGE_SKY[e.biome], fogHex = lerpHex(sky[1], STAGE_FOG[e.biome], 0.5);
    const [hr, hg, hb] = rgb(fogHex), [zr, zg, zb] = rgb(lerpHex(sky[0], INK, 0.45));

    // Where the captain is: between the last station and this one while walking.
    const sCap = (e.step - e.walk / WALK_FRAMES) * b.stepLen + 0.06 * b.stepLen;
    const mid = this.along(sCap, br), px = -mid.dy, py = mid.dx;
    const cap = { ...mid, x: mid.x + px * CAP_SIDE, y: mid.y + py * CAP_SIDE }, capZ = this.groundAt(cap.x, cap.y);

    // The walking camera: behind the captain's right shoulder, pitched so the horizon sits on `horizon`.
    // It looks toward the encounter ahead (mostly) rather than straight down the trail, so a foe around
    // a bend of the spiral stays in frame. The aim point slides with the walk, so the view turns smoothly.
    const look = this.along((e.step - e.walk / WALK_FRAMES + AHEAD) * b.stepLen, br);
    let vx = look.x - mid.x, vy = look.y - mid.y;
    const vl = Math.hypot(vx, vy);
    if (vl > 1) {
      vx = (vx / vl) * LOOK_AT + mid.dx * (1 - LOOK_AT);
      vy = (vy / vl) * LOOK_AT + mid.dy * (1 - LOOK_AT);
      const l = Math.hypot(vx, vy) || 1;
      vx /= l;
      vy /= l;
    } else {
      vx = mid.dx;
      vy = mid.dy;
    }
    const focalScreen = H / 2 / Math.tan((FOV * Math.PI) / 360);
    const pitch = Math.atan((horizon - H / 2) / focalScreen);
    const ex = mid.x - vx * CAM_BACK - vy * CAM_SIDE + shake.x, ey = mid.y - vy * CAM_BACK + vx * CAM_SIDE;
    const ez = Math.max(capZ + CAM_UP, this.groundAt(ex, ey) + 14) + shake.y;
    const walkEye = { x: ex, y: ey, z: ez };
    const walkTarget = { x: ex + vx * 100, y: ey + vy * 100, z: ez + Math.tan(pitch) * 100 };

    // Landing: dive from straight overhead, framed like the sea view, to the shoulder.
    const land = e.step === 0 ? Math.min(1, e.t / LANDING_FRAMES) : 1;
    let eye = walkEye, target = walkTarget, far = 1300;
    if (land < 1) {
      const h0 = (H * S) / 2 / Math.tan((FOV * Math.PI) / 360);
      const tx0 = (sim.camX + W / 2 - b.ox) * S, ty0 = -(sim.camY + H / 2 - b.oy) * S;
      const u = smooth(smooth(land)), v = smooth(Math.min(1, land * 1.35));
      const eye0 = { x: tx0, y: ty0 - h0 * 0.002, z: h0 };
      eye = { x: eye0.x + (walkEye.x - eye0.x) * v, y: eye0.y + (walkEye.y - eye0.y) * v, z: eye0.z + (walkEye.z - eye0.z) * u };
      target = { x: tx0 + (walkTarget.x - tx0) * v, y: ty0 + (walkTarget.y - ty0) * v, z: walkTarget.z * v };
      far = Math.max(1300, h0 * 1.6 * (1 - u) + 1300);
    }
    const cam = makeCam3D(eye, target, fb.w, fb.h, FOV, 6, far);
    this.cam = cam;

    // Sky gradient down to the horizon row, then fog that thickens into it.
    const horRow = this.horizonRow(cam);
    fb.clearSky(zr, zg, zb, hr, hg, hb, Math.max(0.05, Math.min(1, horRow / fb.h)));
    fb.fogR = hr;
    fb.fogG = hg;
    fb.fogB = hb;
    this.post.setGrade(fb, e.mood === "lost" ? LOST_GRADE : STAGE_GRADE[e.biome]);
    fb.fogStart = land < 1 ? 1e9 : 340;
    fb.fogEnd = land < 1 ? 2e9 : 1150;
    if (land < 1 && land > 0.7) {
      const k = (land - 0.7) / 0.3;
      fb.fogStart = 340 + (1 - k) * 6000;
      fb.fogEnd = 1150 + (1 - k) * 8000;
    }

    // Encounter position, dynamic sun direction, live LightRig, point lights and coastal mist.
    const day = Math.max(0, Math.min(1, sim.clock / DAY_FRAMES));
    const dusk = Math.max(0, (day - 0.55) / 0.45);
    const sd = { x: b.sun * 0.8 - cap.dx * 0.2, y: 0.6 };
    const sunZ = Math.max(0.24, 0.82 - day * 0.48);
    const sunL = Math.hypot(sd.x, sd.y, sunZ) || 1;
    const sunDirX = sd.x / sunL, sunDirY = sd.y / sunL, sunDirZ = sunZ / sunL;
    const fillL = Math.hypot(sunDirX * 0.7, sunDirY * 0.7, 0.55) || 1;
    const fillDirX = (-sunDirX * 0.7) / fillL, fillDirY = (-sunDirY * 0.7) / fillL, fillDirZ = 0.55 / fillL;

    const biomeLight = e.biome === "desert"
      ? { s: [1.18, 1.02, 0.82], a: [0.44, 0.40, 0.36], g: [0.36, 0.28, 0.18], f: [0.18, 0.26, 0.40] }
      : e.biome === "tundra"
        ? { s: [0.98, 1.04, 1.12], a: [0.46, 0.52, 0.62], g: [0.34, 0.38, 0.46], f: [0.22, 0.28, 0.38] }
        : e.biome === "volcano"
          ? { s: [1.04, 0.78, 0.60], a: [0.34, 0.30, 0.34], g: [0.44, 0.18, 0.10], f: [0.16, 0.18, 0.24] }
          : { s: [1.12, 1.04, 0.90], a: [0.42, 0.47, 0.50], g: [0.30, 0.32, 0.22], f: [0.18, 0.26, 0.36] };
    let [sr, sg, sb0] = biomeLight.s;
    let [ar0, ag0, ab0] = biomeLight.a;
    let [gr0, gg0, gb0] = biomeLight.g;
    let [fr0, fg0, fb0] = biomeLight.f;
    if (e.mood === "lost") {
      sr = 0.68; sg = 0.78; sb0 = 1.05;
      ar0 = 0.28; ag0 = 0.34; ab0 = 0.46;
      gr0 = 0.18; gg0 = 0.22; gb0 = 0.30;
      fr0 = 0.18; fg0 = 0.24; fb0 = 0.36;
    } else {
      const duskDim = 1 - 0.18 * dusk;
      sr *= (1 + 0.16 * dusk) * duskDim;
      sg *= (1 - 0.12 * dusk) * duskDim;
      sb0 *= (1 - 0.36 * dusk) * duskDim;
      if (stormy) {
        sr *= 0.62; sg *= 0.62; sb0 *= 0.65;
        ar0 += 0.06; ag0 += 0.08; ab0 += 0.12;
      }
    }

    const vfxRes = this.vfxTick.tick(t, e.isleIndex);
    if (vfxRes.reset) {
      this.vfx.clear();
      this.debris.clear();
      this.fog.clear();
      this.prevHit = 0;
      this.lastFoe = null;
    }
    const flashRes = this.flashTick.tick(t, e.isleIndex);
    if (flashRes.reset) this.flashes.clear();
    else if (flashRes.steps > 0) this.flashes.step(flashRes.steps);

    const sAct = e.step * b.stepLen + AHEAD * b.stepLen;
    const act = this.along(sAct, br), actZ = this.groundAt(act.x, act.y), actKind = kindAt(e), actFight = isFight(actKind);
    if (actFight && e.hit > this.prevHit && !sim.calm) {
      this.flashes.add(act.x, act.y, actZ + 12, 1.0, 0.72, 0.28, 0.65, 12, 95);
    }
    const points: RigPointLight[] = [];
    if (actKind === "camp") {
      const epx = -act.dy, epy = act.dx;
      const fx = act.x - epx * 8, fy = act.y - epy * 8, fz = this.groundAt(fx, fy);
      const flk = sim.calm ? 1 : 0.92 + 0.08 * Math.sin(t * 0.31);
      const campK = e.mood === "lost" ? 1.45 : 0.55 + 0.85 * dusk;
      points.push({ x: fx, y: fy, z: fz + 6, r: 1, g: 0.56, b: 0.22, intensity: campK * flk, range: 145 });
    } else if (actKind === "shrine") {
      const p = sim.calm ? 1 : 0.9 + 0.1 * Math.sin(t * 0.14);
      points.push({ x: act.x, y: act.y, z: actZ + 12, r: 0.35, g: 0.85, b: 1, intensity: 1.25 * p, range: 145 });
    } else if (actKind === "hermit") {
      const epx = -act.dy, epy = act.dx;
      points.push({ x: act.x + epx * 5, y: act.y + epy * 5, z: actZ + 14, r: 1, g: 0.72, b: 0.3, intensity: 1.2, range: 115 });
    } else if (actKind === "overdue") {
      points.push({ x: act.x, y: act.y, z: actZ + 12, r: 0.45, g: 0.7, b: 1, intensity: 1.15, range: 115 });
    } else if (actFight && e.biome === "volcano") {
      points.push({ x: act.x, y: act.y, z: actZ + 10, r: 1, g: 0.42, b: 0.14, intensity: 1.15, range: 110 });
    }
    this.flashes.appendTo(points);

    const rig: LightRig = {
      ambientR: ar0, ambientG: ag0, ambientB: ab0,
      groundR: gr0, groundG: gg0, groundB: gb0,
      sunDirX, sunDirY, sunDirZ,
      sunR: sr, sunG: sg, sunB: sb0,
      fillDirX, fillDirY, fillDirZ,
      fillR: fr0, fillG: fg0, fillB: fb0,
      points: points.slice(0, 8),
    };
    const mistAmt = e.mood === "lost" ? 0.48 : stormy ? 0.46 : e.biome === "tundra" ? 0.38 : e.biome === "volcano" ? 0.40 : e.biome === "tropic" ? 0.28 : 0.14;

    // Distant sea & neighbour islands stay unlit (baked shade); switch on live LightRig & coastal mist for this island.
    fb.setLights(null);
    fb.mist = null;
    this.drawOuterSea(cam, b);
    this.drawGrid(cam, b.coarse, b, land < 1 ? 1e9 : NEIGHBOURS * S * 1.4);
    fb.setLights(rig);
    fb.mist = land >= 0.7 ? {
      r: hr, g: hg, b: hb,
      amount: mistAmt * (land < 1 ? (land - 0.7) / 0.3 : 1), top: 5, depth: 20, near: 120,
      windX: sim.calm ? 0 : t * 0.004, windY: sim.calm ? 0 : t * 0.002, patch: 0.3, lightGain: 0.45,
      clearings: [{ x: cap.x, y: cap.y, r: 24, strength: 0.85 }],
    } : null;
    this.drawGrid(cam, b.fine, b, 1e9);
    this.drawGrid(cam, b.path, b, 1e9);

    // Wind (slice 16): trees bend, tufts flutter; harder with a storm near. Off in calm.
    const wind = sim.calm || land < 1 ? 0 : STAGE_WIND[e.biome] * (stormy ? 2 : 1);
    // Scenery, nearest first is not needed: the Z-buffer sorts it.
    // Pick each prop's detail by its size on screen: skip specks, the coarse mesh until it's close.
    for (const p of b.props) {
      const rad = p.mesh.rad * p.scale, wz = p.z + p.mesh.cz * p.scale;
      const depth = (p.x - cam.ex) * cam.fx + (p.y - cam.ey) * cam.fy + (wz - cam.ez) * cam.fz;
      if (depth < -rad || depth - rad > far) continue;
      const px = (rad * cam.focal) / Math.max(1, depth);
      if (px < PROP_MIN_PX) continue;
      if (fb.sphereHidden(cam, p.x, p.y, wz, rad)) continue;
      const mesh = p.mesh.lod && px < PROP_FULL_PX ? p.mesh.lod : p.mesh;
      if (p.sway && wind && px >= 10) {
        const gust = 0.6 + 0.4 * Math.sin(t * 0.035 + p.x * 0.012 + p.y * 0.008);
        fb.swayX = wind * p.sway * (gust + 0.15 * Math.sin(t * 0.21 + p.x));
        fb.swayY = fb.swayX * 0.35;
        fb.swayH = (mesh.cz + mesh.rad) * p.scale;
      }
      fb.drawMesh(cam, mesh, p.x, p.y, p.z, p.yaw, p.scale);
      fb.swayX = fb.swayY = 0;
    }

    // The ship at anchor, and the rowboat pulled up on the beach.
    const shipX = (sim.boat.x - b.ox) * S, shipY = -(sim.boat.y - b.oy) * S;
    fb.drawMesh(cam, this.mesh(BOAT_MODEL), shipX, shipY, -2 + Math.sin(t * 0.04) * 1.2, -sim.boat.a + Math.PI, S * 0.55);
    if (e.step <= 1) {
      const sb = this.along(0);
      fb.drawMesh(cam, this.mesh(ROWBOAT_MODEL), sb.x - sb.dx * 34 - px * 22, sb.y - sb.dy * 34 - py * 22, this.groundAt(sb.x - sb.dx * 34, sb.y - sb.dy * 34) - 1, Math.atan2(sb.dy, sb.dx) + 0.5, 1.5);
    }
    // The project's pennants on the beach.
    if (e.project && e.step <= 1) {
      const [ar, ag, ab] = rgb(e.project.accent);
      for (const p of b.beach) {
        const gz = this.groundAt(p.x, p.y), wave = Math.sin(t * 0.12 + p.x) * 1.5;
        fb.drawBox(cam, p.x - 0.8, p.y - 0.8, gz, p.x + 0.8, p.y + 0.8, gz + 26, 58, 36, 22, true);
        fb.drawBox(cam, p.x + 0.8, p.y - 0.5, gz + 17 + wave * 0.3, p.x + 11, p.y + 0.5, gz + 25 + wave * 0.3, ar, ag, ab, true);
      }
    }

    // The encounter for this step, standing up the trail, plus sun direction for ground shadows.
    const anchors: StageAnchors = { actorTop: null, actorFoot: null, sun: null, landing: land };
    if (this.lastFoe && (this.lastFoe.isle !== e.isleIndex || this.lastFoe.step !== e.step)) {
      this.lastFoe = null;
    }
    if (this.lastFoe && !actFight && !sim.calm) {
      const lf = this.lastFoe;
      if (lf.xf) this.debris.shatter(lf.kit, lf.xf, lf.x, lf.y, lf.z, lf.yaw, act.dx * 1.4, act.dy * 1.4, 1, { spread: 1.1, up: 1.1, life: 0.85 });
      this.lastFoe = null;
    }
    anchors.actorFoot = this.project(act.x, act.y, actZ);
    const top = this.drawActor(cam, e, act, Math.atan2(act.dy, act.dx) + Math.PI / 2, sd);
    anchors.actorTop = top;

    // The captain, facing up the trail.
    this.drawCaptain(cam, e, cap, capZ, sd);

    if (e.biome === "volcano") {
      const sum = this.along(b.tlen[b.tlen.length - 1]);
      const sd2 = (sum.x - cam.ex) ** 2 + (sum.y - cam.ey) ** 2;
      if (sd2 < 680 * 680) {
        const sz = this.groundAt(sum.x, sum.y) + 2;
        drawVoxelPlume(fb, cam, {
          x: sum.x, y: sum.y, baseZ: sz,
          count: 6, height: 46, spread: 5,
          size: 2.6, endSize: 4.5, speed: 0.011,
          windX: STAGE_WIND.volcano * 4,
          color: [98, 72, 68], tipColor: [56, 48, 52],
          stipple: true, t, calm: sim.calm,
        });
        drawVoxelPlume(fb, cam, {
          x: sum.x, y: sum.y, baseZ: sz + 2,
          count: 3, height: 34, spread: 3.5, spiral: 4,
          size: 1.2, endSize: 0.6, speed: 0.019,
          windX: STAGE_WIND.volcano * 3,
          color: [255, 168, 56], tipColor: [255, 78, 28],
          glow: 200, t, calm: sim.calm,
        });
      }
    }
    const debSteps = this.debrisTick.tick(t, e.isleIndex).steps;
    if (!sim.calm) for (let i = 0; i < debSteps; i++) this.debris.step((x, y) => this.groundAt(x, y));
    this.debris.draw(fb, cam);
    if (vfxRes.steps > 0) this.vfx.step(vfxRes.steps, STAGE_WIND[e.biome] * 0.04, 0, sim.calm);
    this.vfx.draw(fb, cam);

    // Biome ground fog drifting past the captain (valley chill, sulfurous ash haze, tropical mist).
    const fogSteps = this.fogTick.tick(t, e.isleIndex).steps;
    const fogDensity = e.biome === "tundra" ? 0.5 : e.biome === "volcano" ? 0.45 : e.biome === "tropic" ? (stormy ? 0.55 : 0.34) : stormy ? 0.28 : 0;
    if (land >= 0.7 && fogDensity > 0) {
      const fWind = STAGE_WIND[e.biome] * 0.22;
      const clearings = [{ x: cap.x, y: cap.y, r: 22, strength: 0.9 }];
      for (let i = 0; i < fogSteps; i++) this.fog.step(cap.x, cap.y, 175, fWind, Math.abs(fWind) * 0.3, clearings, sim.calm, 1);
      const [fr, fg, fbC] = e.biome === "tundra" ? [215, 228, 244] : e.biome === "volcano" ? [126, 94, 88] : [hr, hg, hb];
      this.fog.draw(fb, cam, (x, y) => this.groundAt(x, y), fr, fg, fbC, fogDensity * (land < 1 ? (land - 0.7) / 0.3 : 1));
    }

    // The sun, low over the sea on its side of the island.
    anchors.sun = this.project(cap.x + sd.x * 4000, cap.y + sd.y * 4000, capZ + 4000 * (0.32 - day * 0.18));

    // Weather into the framebuffer (snow on the tundra, ash and embers off the
    // volcano, rain when a storm is near), then bloom, grade and vignette.
    const fx = arcadeFx();
    const [baseWt, baseWi] = STAGE_WEATHER[e.biome];
    const wt: WeatherType = stormy ? "rain" : baseWt;
    const wi = stormy ? 0.9 : baseWi;
    const { steps } = this.weatherTick.tick(t);
    for (let i = 0; i < steps; i++) this.weather.step(land < 1 || sim.calm || !fx.weather ? "none" : wt, wi, stormy ? -0.9 : -0.5, fb.w, fb.h);
    this.weather.draw(fb);
    this.post.apply(fb, { bloom: fx.bloom ? 0.5 : 0, vignette: vignetteFor(e.mood === "lost" ? 1 : 0.7), grain: sim.calm || !fx.grain ? 0 : 120, seed: t >> 1 });
    return anchors;
  }

  /** The screen row (in fb pixels) the far horizon falls on. */
  private horizonRow(cam: Cam3D): number {
    // A point far off along the view, at the eye's height.
    const fx = cam.fx, fy = cam.fy, fl = Math.hypot(fx, fy) || 1;
    const c = worldToCam(cam, cam.ex + (fx / fl) * 1e5, cam.ey + (fy / fl) * 1e5, 0);
    if (c.z <= 0) return 0;
    return cam.hh - (c.y * cam.focal) / c.z;
  }

  private drawOuterSea(cam: Cam3D, b: IslandBake): void {
    const fb = this.fb, g = b.coarse, S = b.S, R = 9000;
    const x0 = (g.px0 - b.ox) * S, x1 = (g.px0 + (g.nx - 1) * g.step - b.ox) * S;
    const y0 = -(g.py0 + (g.ny - 1) * g.step - b.oy) * S, y1 = -(g.py0 - b.oy) * S;
    const [r, gg, bb] = [(WATER[0] >> 16) & 255, (WATER[0] >> 8) & 255, WATER[0] & 255];
    // A little under the grid's own sea and tucked a cell beneath its edge, so no seam opens between them.
    const z = -0.6, m = g.step * S;
    const quad = (ax: number, ay: number, bx: number, by: number) => {
      fb.drawTri(cam, ax, ay, z, bx, ay, z, bx, by, z, r, gg, bb, true);
      fb.drawTri(cam, ax, ay, z, bx, by, z, ax, by, z, r, gg, bb, true);
    };
    quad(-R, y1 - m, R, R);
    quad(-R, -R, R, y0 + m);
    quad(-R, y0, x0 + m, y1);
    quad(x1 - m, y0, R, y1);
  }

  private drawGrid(cam: Cam3D, g: Grid, b: IslandBake, reach: number): void {
    const fb = this.fb, S = b.S, cs = g.step * S, t = this.sim.t, nx = g.nx;
    const pxBase = (g.px0 - b.ox) * S, pyBase = -(g.py0 - b.oy) * S;
    const camEx = cam.ex, camEy = cam.ey, camEz = cam.ez;
    const camFx = cam.fx, camFy = cam.fy, camFz = cam.fz;
    const camRx = cam.rx, camRy = cam.ry, camRz = cam.rz;
    const camUx = cam.ux, camUy = cam.uy, camUz = cam.uz;
    const ax = cam.ax, ay = cam.ay, m = cs * 0.75 + 4, m15 = m * 1.5, r2 = reach * reach;
    const sea = g.sea, rig = fb.lights;
    // Sea runs: split near-shore strips on the fine grid into 0.5× half-cell tiles for crisp coastal chop.
    const nearSeaR = fb.gpuOnly ? 480 : 260, sub = cs * 0.5, subLim = Math.max(m15, sub * 1.2);
    const seaLit = rig ? { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0 } : null;
    const baseFk = (mx: number, my: number, c: number) => {
      const vdx = camEx - mx, vdy = camEy - my;
      const vz = Math.min(1, Math.max(0, camEz / (Math.hypot(vdx, vdy, camEz) || 1)));
      const fres = 1 - vz;
      return c === WATER[0] ? 0.06 + 0.24 * fres * fres : 0.04 + 0.16 * fres * fres;
    };
    const drawSeaQuad = (sx0: number, sx1: number, sy0: number, sy1: number, c: number, sh: number, spec = 0) => {
      const mx = (sx0 + sx1) * 0.5, my = (sy0 + sy1) * 0.5;
      const fk = baseFk(mx, my, c);
      const br = Math.min(255, Math.max(0, ((c >> 16) & 255) + sh));
      const bg = Math.min(255, Math.max(0, ((c >> 8) & 255) + sh));
      const bb0 = Math.min(255, Math.max(0, (c & 255) + sh));
      const r = Math.round(br + (fb.fogR - br) * fk), gg = Math.round(bg + (fb.fogG - bg) * fk), bb = Math.round(bb0 + (fb.fogB - bb0) * fk);
      if (seaLit) fb.litAt(cam, 0, 0, 1, mx, my, 0, seaLit, 0, spec, spec > 0 ? 14 : 0);
      const gpuSpec = spec > 0 ? spec : 0.75;
      fb.drawTri(cam, sx0, sy0, 0, sx1, sy1, 0, sx1, sy0, 0, r, gg, bb, false, seaLit, 0, gpuSpec, 14);
      fb.drawTri(cam, sx0, sy0, 0, sx0, sy1, 0, sx1, sy1, 0, Math.round(r * 0.96), Math.round(gg * 0.97), bb, false, seaLit, 0, gpuSpec, 14);
    };
    const shallow = (c: number) => c === WATER[2] || c === WATER[3];
    for (let k = 0; k < sea.length; k += 4) {
      const j = sea[k], i0 = sea[k + 1], i1 = sea[k + 2], c = sea[k + 3];
      const xa = pxBase + i0 * cs, xb = pxBase + i1 * cs, ya = pyBase - j * cs, yb = ya - cs;
      const samples = Math.max(2, Math.ceil((xb - xa) / (cs * 3)));
      let seen = false;
      for (let q = 0; q <= samples && !seen; q++) {
        const vx = xa + ((xb - xa) * q) / samples;
        const dx = vx - camEx, dy = ya - camEy, dz = -camEz;
        const cz = dx * camFx + dy * camFy + dz * camFz;
        if (cz < -m || dx * dx + dy * dy > r2) continue;
        const cx = dx * camRx + dy * camRy + dz * camRz, lim = (cz > 0 ? cz : 0) * ax + m15;
        if (cx > lim || -cx > lim) continue;
        const cy = dx * camUx + dy * camUy + dz * camUz;
        seen = cy > -((cz > 0 ? cz : 0) * ay + m15);
      }
      if (!seen) continue;
      const shStrip = (c === WATER[0] ? 0 : Math.sin(t * 0.05 + j * 0.7) * 6) + Math.sin(t * 0.04 + j * 0.5 + i0 * 0.2) * 3;
      if (g.step > 1 || Math.abs(ya - camEy) >= nearSeaR) {
        drawSeaQuad(xa, xb, ya, yb, c, shStrip);
        continue;
      }
      const nMin = Math.floor((camEx - nearSeaR) / sub) * sub, nMax = Math.ceil((camEx + nearSeaR) / sub) * sub;
      const nx0 = Math.max(xa, Math.min(xb, nMin)), nx1 = Math.max(nx0, Math.min(xb, nMax));
      if (nx0 > xa) drawSeaQuad(xa, nx0, ya, yb, c, shStrip);
      const amp = shallow(c) ? 1.25 : c === WATER[0] ? 0.65 : 1;
      for (let rx = nx0; rx + 1e-4 < nx1; rx += sub) {
        const rx1 = Math.min(nx1, rx + sub), smx = (rx + rx1) * 0.5;
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const sy0 = ya - rIdx * sub, sy1 = rIdx === 0 ? ya - sub : yb, smy = (sy0 + sy1) * 0.5;
          const dx = smx - camEx, dy = smy - camEy, cz = dx * camFx + dy * camFy - camEz * camFz;
          if (cz < -subLim || dx * dx + dy * dy > r2) continue;
          const cx = dx * camRx + dy * camRy - camEz * camRz;
          if (Math.abs(cx) > (cz > 0 ? cz : 0) * ax + subLim) continue;
          const sh = (Math.sin(t * 0.06 + smx * 0.045 + smy * 0.038) * 7 + Math.cos(t * 0.09 - smx * 0.03 + smy * 0.05) * 4) * amp;
          drawSeaQuad(rx, rx1, sy0, sy1, c, sh, 0.75);
        }
      }
      if (xb > nx1) drawSeaQuad(nx1, xb, ya, yb, c, shStrip);
    }
    // Corridor cells: the fine path grid draws them near the camera, the pixel grid beyond (overlapping a little).
    const pathNear = fb.gpuOnly ? 480 : PATH_NEAR;
    const near2 = (pathNear + (g.step < 1 ? 14 : -14)) ** 2, wantNear = g.step < 1;
    const cells = g.cells, z = g.z, halfCs = cs * 0.5, inv2Cs = 1 / (2 * cs);
    const p0 = rig && rig.points.length === 1 ? rig.points[0] : null;
    const p0R2 = p0 ? (p0.range + cs) * (p0.range + cs) : 0;
    const cellLit = rig ? { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0 } : null;
    for (let c = 0; c < cells.length; c += 4) {
      const k = cells[c], i = k % nx, j = (k - i) / nx, x = pxBase + i * cs, y = pyBase - j * cs;
      if (cells[c + 3]) {
        const dx = x - camEx, dy = y - camEy;
        if (dx * dx + dy * dy < near2 !== wantNear) continue;
      }
      const z00 = z[k], z10 = z[k + 1], z01 = z[k + nx], z11 = z[k + nx + 1];
      const wx = x + halfCs, wy = y - halfCs, wz = (z00 + z11) * 0.5;
      const dx = wx - camEx, dy = wy - camEy, dz = wz - camEz;
      const cz = dx * camFx + dy * camFy + dz * camFz;
      if (cz < -m || dx * dx + dy * dy > r2) continue;
      const cx = dx * camRx + dy * camRy + dz * camRz, lim = (cz > 0 ? cz : 0) * ax + m15;
      if (cx > lim || -cx > lim) continue;
      const cy = dx * camUx + dy * camUy + dz * camUz;
      if (cy <= -((cz > 0 ? cz : 0) * ay + m15)) continue;
      if (cellLit) {
        const dzdx = ((z10 - z00) + (z11 - z01)) * inv2Cs;
        const dzdy = ((z00 - z01) + (z10 - z11)) * inv2Cs;
        const invL = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
        const ptsN = !rig!.points.length || cz > 420 ? 0 : p0 && (wx - p0.x) ** 2 + (wy - p0.y) ** 2 > p0R2 ? 0 : 8;
        fb.litAt(cam, -dzdx * invL, -dzdy * invL, invL, wx, wy, wz, cellLit, ptsN, 0, 0);
      }
      const xn = x + cs, yn = y - cs, ta = cells[c + 1], tb = cells[c + 2];
      if (ta >= 0) fb.drawTri(cam, x, y, z00, xn, yn, z11, xn, y, z10, (ta >> 16) & 255, (ta >> 8) & 255, ta & 255, false, cellLit);
      if (tb >= 0) fb.drawTri(cam, x, y, z00, x, yn, z01, xn, yn, z11, (tb >> 16) & 255, (tb >> 8) & 255, tb & 255, false, cellLit);
    }
  }

  private actorModel(e: Expedition, kind: StepKind): Model | null {
    switch (kind) {
      case "ambush":
      case "den":
      case "overdue": {
        const roster = FOE_ROSTER[e.biome];
        return e.foe < 0 ? GHOST_FOE.model : roster[e.foe % roster.length].model;
      }
      case "cache":
        return CHEST_MODEL;
      case "hermit":
        return HERMIT_MODEL;
      case "wreck":
        return WRECK_MODEL;
      case "trap":
        return CAIRN_MODEL;
      case "shrine":
        return SHRINE_MODEL;
      case "bridge":
      case "ford":
      case "camp":
        return null;
      default:
        return SIGN_MODEL;
    }
  }

  private rigFor(m: Model, scale: number): { kind: "human" | "hover" | "creature"; kit: RigKit } | null {
    let byScale = this.rigs.get(m);
    const hit = byScale?.get(scale);
    if (hit) return hit;

    let entry: { kind: "human" | "hover" | "creature"; kit: RigKit } | null = null;
    if (m === CAPTAIN_MODEL || m === CAPTAIN_GLASS_MODEL) {
      entry = {
        kind: "human",
        kit: buildRig(m, WF_CAPTAIN_PARTS, (x, y, z) => {
          if (z < 6) return x < 8 ? 1 : 2;
          if (x >= 13 && z >= 7) return 5;
          if (x <= 3 && y >= 3 && y <= 5 && z >= 7 && z <= 11) return 4;
          if ((z >= 15 && Math.abs(x - 8) <= 3) || z >= 19 || (m === CAPTAIN_GLASS_MODEL && x === 12 && z === 18)) return 3;
          return 0;
        }, scale, true),
      };
    } else if (m === HERMIT_MODEL) {
      entry = {
        kind: "human",
        kit: buildRig(m, WF_FIGURE_PARTS, (x, y, z) => {
          if (z >= 11 && !(x === 9 && y === 6)) return 3;
          if (x >= 8 && z >= 5) return 5;
          if (x <= 2 && z >= 5 && z < 11) return 4;
          return 0;
        }, scale, true),
      };
    } else if (m === FOE_ROSTER.volcano[0].model) {
      entry = {
        kind: "human",
        kit: buildRig(m, WF_FIGURE_PARTS, (x, _y, z) => {
          if (z < 4) return x < 5 ? 1 : 2;
          if (z >= 10) return 3;
          if (x <= 1) return 4;
          if (x >= 9) return 5;
          return 0;
        }, scale, true),
      };
    } else if (m === FOE_ROSTER.tundra[1].model) {
      entry = {
        kind: "human",
        kit: buildRig(m, WF_FIGURE_PARTS, (x, _y, z) => {
          if (z < 5) return x < 6 ? 1 : 2;
          if (z >= 12) return 3;
          if (Math.abs(x - 6) >= 5 && z >= 4 && z <= 10) return x < 6 ? 4 : 5;
          return 0;
        }, scale, true),
      };
    } else if (m === GHOST_FOE.model || m === FOE_ROSTER.tundra[0].model) {
      const splitZ = m === GHOST_FOE.model ? 3 : 4;
      const headZ = m === GHOST_FOE.model ? 9 : 7;
      const cx = m === GHOST_FOE.model ? 5 : 4;
      entry = {
        kind: "hover",
        kit: buildRig(m, WF_FIGURE_PARTS, (x, _y, z) => (z < splitZ ? (x < cx ? 1 : 2) : z >= headZ ? 3 : 0), scale, true),
      };
    } else if (m === FOE_ROSTER.tropic[0].model) {
      entry = {
        kind: "creature",
        kit: buildRig(m, WF_CREATURE_PARTS, (x, _y, z) => {
          if (z === 0) return x < 7 ? 1 : 2;
          if (Math.abs(x - 7) >= 5 && z >= 2) return x < 7 ? 5 : 6;
          if (z >= 5) return 3;
          return 0;
        }, scale, true),
      };
    } else if (m === FOE_ROSTER.tropic[1].model) {
      entry = {
        kind: "creature",
        kit: buildRig(m, WF_CREATURE_PARTS, (_x, y, z) => (y >= 8 && z >= 5 ? 3 : y >= 8 && z >= 2 ? 4 : 0), scale, true),
      };
    } else if (m === FOE_ROSTER.desert[0].model) {
      entry = {
        kind: "creature",
        kit: buildRig(m, WF_CREATURE_PARTS, (x, y, z) => {
          if (y <= 5) return 4;
          if (y >= 10 && Math.abs(x - 6) >= 3) return x < 6 ? 5 : 6;
          if (z === 0 && Math.abs(x - 6) >= 3) return x < 6 ? 1 : 2;
          if (y >= 11 && z === 3) return 3;
          return 0;
        }, scale, true),
      };
    } else if (m === FOE_ROSTER.desert[1].model) {
      entry = {
        kind: "creature",
        kit: buildRig(m, WF_CREATURE_PARTS, (x, y, z) => {
          if (z === 0 && (x === 0 || x === 10)) return x < 5 ? 1 : 2;
          if (y >= 10 && z >= 2) return 3;
          return 0;
        }, scale, true),
      };
    } else if (m === FOE_ROSTER.volcano[1].model) {
      entry = {
        kind: "creature",
        kit: buildRig(m, WF_CREATURE_PARTS, (_x, y) => (y >= 11 ? 3 : y <= 3 ? 4 : 0), scale, true),
      };
    }
    if (!entry) return null;
    if (!byScale) {
      byScale = new Map();
      this.rigs.set(m, byScale);
    }
    byScale.set(scale, entry);
    return entry;
  }

  /**
   * Sample terrain outward along `±(px, py)` from `at`, stopping cleanly before
   * the island drops below `minElev` / `minZ` so rivers and gorges never overhang open sea.
   */
  terrainRibbon(
    at: { x: number; y: number }, px: number, py: number,
    maxW: number, step: number, minElev: number, minZ: number,
  ): { x: number; y: number; z: number; s: number }[] {
    const b = this.bake!;
    const sample = (s: number) => {
      const x = at.x + px * s, y = at.y + py * s;
      const ev = this.elev(b.ox + x / b.S, b.oy - y / b.S);
      return { x, y, z: this.groundAt(x, y), ev, s };
    };
    const pts: { x: number; y: number; z: number; s: number }[] = [];
    for (let s = -step; s >= -maxW; s -= step) {
      const pt = sample(s);
      if (pt.ev < minElev || pt.z < minZ) break;
      pts.push({ x: pt.x, y: pt.y, z: pt.z, s });
    }
    pts.reverse();
    const c = sample(0);
    pts.push({ x: c.x, y: c.y, z: c.z, s: 0 });
    for (let s = step; s <= maxW; s += step) {
      const pt = sample(s);
      if (pt.ev < minElev || pt.z < minZ) break;
      pts.push({ x: pt.x, y: pt.y, z: pt.z, s });
    }
    return pts;
  }

  /** Draw the step's encounter; returns the screen point above it. */
  private drawActor(cam: Cam3D, e: Expedition, at: { x: number; y: number; dx: number; dy: number }, yaw: number, sd: { x: number; y: number }): { x: number; y: number } | null {
    const fb = this.fb, t = this.sim.t, kind = kindAt(e), fight = isFight(kind);
    const gz = this.groundAt(at.x, at.y), side = -1, px = -at.dy, py = at.dx;
    if (kind === "ford") {
      this.lastFoe = null;
      // A terrain-hugging stream across the trail stopping cleanly inside the shoreline, with stepping stones.
      const d = 9, pts = this.terrainRibbon(at, px, py, 90, 6, 0.03, 0.2);
      const [r, g, b] = rgb("#2b6c8f");
      const seaLit = fb.lights ? { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0 } : null;
      const zb = pts.map((p) => Math.max(p.z, this.groundAt(p.x - at.dx * d, p.y - at.dy * d)) + 0.8);
      const zf = pts.map((p) => Math.max(p.z, this.groundAt(p.x + at.dx * d, p.y + at.dy * d)) + 0.8);
      for (let k = 0; k + 1 < pts.length; k++) {
        const p0 = pts[k], p1 = pts[k + 1];
        const ax0 = p0.x - at.dx * d, ay0 = p0.y - at.dy * d, bx0 = p0.x + at.dx * d, by0 = p0.y + at.dy * d;
        const ax1 = p1.x - at.dx * d, ay1 = p1.y - at.dy * d, bx1 = p1.x + at.dx * d, by1 = p1.y + at.dy * d;
        const sh = Math.sin(t * 0.08 + k * 0.85) * 9 + Math.cos(t * 0.05 - k * 0.5) * 4;
        if (seaLit) {
          // Use the sloped stream surface normal (oriented skyward) so steep uphill banks stay lit instead of flipping at cam.ez.
          const e1x = bx0 - ax0, e1y = by0 - ay0, e1z = zf[k] - zb[k];
          const e2x = bx1 - ax0, e2y = by1 - ay0, e2z = zf[k + 1] - zb[k];
          let wnx = e1y * e2z - e1z * e2y, wny = e1z * e2x - e1x * e2z, wnz = e1x * e2y - e1y * e2x;
          if (wnz < 0) { wnx = -wnx; wny = -wny; wnz = -wnz; }
          const wl = Math.hypot(wnx, wny, wnz) || 1;
          fb.litAt(cam, wnx / wl, wny / wl, wnz / wl, (p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5, (zb[k] + zf[k + 1]) * 0.5, seaLit, 0, 0.55, 12);
        }
        fb.drawTri(cam, ax0, ay0, zb[k], bx0, by0, zf[k], bx1, by1, zf[k + 1], r + sh, g + sh, b + sh, true, seaLit);
        fb.drawTri(cam, ax0, ay0, zb[k], bx1, by1, zf[k + 1], ax1, ay1, zb[k + 1], r + sh * 0.85, g + sh * 0.85, b + sh * 0.85, true, seaLit);
      }
      for (let i = -1; i <= 1; i++) {
        const sx = at.x + px * i * 7, sy = at.y + py * i * 7, sz = this.groundAt(sx, sy);
        fb.drawBox(cam, sx - 2.5, sy - 2.5, sz, sx + 2.5, sy + 2.5, sz + 2.2, 138, 138, 146, true);
      }
      return this.project(at.x, at.y, gz + 20);
    }
    if (kind === "bridge") {
      this.lastFoe = null;
      // A tapered dark gorge hugging the terrain inside the cliffs, spanned by sagging planks between four posts.
      const d = 12, pts = this.terrainRibbon(at, px, py, 100, 8, 0.09, 2.4);
      const reachL = Math.max(8, -pts[0].s), reachR = Math.max(8, pts[pts.length - 1].s);
      const halfAt = (s: number) => {
        const u = Math.min(1, Math.abs(s) / (s < 0 ? reachL : reachR));
        return d * (1 - 0.6 * u * u);
      };
      const chasmLit = fb.lights ? { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0 } : null;
      const zb = pts.map((p) => {
        const dw = halfAt(p.s);
        return Math.max(p.z, this.groundAt(p.x - at.dx * dw, p.y - at.dy * dw)) + 0.4;
      });
      const zf = pts.map((p) => {
        const dw = halfAt(p.s);
        return Math.max(p.z, this.groundAt(p.x + at.dx * dw, p.y + at.dy * dw)) + 0.4;
      });
      for (let k = 0; k + 1 < pts.length; k++) {
        const p0 = pts[k], p1 = pts[k + 1], d0 = halfAt(p0.s), d1 = halfAt(p1.s);
        const ax0 = p0.x - at.dx * d0, ay0 = p0.y - at.dy * d0, bx0 = p0.x + at.dx * d0, by0 = p0.y + at.dy * d0;
        const ax1 = p1.x - at.dx * d1, ay1 = p1.y - at.dy * d1, bx1 = p1.x + at.dx * d1, by1 = p1.y + at.dy * d1;
        fb.drawTri(cam, ax0, ay0, zb[k], bx0, by0, zf[k], bx1, by1, zf[k + 1], 14, 16, 26, true, chasmLit);
        fb.drawTri(cam, ax0, ay0, zb[k], bx1, by1, zf[k + 1], ax1, ay1, zb[k + 1], 14, 16, 26, true, chasmLit);
      }
      const z = gz + 0.4;
      for (let k = -d + 1; k < d; k += 3) {
        const sx = at.x + at.dx * k, sy = at.y + at.dy * k, sag = (1 - (k / d) ** 2) * -1.2;
        fb.drawBox(cam, sx - px * 6 - 1, sy - py * 6 - 1, z + 0.6 + sag, sx + px * 6 + 1, sy + py * 6 + 1, z + 1.6 + sag, (k & 2) ? 138 : 110, (k & 2) ? 90 : 68, (k & 2) ? 50 : 38, true);
      }
      for (const sgn of [-1, 1]) {
        for (const end of [-1, 1]) {
          const sx = at.x + px * sgn * 7 + at.dx * end * (d + 1), sy = at.y + py * sgn * 7 + at.dy * end * (d + 1);
          const pz = this.groundAt(sx, sy);
          fb.drawBox(cam, sx - 0.8, sy - 0.8, pz, sx + 0.8, sy + 0.8, pz + 9, 58, 36, 22, true);
        }
      }
      return this.project(at.x, at.y, gz + 20);
    }
    if (kind === "camp") {
      this.lastFoe = null;
      // The project's tent beside the trail, a 3D voxel fire before it, and the crate if one waits.
      const tx = at.x + px * side * 26, ty = at.y + py * side * 26, tz = this.groundAt(tx, ty) - 1;
      castGroundShadow(fb, cam, tx, ty, 11, (gx, gy) => this.groundAt(gx, gy), sd.x, sd.y);
      fb.drawMesh(cam, this.tent(e.project?.accent ?? "#c9a06a"), tx, ty, tz, yaw + Math.PI / 2, 1.7);
      const fx = at.x + px * side * 8, fy = at.y + py * side * 8, fz = this.groundAt(fx, fy);
      fb.drawBox(cam, fx - 3, fy - 1, fz, fx + 3, fy + 1, fz + 1.2, 58, 36, 22, true);
      fb.drawBox(cam, fx - 1, fy - 3, fz, fx + 1, fy + 3, fz + 1.2, 58, 36, 22, true);
      drawVoxelFlame(fb, cam, {
        x: fx,
        y: fy,
        baseZ: fz + 1.0,
        size: 0.72,
        heat: 0.85,
        glowK: 0.75,
        windX: STAGE_WIND[e.biome] * 1.1,
        t,
        calm: this.sim.calm,
      });
      if (e.crate && !e.crateTaken) {
        const cx = at.x - px * side * 10, cy = at.y - py * side * 10, cz = this.groundAt(cx, cy);
        castGroundShadow(fb, cam, cx, cy, 5, (gx, gy) => this.groundAt(gx, gy), sd.x, sd.y);
        fb.drawBox(cam, cx - 4, cy - 4, cz, cx + 4, cy + 4, cz + 7, 201, 160, 106, true);
      }
      return this.project(fx, fy, fz);
    }
    const m = this.actorModel(e, kind);
    if (!m) return null;
    const mesh = this.mesh(m);
    const scale = fight ? (kind === "den" ? 1.9 : kind === "overdue" ? 1.65 : 1.5) : kind === "wreck" ? 1.6 : 1.25;
    // Struck foes reel back up the trail.
    const recoil = e.hit > 0 ? e.hit * 0.5 : 0;
    const ax = at.x + at.dx * recoil, ay = at.y + at.dy * recoil;
    const flash = e.hit > 0 && (t & 2) > 0;
    const shR = Math.max(5.5, mesh.rad * scale * 0.42);
    castGroundShadow(fb, cam, ax, ay, shR, (gx, gy) => this.groundAt(gx, gy), sd.x, sd.y);
    const rig = this.rigFor(m, scale);
    let topZ = mesh.cz * 2 * scale;
    if (rig) {
      const flinch = e.hit > 0 ? Math.min(1, e.hit / 10) : 0;
      const attack = fight && e.hurt > 0 ? Math.min(1, Math.max(0, 1 - e.hurt / 14)) : -1;
      const pose = rig.kind === "hover"
        ? hoverPose(rig.kit.parts.length, HUMANOID_SLOTS, this.sim.calm ? 0 : t * 0.08, 1, flinch, 5)
        : rig.kind === "creature"
          ? creaturePose(rig.kit.parts.length, WF_CREATURE_SLOTS, this.sim.calm ? 0 : t * 0.16, fight ? 0.8 : 0.2, attack, flinch)
          : humanoidPose(rig.kit.parts.length, HUMANOID_SLOTS, this.sim.calm ? 0 : t * 0.12, fight ? 0.5 : 0, attack, flinch);
      if (kind === "hermit" && !this.sim.calm) {
        posePart(rig.kit, pose, "armR")!.pitch = -0.18 + Math.sin(t * 0.06) * 0.12;
        posePart(rig.kit, pose, "head")!.yaw = Math.sin(t * 0.04) * 0.18;
      }
      const xf = drawRig(fb, cam, rig.kit, pose, ax, ay, gz - 0.5, kind === "wreck" ? yaw + 0.6 : yaw, flash ? 2.2 : 1);
      topZ = rig.kit.cz * 2 + pose.lift;
      if (fight && xf) {
        this.lastFoe = { isle: e.isleIndex, step: e.step, kit: rig.kit, x: ax, y: ay, z: gz - 0.5, yaw, xf };
      } else if (!fight) {
        this.lastFoe = null;
      }
    } else {
      this.lastFoe = null;
      const floats = fight && (e.foe < 0 || (e.biome === "tundra" && e.foe === 0));
      const lift = floats ? 6 + Math.sin(t * 0.06) * 2 : 0, bob = fight ? Math.abs(Math.sin(t * 0.1)) * 1.5 : 0;
      fb.drawMesh(cam, mesh, ax, ay, gz - 0.5 + lift + bob, kind === "wreck" ? yaw + 0.6 : yaw, scale, flash ? 2.2 : 1);
      topZ += lift + bob;
    }
    if (kind === "shrine") {
      drawVoxelPlume(fb, cam, {
        x: ax, y: ay, baseZ: gz + 4,
        count: 6, height: 28, spread: 3, spiral: 7,
        size: 1.05, endSize: 0.55, speed: 0.018,
        color: [76, 201, 240], tipColor: [255, 242, 192],
        glow: 200, t, calm: this.sim.calm,
      });
    } else if (kind === "hermit") {
      drawVoxelPlume(fb, cam, {
        x: ax + px * 5, y: ay + py * 5, baseZ: gz + 8,
        count: 3, height: 10, spread: 1.5,
        size: 0.85, endSize: 0.4, speed: 0.025,
        color: [255, 224, 110], tipColor: [255, 148, 42],
        glow: 185, t, calm: this.sim.calm,
      });
    } else if (kind === "overdue") {
      drawVoxelPlume(fb, cam, {
        x: ax, y: ay, baseZ: gz + 4,
        count: 4, height: 22, spread: 4, spiral: 6,
        size: 1.1, endSize: 0.6, speed: 0.016,
        color: [199, 208, 230], tipColor: [130, 150, 190],
        glow: 145, stipple: true, t, calm: this.sim.calm,
      });
    }
    if (fight && e.hit > this.prevHit && !this.sim.calm) {
      this.vfx.burst(ax, ay, gz + 10, 8, [[255, 240, 160], [255, 160, 56], [255, 86, 110]], {
        speed: 1.9, lift: 1.4, grav: -0.1, size: 1.2, endSize: 0.45, life: 18, glow: 210, floorZ: gz + 0.5,
      });
    }
    this.prevHit = fight ? e.hit : 0;
    return this.project(ax, ay, gz + topZ + 6);
  }

  private capBusy = 0;

  private drawCaptain(cam: Cam3D, e: Expedition, cap: { x: number; y: number; dx: number; dy: number }, gz: number, sd: { x: number; y: number }): void {
    const fb = this.fb, t = this.sim.t, walking = e.walk > 0;
    if (walking || e.swing > 0 || e.hurt > 0 || e.phase !== "step" || isFight(kindAt(e))) this.capBusy = t;
    // Idle long enough and the captain lifts the spyglass.
    const idle = t - this.capBusy, glass = idle > 70 && idle % 480 < 300;
    const sw = e.swing > 0 ? Math.sin((e.swing / 14) * Math.PI) : 0;
    // A lunge up the trail on each strike.
    const x = cap.x + cap.dx * sw * 10, y = cap.y + cap.dy * sw * 10;
    const sway = walking ? Math.sin(t * 0.45) * 0.1 : glass ? Math.sin(t * 0.03) * 0.06 : 0;
    const yaw = Math.atan2(cap.dy, cap.dx) - Math.PI / 2 + sway + sw * 0.3;
    const flash = e.hurt > 0 && (t & 2) > 0;
    castGroundShadow(fb, cam, x, y, 7, (gx, gy) => this.groundAt(gx, gy), sd.x, sd.y);
    const kit = this.rigFor(glass ? CAPTAIN_GLASS_MODEL : CAPTAIN_MODEL, 1.05)!.kit;
    const atk = e.swing > 0 ? Math.min(1, Math.max(0, 1 - e.swing / 14)) : -1;
    const pose = humanoidPose(kit.parts.length, HUMANOID_SLOTS, this.sim.calm ? 0 : t * 0.45, !this.sim.calm && walking ? 1 : 0, atk, e.hurt > 0 ? Math.min(1, e.hurt / 14) : 0);
    if (glass) {
      posePart(kit, pose, "armR")!.pitch = 0;
      posePart(kit, pose, "head")!.yaw = Math.sin(t * 0.03) * 0.14;
    }
    drawRig(fb, cam, kit, pose, x, y, gz - 0.5, yaw, flash ? 2.2 : 1);
  }

  /** Project a local 3D point to the full-size screen (W × H), or null when off camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const cam = this.cam;
    if (!cam) return null;
    const pt = worldToScreen(cam, x, y, z, this.W, this.H, this.fb.w, this.fb.h);
    return pt ? { x: pt.x, y: pt.y } : null;
  }
}
