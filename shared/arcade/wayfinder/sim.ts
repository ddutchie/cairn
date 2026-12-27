/**
 * Wayfinder simulation — pure TypeScript, platform-agnostic.
 *
 * Builds the 640x900 voxel-island sea chart from projects, notes (islands),
 * wikilinks (sea lanes), open due tasks (cargo at the Today lighthouse,
 * skipping "later" and sorting "today" ahead of "untimed"), and overdue tasks
 * (storms). Supports mobile touch steering + iPhone Duo insets and desktop
 * Arrows/WASD + M chart key + live resize.
 */

import type { Priority } from "../../types/domain";
import type { ArcadeProject } from "../pixel/arcade-data";
import { NO_HUD, hudFrame, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { inRect } from "../pixel/ui";
import { fbm, mulberry32 } from "../pixel/terrain";
import { LANDING_TIME, MAX_CHARTS, RELIC_INFO, applyRelic, freshVoyage, goldFor, landRect, relicFor, type Voyage } from "./treasure";
import { PCOL } from "./models";
import { type Proj, type Crate, type Isle, FW, FH, WD, HD, worldFor } from "./world";

export { WD, HD, FW, FH, RELIEF, type Proj, type Isle, type Crate, FOG_SHADES, FOG_TEX, warmWayfinderSea, buildWorld, worldFor } from "./world";
export const DAY_FRAMES = 60 * 150;

/** A storm's size, and what a storm glass leaves of it. */
export const STORM_R = 22;
const CALM_STORM_R = 13;

export const WEIGHT: Record<Priority, number> = { low: 0.04, medium: 0.07, high: 0.1, urgent: 0.14 };

export type WayfinderState = "title" | "sail" | "map" | "log";
export type WayfinderEvent =
  | "start"
  | "chart"
  | "lost"
  | "load"
  | "deliver"
  | "late"
  | "aground"
  | "kraken"
  | "escape"
  | "catch"
  | "done"
  | "dock"
  | "loot";
export interface Storm {
  title: string;
  p: Proj;
  a: number;
  rr: number;
  r: number;
  x: number;
  y: number;
  bolt: number;
}
export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  c: string;
  wake?: boolean;
}
export interface Pop {
  head: string;
  title: string;
  c: string;
  t: number;
}
export interface School {
  x: number;
  y: number;
  a: number;
  n: number;
  flee: number;
}
export interface Whale {
  x: number;
  y: number;
  a: number;
  cyc: number;
}
export interface Turtle {
  x: number;
  y: number;
  a: number;
}

export interface WayfinderSpec {
  width: number;
  height: number;
  projects: ArcadeProject[];
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  seed?: number;
}

