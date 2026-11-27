/**
 * Cairn Breakout simulation — pure TypeScript, platform-agnostic.
 *
 * One ball, +1 a brick (streak resets on paddle), bricks represent Cairn
 * projects, notes, tasks and tags over a scrolling island terrain. Supports
 * both mobile touch drag + iPhone Duo side-rails and desktop resize/keyboard.
 */

import { interleave, type ArcadeProject } from "../pixel/arcade-data";
import { NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { DEMO_LABELS, KINDS, clamp, type EntityKind, type Label } from "../pixel/kinds";
import { BIOME_ORDER, CHUNK, Terrain, mulberry32 } from "../pixel/terrain";
import { PAD_W, WIDE_PAD_W } from "./models";

export const BW = 26;
export const BH = 10;
export const GAP_X = 28;
export const GAP_Y = 12;
export const ROWS = 7;
export const MIN_COLS = 6;
export const MAX_COLS = 10;
export const BALL_R = 2;
export const BASE_SPEED = 2.1;
export const LIVES = 3;
export const MAX_LIVES = 5;
/** Chance a broken brick drops a capsule, and how long its effect lasts. */
export const DROP_CHANCE = 0.1;
export const WIDE_FRAMES = 60 * 12;
export const SMASH_FRAMES = 60 * 6;

export type PowerKind = "wide" | "slow" | "smash" | "life";
export const POWERS: Record<PowerKind, { label: string; letter: string; color: string }> = {
  wide: { label: "WIDE PADDLE", letter: "W", color: "#2ec4b6" },
  slow: { label: "SLOW BALL", letter: "S", color: "#5b8dd6" },
  smash: { label: "SMASH THROUGH", letter: "X", color: "#ef5a24" },
  life: { label: "MULTI BALL", letter: "+", color: "#ff5e8a" },
};

/** Board shapes, in the order a run meets them. */
export const BOARDS: { name: string; has: (r: number, c: number, cols: number) => boolean }[] = [
  { name: "WALL", has: () => true },
  { name: "PYRAMID", has: (r, c, cols) => Math.abs(c - (cols - 1) / 2) <= Math.max(0.5, ((r + 1) * cols) / (2 * ROWS)) },
  { name: "PILLARS", has: (r, c) => c % 3 !== 2 || r === 0 },
  { name: "DIAMOND", has: (r, c, cols) => Math.abs(c - (cols - 1) / 2) / (cols / 2) + Math.abs(r - 3) / 4 <= 1.05 },
  { name: "VAULT", has: (r, c, cols) => r === 0 || r === 4 || c === 0 || c === cols - 1 || (r === 2 && c % 2 === 1) },
];

export type BreakoutState = "title" | "play" | "over" | "win";
export type BreakoutEvent = "start" | "launch" | "brick" | "streak" | "paddle" | "power" | "miss" | "over" | "win";

export interface Brick {
  /** Hits left. */
  hp: number;
  overdue?: boolean;
  /** A high-priority task: two hits, worth one more. */
  high?: boolean;
  x: number;
  y: number;
  kind: EntityKind;
  label: string;
  ph: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  c: string;
}

export interface Pop {
  s: string;
  x: number;
  y: number;
  t: number;
  c: string;
  big: boolean;
}

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stuck: boolean;
  trail: { x: number; y: number }[];
}

export interface BreakoutSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  labels?: Label[];
  projects?: ArcadeProject[];
  seed?: number;
  rand?: () => number;
}

/**
 * Shift surviving bricks by `dx` when the playfield width changes; if any
 * surviving brick falls outside `[left + BW / 2 + 2, left + span - BW / 2 - 2]`,
 * reflow the surviving bricks cleanly inside the playfield so every brick
 * remains visible and hittable.
 */
