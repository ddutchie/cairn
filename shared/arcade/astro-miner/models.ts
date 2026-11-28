/**
 * Astro Miner 3D models & pixel-art Orbital Comms portraits.
 *
 * Pure TypeScript (no DOM/Node/RN). Builds:
 * - 6 crystal tiers (carbon -> warp gold) mapped from Cairn priorities
 * - Stacked voxel Mining Skiff (also used on the cartridge thumbnail) & Pirate Drone
 * - 4 seeded faceted LowPoly asteroids + per-tier crystal vein clusters
 * - Spinning shard crystal & orbital relay Sector Beacon
 * - 4 animated 16x16 pixel-art RPG comms portraits (`nova`, `unit7`, `vex`, `kai`)
 */

import type { Priority } from "../../types/domain";
import { LowPoly } from "../pixel/lowpoly";
import { makeModel, put, type Model } from "../pixel/models";
import { meshFromModel, type Mesh3D } from "../pixel/raster3d";
import { mulberry32, rgb } from "../pixel/terrain";

export type CrystalTier = "carbon" | "emerald" | "sapphire" | "ruby" | "amethyst" | "gold";

export interface CrystalSpec {
  id: CrystalTier;
  label: string;
  color: string;
  rgb: readonly [number, number, number];
  value: number;
  warpBoost: number;
}

export const CRYSTAL_ORDER: readonly CrystalTier[] = ["carbon", "emerald", "sapphire", "ruby", "amethyst", "gold"];

export const CRYSTAL_TIERS: Record<CrystalTier, CrystalSpec> = {
  carbon: { id: "carbon", label: "CARBON", color: "#9eb4cc", rgb: [158, 180, 204], value: 10, warpBoost: 8 },
  emerald: { id: "emerald", label: "EMERALD", color: "#3ef28c", rgb: [62, 242, 140], value: 25, warpBoost: 16 },
  sapphire: { id: "sapphire", label: "SAPPHIRE", color: "#42b8ff", rgb: [66, 184, 255], value: 45, warpBoost: 22 },
  ruby: { id: "ruby", label: "RUBY", color: "#ff4f5e", rgb: [255, 79, 94], value: 75, warpBoost: 28 },
  amethyst: { id: "amethyst", label: "AMETHYST", color: "#c66bff", rgb: [198, 107, 255], value: 110, warpBoost: 35 },
  gold: { id: "gold", label: "WARP GOLD", color: "#ffd84d", rgb: [255, 216, 77], value: 160, warpBoost: 45 },
};

export function tierForPriority(p: Priority): CrystalTier {
  if (p === "urgent") return "amethyst";
  if (p === "high") return "ruby";
  if (p === "medium") return "sapphire";
  return "emerald";
}

/**
 * Player Mining Skiff (+Y forward axis, twin mining prongs at front, ion thrusters at rear).
 * Also shared cleanly with `menu-render.ts` for the Astro Miner cartridge card.
 */
export const PLAYER_SHIP_MODEL: Model = makeModel(
  13,
  15,
  7,
  (x, y, z) => {
    const dx = Math.abs(x - 6);
    // Forward twin mining prongs + emitter tips
    if (y >= 11) {
      if (dx === 2 && z >= 2 && z <= 3) return y === 14 ? "#42e3d0" : "#8fa4c4";
      if (y === 11 && dx <= 1 && z >= 2 && z <= 3) return "#dce6f5";
      return null;
    }
    // Glowing rear engine nozzles
    if (y === 0) {
      if ((dx === 3 || dx === 4) && z >= 1 && z <= 3) return "#42f0ff";
      if (dx <= 1 && z === 2) return "#ffae42";
      return null;
    }
    // Side engine nacelles & stub wings
    if (dx === 5 && y >= 2 && y <= 6 && z === 2) return y === 6 ? "#ff9e44" : "#5a6c8a";
    if ((dx === 3 || dx === 4) && y >= 1 && y <= 7 && z >= 1 && z <= 3) {
      if (y === 1 && z === 2) return "#7df5ff";
      if (dx === 4 && z === 3) return "#ff9e44";
      return "#465570";
    }
    // Central fuselage & cockpit canopy
    if (y >= 2 && y <= 10 && dx <= 2) {
      if (z === 0 || z === 1) return dx <= 2 ? "#4a5872" : null;
      if (z === 2 || z === 3) {
        if (dx === 0 && y >= 7 && y <= 9 && z === 3) return "#42e3d0";
        if (dx === 2 && y === 5) return "#e8a848";
        return "#d8e4f5";
      }
      if (z === 4 && dx <= 1 && y >= 4 && y <= 8) {
        return y >= 6 ? "#66f2ff" : "#b8cae0";
      }
      if (z === 5 && dx === 0 && y >= 5 && y <= 7) return "#99f7ff";
    }
    return null;
  },
  { outline: "soft", shading: "lit", emissive: new Set(["#42e3d0", "#42f0ff", "#66f2ff", "#99f7ff", "#7df5ff", "#ffae42"]) },
);

