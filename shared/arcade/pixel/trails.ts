/**
 * Ground-conforming displacement trails (realism slices 38 & 39):
 * - `SnowCarveTrail`: sculpted 3D snowboard trench with icy shadow floor, raised
 *   left/right berms shaded by `LightRig`, landing craters, and powder spray.
 * - `FootprintTrail`: alternating left/right boot impressions on snow, sand,
 *   mud, and ash with stippled fade-out.
 *
 * Pure TypeScript, no DOM. Zero painter calls.
 */
import { clamp } from "./kinds";
import type { Cam3D, Framebuffer3D } from "./raster3d";

interface CarveSample {
  x: number;
  y: number;
  z: number;
  edge: number;
  gap: boolean;
  crater: number;
}

interface SprayPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

/** 3D sculpted snowboard trench, raised side berms, landing craters & powder spray (slice 38). */
export class SnowCarveTrail {
  private readonly samples: CarveSample[] = [];
  private readonly spray: SprayPuff[] = [];
  private wasGrounded = false;
  private hadBreak = false;
  private spraySeed = 1;

  constructor(readonly cap = 72, readonly sprayCap = 24) {}

  get count(): number {
    return this.samples.length;
  }

  get sprayCount(): number {
    return this.spray.length;
  }

  clear(): void {
    this.samples.length = 0;
    this.spray.length = 0;
    this.wasGrounded = false;
    this.hadBreak = false;
  }

  private rand(): number {
    this.spraySeed = (this.spraySeed * 1664525 + 1013904223) >>> 0;
    return this.spraySeed / 4294967296;
  }

  private addSpray(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number): void {
    if (this.spray.length >= this.sprayCap) this.spray.shift();
    this.spray.push({ x, y, z, vx, vy, vz, life, maxLife: life, size });
  }

  step(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    edge: number,
    grounded: boolean,
    calm: boolean,
    dt = 1,
  ): void {
    const sp = this.spray;
    for (let i = sp.length - 1; i >= 0; i--) {
      const p = sp[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vz -= 0.08 * dt;
      p.z += p.vz * dt;
      p.life -= dt;
      if (p.life <= 0) sp.splice(i, 1);
    }

    if (!grounded) {
      if (this.wasGrounded) this.hadBreak = true;
      this.wasGrounded = false;
      return;
    }

    const landed = !this.wasGrounded && this.hadBreak;
    const prev = this.samples[this.samples.length - 1];
    const dist = prev ? Math.hypot(x - prev.x, y - prev.y) : Infinity;

    if (landed || !prev || dist >= 9.5) {
      if (this.samples.length >= this.cap) this.samples.shift();
      this.samples.push({
        x,
        y,
        z,
        edge: clamp(edge, -1, 1),
        gap: this.hadBreak || !prev,
        crater: landed ? 1 : 0,
      });
      this.hadBreak = false;

      if (!calm) {
        if (landed) {
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + this.rand() * 0.4;
            this.addSpray(x, y, z + 1.2, Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0.9 + this.rand() * 0.7, 1.3, 18);
          }
        } else if (Math.abs(edge) > 0.35) {
          const outDir = edge >= 0 ? -1 : 1;
          this.addSpray(
            x + outDir * 3,
            y,
            z + 1,
            outDir * (0.45 + Math.abs(edge) * 0.75) + (this.rand() - 0.5) * 0.25,
            vy * 0.15,
            0.55 + this.rand() * 0.45,
            0.95,
            14,
          );
        }
      }
    }
    this.wasGrounded = true;
  }

  draw(
    fb: Framebuffer3D,
    cam: Cam3D,
    surfaceZ: (x: number, y: number) => number,
    snowTint: readonly [number, number, number],
    minY: number,
    maxY: number,
    calm: boolean,
  ): void {
    const [kr, kg, kb] = snowTint;
    const grR = clamp(Math.round(138 * kr), 0, 255);
    const grG = clamp(Math.round(180 * kg), 0, 255);
    const grB = clamp(Math.round(224 * kb), 0, 255);
    const bmR = clamp(Math.round(234 * kr), 0, 255);
    const bmG = clamp(Math.round(244 * kg), 0, 255);
    const bmB = clamp(Math.round(255 * kb), 0, 255);

    const pts = this.samples;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (b.gap) continue;
      if (b.y < minY || a.y > maxY) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.5) continue;
      const nx = -dy / d, ny = dx / d;