export function fitBricksToWidth(bricks: Brick[], dx: number, span: number, left = 0, by0 = 44, padY = 296, dy = 0): void {
  const minX = left + BW / 2 + 2;
  const maxX = left + span - BW / 2 - 2;
  // `dy` follows the ceiling when the HUD moves it, even when the columns still fit.
  for (const b of bricks) {
    b.x += dx;
    b.y += dy;
  }
  if (!bricks.length) return;
  const horizBad = bricks.some((b) => b.x < minX || b.x > maxX);
  // A taller HUD (or a shorter viewport) can push the last rows below the
  // paddle even when every column still fits, leaving bricks off-screen and
  // the board unwinnable. Reflow whenever either axis is out of bounds.
  const vertBad = bricks.some((b) => b.y < by0 || b.y > padY - BH);
  if (!horizBad && !vertBad) return;
  const cols = clamp(Math.floor((span - 8) / GAP_X), 1, MAX_COLS);
  const bx0 = left + (span - (cols - 1) * GAP_X) / 2;
  const rows = Math.ceil(bricks.length / cols);
  const maxSpanY = Math.max(BH, padY - 30 - by0);
  const gapY = (rows - 1) * GAP_Y > maxSpanY ? Math.max(BH, Math.floor(maxSpanY / Math.max(1, rows - 1))) : GAP_Y;
  for (let i = 0; i < bricks.length; i++) {
    bricks[i].x = bx0 + (i % cols) * GAP_X;
    bricks[i].y = by0 + Math.floor(i / cols) * gapY;
  }
}

