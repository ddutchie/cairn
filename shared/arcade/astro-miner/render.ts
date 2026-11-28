/**
 * Astro Miner — 3D belt renderer & Orbital Comms RPG dialogue HUD.
 *
 * Renders:
 * - Deep cosmic sky + parallax starfield + shaded backdrop planet (optional ring)
 * - 3/4 ecliptic follow camera over spinning crystal-veined asteroids, mining skiff,
 *   Sector Beacon, pirate drones, glowing mining ribbons & 3D voxel exhaust/shatters
 * - Radial hyperspace warp streaks during star-system jumps
 * - Pixel Space Comms portrait box (animated speaker frame, raised nameplate,
 *   multi-line wrapped typewriter text, blinking cursor)
 * - Galaxy Star Map (with Trade Routes) and Ship Bay / Subsystem Repair overlays
 */

import { textWidth } from "../pixel/font";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { LightFlashPool } from "../pixel/flashes";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { PostFx, type PostGrade } from "../pixel/post";
import { Framebuffer3D, ensureFB, makeCam3D, worldToScreen, type Cam3D, type Mesh3D, type RigPointLight } from "../pixel/raster3d";
import { rgb } from "../pixel/terrain";
import { VoxelParticles } from "../pixel/voxels";
import {
  CRYSTAL_ORDER,
  CRYSTAL_TIERS,
  buildPortraitRGBA,
  getAsteroidMeshes,
  getBeaconMesh,
  getDroneMesh,
  getPlanetMesh,
  getShardMesh,
  getShipMesh,
  type CommsSpeaker,
  type CrystalTier,
} from "./models";
import {
  ARRIVAL_GRACE,
  AstroMinerSim,
  BEACON_DOCK_R,
  BELT_R,
  CONE_HALF,
  LOCK_FRAMES,
  PULSE_MAX_CD,
  RADAR_RANGE,
  UPGRADE_ORDER,
  UPGRADE_SPECS,
  WARP_DURATION,
  type SubsystemKey,
} from "./sim";

const SPACE_GRADE: PostGrade = {
  lift: [0.008, 0.012, 0.024],
  gamma: [1.0, 1.0, 1.02],
  gain: [1.03, 1.03, 1.06],
  sat: 1.12,
  filmic: 0.55,
};

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

interface PortraitSet<Img> {
  base: Img;
  talk: Img;
  blink: Img;
}