/** Pirate Raider Drone (+Y forward axis, swept dark wings & crimson cyclops visor). */
export const PIRATE_DRONE_MODEL: Model = makeModel(
  11,
  11,
  6,
  (x, y, z) => {
    const dx = Math.abs(x - 5);
    // Nose fangs
    if (y >= 8) {
      if (dx === 2 && z === 2) return y === 10 ? "#ff5a67" : "#444c63";
      return null;
    }
    // Swept wings
    if (z === 2 && y >= 2 && y <= 6 && dx === 4) return y <= 3 ? "#ff4252" : "#343b4f";
    if (z === 2 && y >= 3 && y <= 7 && dx === 3) return "#444c63";
    // Central hull & glowing crimson eye
    if (dx <= 2 && y >= 1 && y <= 7 && z >= 1 && z <= 4) {
      if (z === 1) return dx <= 1 ? "#242a38" : null;
      if (y === 7 && dx <= 1 && z === 3) return "#ff4252";
      if (y === 1 && dx <= 1 && z === 2) return "#ff8542";
      if (z === 4 && dx <= 1 && y >= 3 && y <= 5) return "#ff5a67";
      return dx === 2 ? "#7a2e3e" : "#3a4156";
    }
    return null;
  },
  { outline: "soft", shading: "lit", emissive: new Set(["#ff4252", "#ff5a67", "#ff8542"]) },
);

let shipMeshCache: Mesh3D | null = null;
export function getShipMesh(): Mesh3D {
  if (!shipMeshCache) shipMeshCache = meshFromModel(PLAYER_SHIP_MODEL, 1.05, 1.05, true);
  return shipMeshCache;
}

let droneMeshCache: Mesh3D | null = null;
export function getDroneMesh(): Mesh3D {
  if (!droneMeshCache) droneMeshCache = meshFromModel(PIRATE_DRONE_MODEL, 1.05, 1.05, true);
  return droneMeshCache;
}

export interface AsteroidMeshSet {
  rock: Mesh3D;
  crystals: Record<CrystalTier, Mesh3D>;
}

const asteroidCache = new Map<number, AsteroidMeshSet>();
const shardCache = new Map<CrystalTier, Mesh3D>();
const planetCache = new Map<string, { body: Mesh3D; ring: Mesh3D | null }>();
let beaconCache: Mesh3D | null = null;

function toHex(c: readonly [number, number, number]): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