      const ea = a.edge, eb = b.edge;
      const gwA = 2.4 + Math.abs(ea) * 1.8, gwB = 2.4 + Math.abs(eb) * 1.8;
      const bwA = gwA + 2.4 + Math.abs(ea) * 1.4, bwB = gwB + 2.4 + Math.abs(eb) * 1.4;
      const bhLA = 1.0 + Math.max(0, -ea) * 2.1, bhLB = 1.0 + Math.max(0, -eb) * 2.1;
      const bhRA = 1.0 + Math.max(0, ea) * 2.1, bhRB = 1.0 + Math.max(0, eb) * 2.1;

      const agxL = a.x - nx * gwA, agyL = a.y - ny * gwA, agzL = surfaceZ(agxL, agyL) + 0.55;
      const agxR = a.x + nx * gwA, agyR = a.y + ny * gwA, agzR = surfaceZ(agxR, agyR) + 0.55;
      const bgxL = b.x - nx * gwB, bgyL = b.y - ny * gwB, bgzL = surfaceZ(bgxL, bgyL) + 0.55;
      const bgxR = b.x + nx * gwB, bgyR = b.y + ny * gwB, bgzR = surfaceZ(bgxR, bgyR) + 0.55;

      // 1. Recessed icy-blue groove floor (spec 0.5, shin 10).
      fb.drawTri(cam, agxL, agyL, agzL, agxR, agyR, agzR, bgxR, bgyR, bgzR, grR, grG, grB, true, null, 0, 0.5, 10);
      fb.drawTri(cam, agxL, agyL, agzL, bgxR, bgyR, bgzR, bgxL, bgyL, bgzL, grR, grG, grB, true, null, 0, 0.5, 10);

      // 2. Raised left & right snow berms catching directional key/fill lighting.
      const abxL = a.x - nx * bwA, abyL = a.y - ny * bwA, abzL = surfaceZ(abxL, abyL) + bhLA;
      const bbxL = b.x - nx * bwB, bbyL = b.y - ny * bwB, bbzL = surfaceZ(bbxL, bbyL) + bhLB;
      fb.drawTri(cam, abxL, abyL, abzL, agxL, agyL, agzL, bgxL, bgyL, bgzL, bmR, bmG, bmB, true, null, 0, 0.9, 10);
      fb.drawTri(cam, abxL, abyL, abzL, bgxL, bgyL, bgzL, bbxL, bbyL, bbzL, bmR, bmG, bmB, true, null, 0, 0.9, 10);

      const abxR = a.x + nx * bwA, abyR = a.y + ny * bwA, abzR = surfaceZ(abxR, abyR) + bhRA;
      const bbxR = b.x + nx * bwB, bbyR = b.y + ny * bwB, bbzR = surfaceZ(bbxR, bbyR) + bhRB;
      fb.drawTri(cam, agxR, agyR, agzR, abxR, abyR, abzR, bbxR, bbyR, bbzR, bmR, bmG, bmB, true, null, 0, 0.9, 10);
      fb.drawTri(cam, agxR, agyR, agzR, bbxR, bbyR, bbzR, bgxR, bgyR, bgzR, bmR, bmG, bmB, true, null, 0, 0.9, 10);

      if (b.crater > 0) {
        const cr = 6.5;
        for (let k = 0; k < 6; k++) {
          const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
          const x0 = b.x + Math.cos(a0) * cr, y0 = b.y + Math.sin(a0) * cr;
          const x1 = b.x + Math.cos(a1) * cr, y1 = b.y + Math.sin(a1) * cr;
          fb.drawTri(cam, b.x, b.y, surfaceZ(b.x, b.y) + 0.5, x0, y0, surfaceZ(x0, y0) + 2.8, x1, y1, surfaceZ(x1, y1) + 2.8, bmR, bmG, bmB, true, null, 0, 0.8, 10);
        }
      }
    }

    if (!calm) {
      for (let i = 0; i < this.spray.length; i++) {
        const p = this.spray[i];
        const s = p.size * (p.life / p.maxLife);
        if (s < 0.25) continue;
        fb.drawBox(cam, p.x - s, p.y - s, p.z - s, p.x + s, p.y + s, p.z + s, bmR, bmG, bmB, true);
      }
    }
  }
}

