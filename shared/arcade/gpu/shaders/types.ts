/**
 * Shared WebGL2 port types: camera/rig/post/spot uniforms, geometry
 * attributes, and the PortRenderer surface (implemented in renderer.ts).
 */

import type { AcousticProbe } from "../../pixel/acoustics";
import type { Framebuffer3D, PortTerrainBounds } from "../../pixel/raster3d";

export interface CamUniforms {
  eye: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  fwd: [number, number, number];
  focal: number; hw: number; hh: number; near: number; far: number;
}

/** Rig uniforms without fog (fog is per-frame global state). */
export interface RigUniforms {
  ambient: [number, number, number];
  ground: [number, number, number];
  sunDir: [number, number, number];
  sunCol: [number, number, number];
  hasFill: number;
  fillDir: [number, number, number];
  fillCol: [number, number, number];
  /** Up to 16: pos, colour, (intensity, 1/range, range²). */
  pts: Array<{
    pos: [number, number, number]; col: [number, number, number]; prm: [number, number, number];
    /** See `RigPointLight.shadow`, `shadowHole` and `shaft`. */
    shadow?: number; hole?: number; shaft?: number;
  }>;
}

/** Post-processing uniforms for the unified WebGL2 composite pass. */
export interface PortPostUniforms {
  /** True only when the presentation canvases preserve values above SDR white. */
  hdrOutput?: boolean;
  /** Pack the final extended sRGB frame into RGBA8 for the native test presenter. */
  packHdrOutput?: boolean;
  bloom: number;
  vignette: number;
  grain: number;
  /** Render pixels per shown pixel (Crisp over the 3D pixels scale): the grain's cell size. */
  grainCell?: number;
  seed: number;
  /** Isolated pipeline pass to show instead of the final composite (0 = final). */
  debug?: number;
  /** Quality tier: 0 = low (direct+shadows+bloom), 1 = balanced (+GTAO+SSR), 2 = high (+SSGI+volumetric+dense grass). */
  quality?: number;
  /** Multiplies the GI bounce light (default 1). */
  gi?: number;
  /** A wide, soft bloom halo on top of the tight one, 0 (off, the default) to about 1. */
  bloomWide?: number;
  /** Depth of field: the view distance kept sharp (world units). */
  dofDist?: number;
  /** Depth of field: how far in it is, 0 (off) to 1; only what lies beyond `dofDist` softens. */
  dofAmt?: number;
  /** Shore and contact foam on water (0 = off, the default; 1 = full). */
  foam?: number;
  /** Temporal anti-aliasing (shaders/taa.ts): jittered frames blended over time. */
  taa?: boolean;
}

/** Optional 3D volumetric spotlight cone (e.g. Tideglass rotating lighthouse beam). */
export interface PortSpotUniforms {
  pos: [number, number, number];
  dir: [number, number, number];
  cosHalf: number;
  range: number;
  col: [number, number, number];
}

/** Attributes the port vertex shader consumes (flat except aPos). */
export interface PortAttribs {
  pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array;
  preA: Float32Array; preB: Float32Array;
  mist: Float32Array; flags: Float32Array; emit: Float32Array;
  /** World motion per vertex since last frame (per-object motion vectors). */
  vel: Float32Array;
}

/** Sky pass inputs (from the recorded clearSky call + grade state). */
export interface PortSkyUniforms {
  top: [number, number, number];
  hor: [number, number, number];
  horFrac: number;
  dither: number;
  /** Cloud cover 0 (clear, default) to 1 (overcast); drawn by the enhanced sky and seen in reflections. */
  clouds?: number;
  /** Rainbow strength 0..1, opposite the sun (enhanced sky only). */
  rainbow?: number;
}

export interface PortBillboard {
  x: number; y: number; z: number;
  rx: number; ry: number;
  r: number; g: number; b: number; a: number;
  glow: number;
}

export interface PortMistUniforms {
  amount: number;
  top: number;
  depth: number;
  col: [number, number, number];
  /** Daytime haze floor under the mist (default 0.2: barely there). */
  haze?: number;
  /** Multiplies the fog's thickness (default 1). */
  density?: number;
  /** Multiplies the sun and moon shafts' light (default 1). */
  shafts?: number;
  /** Multiplies the glow round point lights: fires, torches (default 1). */
  glow?: number;
  clearings?: ReadonlyArray<{ x: number; y: number; r: number; strength: number; vx?: number; vy?: number }>;
  /** Ripple frequency on water and puddles (default 1). */
  waterScale?: number;
}