/** Cached 3D faceted planet sphere + optional tilted planetary ring for GPU cosmic vistas. */
export function getPlanetMesh(
  sysIdx: number,
  bodyRgb: readonly [number, number, number],
  bandRgb: readonly [number, number, number],
  hasRing: boolean,
): { body: Mesh3D; ring: Mesh3D | null } {
  const key = `${sysIdx}:${bodyRgb.join(",")}:${bandRgb.join(",")}:${hasRing ? 1 : 0}`;
  const hit = planetCache.get(key);
  if (hit) return hit;

  const lp = new LowPoly(mulberry32(701 + sysIdx * 131), true);
  const bodyHex = toHex(bodyRgb);
  const bandHex = toHex(bandRgb);
  lp.blob(0, 0, 0, 38, 38, 36, { c: bodyHex, top: bandHex, topAt: 0.25, vary: 0.1 }, 1, 0.04);
  // Equatorial cloud/continent band
  lp.column(0, 0, -6, 39.2, 39.2, 12, 14, { c: bandHex, vary: 0.08 }, { cap: false });
  const body = lp.build();
  body.lod = undefined;

  let ring: Mesh3D | null = null;
  if (hasRing) {
    const rlp = new LowPoly(mulberry32(911 + sysIdx * 73), true);
    const segs = 18;
    const rIn = 52;
    const rOut = 74;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const am = (a0 + a1) * 0.5;
      const rm = (rIn + rOut) * 0.5;
      const arcLen = ((Math.PI * 2) / segs) * rm * 1.05;
      const tiltZ = Math.sin(am) * 11;
      rlp.box(
        Math.cos(am) * rm,
        Math.sin(am) * rm,
        tiltZ,
        rOut - rIn,
        arcLen,
        1.6,
        { c: i % 2 === 0 ? bandHex : bodyHex, vary: 0.06 },
        am,
      );
    }
    ring = rlp.build();
    ring.lod = undefined;
  }

  const out = { body, ring };
  planetCache.set(key, out);
  return out;
}

/** Cached faceted LowPoly asteroid rock + per-tier glowing crystal spires for `variant` (`0..3`). */
export function getAsteroidMeshes(variant: number): AsteroidMeshSet {
  const v = ((variant | 0) % 4 + 4) % 4;
  const hit = asteroidCache.get(v);
  if (hit) return hit;

  const seed = 410 + v * 97;
  const rockLp = new LowPoly(mulberry32(seed), true);
  const rx = 12.5 + (v % 2) * 1.8;
  const ry = 11.2 + ((v + 1) % 2) * 1.8;
  const rz = 9.8 + (v % 3) * 0.9;
  rockLp.blob(0, 0, 0, rx, ry, rz, { c: "#505a72", top: "#6f7c98", topAt: 0.45, vary: 0.14 }, 1, 0.27);
  // Secondary shoulder lobe for silhouette variety
  const lx = (v % 2 === 0 ? 1 : -1) * 5.2;
  const ly = (v < 2 ? -1 : 1) * 4.5;
  rockLp.blob(lx, ly, -1.5, 6.2, 5.4, 4.8, { c: "#434c62", top: "#606c86", topAt: 0.45, vary: 0.12 }, 0, 0.22);
  const rock = rockLp.build();

  const crystals = {} as Record<CrystalTier, Mesh3D>;
  for (const tier of CRYSTAL_ORDER) {
    const col = CRYSTAL_TIERS[tier].color;
    const clp = new LowPoly(mulberry32(seed + 17), true);
    const spireCoords: [number, number, number, number, number, [number, number]][] = [
      [0, 0, rz * 0.45, 3.2, 11.5, [1.5, -1.0]],
      [-4.8, 3.2, rz * 0.25, 2.4, 8.8, [-3.0, 2.2]],
      [4.5, -3.5, rz * 0.22, 2.2, 8.0, [2.8, -2.5]],
      [-2.2, -4.4, rz * 0.18, 1.9, 6.6, [-1.5, -2.5]],
    ];
    for (let i = 0; i < spireCoords.length; i++) {
      const [cx, cy, cz, r0, h, lean] = spireCoords[i]!;
      clp.column(cx, cy, cz, r0, 0.01, h, i === 0 ? 5 : 4, { c: col, vary: 0.12 }, { lean, spin: i * 1.1 + v * 0.7, cap: false });
    }
    const cMesh = clp.build();
    cMesh.lod = undefined;
    crystals[tier] = cMesh;
  }

  const set = { rock, crystals };
  asteroidCache.set(v, set);
  return set;
}

