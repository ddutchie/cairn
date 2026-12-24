/**
 * What a realm built of rooms needs from its art: colours, a mesh for each
 * mark, what hangs on its walls, its gates and pools, and its keeper.
 * `stage-realm.ts` draws all of it the same way for every realm.
 */
import type { LowPoly } from "../../../pixel/lowpoly";
import { LowPoly as Builder } from "../../../pixel/lowpoly";
import type { Cam3D, Mesh3D, RigPointLight } from "../../../pixel/raster3d";
import { mulberry32 } from "../../../pixel/terrain";
import { CAVE_TILE } from "../../cave";
import type { StageMark } from "../../stage-plan";
import type { Enemy } from "../../sim";
import type { RoomRealm } from "../../systems/realm-rooms";
import type { FrameCtx } from "../frame";
import { buildNoLod } from "../stage";

type RGB = readonly [number, number, number];

/** How a mark looks right now. */
export interface PropLook {
  mesh: Mesh3D;
  /** Off the mark, in world units. */
  dx?: number; dy?: number; dz?: number;
  yaw?: number;
  scale?: number;
  tint?: number;
  /** 0 to 255: burns with its own light. */
  glow?: number;
  light?: { z: number; dy?: number; rgb: RGB; power: number; range: number };
  flame?: { z: number; dy?: number; size: number };
}

export interface RealmKit<R extends RoomRealm = RoomRealm> {
  accent: string;
  /** Fog, and the sky's top. */
  fog: RGB;
  fogEnd?: number;
  ambient: RGB;
  ground: RGB;
  sun: RGB;
  /** The burst of a small thing breaking. */
  spark: { color: string; flash: [number, number, number] };
  prop: (realm: R, char: string, at: StageMark, i: number, t: number) => PropLook | null;
  /** Marks that lie flat and need no lights: drawn first, under everything. */
  flat?: string;
  /** Stands against walls that face the camera, one every few tiles, by room. */
  walls?: (room: number) => readonly Mesh3D[];
  /** Small things along the foot of the walls. */
  litter?: (room: number) => readonly Mesh3D[];
  gate: { frame: Mesh3D; bars: Mesh3D; /** The bars' own width, scaled to the gap. */ width: number };
  sideGate?: { frame: Mesh3D; bars: Mesh3D };
  bridge?: Mesh3D;
  /** Marks that hold a pool (default `~` and `=`). */
  poolChars?: string;
  /** A pool's colour, how much it glows and how high it stands over its tile. Null draws nothing. */
  pool: (realm: R, room: number, t: number, char: string, at: StageMark) => { rgb: RGB; glow: number; z?: number; /** It lies still: no swell, no rafts. */ still?: boolean; /** Water or ice, lit and mirroring; without it, a flat glow. */ surface?: "water" | "ice" } | null;
  /** What lies round the rooms, far below. */
  sea?: { rgb: RGB; glow: number; z: number };
  /** The lantern's bar, where it holds something other than ember. */
  gauge?: { label: string; color: (k: number) => string };
  keeper?: { mesh: Mesh3D; light: RGB };
  /** Everything only this realm has, on the ground and over it. */
  ground2?: (f: FrameCtx, cam: Cam3D, realm: R) => void;
  /** Draw a foe its own way, instead of on its rig: true if it did. */
  foe?: (f: FrameCtx, cam: Cam3D, realm: R, e: Enemy) => boolean;
  extra?: (f: FrameCtx, cam: Cam3D, realm: R, lights: RigPointLight[]) => void;
  lights?: (realm: R, t: number) => RigPointLight[];
  /** Its meshes by name, for the model viewer. */
  gallery: Record<string, () => Mesh3D>;
  /** What the bar under the health says besides the ember. */
  status?: (realm: R) => { text: string; color: string } | null;
}

/** Build a mesh once, the first time it is asked for. */
export function mesh(seed: number, build: (m: LowPoly) => void): () => Mesh3D {
  let made: Mesh3D | null = null;
  return () => {
    if (made) return made;
    const m = new Builder(mulberry32(seed), true);
    build(m);
    return made = buildNoLod(m);
  };
}

/** One tile of a pool's surface, `hue` as 0xRGB; `drawPools` tints it, so a few hues cover every pool. */
const poolTiles = new Map<number, Mesh3D>();
export function poolTile(hue: number, ice: boolean): Mesh3D {
  const key = ice ? hue | 0x1000 : hue;
  let made = poolTiles.get(key);
  if (!made) {
    const m = new Builder(mulberry32(1), true), c = "#" + hue.toString(16).padStart(3, "0").replace(/./g, "$&$&"), style = { c, vary: 0, finish: ice ? "ice" as const : undefined }, h = CAVE_TILE / 2;
    m.tri([-h, -h, 0], [h, -h, 0], [h, h, 0], style, [0, 0, -1]);
    m.tri([-h, -h, 0], [h, h, 0], [-h, h, 0], style, [0, 0, -1]);
    poolTiles.set(key, made = buildNoLod(m));
  }
  return made;
}

/** A filled disc on the floor, for a warning or a hot spot. */
export function floorDisc(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, r: number, [cr, cg, cb]: RGB, glow: number, stipple = true): void {
  const lights = fb.lights, was = fb.glowPaint;
  fb.setLights(null);
  fb.stipple = stipple;
  fb.glowPaint = glow;
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
    fb.drawTri(cam, x, y, z, x + Math.cos(a) * r, y + Math.sin(a) * r, z, x + Math.cos(b) * r, y + Math.sin(b) * r, z, cr, cg, cb, false);
  }
  fb.stipple = false;
  fb.glowPaint = was;
  fb.setLights(lights);
}

/** A flat strip of floor, by its half extents. */
export function floorRect(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, hx: number, hy: number, [r, g, b]: RGB, glow: number, stipple: boolean): void {
  const lights = fb.lights, was = fb.glowPaint;
  fb.setLights(null);
  fb.stipple = stipple;
  fb.glowPaint = glow;
  // Cut into short pieces, so a long one never vanishes when one end passes behind the camera.
  const nx = Math.max(1, Math.ceil(hx / 30)), ny = Math.max(1, Math.ceil(hy / 30));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x0 = x - hx + (2 * hx * i) / nx, x1 = x - hx + (2 * hx * (i + 1)) / nx;
    const y0 = y - hy + (2 * hy * j) / ny, y1 = y - hy + (2 * hy * (j + 1)) / ny;
    fb.drawTri(cam, x0, y0, z, x1, y0, z, x1, y1, z, r, g, b, false);
    fb.drawTri(cam, x0, y0, z, x1, y1, z, x0, y1, z, r, g, b, false);
  }
  fb.stipple = false;
  fb.glowPaint = was;
  fb.setLights(lights);
}

/** A ring on the floor. */
export function floorRing(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, r: number, width: number, [cr, cg, cb]: RGB, glow: number): void {
  const lights = fb.lights, was = fb.glowPaint;
  fb.setLights(null);
  fb.glowPaint = glow;
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
    const ax = Math.cos(a), ay = Math.sin(a), bx = Math.cos(b), by = Math.sin(b), q = r - width;
    fb.drawTri(cam, x + ax * q, y + ay * q, z, x + ax * r, y + ay * r, z, x + bx * r, y + by * r, z, cr, cg, cb, false);
    fb.drawTri(cam, x + ax * q, y + ay * q, z, x + bx * r, y + by * r, z, x + bx * q, y + by * q, z, cr, cg, cb, false);
  }
  fb.glowPaint = was;
  fb.setLights(lights);
}
