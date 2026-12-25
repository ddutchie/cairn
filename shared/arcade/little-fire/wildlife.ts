/**
 * Small wildlife around the hero, for the look of the valley only: birds that
 * sit in the grass and burst up when you come close, butterflies over the
 * flower clumps by day, moths round the fires at night, fish that jump in the
 * river and frogs that hop off the bank into it; dragonflies over the water
 * at midday, crows on the burned village, and leaves falling from the
 * broadleaf trees to lie on the ground or float on the river.
 *
 * Render state, like the fireflies: it has its own random numbers and never
 * touches the sim, so it can't change a run or a save. Stepped once per sim
 * tick by the renderer; drawn by `passes/wildlife.ts`.
 *
 * Pure TypeScript, no DOM.
 */
import { mulberry32 } from "../pixel/terrain";

/** The river's surface height (the water plane the terrain pass draws). */
export const WATER_Z = -1.5;

export interface WildlifeEnv {
  /** The hero's spot; wildlife lives in a ring round it. */
  x: number;
  y: number;
  /** World movement per tick, excluding teleports. */
  strideX?: number;
  strideY?: number;
  /** 0 at midnight to 1 at noon. */
  daylight: number;
  /** 0..1: how much small life is out (0 in rain, snow and storms). */
  fair: number;
  isWater(x: number, y: number): boolean;
  /** Dirt, road or stone, where no grass grows to hide a small bird. */
  isBare(x: number, y: number): boolean;
  groundAt(x: number, y: number): number;
  riverCenterY(x: number): number;
  riverHalfWidth(x: number): number;
  /** Flower clumps near the hero. */
  flowers: readonly { x: number; y: number }[];
  /** Lit fires near the hero (top of the flame). */
  fires: readonly { x: number; y: number; z: number }[];
  /** Foes, which scare birds and frogs like the hero does. */
  threats: readonly { x: number; y: number }[];
  /** The wind along x (`treeWind`: about -0.7 calm to -4 in a storm). */
  wind: number;
  /** Leafy trees near the hero: their trunk spot and the top of the canopy. */
  trees: readonly { x: number; y: number; top: number }[];
  /** Where the burned village's cottages stood, once only remnants are left (crows gather there). */
  ruins: readonly { x: number; y: number }[];
}

export interface Bird {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  flying: boolean;
  /** Flight ticks, negative takeoff delay when flushed, or ticks to next hop. */
  timer: number;
  hop: number;
  phase: number;
  dark: boolean;
  /** A crow: black and a little larger. */
  crow?: boolean;
}

export interface Flock {
  birds: Bird[];
  x: number; y: number;
  flushed: boolean;
}

export interface Flutterer {
  /** The point it circles (a flower clump or a fire). */
  ax: number; ay: number; az: number;
  x: number; y: number; z: number;
  prevX: number; prevY: number;
  phase: number;
  speed: number;
  radius: number;
  /** Rises away while scared, settles back after. */
  scare: number;
  color: [number, number, number];
  moth: boolean;
  /** Fades in after spawning and out when its time or anchor is gone. */
  fade: number;
  gone: boolean;
}

export interface Jump {
  x: number; y: number;
  dx: number; dy: number;
  t: number;
  len: number;
  height: number;
}

export interface Ripple {
  x: number; y: number;
  t: number;
  life: number;
  size: number;
}

export interface Leaf {
  x: number; y: number; z: number;
  vx: number; vy: number;
  phase: number;
  /** Falling, lying on the ground, or floating down the river. */
  state: "fall" | "ground" | "water";
  /** Frames left once it has landed. */
  life: number;
  color: [number, number, number];
}

export interface Dragonfly {
  x: number; y: number; z: number;
  tx: number; ty: number;
  hover: number;
  yaw: number;
  phase: number;
  color: [number, number, number];
}

export interface Frog {
  x: number; y: number; z: number;
  /** Frames into the current hop (0 when sitting). */
  hopT: number;
  fromX: number; fromY: number; fromZ: number;
  toX: number; toY: number; toZ: number;
  yaw: number;
  /** Fled into the water: hops toward the river and dives. */
  fleeing: boolean;
  idle: number;
  gone: boolean;
}

const RING_IN = 70;
const RING_OUT = 180;
const FLUSH_R = 34;
const FROG_SCARE_R = 26;
const BUTTERFLY_COLORS: [number, number, number][] = [
  [246, 240, 222], [244, 206, 72], [232, 138, 54], [120, 168, 236], [236, 236, 236],
];