export class WayfinderSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  readonly islands: Isle[];
  readonly harbours: Isle[];
  readonly today: Isle;
  readonly all: Isle[];
  readonly E: Float32Array;
  readonly NEAR: Float32Array;
  readonly LANE: Uint8Array;
  readonly worldPixels: Uint8Array;
  readonly allCrates: Crate[];
  readonly stormTasks: { t: ArcadeProject["tasks"][number]; p: Proj }[];
  readonly cargoTotal: number;
  readonly fog = new Float32Array(FW * FH);
  fogVersion = 0;
  /** Fog cells changed since the renderer last asked: [x0, y0, x1, y1] inclusive, or null. */
  private fogDirty: [number, number, number, number] | null = [0, 0, FW - 1, FH - 1];
  private readonly rand: () => number;

  state: WayfinderState = "title";
  t = 0;
  stateT = 0;
  clock = 0;
  camX = 0;
  camY = 0;
  boat = { x: WD / 2, y: HD / 2 + 22, a: 0, v: 0, cargo: [] as Crate[] };
  crates: Crate[] = [];
  storms: Storm[] = [];
  parts: Particle[] = [];
  pops: Pop[] = [];
  steer: { x: number; y: number } | null = null;
  score = 0;
  best: number;
  delivered = 0;
  late = 0;
  charted = 0;
  /** Delivered task titles this voyage, for the results card. */
  cleared: string[] = [];

  get runEnded(): boolean {
    return this.state === "log";
  }

  shake = 0;
  flash = 0;
  calm = false;
  events: WayfinderEvent[] = [];

  schools: School[] = [];
  whales: Whale[] = [];
  turtles: Turtle[] = [];
  pod = { on: 0, met: false };
  kraken = { phase: "none" as "none" | "stir" | "up" | "sink", x: 0, y: 0, t: 0, done: false, arms: [] as { a: number; r: number; h: number }[] };
  crew = { idle: 0, cast: 0, bite: 0, nextBite: 0, swim: "deck" as "deck" | "dive" | "swim", st: 0, sa: 0 };
  private keys: Record<string, boolean> = {};

  /** What the day's relics give; reset each new day. */
  voyage: Voyage = freshVoyage();
  /** The unexplored note island the boat is anchored next to, if any. */
  nearIsland: Isle | null = null;

  constructor(opts: WayfinderSpec) {
    this.W = opts.width;
    this.H = opts.height;
    this.hud = opts.hud ?? NO_HUD;
    this.inputMode = opts.inputMode ?? "touch";
    this.best = opts.best ?? 0;
    this.rand = mulberry32(opts.seed ?? 31);

    const w = worldFor(opts.projects);
    this.islands = w.islands;
    this.harbours = w.harbours;
    this.today = w.today;
    this.all = w.all;
    this.E = w.E;
    this.NEAR = w.NEAR;
    this.LANE = w.LANE;
    this.worldPixels = w.worldPixels;
    this.allCrates = w.crates;
    this.stormTasks = w.stormTasks;
    this.cargoTotal = w.crates.length;

    this.reset();
    this.updateCamera();
  }

  private rng(a: number, b: number): number {
    return a + this.rand() * (b - a);
  }
  timeAt(f: number): string {
    const m = 9 * 60 + Math.round((f / DAY_FRAMES) * 9 * 60);
    return `${String((m / 60) | 0).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  dueFrame(c: Crate): number {
    return clamp((c.due / (9 * 60)) * DAY_FRAMES, DAY_FRAMES * 0.1, DAY_FRAMES * 0.96);
  }
  fogAt(x: number, y: number): number {
    return this.fog[clamp((y / 8) | 0, 0, FH - 1) * FW + clamp((x / 8) | 0, 0, FW - 1)];
  }
  reveal(x: number, y: number, r: number): void {
    const gx = x / 8, gy = y / 8, R = r / 8;
    const x0 = Math.max(0, (gx - R) | 0), x1 = Math.min(FW - 1, (gx + R) | 0);
    const y0 = Math.max(0, (gy - R) | 0), y1 = Math.min(FH - 1, (gy + R) | 0);
    let changed = false;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const d = Math.hypot(i + 0.5 - gx, j + 0.5 - gy);
        if (d < R) {
          // fround: the grid is float32, so compare at its precision or every reveal counts as a change.
          const idx = j * FW + i, nv = Math.fround(clamp(1.3 - d / R, 0, 1));
          if (nv > this.fog[idx]) {
            this.fog[idx] = nv;
            changed = true;
          }
        }
      }
    }
    if (changed) {
      this.fogVersion++;
      this.markFog(x0, y0, x1, y1);
    }
  }
  private markFog(x0: number, y0: number, x1: number, y1: number): void {
    const d = this.fogDirty;
    this.fogDirty = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1];
  }
  /** The fog cells changed since the last call, then forgets them (the sea renderer redraws only those). */
  takeFogDirty(): [number, number, number, number] | null {
    const d = this.fogDirty;
    this.fogDirty = null;
    return d;
  }
  private addScore(n: number): void {
    this.score += n;
    if (this.score > this.best) this.best = this.score;
  }
  private pop(head: string, title: string, c: string): void {
    this.pops.push({ head, title, c, t: 0 });
    if (this.pops.length > 3) this.pops.shift();
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    if (hud) this.hud = hud;
    this.W = width;
    this.H = height;
    this.steer = null;
    this.updateCamera();
  }

  private updateCamera(): void {
    const lx = this.boat.x + Math.sin(this.boat.a) * this.boat.v * 22;
    const ly = this.boat.y - Math.cos(this.boat.a) * this.boat.v * 30;
    this.camX = this.W >= WD ? Math.round((WD - this.W) / 2) : clamp(Math.round(lx - this.W / 2), 0, WD - this.W);
    this.camY = this.H >= HD ? Math.round((HD - this.H) / 2) : clamp(Math.round(ly - this.H * 0.55), 0, HD - this.H);
  }

  reset(): void {
    this.clock = 0;
    this.score = 0;
    this.delivered = 0;
    this.late = 0;
    this.charted = 0;
    this.cleared = [];
    this.boat = { x: WD / 2, y: HD / 2 + 22, a: 0, v: 0, cargo: [] };
    this.crates = this.allCrates.map((c) => ({ ...c }));
    this.storms = this.stormTasks.map(({ t: st, p }, i) => {
      const a = (i * 1.9 + 0.4) % (Math.PI * 2), rr = 42 + (i % 2) * 16;
      return { title: st.title, p, a, rr, r: STORM_R, x: p.cx + Math.cos(a) * rr, y: p.cy + Math.sin(a) * rr * 0.8, bolt: 0 };
    });
    this.parts = [];
    this.pops = [];
    this.fog.fill(0);
    this.fogVersion++;
    this.markFog(0, 0, FW - 1, FH - 1);
    for (const is of this.islands) is.charted = is.explored = false;
    this.voyage = freshVoyage();
    this.nearIsland = null;
    this.reveal(this.today.x, this.today.y, 76);
    for (const h of this.harbours) this.reveal(h.x, h.y, 58);

    const openWater = (pad: number): [number, number] => {
      for (let k = 0; k < 40; k++) {
        const x = this.rng(pad, WD - pad), y = this.rng(pad, HD - pad);
        if (this.NEAR[(y | 0) * WD + (x | 0)] <= 0.1) return [x, y];
      }
      return [WD * 0.2, HD * 0.25];
    };
    this.schools = Array.from({ length: 8 }, () => {
      const [x, y] = openWater(40);
      return { x, y, a: this.rng(0, Math.PI * 2), n: 9 + ((this.rand() * 5) | 0), flee: 0 };
    });
    this.whales = Array.from({ length: 2 }, () => {
      const [x, y] = openWater(90);
      return { x, y, a: this.rng(0, Math.PI * 2), cyc: (this.rand() * 900) | 0 };
    });
    this.turtles = Array.from({ length: 4 }, (_, i) => {
      const h = this.harbours[i % Math.max(1, this.harbours.length)];
      const a = this.rng(0, Math.PI * 2), d = (h?.r ?? 15) + 18 + this.rng(0, 12);
      return { x: clamp((h?.x ?? WD / 2) + Math.cos(a) * d, 20, WD - 20), y: clamp((h?.y ?? HD / 2) + Math.sin(a) * d, 20, HD - 20), a: a + Math.PI / 2 };
    });
    this.pod = { on: 0, met: false };
    this.kraken = { phase: "none", x: 0, y: 0, t: 0, done: false, arms: [] };
    this.crew = { idle: 0, cast: 0, bite: 0, nextBite: 0, swim: "deck", st: 0, sa: 0 };
  }

  private mapButtonRect(): { x0: number; y0: number; x1: number; y1: number } {
    const { lx, y: ty } = hudFrame(this.hud, this.W, this.H).top;
    return { x0: lx - 2, y0: ty + 6, x1: lx + 64, y1: ty + 22 };
  }

  down(x: number, y: number): void {
    if (this.state === "title" || (this.state === "log" && this.stateT > 60)) {
      this.state = "sail";
      this.stateT = 0;
      this.reset();
      this.events.push("start");
      return;
    }
    if (this.state === "map") {
      this.state = "sail";
      return;
    }
    if (this.state === "sail") {
      if (this.nearIsland && inRect(landRect(this.W, this.H, this.hud, this.boat.cargo.length), x, y)) {
        this.land(this.nearIsland);
        return;
      }
      const mb = this.mapButtonRect();
      if (x >= mb.x0 && x <= mb.x1 && y >= mb.y0 && y <= mb.y1) {
        this.state = "map";
        this.steer = null;
        return;
      }
      this.steer = { x, y };
    }
  }

  move(x: number, y: number): void {
    if (this.steer) this.steer = { x, y };
  }

  up(): void {
    this.steer = null;
  }

  cancel(): void {
    this.steer = null;
  }

  setKey(code: string, down: boolean): boolean {
    if (down && this.state === "sail" && this.nearIsland && (code === "KeyE" || code === "Space" || code === "Enter")) {
      this.land(this.nearIsland);
      return true;
    }
    if (down && code === "Escape" && this.state === "map") {
      this.state = "sail";
      return true;
    }
    if (code === "ArrowLeft" || code === "KeyA" || code === "ArrowRight" || code === "KeyD" || code === "ArrowUp" || code === "KeyW" || code === "ArrowDown" || code === "KeyS") {
      this.keys[code] = down;
      return true;
    }
    if (!down) return false;
    if (code === "KeyM") {
      if (this.state === "sail") {
        this.state = "map";
        this.steer = null;
        return true;
      }
      if (this.state === "map") {
        this.state = "sail";
        return true;
      }
    }
    if ((code === "Space" || code === "Enter") && (this.state === "title" || (this.state === "log" && this.stateT > 60))) {
      this.state = "sail";
      this.stateT = 0;
      this.reset();
      this.events.push("start");
      return true;
    }
    return false;
  }

  private stepCreatures(): void {
    for (const s of this.schools) {
      if (Math.hypot(s.x - this.boat.x, s.y - this.boat.y) < 36 && this.boat.v > 0.3) s.flee = 70;
      if (s.flee > 0) s.flee--;
      const sp = s.flee > 0 ? 0.45 : 0.14;
      s.a += s.flee > 0 ? clamp(Math.atan2(s.x - this.boat.x, -(s.y - this.boat.y)) - s.a, -0.1, 0.1) : (this.rand() - 0.5) * 0.06;
      const nx = s.x + Math.sin(s.a) * sp, ny = s.y - Math.cos(s.a) * sp;
      if (nx < 20 || ny < 20 || nx > WD - 20 || ny > HD - 20 || this.E[(ny | 0) * WD + (nx | 0)] > 0) s.a += Math.PI * 0.7;
      else {
        s.x = nx;
        s.y = ny;
      }
    }
    for (const w of this.whales) {
      w.cyc = (w.cyc + 1) % 950;
      w.a += 0.002;
      const nx = w.x + Math.sin(w.a) * 0.22, ny = w.y - Math.cos(w.a) * 0.22;
      if (nx < 50 || ny < 50 || nx > WD - 50 || ny > HD - 50 || this.NEAR[(ny | 0) * WD + (nx | 0)] > 0.2) w.a += 0.05;
      else {
        w.x = nx;
        w.y = ny;
      }
    }
    for (const tt of this.turtles) {
      tt.a += (this.rand() - 0.5) * 0.04;
      const nx = tt.x + Math.sin(tt.a) * 0.12, ny = tt.y - Math.cos(tt.a) * 0.12;
      if (nx < 16 || ny < 16 || nx > WD - 16 || ny > HD - 16 || this.E[(ny | 0) * WD + (nx | 0)] > 0.05) tt.a += Math.PI * 0.5;
      else {
        tt.x = nx;
        tt.y = ny;
      }
    }
    const o = (this.boat.y | 0) * WD + (this.boat.x | 0);
    const fast = this.LANE[o] > 0 && this.boat.v > 0.9;
    this.pod.on = clamp(this.pod.on + (fast ? 0.015 : -0.02), 0, 1);
    if (this.pod.on > 0.5 && !this.pod.met) {
      this.pod.met = true;
      this.pop("DOLPHINS AT THE BOW", "+1 KNOT IN THE LANES", "#c7e4ff");
    }
    if (this.pod.on === 0) this.pod.met = false;
  }

  private stepKraken(): void {
    const k = this.kraken;
    if (k.phase === "none") {
      const deep = this.NEAR[(this.boat.y | 0) * WD + (this.boat.x | 0)] <= 0 && fbm(this.boat.x * 0.02, this.boat.y * 0.02, 4) > 0.5;
      if (!k.done && this.state === "sail" && this.clock > DAY_FRAMES * 0.22 && deep && this.boat.v > 0.4 && this.rand() < 0.004) {
        Object.assign(k, { phase: "stir", x: this.boat.x + Math.sin(this.boat.a) * 10, y: this.boat.y - Math.cos(this.boat.a) * 10, t: 0, done: true });
        k.arms = Array.from({ length: 6 }, (_, i) => ({ a: (i / 6) * Math.PI * 2 + 0.3, r: 32, h: 0 }));
        this.pop("SOMETHING STIRS", "BELOW THE HULL", "#e8b8e0");
        if (!this.calm) this.shake = 1.5;
      }
      return;
    }
    k.t++;
    if (k.phase === "stir" && k.t > 110) {
      k.phase = "up";
      k.t = 0;
      if (!this.calm) this.shake = 3;
      this.pop("THE KRAKEN", "SAIL CLEAR OF THE ARMS", "#ff5e8a");
      this.events.push("kraken");
    }
    if (k.phase === "up") {
      for (const a of k.arms) {
        a.h = Math.min(1, a.h + 0.03);
        a.r = Math.max(16, 32 - k.t * 0.03);
      }
      for (const a of k.arms) {
        const ax = k.x + Math.cos(a.a) * a.r, ay = k.y + Math.sin(a.a) * a.r;
        if (Math.hypot(ax - this.boat.x, ay - this.boat.y) < 6 && a.h > 0.8) {
          const c = [...this.boat.cargo].sort((p, q) => WEIGHT[q.pr] - WEIGHT[p.pr])[0];
          if (c && this.voyage.kraken > 0) {
            this.voyage.kraken--;
            this.pop("KRAKEN TOOTH", "THE KRAKEN LET GO", "#fff2a0");
          } else if (c) {
            this.boat.cargo = this.boat.cargo.filter((x) => x !== c);
            this.crates.unshift(c);
            this.pop("THE KRAKEN TOOK", c.title, "#ff5e8a");
          } else {
            this.pop("THE KRAKEN", "FOUND YOUR HOLD EMPTY", "#e8b8e0");
          }
          this.boat.v = -0.8;
          if (!this.calm) this.shake = 4;
          k.phase = "sink";
          k.t = 0;
          this.events.push("kraken");
          for (let i = 0; i < 20; i++) {
            this.parts.push({ x: ax, y: ay, vx: this.rng(-1, 1), vy: this.rng(-1.5, -0.3), g: 0.06, life: 24, c: i % 2 ? "#e6f6ff" : "#a8509a" });
          }
          return;
        }
      }
      const far = Math.hypot(this.boat.x - k.x, this.boat.y - k.y) > 60;
      if (far || k.t > 480) {
        if (far) {
          this.addScore(50);
          this.pop("ESCAPED THE KRAKEN", "+50", "#8dff9a");
          this.events.push("escape");
        }
        k.phase = "sink";
        k.t = 0;
      }
    }
    if (k.phase === "sink") {
      for (const a of k.arms) a.h = Math.max(0, a.h - 0.03);
      if (k.t > 60) k.phase = "none";
    }
  }

  deckPoint(lx: number, lf: number): { x: number; y: number } {
    const rx = Math.cos(this.boat.a), ry = Math.sin(this.boat.a), fx = Math.sin(this.boat.a), fy = -Math.cos(this.boat.a);
    return { x: this.boat.x + rx * lx + fx * lf, y: this.boat.y + ry * lx + fy * lf };
  }
  swimmerPos(): { x: number; y: number } {
    const a = this.boat.a + this.crew.sa;
    return { x: this.boat.x + Math.cos(a) * 13, y: this.boat.y + Math.sin(a) * 13 };
  }
  lineEnd(): { x: number; y: number } {
    return this.deckPoint(-16 - this.crew.cast * 4, -5);
  }

  private stepCrew(): void {
    const keyThrottle = this.keys.ArrowUp || this.keys.KeyW;
    const activeState = this.state === "sail" || this.state === "title";
    const idle = activeState && !this.steer && !keyThrottle && Math.abs(this.boat.v) < 0.08 && this.kraken.phase === "none";
    if (!idle) {
      if (this.crew.swim === "swim") {
        const sp = this.swimmerPos();
        for (let i = 0; i < 6; i++) this.parts.push({ x: sp.x, y: sp.y, vx: this.rng(-0.6, 0.6), vy: this.rng(-1, -0.2), g: 0.06, life: 14, c: "#e6f6ff" });
      }
      Object.assign(this.crew, { idle: 0, cast: 0, bite: 0, swim: "deck" });
      return;
    }
    this.crew.idle++;
    if (this.crew.idle > 80) {
      if (this.crew.cast < 1) {
        this.crew.cast = Math.min(1, this.crew.cast + 0.035);
        if (this.crew.cast >= 1) this.crew.nextBite = 200 + this.rand() * 300;
      } else if (this.crew.bite > 0) {
        if (--this.crew.bite === 0) this.catchSomething();
      } else if (--this.crew.nextBite <= 0) this.crew.bite = 40;
    }
    if (this.crew.idle > 200 && this.crew.swim === "deck") {
      this.crew.swim = "dive";
      this.crew.st = 0;
      this.crew.sa = 0;
    }
    if (this.crew.swim === "dive" && ++this.crew.st > 24) {
      this.crew.swim = "swim";
      this.crew.st = 0;
      const p = this.swimmerPos();
      for (let i = 0; i < 10; i++) this.parts.push({ x: p.x, y: p.y, vx: this.rng(-0.8, 0.8), vy: this.rng(-1.4, -0.4), g: 0.07, life: 18, c: "#e6f6ff" });
    }
    if (this.crew.swim === "swim") {
      this.crew.st++;
      this.crew.sa += 0.012;
    }
  }

  // ── Island landings ────────────────────────────────────────────────────

  get holdSize(): number {
    return 3 + this.voyage.cargo;
  }

  /** The nearest unexplored note island the boat is idling beside (slow, no kraken). */
  findLanding(): Isle | null {
    if (this.state !== "sail" || this.kraken.phase !== "none" || Math.abs(this.boat.v) > 0.95) return null;
    let best: Isle | null = null, bestD = Infinity;
    for (const is of this.islands) {
      if (is.explored) continue;
      const d = Math.hypot(is.x - this.boat.x, is.y - this.boat.y);
      if (d < is.r * 1.4 + 12 && d < bestD) {
        best = is;
        bestD = d;
      }
    }
    return best;
  }

  /** Anchor beside `is`, take what it holds and sail on. */
  land(is: Isle): void {
    if (this.state !== "sail" || is.explored) return;
    this.boat.v = 0;
    this.steer = null;
    this.keys = {};
    this.nearIsland = null;
    this.clock = Math.min(DAY_FRAMES, this.clock + LANDING_TIME);

    const storm = is.p ? this.storms.find((st) => st.p === is.p && st.r > CALM_STORM_R) : undefined;
    const relic = relicFor(is, !!storm), gold = goldFor(is);
    applyRelic(this.voyage, relic);
    this.addScore(gold);
    is.explored = true;
    this.chart(is);
    this.pop("ISLAND EXPLORED", `${is.title} +${gold}`, "#8dff9a");
    this.pop(`RELIC: ${relic}`, RELIC_INFO[relic], "#fff2a0");
    if (relic === "STORM GLASS" && storm) storm.r = CALM_STORM_R;
    if (relic === "SPYGLASS") {
      for (const o of this.islands) if (o.orphan && Math.hypot(o.x - is.x, o.y - is.y) < 220) this.reveal(o.x, o.y, 30);
    }

    let linked = 0;
    for (const j of is.links) {
      const o = this.islands[j];
      if (!o || o.charted || linked >= MAX_CHARTS) continue;
      this.reveal(o.x, o.y, 30);
      this.chart(o);
      linked++;
    }
    // A crate for this project comes along to its harbour, if there's room.
    const crate = is.p && !is.orphan ? this.crates.findIndex((c) => c.p === is.p) : -1;
    if (crate >= 0 && this.boat.cargo.length < this.holdSize) this.load(crate);
    else if (linked) this.pop(`${linked} LINKED NOTE${linked > 1 ? "S" : ""}`, "NOW ON YOUR CHART", "#4cc9f0");

    for (let i = 0; i < 18; i++) {
      this.parts.push({ x: is.x, y: is.y - is.lift - 4, vx: this.rng(-1.1, 1.1), vy: this.rng(-1.8, -0.5), g: 0.06, life: 30, c: ["#fff2a0", "#ffcf5e", "#ffffff"][i % 3] });
    }
    this.events.push("dock", "loot");
  }

  private chart(is: Isle): void {
    if (is.charted) return;
    is.charted = true;
    this.charted++;
  }

  private load(at: number): void {
    const [c] = this.crates.splice(at, 1);
    this.boat.cargo.push(c);
    this.pop("LOADED", c.title, PCOL[c.pr]);
    this.events.push("load");
  }

  private catchSomething(): void {
    const CATCHES = ["A MACKEREL", "A SARDINE", "AN OLD BOOT", "A COD", "A TANGLE OF KELP"];
    const lost = this.islands.filter((i) => i.orphan && !i.charted), end = this.lineEnd();
    for (let i = 0; i < 8; i++) this.parts.push({ x: end.x, y: end.y, vx: this.rng(-0.6, 0.6), vy: this.rng(-1.4, -0.4), g: 0.07, life: 16, c: "#e6f6ff" });
    if (this.state === "sail") {
      if (lost.length && this.rand() < 0.3) {
        const n = lost[(this.rand() * lost.length) | 0];
        this.reveal(n.x, n.y, 40);
        this.pop("A MESSAGE IN A BOTTLE", `IT LEADS TO ${n.title}`, "#fff2a0");
      } else {
        const c = CATCHES[(this.rand() * CATCHES.length) | 0];
        if (c !== "AN OLD BOOT") this.addScore(5);
        this.pop("THE CREW CAUGHT", c, "#c7e4ff");
      }
      this.events.push("catch");
    }
    this.crew.cast = 0;
    this.crew.idle = 81;
  }

  private wake(lane: boolean): void {
    const bx = this.boat.x - Math.sin(this.boat.a) * 7, by = this.boat.y + Math.cos(this.boat.a) * 7;
    if (this.t % 2 === 0) {
      for (const s of [-1, 1]) {
        this.parts.push({
          x: bx + Math.cos(this.boat.a) * 2 * s,
          y: by + Math.sin(this.boat.a) * 2 * s,
          vx: Math.cos(this.boat.a) * 0.15 * s,
          vy: Math.sin(this.boat.a) * 0.15 * s,
          g: 0,
          life: lane ? 34 : 24,
          c: "#e6f6ff",
          wake: true,
        });
      }
    }
  }

  private stepParts(): void {
    for (const p of this.parts) {
      p.vy += p.g;
      p.x += p.vx;
      p.y += p.vy;
      p.life--;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    for (const p of this.pops) p.t++;
    this.pops = this.pops.filter((p) => p.t < 110);
  }

  step(): void {
    this.t++;
    this.stateT++;
    if (this.state === "sail") {
      this.stepCreatures();
      this.stepKraken();
      this.stepCrew();
    } else if (this.state === "title") {
      this.stepCreatures();
      this.stepCrew();
    }
    if (this.state === "title") {
      this.boat.x = WD / 2;
      this.boat.y = HD / 2 + 22;
      this.boat.a = Math.sin(this.t * 0.015) * 0.14;
      this.boat.v = 0;
      this.stepParts();
      this.updateCamera();
      return;
    }
    if (this.state !== "sail") {
      this.stepParts();
      return;
    }

    this.clock++;
    const keyTurn = (this.keys.ArrowRight || this.keys.KeyD ? 1 : 0) - (this.keys.ArrowLeft || this.keys.KeyA ? 1 : 0);
    const keyDrive = !!(this.keys.ArrowUp || this.keys.KeyW);
    if (keyTurn) this.boat.a += keyTurn * 0.055;
    if (this.steer) {
      const want = Math.atan2(this.steer.x + this.camX - this.boat.x, -(this.steer.y + this.camY - this.boat.y));
      let da = want - this.boat.a;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      this.boat.a += clamp(da, -0.08, 0.08);
    }

    const o = (this.boat.y | 0) * WD + (this.boat.x | 0);
    const onLane = this.LANE[o] > 0;
    const load = this.boat.cargo.reduce((s, c) => s + WEIGHT[c.pr], 0);
    let top = (onLane ? 1.75 : 1.18) * (1 - load) * (1 + this.pod.on * 0.12) * (1 + this.voyage.speed);
    const inStorm = this.storms.find((s) => Math.hypot(s.x - this.boat.x, s.y - this.boat.y) < s.r);
    if (inStorm) {
      top *= 0.45 + this.voyage.storm;
      if (!this.calm && this.t % 20 === 0) this.shake = 2;
    }
    const throttle = !!(this.steer || keyDrive);
    const keyBrake = !!(this.keys.ArrowDown || this.keys.KeyS);
    if (keyBrake) this.boat.v *= 0.88;
    else this.boat.v += ((throttle ? top : 0) - this.boat.v) * 0.06;
    const nx = this.boat.x + Math.sin(this.boat.a) * this.boat.v;
    const ny = this.boat.y - Math.cos(this.boat.a) * this.boat.v;
    const no = (ny | 0) * WD + (nx | 0);
    if (nx < 4 || ny < 4 || nx > WD - 4 || ny > HD - 4 || this.E[no] > 0.04) {
      this.boat.v *= -0.3;
      if (!this.calm) this.shake = 1.5;
      this.events.push("aground");
    } else {
      this.boat.x = nx;
      this.boat.y = ny;
    }
    if (this.boat.v > 0.3) this.wake(onLane);
    this.reveal(this.boat.x, this.boat.y, 64 + this.voyage.fog);
    this.nearIsland = this.findLanding();

    for (const is of this.islands) {
      if (!is.charted && this.fogAt(is.x, is.y) > 0.5) {
        this.chart(is);
        this.pop(is.orphan ? "LOST NOTE CHARTED" : "CHARTED", is.title, is.orphan ? "#fff2a0" : "#c7e4ff");
        this.addScore(is.orphan ? 30 : 10);
        this.events.push(is.orphan ? "lost" : "chart");
      }
    }

    if (Math.hypot(this.boat.x - this.today.x, this.boat.y - this.today.y) < this.today.r + 16) {
      while (this.boat.cargo.length < this.holdSize && this.crates.length) this.load(0);
    }

    for (const h of this.harbours) {
      if (Math.hypot(this.boat.x - h.x, this.boat.y - h.y) < h.r + 18) {
        for (const c of this.boat.cargo.filter((x) => x.p === h.p)) {
          const isLate = this.clock > this.dueFrame(c);
          this.delivered++;
          if (isLate) this.late++;
          this.cleared.push(c.title);
          this.addScore(isLate ? 50 : 100);
          this.pop(isLate ? "LATE" : "DELIVERED", c.title, isLate ? "#ff9a6b" : "#8dff9a");
          this.events.push(isLate ? "late" : "deliver");
          for (let i = 0; i < 14; i++) {
            this.parts.push({ x: h.x, y: h.y - h.lift - 6, vx: this.rng(-1, 1), vy: this.rng(-1.6, -0.4), g: 0.06, life: 26, c: [h.p!.accent, "#fff2a0", "#ffffff"][i % 3] });
          }
          if (!this.calm) this.flash = 6;
        }
        this.boat.cargo = this.boat.cargo.filter((x) => x.p !== h.p);
      }
    }

    for (const s of this.storms) {
      s.a += 0.004;
      s.x = s.p.cx + Math.cos(s.a) * s.rr;
      s.y = s.p.cy + Math.sin(s.a) * s.rr * 0.8;
      if (s.bolt > 0) s.bolt--;
      else if (this.rand() < 0.006) s.bolt = 8;
    }

    const hasObjectives = this.islands.length > 0 || this.cargoTotal > 0;
    if (this.clock >= DAY_FRAMES || (hasObjectives && !this.crates.length && !this.boat.cargo.length && this.islands.every((is) => is.explored))) {
      this.state = "log";
      this.stateT = 0;
      this.steer = null;
      this.events.push("done");
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.25);
    if (this.flash > 0) this.flash--;
    this.stepParts();
    this.updateCamera();
  }
}
