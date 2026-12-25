/**
 * The surface's seeded shape: what generation decides (hills, river, biome
 * centres, bridges and roads) and the questions asked of it. Nothing here knows
 * about the cavern; the sim layers that on top.
 */
import { clamp } from "../../pixel/kinds";
import { fbmSampler, type FbmSampler } from "../../pixel/terrain";
import { bridgeBounds, bridgeRailHit, type BridgeSpec } from "../bridge-collision";
import { WORLD_SCALE as WS } from "../ground";
import type { TerrainZone } from "../sim";

/** The last world's noise, kept outside `Terrain` so a terrain can still be sent to the worker. */
let noiseSalt = NaN, noiseSampler: FbmSampler;
function groundNoise(salt: number): FbmSampler {
  if (salt !== noiseSalt) {
    noiseSalt = salt;
    noiseSampler = fbmSampler(salt);
  }
  return noiseSampler;
}

export class Terrain {
  // From seed bits, set in the constructor.
  readonly terrainSalt: number;
  readonly terrainOffX: number;
  readonly terrainOffY: number;
  readonly terrainRelief: number;
  readonly campHills: { x: number; y: number; radius: number; height: number }[];
  // Filled by the generation steps.
  bridges: BridgeSpec[] = [];
  roads: [number, number, number, number][] = [];
  riverSide: 1 | -1 = 1;
  riverBaseY = 165;
  riverSlope = 0;
  riverPhase1 = 0;
  riverPhase2 = 0;
  riverAmp1 = 46;
  riverAmp2 = 20;
  biomeQuadrants: Record<"cavern" | "crags" | "ruins" | "hollow", "NW" | "NE" | "SW" | "SE"> = {
    cavern: "NW",
    crags: "NE",
    ruins: "SW",
    hollow: "SE",
  };
  zoneCenters: Record<"cavern" | "crags" | "ruins" | "hollow", { x: number; y: number }> = {
    cavern: { x: -210, y: 310 },
    crags: { x: 225, y: 315 },
    ruins: { x: -215, y: -195 },
    hollow: { x: 210, y: -185 },
  };

  /** Fills what comes straight from seed bits, drawing nothing; generation fills the rest. */
  constructor(seed: number) {
    // Deterministic without perturbing the tree/camp rand stream.
    this.terrainSalt = (((seed ^ 0x5bd1e995) >>> 0) % 4096) + 3;
    this.terrainOffX = 900 + ((seed >>> 4) % 900);
    this.terrainOffY = 900 + ((seed >>> 13) % 900);
    this.terrainRelief = 32 + ((seed >>> 20) % 15);
    const hillAngle = this.terrainSalt * 2.39996;
    this.campHills = [
      { angle: hillAngle, reach: 153, radius: 100, height: 20 },
      { angle: hillAngle + 2.35, reach: 226, radius: 152, height: 32 },
      { angle: hillAngle + 4.4, reach: 171, radius: 112, height: 23 },
    ].map(({ angle, reach, radius, height }) => ({
      x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, radius, height,
    }));
  }

  /** Seeded river centerline Y as a function of X. */
  riverCenterY(x: number): number {
    return (
      this.riverBaseY +
      x * this.riverSlope +
      Math.sin((x * 0.0085) / WS + this.riverPhase1) * this.riverAmp1 +
      Math.cos((x * 0.004) / WS + this.riverPhase2) * this.riverAmp2
    );
  }

  /** Half-width of the river channel. */
  riverHalfWidth(x: number): number {
    return 26 + Math.sin(x * 0.015 + 1.2 + this.riverPhase2) * 4;
  }

  /**
   * Distinct terrain zones around the forest:
   * `clearing` at center, plus the 4 seeded Wanderer biome quadrants (`cavern`, `crags`, `ruins`, `hollow`).
   */
  zoneAt(x: number, y: number): TerrainZone {
    if (x * x + y * y < 74 * 74) return "clearing";
    const z = this.zoneCenters;
    const r125 = 125 * WS, r125_2 = r125 * r125;
    let dx = x - z.cavern.x, dy = y - z.cavern.y;
    if (dx * dx + dy * dy < r125_2) return "cavern";
    dx = x - z.crags.x; dy = y - z.crags.y;
    if (dx * dx + dy * dy < r125_2) return "crags";
    const r115 = 115 * WS, r115_2 = r115 * r115;
    dx = x - z.ruins.x; dy = y - z.ruins.y;
    if (dx * dx + dy * dy < r115_2) return "ruins";
    dx = x - z.hollow.x; dy = y - z.hollow.y;
    if (dx * dx + dy * dy < r115_2) return "hollow";
    return "woods";
  }

  /** Point on any arched wooden bridge, returning deck height above ground if on a bridge. */
  bridgeDeckAt(x: number, y: number): { onBridge: boolean; z: number; bridge?: BridgeSpec } {
    for (const b of this.bridges) {
      const dx = x - b.x, dy = y - b.y, far = b.halfW + b.halfLen;
      if (dx > far || dx < -far || dy > far || dy < -far) continue;
      const c = Math.cos(-b.yaw), s = Math.sin(-b.yaw);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const { halfW, halfLen } = bridgeBounds(b);
      if (Math.abs(lx) <= halfW && Math.abs(ly) <= halfLen) {
        const u = clamp(ly / b.halfLen, -1, 1);
        const arch = Math.max(0, 1 - u * u) * b.archH;
        return { onBridge: true, z: 2.5 + arch, bridge: b };
      }
    }
    return { onBridge: false, z: 0 };
  }

