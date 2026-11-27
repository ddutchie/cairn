/**
 * Shared 2D particle batch for the arcade (slice 6): a tiny seeded pool with
 * a hard cap, calm-aware spawn sites, and per-kind draw that costs at most
 * one painter call per particle. Deterministic under a fixed seed.
 *
 * Workspace owns the 2D overlay effects (swish sparks, cairn dust, party
 * confetti, ground rings, sunbeam motes). Little-fire keeps its own 3D
 * particle path (typed voxel/box kinds drawn through the rasterizer), which
 * this module deliberately does not replace.
 */

export type Particle2DKind = "spark" | "puff" | "confetti" | "ring" | "mote";

export interface Particle2D {
  x: number;
  y: number;
  vx: number;
  vy: number;
  grav: number;
  drag: number;
  life: number;
  maxLife: number;
  size: number;
  grow: number;
  color: string;
  kind: Particle2DKind;
  seed: number;
}

/** Minimal painter surface the batch draws with (a PixelPainter satisfies this). */
export interface ParticleCanvas {
  circle(cx: number, cy: number, r: number, color: string, alpha?: number, stroke?: boolean): void;
  rect(x: number, y: number, w: number, h: number, color: string, alpha?: number): void;
}

export class ParticleBatch {
  parts: Particle2D[] = [];

  constructor(
    private readonly rand: () => number,
    public cap = 96,
  ) {}

  get count(): number {
    return this.parts.length;
  }

  clear(): void {
    this.parts.length = 0;
  }

  private push(p: Particle2D): void {
    if (this.parts.length >= this.cap) this.parts.shift();
    this.parts.push(p);
  }

  /** Arcing paper bit / star (swish sparks, KOBE shots): gravity, fade out. */
  spark(x: number, y: number, vx: number, vy: number, color: string, size: number, life: number): void {
    this.push({ x, y, vx, vy, grav: 0.08, drag: 0.995, life, maxLife: life, size, grow: 0, color, kind: "spark", seed: this.rand() });
  }

  /** Fountain of `n` sparks from (x, y) over the given palette. */
  burst(x: number, y: number, n: number, colors: string[], speed = 1.4): void {
    for (let k = 0; k < n; k++) {
      const a = Math.PI * (0.15 + 0.7 * this.rand());
      const sp = (0.6 + this.rand() * 1.4) * speed;
      this.spark(
        x, y - 4,
        Math.cos(a) * sp, -Math.sin(a) * sp - 0.6,
        colors[Math.floor(this.rand() * colors.length)],
        this.rand() < 0.7 ? 1 : 2,
        28 + Math.floor(this.rand() * 18),
      );
    }
  }

  /** Soft dust puff (cairn seats, topples, manager door): grows, drifts up, fades. */
  puff(x: number, y: number, color = "#e6dbc0", size = 2): void {
    this.push({ x, y, vx: (this.rand() - 0.5) * 0.4, vy: -0.25, grav: -0.004, drag: 0.99, life: 18, maxLife: 18, size, grow: 0.09, color, kind: "puff", seed: this.rand() });
  }

  /** Party confetti over a width: fluttering rects, gravity, tumble. */
  confetti(x: number, y: number, w: number, colors: string[], n = 22): void {
    for (let k = 0; k < n; k++) {
      this.push({
        x: x + (this.rand() - 0.5) * w, y: y - this.rand() * 8,
        vx: (this.rand() - 0.5) * 0.6, vy: 0.5 + this.rand() * 0.9,
        grav: 0.015, drag: 0.995, life: 55 + Math.floor(this.rand() * 35), maxLife: 90,
        size: 2, grow: 0, color: colors[Math.floor(this.rand() * colors.length)],
        kind: "confetti", seed: this.rand() * Math.PI * 2,
      });
    }
  }

  /** Expanding ground ring (celebrations, swish splashes): thin stroked circle. */
  ring(x: number, y: number, color: string, maxR = 26, life = 30): void {
    this.push({ x, y, vx: 0, vy: 0, grav: 0, drag: 1, life, maxLife: life, size: 2, grow: maxR / life, color, kind: "ring", seed: this.rand() });
  }

  /** Ambient mote (sunbeams): slow drift, twinkle. Spawn only when !calm. */
  mote(x: number, y: number, color = "#fff6d6"): void {
    this.push({ x, y, vx: 0.32, vy: 0.32, grav: 0, drag: 1, life: 48, maxLife: 48, size: 1, grow: 0, color, kind: "mote", seed: this.rand() * Math.PI * 2 });
  }

  /** Age, integrate, cull the dead. */
  update(): void {
    const ps = this.parts;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      if (--p.life <= 0) {
        ps.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.grav;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.size += p.grow;
    }
  }

  /** One painter call per particle, at most. */
  draw(c: ParticleCanvas, ox = 0, oy = 0): void {
    for (const p of this.parts) {
      const age = p.maxLife - p.life;
      const u = age / p.maxLife;
      const x = Math.round(ox + p.x), y = Math.round(oy + p.y);
      switch (p.kind) {
        case "spark":
          c.rect(x, y, Math.max(1, Math.round(p.size)), Math.max(1, Math.round(p.size)), p.color, 0.9 * (1 - u));
          break;
        case "puff": {
          const r = Math.max(0.5, p.size * (1 + u * 2));
          c.circle(x, y, r, p.color, 0.55 * (1 - u));
          break;
        }
        case "confetti": {
          const wob = Math.sin(age / 7 + p.seed) > 0 ? 2 : 1;
          c.rect(x, y, wob, 3 - wob, p.color, Math.min(1, (p.life / 20)));
          break;
        }
        case "ring":
          c.circle(x, y, Math.max(1, p.size), p.color, 0.4 * (1 - u), true);
          break;
        case "mote":
          c.circle(x, y, 1, p.color, 0.28 + 0.14 * Math.sin(age / 12 + p.seed));
          break;
      }
    }
  }
}