export type FootprintKind = "snow" | "sand" | "mud" | "ash";

interface Print {
  x: number;
  y: number;
  fx: number;
  fy: number;
  rx: number;
  ry: number;
  kind: FootprintKind;
  ttl: number;
  maxTtl: number;
}

interface WalkerState {
  x: number;
  y: number;
  side: number;
}

const PRINT_COL: Record<FootprintKind, readonly [number, number, number]> = {
  snow: [152, 184, 218],
  sand: [126, 114, 88],
  mud: [62, 48, 36],
  ash: [48, 44, 46],
};

/** Ground-conforming alternating left/right footprints on snow, wet sand, mud, and ash (slice 39). */
export class FootprintTrail {
  private readonly prints: Print[] = [];
  private readonly walkers = new Map<string, WalkerState>();

  constructor(readonly cap = 56) {}

  get count(): number {
    return this.prints.length;
  }

  clear(): void {
    this.prints.length = 0;
    this.walkers.clear();
  }

  step(dt = 1): void {
    if (dt <= 0) return;
    const p = this.prints;
    for (let i = p.length - 1; i >= 0; i--) {
      p[i].ttl -= dt;
      if (p[i].ttl <= 0) p.splice(i, 1);
    }
  }

  /** Record a stride step for `id` when it has moved ≥9.5 world units since its previous step. */
  record(id: string, x: number, y: number, kind: FootprintKind, ttl = 360): void {
    const prev = this.walkers.get(id);
    if (!prev) {
      this.walkers.set(id, { x, y, side: 1 });
      return;
    }
    const dx = x - prev.x, dy = y - prev.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < 9.5 * 9.5) return;
    const d = Math.sqrt(d2);
    // Large jumps (teleports / level wraps) reset origin without leaving a stray mark.
    if (d > 64) {
      prev.x = x;
      prev.y = y;
      return;
    }
    const fx = dx / d, fy = dy / d;
    const rx = -fy, ry = fx;
    const side = -prev.side;
    prev.x = x;
    prev.y = y;
    prev.side = side;

    if (this.prints.length >= this.cap) this.prints.shift();
    this.prints.push({
      x: x + rx * side * 2.0,
      y: y + ry * side * 2.0,
      fx,
      fy,
      rx,
      ry,
      kind,
      ttl,
      maxTtl: ttl,
    });
  }

  draw(fb: Framebuffer3D, cam: Cam3D, heightAt: (x: number, y: number) => number, cx: number, cy: number, maxRange: number): void {
    if (this.prints.length === 0) return;
    const r2 = maxRange * maxRange;
    const prevStipple = fb.stipple;
    const len = 1.9, wid = 1.1;

    for (let i = 0; i < this.prints.length; i++) {
      const pr = this.prints[i];
      const dx = pr.x - cx, dy = pr.y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const pz = heightAt(pr.x, pr.y) + 0.45;
      if (fb.sphereHidden(cam, pr.x, pr.y, pz, 4)) continue;

      fb.stipple = pr.ttl < pr.maxTtl * 0.45;
      const [cr, cg, cb] = PRINT_COL[pr.kind];
      const ax = pr.x + pr.fx * len, ay = pr.y + pr.fy * len;
      const bx = pr.x + pr.rx * wid, by = pr.y + pr.ry * wid;
      const cpx = pr.x - pr.fx * len, cpy = pr.y - pr.fy * len;
      const dpx = pr.x - pr.rx * wid, dpy = pr.y - pr.ry * wid;
      fb.drawTri(cam, ax, ay, pz, bx, by, pz, cpx, cpy, pz, cr, cg, cb, true);
      fb.drawTri(cam, ax, ay, pz, cpx, cpy, pz, dpx, dpy, pz, cr, cg, cb, true);
      if (pr.kind === "snow" && !fb.stipple) {
        fb.drawTri(cam, ax, ay, pz + 0.35, bx, by, pz + 0.35, pr.x + pr.fx * (len + 0.6) + pr.rx * 0.5, pr.y + pr.fy * (len + 0.6) + pr.ry * 0.5, pz + 0.75, 224, 238, 252, true);
      }
    }
    fb.stipple = prevStipple;
  }
}
