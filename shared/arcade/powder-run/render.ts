/**
 * Powder Run 3D renderer — the U-shaped halfpipe through the shared software
 * Z-buffer rasterizer (`Framebuffer3D`), under a sky that changes with each
 * run (day, dusk, night, dawn) and a mountain ridge behind it.
 */

import type { Priority } from "../../types/domain";
import { textWidth } from "../pixel/font";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { PostFx, type PostGrade } from "../pixel/post";
import { castGroundShadow } from "../pixel/decals";
import { LightFlashPool } from "../pixel/flashes";
import { boarderPose, buildRig, drawRig, type BoarderSlots, type PartSpec, type RigKit } from "../pixel/rig";
import { FxTicker } from "../pixel/scene3d";
import { SnowCarveTrail } from "../pixel/trails";
import { VoxelParticles, type RGB } from "../pixel/voxels";
import { WeatherFx, type WeatherLight } from "../pixel/weather";
import { Framebuffer3D, ensureFB, makeCam3D, meshFromModel, worldToScreen, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { mulberry32, rgb } from "../pixel/terrain";
import { BOARDER_MODEL, NOTE_MODEL, buildPowderBoulderMesh, buildPowderPineMesh, buildPowderRampMesh, taskGemModel } from "./models";
import { CRUISE, GAP_HALF_W, GAP_LEN, MAX_CHAIN, RAIL_LEN, RAIL_LIFT, MAX_HEARTS, MAX_SPEED, NOTE_LIFT, PIPE_HALF_W, RUN_LEN, TASK_LIFT, TRICK_DEFS, type PowderRunSim, type RunSky } from "./sim";

const X_FRACS = [-1, -72 / 86, -54 / 86, -36 / 86, -20 / 86, -7 / 86, 7 / 86, 20 / 86, 36 / 86, 54 / 86, 72 / 86, 1];
const Y_STEP = 16;
const GATE_EVERY = 640;
const LAMP_EVERY = 140;

interface SkyLook {
  top: [number, number, number];
  hor: [number, number, number];
  /** Multiplier on snow colours. */
  snow: [number, number, number];
  ridge: [number, number, number];
  fogStart: number;
  fogEnd: number;
  stars: boolean;
  lamps: boolean;
  label: string;
}

const SKIES: Record<RunSky, SkyLook> = {
  day: { top: [46, 112, 188], hor: [178, 216, 242], snow: [1, 1, 1], ridge: [120, 150, 196], fogStart: 240, fogEnd: 560, stars: false, lamps: false, label: "MIDDAY" },
  dusk: { top: [62, 40, 112], hor: [252, 160, 116], snow: [1.02, 0.86, 0.84], ridge: [118, 74, 124], fogStart: 220, fogEnd: 540, stars: false, lamps: true, label: "DUSK" },
  night: { top: [6, 10, 30], hor: [34, 52, 98], snow: [0.56, 0.64, 0.86], ridge: [22, 30, 60], fogStart: 160, fogEnd: 470, stars: true, lamps: true, label: "NIGHT" },
  dawn: { top: [84, 104, 168], hor: [255, 204, 168], snow: [1.02, 0.94, 0.92], ridge: [140, 120, 160], fogStart: 230, fogEnd: 560, stars: false, lamps: false, label: "DAWN" },
};

/** Colour grade per sky (realism slice 17): crisp noon, warm dusk, cool night, rosy dawn. */
const POWDER_GRADE: Record<keyof typeof SKIES, PostGrade> = {
  day: { lift: [0, 0, 0.01], gamma: [1, 1, 1], gain: [1, 1, 1.02], sat: 1.06, filmic: 0.5 },
  dusk: { lift: [0.01, 0, 0.02], gamma: [1.04, 0.98, 0.95], gain: [1.05, 0.99, 0.95], sat: 1.12, filmic: 0.72 },
  night: { lift: [0.01, 0.015, 0.045], gamma: [0.9, 0.92, 0.98], gain: [0.97, 0.98, 1.04], sat: 0.85, filmic: 0.8 },
  dawn: { lift: [0.015, 0.005, 0.01], gamma: [1.03, 1, 0.98], gain: [1.04, 1, 0.98], sat: 1.08, filmic: 0.65 },
};

const GRADE_COLOR: Record<string, string> = { S: "#fff2a0", A: "#8dff9a", B: "#a8f4e8", C: "#c7d0e6" };
const HEART = ["0110110", "1111111", "1111111", "0111110", "0011100", "0001000"];

export class PowderRunRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: PowderRunSim;
  private fb: Framebuffer3D;
  private readonly post = new PostFx(4);
  private readonly snow = new WeatherFx(70, 11);
  private readonly flashes = new LightFlashPool(2);
  private readonly carve = new SnowCarveTrail();
  private readonly vfx = new VoxelParticles(88, 19);
  private readonly wxLights: WeatherLight[] = [];
  private readonly snowTick = new FxTicker();
  private readonly flashTick = new FxTicker();
  private readonly carveTick = new FxTicker();
  private prevCarveY = 0;
  private prevScore = 0;
  private prevAir = false;
  private readonly boarderRig: RigKit;
  private readonly note: Mesh3D;
  private readonly pine: Mesh3D;
  private readonly boulder: Mesh3D;
  private readonly ramp: Mesh3D;
  private readonly gems: Record<Priority, Mesh3D>;
  private readonly fx = mulberry32(43);
  /** Mountain ridge heights (0…1) per framebuffer column, rebuilt per run. */
  private ridge = new Float32Array(0);
  private ridgeKey = "";

  private static readonly BOARDER_PARTS: PartSpec[] = [
    { name: "board", parent: -1, pivot: "bottom" },
    { name: "legs", parent: -1, pivot: "top" },
    { name: "torso", parent: -1, pivot: "bottom" },
    { name: "head", parent: 2, pivot: "bottom" },
    { name: "armL", parent: 2, pivot: "top" },
    { name: "armR", parent: 2, pivot: "top" },
  ];
  private static readonly BOARDER_SLOTS: BoarderSlots = { board: 0, legs: 1, torso: 2, head: 3, armL: 4, armR: 5 };

  constructor(backend: PixelBackend<Img, Frame>, sim: PowderRunSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    this.fb = ensureFB(null, sim.W, sim.H, 64_000);
    this.fb.enableGlow(true);
    this.fb.dither = 1;
    this.fb.customBackdrop = true;
    // Snow glint overflows everywhere; only emissive lamps and gems bloom.
    this.fb.glowFloor = Infinity;
    this.boarderRig = buildRig(
      BOARDER_MODEL,
      PowderRunRenderer.BOARDER_PARTS,
      (x, _y, z) => {
        if (z === 0) return 0;
        if (z < 3) return 1;
        if (z >= 7) return 3;
        if (z >= 4 && x <= 1) return 4;
        if (z >= 4 && x >= 5) return 5;
        return 2;
      },
      1.75,
    );
    this.note = meshFromModel(NOTE_MODEL, 1.5, 1.5, true);
    this.pine = buildPowderPineMesh();
    this.boulder = buildPowderBoulderMesh();
    this.ramp = buildPowderRampMesh();
    this.gems = {
      low: meshFromModel(taskGemModel("low"), 1.6, 1.6, true),
      medium: meshFromModel(taskGemModel("medium"), 1.6, 1.6, true),
      high: meshFromModel(taskGemModel("high"), 1.6, 1.6, true),
      urgent: meshFromModel(taskGemModel("urgent"), 1.6, 1.6, true),
    };
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height, 64_000);
    this.fb.glowFloor = Infinity;
    this.ridgeKey = "";
  }

  /** Two layers of peaks, wider than the frame so they can slide with the rider. */
  private buildRidge(): void {
    const key = `${this.fb.w}:${this.sim.levelIdx}`;
    if (key === this.ridgeKey) return;
    this.ridgeKey = key;
    const n = this.fb.w * 2;
    const rand = mulberry32(this.sim.levelIdx * 31 + 5);
    const peaks: { x: number; h: number; w: number }[] = [];
    for (let i = 0; i < 9; i++) peaks.push({ x: rand() * n, h: 0.35 + rand() * 0.65, w: n * (0.06 + rand() * 0.08) });
    this.ridge = new Float32Array(n);
    for (let x = 0; x < n; x++) {
      let h = 0.12 + Math.sin(x * 0.05) * 0.03;
      for (const p of peaks) {
        const d = Math.min(Math.abs(x - p.x), n - Math.abs(x - p.x));
        h = Math.max(h, p.h * (1 - d / p.w));
      }
      this.ridge[x] = h;
    }
  }

  private paintBackdrop(look: SkyLook): void {
    const fb = this.fb, s = this.sim;
    const w = fb.w, h = fb.h, buf = fb.buf32;
    if (look.stars) {
      const rand = mulberry32(77);
      for (let i = 0; i < 40; i++) {
        const x = Math.floor(rand() * w), y = Math.floor(rand() * h * 0.3);
        const tw = (s.t + i * 13) % 90 < 6 && !s.calm ? 150 : 235;
        buf[y * w + x] = ((255 << 24) | (tw << 16) | (tw << 8) | tw) >>> 0;
      }
    }
    this.buildRidge();
    const n = this.ridge.length;
    const base = Math.round(h * 0.42), span = h * 0.16;
    const shift = Math.round(s.rider.x * 0.25 + s.levelIdx * 37);
    const [rr, rg, rb] = look.ridge;
    const [sr, sg, sb] = look.snow;
    const snowPx = ((255 << 24) | (Math.min(255, Math.round(236 * sb)) << 16) | (Math.min(255, Math.round(242 * sg)) << 8) | Math.min(255, Math.round(248 * sr))) >>> 0;
    const rockPx = ((255 << 24) | (rb << 16) | (rg << 8) | rr) >>> 0;
    for (let x = 0; x < w; x++) {
      const v = this.ridge[(((x + shift) % n) + n) % n];
      const top = Math.round(base - v * span);
      for (let y = Math.max(0, top); y < Math.min(h, base + 30); y++) {
        buf[y * w + x] = y - top < 1 + v * 3 && v > 0.45 ? snowPx : rockPx;
      }
    }
  }

  /**
   * Forward light rig for powder runs (slice 11): the phase's sun (high
   * noon, low amber dusk/dawn, dim blue moon) plus the nearest track lamps
   * at dusk/night and a readability aura on the rider. Sky stays snapped
   * per run (runs are discrete levels), so no orbit or easing needed.
   */
  private updateRig(): void {
    const s = this.sim;
    const fb = this.fb;
    const sky = s.sky;
    const maxPts = fb.gpuOnly ? 16 : 8;
    const lampReach = fb.gpuOnly ? 780 : 420;
    const sun = {
      day: { dx: 0, dy: -0.42, dz: 1.0, r: 0.62, g: 0.6, b: 0.57, a: [0.55, 0.55, 0.55] as const },
      dusk: { dx: -0.85, dy: -0.3, dz: 0.18, r: 0.62, g: 0.42, b: 0.28, a: [0.42, 0.36, 0.38] as const },
      night: { dx: 0.25, dy: -0.35, dz: 0.75, r: 0.14, g: 0.16, b: 0.22, a: [0.16, 0.18, 0.26] as const },
      dawn: { dx: 0.85, dy: -0.3, dz: 0.18, r: 0.62, g: 0.48, b: 0.36, a: [0.5, 0.46, 0.44] as const },
    }[sky];
    const dl = Math.hypot(sun.dx, sun.dy, sun.dz);
    const pts: { x: number; y: number; z: number; r: number; g: number; b: number; intensity: number; range: number }[] = [];
    pts.push({ x: s.rider.x, y: s.rider.y, z: s.rider.z + 8, r: 0.6, g: 0.75, b: 0.9, intensity: 0.5, range: 70 });
    if (sky === "dusk" || sky === "night") {
      const lamps: { x: number; y: number; z: number; d: number }[] = [];
      const from = Math.max(LAMP_EVERY, Math.floor((s.rider.y - 20) / LAMP_EVERY) * LAMP_EVERY);
      for (let y = from; y <= Math.min(RUN_LEN + 80, s.rider.y + lampReach); y += LAMP_EVERY) {
        for (const side of [-1, 1]) {
          const ly = y + (side > 0 ? LAMP_EVERY / 2 : 0);
          const x = s.chuteCenterX(ly) + side * (s.chuteHalfW(ly) + 9);
          const d = Math.hypot(x - s.rider.x, ly - s.rider.y);
          if (d < lampReach) lamps.push({ x, y: ly, z: s.surfaceZ(x, ly) + 26, d });
        }
      }
      lamps.sort((a, b) => a.d - b.d);
      const keepLamps = fb.gpuOnly ? 12 : 3;
      for (const l of lamps.slice(0, keepLamps)) {
        pts.push({ x: l.x, y: l.y, z: l.z, r: 1, g: 0.75, b: 0.45, intensity: 0.95, range: 138 });
      }
    }
    this.flashes.appendTo(pts, maxPts);
    const fdx = -sun.dx, fdy = 0.4, fdz = 0.35;
    const fl = Math.hypot(fdx, fdy, fdz) || 1;
    const fillK = sky === "night" ? 0.06 : 0.12;
    this.fb.setLights({
      ambientR: sun.a[0], ambientG: sun.a[1], ambientB: sun.a[2],
      groundR: sun.a[0] * 0.7, groundG: sun.a[1] * 0.72, groundB: sun.a[2] * 0.78,
      sunDirX: sun.dx / dl, sunDirY: sun.dy / dl, sunDirZ: sun.dz / dl,
      sunR: sun.r, sunG: sun.g, sunB: sun.b,
      fillDirX: fdx / fl, fillDirY: fdy / fl, fillDirZ: fdz / fl,
      fillR: fillK * 0.75, fillG: fillK * 0.85, fillB: fillK * 1.05,
      points: pts.slice(0, maxPts),
    });
  }

  private drawPipe(cam: Cam3D, look: SkyLook): void {
    const s = this.sim;
    const fb = this.fb;
    const [ar, ag, ab] = rgb(s.project.accent);
    const [kr, kg, kb] = look.snow;
    const lookAhead = fb.gpuOnly ? 860 : 520;
    const y0 = Math.max(0, Math.floor((s.rider.y - 120) / Y_STEP) * Y_STEP);
    const y1 = Math.min(RUN_LEN + 240, Math.ceil((s.rider.y + lookAhead) / Y_STEP) * Y_STEP);

    for (let y = y0; y < y1; y += Y_STEP) {
      const yn = y + Y_STEP;
      const cx0 = s.chuteCenterX(y), hw0 = s.chuteHalfW(y);
      const cx1 = s.chuteCenterX(yn), hw1 = s.chuteHalfW(yn);
      const stripe = ((Math.floor(y / Y_STEP) & 2) === 0);
      for (let i = 0; i < X_FRACS.length - 1; i++) {
        const f0 = X_FRACS[i], f1 = X_FRACS[i + 1];
        const x00 = cx0 + f0 * hw0, x10 = cx0 + f1 * hw0;
        const x01 = cx1 + f0 * hw1, x11 = cx1 + f1 * hw1;
        const z00 = s.surfaceZ(x00, y), z10 = s.surfaceZ(x10, y);
        const z01 = s.surfaceZ(x01, yn), z11 = s.surfaceZ(x11, yn);
        const isRim = i === 0 || i === X_FRACS.length - 2;
        // The rig's N·L shades the curved walls now (wallShade retired);
        // snow glints through a broad specular.
        const spec = 1.0, shin = 8;
        let r = stripe ? 236 : 216;
        let g = stripe ? 244 : 230;
        let b = stripe ? 252 : 244;
        if (isRim && stripe) {
          r = Math.round(r * 0.6 + ar * 0.4);
          g = Math.round(g * 0.6 + ag * 0.4);
          b = Math.round(b * 0.6 + ab * 0.4);
        }
        r = clamp(Math.round(r * kr), 0, 255);
        g = clamp(Math.round(g * kg), 0, 255);
        b = clamp(Math.round(b * kb), 0, 255);
        fb.drawTri(cam, x00, y, z00, x10, y, z10, x11, yn, z11, r, g, b, false, null, 0, spec, shin);
        fb.drawTri(cam, x00, y, z00, x11, yn, z11, x01, yn, z01, r, g, b, false, null, 0, spec, shin);
      }
      // Outer snowy deck beyond the curved halfpipe rims
      const spec = 1.0, shin = 8;
      const lRim0 = cx0 - hw0, lRim1 = cx1 - hw1;
      const rRim0 = cx0 + hw0, rRim1 = cx1 + hw1;
      const zL0 = s.surfaceZ(lRim0, y), zL1 = s.surfaceZ(lRim1, yn);
      const zR0 = s.surfaceZ(rRim0, y), zR1 = s.surfaceZ(rRim1, yn);
      const dr = Math.round(195 * kr), dg = Math.round(214 * kg), db = Math.min(255, Math.round(234 * kb));
      const deckW = fb.gpuOnly ? 165 : 260;
      fb.drawTri(cam, cx0 - deckW, y, zL0, lRim0, y, zL0, lRim1, yn, zL1, dr, dg, db, false, null, 0, spec, shin);
      fb.drawTri(cam, cx0 - deckW, y, zL0, lRim1, yn, zL1, cx1 - deckW, yn, zL1, dr, dg, db, false, null, 0, spec, shin);
      fb.drawTri(cam, rRim0, y, zR0, cx0 + deckW, y, zR0, cx1 + deckW, yn, zR1, dr + 10, dg + 10, Math.min(255, db + 8), false, null, 0, spec, shin);
      fb.drawTri(cam, rRim0, y, zR0, cx1 + deckW, yn, zR1, rRim1, yn, zR1, dr + 10, dg + 10, Math.min(255, db + 8), false, null, 0, spec, shin);
      // On GPU, rise faceted alpine canyon walls beyond the forest deck so the halfpipe winds through a real gorge.
      if (fb.gpuOnly) {
        const wOut = 290;
        const cRise0 = 58 + Math.sin(y * 0.018) * 18, cRise1 = 58 + Math.sin(yn * 0.018) * 18;
        const wr = clamp(Math.round(142 * kr), 0, 255), wg = clamp(Math.round(160 * kg), 0, 255), wb = clamp(Math.round(192 * kb), 0, 255);
        fb.drawTri(cam, cx0 - wOut, y, zL0 + cRise0, cx0 - deckW, y, zL0, cx1 - deckW, yn, zL1, wr, wg, wb, false, null, 0, 0.35, 10);
        fb.drawTri(cam, cx0 - wOut, y, zL0 + cRise0, cx1 - deckW, yn, zL1, cx1 - wOut, yn, zL1 + cRise1, (wr * 0.92) | 0, (wg * 0.94) | 0, wb, false, null, 0, 0.35, 10);
        fb.drawTri(cam, cx0 + deckW, y, zR0, cx0 + wOut, y, zR0 + cRise0, cx1 + wOut, yn, zR1 + cRise1, wr + 10, wg + 10, Math.min(255, wb + 10), false, null, 0, 0.35, 10);
        fb.drawTri(cam, cx0 + deckW, y, zR0, cx1 + wOut, yn, zR1 + cRise1, cx1 + deckW, yn, zR1, wr, wg, wb, false, null, 0, 0.35, 10);
      }
    }
  }

  /** Split gates every few hundred metres, and the finish arch. */
  private drawGates(cam: Cam3D): void {
    const s = this.sim, fb = this.fb;
    const [ar, ag, ab] = rgb(s.project.accent);
    const gateReach = fb.gpuOnly ? 820 : 480;
    const from = Math.ceil((s.rider.y - 20) / GATE_EVERY) * GATE_EVERY;
    for (let y = Math.max(GATE_EVERY, from); y <= Math.min(RUN_LEN, s.rider.y + gateReach); y += GATE_EVERY) {
      const finish = y >= RUN_LEN - GATE_EVERY / 2;
      const gy = finish ? RUN_LEN : y;
      const cx = s.chuteCenterX(gy), hw = s.chuteHalfW(gy);
      const zl = s.surfaceZ(cx - hw, gy), zr = s.surfaceZ(cx + hw, gy);
      const top = Math.max(zl, zr) + 34;
      const px = hw + 4;
      fb.drawBox(cam, cx - px - 3, gy - 2, zl - 2, cx - px + 3, gy + 2, top, 70, 80, 104, true);
      fb.drawBox(cam, cx + px - 3, gy - 2, zr - 2, cx + px + 3, gy + 2, top, 70, 80, 104, true);
      if (finish) {
        // Checkered finish banner.
        const cells = 12, cw = (px * 2) / cells;
        for (let i = 0; i < cells; i++) {
          for (let j = 0; j < 2; j++) {
            const dark = (i + j) & 1;
            const x0 = cx - px + i * cw, z0 = top - 10 + j * 5;
            fb.drawBox(cam, x0, gy - 1, z0, x0 + cw, gy + 1, z0 + 5, dark ? 24 : 245, dark ? 28 : 245, dark ? 40 : 245, true);
          }
        }
      } else {
        // A pennant on each post, pointing in.
        for (const side of [-1, 1]) {
          for (let i = 0; i < 3; i++) {
            const x0 = cx + side * (px - 3 - i * 5), x1 = cx + side * (px - 8 - i * 5);
            fb.drawBox(cam, Math.min(x0, x1), gy - 1, top - 9 + i, Math.max(x0, x1), gy + 1, top - i, ar, ag, ab, true);
          }
        }
      }
    }
  }

  private drawRail(cam: Cam3D, x: number, y: number): void {
    const fb = this.fb, s = this.sim;
    for (let d = 0; d < RAIL_LEN; d += 25) {
      const z0 = s.surfaceZ(x, y + d) + RAIL_LIFT, z1 = s.surfaceZ(x, y + d + 25) + RAIL_LIFT;
      fb.drawTri(cam, x - 2, y + d, z0, x + 2, y + d, z0, x + 2, y + d + 25, z1, 255, 196, 40, true, null, 0, 0.5, 20);
      fb.drawTri(cam, x - 2, y + d, z0, x + 2, y + d + 25, z1, x - 2, y + d + 25, z1, 255, 220, 90, true, null, 0, 0.5, 20);
      fb.drawBox(cam, x - 1, y + d, z0 - RAIL_LIFT, x + 1, y + d + 2, z0, 60, 66, 88, true);
    }
  }

  private drawGap(cam: Cam3D, cx: number, y: number): void {
    const fb = this.fb, s = this.sim;
    for (let lx = -GAP_HALF_W; lx < GAP_HALF_W; lx += 16) {
      const lxn = Math.min(GAP_HALF_W, lx + 16);
      const x = cx + lx, xn = cx + lxn;
      const lift = 0.8;
      const a = s.surfaceZ(x, y) + lift, b = s.surfaceZ(xn, y) + lift;
      const c = s.surfaceZ(xn, y + GAP_LEN) + lift, d = s.surfaceZ(x, y + GAP_LEN) + lift;
      fb.drawTri(cam, x, y, a, xn, y, b, xn, y + GAP_LEN, c, 22, 44, 82, true);
      fb.drawTri(cam, x, y, a, xn, y + GAP_LEN, c, x, y + GAP_LEN, d, 12, 24, 50, true);
      fb.drawBox(cam, x, y - 3, a - 1, xn, y, a + 1, 120, 190, 240, true);
    }
  }

  private drawLamps(cam: Cam3D): void {
    const s = this.sim, fb = this.fb;
    this.wxLights.length = 0;
    const lampReach = fb.gpuOnly ? 820 : 420;
    const from = Math.max(LAMP_EVERY, Math.floor((s.rider.y - 20) / LAMP_EVERY) * LAMP_EVERY);
    for (let y = from; y <= Math.min(RUN_LEN + 80, s.rider.y + lampReach); y += LAMP_EVERY) {
      for (const side of [-1, 1]) {
        const ly = y + (side > 0 ? LAMP_EVERY / 2 : 0);
        const x = s.chuteCenterX(ly) + side * (s.chuteHalfW(ly) + 9);
        const z = s.surfaceZ(x, ly);
        fb.drawBox(cam, x - 1, ly - 1, z, x + 1, ly + 1, z + 24, 40, 44, 60, true);
        fb.drawBox(cam, x - 3, ly - 3, z + 24, x + 3, ly + 3, z + 29, 255, 236, 160, true, 0.9);
        const sp = worldToScreen(cam, x, ly, z + 26, fb.w, fb.h, fb.w, fb.h);
        if (sp && sp.z > 0 && sp.z < 360) {
          this.wxLights.push({ x: sp.x, y: sp.y, rad: Math.max(12, 2400 / sp.z), r: 1.2, g: 0.85, b: 0.4, strength: 1 });
        }
      }
    }
  }

  draw(alpha = 0): Frame {
    const s = this.sim;
    const fb = this.fb;
    const look = SKIES[s.sky];
    fb.fogR = look.hor[0];
    fb.fogG = look.hor[1];
    fb.fogB = look.hor[2];
    fb.fogStart = fb.gpuOnly ? look.fogStart + 140 : look.fogStart;
    fb.fogEnd = fb.gpuOnly ? look.fogEnd + 360 : look.fogEnd;
    this.post.setGrade(fb, POWDER_GRADE[s.sky]);
    const floorAhead = s.surfaceZ(s.chuteCenterX(s.rider.y + 120), s.rider.y + 120);
    const mistAmt = s.sky === "night" ? 0.42 : s.sky === "dusk" ? 0.34 : 0;
    fb.mist = mistAmt > 0 ? {
      r: look.hor[0], g: look.hor[1], b: look.hor[2],
      amount: mistAmt, top: floorAhead + 6, depth: 26, near: 90,
      windX: s.calm ? 0 : s.t * 0.004, windY: s.calm ? 0 : s.t * 0.008, patch: 0.3,
    } : null;
    fb.clearSky(look.top[0], look.top[1], look.top[2], look.hor[0], look.hor[1], look.hor[2], 0.4);
    this.paintBackdrop(look);

    const r = s.rider;
    const sub = !s.calm && s.state === "ride" ? alpha : 0;
    const rx = r.x + r.vx * sub;
    const ry = r.y + r.vy * sub;
    const rz = r.z + r.vz * sub;
    const jx = s.shake > 0 && !s.calm ? (this.fx() * 2 - 1) * s.shake : 0;
    const speedK = clamp((r.vy - CRUISE) / (MAX_SPEED - CRUISE), 0, 1);
    const back = 78 + speedK * 18;
    const fov = 58 + speedK * 8;
    const rCx = s.chuteCenterX(ry);
    const fCx = s.chuteCenterX(ry + 84);
    const camX = rCx + (rx - rCx) * 0.55;
    const aimX = fCx + (rx - rCx) * 0.65;
    const camZ = Math.max(s.surfaceZ(camX, ry) + 52, rz + 26);
    const cam = makeCam3D(
      { x: camX + jx, y: ry - back, z: camZ },
      { x: aimX, y: ry + 84, z: Math.max(s.surfaceZ(aimX, ry + 84) + 10, rz - 30) },
      fb.w,
      fb.h,
      fov,
      6,
      fb.gpuOnly ? 960 : 620,
    );

    const { steps } = this.flashTick.tick(s.t);
    if (steps > 0) this.flashes.step(steps);
    const scored = !s.calm && s.score > this.prevScore;
    if (scored) {
      this.flashes.add(r.x, r.y + 8, r.z + 10, 1, 0.88, 0.45, 1.1, 14, 110);
    }
    this.prevScore = s.score;

    this.updateRig();

    const resetCarve = s.state === "title" || s.state === "intro" || r.y < this.prevCarveY - 40;
    if (resetCarve) this.carveTick.reset(s.t, s.levelIdx);
    const carveRes = this.carveTick.tick(s.t, s.levelIdx);
    if (resetCarve || carveRes.reset) {
      this.carve.clear();
      this.vfx.clear();
      this.prevAir = false;
    }
    this.prevCarveY = r.y;
    const cSteps = carveRes.steps;
    const carveEdge = clamp(r.vx * 0.28 + r.roll * 0.7, -1, 1);
    const carveGrounded = s.state === "ride" && !r.air && !s.grinding;
    for (let i = 0; i < cSteps; i++) {
      this.carve.step(r.x, r.y, r.z, r.vx, r.vy, carveEdge, carveGrounded, s.calm, 1);
    }
    if (!s.calm && s.state === "ride") {
      const snowCol: RGB = [
        Math.min(255, Math.round(244 * look.snow[0])),
        Math.min(255, Math.round(248 * look.snow[1])),
        Math.min(255, Math.round(255 * look.snow[2])),
      ];
      const iceCol: RGB = [
        Math.min(255, Math.round(196 * look.snow[0])),
        Math.min(255, Math.round(220 * look.snow[1])),
        Math.min(255, Math.round(245 * look.snow[2])),
      ];
      const floorZ = s.surfaceZ(r.x, r.y) + 0.6;
      if (carveGrounded && Math.abs(carveEdge) > 0.35 && (fb.gpuOnly || (s.t & 1) === 0)) {
        this.vfx.spray(
          r.x - Math.sign(carveEdge) * 2.5,
          r.y - 3,
          r.z + 1.2,
          -r.vx * 0.5 - Math.sign(carveEdge) * 1.1,
          r.vy * 0.25,
          1.35,
          fb.gpuOnly ? 3 : 2,
          [snowCol, iceCol],
          { spread: 0.75, grav: -0.14, size: 1.2, endSize: 0.45, life: 18, lit: true, floorZ },
        );
      }
      if (s.grinding) {
        this.vfx.spray(
          r.x,
          r.y - 2,
          r.z + 0.5,
          -r.vx * 0.3,
          r.vy * 0.15,
          1.1,
          fb.gpuOnly ? 3 : 2,
          [[255, 236, 130], [255, 168, 56], [120, 235, 255]],
          { spread: 1.0, grav: -0.12, size: 0.9, endSize: 0.35, life: 14, glow: 220 },
        );
      }
      if (this.prevAir && !r.air) {
        this.vfx.burst(r.x, r.y, r.z + 1, fb.gpuOnly ? 14 : 8, [snowCol, iceCol], {
          speed: 1.85, lift: 1.2, grav: -0.12, size: 1.4, endSize: 0.55, life: 22, lit: true, floorZ,
        });
      }
      if (scored) {
        this.vfx.burst(r.x, r.y + 4, r.z + 8, fb.gpuOnly ? 11 : 7, [[255, 242, 150], [141, 255, 154], [140, 224, 255]], {
          speed: 1.8, lift: 1.2, grav: -0.06, size: 1.1, endSize: 0.4, life: 18, glow: 215,
        });
      }
    }
    this.prevAir = r.air;
    if (cSteps > 0) this.vfx.step(cSteps, 0, 0, s.calm);

    this.drawPipe(cam, look);
    this.carve.draw(fb, cam, (x, y) => s.surfaceZ(x, y), look.snow, r.y - 100, r.y + (fb.gpuOnly ? 640 : 420), s.calm);
    this.drawGates(cam);
    if (look.lamps) this.drawLamps(cam);

    // Pines lining both curved rims of the halfpipe (2.5x denser multi-row alpine forest on GPU)
    const propReach = fb.gpuOnly ? 800 : 460;
    const pineStep = fb.gpuOnly ? 44 : 70;
    const pineY1 = Math.min(RUN_LEN + 80, r.y + propReach);
    for (let row = Math.max(0, Math.floor((r.y - 60) / pineStep)); 40 + row * pineStep <= pineY1; row++) {
      const y = 40 + row * pineStep;
      const cxL = s.chuteCenterX(y), hwL = s.chuteHalfW(y);
      const cxR = s.chuteCenterX(y + 22), hwR = s.chuteHalfW(y + 22);
      const lx = cxL - hwL - 14;
      const rx = cxR + hwR + 14;
      const zl = s.surfaceZ(lx, y);
      const zr = s.surfaceZ(rx, y + 22);
      fb.drawMesh(cam, this.pine, lx, y, zl, (row * 1.3) % 6.28, 1);
      fb.drawMesh(cam, this.pine, rx, y + 22, zr, (row * 1.7) % 6.28, 1);
      if ((row & 1) === 0 || fb.gpuOnly) {
        fb.drawMesh(cam, this.pine, cxL - hwL - 40, y + 16, zl, (row * 2.1) % 6.28, 1.3);
        fb.drawMesh(cam, this.pine, cxR + hwR + 44, y + 36, zr, (row * 2.5) % 6.28, 1.2);
      }
      if (fb.gpuOnly && (row % 2 === 0)) {
        fb.drawMesh(cam, this.pine, cxL - hwL - 78, y + 8, zl + 4, (row * 0.9) % 6.28, 1.48);
        fb.drawMesh(cam, this.pine, cxR + hwR + 82, y + 28, zr + 4, (row * 1.1) % 6.28, 1.42);
      }
    }

    // Collectibles, ramps, boulders
    for (const it of s.items) {
      if (it.kind === "rail") {
        if (it.y + RAIL_LEN > r.y - 30 && it.y < r.y + propReach) this.drawRail(cam, it.x, it.y);
        continue;
      }
      if (it.kind === "gap") {
        if (it.y + GAP_LEN > r.y - 30 && it.y < r.y + propReach) this.drawGap(cam, it.x, it.y);
        continue;
      }
      if (it.taken || it.y < r.y - 30 || it.y > r.y + propReach) continue;
      const iz = s.surfaceZ(it.x, it.y);
      if (it.kind === "ramp") {
        fb.drawMesh(cam, this.ramp, it.x, it.y, iz, 0, it.big ? 1.5 : 1);
      } else if (it.kind === "boulder") {
        const pulse = (s.t >> 3) & 1 ? 11 : 9;
        castGroundShadow(fb, cam, it.x, it.y, pulse, (gx, gy) => s.surfaceZ(gx, gy), 1, 0.5, { col: [186, 52, 74], step: 1.5 });
        fb.drawMesh(cam, this.boulder, it.x, it.y, iz, 0, 1.25);
      } else if (it.kind === "note") {
        castGroundShadow(fb, cam, it.x, it.y, 5, (gx, gy) => s.surfaceZ(gx, gy), 1, 0.5, { col: [42, 62, 96], step: 1.5 });
        fb.drawMesh(cam, this.note, it.x, it.y, iz + NOTE_LIFT - 4 + Math.sin(s.t * 0.1 + it.id) * 2, s.t * 0.05, 1.2);
      } else {
        castGroundShadow(fb, cam, it.x, it.y, 5, (gx, gy) => s.surfaceZ(gx, gy), 1, 0.5, { col: [42, 62, 96], step: 1.5 });
        fb.drawMesh(cam, this.gems[it.pr], it.x, it.y, iz + TASK_LIFT[it.pr] - 1 + Math.sin(s.t * 0.1 + it.id) * 2, s.t * 0.06, it.pr === "urgent" ? 1.4 : 1.15, 1, 0.45);
      }
    }

    // Rider + jointed carve/tuck/grab pose + ground shadow
    if (r.inv === 0 || (r.inv & 3) < 2) {
      const airH = Math.max(0, r.z - s.surfaceZ(r.x, r.y));
      castGroundShadow(fb, cam, r.x, r.y, clamp(6 - airH * 0.06, 2.5, 6), (gx, gy) => s.surfaceZ(gx, gy), 1, 0.5, { col: [42, 62, 96], step: 1.5 });
      const carve = clamp(r.vx * 0.25 + r.roll * 0.85, -1, 1);
      const tuck = r.air || s.calm ? 0 : speedK * 0.85;
      const grab = s.calm ? 0 : r.air ? clamp(Math.abs(r.pitch) + Math.abs(r.roll) + 0.45, 0.45, 1) : 0;
      const bPose = boarderPose(this.boarderRig.parts.length, PowderRunRenderer.BOARDER_SLOTS, s.calm ? 0 : s.t * 0.08, carve, tuck, grab);
      drawRig(fb, cam, this.boarderRig, bPose, r.x, r.y, r.z, r.yaw, 1, 1, r.pitch, r.roll);
    }
    this.vfx.draw(fb, cam);

    // Slices 15/14/32: lit snow into the framebuffer (no painter calls), then bloom & vignette.
    this.stepSnow(look);
    this.snow.draw(fb, s.sky === "night" ? 0.45 : s.sky === "dusk" ? 0.75 : 1, look.lamps ? this.wxLights : undefined);
    const night = s.sky === "night" ? 1 : s.sky === "dusk" ? 0.6 : 0;
    const fx = arcadeFx();
    this.post.apply(fb, { bloom: fx.bloom ? 0.4 + 0.4 * night : 0, vignette: vignetteFor(s.calm ? 0.8 : 1), grain: s.calm || !fx.grain ? 0 : 120, seed: s.t >> 1 });
    this.blitFB(fb);

    this.drawWeather(look, speedK);
    if (s.flash > 0 && !s.calm) {
      this.rect(0, 0, this.W, this.H, "#ffffff", clamp(s.flash / 8, 0, 0.55));
    }

    this.drawHud();
    for (let i = 0; i < s.pops.length; i++) {
      const p = s.pops[i];
      // Rises from just above the rider, who sits low in the frame.
      this.textC(p.text, this.W / 2, Math.round(this.H * 0.56 - (55 - p.life) * 0.4 - i * 9), p.color);
    }
    this.drawOverlays();
    return this.snapshot();
  }

  /** Snowfall, and speed lines when the rider is flying. */
  /** Falling snow, stepped per sim tick; thicker after dark, slanting with the rider's carve. */
  private stepSnow(look: SkyLook): void {
    const s = this.sim;
    const { steps } = this.snowTick.tick(s.t);
    const wind = clamp(-s.rider.vx * 0.25, -1, 1);
    for (let i = 0; i < steps; i++) this.snow.step(s.calm || !arcadeFx().weather ? "none" : "snow", look.stars ? 0.75 : 0.5, wind, this.fb.w, this.fb.h);
  }

  private drawWeather(look: SkyLook, speedK: number): void {
    const s = this.sim;
    if (s.calm) return;
    void look; // snowfall moved into the framebuffer (stepSnow)
    if (s.state === "ride" && speedK > 0.35) {
      const cx = this.W / 2, cy = this.H * 0.55;
      const n = Math.round(4 + speedK * 8);
      for (let i = 0; i < n; i++) {
        const a = ((i * 2.399 + s.t * 0.37) % (Math.PI * 2));
        const r0 = Math.max(this.W, this.H) * (0.42 + ((s.t * 7 + i * 31) % 40) / 200);
        const r1 = r0 + 14 + speedK * 18;
        this.line(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, "#ffffff", 0.35 + speedK * 0.3);
      }
    }
  }

  private heart(x: number, y: number, full: boolean): void {
    for (let j = 0; j < HEART.length; j++) {
      for (let i = 0; i < HEART[j].length; i++) {
        if (HEART[j][i] === "1") this.px(x + i, y + j, full ? "#ff5e8a" : "#3a4256");
      }
    }
  }

  private drawHud(): void {
    const s = this.sim;
    if (s.state !== "ride") return;
    const f = hudFrame(s.hud, this.W, this.H);
    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;
    this.band(0, ty + 22, 0.62);
    this.text(PixelPainter.clip(s.project.name, 14), lx, ty, s.project.accent);
    const sc = String(s.score).padStart(5, "0");
    this.text(sc, rx - textWidth(sc), ty, "#fff2a0");

    for (let i = 0; i < MAX_HEARTS; i++) this.heart(lx + i * 9, ty + 8, i < s.hearts);
    this.text(`${s.collected}/${s.totalCollect}`, lx + MAX_HEARTS * 9 + 4, ty + 9, "#c7e4ff");
    if (s.chain > 0) {
      const cb = `CHAIN X${Math.min(MAX_CHAIN, s.chain)}`;
      this.text(cb, rx - textWidth(cb), ty + 9, "#8dff9a");
    }
    const frac = clamp(s.rider.y / RUN_LEN, 0, 1);
    this.rect(lx, ty + 17, rx - lx, 2, INK);
    this.rect(lx, ty + 17, Math.round((rx - lx) * frac), 2, s.project.accent);

    // Trick feed: what's held, what's rotating, and the chain.
    const by = f.bottom.y - 22;
    if (s.held.length || s.heldGems) {
      const tricks = s.held.length ? `${s.held.join(" + ")}  ` : "";
      this.textC(`${tricks}${s.heldPts + s.heldGems} TO BANK`, f.content.cx, by, "#fff2a0");
    }
    if (s.trick) {
      const def = TRICK_DEFS[s.trick];
      const w = 48, x0 = Math.round(f.content.cx - w / 2), y0 = by + 9;
      this.rect(x0 - 1, y0 - 1, w + 2, 5, INK);
      const ok = s.trickT > 0.85;
      this.rect(x0, y0, Math.round(w * s.trickT), 3, ok ? "#8dff9a" : "#ff9e7a");
      this.textC(def.name, f.content.cx, y0 + 6, ok ? "#8dff9a" : "#ffffff");
    } else if (s.rider.air && !s.held.length && !s.heldGems) {
      const hint = s.inputMode === "pointer" ? "ARROWS: SPIN / FLIP / GRAB" : "SWIPE: SPIN / FLIP / GRAB";
      this.textC(hint, f.content.cx, by, "#c7e4ff");
    }
  }

  private drawOverlays(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const pointer = s.inputMode === "pointer";
    if (s.state === "title") {
      const top = Math.max(44, s.hud.top + 28);
      this.band(top, 82, 0.58);
      this.textC("3D HALFPIPE SNOWBOARD", cx, top + 6, "#c7e4ff");
      this.textC("POWDER RUN", cx, top + 18, "#fff2a0", 3);
      this.textC("CARVE THE WALLS TO BUILD SPEED", cx, top + 44, "#e6eefc");
      this.textC(pointer ? "IN THE AIR: ARROWS SPIN, FLIP, GRAB" : "IN THE AIR: SWIPE TO SPIN, FLIP, GRAB", cx, top + 54, "#a8f4e8");
      this.textC("LAND IT CLEAN OR LOSE A HEART", cx, top + 64, "#ff9e7a");
      const bot = this.H - s.hud.bottom - 64;
      this.band(bot, 42, 0.58);
      this.bevelButton(
        { x: Math.round(cx - 58), y: bot + 6, w: 116, h: 16 },
        pointer ? "CLICK TO DROP IN" : "TAP TO DROP IN",
        { shape: "chamfer", bg: "#245880", accent: "#7be3ff", fg: "#ffffff", keyBadge: pointer ? "SPC" : null, pulse: ((s.t >> 5) & 1) === 1, depth: 3 },
      );
      this.textC(`BEST ${s.best}`, cx, bot + 28, "#c7d0e6");
    } else if (s.state === "intro") {
      const by = Math.round(this.H * 0.4);
      this.band(by - 8, 52, 0.65);
      this.textC(`RUN ${s.levelIdx + 1} OF ${s.totalRuns} - ${SKIES[s.sky].label}`, cx, by, "#c7e4ff");
      this.textC(PixelPainter.clip(s.project.name, 20), cx, by + 12, s.project.accent, 2);
      this.textC(`${s.totalCollect} NOTES & TASKS TO COLLECT`, cx, by + 28, "#ffffff");
      this.textC("HIGH ONES NEED AIR - LAND TO BANK THEM", cx, by + 37, "#ff9e7a");
    } else if (s.state === "clear" && s.result) {
      const res = s.result;
      const by = Math.round(this.H * 0.3);
      this.band(by - 8, 84, 0.72);
      this.textC("RUN COMPLETE", cx, by, "#8dff9a");
      this.textC(res.grade, cx, by + 10, GRADE_COLOR[res.grade], 4);
      this.textC(`COLLECTED ${res.collected}/${res.total}`, cx, by + 36, "#ffffff");
      this.textC(`BAILS ${res.bails} - BEST CHAIN X${Math.min(MAX_CHAIN, res.bestChain)}`, cx, by + 45, "#c7e4ff");
      this.textC(`BONUS +${res.bonus}`, cx, by + 57, "#fff2a0");
      if (s.levelIdx + 1 < s.totalRuns && s.hearts < MAX_HEARTS) this.textC("+1 HEART", cx, by + 67, "#ff5e8a");
    } else if (s.state === "over") {
      const by = Math.round(this.H * 0.38);
      this.band(by - 8, 64, 0.75);
      this.textC("WIPED OUT", cx, by, "#ff5e8a", 2);
      this.textC(`${PixelPainter.clip(s.project.name, 16)} - ${Math.round(s.rider.y / 10)}M OF ${RUN_LEN / 10}M`, cx, by + 18, "#ffffff");
      this.textC(`SCORE ${s.score} - BEST ${s.best}`, cx, by + 28, "#fff2a0");
      if (s.stateT <= 0) {
        this.bevelButton(
          { x: Math.round(cx - 56), y: by + 37, w: 112, h: 15 },
          pointer ? "CLICK TO RETRY" : "TAP TO RETRY",
          { shape: "chamfer", bg: "#862842", accent: "#ff5e8a", fg: "#ffffff", keyBadge: pointer ? "SPC" : null, pulse: ((s.t >> 5) & 1) === 1, depth: 3 },
        );
      }
    } else if (s.state === "win") {
      const by = Math.round(this.H * 0.4);
      this.band(by - 8, 60, 0.72);
      this.textC("ALL RUNS CLEARED!", cx, by, "#8dff9a", 2);
      this.textC(`SCORE ${s.score} - BEST ${s.best}`, cx, by + 20, "#fff2a0");
      if (s.stateT <= 0) {
        this.bevelButton(
          { x: Math.round(cx - 56), y: by + 33, w: 112, h: 15 },
          pointer ? "CLICK AGAIN" : "TAP TO RIDE AGAIN",
          { shape: "chamfer", bg: "#246c4c", accent: "#8dff9a", fg: "#ffffff", keyBadge: pointer ? "SPC" : null, pulse: ((s.t >> 5) & 1) === 1, depth: 3 },
        );
      }
    }
  }
}