/** Tiny spinning bipyramid crystal pickup for `tier`. */
export function getShardMesh(tier: CrystalTier): Mesh3D {
  const hit = shardCache.get(tier);
  if (hit) return hit;
  const lp = new LowPoly(mulberry32(88), true);
  lp.blob(0, 0, 0, 3.4, 3.4, 5.4, { c: CRYSTAL_TIERS[tier].color, vary: 0.1 }, 0, 0.06);
  const m = lp.build();
  m.lod = undefined;
  shardCache.set(tier, m);
  return m;
}

/** Sector Relay Beacon at belt center (0, 0, 0): orbital dock + repair station. */
export function getBeaconMesh(): Mesh3D {
  if (beaconCache) return beaconCache;
  const lp = new LowPoly(mulberry32(313), true);
  // Base ring pad
  lp.column(0, 0, -4, 15, 13, 3.5, 8, { c: "#3a4664", top: "#53638a", vary: 0.08 });
  // Central reactor core
  lp.column(0, 0, -0.5, 6.2, 4.8, 13, 6, { c: "#6b7da3", top: "#9fb4dc", vary: 0.08 });
  // Glowing cyan beacon crystal core
  lp.column(0, 0, 12.5, 3.8, 0.01, 10, 6, { c: "#42e3d0", vary: 0.06 }, { cap: false });
  // 4 radial solar/docking pylons
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const px = Math.cos(a) * 14;
    const py = Math.sin(a) * 14;
    lp.seg([Math.cos(a) * 4, Math.sin(a) * 4, 4], [px, py, 7.5], 1.1, 0.85, 4, { c: "#7f92b8", vary: 0.06 });
    lp.box(px, py, 7, 5.2, 5.2, 2.2, { c: "#2b598a", top: "#42b8ff", vary: 0.05 }, a);
  }
  beaconCache = lp.build();
  beaconCache.lod = undefined;
  return beaconCache;
}

// ---------------------------------------------------------------------------
// Orbital Comms Pixel-Art RPG Portraits (16x16 RGBA frames, cached)
// ---------------------------------------------------------------------------

export type CommsSpeaker = "nova" | "unit7" | "vex" | "kai";

export interface SpeakerMeta {
  id: CommsSpeaker;
  name: string;
  role: string;
  accent: string;
}

export const SPEAKERS: Record<CommsSpeaker, SpeakerMeta> = {
  nova: { id: "nova", name: "NOVA", role: "DISPATCH", accent: "#42e3d0" },
  unit7: { id: "unit7", name: "UNIT-7", role: "SHIP AI", accent: "#72aef8" },
  vex: { id: "vex", name: "VEX", role: "BROKER", accent: "#ffd84d" },
  kai: { id: "kai", name: "KAI", role: "RAIDER", accent: "#ff5a67" },
};

