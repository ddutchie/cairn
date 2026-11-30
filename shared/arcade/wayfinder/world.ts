import type { Priority } from "../../types/domain";
import type { ArcadeProject } from "../pixel/arcade-data";
import { type BiomeName, rgb, fbm, BAYER, fbmSampler, hash2, BIOMES } from "../pixel/terrain";
import { clamp } from "../pixel/kinds";

const MAX_CRATES = 12;
const MAX_STORMS = 5;
let swellRow = 0;
let lastWorld: { key: string; world: World } | null = null;

export interface Crate {
  title: string;
  p: Proj;
  pr: Priority;
  due: number;
}
export const WD = 640;

export const HD = 900;

export const FW = WD >> 3;

export const FH = HD >> 3;

export const RELIEF = 12;

export interface Proj extends ArcadeProject {
  cx: number;
  cy: number;
}

export interface Isle {
  i: number;
  title: string;
  p: Proj | null;
  links: number[];
  orphan: boolean;
  charted: boolean;
  /** Landed on and walked all four steps this voyage. */
  explored: boolean;
  /** Note length, for expedition treasure. */
  words: number;
  biome: BiomeName;
  lift: number;
  r: number;
  x: number;
  y: number;
  harbour?: boolean;
  today?: boolean;
}

export function pack(r: number, g: number, b: number): number {
  return ((255 << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
}

export const u32 = (hex: string) => pack(...rgb(hex));

export function darken(hex: string, f: number): number {
  const [r, g, b] = rgb(hex);
  return pack((r * f) | 0, (g * f) | 0, (b * f) | 0);
}

export const FOG_SHADES = ["#303d63", "#38476f", "#44557e"].map(u32);

export const FOG_TEX: Uint32Array = (() => {
  const out = new Uint32Array(64 * 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n =
        (fbm(x / 16, y / 16, 8) * (64 - x) * (64 - y) +
          fbm((x - 64) / 16, y / 16, 8) * x * (64 - y) +
          fbm(x / 16, (y - 64) / 16, 8) * (64 - x) * y +
          fbm((x - 64) / 16, (y - 64) / 16, 8) * x * y) /
        4096;
      const q = n + (BAYER[(y & 3) * 4 + (x & 3)] - 0.5) * 0.08;
      out[y * 64 + x] = FOG_SHADES[q < 0.47 ? 0 : q < 0.56 ? 1 : 2];
    }
  }
  return out;
})();

// The open sea's darker swell patches. They don't depend on the workspace, so
// each pixel is worked out once per run (0 = not yet, 1 = calm, 2 = swell).
export const SWELL = new Uint8Array(WD * HD);

export const swellNoise = fbmSampler(4);

export function swellAt(x: number, y: number): boolean {
  const o = y * WD + x;
  if (!SWELL[o]) SWELL[o] = swellNoise.above(x * 0.02, y * 0.02, 0.55) ? 2 : 1;
  return SWELL[o] === 2;
}

/**
 * Works out a few more rows of the swell, so the arcade menu can do it a
 * slice per frame and Wayfinder opens without that wait. Stops once done.
 */
export function warmWayfinderSea(rows = 6): void {
  for (const end = Math.min(HD, swellRow + rows); swellRow < end; swellRow++) {
    for (let x = 0; x < WD; x++) swellAt(x, swellRow);
  }
}

export const clipTitle = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}.` : s);

export function buildWorld(projects: ArcadeProject[]) {
  const projs: Proj[] = projects.slice(0, 6).map((p, i, all) => {
    const a = (i / Math.max(1, all.length)) * Math.PI * 2 - Math.PI / 2;
    return { ...p, cx: WD / 2 + Math.cos(a) * 165, cy: HD / 2 + Math.sin(a) * 230 };
  });
  const notes: { n: ArcadeProject["notes"][number]; p: Proj }[] = [];
  const maxNotes = Math.max(0, ...projs.map((p) => p.notes.length));
  for (let k = 0; k < maxNotes && notes.length < 36; k++) {
    for (const p of projs) {
      if (k < p.notes.length && notes.length < 36) notes.push({ n: p.notes[k], p });
    }
  }
  const index = new Map(notes.map((x, i) => [x.n.id, i]));
  const linked = new Set<number>();
  const links = notes.map(({ n }, i) => {
    const out = n.links.map((id) => index.get(id)).filter((j): j is number => j !== undefined && j !== i);
    if (out.length) linked.add(i);
    out.forEach((j) => linked.add(j));
    return out;
  });

  const islands: Isle[] = notes.map(({ n, p }, i) => {
    const orphan = !linked.has(i);
    const a = hash2(i, 1, 3) * Math.PI * 2;
    const d = orphan ? 0 : 30 + hash2(i, 2, 3) * 30;
    return {
      i,
      title: n.title,
      p,
      links: links[i],
      orphan,
      charted: false,
      explored: false,
      words: n.words,
      biome: p.biome,
      lift: 0,
      r: Math.round(9 + Math.sqrt(Math.min(n.words, 2400)) * 0.42),
      x: orphan ? WD / 2 + Math.cos(a) * 280 : p.cx + Math.cos(a) * d,
      y: orphan ? HD / 2 + Math.sin(a) * 400 : p.cy + Math.sin(a) * d,
    };
  });
  const harbours: Isle[] = projs.map((p, k) => ({
    i: 100 + k,
    title: p.name,
    p,
    r: 15,
    x: p.cx,
    y: p.cy,
    harbour: true,
    biome: p.biome,
    links: [],
    charted: true,
    explored: true,
    words: 0,
    orphan: false,
    lift: 0,
  }));
  const today: Isle = {
    i: 200,
    title: "TODAY",
    p: null,
    r: 11,
    x: WD / 2,
    y: HD / 2,
    today: true,
    biome: "tundra",
    links: [],
    charted: true,
    explored: true,
    words: 0,
    orphan: false,
    lift: 0,
  };
  const all = [...islands, ...harbours, today];

  for (let it = 0; it < 260; it++) {
    for (const a of islands) {
      let fx = 0, fy = 0;
      for (const b of all) {
        if (a === b) continue;
        const dx = a.x - b.x, dy = a.y - b.y, min = a.r + b.r + 22;
        const d2 = dx * dx + dy * dy;
        if (d2 < min * min) {
          const d = Math.sqrt(d2) || 1;
          fx += (dx / d) * (min - d) * 0.5;
          fy += (dy / d) * (min - d) * 0.5;
        }
      }
      for (const j of a.links) {
        const b = islands[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        fx += (dx / d) * (d - 70) * 0.02;
        fy += (dy / d) * (d - 70) * 0.02;
      }
      if (a.orphan || !a.p) {
        const dx = a.x - WD / 2, dy = a.y - HD / 2, d = Math.hypot(dx, dy) || 1;
        fx += (dx / d) * 0.6;
        fy += (dy / d) * 0.6;
      } else {
        fx += (a.p.cx - a.x) * 0.01;
        fy += (a.p.cy - a.y) * 0.01;
      }
      a.x = clamp(a.x + fx, a.r + 20, WD - a.r - 20);
      a.y = clamp(a.y + fy, a.r + 30, HD - a.r - 30);
    }
  }

  const lanes: [Isle, Isle, "link" | "trunk"][] = [];
  islands.forEach((a) => a.links.forEach((j) => lanes.push([a, islands[j], "link"])));
  harbours.forEach((h) => lanes.push([h, today, "trunk"]));

  const E = new Float32Array(WD * HD);
  const NEAR = new Float32Array(WD * HD);
  const OWN = new Uint8Array(WD * HD).fill(255);
  all.forEach((is, k) => {
    const R = is.r * 1.9;
    const x0 = Math.max(0, (is.x - R) | 0);
    const x1 = Math.min(WD - 1, (is.x + R) | 0);
    const y0 = Math.max(0, (is.y - R) | 0);
    const y1 = Math.min(HD - 1, (is.y + R) | 0);
    const wobble = fbmSampler(is.i * 13 + 5);
    const maxWob = 1.35 * 1.7 * is.r;
    const maxWob2 = maxWob * maxWob;
    for (let y = y0; y <= y1; y++) {
      const dy = y - is.y, dy2 = dy * dy;
      const row = y * WD;
      for (let x = x0; x <= x1; x++) {
        const dx = x - is.x, d2 = dx * dx + dy2;
        if (d2 >= maxWob2) continue;
        const wob = 0.75 + wobble.at(x * 0.06, y * 0.06) * 0.6;
        const d = Math.sqrt(d2) / (is.r * wob), o = row + x, e = 1 - d * d;
        if (e > E[o]) {
          E[o] = e;
          OWN[o] = k;
        }
        const n = 1 - (d / 1.7) * (d / 1.7);
        if (n > NEAR[o]) {
          NEAR[o] = n;
          if (OWN[o] === 255) OWN[o] = k;
        }
      }
    }
  });

  const LANE = new Uint8Array(WD * HD);
  for (const [a, b, kind] of lanes) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, w = kind === "trunk" ? 4 : 3;
    for (let s = 0; s <= len; s++) {
      const cx = a.x + ((b.x - a.x) * s) / len, cy = a.y + ((b.y - a.y) * s) / len;
      for (let dy = -w; dy <= w; dy++) {
        for (let dx = -w; dx <= w; dx++) {
          if (dx * dx + dy * dy > w * w) continue;
          const x = (cx + dx) | 0, y = (cy + dy) | 0;
          if (x >= 0 && y >= 0 && x < WD && y < HD) LANE[y * WD + x] = s % 18 < 2 && dx === 0 && dy === 0 ? 2 : 1;
        }
      }
    }
  }

  const worldPixels = new Uint8Array(WD * HD * 4);
  const wbuf = new Uint32Array(worldPixels.buffer);
  const WATER = BIOMES.tropic.water.map(u32);
  const LANE_C = u32("#5fb6e8");
  const BUOY = u32("#fff2a0");
  const owner = (k: number) => all[k] ?? today;
  const landColour = (e: number, k: number, x: number, y: number) => {
    const bands = BIOMES[owner(k).biome].bands;
    const q = e + (BAYER[(y & 3) * 4 + (x & 3)] - 0.5) * 0.06;
    const b = q < 0.1 ? 0 : q < 0.34 ? 1 : q < 0.6 ? 2 : q < 0.82 ? 3 : 4;
    const o = y * WD + x, up = y > 0 && x > 0 ? E[o - WD - 1] : e, sl = e - up;
    const shade = sl > 0.012 ? 2 : sl < -0.012 ? 0 : 1;
    let c = bands[b][shade];
    if (b === 2 && hash2(x, y, 9) < 0.18) c = bands[b][0];
    return u32(c);
  };

  for (let y = 0; y < HD; y++) {
    for (let x = 0; x < WD; x++) {
      const o = y * WD + x, n = NEAR[o];
      let c = n > 0.75 ? WATER[3] : n > 0.35 ? WATER[2] : n > 0 ? WATER[1] : swellAt(x, y) ? WATER[1] : WATER[0];
      if (n > 0.55 && n < 0.62 && hash2(x, y, 3) < 0.5) c = WATER[4];
      if (LANE[o] && E[o] <= 0) c = LANE[o] === 2 ? BUOY : BAYER[(y & 3) * 4 + (x & 3)] < 0.6 ? LANE_C : WATER[3];
      wbuf[o] = c;
    }
  }

  for (let x = 0; x < WD; x++) {
    let yb = HD;
    for (let r = HD - 1; r >= 0; r--) {
      const o = r * WD + x, e = E[o];
      if (e <= 0) continue;
      const y = r - Math.round(e * RELIEF);
      if (y >= yb) continue;
      const top = Math.max(0, y);
      wbuf[top * WD + x] = landColour(e, OWN[o], x, r);
      const side = darken(BIOMES[owner(OWN[o]).biome].bands[Math.min(4, (e * 5) | 0)][0], 0.7);
      for (let yy = top + 1; yy < Math.min(yb, r + 1); yy++) wbuf[yy * WD + x] = side;
      yb = top;
    }
  }
  for (const is of all) is.lift = Math.round(Math.max(0, E[(is.y | 0) * WD + (is.x | 0)]) * RELIEF);

  const tasks = projs.flatMap((p) => p.tasks.map((t) => ({ t, p })));
  const crates: Crate[] = tasks
    .filter((x) => !x.t.overdue && x.t.dueScope !== "later")
    .sort((a, b) => {
      const aToday = a.t.dueScope === "untimed" ? 1 : 0;
      const bToday = b.t.dueScope === "untimed" ? 1 : 0;
      return aToday !== bToday ? aToday - bToday : a.t.dueMin - b.t.dueMin;
    })
    .slice(0, MAX_CRATES)
    .map(({ t, p }) => ({ title: t.title, p, pr: t.priority, due: t.dueMin }));
  const stormTasks = tasks.filter((x) => x.t.overdue).slice(0, MAX_STORMS);
  return { projs, islands, harbours, today, all, E, NEAR, LANE, worldPixels, crates, stormTasks };
}

export type World = ReturnType<typeof buildWorld>;

/**
 * `buildWorld`, reusing the last one while the workspace is unchanged (reopening
 * the game, or folding and unfolding the iPhone Duo, which starts a new game).
 * Islands get fresh copies because a voyage marks them explored and charted.
 */
export function worldFor(projects: ArcadeProject[]): World {
  const key = JSON.stringify(projects);
  if (lastWorld?.key !== key) lastWorld = { key, world: buildWorld(projects) };
  const w = lastWorld.world;
  const islands = w.islands.map((is) => ({ ...is }));
  const harbours = w.harbours.map((h) => ({ ...h }));
  const today = { ...w.today };
  return { ...w, islands, harbours, today, all: [...islands, ...harbours, today] };
}