export class Wildlife {
  readonly flocks: Flock[] = [];
  readonly flutterers: Flutterer[] = [];
  readonly jumps: Jump[] = [];
  readonly ripples: Ripple[] = [];
  readonly frogs: Frog[] = [];
  readonly leaves: Leaf[] = [];
  readonly dragonflies: Dragonfly[] = [];
  private readonly rnd: () => number;
  private flockCd = 0;
  private fishCd = 120;
  private frogCd = 0;

  constructor(seed = 41) {
    this.rnd = mulberry32(seed);
  }

  clear(): void {
    this.flocks.length = 0;
    this.flutterers.length = 0;
    this.jumps.length = 0;
    this.ripples.length = 0;
    this.frogs.length = 0;
    this.leaves.length = 0;
    this.dragonflies.length = 0;
    this.flockCd = 0;
    this.fishCd = 120;
    this.frogCd = 0;
  }

  /** One sim tick. */
  step(e: WildlifeEnv): void {
    this.stepBirds(e);
    this.stepFlutterers(e);
    this.stepFish(e);
    this.stepFrogs(e);
    this.stepLeaves(e);
    this.stepDragonflies(e);
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      if (++this.ripples[i].t >= this.ripples[i].life) this.ripples.splice(i, 1);
    }
  }

  splash(x: number, y: number, size = 1): void {
    if (this.ripples.length < 24) this.ripples.push({ x, y, t: 0, life: 64 + size * 16, size });
  }

  /** A random spot in the ring round the hero. */
  private around(e: WildlifeEnv, inner = RING_IN, outer = RING_OUT): [number, number] {
    const a = this.rnd() * Math.PI * 2, d = inner + this.rnd() * (outer - inner);
    return [e.x + Math.cos(a) * d, e.y + Math.sin(a) * d];
  }

  private scared(e: WildlifeEnv, x: number, y: number, r: number): { x: number; y: number } | null {
    if ((x - e.x) * (x - e.x) + (y - e.y) * (y - e.y) < r * r) return e;
    for (const t of e.threats) if ((x - t.x) * (x - t.x) + (y - t.y) * (y - t.y) < r * r) return t;
    return null;
  }

  // Birds: a few small flocks sitting in the grass; one that a walker comes
  // near bursts up away from them, climbs and flies off.
  private stepBirds(e: WildlifeEnv): void {
    const r = this.rnd;
    const out = e.daylight > 0.25 && e.fair > 0.3;
    if (this.flockCd > 0) this.flockCd--;
    const perched = this.flocks.filter((f) => !f.flushed && !f.birds[0]?.crow).length;
    // Crows come down among the burned cottages.
    if (out && e.ruins.length && !this.flocks.some((f) => !f.flushed && f.birds[0]?.crow) && r() < 0.01) {
      const ru = e.ruins[Math.floor(r() * e.ruins.length)];
      if ((ru.x - e.x) * (ru.x - e.x) + (ru.y - e.y) * (ru.y - e.y) < RING_OUT ** 2 && !this.scared(e, ru.x, ru.y, FLUSH_R * 1.5)) {
        const birds: Bird[] = [];
        const n = 3 + Math.floor(r() * 3);
        for (let i = 0; i < n; i++) {
          const a = r() * Math.PI * 2, d = 8 + r() * 18, bx = ru.x + Math.cos(a) * d, by = ru.y + Math.sin(a) * d;
          birds.push({ x: bx, y: by, z: e.groundAt(bx, by), vx: 0, vy: 0, vz: 0, yaw: r() * Math.PI * 2, flying: false, timer: Math.floor(r() * 90), hop: 0, phase: r() * 6.3, dark: true, crow: true });
        }
        this.flocks.push({ birds, x: ru.x, y: ru.y, flushed: false });
      }
    }
    if (out && perched < 2 && this.flockCd === 0) {
      this.flockCd = 200 + Math.floor(r() * 300);
      // Birds come down on paths and bare ground, where they peck and can be seen.
      let x = 0, y = 0, found = false;
      for (let tries = 0; tries < 10 && !found; tries++) {
        [x, y] = this.around(e, 60, RING_OUT);
        found = e.isBare(x, y) && !e.isWater(x, y) && !this.scared(e, x, y, FLUSH_R * 2);
      }
      if (found) {
        const birds: Bird[] = [];
        const n = 3 + Math.floor(r() * 4), dark = r() < 0.25;
        for (let i = 0; i < n; i++) {
          const bx = x + (r() - 0.5) * 18, by = y + (r() - 0.5) * 18;
          if (e.isWater(bx, by) || !e.isBare(bx, by)) continue;
          birds.push({ x: bx, y: by, z: e.groundAt(bx, by), vx: 0, vy: 0, vz: 0, yaw: r() * Math.PI * 2, flying: false, timer: Math.floor(r() * 90), hop: 0, phase: r() * 6.3, dark });
        }
        if (birds.length) this.flocks.push({ birds, x, y, flushed: false });
      }
    }
    for (let fi = this.flocks.length - 1; fi >= 0; fi--) {
      const f = this.flocks[fi];
      const far = (f.x - e.x) * (f.x - e.x) + (f.y - e.y) * (f.y - e.y) > (RING_OUT * 1.6) ** 2;
      if (!f.flushed) {
        const by = f.birds.find((b) => this.scared(e, b.x, b.y, FLUSH_R));
        const from = by ? this.scared(e, by.x, by.y, FLUSH_R) : null;
        if (from || (!out && r() < 0.01)) {
          f.flushed = true;
          for (const b of f.birds) {
            const ax = from ? b.x - from.x : r() - 0.5, ay = from ? b.y - from.y : r() - 0.5;
            const a = Math.atan2(ay, ax) + (r() - 0.5) * 0.9;
            const sp = 1.5 + r() * 0.7;
            b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; b.vz = 1.1 + r() * 0.5;
            b.timer = -Math.floor(r() * 6); // a ragged take-off, not all at once
            b.yaw = a;
          }
        } else if (far) {
          this.flocks.splice(fi, 1);
          continue;
        }
      }
      let alive = 0;
      for (const b of f.birds) {
        if (f.flushed) {
          b.timer++;
          // Keep delayed birds perched and visible, even when none has lifted off yet.
          if (b.timer <= 0) { alive++; continue; }
          b.flying = true;
          const drift = e.wind * 0.09 * Math.min(1, b.timer / 30);
          b.x += b.vx + drift; b.y += b.vy; b.z += b.vz;
          b.vz = Math.max(0.12, b.vz * 0.97);
          b.yaw = Math.atan2(b.vy, b.vx);
          // Drift as a loose group: a slow turn shared by the flock.
          const turn = Math.sin(b.timer * 0.02 + fi) * 0.006;
          const c = Math.cos(turn), s = Math.sin(turn);
          const vx = b.vx * c - b.vy * s;
          b.vy = b.vx * s + b.vy * c; b.vx = vx;
          if (b.timer < 260) alive++;
        } else {
          alive++;
          if (--b.timer <= 0) {
            b.timer = 40 + Math.floor(r() * 120);
            b.hop = 12;
            b.yaw += (r() - 0.5) * 2.4;
            const step = r() * 3;
            const nx = b.x + Math.cos(b.yaw) * step, ny = b.y + Math.sin(b.yaw) * step;
            if (!e.isWater(nx, ny) && (b.crow || e.isBare(nx, ny))) { b.x = nx; b.y = ny; }
          }
          if (b.hop > 0) b.hop--;
          b.z = e.groundAt(b.x, b.y) + Math.sin((b.hop / 12) * Math.PI) * 1.6;
        }
      }
      if (alive === 0) this.flocks.splice(fi, 1);
    }
  }

  // Butterflies by day over the flower clumps; moths round the fires at night.
  private stepFlutterers(e: WildlifeEnv): void {
    const r = this.rnd;
    const day = e.daylight > 0.5 && e.fair > 0.5;
    const night = e.daylight < 0.35 && e.fair > 0.2;
    const anchors: { x: number; y: number; z: number; moth: boolean }[] = [];
    if (day) for (const fl of e.flowers) anchors.push({ x: fl.x, y: fl.y, z: e.groundAt(fl.x, fl.y) + 5, moth: false });
    if (night) for (const fi of e.fires) anchors.push({ x: fi.x, y: fi.y, z: fi.z + 4, moth: true });
    const want = (a: (typeof anchors)[number]) => (a.moth ? 3 : 2);
    for (const a of anchors) {
      let have = 0;
      for (const f of this.flutterers) if (!f.gone && f.ax === a.x && f.ay === a.y) have++;
      for (; have < want(a) && this.flutterers.length < 18; have++) {
        const color = a.moth ? [226, 214, 186] as [number, number, number] : BUTTERFLY_COLORS[Math.floor(r() * BUTTERFLY_COLORS.length)];
        this.flutterers.push({
          ax: a.x, ay: a.y, az: a.z, x: a.x, y: a.y, z: a.z, prevX: a.x, prevY: a.y,
          phase: r() * 100, speed: a.moth ? 0.05 + r() * 0.03 : 0.018 + r() * 0.014,
          radius: a.moth ? 5 + r() * 6 : 5 + r() * 9, scare: 0, color, moth: a.moth, fade: 0, gone: false,
        });
      }
    }
    for (let i = this.flutterers.length - 1; i >= 0; i--) {
      const f = this.flutterers[i];
      const kept = anchors.some((a) => a.x === f.ax && a.y === f.ay && a.moth === f.moth);
      if (!kept) f.gone = true;
      f.fade = f.gone ? f.fade - 0.03 : Math.min(1, f.fade + 0.02);
      if (f.fade <= 0) { this.flutterers.splice(i, 1); continue; }
      f.phase += f.speed;
      if (!f.moth && this.scared(e, f.x, f.y, 16)) f.scare = Math.min(1, f.scare + 0.08);
      else f.scare = Math.max(0, f.scare - 0.006);
      const p = f.phase, rad = f.radius * (1 + f.scare * 1.6);
      f.prevX = f.x; f.prevY = f.y;
      // A wandering loop with jitter: the fluttering path of a small flyer.
      f.x = f.ax + Math.sin(p) * rad + Math.sin(p * 3.7) * 1.6;
      f.y = f.ay + Math.cos(p * 1.3) * rad + Math.cos(p * 4.1) * 1.6;
      f.z = f.az + Math.sin(p * 2.3) * 2.2 + Math.abs(Math.sin(p * 9)) * 1.1 + f.scare * 14;
    }
  }

  // Fish: now and then one leaps from the river near the hero, with a ring
  // where it leaves the water and another where it goes back in.
  private stepFish(e: WildlifeEnv): void {
    const r = this.rnd;
    if (e.fair > 0.2 && --this.fishCd <= 0) {
      this.fishCd = 110 + Math.floor(r() * 260);
      for (let tries = 0; tries < 4; tries++) {
        const x = e.x + (r() - 0.5) * 300;
        const ry = e.riverCenterY(x), hw = e.riverHalfWidth(x);
        if (hw < 10) continue;
        const y = ry + (r() - 0.5) * 2 * (hw - 8);
        if (!e.isWater(x, y) || (x - e.x) ** 2 + (y - e.y) ** 2 > RING_OUT * RING_OUT) continue;
        const a = r() * Math.PI * 2, len = 22 + Math.floor(r() * 10);
        this.jumps.push({ x, y, dx: Math.cos(a) * 0.32, dy: Math.sin(a) * 0.32, t: 0, len, height: 6 + r() * 4 });
        this.splash(x, y, 0.8);
        break;
      }
    }
    for (let i = this.jumps.length - 1; i >= 0; i--) {
      const j = this.jumps[i];
      if (++j.t >= j.len) {
        this.splash(j.x + j.dx * j.len, j.y + j.dy * j.len, 1);
        this.jumps.splice(i, 1);
      }
    }
  }

  // Frogs sit on the low bank by the water and hop in when someone comes near.
  private stepFrogs(e: WildlifeEnv): void {
    const r = this.rnd;
    if (this.frogCd > 0) this.frogCd--;
    if (e.fair > 0.2 && this.frogs.length < 3 && this.frogCd === 0) {
      this.frogCd = 90 + Math.floor(r() * 200);
      const x = e.x + (r() - 0.5) * 240;
      const ry = e.riverCenterY(x), hw = e.riverHalfWidth(x), side = r() < 0.5 ? -1 : 1;
      // Walk out from the water's edge to the first dry ground just above it.
      for (let d = hw - 4; d < hw + 24; d += 2) {
        const y = ry + side * d;
        if (e.isWater(x, y)) continue;
        const z = e.groundAt(x, y);
        if (z < WATER_Z || z > WATER_Z + 5) continue;
        if ((x - e.x) ** 2 + (y - e.y) ** 2 < 50 * 50 || (x - e.x) ** 2 + (y - e.y) ** 2 > RING_OUT ** 2) break;
        const yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2; // facing the water
        this.frogs.push({ x, y, z, hopT: 0, fromX: x, fromY: y, fromZ: z, toX: x, toY: y, toZ: z, yaw, fleeing: false, idle: 60 + Math.floor(r() * 200), gone: false });
        break;
      }
    }
    const HOP = 14;
    for (let i = this.frogs.length - 1; i >= 0; i--) {
      const f = this.frogs[i];
      if ((f.x - e.x) * (f.x - e.x) + (f.y - e.y) * (f.y - e.y) > (RING_OUT * 1.5) ** 2) { this.frogs.splice(i, 1); continue; }
      if (f.hopT > 0) {
        const u = ++f.hopT / HOP;
        f.x = f.fromX + (f.toX - f.fromX) * u;
        f.y = f.fromY + (f.toY - f.fromY) * u;
        f.z = f.fromZ + (f.toZ - f.fromZ) * u + Math.sin(u * Math.PI) * 4;
        if (u >= 1) {
          f.hopT = 0;
          if (e.isWater(f.x, f.y)) { this.splash(f.x, f.y, 0.7); this.frogs.splice(i, 1); continue; }
          f.z = e.groundAt(f.x, f.y);
        }
        continue;
      }
      if (!f.fleeing && this.scared(e, f.x, f.y, FROG_SCARE_R)) f.fleeing = true;
      if (f.fleeing || --f.idle <= 0) {
        f.idle = 80 + Math.floor(r() * 240);
        const ry = e.riverCenterY(f.x);
        const toRiver = Math.sign(ry - f.y) || 1;
        // A fleeing frog leaps for the river; an idle one shuffles along the bank.
        const dx = f.fleeing ? (r() - 0.5) * 4 : (r() - 0.5) * 10;
        const dy = f.fleeing ? toRiver * 9 : (r() - 0.5) * 3;
        f.fromX = f.x; f.fromY = f.y; f.fromZ = f.z;
        f.toX = f.x + dx; f.toY = f.y + dy;
        const wet = e.isWater(f.toX, f.toY);
        if (!wet && !f.fleeing && e.groundAt(f.toX, f.toY) > WATER_Z + 5) continue;
        f.toZ = wet ? WATER_Z : e.groundAt(f.toX, f.toY);
        f.yaw = Math.atan2(dy, dx);
        f.hopT = 1;
      }
    }
  }

  // Leaves come off the broadleaf trees, more in a wind, flutter down and
  // drift with it, then lie on the ground or float off down the river.
  private stepLeaves(e: WildlifeEnv): void {
    const r = this.rnd;
    const sx = e.strideX ?? 0, sy = e.strideY ?? 0;
    const speed = Math.hypot(sx, sy);
    const gust = Math.max(0, -e.wind);
    const rate = e.trees.length ? 0.02 + 0.06 * gust : 0;
    if (this.leaves.length < 70 && r() < rate) {
      const tr = e.trees[Math.floor(r() * e.trees.length)];
      const a = r() * Math.PI * 2, d = r() * 9;
      const autumn = gust > 1.5 || r() < 0.3;
      const palette: [number, number, number][] = autumn
        ? [[217, 130, 59], [196, 81, 45], [222, 172, 72], [168, 104, 48]]
        : [[132, 160, 72], [176, 178, 78], [110, 140, 60]];
      this.leaves.push({
        x: tr.x + Math.cos(a) * d, y: tr.y + Math.sin(a) * d, z: tr.top - 3 - r() * 8,
        vx: 0, vy: 0, phase: r() * 6.3, state: "fall", life: 0,
        color: palette[Math.floor(r() * palette.length)],
      });
    }
    for (let i = this.leaves.length - 1; i >= 0; i--) {
      const l = this.leaves[i];
      if ((l.x - e.x) * (l.x - e.x) + (l.y - e.y) * (l.y - e.y) > (RING_OUT * 1.4) ** 2) { this.leaves.splice(i, 1); continue; }
      if (l.state === "fall") {
        l.phase += 0.09;
        // Side to side as it falls: a leaf swings, it doesn't drop straight.
        l.x += e.wind * 0.22 + Math.cos(l.phase) * 0.35;
        l.y += Math.sin(l.phase * 0.7) * 0.2;
        l.z += -0.2 - Math.abs(Math.sin(l.phase)) * 0.12;
        if (e.isWater(l.x, l.y)) {
          if (l.z <= WATER_Z) {
            l.z = WATER_Z + 0.05; l.state = "water"; l.life = 420;
            this.splash(l.x, l.y, 0.3);
          }
        } else {
          const g = e.groundAt(l.x, l.y);
          if (l.z <= g + 0.2) { l.z = g + 0.2; l.state = "ground"; l.life = 260; }
        }
      } else if (l.state === "water") {
        // Carried down the river, turning slowly.
        l.x += 0.12 + e.wind * 0.03;
        l.y += Math.sin(l.phase += 0.02) * 0.04;
        if (!e.isWater(l.x, l.y)) l.y += Math.sign(e.riverCenterY(l.x) - l.y) * 0.5;
        if (--l.life <= 0) this.leaves.splice(i, 1);
      } else {
        if (--l.life <= 0) { this.leaves.splice(i, 1); continue; }
        const dx = l.x - e.x, dy = l.y - e.y;
        // A passing foot brushes leaves forward and out to either side.
        if (speed > 0.2 && speed < 6 && dx * dx + dy * dy < 49 && dx * sx + dy * sy >= 0 &&
            l.life > 60 && !l.vx && !l.vy) {
          const side = sx * dy - sy * dx >= 0 ? 1 : -1;
          const kick = Math.min(1, speed) / speed;
          l.vx = (sx * 0.65 - sy * side) * kick;
          l.vy = (sy * 0.65 + sx * side) * kick;
        }
        if (l.vx || l.vy) {
          l.x += l.vx; l.y += l.vy;
          l.phase += l.vy * 0.28 + l.vx * 0.16;
          l.vx *= 0.84; l.vy *= 0.84;
          if (e.isWater(l.x, l.y)) {
            l.state = "water";
            l.z = WATER_Z + 0.05;
            this.splash(l.x, l.y, 0.3);
          } else {
            l.z = e.groundAt(l.x, l.y) + 0.2;
            if (l.vx * l.vx + l.vy * l.vy < 0.001) l.vx = l.vy = 0;
          }
        }
      }
    }
  }

  // Dragonflies over the water at midday: dart, hover, dart again.
  private stepDragonflies(e: WildlifeEnv): void {
    const r = this.rnd;
    const out = e.daylight > 0.6 && e.fair > 0.6;
    const pick = (x: number): [number, number] | null => {
      const ry = e.riverCenterY(x), hw = e.riverHalfWidth(x);
      if (hw < 8) return null;
      const y = ry + (r() < 0.5 ? -1 : 1) * (hw - 4 - r() * 10);
      return e.isWater(x, y) ? [x, y] : null;
    };
    if (out && this.dragonflies.length < 3 && r() < 0.02) {
      const x = e.x + (r() - 0.5) * 220, p = pick(x);
      if (p && (p[0] - e.x) ** 2 + (p[1] - e.y) ** 2 < RING_OUT ** 2) {
        const color: [number, number, number] = r() < 0.5 ? [214, 70, 40] : [40, 86, 224];
        this.dragonflies.push({ x: p[0], y: p[1], z: WATER_Z + 8 + r() * 5, tx: p[0], ty: p[1], hover: 20, yaw: r() * 6.3, phase: r() * 6.3, color });
      }
    }
    for (let i = this.dragonflies.length - 1; i >= 0; i--) {
      const d = this.dragonflies[i];
      const far = (d.x - e.x) * (d.x - e.x) + (d.y - e.y) * (d.y - e.y) > (RING_OUT * 1.4) ** 2;
      if (far || (!out && r() < 0.01)) { this.dragonflies.splice(i, 1); continue; }
      d.phase += 0.1;
      if (d.hover > 0) {
        d.hover--;
        d.z += Math.sin(d.phase * 1.7) * 0.05;
        if (d.hover === 0) {
          const p = pick(d.x + (r() - 0.5) * 60);
          if (p) { d.tx = p[0]; d.ty = p[1]; }
        }
        continue;
      }
      const dx = d.tx - d.x, dy = d.ty - d.y, dist = Math.hypot(dx, dy);
      if (dist < 2) { d.hover = 20 + Math.floor(r() * 60); continue; }
      const sp = Math.min(2.4, dist);
      d.x += (dx / dist) * sp; d.y += (dy / dist) * sp;
      d.yaw = Math.atan2(dy, dx);
    }
  }
}