  /** True if (x, y) is in the surface river channel and NOT on a bridge. */
  waterAt(x: number, y: number): boolean {
    const ry = this.riverCenterY(x);
    const hw = this.riverHalfWidth(x);
    if (Math.abs(y - ry) > hw) return false;
    return !this.bridgeDeckAt(x, y).onBridge;
  }

  /** A swept step hits either rail even when both endpoints sit outside the deck. */
  crossesBridgeRail(px: number, py: number, nx: number, ny: number): boolean {
    return this.bridges.some(b => bridgeRailHit(b, px, py, nx, ny));
  }

  /** True if (x, y) is along one of the dirt paths connecting the camp, bridges, and NPC fires. */
  isDirtPath(x: number, y: number): boolean {
    const r = Math.hypot(x, y);
    if (r < 52) return true;
    for (const [ax, ay, bx, by] of this.roads) {
      const sx = bx - ax, sy = by - ay;
      const l2 = sx * sx + sy * sy || 1;
      const u = clamp(((x - ax) * sx + (y - ay) * sy) / l2, 0, 1);
      const px = ax + sx * u;
      const py = ay + sy * u;
      if (Math.hypot(x - px, y - py) < 20) return true;
    }
    return false;
  }

  /** Terrain elevation in world units (+Z up), shaped by zone (sunken cavern/hollow, raised crag plateau). */
  groundHeight(x: number, y: number, noise?: FbmSampler): number {
    const ry = this.riverCenterY(x);
    const rd = Math.abs(y - ry);
    const hw = this.riverHalfWidth(x);
    if (rd < hw) {
      const t = rd / hw;
      return -7 + t * t * 5;
    }
    const r = Math.hypot(x, y);
    const clearingFlat = clamp((r - 70) / 50, 0, 1);
    const nx = (x + this.terrainOffX) * 0.0045;
    const ny = (y + this.terrainOffY) * 0.0045;
    const n = (noise ?? groundNoise(this.terrainSalt)).at(nx, ny);
    let h = (2.5 + Math.max(0, n - 0.42) * this.terrainRelief) * clearingFlat;

    if (r < 410) {
      const bankBlend = clamp((rd - hw - 12) / 50, 0, 1);
      for (const hill of this.campHills) {
        const dx = x - hill.x, dy = y - hill.y;
        const slope = Math.max(0, 1 - (dx * dx + dy * dy) / (hill.radius * hill.radius));
        h += hill.height * slope * slope * bankBlend * clearingFlat;
      }
    }

    const zc = this.zoneCenters;
    const dCav = Math.hypot(x - zc.cavern.x, y - zc.cavern.y);
    if (dCav < 130 * WS) {
      if (dCav < 70 * WS) h = 1.5;
      else if (dCav < 105 * WS && (y - zc.cavern.y) * Math.sign(zc.cavern.y || 1) > 0) {
        h += 16 * (1 - Math.abs(dCav - 88 * WS) / (20 * WS));
      }
    }

    const dCrag = Math.hypot(x - zc.crags.x, y - zc.crags.y);
    if (dCrag < 120 * WS) {
      const k = clamp(1 - dCrag / (120 * WS), 0, 1);
      h += Math.round(k * 3) * 4.5;
    }

    const dHol = Math.hypot(x - zc.hollow.x, y - zc.hollow.y);
    if (dHol < 105 * WS) {
      const k = clamp(1 - dHol / (105 * WS), 0, 1);
      h = Math.max(0.5, h - k * 7);
    }

    // Organic perimeter mountain ridge framing the valley edges without choking the river gorge
    const edgeWave =
      (Math.sin((x + y) * 0.0085 + this.terrainSalt) + Math.cos((x - y) * 0.0115 + this.terrainSalt * 0.7)) * 28;
    const edge = Math.max(Math.abs(x), Math.abs(y)) + edgeWave;
    if (edge > 820) {
      const u = clamp((edge - 820) / 180, 0, 1);
      const riverAtten = clamp((rd - hw) / 48, 0, 1);
      h += u * u * (3 - 2 * u) * 18 * riverAtten;
      // Beyond the playable rim, keep climbing into alpine peaks that frame the horizon seamlessly
      if (edge > 980) {
        const outU = clamp((edge - 980) / 280, 0, 1);
        const peak = 0.55 + 0.45 * Math.sin(x * 0.013 + y * 0.011 + this.terrainSalt);
        h += outU * outU * (3 - 2 * outU) * (34 + peak * 28) * riverAtten;
      }
    }

    return h;
  }

  /** Reuse noise lattice cells when sampling the ground in scan order. */
  createGroundSampler(): (x: number, y: number) => number {
    const noise = fbmSampler(this.terrainSalt);
    return (x, y) => this.groundHeight(x, y, noise);
  }
}