const PORTRAIT_GRIDS: Record<CommsSpeaker, { base: string[]; talk: string[]; blink: string[]; pal: Record<string, string> }> = {
  nova: {
    base: [
      "......hhhh......",
      "....hhhhhhhh....",
      "...hhhhhhhhhh...",
      "...hhsshhsssh...",
      "..vvhssssssssv..",
      "..vhswbhsswbhv..",
      "..vhsssssssssh..",
      "...hsssssssssh..",
      "...hhssmmsssh...",
      "....hsssssssh...",
      ".....hsssssh....",
      "...oooccccooo...",
      "..ooooddddoooo..",
      ".ooooowwwwooooo.",
      ".oooooddddooooo.",
      "................",
    ],
    talk: [
      "......hhhh......",
      "....hhhhhhhh....",
      "...hhhhhhhhhh...",
      "...hhsshhsssh...",
      "..vvhssssssssv..",
      "..vhswbhsswbhv..",
      "..vhsssssssssh..",
      "...hsssssssssh..",
      "...hhssnttssh...",
      "....hsssssssh...",
      ".....hsssssh....",
      "...oooccccooo...",
      "..ooooddddoooo..",
      ".ooooowwwwooooo.",
      ".oooooddddooooo.",
      "................",
    ],
    blink: [
      "......hhhh......",
      "....hhhhhhhh....",
      "...hhhhhhhhhh...",
      "...hhsshhsssh...",
      "..vvhssssssssv..",
      "..vhshhhssshhv..",
      "..vhsssssssssh..",
      "...hsssssssssh..",
      "...hhssmmsssh...",
      "....hsssssssh...",
      ".....hsssssh....",
      "...oooccccooo...",
      "..ooooddddoooo..",
      ".ooooowwwwooooo.",
      ".oooooddddooooo.",
      "................",
    ],
    pal: {
      h: "#261a30",
      s: "#f2ba96",
      e: "#24b8b0",
      b: "#142a3d",
      m: "#c96a60",
      t: "#8c333a",
      n: "#d99272",
      v: "#42e3d0",
      o: "#e07b39",
      c: "#273754",
      d: "#42e3d0",
      w: "#f0f4ff",
    },
  },
  unit7: {
    base: [
      ".......aa.......",
      ".......aa.......",
      "....bbbbbbbb....",
      "...bbbbbbbbbb...",
      "...bccccccccb...",
      "...bceecccecb...",
      "...bceecccecb...",
      "...bccccccccb...",
      "...bcccmmcccb...",
      "...bccccccccb...",
      "....bbbbbbbb....",
      ".....dddddd.....",
      "..bbbbddddbbbb..",
      ".bbbbggggggbbbb.",
      ".bbbbddddddbbbb.",
      "................",
    ],
    talk: [
      ".......gg.......",
      ".......aa.......",
      "....bbbbbbbb....",
      "...bbbbbbbbbb...",
      "...bccccccccb...",
      "...bceecccecb...",
      "...bceecccecb...",
      "...bccccccccb...",
      "...bccggggccb...",
      "...bccccccccb...",
      "....bbbbbbbb....",
      ".....dddddd.....",
      "..bbbbddddbbbb..",
      ".bbbbggggggbbbb.",
      ".bbbbddddddbbbb.",
      "................",
    ],
    blink: [
      ".......aa.......",
      ".......aa.......",
      "....bbbbbbbb....",
      "...bbbbbbbbbb...",
      "...bccccccccb...",
      "...bcddcccddb...",
      "...bccccccccb...",
      "...bccccccccb...",
      "...bcccmmcccb...",
      "...bccccccccb...",
      "....bbbbbbbb....",
      ".....dddddd.....",
      "..bbbbddddbbbb..",
      ".bbbbggggggbbbb.",
      ".bbbbddddddbbbb.",
      "................",
    ],
    pal: {
      a: "#9ab4d8",
      b: "#506a94",
      c: "#151f33",
      e: "#42e3d0",
      m: "#2d5c78",
      d: "#3b4e70",
      g: "#72aef8",
    },
  },
  vex: {
    base: [
      "....rrrrrrrr....",
      "...rrggggggrr...",
      "...ryybyybryy...",
      "...rssssssssr...",
      "..ssseessssess..",
      "..ssssssssssss..",
      "..ssskkkkkksss..",
      "...sssmmmssss...",
      "....skssssks....",
      ".....kkkkkk.....",
      "..pppppbbppppp..",
      ".ppppbbbbbbpppp.",
      ".pppbbbbbbbbppp.",
      ".pppbbbbbbbbppp.",
      "................",
      "................",
    ],
    talk: [
      "....rrrrrrrr....",
      "...rrggggggrr...",
      "...ryybyybryy...",
      "...rssssssssr...",
      "..ssseessssess..",
      "..ssssssssssss..",
      "..ssskkkkkksss..",
      "...sssoooosss...",
      "....skssssks....",
      ".....kkkkkk.....",
      "..pppppbbppppp..",
      ".ppppbbbbbbpppp.",
      ".pppbbbbbbbbppp.",
      ".pppbbbbbbbbppp.",
      "................",
      "................",
    ],
    blink: [
      "....rrrrrrrr....",
      "...rrggggggrr...",
      "...ryybyybryy...",
      "...rssssssssr...",
      "..ssskksssskks..",
      "..ssssssssssss..",
      "..ssskkkkkksss..",
      "...sssmmmssss...",
      "....skssssks....",
      ".....kkkkkk.....",
      "..pppppbbppppp..",
      ".ppppbbbbbbpppp.",
      ".pppbbbbbbbbppp.",
      ".pppbbbbbbbbppp.",
      "................",
      "................",
    ],
    pal: {
      r: "#4d3528",
      g: "#ffd84d",
      y: "#a8742e",
      b: "#2a4e6b",
      s: "#e3a67c",
      e: "#1f2b3d",
      k: "#593b2a",
      m: "#f5e6d3",
      o: "#7a2c2c",
      p: "#9e3b42",
    },
  },
  kai: {
    base: [
      "..h.............",
      "..h..hhhhhh.....",
      "...hhhhhhhhhh...",
      "..hhhhhhhhhhhh..",
      "..hhccccccccch..",
      "..hcvvvvvvvvch..",
      "..hcveevvvvech..",
      "..hcvvvvvvvvch..",
      "..hhccccccccch..",
      "...hhccbbccch...",
      "....hhhhhhhh....",
      "..rrrrddddrrrr..",
      ".rrrrddvvddrrrr.",
      ".rrrrddddddrrrr.",
      "................",
      "................",
    ],
    talk: [
      "..v.............",
      "..h..hhhhhh.....",
      "...hhhhhhhhhh...",
      "..hhhhhhhhhhhh..",
      "..hhccccccccch..",
      "..hcvvvvvvvvch..",
      "..hcveevvvvech..",
      "..hcvvvvvvvvch..",
      "..hhccccccccch..",
      "...hhcvvvvcch...",
      "....hhhhhhhh....",
      "..rrrrddddrrrr..",
      ".rrrrddvvddrrrr.",
      ".rrrrddddddrrrr.",
      "................",
      "................",
    ],
    blink: [
      "..h.............",
      "..h..hhhhhh.....",
      "...hhhhhhhhhh...",
      "..hhhhhhhhhhhh..",
      "..hhccccccccch..",
      "..hcvvvvvvvvch..",
      "..hcvvvvvvvvch..",
      "..hcvvvvvvvvch..",
      "..hhccccccccch..",
      "...hhccbbccch...",
      "....hhhhhhhh....",
      "..rrrrddddrrrr..",
      ".rrrrddvvddrrrr.",
      ".rrrrddddddrrrr.",
      "................",
      "................",
    ],
    pal: {
      h: "#33394d",
      c: "#161a26",
      v: "#ff4252",
      e: "#fff2a0",
      b: "#505975",
      r: "#522533",
      d: "#272d3d",
    },
  },
};