export class BreakoutSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  left = 0;
  right = 180;
  ceiling = 18;
  padY = 296;
  cols = MIN_COLS;
  private readonly labels: Label[];
  private readonly rand: () => number;

  state: BreakoutState = "title";
  lives = LIVES;
  /** Boards cleared this run; picks the shape. */
  level = 0;
  /** Capsules falling towards the paddle. */
  drops: { x: number; y: number; kind: PowerKind }[] = [];
  /** Frames left of each timed capsule. */
  wide = 0;
  smash = 0;
  t = 0;
  stateT = 0;
  bricks: Brick[] = [];
  balls: Ball[] = [{ x: 0, y: 0, vx: 0, vy: 0, stuck: true, trail: [] }];
  pad = { x: 0, tx: 0, vx: 0 };
  parts: Particle[] = [];
  pops: Pop[] = [];
  score = 0;
  /** Titles of the tasks cleared this run, for the results card. */
  cleared: string[] = [];
  best: number;
  newBest = false;
  streak = 0;
  shake = 0;
  freeze = 0;
  calm = false;
  camR = 0;
  terrain: Terrain;
  terrainGen = 0;
  private boards = 0;
  private keys: Record<string, boolean> = {};
  readonly events: BreakoutEvent[] = [];

  constructor(opts: BreakoutSpec) {
    this.W = opts.width;
    this.H = opts.height;
    this.hud = opts.hud ?? NO_HUD;
    this.inputMode = opts.inputMode ?? "touch";
    this.best = opts.best ?? 0;
    const derived = opts.projects?.length ? interleave({ projects: opts.projects, tags: [] }) : null;
    this.labels = opts.labels?.length ? opts.labels : derived?.length ? derived : DEMO_LABELS;
    this.rand = opts.rand ?? mulberry32(opts.seed ?? ((Date.now() ^ 0x5f3759df) >>> 0));
    this.computeMetrics();
    this.pad.x = this.pad.tx = (this.left + this.right) / 2;
    this.terrain = new Terrain(this.W, "tropic", 11);
    this.layout();
  }

  get ball(): Ball {
    return this.balls[0];
  }

  get trail(): { x: number; y: number }[] {
    return this.balls[0]?.trail ?? [];
  }

  get runEnded(): boolean {
    return this.state === "over";
  }

  get padW(): number {
    return this.wide > 0 ? WIDE_PAD_W : PAD_W;
  }

  get boardName(): string {
    return BOARDS[this.level % BOARDS.length].name;
  }

  private computeMetrics(): void {
    this.left = this.hud.left;
    this.right = this.W - this.hud.right;
    this.ceiling = this.hud.top + 18;
    this.padY = this.H - Math.max(34, this.hud.bottom + 24);
    this.cols = clamp(Math.floor((this.right - this.left - 8) / GAP_X), 1, MAX_COLS);
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    if (hud) this.hud = hud;
    const oldCx = (this.left + this.right) / 2;
    const oldPadY = this.padY;
    const oldCeiling = this.ceiling;
    this.W = width;
    this.H = height;
    this.computeMetrics();
    const dx = (this.left + this.right) / 2 - oldCx;
    fitBricksToWidth(this.bricks, dx, this.right - this.left, this.left, this.ceiling + 26, this.padY, this.ceiling - oldCeiling);
    this.pad.x = clamp(this.pad.x + dx, this.left + PAD_W / 2 + 2, this.right - PAD_W / 2 - 2);
    this.pad.tx = clamp(this.pad.tx + dx, this.left + PAD_W / 2 + 2, this.right - PAD_W / 2 - 2);
    for (const b of this.balls) {
      if (b.stuck) {
        b.x = this.pad.x;
        b.y = this.padY - 8;
      } else {
        b.x = clamp(b.x + dx, this.left + BALL_R + 1, this.right - BALL_R - 1);
        if (b.y < oldPadY) {
          b.y = clamp(b.y, this.ceiling + BALL_R + 1, this.padY - BALL_R - 2);
        }
      }
    }
    if (this.terrain.resize(this.W)) this.terrainGen++;
  }

  private rr(a: number, b: number): number {
    return a + this.rand() * (b - a);
  }

  layout(): void {
    const x0 = (this.left + this.right - (this.cols - 1) * GAP_X) / 2;
    const y0 = this.ceiling + 26;
    this.bricks = [];
    const shape = BOARDS[this.level % BOARDS.length];
    for (let r = 0, i = 0; r < ROWS; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (!shape.has(r, c, this.cols)) continue;
        const l = this.labels[i++ % this.labels.length];
        // Overdue and high-priority tasks take two hits.
        this.bricks.push({ x: x0 + c * GAP_X, y: y0 + r * GAP_Y, kind: l.kind, label: l.label, ph: (c + r) * 0.7, hp: l.overdue || l.high ? 2 : 1, overdue: l.overdue, high: l.high });
      }
    }
  }

  /** A new board: the next shape if `next`, otherwise a fresh run. */
  private reset(next: boolean): void {
    if (next) this.level++;
    else {
      this.level = 0;
      this.score = 0;
      this.lives = LIVES;
      this.newBest = false;
      this.cleared = [];
    }
    this.layout();
    this.drops = [];
    this.wide = this.smash = 0;
    this.streak = 0;
    this.parts = [];
    this.pops = [];
    this.balls = [{ x: this.pad.x, y: this.padY - 8, vx: 0, vy: 0, stuck: true, trail: [] }];
    this.boards++;
    this.terrain = new Terrain(this.W, BIOME_ORDER[this.boards % BIOME_ORDER.length], 11 + this.boards * 7);
    this.terrainGen++;
    this.camR = 0;
  }

  tap(): void {
    if (this.state === "title" || ((this.state === "over" || this.state === "win") && this.stateT > 40)) {
      const next = this.state === "win";
      this.state = "play";
      this.stateT = 0;
      this.reset(next);
      this.events.push("start");
    } else if (this.state === "play" && this.balls.some((b) => b.stuck)) {
      for (const b of this.balls) {
        if (!b.stuck) continue;
        b.stuck = false;
        b.vx = BASE_SPEED * (this.pad.vx >= 0 ? 0.45 : -0.45);
        b.vy = -BASE_SPEED;
      }
      this.events.push("launch");
    }
  }

  aim(x: number): void {
    this.pad.tx = x;
  }

  nudgePad(dx: number): void {
    this.pad.tx = clamp(this.pad.tx + dx, this.left + this.padW / 2 + 2, this.right - this.padW / 2 - 2);
  }

  down(_x = 0, _y = 0): void {
    this.tap();
  }

  move(x: number, _y = 0, dx = 0): void {
    if (this.inputMode === "touch") this.nudgePad(dx);
    else this.aim(x);
  }

  up(): void {}

  cancel(): void {}

  setKey(code: string, down: boolean): boolean {
    if (code === "ArrowLeft" || code === "KeyA" || code === "ArrowRight" || code === "KeyD") {
      this.keys[code] = down;
      return true;
    }
    if (down && (code === "Space" || code === "Enter")) {
      this.tap();
      return true;
    }
    return false;
  }

  step(): void {
    this.t++;
    this.stateT++;
    this.camR += 0.12;
    this.terrain.pump(Math.floor(this.camR) + this.H + CHUNK, 6);
    if (this.freeze > 0) {
      this.freeze--;
      return;
    }
    const moveL = this.keys.ArrowLeft || this.keys.KeyA;
    const moveR = this.keys.ArrowRight || this.keys.KeyD;
    if (moveL || moveR) {
      const ksp = Math.max(3.6, (this.right - this.left) / 60);
      if (moveL) this.pad.tx -= ksp;
      if (moveR) this.pad.tx += ksp;
    }
    const pad = this.pad;
    pad.tx = clamp(pad.tx, this.left + this.padW / 2 + 2, this.right - this.padW / 2 - 2);
    const nx = pad.x + (pad.tx - pad.x) * 0.45;
    pad.vx = nx - pad.x;
    pad.x = nx;

    for (const p of this.parts) {
      p.vy += p.g;
      p.x += p.vx;
      p.y += p.vy;
      p.life--;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    for (const p of this.pops) p.t++;
    this.pops = this.pops.filter((p) => p.t < 46);
    if (this.shake > 0) this.shake -= 0.5;
    if (this.state !== "play") return;
    if (this.wide > 0) this.wide--;
    if (this.smash > 0) this.smash--;
    this.stepDrops();

    for (let bi = this.balls.length - 1; bi >= 0; bi--) {
      const b = this.balls[bi];
      if (b.stuck) {
        b.x = pad.x;
        b.y = this.padY - 8;
        continue;
      }
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 6) b.trail.shift();

      for (let s = 0; s < 2; s++) {
        b.x += b.vx / 2;
        b.y += b.vy / 2;
        if (b.x < this.left + BALL_R + 1) {
          b.x = this.left + BALL_R + 1;
          b.vx = Math.abs(b.vx);
          this.wallPing(b.x - 2, b.y);
        }
        if (b.x > this.right - BALL_R - 1) {
          b.x = this.right - BALL_R - 1;
          b.vx = -Math.abs(b.vx);
          this.wallPing(b.x + 2, b.y);
        }
        if (b.y < this.ceiling) {
          b.y = this.ceiling;
          b.vy = Math.abs(b.vy);
          this.enforceAngle(b);
          this.wallPing(b.x, b.y - 2);
        }
        if (b.vy > 0 && b.y + BALL_R >= this.padY - 5 && b.y < this.padY + 2 && Math.abs(b.x - pad.x) <= this.padW / 2 + BALL_R) {
          const hit = clamp((b.x - pad.x) / (this.padW / 2), -1, 1);
          const sp = Math.hypot(b.vx, b.vy);
          b.vx = hit * BASE_SPEED * 1.15 + pad.vx * 0.15;
          b.vy = -Math.sqrt(Math.max(sp * sp - b.vx * b.vx, sp * sp * 0.3));
          b.y = this.padY - 5 - BALL_R;
          this.enforceAngle(b);
          this.streak = 0;
          for (let i = 0; i < 5; i++) {
            this.parts.push({ x: b.x + this.rr(-3, 3), y: this.padY - 4, vx: this.rr(-0.6, 0.6), vy: this.rr(-0.8, -0.2), g: 0.05, life: 12, c: i % 2 ? "#a8f4ff" : "#2ec4b6" });
          }
          this.events.push("paddle");
        }
        if (this.hitBrick(b)) break;
      }
      if (b.y > this.H + 6) this.balls.splice(bi, 1);
    }
    if (this.balls.length === 0) this.miss();
  }

  /** Keep every bounce off walls/bricks out of shallow infinite horizontal or vertical loops. */
  private enforceAngle(b: Ball): void {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp <= 0) return;
    const minVx = sp * 0.22;
    const minVy = sp * 0.28;
    if (Math.abs(b.vx) < minVx) {
      b.vx = (b.vx >= 0 ? 1 : -1) * minVx;
      b.vy = (b.vy >= 0 ? 1 : -1) * Math.sqrt(Math.max(minVy * minVy, sp * sp - b.vx * b.vx));
    } else if (Math.abs(b.vy) < minVy) {
      b.vy = (b.vy >= 0 ? 1 : -1) * minVy;
      b.vx = (b.vx >= 0 ? 1 : -1) * Math.sqrt(Math.max(minVx * minVx, sp * sp - b.vy * b.vy));
    }
  }

  /** The ball got past: spend a life, or end the run. */
  private miss(): void {
    if (!this.calm) this.shake = 6;
    this.streak = 0;
    if (--this.lives <= 0) {
      this.balls = [];
      this.state = "over";
      this.stateT = 0;
      this.events.push("over");
      return;
    }
    this.drops = [];
    this.wide = this.smash = 0;
    this.balls = [{ x: this.pad.x, y: this.padY - 8, vx: 0, vy: 0, stuck: true, trail: [] }];
    this.pops.push({ s: this.lives === 1 ? "LAST BALL" : `${this.lives} BALLS LEFT`, x: (this.left + this.right) / 2, y: this.padY - 50, t: 0, c: "#ff9a9a", big: true });
    this.events.push("miss");
  }

  private stepDrops(): void {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.y += 0.9;
      if (d.y >= this.padY - 6 && d.y <= this.padY + 6 && Math.abs(d.x - this.pad.x) <= this.padW / 2 + 5) {
        this.drops.splice(i, 1);
        this.collect(d.kind);
      } else if (d.y > this.H + 8) this.drops.splice(i, 1);
    }
  }

  collect(kind: PowerKind): void {
    if (kind === "wide") this.wide = WIDE_FRAMES;
    else if (kind === "smash") this.smash = SMASH_FRAMES;
    else if (kind === "life") {
      const active = this.balls.find((b) => !b.stuck);
      if (active && this.balls.length < 3) {
        const nb: Ball = {
          x: active.x,
          y: active.y,
          vx: active.vx ? -active.vx : BASE_SPEED * 0.5,
          vy: -Math.abs(active.vy || BASE_SPEED),
          stuck: false,
          trail: [],
        };
        this.enforceAngle(nb);
        this.balls.push(nb);
      } else {
        this.lives = Math.min(MAX_LIVES, this.lives + 1);
      }
    } else {
      for (const b of this.balls) {
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > 0) {
          const k = (BASE_SPEED * 0.8) / sp;
          b.vx *= k;
          b.vy *= k;
        }
      }
    }
    this.pops.push({ s: POWERS[kind].label, x: this.pad.x, y: this.padY - 18, t: 0, c: POWERS[kind].color, big: false });
    if (this.pops.length > 4) this.pops.splice(0, this.pops.length - 4);
    this.events.push("power");
  }

  static box(br: Brick): { l: number; r: number; t: number; b: number } {
    return { l: br.x - BW / 2, r: br.x + BW / 2, t: br.y - BH / 2 - 2, b: br.y + BH / 2 - 2 };
  }

  private hitBrick(b: Ball): boolean {
    for (let i = 0; i < this.bricks.length; i++) {
      const box = BreakoutSim.box(this.bricks[i]);
      if (b.x + BALL_R < box.l || b.x - BALL_R > box.r || b.y + BALL_R < box.t || b.y - BALL_R > box.b) continue;
      const br = this.bricks[i];
      // A smashing ball ploughs straight on, whatever the brick.
      if (this.smash === 0) {
        const ox = Math.min(b.x + BALL_R - box.l, box.r - (b.x - BALL_R));
        const oy = Math.min(b.y + BALL_R - box.t, box.b - (b.y - BALL_R));
        if (ox < oy) {
          b.x = b.vx >= 0 ? box.l - BALL_R - 0.5 : box.r + BALL_R + 0.5;
          b.vx = -b.vx;
        } else {
          b.y = b.vy >= 0 ? box.t - BALL_R - 0.5 : box.b + BALL_R + 0.5;
          b.vy = -b.vy;
        }
        this.enforceAngle(b);
      }
      if (br.hp > 1 && this.smash === 0) this.crack(br);
      else {
        this.bricks.splice(i, 1);
        this.breakBrick(br, b);
      }
      return true;
    }
    return false;
  }

  /** A hit that doesn't break: chips fly and the brick shows its crack. */
  private crack(br: Brick): void {
    br.hp--;
    for (let i = 0; i < 6; i++) this.parts.push({ x: br.x + this.rr(-10, 10), y: br.y, vx: this.rr(-0.8, 0.8), vy: this.rr(-1, 0), g: 0.08, life: 14, c: "#ffd0c0" });
    this.pops.push({ s: `${br.overdue ? "OVERDUE" : "PRIORITY"}: ${br.label}`, x: br.x, y: br.y - 8, t: 0, c: br.overdue ? "#ff9a9a" : "#ffd08a", big: false });
    if (this.pops.length > 4) this.pops.splice(0, this.pops.length - 4);
    if (!this.calm) this.shake = 2;
    this.events.push("brick");
  }

  breakBrick(br: Brick, b: Ball | undefined = this.balls[0]): void {
    this.streak++;
    // Overdue is worth 3, high priority 2, normal 1; streak multiplies score cleanly.
    const basePts = br.overdue ? 3 : br.high ? 2 : 1;
    const mult = this.streak >= 6 ? 3 : this.streak >= 3 ? 2 : 1;
    this.score += basePts * mult;
    if (br.kind === "card") this.cleared.push(br.label);
    if (this.score > this.best) {
      this.best = this.score;
      this.newBest = true;
    }
    const K = KINDS[br.kind];
    for (let i = 0; i < 16; i++) {
      this.parts.push({ x: br.x + this.rr(-11, 11), y: br.y + this.rr(-4, 2), vx: this.rr(-1.2, 1.2), vy: this.rr(-1.6, 0.2), g: 0.09, life: 22 + (i % 10), c: [K.l, K.h, K.d, "#ffffff"][i % 4] });
    }
    this.pops.push({ s: `${K.name}: ${br.label}`, x: br.x, y: br.y - 8, t: 0, c: K.l, big: false });
    if (this.streak >= 3) this.pops.push({ s: `x${mult}`, x: br.x, y: br.y + 2, t: 0, c: this.streak >= 6 ? "#ffb347" : "#fff2a0", big: true });
    if (this.pops.length > 4) this.pops.splice(0, this.pops.length - 4);
    if (!this.calm) {
      this.shake = Math.min(4, 1.5 + this.streak * 0.3);
      this.freeze = this.streak >= 5 ? 3 : 1;
    }
    if (b) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 0) {
        const k = Math.min(BASE_SPEED * 1.45, sp + 0.02) / sp;
        b.vx *= k;
        b.vy *= k;
      }
    }
    this.events.push(this.streak >= 3 ? "streak" : "brick");
    if (this.drops.length < 2 && this.rand() < DROP_CHANCE) {
      const roll = this.rand();
      this.drops.push({ x: br.x, y: br.y, kind: roll < 0.35 ? "wide" : roll < 0.65 ? "slow" : roll < 0.9 ? "smash" : "life" });
    }
    if (!this.bricks.length) {
      this.state = "win";
      this.stateT = 0;
      this.freeze = 10;
      this.events.push("win");
    }
  }

  private wallPing(x: number, y: number): void {
    for (let i = 0; i < 3; i++) this.parts.push({ x, y, vx: this.rr(-0.5, 0.5), vy: this.rr(-0.5, 0.5), g: 0, life: 8, c: "#c7d0e6" });
  }
}
