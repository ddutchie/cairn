/**
 * Shared simulation primitives for Cairn Arcade: deterministic hashing & seeding,
 * keyboard axes, drag-joystick touch controls, juice/shake/hitstop, and pools.
 */

import type { ArcadeProject } from "./arcade-data";
import { clamp } from "./kinds";

/** 32-bit FNV-1a string hash (unsigned). */
export function fnv1a(s: string, init = 0x811c9dc5): number {
  let h = init >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic non-zero seed derived from workspace projects. */
export function seedFromProjects(projects: readonly ArcadeProject[], salt = 0): number {
  let h = (0x811c9dc5 ^ (salt | 0)) >>> 0;
  const mix = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x9e3779b9;
    h = Math.imul(h, 0x01000193);
  };
  for (const p of projects) {
    mix(p.id);
    mix(p.name);
    for (const t of p.tasks) {
      mix(t.title);
      mix(t.priority);
    }
    for (const n of p.notes) mix(n.id);
  }
  return (h >>> 0) || 1;
}

const AXES_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyD", "KeyW", "KeyS"]);

/** Tracks held WASD / Arrow keys and returns a normalized 2D movement vector. */
export class KeyAxes {
  private readonly held = new Set<string>();

  set(code: string, down: boolean): boolean {
    if (!AXES_KEYS.has(code)) return false;
    if (down) this.held.add(code);
    else this.held.delete(code);
    return true;
  }

  has(code: string): boolean {
    return this.held.has(code);
  }

  add(code: string): void {
    this.held.add(code);
  }

  delete(code: string): void {
    this.held.delete(code);
  }

  any(): boolean {
    for (const k of AXES_KEYS) if (this.held.has(k)) return true;
    return false;
  }

  vector(): { x: number; y: number } {
    const x = (this.held.has("ArrowRight") || this.held.has("KeyD") ? 1 : 0) - (this.held.has("ArrowLeft") || this.held.has("KeyA") ? 1 : 0);
    const y = (this.held.has("ArrowDown") || this.held.has("KeyS") ? 1 : 0) - (this.held.has("ArrowUp") || this.held.has("KeyW") ? 1 : 0);
    if (!x && !y) return { x: 0, y: 0 };
    const len = Math.hypot(x, y);
    return { x: x / len, y: y / len };
  }

  clear(): void {
    this.held.clear();
  }
}

export interface Pt {
  x: number;
  y: number;
}

/** Virtual thumbstick + quick-tap discriminator shared by adventure/top-down sims. */
export class DragStick {
  origin: Pt | null = null;
  current: Pt | null = null;
  moved = false;
  constructor(readonly deadzone = 6) {}

  down(x: number, y: number): void {
    this.origin = { x, y };
    this.current = { x, y };
    this.moved = false;
  }

  move(x: number, y: number): boolean {
    if (!this.origin) return false;
    this.current = { x, y };
    if (!this.moved && Math.hypot(x - this.origin.x, y - this.origin.y) >= this.deadzone) {
      this.moved = true;
    }
    return this.moved;
  }

  /** Returns whether this release counts as a quick tap (never dragged past deadzone). */
  up(): Pt | null {
    const tap = this.origin && !this.moved ? { ...this.origin } : null;
    this.cancel();
    return tap;
  }

  cancel(): void {
    this.origin = null;
    this.current = null;
    this.moved = false;
  }

  vector(maxR = 28): Pt {
    if (!this.origin || !this.current || !this.moved) return { x: 0, y: 0 };
    const dx = this.current.x - this.origin.x;
    const dy = this.current.y - this.origin.y;
    const d = Math.hypot(dx, dy);
    if (d < this.deadzone) return { x: 0, y: 0 };
    const mag = clamp((d - this.deadzone) / Math.max(1, maxR - this.deadzone), 0, 1);
    return { x: (dx / d) * mag, y: (dy / d) * mag };
  }
}

/** Screen shake and hitstop state gated by Reduce Motion (`calm`). */
export class Juice {
  shake = 0;
  freeze = 0;

  kick(amount: number, calm: boolean): void {
    if (!calm) this.shake = Math.max(this.shake, amount);
  }

  hitstop(frames: number, calm: boolean): void {
    if (!calm) this.freeze = Math.max(this.freeze, frames);
  }

  /** Advance one tick; returns `true` if gameplay should hold for hitstop. */
  step(calm: boolean, decay = 0.85): boolean {
    if (calm) {
      this.shake = 0;
      this.freeze = 0;
      return false;
    }
    if (this.shake > 0) {
      this.shake *= decay;
      if (this.shake < 0.2) this.shake = 0;
    }
    if (this.freeze > 0) {
      this.freeze--;
      return true;
    }
    return false;
  }

  reset(): void {
    this.shake = 0;
    this.freeze = 0;
  }
}

export interface PoolParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  c: string;
  life: number;
  maxLife: number;
  s: number;
}

export class ParticlePool {
  readonly items: PoolParticle[] = [];

  burst(x: number, y: number, count: number, color: string | (() => string), rand: () => number, opts?: { speed?: number; life?: number; size?: number }): void {
    const speed = opts?.speed ?? 2.2;
    const baseLife = opts?.life ?? 22;
    const size = opts?.size ?? 1.5;
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const v = (0.35 + rand() * 0.65) * speed;
      const life = Math.max(6, Math.round(baseLife * (0.7 + rand() * 0.6)));
      this.items.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        c: typeof color === "function" ? color() : color,
        life,
        maxLife: life,
        s: size,
      });
    }
  }

  step(drag = 0.94, gravity = 0): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= drag;
      p.vy = p.vy * drag + gravity;
      if (--p.life <= 0) this.items.splice(i, 1);
    }
  }

  clear(): void {
    this.items.length = 0;
  }
}

export interface PoolPop {
  x: number;
  y: number;
  text: string;
  c: string;
  life: number;
}

export class PopPool {
  readonly items: PoolPop[] = [];

  push(x: number, y: number, text: string, c: string, life = 44, max = 16): void {
    this.items.push({ x, y, text, c, life });
    if (this.items.length > max) this.items.shift();
  }

  step(vy = -0.25): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.y += vy;
      if (--p.life <= 0) this.items.splice(i, 1);
    }
  }

  clear(): void {
    this.items.length = 0;
  }
}