const portraitCache = new Map<string, Uint8Array>();

/** 16x16 RGBA pixels for a speaker portrait with dark starry monitor backdrop and idle/talk/blink pose. */
export function buildPortraitRGBA(speaker: CommsSpeaker, state: "base" | "talk" | "blink"): Uint8Array {
  const key = `${speaker}:${state}`;
  const hit = portraitCache.get(key);
  if (hit) return hit;

  const def = PORTRAIT_GRIDS[speaker];
  const rows = def[state];
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    const row = rows[y] ?? "................";
    for (let x = 0; x < 16; x++) {
      const ch = row[x] ?? ".";
      const idx = (y * 16 + x) * 4;
      if (ch === ".") {
        // Dark starry comms monitor background
        const star = ((x * 7 + y * 13) % 29 === 0) ? 1 : 0;
        const bgR = star ? 74 : y > 10 ? 18 : 13;
        const bgG = star ? 104 : y > 10 ? 27 : 20;
        const bgB = star ? 148 : y > 10 ? 48 : 38;
        put(rgba, idx, bgR, bgG, bgB);
      } else {
        const hex = def.pal[ch] ?? "#ffffff";
        const [r, g, b] = rgb(hex);
        put(rgba, idx, r, g, b);
      }
    }
  }
  portraitCache.set(key, rgba);
  return rgba;
}