export interface PortRenderer {
  clear(alpha?: number): void;
  setSize(w: number, h: number): void;
  setCam(cam: CamUniforms): void;
  setRig(rig: RigUniforms | null): void;
  setFog(start: number, end: number, col: [number, number, number]): void;
  setLandScorches?(data: Float32Array, count: number): void;
  setLandWetness?(wetness: Framebuffer3D["gpuLandWetness"]): void;
  /** Heat shimmer columns over fires (Framebuffer3D.heatHaze); null clears them. */
  setHeatHaze?(heat: Float32Array | null): void;
  setMist?(mist: PortMistUniforms | null): void;
  setSpot?(spot: PortSpotUniforms | null): void;
  setGrade(lut: Uint8Array | null, sat: number): void;
  setTime?(sec: number): void;
  upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean, bounds?: PortTerrainBounds, replace?: boolean): void;
  removeStatic(key: string): void;
  setTerrainRig(rig: RigUniforms | null): void;
  /** Reset streaming group counts at frame start without releasing buffers. */
  resetStream(): void;
  /** Triangles drawn into the shadow maps only (`tris` × 9 position floats); cleared by `resetStream`. */
  uploadCasters?(pos: Float32Array, tris: number): void;
  /** Upload a static local-space resident mesh VBO (12 floats/vertex: pos, nrm, col, meta). */
  uploadResidentMesh?(id: number, verts: Float32Array, triCount: number): void;
  /** Free a previously uploaded resident mesh VBO. */
  removeResidentMesh?(id: number): void;
  /** Submit this frame's resident mesh instance batches (24 floats/instance). */
  setResidentInstances?(batches: ReadonlyArray<{ id: number; data: Float32Array; count: number }>, rig: RigUniforms | null): void;
  /** How many point lights may cast shadows (quality tier), up to `MAX_PT_SHADOWS`. */
  setShadowLights?(count: number): void;
  /** Reset resident static VBO groups when a new terrain chunk version is uploaded. */
  resetStatic?(): void;
  drawStatic(): void;
  drawStream(): void;
  drawSky(sky: PortSkyUniforms): void;
  /** Draw GPU-instanced interactive grass tufts in 1 draw call (uploaded only when `version` changes). */
  drawGrass?(data: Float32Array, count: number, version: number, wind: number,
    focus: readonly [number, number, number] | null, lod: readonly [number, number, number, number]): void;
  /** Draw Z-buffered 3D camera-facing billboards (fireflies, ground fog wisps) into the scene FBO. */
  drawBillboards?(items: readonly PortBillboard[]): void;
  /** Finalize enhanced FBO pipeline (blur bloom + SSAO + god-rays + vignette/grain to default framebuffer). */
  present?(post: PortPostUniforms | null, acoustics?: AcousticProbe, onAcoustics?: (probe: AcousticProbe, samples: Uint8Array) => void): void;
  /** Isolated pipeline pass for the tri programs (shadow-on-world reads it). */
  /**
   * Average the finished frame down by `k` (2 to 4) into the bottom-left
   * (w/k)×(h/k) of the drawing buffer. False when it can't, so the caller
   * scales the frame itself.
   */
  shrink?(k: number): boolean;
  /**
   * The drawing buffer's size when the scene (`setSize`) renders smaller:
   * TAA then rebuilds this size over frames (temporal upscaling). TAA runs
   * whenever the two differ.
   */
  setOutputSize?(w: number, h: number): void;
  /** Tuning: how sharply temporal upscaling favours samples near each output pixel. */
  setTaauSampleK?(k: number): void;
  /** Tuning: sharpening after temporal upscaling, 0..1. */
  setTaauSharpen?(v: number): void;
  /** Whether history targets are half-float (else 8-bit, where small temporal blends round away). */
  hdrTargets?(): boolean;
  /** The frame's supersample factor (Crisp); AO, GI and fog stay at the base size. */
  setDetailScale?(k: number): void;
  setDebugView(v: number): void;
  /** Whether the last static/stream draws ran real shadow maps. */
  shadowsActive(): boolean;
  /** Exact GL draw calls issued during the current/last frame. */
  drawCalls(): number;
  /** Hardware GPU frame time in ms (via EXT_disjoint_timer_query_webgl2), or null if unsupported. */
  gpuMs(): number | null;
  /** Pass audit (harness): time each pass on its own, and switch passes off by bit (1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog, 32 depth of field). */
  setAudit?(on: boolean, mute?: number): void;
  /** While auditing: averaged GPU ms per pass ("scene", "bloom", "ao-gi", "fog", "composite", "dof"). */
  passMs?(): Record<string, number> | null;
}