export class AstroMinerRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: AstroMinerSim;
  private fb: Framebuffer3D;
  private readonly post = new PostFx(4);
  private readonly flashes = new LightFlashPool(8);
  private readonly vfx = new VoxelParticles(96, 919);

  private readonly shipMesh: Mesh3D;
  private readonly droneMesh: Mesh3D;
  private readonly beaconMesh: Mesh3D;
  private readonly portraits: Record<CommsSpeaker, PortraitSet<Img>>;

  private camX = 0;
  private camY = -52;
  private lastCam: Cam3D | null = null;
  private lastSimT = -1;

  constructor(backend: PixelBackend<Img, Frame>, sim: AstroMinerSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    this.fb = ensureFB(null, sim.W, sim.H, 48_000);
    this.fb.enableGlow(true);
    this.fb.dither = 1;
    this.fb.customBackdrop = true;

    this.shipMesh = getShipMesh();
    this.droneMesh = getDroneMesh();
    this.beaconMesh = getBeaconMesh();

    this.portraits = {
      nova: this.loadPortrait("nova"),
      unit7: this.loadPortrait("unit7"),
      vex: this.loadPortrait("vex"),
      kai: this.loadPortrait("kai"),
    };
  }

  private loadPortrait(sp: CommsSpeaker): PortraitSet<Img> {
    return {
      base: this.makeImage(16, 16, buildPortraitRGBA(sp, "base")),
      talk: this.makeImage(16, 16, buildPortraitRGBA(sp, "talk")),
      blink: this.makeImage(16, 16, buildPortraitRGBA(sp, "blink")),
    };
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height, 48_000);
  }

  private consumeSimVfx(): void {
    const s = this.sim;
    if (s.t === this.lastSimT) return;
    this.lastSimT = s.t;

    for (const cue of s.vfxCues) {
      if (cue.kind === "crack") {
        this.vfx.burst(cue.x, cue.y, cue.z, 12, [cue.rgb, [110, 122, 146]], { speed: 1.8, lift: 0.7, grav: 0, drag: 0.94, life: 22, size: 1.5, glow: 170 });
        if (!s.calm) this.flashes.add(cue.x, cue.y, cue.z + 6, cue.rgb[0] / 255, cue.rgb[1] / 255, cue.rgb[2] / 255, 1.3, 18, 95);
      } else if (cue.kind === "shard") {
        this.vfx.burst(cue.x, cue.y, cue.z, 5, [cue.rgb, [255, 255, 255]], { speed: 1.2, lift: 0.5, grav: 0, drag: 0.9, life: 12, size: 0.9, glow: 200 });
      } else if (cue.kind === "pulse") {
        this.vfx.burst(cue.x, cue.y, cue.z, 14, [[80, 240, 255], [220, 255, 255]], { speed: 2.6, lift: 0.3, grav: 0, drag: 0.95, life: 20, size: 1.3, glow: 230 });
        if (!s.calm) this.flashes.add(cue.x, cue.y, cue.z + 8, 0.35, 0.92, 1.0, 1.7, 22, 140);
      } else if (cue.kind === "drone-kill") {
        this.vfx.burst(cue.x, cue.y, cue.z, 14, [[255, 100, 72], [255, 210, 96]], { speed: 2.1, lift: 0.7, grav: 0, drag: 0.93, life: 24, size: 1.6, glow: 220 });
        if (!s.calm) this.flashes.add(cue.x, cue.y, cue.z + 8, 1.0, 0.45, 0.2, 1.6, 24, 120);
      } else if (cue.kind === "hit") {
        this.vfx.burst(cue.x, cue.y, cue.z, 9, [[255, 78, 92], [255, 220, 140]], { speed: 1.8, lift: 0.5, grav: 0, drag: 0.93, life: 16, size: 1.2, glow: 210 });
        if (!s.calm) this.flashes.add(cue.x, cue.y, cue.z + 6, 1.0, 0.25, 0.3, 1.3, 16, 90);
      } else if (cue.kind === "repair") {
        this.vfx.burst(cue.x, cue.y, cue.z, 8, [[66, 227, 208], [210, 255, 248]], { speed: 1.3, lift: 0.8, grav: 0, drag: 0.92, life: 18, size: 1.1, glow: 200 });
      } else if (cue.kind === "laser-spark") {
        this.vfx.burst(cue.x, cue.y, cue.z, 2, [cue.rgb, [255, 248, 200]], { speed: 1.1, lift: 0.4, grav: 0, drag: 0.9, life: 9, size: 0.95, glow: 210 });
      }
    }
    s.vfxCues.length = 0;

    if (s.state === "play" && s.ship.thrusting && !s.calm && s.t % 2 === 0) {
      const bx = s.ship.x - Math.cos(s.ship.heading) * 9;
      const by = s.ship.y - Math.sin(s.ship.heading) * 9;
      this.vfx.spray(bx, by, s.ship.z + 1, -Math.cos(s.ship.heading) * 1.1, -Math.sin(s.ship.heading) * 1.1, 0, 1, [[66, 240, 255], [190, 252, 255]], {
        spread: 0.35,
        grav: 0,
        drag: 0.9,
        life: 11,
        size: 1.0,
        endSize: 0.2,
        glow: 190,
      });
    }

    this.vfx.step(1, 0, 0, s.calm);
    this.flashes.step(1);
  }

  /** Paint parallax starfield and shaded distant system planet directly into fb.buf32 before 3D draws. */
  private drawCosmicBackdrop(fb: Framebuffer3D, warpU = 0, tunnelK = 0): void {
    const sys = this.sim.currentSystem;
    const w = fb.w;
    const h = fb.h;
    const buf = fb.buf32;

    // 1. Parallax stars (fade static stars out during peak hyperspace tunnel)
    const starAlpha = 1 - tunnelK * 0.85;
    if (starAlpha > 0.08) {
      const starCount = 72;
      for (let i = 0; i < starCount; i++) {
        const layer = (i % 3) + 1;
        const parallax = 0.08 * layer;
        const seedX = ((i * 73 + sys.index * 41) * 2654435761) >>> 0;
        const seedY = ((i * 139 + sys.index * 19) * 2246822519) >>> 0;
        const sx = (((seedX % w) - Math.round(this.camX * parallax)) % w + w) % w;
        const sy = (((seedY % h) + Math.round(this.camY * parallax)) % h + h) % h;
        const rawTwinkle = this.sim.calm ? 210 : 165 + Math.round(75 * Math.sin(this.sim.t * 0.06 + i * 1.9));
        const twinkle = Math.round(rawTwinkle * starAlpha);
        const blue = Math.min(255, twinkle + 32);
        const red = layer === 3 ? twinkle : Math.max(40, twinkle - 18);
        buf[sy * w + sx] = ((255 << 24) | (blue << 16) | (twinkle << 8) | red) >>> 0;
      }
    }

    // 2. Distant shaded planet sphere (shrinks away on punch-in, destination planet rushes in after swap)
    // On GPU, a real 3D faceted planet sphere + tilted planetary ring mesh renders in render3DScene().
    if (fb.gpuOnly) return;
    let planetScale = 1;
    let cxFrac = 0.76;
    let cyFrac = 0.23;
    if (this.sim.state === "warp") {
      if (!this.sim.warpSwapped) {
        planetScale = Math.max(0, 1 - smoothstep(0.18, 0.34, warpU));
      } else {
        const arr = smoothstep(0.58, 0.96, warpU);
        planetScale = 0.24 + 0.76 * arr;
        cxFrac = 0.52 + (0.76 - 0.52) * arr;
        cyFrac = 0.35 + (0.23 - 0.35) * arr;
      }
    }
    if (planetScale <= 0.04) return;

    const pr = Math.max(6, Math.round(Math.min(w, h) * 0.145 * planetScale));
    const pcx = Math.round(w * cxFrac - this.camX * 0.03);
    const pcy = Math.round(h * cyFrac + this.camY * 0.025);
    const [br, bg, bb] = sys.planetBody;
    const [ar, ag, ab] = sys.planetBand;
    const y0 = Math.max(0, pcy - pr - 2);
    const y1 = Math.min(h - 1, pcy + pr + 2);
    const x0 = Math.max(0, pcx - pr - 2);
    const x1 = Math.min(w - 1, pcx + pr + 2);

    for (let y = y0; y <= y1; y++) {
      const dy = (y - pcy) / pr;
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const dx = (x - pcx) / pr;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1.0) continue;
        const nz = Math.sqrt(1.0 - d2);
        // Sunlit from top-left (-0.65, -0.52, 0.55)
        const ndl = clamp(-0.65 * dx - 0.52 * dy + 0.55 * nz, 0.06, 1.15);
        const rim = Math.pow(1 - nz, 2.2) * Math.max(0, -dx * 0.5 - dy * 0.4 + 0.3) * 0.65;
        const bandMix = sys.planetKind === "gas-giant"
          ? 0.5 + 0.5 * Math.sin(dy * 9.5 + dx * 1.4)
          : sys.planetKind === "terran"
            ? (Math.sin(dx * 5.2 + sys.index) * Math.cos(dy * 4.4) > 0.15 ? 0.85 : 0.0)
            : 0.25 + 0.25 * Math.sin(dy * 5.0 - dx * 3.0);
        const cr = br + (ar - br) * bandMix;
        const cg = bg + (ag - bg) * bandMix;
        const cb = bb + (ab - bb) * bandMix;
        const rOut = clamp(Math.round(cr * ndl + 150 * rim), 0, 255);
        const gOut = clamp(Math.round(cg * ndl + 205 * rim), 0, 255);
        const bOut = clamp(Math.round(cb * ndl + 255 * rim), 0, 255);
        buf[row + x] = ((255 << 24) | (bOut << 16) | (gOut << 8) | rOut) >>> 0;
      }
    }

    // 3. Optional tilted pixel ring around gas-giant / ice planet
    if (sys.hasRing && pr >= 8) {
      const rx = Math.round(pr * 1.75);
      const ry = Math.round(pr * 0.46);
      for (let a = -rx; a <= rx; a++) {
        const u = a / rx;
        const arc = Math.sqrt(Math.max(0, 1 - u * u));
        for (const sign of [1, -1]) {
          // Front arc draws in front of planet; back arc draws only outside planet radius
          const px = Math.round(pcx + a);
          const py = Math.round(pcy + sign * arc * ry - a * 0.24);
          if (px < 0 || px >= w || py < 0 || py >= h) continue;
          const insidePlanet = ((px - pcx) ** 2 + (py - pcy) ** 2) <= pr * pr;
          if (sign < 0 && insidePlanet) continue;
          const colR = clamp(Math.round(ar * 0.9), 0, 255);
          const colG = clamp(Math.round(ag * 0.9), 0, 255);
          const colB = clamp(Math.round(ab * 0.95), 0, 255);
          buf[py * w + px] = ((255 << 24) | (colB << 16) | (colG << 8) | colR) >>> 0;
        }
      }
    }
  }

  private drawRing3D(cam: Cam3D, wx: number, wy: number, wz: number, rad: number, halfW: number, r: number, g: number, b: number, glow: number): void {
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      this.fb.drawRibbon(
        cam,
        wx + Math.cos(a0) * rad, wy + Math.sin(a0) * rad, wz,
        wx + Math.cos(a1) * rad, wy + Math.sin(a1) * rad, wz,
        halfW, r, g, b, glow,
      );
    }
  }

  /** Concentric slipstream conduit rings + 3D star-streak ribbons + spool/exit bursts inside Framebuffer3D. */
  private drawWarpTunnel3D(cam: Cam3D, u: number, tunnelK: number): void {
    const s = this.sim;
    const fb = this.fb;
    const sx = s.ship.x;
    const sy = s.ship.y;
    const sz = s.ship.z;
    const [destR, destG, destB] = rgb(s.systems[s.warpTarget]?.accent ?? "#42f0ff");

    // 1. Spool-up contracting energy ring around ship before punch-in
    if (u < 0.30) {
      const sp = clamp(u / 0.28, 0, 1);
      const rad = 44 * (1 - sp) + 8;
      this.drawRing3D(cam, sx, sy, sz + 2, rad, 1.3 + sp * 1.4, 86, 240, 255, Math.round(140 + 110 * sp));
    }
    // Punch-in shockwave ring
    if (u >= 0.26 && u < 0.40) {
      const k = (u - 0.26) / 0.14;
      this.drawRing3D(cam, sx, sy, sz + 2, 10 + k * 95, 2.4 * (1 - k), 190, 252, 255, Math.round(240 * (1 - k)));
    }

    // 2. Main 3D Hyperspace Conduit (slipstream rings + stretched star streaks)
    if (tunnelK > 0.02) {
      const speedMul = s.calm ? 0.35 : 1;
      const ringCount = 7;
      const ringSpacing = 62;
      const scroll = (s.warpT * 28 * speedMul) % ringSpacing;
      const segs = 10;

      for (let rIdx = 0; rIdx < ringCount; rIdx++) {
        const distY = rIdx * ringSpacing - scroll - 18;
        if (distY < -35) continue;
        const wy = sy + distY;
        const fade = clamp(1 - Math.abs(distY) / 420, 0.15, 1) * tunnelK;
        const rad = (54 + Math.sin(rIdx * 0.9 + s.warpT * 0.12) * 5) * (0.9 + (1 - tunnelK) * 0.35);
        const swayX = s.calm ? 0 : Math.sin(wy * 0.015 + s.warpT * 0.15) * 12;
        const swayZ = s.calm ? 0 : Math.cos(wy * 0.012 + s.warpT * 0.11) * 7 + 4;
        const col = rIdx % 3 === 0 ? [66, 240, 255] : rIdx % 3 === 1 ? [destR, destG, destB] : [114, 174, 248];
        const glow = Math.round(215 * fade);
        const halfW = 1.4 * fade;
        for (let i = 0; i < segs; i++) {
          const a0 = (i / segs) * Math.PI * 2 + s.warpT * 0.03 * speedMul;
          const a1 = ((i + 1) / segs) * Math.PI * 2 + s.warpT * 0.03 * speedMul;
          fb.drawRibbon(
            cam,
            sx + swayX + Math.cos(a0) * rad, wy, sz + swayZ + Math.sin(a0) * rad * 0.72,
            sx + swayX + Math.cos(a1) * rad, wy, sz + swayZ + Math.sin(a1) * rad * 0.72,
            halfW, col[0]!, col[1]!, col[2]!, glow,
          );
        }
      }

      // 38 cylindrical hyperspace star-streak ribbons whipping past the hull
      const streakCount = 38;
      const travelSpan = 460;
      for (let i = 0; i < streakCount; i++) {
        const ang = ((i * 2.39996) % (Math.PI * 2));
        const rad = 18 + ((i * 37) % 72);
        const phase = ((i * 0.173 + s.warpT * 0.095 * speedMul) % 1);
        const headY = sy + 410 - phase * travelSpan;
        const len = (48 + (i % 4) * 18) * tunnelK;
        const tailY = headY + len;
        const x = sx + Math.cos(ang) * rad;
        const z = sz + 4 + Math.sin(ang) * rad * 0.72;
        const isGold = i % 7 === 0;
        const isAccent = i % 5 === 0;
        const cr = isGold ? 255 : isAccent ? destR : i % 2 === 0 ? 110 : 230;
        const cg = isGold ? 226 : isAccent ? destG : i % 2 === 0 ? 245 : 248;
        const cb = isGold ? 118 : isAccent ? destB : 255;
        fb.drawRibbon(cam, x, headY, z, x, tailY, z, (0.65 + (i % 3) * 0.35) * tunnelK, cr, cg, cb, Math.round(230 * tunnelK));
      }
    }

    // 3. Blazing Twin Ion Thruster Trails behind ship engine nacelles
    if (u > 0.14 && u < 0.90) {
      const trailK = u < 0.28 ? smoothstep(0.14, 0.28, u) : u > 0.76 ? 1 - smoothstep(0.76, 0.90, u) : 1;
      const trailLen = 14 + 34 * trailK;
      for (const side of [-3.6, 3.6]) {
        fb.drawRibbon(cam, sx + side, sy - 8.5, sz + 2, sx + side * 1.12, sy - 8.5 - trailLen, sz + 2.5, 0.85 * trailK + 0.25, 66, 240, 255, Math.round(185 * trailK));
        fb.drawRibbon(cam, sx + side, sy - 8.5, sz + 2, sx + side * 1.04, sy - 8.5 - trailLen * 0.5, sz + 2.2, 0.42 * trailK + 0.12, 235, 252, 255, Math.round(215 * trailK));
      }
    }

    // 4. Drop-out Arrival Shockwave
    if (u >= 0.76 && u < 0.92) {
      const k = (u - 0.76) / 0.16;
      this.drawRing3D(cam, sx, sy, sz + 2, 12 + k * 90, 2.2 * (1 - k), 255, 236, 150, Math.round(230 * (1 - k)));
    }
  }

  private render3DScene(alpha = 0): Cam3D {
    const s = this.sim;
    const fb = this.fb;
    const fx = arcadeFx();
    const sys = s.currentSystem;

    const warping = s.state === "warp";
    const warpU = warping ? clamp(s.warpT / WARP_DURATION, 0, 1) : 0;
    const diveIn = warping ? smoothstep(0.0, 0.28, warpU) : 0;
    const pullOut = warping ? smoothstep(0.76, 1.0, warpU) : 0;
    const chaseK = diveIn * (1 - pullOut);
    const tunnelK = warping ? smoothstep(0.24, 0.34, warpU) * (1 - smoothstep(0.74, 0.84, warpU)) : 0;

    // Follow camera tracks ship with subtle velocity look-ahead; snaps cleanly during warp swap
    const sub = s.state === "play" && !s.calm ? alpha : 0;
    const lookAheadX = s.state === "play" ? s.ship.vx * (8 + sub) : 0;
    const lookAheadY = s.state === "play" ? s.ship.vy * (8 + sub) : 0;
    const targetX = s.state === "title" ? Math.cos(s.t * 0.008) * 35 : s.ship.x + lookAheadX;
    const targetY = s.state === "title" ? Math.sin(s.t * 0.008) * 28 : s.ship.y + lookAheadY;
    if (warping) {
      this.camX = targetX;
      this.camY = targetY;
    } else {
      const k = sub > 0 ? 0.1 : 0.16;
      this.camX += (targetX - this.camX) * k;
      this.camY += (targetY - this.camY) * k;
    }

    const shakeAmp = !warping || s.calm ? 0
      : warpU >= 0.22 && warpU <= 0.36 ? 1.5
      : warpU >= 0.74 && warpU <= 0.84 ? 1.1
      : tunnelK * 0.45;
    const shakeX = shakeAmp > 0 ? Math.sin(s.warpT * 2.1) * shakeAmp : 0;
    const shakeZ = shakeAmp > 0 ? Math.cos(s.warpT * 2.7) * shakeAmp * 0.7 : 0;

    const beltEyeX = this.camX;
    const beltEyeY = this.camY - 92;
    const beltEyeZ = 134;
    const beltTgtX = this.camX;
    const beltTgtY = this.camY + 12;
    const beltTgtZ = 0;

    const chaseEyeX = s.ship.x + shakeX;
    const chaseEyeY = s.ship.y - 34;
    const chaseEyeZ = 15 + shakeZ;
    const chaseTgtX = s.ship.x + shakeX * 0.3;
    const chaseTgtY = s.ship.y + 180;
    const chaseTgtZ = 7;

    const eyeX = beltEyeX + (chaseEyeX - beltEyeX) * chaseK;
    const eyeY = beltEyeY + (chaseEyeY - beltEyeY) * chaseK;
    const eyeZ = beltEyeZ + (chaseEyeZ - beltEyeZ) * chaseK;
    const tgtX = beltTgtX + (chaseTgtX - beltTgtX) * chaseK;
    const tgtY = beltTgtY + (chaseTgtY - beltTgtY) * chaseK;
    const tgtZ = beltTgtZ + (chaseTgtZ - beltTgtZ) * chaseK;
    const fov = 54 + chaseK * 30;

    const cam = makeCam3D(
      { x: eyeX, y: eyeY, z: eyeZ },
      { x: tgtX, y: tgtY, z: tgtZ },
      fb.w,
      fb.h,
      fov,
      6,
      900,
    );
    this.lastCam = cam;

    const skyTopR = Math.round(sys.skyTop[0] * (1 - tunnelK) + 8 * tunnelK);
    const skyTopG = Math.round(sys.skyTop[1] * (1 - tunnelK) + 20 * tunnelK);
    const skyTopB = Math.round(sys.skyTop[2] * (1 - tunnelK) + 64 * tunnelK);
    const skyHorR = Math.round(sys.skyHor[0] * (1 - tunnelK) + 18 * tunnelK);
    const skyHorG = Math.round(sys.skyHor[1] * (1 - tunnelK) + 42 * tunnelK);
    const skyHorB = Math.round(sys.skyHor[2] * (1 - tunnelK) + 108 * tunnelK);

    fb.fogR = skyHorR;
    fb.fogG = skyHorG;
    fb.fogB = skyHorB;
    fb.fogStart = 320;
    fb.fogEnd = 740;
    fb.mist = null;
    fb.enableGlow(fx.bloom);
    this.post.setGrade(fb, SPACE_GRADE);

    fb.clearSky(skyTopR, skyTopG, skyTopB, skyHorR, skyHorG, skyHorB, 0.55);
    this.drawCosmicBackdrop(fb, warpU, tunnelK);

    // Dynamic point lights (up to 16 on GPU: ship, beacon, mining laser, drones, bolts, crystal gleams)
    const maxPts = fb.gpuOnly ? 16 : 8;
    const pts: RigPointLight[] = [
      { x: s.ship.x, y: s.ship.y - chaseK * 14, z: 4, r: 0.35, g: 0.9, b: 1.0, intensity: s.ship.thrusting ? (0.9 + tunnelK * 0.32) : 0.68, range: 65 + tunnelK * 25 },
      { x: 0, y: 0, z: 10, r: 0.26, g: 0.88, b: 0.82, intensity: 1.1, range: 120 },
    ];
    if (s.ship.miningTargetKind) {
      pts.push({ x: s.ship.miningX, y: s.ship.miningY, z: s.ship.miningZ + 4, r: 0.4, g: 0.96, b: 0.95, intensity: 1.25, range: 70 });
    }
    for (const d of s.drones.slice(0, fb.gpuOnly ? 6 : 2)) {
      pts.push({ x: d.x, y: d.y, z: 8, r: 1, g: 0.25, b: 0.3, intensity: 0.9, range: 58 });
    }
    if (fb.gpuOnly) {
      for (const b of s.bolts.slice(0, 4)) {
        pts.push({ x: b.x, y: b.y, z: b.z + 2, r: 1, g: 0.32, b: 0.36, intensity: 0.85, range: 44 });
      }
    }
    this.flashes.appendTo(pts, maxPts);

    fb.setLights({
      ambientR: 0.24 + tunnelK * 0.12,
      ambientG: 0.27 + tunnelK * 0.14,
      ambientB: 0.36 + tunnelK * 0.22,
      groundR: 0.14,
      groundG: 0.17,
      groundB: 0.26,
      sunDirX: -0.58,
      sunDirY: -0.42,
      sunDirZ: 0.7,
      sunR: 1.05,
      sunG: 1.02,
      sunB: 0.98,
      fillDirX: 0.55,
      fillDirY: 0.45,
      fillDirZ: -0.35,
      fillR: 0.24,
      fillG: 0.36,
      fillB: 0.54,
      points: pts,
    });

    const hideBelt = tunnelK > 0.72;

    // GPU-only 3D Cosmic Vista: real 3D rotating planet sphere + tilted planetary ring +
    // layered outer debris asteroid ring + Z-buffered volumetric nebula clouds.
    if (fb.gpuOnly) {
      let pScale = 1;
      let pxOff = 128;
      let pyOff = 230;
      let pzOff = -125;
      if (warping) {
        if (!s.warpSwapped) {
          pScale = Math.max(0, 1 - smoothstep(0.18, 0.34, warpU));
        } else {
          const arr = smoothstep(0.58, 0.96, warpU);
          pScale = 0.22 + 0.78 * arr;
          pxOff = 36 + (128 - 36) * arr;
          pyOff = 290 + (230 - 290) * arr;
          pzOff = -65 + (-125 + 65) * arr;
        }
      }
      if (pScale > 0.04) {
        const pm = getPlanetMesh(sys.index, sys.planetBody, sys.planetBand, sys.hasRing);
        const wx = this.camX * 0.82 + pxOff;
        const wy = this.camY * 0.82 + pyOff;
        const wz = pzOff;
        const pYaw = s.calm ? 0.4 : s.t * 0.0035;
        fb.drawMesh(cam, pm.body, wx, wy, wz, pYaw, 1.35 * pScale, 1, 0.05, 0.28, 12);
        if (pm.ring) {
          fb.drawMesh(cam, pm.ring, wx, wy, wz, pYaw * 0.6 + 0.5, 1.35 * pScale, 1, 0.08, 0.45, 16);
        }
      }

      if (!hideBelt) {
        // Layered background debris ring (64 tumbling low-poly boulders & crystal fragments)
        const bgCount = 64;
        const spinT = s.calm ? 0 : s.t;
        for (let i = 0; i < bgCount; i++) {
          const seedA = ((i * 97 + sys.index * 53) * 2654435761) >>> 0;
          const baseAng = (i / bgCount) * Math.PI * 2 + (seedA & 255) * 0.002;
          const orbSpeed = (i & 1 ? 1 : -1) * (0.00018 + (i % 5) * 0.00004);
          const ang = baseAng + spinT * orbSpeed;
          const ringLayer = i % 3;
          const rad = ringLayer === 0 ? 52 + (i * 19) % 210 : ringLayer === 1 ? 240 + (i * 29) % 150 : 340 + (i * 37) % 140;
          const dz = ringLayer === 0 ? -24 - (i % 7) * 5 : -14 - (i % 9) * 5;
          const rx = Math.cos(ang) * rad;
          const ry = Math.sin(ang) * rad;
          if (Math.abs(rx - this.camX) > 360 || Math.abs(ry - this.camY) > 360) continue;
          const set = getAsteroidMeshes(i & 3);
          const sc = 0.34 + (i % 5) * 0.11;
          const yaw = (seedA & 1023) * 0.006 + spinT * (0.007 + (i % 4) * 0.003);
          fb.drawMesh(cam, set.rock, rx, ry, dz, yaw, sc, 0.86, 0, 0.18, 8);
          if (i % 3 === 0) {
            const tier = CRYSTAL_ORDER[(i + sys.index) % CRYSTAL_ORDER.length]!;
            fb.drawMesh(cam, set.crystals[tier], rx, ry, dz, yaw, sc * 0.78, 0.92, 0.58, 0.55, 18);
          }
        }

        // World-space Z-buffered 3D nebula clouds & cosmic dust wisps
        const [acR, acG, acB] = rgb(sys.accent);
        const nebCount = 26;
        for (let i = 0; i < nebCount; i++) {
          const ang = (i / nebCount) * Math.PI * 2 + sys.index * 0.7;
          const rad = 65 + ((i * 67 + sys.index * 29) % 260);
          const nx = Math.cos(ang) * rad;
          const ny = Math.sin(ang) * rad;
          const nz = -16 + ((i * 13) % 24);
          const br = i & 1 ? acR : sys.planetBand[0];
          const bg = i & 1 ? acG : sys.planetBand[1];
          const bb = i & 1 ? acB : sys.planetBand[2];
          const sz = 24 + (i % 4) * 9;
          fb.gpuBillboards.push({
            x: nx, y: ny, z: nz,
            rx: sz, ry: sz * 0.68,
            r: br, g: bg, b: bb,
            a: 0.11 + (i % 3) * 0.03,
            glow: 0.32,
          });
        }
      }
    }

    if (!hideBelt) {
      // 1. Sector Relay Beacon at origin
      fb.drawMesh(cam, this.beaconMesh, 0, 0, -2, s.t * 0.012, 1.0, 1, 0.1, 0.4, 14);
      const shipToBeacon = Math.hypot(s.ship.x, s.ship.y);
      if (shipToBeacon < 135) {
        const dockCol = s.beaconDocked ? [66, 240, 208] : [72, 148, 224];
        this.drawRing3D(cam, 0, 0, 0.5, BEACON_DOCK_R, s.beaconDocked ? 1.2 : 0.7, dockCol[0]!, dockCol[1]!, dockCol[2]!, s.beaconDocked ? 170 : 90);
      }

      // 2. Asteroids & glowing Crystal Veins
      for (const a of s.asteroids) {
        const set = getAsteroidMeshes(a.variant);
        const bz = a.z + (s.calm ? 0 : Math.sin(s.t * 0.04 + a.bobPhase) * 1.4);
        const scale = a.radius / 13.5;
        const tint = a.hitFlash > 0 ? 1.28 : 1.0;
        fb.drawMesh(cam, set.rock, a.x, a.y, bz, a.yaw, scale, tint, a.hitFlash > 0 ? 0.1 : 0, 0.2, 8);
        const crystalScale = scale * (0.68 + 0.36 * clamp(a.hp / a.maxHp, 0.15, 1));
        fb.drawMesh(cam, set.crystals[a.tier], a.x, a.y, bz, a.yaw, crystalScale, tint, 0.7, 0.65, 20);
      }

      // 3. Magnetized Crystal Shards
      for (const sh of s.shards) {
        const mesh = getShardMesh(sh.tier);
        fb.drawMesh(cam, mesh, sh.x, sh.y, sh.z + 2, sh.yaw, 0.85, 1, 0.85, 0.7, 22);
      }

      // 4. Pirate Raider Drones & Telegraphed Locks
      for (const d of s.drones) {
        const bob = s.calm ? 0 : Math.sin(s.t * 0.08 + d.id) * 1.3;
        const tint = d.hitFlash > 0 ? 1.7 : 1.0;
        fb.drawMeshPose(cam, this.droneMesh, d.x, d.y, d.z + bob, d.heading - Math.PI / 2, 0, Math.sin(s.t * 0.06 + d.id) * 0.18, 1.45 + tint * 0);
        const ringPulse = s.calm ? 0 : Math.sin(s.t * 0.12 + d.id) * 2;
        this.drawRing3D(cam, d.x, d.y, 0.6, 15 + ringPulse, 0.75, 255, 70, 84, 130);
        if (d.telegraphT > 0) {
          const pulse = d.telegraphT > 38 && (s.t & 2) === 0;
          fb.drawRibbon(cam, d.x, d.y, d.z + 2, s.ship.x, s.ship.y, s.ship.z + 2, pulse ? 0.9 : 0.45, 255, pulse ? 180 : 66, 78, 210);
        }
      }

      // 5. Enemy Plasma Bolts
      if (s.bolts.length > 0) {
        const rig = fb.lights;
        fb.setLights(null);
        fb.glowPaint = 220;
        for (const b of s.bolts) {
          fb.drawBox(cam, b.x - 1.6, b.y - 1.6, b.z - 1.6, b.x + 1.6, b.y + 1.6, b.z + 1.6, 255, 78, 92, false);
          fb.drawRibbon(cam, b.x, b.y, b.z, b.x - b.vx * 3.5, b.y - b.vy * 3.5, b.z, 1.1, 255, 110, 82, 190);
        }
        fb.glowPaint = 0;
        fb.setLights(rig);
      }
    }

    // 6. Player Mining Skiff (blinks gently during invuln)
    const hideBlink = s.ship.invuln > 0 && ((s.ship.invuln >> 2) & 1) === 1;
    if (!hideBlink) {
      const hoverZ = s.ship.z + (s.calm ? 0 : Math.sin(s.t * 0.09) * 1.1);
      fb.drawMeshPose(cam, this.shipMesh, s.ship.x, s.ship.y, hoverZ, s.ship.heading - Math.PI / 2, s.ship.pitch, s.ship.roll, 1.0);
    }

    // 7a. Forward targeting cone + lock-on reticle
    if (s.state === "play") {
      const firing = s.ship.miningTargetKind !== null;
      const grace = s.arrivalGrace > 0;
      const cr = grace ? 120 : firing ? 255 : 66;
      const cg = grace ? 132 : firing ? 216 : 227;
      const cb = grace ? 158 : firing ? 90 : 208;
      const reach = s.laserReach;
      const ox = s.ship.x;
      const oy = s.ship.y;
      const oz = s.ship.z + 1.5;
      const h = s.ship.heading;
      for (const sign of [-1, 1]) {
        const a = h + sign * CONE_HALF;
        fb.drawRibbon(cam, ox + Math.cos(a) * 12, oy + Math.sin(a) * 12, oz, ox + Math.cos(a) * reach, oy + Math.sin(a) * reach, oz, 0.35, cr, cg, cb, 60);
      }
      const arcSegs = 6;
      for (let i = 0; i < arcSegs; i++) {
        const a0 = h - CONE_HALF + (i / arcSegs) * CONE_HALF * 2;
        const a1 = h - CONE_HALF + ((i + 1) / arcSegs) * CONE_HALF * 2;
        fb.drawRibbon(cam, ox + Math.cos(a0) * reach, oy + Math.sin(a0) * reach, oz, ox + Math.cos(a1) * reach, oy + Math.sin(a1) * reach, oz, 0.3, cr, cg, cb, 50);
      }
      if (s.ship.lockKind && s.ship.lockT < LOCK_FRAMES && !grace) {
        const k = s.ship.lockT / LOCK_FRAMES;
        this.drawRing3D(cam, s.ship.miningX, s.ship.miningY, s.ship.miningZ, 22 - 10 * k, 0.8, 255, 232, 130, 190);
      }
    }

    // 7. Auto-Mining Laser Beam, EMP Pulse Ring, and 3D Hyperspace Tunnel
    if (warping) {
      this.drawWarpTunnel3D(cam, warpU, tunnelK);
    }
    if (s.state === "play" && s.ship.miningTargetKind) {
      const mx = s.ship.x + Math.cos(s.ship.heading) * 8;
      const my = s.ship.y + Math.sin(s.ship.heading) * 8;
      const flicker = s.calm ? 1 : 0.85 + 0.3 * Math.sin(s.t * 0.7);
      const isDrone = s.ship.miningTargetKind === "drone";
      fb.drawRibbon(cam, mx, my, s.ship.z + 2.5, s.ship.miningX, s.ship.miningY, s.ship.miningZ, 1.65 * flicker, isDrone ? 255 : 58, isDrone ? 140 : 230, isDrone ? 72 : 255, 190);
      fb.drawRibbon(cam, mx, my, s.ship.z + 2.5, s.ship.miningX, s.ship.miningY, s.ship.miningZ, 0.7 * flicker, 255, 252, 220, 240);
    }
    if (s.pulseWave) {
      const alphaK = 1 - s.pulseWave.age / s.pulseWave.maxAge;
      this.drawRing3D(cam, s.pulseWave.x, s.pulseWave.y, 2, s.pulseWave.r, 2.2 * alphaK, 88, 240, 255, Math.round(230 * alphaK));
    }

    // 8. 3D Voxel Exhaust & Shatter Particles
    this.vfx.draw(fb, cam);

    this.post.apply(fb, {
      bloom: fx.bloom ? 0.58 + tunnelK * 0.1 : 0,
      vignette: vignetteFor(0.55 + tunnelK * 0.25),
      grain: fx.grain ? 70 : 0,
      seed: s.t,
    });

    this.blitFB(fb);
    return cam;
  }

  // -------------------------------------------------------------------------
  // 2D Space HUD, Orbital Comms & Overlays
  // -------------------------------------------------------------------------

  private drawHullAndStatus(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const sys = s.currentSystem;

    // System badge + Hull pips + Credits
    const leftX = f.top.lx;
    const topY = f.top.y;
    const panelW = Math.min(136, Math.max(84, s.shipPillRect().x - leftX - 4));
    this.bevelPanel({ x: leftX, y: topY, w: panelW, h: 28 }, { bg: "#0e1528", border: sys.accent, cut: 1, alpha: 0.9 });

    const maxChars = Math.max(8, Math.floor((panelW - 10) / 4));
    this.text(PixelPainter.clip(sys.name, maxChars), leftX + 4, topY + 3, "#ffffff", 1, INK);

    // 5 Hull pips
    for (let i = 0; i < s.ship.maxHull; i++) {
      const filled = i < s.ship.hull;
      const col = s.ship.hull <= 1 ? "#ff5a67" : s.ship.hull <= 2 ? "#ffb347" : "#42e3d0";
      this.rect(leftX + 4 + i * 7, topY + 11, 5, 4, filled ? col : "#1c2640");
    }

    // Credits next to hull
    const crTxt = `${s.credits} CR`;
    if (panelW >= 88) {
      this.text(crTxt, leftX + panelW - textWidth(crTxt) - 4, topY + 10, "#ffd84d", 1, INK);
    }

    // Warp charge meter
    const barW = Math.max(32, panelW - 36);
    const warpLabel = s.systemsStatus.warp.damaged ? "WRP!" : "WARP";
    this.text(warpLabel, leftX + 4, topY + 19, s.systemsStatus.warp.damaged ? "#ff5a67" : s.warpReady ? "#ffd84d" : "#99b4db", 1, null);
    this.bar(leftX + 28, topY + 20, barW, 4, s.warpCharge / 100, s.warpReady ? "#ffd84d" : "#42e3d0", "#172038", "#30446e");

    // Top-right MAP & SHIP pills
    const mr = s.mapPillRect();
    const sr = s.shipPillRect();
    const dmg = s.damagedSystems.length > 0;
    this.pill(mr, "MAP", { active: s.showMap, border: "#72aef8" });
    this.pill(sr, "SHIP", {
      active: s.showShip,
      bg: dmg ? "#5c2732" : undefined,
      border: dmg ? "#ff5a67" : "#42e3d0",
    });
  }

  private drawWorldLabels(cam: Cam3D): void {
    const s = this.sim;
    if (s.state !== "play" || s.showMap || s.showShip || s.showStation) return;

    if (s.beaconDocked) {
      const bPt = worldToScreen(cam, 0, 0, 24, this.W, this.H, this.fb.w, this.fb.h);
      if (bPt && bPt.y > 30 && bPt.y < this.H - 48) {
        const tag = "OUTPOST · DOCKED";
        const bw = textWidth(tag) + 8;
        const bx = clamp(Math.round(bPt.x - bw / 2), 6, this.W - bw - 6);
        const by = Math.round(bPt.y - 11);
        this.rect(bx, by, bw, 10, INK, 0.85);
        this.strokeRect(bx, by, bw, 10, "#42e3d0", 0.9);
        this.text(tag, bx + 4, by + 2, "#42e3d0", 1, null);
      }
    }

    // Label the asteroid currently being locked or mined
    const labelId = s.ship.miningTargetKind === "asteroid" ? s.ship.miningTargetId : s.ship.lockKind === "asteroid" ? s.ship.lockId : null;
    if (labelId !== null && s.arrivalGrace <= 0) {
      const rock = s.asteroids.find((a) => a.id === labelId);
      if (rock) {
        const pt = worldToScreen(cam, rock.x, rock.y, rock.z + 15, this.W, this.H, this.fb.w, this.fb.h);
        if (pt && pt.y > 32 && pt.y < this.H - 42) {
          const spec = CRYSTAL_TIERS[rock.tier];
          const label = rock.taskTitle ? PixelPainter.clip(rock.taskTitle, 18) : spec.label;
          const bw = textWidth(label) + 8;
          const bx = clamp(Math.round(pt.x - bw / 2), 6, this.W - bw - 6);
          const by = Math.round(pt.y - 12);
          this.rect(bx, by, bw, 11, INK, 0.85);
          this.strokeRect(bx, by, bw, 11, spec.color, 0.9);
          this.text(label, bx + 4, by + 2, spec.color, 1, null);
          const locking = s.ship.miningTargetKind === null;
          this.bar(bx + 2, by + 9, bw - 4, 1, locking ? clamp(s.ship.lockT / LOCK_FRAMES, 0, 1) : clamp(rock.hp / rock.maxHp, 0, 1), locking ? "#ffffff" : spec.color, "#1d263d");
        }
      }
    }

    this.drawScanAndEnemyMarkers(cam);

    // Floating score / status popups
    for (const f of s.floaters) {
      const pt = worldToScreen(cam, f.x, f.y, f.z, this.W, this.H, this.fb.w, this.fb.h);
      if (!pt) continue;
      this.textC(f.text, Math.round(pt.x), Math.round(pt.y), f.col, 1, INK);
    }

    // Edge beacon / nearest contract indicator if ship is far out
    if (Math.hypot(s.ship.x, s.ship.y) > 95) {
      const pt = worldToScreen(cam, 0, 0, 8, this.W, this.H, this.fb.w, this.fb.h);
      if (pt) {
        const ix = clamp(Math.round(pt.x), 14, this.W - 14);
        const iy = clamp(Math.round(pt.y), 38, this.H - 48);
        if (ix !== Math.round(pt.x) || iy !== Math.round(pt.y)) {
          this.rect(ix - 3, iy - 3, 6, 6, "#42e3d0", 0.9);
          this.textC("B", ix, iy - 2, INK, 1, null);
        }
      }
    }
  }

  private strokeEllipse(cx: number, cy: number, rx: number, ry: number, color: string, alpha: number): void {
    const n = 22;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      this.line(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry, cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry, color, alpha);
    }
  }

  private diamond(x: number, y: number, r: number, color: string, alpha: number, filled: boolean): void {
    this.line(x, y - r, x + r, y, color, alpha);
    this.line(x + r, y, x, y + r, color, alpha);
    this.line(x, y + r, x - r, y, color, alpha);
    this.line(x - r, y, x, y - r, color, alpha);
    if (filled) this.rect(x - 1, y - 1, 3, 3, color, alpha);
  }

  /**
   * Holographic dome radar (bottom centre): heading-up, squashed rings, the forward targeting cone as a wedge,
   * asteroids by crystal tier, pirate drones as pulsing red diamonds. A PULSE scan widens it to the whole belt.
   */
  private drawRadar(): void {
    const s = this.sim;
    if (s.state !== "play" || s.showMap || s.showShip || s.showStation) return;
    const rr = s.radarRect();
    const r = rr.w / 2;
    const ry = r * 0.58;
    const cx = rr.x + r;
    const cy = rr.y + rr.h - Math.round(ry) - 1;
    const scanning = s.scanT > 0;
    const range = scanning ? BELT_R : RADAR_RANGE;
    const ship = s.ship;
    const cosH = Math.cos(ship.heading);
    const sinH = Math.sin(ship.heading);

    // Disc backdrop, rings and dome arc
    for (let dy = -Math.round(ry); dy <= Math.round(ry); dy++) {
      const half = r * Math.sqrt(Math.max(0, 1 - (dy / ry) * (dy / ry)));
      this.rect(Math.round(cx - half), cy + dy, Math.round(half * 2), 1, "#08142a", 0.7);
    }
    const ringCol = scanning ? "#42f0ff" : "#2a6a86";
    this.strokeEllipse(cx, cy, r, ry, ringCol, 0.9);
    this.strokeEllipse(cx, cy, r * 0.66, ry * 0.66, "#1f5068", 0.7);
    this.strokeEllipse(cx, cy, r * 0.33, ry * 0.33, "#1f5068", 0.6);
    const domeSegs = 14;
    for (let i = 0; i < domeSegs; i++) {
      const a0 = (i / domeSegs) * Math.PI;
      const a1 = ((i + 1) / domeSegs) * Math.PI;
      this.line(cx + Math.cos(a0) * r, cy - Math.sin(a0) * r * 0.95, cx + Math.cos(a1) * r, cy - Math.sin(a1) * r * 0.95, "#42e3d0", 0.4);
    }

    // Forward targeting cone wedge: gold while the beam is firing
    const firing = ship.miningTargetKind !== null;
    const coneCol = s.arrivalGrace > 0 ? "#78849e" : firing ? "#ffd84d" : "#42e3d0";
    const ex = Math.sin(CONE_HALF) * r;
    const ey = Math.cos(CONE_HALF) * ry;
    this.line(cx, cy, cx - ex, cy - ey, coneCol, 0.9);
    this.line(cx, cy, cx + ex, cy - ey, coneCol, 0.9);
    const wedgeSegs = 6;
    for (let i = 0; i < wedgeSegs; i++) {
      const a0 = -CONE_HALF + (i / wedgeSegs) * CONE_HALF * 2;
      const a1 = -CONE_HALF + ((i + 1) / wedgeSegs) * CONE_HALF * 2;
      this.line(cx + Math.sin(a0) * r, cy - Math.cos(a0) * ry, cx + Math.sin(a1) * r, cy - Math.cos(a1) * ry, coneCol, 0.6);
    }

    const toRadar = (wx: number, wy: number): { x: number; y: number; far: boolean } => {
      const dx = wx - ship.x;
      const dy = wy - ship.y;
      const fwd = dx * cosH + dy * sinH;
      const right = dx * sinH - dy * cosH;
      let nx = right / range;
      let ny = fwd / range;
      const len = Math.hypot(nx, ny);
      const far = len > 1;
      if (far) {
        nx /= len;
        ny /= len;
      }
      return { x: Math.round(cx + nx * r), y: Math.round(cy - ny * ry), far };
    };

    // Beacon
    const bp = toRadar(0, 0);
    this.strokeRect(bp.x - 1, bp.y - 1, 3, 3, "#42e3d0", bp.far ? 0.5 : 1);

    // Asteroids (in range, or all of them while a scan is active)
    for (const a of s.asteroids) {
      const p = toRadar(a.x, a.y);
      if (p.far && !scanning) continue;
      const col = CRYSTAL_TIERS[a.tier].color;
      if (a.taskTitle) this.rect(p.x - 1, p.y - 1, 3, 3, col);
      else this.rect(p.x, p.y, 2, 2, col, 0.8);
    }
    // Shards and enemy bolts
    for (const sh of s.shards) {
      const p = toRadar(sh.x, sh.y);
      if (!p.far) this.px(p.x, p.y, "#ffffff", 1, 0.8);
    }
    for (const b of s.bolts) {
      const p = toRadar(b.x, b.y);
      if (!p.far) this.px(p.x, p.y, "#ff7a6a", 1, 1);
    }
    // Drones always on top, in red, even outside range (clamped to the rim)
    const pulse = s.calm || ((s.t >> 3) & 1) === 0;
    for (const d of s.drones) {
      const p = toRadar(d.x, d.y);
      const col = pulse ? "#ff4a5c" : "#ff9a8a";
      if (p.far) this.rect(p.x, p.y, 2, 2, col, 0.7);
      else {
        this.rect(p.x - 1, p.y, 3, 1, col);
        this.rect(p.x, p.y - 1, 1, 3, col);
      }
    }

    // Ship marker at the centre
    this.rect(cx, cy - 3, 1, 1, "#ffffff");
    this.rect(cx - 1, cy - 2, 3, 1, "#ffffff");
    this.rect(cx - 2, cy - 1, 5, 1, "#ffffff");
  }

  /** PULSE scan markers on every asteroid, plus red brackets, distance and edge pointers for pirate drones. */
  private drawScanAndEnemyMarkers(cam: Cam3D): void {
    const s = this.sim;
    const top = 34;
    const bot = this.H - 64;
    const left = 10;
    const right = this.W - 10;
    const proj = (x: number, y: number, z: number) => worldToScreen(cam, x, y, z, this.W, this.H, this.fb.w, this.fb.h);

    if (s.scanT > 0) {
      const fade = s.scanT < 60 ? s.scanT / 60 : 1;
      const nearest = s.asteroids
        .filter((a) => a.taskTitle)
        .sort((a, b) => Math.hypot(a.x - s.ship.x, a.y - s.ship.y) - Math.hypot(b.x - s.ship.x, b.y - s.ship.y))
        .slice(0, 3)
        .map((a) => a.id);
      for (const a of s.asteroids) {
        const pt = proj(a.x, a.y, a.z + 16);
        if (!pt) continue;
        const inside = pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bot;
        const x = clamp(Math.round(pt.x), left, right);
        const y = clamp(Math.round(pt.y), top, bot);
        const spec = CRYSTAL_TIERS[a.tier];
        this.diamond(x, y, inside ? 4 : 3, spec.color, 0.9 * fade, inside);
        if (inside && a.taskTitle && nearest.includes(a.id)) {
          this.textC(PixelPainter.clip(a.taskTitle, 10), x, y + 6, spec.color, 1, INK);
        }
      }
    }

    let nearestDrone: (typeof s.drones)[number] | null = null;
    let nearestD = Infinity;
    for (const d of s.drones) {
      const dd = Math.hypot(d.x - s.ship.x, d.y - s.ship.y);
      if (dd < nearestD) {
        nearestD = dd;
        nearestDrone = d;
      }
    }
    const pulse = s.calm || ((s.t >> 3) & 1) === 0;
    const col = pulse ? "#ff5a67" : "#ff9e8a";
    for (const d of s.drones) {
      const dist = Math.round(Math.hypot(d.x - s.ship.x, d.y - s.ship.y));
      const pt = proj(d.x, d.y, d.z + 4);
      if (!pt) continue;
      const inside = pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bot;
      const x = clamp(Math.round(pt.x), left, right);
      const y = clamp(Math.round(pt.y), top, bot);
      if (inside) {
        const half = 9;
        const l = 4;
        this.rect(x - half, y - half, l, 1, col);
        this.rect(x - half, y - half, 1, l, col);
        this.rect(x + half - l + 1, y - half, l, 1, col);
        this.rect(x + half, y - half, 1, l, col);
        this.rect(x - half, y + half, l, 1, col);
        this.rect(x - half, y + half - l + 1, 1, l, col);
        this.rect(x + half - l + 1, y + half, l, 1, col);
        this.rect(x + half, y + half - l + 1, 1, l, col);
        this.textC(`${dist}`, x, y + half + 3, col, 1, INK);
        if (d === nearestDrone && dist < 140) {
          this.textC(PixelPainter.clip(d.title, 14), x, y - half - 8, col, 1, INK);
        }
      } else {
        this.diamond(x, y, 4, col, 1, true);
        this.textC(`${dist}`, x, y + 6, col, 1, INK);
      }
    }
  }

  private drawActionControls(): void {
    const s = this.sim;
    if (s.state !== "play" || s.showMap || s.showShip || s.showStation) return;

    // Bottom-right circular PULSE arcade dome button
    const pr = s.pulseBtnRect();
    const ready = s.ship.pulseCd <= 0;
    const pulsePct = 1 - s.ship.pulseCd / PULSE_MAX_CD;
    this.bevelButton(pr, "PULSE", {
      shape: "dome",
      bg: ready ? "#1f5a7a" : "#1d2538",
      accent: ready ? "#42f0ff" : "#445478",
      fg: ready ? "#fff2a0" : "#8998b8",
      pulse: ready && !s.calm && ((s.t >> 4) & 1) === 0,
      disabled: !ready,
      subLabel: ready ? (s.inputMode === "pointer" ? "SPC" : null) : `${Math.round(pulsePct * 100)}%`,
    });

    this.drawRadar();

    // Weapons spooling notice after arriving in a system (beam locked out while you get your bearings)
    if (s.arrivalGrace > 0) {
      const f = hudFrame(s.hud, this.W, this.H);
      const label = "WEAPONS SPOOLING";
      this.text(label, f.top.lx, f.top.y + 33, "#ffd84d", 1, INK);
      this.bar(f.top.lx, f.top.y + 41, textWidth(label), 2, 1 - s.arrivalGrace / ARRIVAL_GRACE, "#ffd84d", "#172038");
    }

    // Always-visible Station Trade button when docked inside the Relay Beacon ring
    const stBtn = s.stationBtnRect();
    if (stBtn) {
      const val = s.stationCargoValue();
      this.actionPill(stBtn, "STATION TRADE", val > 0 ? `SELL +${val} CR` : "MARKET", {
        bg: "#164e63",
        border: "#42e3d0",
        fg: "#fff2a0",
        subFg: "#b8fff5",
        keyBadge: s.inputMode === "pointer" ? "T" : null,
      });
    }

    // Bottom-left contextual CTA (WARP JUMP or emergency FIX)
    const cta = s.ctaBtnRect();
    const info = s.ctaInfo();
    if (cta && info) {
      const isWarp = info.kind === "warp";
      const isRepair = info.kind === "repair";
      this.actionPill(cta, info.label, info.subLabel, {
        bg: isWarp ? "#7d4c14" : isRepair ? "#732333" : "#1b5868",
        border: isWarp ? "#ffd84d" : isRepair ? "#ff5a67" : "#42e3d0",
        fg: "#ffffff",
        subFg: isWarp ? "#fff2a0" : isRepair ? "#ffc2c8" : "#b8fff5",
        keyBadge: s.inputMode === "pointer" ? "E" : null,
      });
    }
  }

  /**
   * Pixel Space Comms HUD:
   * - Framed 16x16 animated speaker portrait (left)
   * - Chamfered dark-navy + champagne-gold dialogue panel with raised nameplate (right)
   * - Multi-line typewriter text + blinking advance cursor
   */
  private drawCommsBox(): void {
    const s = this.sim;
    const c = s.comms;
    if (!c || s.state !== "play" || s.showMap || s.showShip || s.showStation) return;

    const r = s.commsBoxRect();
    const ps = r.w < 230 ? 32 : 36;
    const px = r.x;
    const py = r.y + Math.floor((r.h - ps) / 2);
    const dx = px + ps + 4;
    const dy = r.y;
    const dw = Math.max(60, r.x + r.w - dx);
    const dh = r.h;

    const borderGold = "#d8c27a";
    const innerNavy = "#0e1528";

    // 1. Portrait Frame
    this.bevelPanel({ x: px, y: py, w: ps, h: ps }, { bg: "#101930", border: borderGold, cut: 2, alpha: 0.98 });
    this.strokeRect(px + 2, py + 2, ps - 4, ps - 4, "#2d406b", 0.9);
    // Corner gold bracket accents
    this.rect(px + 1, py + 1, 2, 2, borderGold, 0.9);
    this.rect(px + ps - 3, py + 1, 2, 2, borderGold, 0.9);
    this.rect(px + 1, py + ps - 3, 2, 2, borderGold, 0.9);
    this.rect(px + ps - 3, py + ps - 3, 2, 2, borderGold, 0.9);

    const lines = c.pages[c.page] ?? [""];
    const pageLen = lines.join("\n").length;
    const talking = c.revealedChars < pageLen;
    const pose: "base" | "talk" | "blink" = talking && !s.calm && ((s.t >> 2) & 1) === 1
      ? "talk"
      : !s.calm && (s.t % 170) >= 164
        ? "blink"
        : "base";
    const img = this.portraits[c.speaker][pose];
    this.imageRect(img, 0, 0, 16, 16, px + 2, py + 2, ps - 4, ps - 4);
    // Faint hologram scanlines
    for (let sy = py + 3; sy < py + ps - 3; sy += 2) {
      this.rect(px + 2, sy, ps - 4, 1, c.accent, 0.08);
    }

    // 2. Dialogue Panel
    this.bevelPanel({ x: dx, y: dy, w: dw, h: dh }, { bg: innerNavy, border: borderGold, cut: 2, alpha: 0.98 });
    this.strokeRect(dx + 2, dy + 2, dw - 4, dh - 4, "#26375e", 0.75);

    // 3. Raised Speaker Nameplate overlapping top-left corner of dialogue panel
    const tagW = Math.min(dw - 14, textWidth(c.name) + 16);
    const tagX = dx + 6;
    const tagY = dy - 6;
    this.bevelPanel({ x: tagX, y: tagY, w: tagW, h: 11 }, { bg: "#172342", border: borderGold, cut: 1, shadow: false, alpha: 1 });
    const ledOn = talking || ((s.t >> 4) & 1) === 0;
    this.rect(tagX + 4, tagY + 4, 2, 3, ledOn ? c.accent : "#38486b");
    this.text(c.name, tagX + 8, tagY + 3, "#ffffff", 1, INK);

    if (dw >= 185) {
      const roleW = textWidth(c.role);
      this.text(c.role, dx + dw - roleW - 7, dy + 4, c.accent, 1, null);
    }

    // 4. Multi-line Typewriter Text
    let remaining = c.revealedChars;
    for (let i = 0; i < lines.length && i < 3; i++) {
      const fullLine = lines[i]!;
      const take = clamp(remaining, 0, fullLine.length);
      if (take > 0) {
        this.text(fullLine.slice(0, take), dx + 7, dy + 11 + i * 8, "#eef4ff", 1, INK);
      }
      remaining -= fullLine.length + 1;
    }

    // 5. Blinking ▼ advance cursor (bottom-right)
    if (!talking) {
      const blinkOn = s.calm || ((s.t >> 4) & 1) === 0;
      if (c.pages.length > 1) {
        const pgTxt = `${c.page + 1}/${c.pages.length}`;
        this.text(pgTxt, dx + dw - textWidth(pgTxt) - 16, dy + dh - 8, "#94a6cc", 1, null);
      }
      if (blinkOn) {
        const ax = dx + dw - 11;
        const ay = dy + dh - 7;
        this.rect(ax, ay, 5, 1, "#fff2a0");
        this.rect(ax + 1, ay + 1, 3, 1, "#fff2a0");
        this.rect(ax + 2, ay + 2, 1, 1, "#fff2a0");
      }
    }
  }

  private drawMapOverlay(): void {
    const s = this.sim;
    if (!s.showMap) return;
    const p = s.overlayPanelRect();
    this.rect(0, 0, this.W, this.H, INK, 0.55);
    this.bevelPanel(p, { bg: "#0d1426", border: "#72aef8", accentBar: "#72aef8", cut: 2 });
    this.text("GALAXY TRADE MAP", p.x + 8, p.y + 7, "#fff2a0", 1, INK);
    this.pill(s.overlayCloseRect(), "X", { bg: "#3a2538", border: "#ff5a67" });

    // Trade route lines between wikilinked project systems
    const drawnPairs = new Set<string>();
    for (let i = 0; i < s.systems.length; i++) {
      const sysA = s.systems[i]!;
      const ra = s.mapNodeRect(i);
      const ax = ra.x + ra.w / 2;
      const ay = ra.y + ra.h / 2;
      for (const j of sysA.tradeRoutes) {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (drawnPairs.has(key)) continue;
        drawnPairs.add(key);
        const rb = s.mapNodeRect(j);
        const bx = rb.x + rb.w / 2;
        const by = rb.y + rb.h / 2;
        const hot = i === s.curSystemIdx || j === s.curSystemIdx;
        this.line(ax, ay, bx, by, hot ? "#42e3d0" : "#3a5588", hot ? 0.85 : 0.45);
      }
    }

    // Star System nodes
    for (let i = 0; i < s.systems.length; i++) {
      const sys = s.systems[i]!;
      const nr = s.mapNodeRect(i);
      const cx = nr.x + nr.w / 2;
      const cy = nr.y + nr.h / 2;
      const isCur = i === s.curSystemIdx;
      const isTarget = i === s.warpTarget;
      if (isCur) this.circle(cx, cy, 10, "#42e3d0", 0.85, true);
      else if (isTarget) this.circle(cx, cy, 10, "#ffd84d", 0.85, true);
      this.circle(cx, cy, 6, sys.accent, 0.95);
      if (sys.hasRing) this.line(cx - 8, cy + 2, cx + 8, cy - 2, "#e8f2ff", 0.85);
      const label = PixelPainter.clip(sys.name, 10);
      this.textC(label, cx, cy + 12, isCur ? "#42e3d0" : isTarget ? "#ffd84d" : "#dce6f8", 1, INK);
    }

    // Warp CTA or status footer (include system high-demand crystal for route planning)
    const sel = s.systems[s.warpTarget];
    const isRoute = s.currentSystem.tradeRoutes.includes(s.warpTarget);
    if (s.warpReady && sel) {
      const demand = CRYSTAL_TIERS[sel.demandTier].label;
      this.actionPill(s.mapWarpBtnRect(), `WARP -> ${PixelPainter.clip(sel.name, 8)}`, isRoute ? `+35% ROUTE · ${demand}` : `BUYS ${demand}`, {
        bg: "#7d4c14",
        border: "#ffd84d",
      });
    } else if (sel) {
      const demand = CRYSTAL_TIERS[sel.demandTier].label;
      const msg = isRoute ? `ROUTE -> ${PixelPainter.clip(sel.name, 9)} · +60% ${demand}` : `${PixelPainter.clip(sel.name, 10)} · BUYS ${demand}`;
      this.textC(msg, p.x + p.w / 2, p.y + p.h - 16, "#99b4db", 1, INK);
    }
  }

  private drawShipOverlay(): void {
    const s = this.sim;
    if (!s.showShip) return;
    const p = s.overlayPanelRect();
    this.rect(0, 0, this.W, this.H, INK, 0.55);
    this.bevelPanel(p, { bg: "#0d1426", border: "#42e3d0", accentBar: "#42e3d0", cut: 2 });
    this.text(`SHIP BAY · ${s.credits} CR`, p.x + 8, p.y + 7, "#fff2a0", 1, INK);
    this.pill(s.overlayCloseRect(), "X", { bg: "#3a2538", border: "#ff5a67" });

    // Subsystems rows
    const order: SubsystemKey[] = ["thrusters", "laser", "warp"];
    for (let i = 0; i < order.length; i++) {
      const sub = s.systemsStatus[order[i]!];
      const ry = p.y + 38 + i * 24;
      this.rect(p.x + 8, ry, p.w - 16, 18, "#14203b", 0.9);
      this.text(sub.label, p.x + 12, ry + 3, "#ffffff", 1, null);
      this.text(sub.damaged ? "OFFLINE" : "ONLINE", p.x + 12, ry + 10, sub.damaged ? "#ff5a67" : "#42e3d0", 1, null);
      if (sub.damaged) {
        const rr = s.shipRepairRect(i);
        const canFix = s.beaconDocked || s.cargo.carbon >= 2 || s.credits >= 25;
        this.bevelButton(rr, "REPAIR", {
          bg: canFix ? "#215a4a" : "#252c3f",
          accent: canFix ? "#42e3d0" : "#55607c",
          disabled: !canFix,
        });
      }
    }

    // Crystal Cargo grid (2x3)
    const cy = p.y + 118;
    this.text("CARGO HOLD", p.x + 8, cy, "#99b4db", 1, null);
    const colW = Math.floor((p.w - 20) / 2);
    CRYSTAL_ORDER.forEach((tier: CrystalTier, idx: number) => {
      const spec = CRYSTAL_TIERS[tier];
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const gx = p.x + 8 + col * (colW + 4);
      const gy = cy + 12 + row * 16;
      this.rect(gx, gy, colW, 13, "#14203b", 0.85);
      this.rect(gx + 3, gy + 4, 5, 5, spec.color);
      const shortLabel = spec.id === "gold" ? "GOLD ORE" : PixelPainter.clip(spec.label, 8);
      this.text(shortLabel, gx + 11, gy + 4, "#dce6f8", 1, null);
      const cnt = `${s.cargo[tier]}`;
      this.text(cnt, gx + colW - textWidth(cnt) - 4, gy + 4, spec.color, 1, null);
    });
  }

  private drawStationOverlay(): void {
    const s = this.sim;
    if (!s.showStation) return;
    const sys = s.currentSystem;
    const p = s.overlayPanelRect();
    this.rect(0, 0, this.W, this.H, INK, 0.58);
    this.bevelPanel(p, { bg: "#0d1426", border: "#d8c27a", accentBar: "#42e3d0", cut: 2 });

    // Header: Vex mini portrait + station title + live Credits + X close
    this.strokeRect(p.x + 6, p.y + 4, 18, 18, "#d8c27a", 0.95);
    this.imageRect(this.portraits.vex.base, 0, 0, 16, 16, p.x + 7, p.y + 5, 16, 16);
    const titleMax = Math.max(8, Math.floor((p.w - 94) / 4));
    this.text(PixelPainter.clip(`${sys.name} OUTPOST`, titleMax), p.x + 28, p.y + 6, "#ffffff", 1, INK);
    this.text(`${s.credits} CR`, p.x + 28, p.y + 15, "#ffd84d", 1, INK);
    this.pill(s.overlayCloseRect(), "X", { bg: "#3a2538", border: "#ff5a67" });

    // Tabs: MARKET vs UPGRADES
    this.pill(s.stationTabRect("market"), "MARKET", { active: s.stationTab === "market", border: "#42e3d0" });
    this.pill(s.stationTabRect("upgrades"), "UPGRADES", { active: s.stationTab === "upgrades", border: "#ffd84d" });

    if (s.stationTab === "market") {
      const demSpec = CRYSTAL_TIERS[sys.demandTier];
      const surSpec = CRYSTAL_TIERS[sys.surplusTier];
      this.text(`HI DEMAND: ${demSpec.label} +60%`, p.x + 9, p.y + 46, "#3ef28c", 1, null);
      if (p.w >= 245) {
        const surTxt = `SURPLUS: ${surSpec.id === "gold" ? "GOLD" : surSpec.label}`;
        this.text(surTxt, p.x + p.w - textWidth(surTxt) - 9, p.y + 46, "#ffd84d", 1, null);
      }

      for (let i = 0; i < CRYSTAL_ORDER.length; i++) {
        const tier = CRYSTAL_ORDER[i]!;
        const spec = CRYSTAL_TIERS[tier];
        const r = s.stationMarketRowRect(i);
        const br = s.stationBuyRect(i);
        const sr = s.stationSellRect(i);
        const buyCost = s.buyPrice(tier, sys);
        const sellGain = s.sellPrice(tier, sys);
        const held = s.cargo[tier];
        const stock = sys.marketStock[tier];
        const isDemand = tier === sys.demandTier;
        const isSurplus = tier === sys.surplusTier;

        this.rect(r.x, r.y, r.w, r.h, isDemand ? "#13292d" : isSurplus ? "#262319" : "#14203b", 0.9);
        this.rect(r.x + 3, r.y + Math.floor((r.h - 6) / 2), 5, 6, spec.color);

        const shortName = spec.id === "gold" ? "GOLD" : spec.id === "amethyst" ? "AMTHYST" : spec.id === "sapphire" ? "SAPPHIR" : spec.label;
        const label = `${shortName}${isDemand ? "+" : isSurplus ? "-" : ""}`;
        const labelY = r.y + Math.max(2, Math.floor((r.h - 5) / 2));
        this.text(label, r.x + 11, labelY, isDemand ? "#3ef28c" : "#dce6f8", 1, null);

        const heldStr = `x${held}`;
        const heldX = br.x - textWidth(heldStr) - 4;
        if (heldX > r.x + 42) {
          this.text(heldStr, heldX, labelY, held > 0 ? "#ffffff" : "#647290", 1, null);
        }

        const canBuy = stock > 0 && s.credits >= buyCost;
        this.bevelButton(br, `B:${buyCost}`, {
          bg: canBuy ? "#1f4e78" : "#222a3d",
          accent: canBuy ? "#72aef8" : "#44506d",
          fg: canBuy ? "#ffffff" : "#6f7a96",
          disabled: !canBuy,
          depth: 1,
        });

        const canSell = held > 0;
        this.bevelButton(sr, `S:${sellGain}`, {
          bg: canSell ? (isDemand ? "#1c6344" : "#245464") : "#222a3d",
          accent: canSell ? (isDemand ? "#3ef28c" : "#42e3d0") : "#44506d",
          fg: canSell ? "#fff2a0" : "#6f7a96",
          disabled: !canSell,
          depth: 1,
        });
      }

      const sellVal = s.stationCargoValue(sys);
      this.bevelButton(s.stationSellAllRect(), sellVal > 0 ? `SELL ALL CARGO (+${sellVal} CR)` : "CARGO HOLD EMPTY", {
        bg: sellVal > 0 ? "#1f6148" : "#222a3d",
        accent: sellVal > 0 ? "#3ef28c" : "#44506d",
        fg: sellVal > 0 ? "#fff2a0" : "#7884a0",
        disabled: sellVal <= 0,
      });
    } else {
      // Upgrades & Services tab
      for (let i = 0; i < UPGRADE_ORDER.length; i++) {
        const key = UPGRADE_ORDER[i]!;
        const spec = UPGRADE_SPECS[key];
        const lv = s.upgrades[key];
        const cost = s.upgradeCost(key);
        const r = s.stationUpgradeRowRect(i);
        const br = s.stationUpgradeBtnRect(i);
        this.rect(r.x, r.y, r.w, r.h, "#14203b", 0.9);
        this.text(`${spec.label} LV ${lv}/4`, r.x + 5, r.y + 3, "#ffffff", 1, null);
        this.text(spec.desc, r.x + 5, r.y + 12, "#89b4db", 1, null);
        const canBuy = cost !== null && s.credits >= cost;
        this.bevelButton(br, cost !== null ? `${cost} CR` : "MAXED", {
          bg: canBuy ? "#6e4e18" : "#222a3d",
          accent: canBuy ? "#ffd84d" : "#44506d",
          fg: canBuy ? "#fff2a0" : "#7884a0",
          disabled: !canBuy,
          depth: 2,
        });
      }

      // Row 3: Free / paid Overhaul (repairs subsystems + full hull)
      const rOver = s.stationUpgradeRowRect(3);
      const bOver = s.stationUpgradeBtnRect(3);
      const hasDmg = s.damagedSystems.length > 0;
      const needHull = s.ship.hull < s.ship.maxHull;
      const canOverhaul = hasDmg || (needHull && s.credits >= 60);
      this.rect(rOver.x, rOver.y, rOver.w, rOver.h, hasDmg ? "#2e1c2b" : "#14203b", 0.9);
      this.text("DOCK OVERHAUL", rOver.x + 5, rOver.y + 3, hasDmg ? "#ff9eab" : "#ffffff", 1, null);
      this.text(hasDmg ? "FIX ALL RIGS + HULL" : "FULL HULL PATCH", rOver.x + 5, rOver.y + 12, "#42e3d0", 1, null);
      this.bevelButton(bOver, hasDmg ? "FREE" : needHull ? "60 CR" : "FULL", {
        bg: canOverhaul ? "#1f5e52" : "#222a3d",
        accent: canOverhaul ? "#42e3d0" : "#44506d",
        fg: canOverhaul ? "#fff2a0" : "#7884a0",
        disabled: !canOverhaul,
        depth: 2,
      });

      // Row 4: Warp Cell charge
      const rCell = s.stationUpgradeRowRect(4);
      const bCell = s.stationUpgradeBtnRect(4);
      const canCell = s.warpCharge < 100 && s.credits >= 90;
      this.rect(rCell.x, rCell.y, rCell.w, rCell.h, "#14203b", 0.9);
      this.text("WARP CELL (+35%)", rCell.x + 5, rCell.y + 3, "#ffffff", 1, null);
      this.text(`CORE AT ${Math.round(s.warpCharge)}%`, rCell.x + 5, rCell.y + 12, "#ffd84d", 1, null);
      this.bevelButton(bCell, s.warpCharge >= 100 ? "READY" : "90 CR", {
        bg: canCell ? "#214e78" : "#222a3d",
        accent: canCell ? "#42f0ff" : "#44506d",
        fg: canCell ? "#ffffff" : "#7884a0",
        disabled: !canCell,
        depth: 2,
      });
    }
  }

  private drawWarpOverlay(): void {
    const s = this.sim;
    if (s.state !== "warp") return;
    const f = hudFrame(s.hud, this.W, this.H);
    const u = clamp(s.warpT / WARP_DURATION, 0, 1);
    const targetName = s.warpSwapped ? s.currentSystem.name : (s.systems[s.warpTarget]?.name ?? "SECTOR");

    // Entry punch-in flash and drop-out exit flash (kept gentle in calm mode)
    const maxFlash = s.calm ? 0.25 : 0.72;
    if (u >= 0.26 && u <= 0.34) {
      const k = 1 - Math.abs((u - 0.3) / 0.04);
      this.rect(0, 0, this.W, this.H, "#dff9ff", clamp(k, 0, 1) * maxFlash * 0.75);
    } else if (u >= 0.76 && u <= 0.85) {
      const k = 1 - Math.abs((u - 0.8) / 0.045);
      this.rect(0, 0, this.W, this.H, "#fff6d6", clamp(k, 0, 1) * maxFlash);
    }

    // Sleek top-center Hyperspace Transit Card clear of ship & 3D tunnel
    const w = Math.min(200, f.top.rx - f.top.lx - 8);
    const h = s.warpTradeRoute ? 28 : 22;
    const x = Math.round(f.top.cx - w / 2);
    const y = f.top.y + 4;
    this.bevelPanel({ x, y, w, h }, { bg: "#0e1528", border: "#42e3d0", cut: 2, alpha: 0.92 });
    const title = PixelPainter.clip(`HYPERSPACE -> ${targetName}`, Math.max(12, Math.floor((w - 12) / 4)));
    this.textC(title, f.top.cx, y + 4, "#fff2a0", 1, INK);
    this.bar(x + 8, y + 13, w - 16, 4, u, s.warpTradeRoute ? "#ffd84d" : "#42f0ff", "#172038", "#324975");
    if (s.warpTradeRoute) {
      this.textC("+35% TRADE ROUTE", f.top.cx, y + 20, "#ffd84d", 1, null);
    }
  }

  private drawTitleAndOver(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);

    if (s.state === "title") {
      this.rect(0, 0, this.W, this.H, INK, 0.42);
      const titleY = Math.max(f.top.y + 18, Math.round(this.H * 0.23));
      this.band(titleY - 8, 42, 0.58);
      this.textC("ASTRO MINER", f.content.cx, titleY, "#fff2a0", 2, INK);
      this.textC("MINE TASKS · WARP SYSTEMS", f.content.cx, titleY + 20, "#7df5ff", 1, INK);
      const btn = s.titleBtnRect();
      this.bevelButton(btn, s.inputMode === "pointer" ? "LAUNCH" : "TAP TO LAUNCH", {
        shape: "chamfer",
        bg: "#1f5a7a",
        accent: "#42e3d0",
        fg: "#fff2a0",
        pulse: !s.calm && ((s.t >> 4) & 1) === 0,
        keyBadge: s.inputMode === "pointer" ? "ENT" : null,
      });
      if (s.best > 0) {
        this.textC(`BEST ${s.best}`, f.content.cx, btn.y + btn.h + 10, "#ffd84d", 1, INK);
      }
      return;
    }

    if (s.state === "over") {
      this.rect(0, 0, this.W, this.H, INK, 0.65);
      const pw = Math.min(220, f.content.rx - f.content.lx - 12);
      const ph = 116;
      const px = Math.round(f.content.cx - pw / 2);
      const py = Math.round(this.H / 2 - ph / 2);
      this.bevelPanel({ x: px, y: py, w: pw, h: ph }, { bg: "#14182b", border: "#ff5a67", accentBar: "#ff5a67", cut: 2 });
      this.textC("HULL BREACHED", f.content.cx, py + 12, "#ff5a67", 2, INK);
      this.textC(`SCORE ${s.score} · ${s.credits} CR`, f.content.cx, py + 36, "#fff2a0", 1, INK);
      this.textC(`CLEARED ${s.cleared.length} TASKS`, f.content.cx, py + 50, "#42e3d0", 1, INK);
      this.textC(`BEST ${s.best}`, f.content.cx, py + 64, "#c7e4ff", 1, INK);
      const btn = { x: px + Math.round((pw - 116) / 2), y: py + 82, w: 116, h: 22 };
      this.bevelButton(btn, s.inputMode === "pointer" ? "LAUNCH AGAIN" : "TAP TO RETRY", {
        bg: "#1f5a7a",
        accent: "#42e3d0",
        fg: "#ffffff",
      });
    }
  }

  draw(alpha = 0): Frame {
    this.consumeSimVfx();
    const cam = this.render3DScene(alpha);

    if (this.sim.state === "play") {
      this.drawWorldLabels(cam);
      this.drawHullAndStatus();
      this.drawActionControls();
      this.drawCommsBox();
      this.drawMapOverlay();
      this.drawShipOverlay();
      this.drawStationOverlay();
    } else if (this.sim.state === "warp") {
      this.drawWarpOverlay();
    } else {
      this.drawTitleAndOver();
    }

    return this.snapshot();
  }
}
