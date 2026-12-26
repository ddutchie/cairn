/* global nativeTerrainRequest, nativeArcadePost -- set by NativeGameView on the JavaScriptCore context */
import { AstroMinerRenderer } from "../../../../shared/arcade/astro-miner/render";
import { AstroMinerSim } from "../../../../shared/arcade/astro-miner/sim";
import { LittleFireSim, WORLD_R, FIRE_MAX } from "../../../../shared/arcade/little-fire/sim";
import { BAKE_R } from "../../../../shared/arcade/little-fire/ground";
import { LittleFireRenderer } from "../../../../shared/arcade/little-fire/render";
import { Autopilot } from "../../../../shared/arcade/little-fire/autopilot";
import { CouchSeat } from "../../../../shared/arcade/little-fire/net/couch";
import { Felag } from "../../../../shared/arcade/little-fire/net/felag";
import { Fellowship } from "../../../../shared/arcade/little-fire/net/session";
import { PowderRunRenderer } from "../../../../shared/arcade/powder-run/render";
import { PowderRunSim } from "../../../../shared/arcade/powder-run/sim";
import { TideglassRenderer } from "../../../../shared/arcade/tideglass/render";
import { TideglassSim } from "../../../../shared/arcade/tideglass/sim";
import { WayfinderRenderer } from "../../../../shared/arcade/wayfinder/render";
import { WayfinderSim } from "../../../../shared/arcade/wayfinder/sim";
import { Surface2D } from "./surface2d";
import { ADVANCE, GLYPH_H, GLYPH_W } from "../../../../shared/arcade/pixel/font";
import { buildLightVP } from "../../../../shared/arcade/gpu/shaders/sun-shadow";
import { grassTemplate } from "../../../../shared/arcade/gpu/shaders/grass";
import { volSteps } from "../../../../shared/arcade/gpu/shaders/vol";
import { STBN_RG_B64, STBN_SIZE, STBN_SLICES } from "../../../../shared/arcade/gpu/shaders/stbn";
import { NO_HUD } from "../../../../shared/arcade/pixel/hud";
import { arcadeFx, capCrisp, PHONE_MAX_CRISP, setArcadeFx, subscribeArcadeFx } from "../../../../shared/arcade/pixel/fx-settings";
import { nativeEffectKeys, effectTakes } from "../../../../shared/arcade/little-fire/audio-style";
import { RATE } from "../../../../shared/arcade/pixel/sound";
import { renderPcm } from "../../../../shared/arcade/pixel/synth";
import { BED_RATE, LAYER_GAIN, renderAmbienceLoop, renderAmbienceStereo } from "../../../../shared/arcade/pixel/ambience";
import { renderMusicTrack, renderMusicStinger } from "../../../../shared/arcade/little-fire/music";
import { MUSIC_RATE } from "../../../../shared/arcade/pixel/music-synth";
import { MASTER_RENDER_GAIN } from "../../../../shared/arcade/pixel/mastering";
import { createGameOutbox } from "../../../../shared/arcade/bridge";
import { strongestReflection } from "../../../../shared/arcade/pixel/acoustics";
import { enterRealm, startOnDay } from "../../../../shared/arcade/little-fire/realm-start";
import { arcadeHud, MAX_BOTTOM_RESERVE } from "../../../src/games/pixel/hud";
import { cornerSafeInsets } from "../../../src/lib/screen-corners";
import { benchStep, startBench, startNightBench } from "../../../../shared/arcade/little-fire/bench";
import { setupFireCapture, setupNight8 } from "../../../../scripts/arcade-play/games";
import { TERRAIN_WORKER_SOURCE } from "../../../../shared/arcade/little-fire/passes/terrain-worker-source";
import { createTerrainBackground } from "../../../../shared/arcade/little-fire/passes/terrain-work";

class Stream {
  size = 0;

  constructor(capacity = 4096) { this.data = new Float32Array(capacity); }

  reserve(count) {
    if (this.data.length >= count) return;
    const next = new Float32Array(Math.max(count, this.data.length * 2));
    next.set(this.data);
    this.data = next;
  }

  view() { return this.data.subarray(0, this.size); }
}

function writeWorld(records, output, mesh, lit) {
  // One record per triangle. Metal expands the three vertices and computes
  // the face normal, avoiding duplicate attributes and normalization in JS.
  const stride = mesh ? 20 : 16;
  output.reserve(records.length * stride);
  const bytes = output.data;
  let i = 0;
  for (const t of records) {
    bytes[i] = t.ax; bytes[i + 1] = t.ay; bytes[i + 2] = t.az;
    bytes[i + 3] = t.bx; bytes[i + 4] = t.by; bytes[i + 5] = t.bz;
    bytes[i + 6] = t.cx; bytes[i + 7] = t.cy; bytes[i + 8] = t.cz;
    bytes[i + 9] = t.r; bytes[i + 10] = t.g; bytes[i + 11] = t.b;
    bytes[i + 12] = t.emit ?? 0; bytes[i + 13] = t.sunMul ?? 1; bytes[i + 14] = (lit ?? !!t.lights) ? 1 : 0;
    if (mesh) {
      const index = i / stride * 3;
      bytes[i + 15] = t.finish ?? 0;
      bytes[i + 16] = mesh.sway?.[index] ?? -1;
      bytes[i + 17] = mesh.sway?.[index + 1] ?? -1;
      bytes[i + 18] = mesh.sway?.[index + 2] ?? -1;
    }
    i += stride;
  }
  output.size = i;
}

const noop = () => {};
// The game: booted by the app with an ArcadeBootPayload (shared/arcade/bridge.ts), or the
// prototype's Night 8 fixture when nothing boots it.
let sim, renderer, outbox;
/** Games with friends, where the app can find them. */
let fellowship = null;
/** Two players at one screen (net/couch.ts), and whether this is the second one's copy of the game. */
let couch = null, second = false;
/** All the second copy is heard to do: the first one plays every other sound for both. */
const SECOND_SOUNDS = new Set(["panel", "select"]);
const SECOND_SAYS = new Set(["ready", "link", "feedback"]);
let paused = false;
/** `--bench-cave`: the scripted profiling run (shared/arcade/little-fire/bench.ts). */
let bench = null;
let probe;
let hostHud = null;
/** The host puts nothing of its own over the game. */
let edgeToEdge = false;
/** The margins last given to the game. */
let screenHud;
let lastW = 233, lastH = 320;
const FELT_ONLY = new Set(["foe-fell"]);
/** Messages to the app (GameToHostMsg), when a host is listening. */
const postHost = msg => {
  if (typeof nativeArcadePost !== "function") return;
  if (second && !SECOND_SAYS.has(msg.type)) {
    if (msg.type !== "events") return;
    msg = { type: "events", list: msg.list.filter(e => SECOND_SOUNDS.has(e)) };
    if (!msg.list.length) return;
  }
  // AVAudioEngine owns its player pool. Send the same priorities Web Audio
  // uses, without duplicating the cue catalogue in Swift.
  if (msg.type === "events" || msg.type === "soundCues") {
    // Some events are only felt: asking for their sound would send an empty render each time.
    const list = msg.list.filter(c => !FELT_ONLY.has(c.event ?? c));
    nativeArcadePost(JSON.stringify({ ...msg, list, ...nativeEffectKeys(list) }));
  } else nativeArcadePost(JSON.stringify(msg));
};
/** Whether the game sits at its top level (title, nothing open), last told to the host. */
let lastMenuRoot = false;
const river = new Stream();
const world = new Stream(), overlay = new Stream();
// The shared framebuffer's per-object motion (fb.motionX/Y/Z, set by beginMotion
// around a mover's draw: the same source WebGL's aVel uses), packed into one float
// that is an exact integer: 1 + three 8-bit axes over ±8 world units, 0 = none.
// At 120 Hz a mover covers far less than 8 units per frame; larger jumps get none.
let currentFB = null;
function activeFB() {
  return renderer?.fb ?? renderer?.stage?.fb ?? null;
}
function quantizeMotion(v) {
  return Math.round((v + 8) * 254 / 16);
}
function motionCode() {
  const fb = currentFB ?? activeFB();
  if (!fb) return 0;
  return motionOf(fb);
}
function motionOf(fb) {
  const x = fb.motionX, y = fb.motionY, z = fb.motionZ;
  if (x === 0 && y === 0 && z === 0) return 0;
  if (x > 8 || x < -8 || y > 8 || y < -8 || z > 8 || z < -8) return 0;
  return 1 + quantizeMotion(x) + quantizeMotion(y) * 256 + quantizeMotion(z) * 65536;
}
// The grade table only when it changed (WebGL's setGrade uses the same signature).
let lastGrade = null, lastGradeSig = -1;
function changedGrade(lut) {
  if (!lut) { lastGrade = null; return null; }
  const stride = lut.length / 3, mid = stride >> 1;
  const sig = lut.length ^ (lut[0] << 1) ^ (lut[mid] << 9) ^ (lut[stride - 1] << 17) ^ (lut[stride + mid] << 5) ^ (lut[stride * 2 + mid] << 13);
  if (lut === lastGrade && sig === lastGradeSig) return null;
  lastGrade = lut;
  lastGradeSig = sig;
  return lut;
}
function captureWorldTriangle(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, emit, sunMul, lit) {
  const i = world.size;
  const end = i + 16;
  if (end > world.data.length) world.reserve(end);
  const data = world.data;
  data[i] = ax; data[i + 1] = ay; data[i + 2] = az;
  data[i + 3] = bx; data[i + 4] = by; data[i + 5] = bz;
  data[i + 6] = cx; data[i + 7] = cy; data[i + 8] = cz;
  data[i + 9] = r; data[i + 10] = g; data[i + 11] = b;
  data[i + 12] = emit; data[i + 13] = sunMul;
  // Negative lighting flag marks emissive flame voxels. Smoke and spell paint stay unlit.
  // Lit ones carry their finish on top.
  const fb = currentFB;
  data[i + 14] = lit ? 1 + (fb?.finishPaint ?? 0) : emit > 0 && fb?.flamePaint ? -1 : 0;
  data[i + 15] = fb ? fb.motionX === 0 && fb.motionY === 0 && fb.motionZ === 0 ? 0 : motionOf(fb) : motionCode();
  world.size = end;
}
/** Both triangles of a flat face, a-b-c and a-c-d, in one go. */
function captureWorldQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, emit, lit) {
  const i = world.size, end = i + 32, fb = currentFB;
  if (end > world.data.length) world.reserve(end);
  const data = world.data;
  const kind = lit ? 1 + (fb?.finishPaint ?? 0) : emit > 0 && fb?.flamePaint ? -1 : 0;
  const motion = fb ? fb.motionX === 0 && fb.motionY === 0 && fb.motionZ === 0 ? 0 : motionOf(fb) : motionCode();
  data[i] = ax; data[i + 1] = ay; data[i + 2] = az;
  data[i + 3] = bx; data[i + 4] = by; data[i + 5] = bz;
  data[i + 6] = cx; data[i + 7] = cy; data[i + 8] = cz;
  data[i + 9] = r; data[i + 10] = g; data[i + 11] = b;
  data[i + 12] = emit; data[i + 13] = 1; data[i + 14] = kind; data[i + 15] = motion;
  data[i + 16] = ax; data[i + 17] = ay; data[i + 18] = az;
  data[i + 19] = cx; data[i + 20] = cy; data[i + 21] = cz;
  data[i + 22] = dx; data[i + 23] = dy; data[i + 24] = dz;
  data[i + 25] = r; data[i + 26] = g; data[i + 27] = b;
  data[i + 28] = emit; data[i + 29] = 1; data[i + 30] = kind; data[i + 31] = motion;
  world.size = end;
}
const terrainUpdates = [], terrainRemovals = [];
const packedLand = new WeakMap();
let cachedLand = null;
let residentLand = new Map();
let flatLand = false;
let backgroundTerrain;
let workerCells = 0;
let terrainWalk = null;
let cozyExitFrames = 0;
let cozyCycleFrame = -1;
const uniforms = new Float32Array(268);
const extraLights = new Float32Array(64);
const surf2d = new Surface2D();
let mode2d = false;
let was2d = false;
let wasSpace = "";
let demoWorld;
let cachedPuddles = null;
let puddleMap = null;
const lightVP = uniforms.subarray(112, 128);
let grassVersion = -1;
let grass = null;
let grassCount = 0;
const lightCamera = { eye: [0, 0, 0], fwd: [0, 0, 1] };
const sunDirection = [0, 0, 1];
let directionalShadows = false;
let shadowDebug = false;
let pointShadows = false;
let pointDebug = false;
let shadowCasters = null;
let capturing = false;
const profile = new Float32Array(32);
const spanStarts = new Float64Array(profile.length);
const spanIndex = { setup: 1, terrain: 2, camp: 3, props: 4, actors: 5, fx: 6, blit: 7, river: 10, "land-cache": 11, "blob-shadows": 12, "props-rocks": 13, "props-scatter": 14, "props-grass": 15, "props-decor": 16, "props-trees": 17, "props-drops": 18, "world-overlay": 19, hud: 20, "land-material": 21, "land-coverage": 22, "actors-foes": 23, "actors-wildlife": 24, "actors-fx": 25, "actors-hero": 26, "camp-tent": 27, "camp-fire": 28, "camp-village": 29, "camp-npcs": 30, "camp-torches": 31 };
/** Whether span timings are wanted: the perf overlay is showing or a bench is running. */
function profiling() { return !!bench || !!arcadeFx().perfOverlay; }
const profiler = {
  begin(name) {
    const i = spanIndex[name];
    if (i !== undefined) spanStarts[i] = performance.now();
  },
  end(name) {
    const i = spanIndex[name];
    if (i !== undefined) profile[i] += performance.now() - spanStarts[i];
  },
  add() {}
};
const colors = new Map();

function rgba(hex) {
  let color = colors.get(hex);
  if (!color) {
    const value = parseInt(hex.slice(1), 16);
    color = [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
    if (colors.size < 4096) colors.set(hex, color);
  }
  return color;
}

// The HUD's clip (the painter's clipRect: ticker text inside its frame), as [x0, y0, x1, y1], or null.
let hudClip = null;

/** One HUD quad, cut to the clip: every HUD quad is an axis-aligned rectangle, so clipping is exact. */
function overlayQuad(x, y, w, h, r, g, b, a) {
  if (hudClip) {
    const x0 = Math.max(x, hudClip[0]), y0 = Math.max(y, hudClip[1]);
    const x1 = Math.min(x + w, hudClip[2]), y1 = Math.min(y + h, hudClip[3]);
    if (x1 <= x0 || y1 <= y0) return;
    x = x0; y = y0; w = x1 - x0; h = y1 - y0;
  }
  const i = overlay.size;
  overlay.reserve(i + 8);
  const data = overlay.data;
  data[i] = x;
  data[i + 1] = y;
  data[i + 2] = w;
  data[i + 3] = h;
  data[i + 4] = r;
  data[i + 5] = g;
  data[i + 6] = b;
  data[i + 7] = a;
  overlay.size += 8;
}

// Weather and small effects WebGL draws over the composite (fb.gpuOverlays: rain and dust streaks, snow,
// ash, fireflies, ember dots, ground-fog wisps), in game pixels under the HUD. Dots are rectangles,
// streaks slanted quads, wisps soft quads (negative alpha: the HUD shader fades them radially).
// They come in framebuffer pixels; the HUD is in screen pixels, and a big screen's framebuffer is
// capped smaller (ensureFB's budget), so scale them up as canvas-backend.ts does or they cover only
// the framebuffer's share of the screen.
function packWeather(fb) {
  const list = fb.gpuOverlays;
  if (!list?.length) return;
  const sx = surface.W / Math.max(1, fb.w), sy = surface.H / Math.max(1, fb.h);
  const streakWidth = -8 * Math.round(Math.max(0.8, 0.8 * sx) * 16);
  for (const o of list) {
    const r = o.r / 255, g = o.g / 255, b = o.b / 255;
    if (o.kind === "dot") {
      overlayQuad(Math.round(o.x * sx), Math.round(o.y * sy), Math.max(1, Math.round(o.w * sx)), Math.max(1, Math.round(sy)), r, g, b, o.a);
    } else if (o.kind === "line") {
      // One quad from end to end: corner, run and alpha, with the width (in sixteenths of a pixel)
      // carried above the alpha. The HUD shader slants it.
      const at = overlay.size;
      if (at + 8 > overlay.data.length) overlay.reserve(at + 8);
      const data = overlay.data, x0 = o.x0 * sx, y0 = o.y0 * sy;
      data[at] = x0; data[at + 1] = y0; data[at + 2] = o.x1 * sx - x0; data[at + 3] = o.y1 * sy - y0;
      data[at + 4] = r; data[at + 5] = g; data[at + 6] = b; data[at + 7] = streakWidth - Math.min(o.a, 0.996);
      overlay.size = at + 8;
    } else if (o.rx > 0.25 && o.ry > 0.25) {
      overlayQuad((o.x - o.rx) * sx, (o.y - o.ry) * sy, o.rx * 2 * sx, o.ry * 2 * sy, r, g, b, -o.a);
    }
  }
}

// Acoustic echoes (fb.gpuAcoustics), scheduled as WebGL's renderer.ts does: a probe at most every
// 120 ms, an impact at once, one request in flight. Metal answers with a 16×16 RGBA grid (the
// nativeAcoustics kernel) a frame or two later, through acousticResult().
let acousticPending = null;
let acousticNextAt = 0;
let acousticLastImpact = null;
let acousticSpace = null;
function requestAcoustics(fb) {
  const request = fb.gpuAcoustics;
  acousticSpace = request?.probe.space ?? null;
  const now = performance.now();
  // A request the renderer never encoded (a frame it skipped) is given up after half a second.
  if (acousticPending && now - acousticPending.at > 500) acousticPending = null;
  if (!request || acousticPending) return null;
  const probe = request.probe;
  if (probe.impact ? probe === acousticLastImpact : now < acousticNextAt) return null;
  acousticNextAt = now + 120;
  acousticPending = { probe, accept: request.accept, at: now };
  return [...probe.source, ...probe.listener, probe.unitsPerMeter];
}

// Hearing map (nativeHearing): every 8 frames in a game that can use it (Little Fire), traced round
// the hero for muffling behind rock, the room the reverb uses, and the camera cutaway.
const HEARING_N = 32, HEARING_SPACING = 15;
let hearingPending = null;
let hearingFrame = 0;
let cutawayTarget = 0, cutaway = 0;
let deckCutaway = 0;
/** True once Metal returns a full hearing map: ray tracing is running, so its shader does the camera cutaway. */
let shaderCutaway = false;
function requestHearing() {
  const hero = sim?.attract?.guest?.hero ?? sim?.hero;
  if (!hero || typeof sim.setTracedHearing !== "function") return null;
  if (hearingPending && performance.now() - hearingPending.at > 500) hearingPending = null;
  if (hearingPending || ++hearingFrame % 8 !== 0) return null;
  const originX = Math.floor(hero.x / HEARING_SPACING - HEARING_N / 2) * HEARING_SPACING;
  const originY = Math.floor(hero.y / HEARING_SPACING - HEARING_N / 2) * HEARING_SPACING;
  hearingPending = { originX, originY, at: performance.now(), cave: !!sim.cave };
  return [hero.x, hero.y, hero.z + 11, HEARING_SPACING, originX, originY, hero.z];
}

/**
 * The room from 64 rays round the hero's head (distance, or -1 for nothing within 160). Caves have
 * no ceiling to trace, so underground the room is how far the walls are; outdoors, how much of the
 * horizon is walled in.
 */
function hearingSpace(dists, cave) {
  let near = 0, flat = 0, sum = 0, hits = 0;
  for (let k = 0; k < 64; k++) {
    const z = 1 - (k + 0.5) / 32;
    const d = dists[k];
    if (Math.abs(z) < 0.45) {
      flat++;
      if (d >= 0 && d < 60) near++;
    }
    if (d >= 0 && Math.abs(z) < 0.7) { sum += d; hits++; }
  }
  const mean = hits ? sum / hits : 160;
  if (cave) return mean < 30 ? "crypt" : mean < 70 ? "cave" : "chamber";
  return flat && near / flat > 0.55 ? "ruins" : "open";
}

function rect(x, y, w, h, color, a = 1) {
  if (!capturing || w <= 0 || h <= 0 || a <= 0) return;
  const c = rgba(color);
  overlayQuad(x, y, w, h, c[0], c[1], c[2], a);
}

const glyphRuns = [];
const glyphMasks = [];
function getGlyphMask(font, index) {
  let mask = glyphMasks[index];
  if (mask !== undefined) return mask;
  mask = 0;
  for (let row = 0; row < GLYPH_H; row++) {
    const offset = (row * font.w + index * ADVANCE) * 4;
    for (let col = 0; col < GLYPH_W; col++) {
      if (font.pixels[offset + col * 4 + 3]) mask |= 1 << (row * 3 + col);
    }
  }
  glyphMasks[index] = mask;
  return mask;
}
function getGlyphRuns(font, index) {
  let runs = glyphRuns[index];
  if (runs) return runs;
  runs = [];
  for (let row = 0; row < GLYPH_H; row++) {
    const offset = (row * font.w + index * ADVANCE) * 4;
    let start = 0;
    for (let col = 0; col <= GLYPH_W; col++) {
      if (col < GLYPH_W && font.pixels[offset + col * 4 + 3]) continue;
      if (start < col) runs.push(start, row, col - start);
      start = col + 1;
    }
  }
  glyphRuns[index] = runs;
  return runs;
}

// Each resident mesh carries its batch on itself: a WeakMap lookup per drawn mesh was slow in Hermes.
const BATCH = Symbol("nativeBatch");
const packedInstances = new Stream();
const billboards = new Stream(1024);
const skyParams = new Float32Array(12);
// Fog extras the uniform block has no room for: 16 wake velocities, then the spot cone.
const fogExtra = new Float32Array(48);
function packFogExtra(fb) {
  fogExtra.fill(0);
  const clearings = fb.mist?.clearings ?? [];
  for (let i = 0; i < Math.min(16, clearings.length); i++) {
    fogExtra[i * 2] = clearings[i].vx ?? 0;
    fogExtra[i * 2 + 1] = clearings[i].vy ?? 0;
  }
  const spot = fb.gpuSpot;
  if (spot) fogExtra.set([spot.x, spot.y, spot.z, 1, spot.dx, spot.dy, spot.dz, spot.cosHalf, spot.r, spot.g, spot.b, spot.range], 32);
  return fogExtra;
}

// Camera-facing glow sprites (fireflies, embers, wisps): three float4 each, expanded in Metal.
function packBillboards(items) {
  billboards.size = 0;
  billboards.reserve(items.length * 12);
  const d = billboards.data;
  let i = 0;
  for (const b of items) {
    d[i] = b.x; d[i + 1] = b.y; d[i + 2] = b.z; d[i + 3] = b.rx;
    d[i + 4] = b.ry; d[i + 5] = b.r; d[i + 6] = b.g; d[i + 7] = b.b;
    d[i + 8] = b.a; d[i + 9] = b.glow; d[i + 10] = 0; d[i + 11] = 0;
    i += 12;
  }
  billboards.size = i;
}

// The sky WebGL's ENH_SKY_FS draws: top and horizon (0..255), horizon row, dither, cloud cover.
function packSky(fb) {
  const s = fb.recordSky;
  if (!s) return null;
  skyParams.set([s.topR, s.topG, s.topB, s.horFrac, s.horR, s.horG, s.horB, s.dither, fb.skyClouds ?? 0, fb.skyRainbow ?? 0, 0, 0]);
  return skyParams;
}
const newMeshes = [];
const activeBatches = [];
const batches = [];
const MESH_SLOTS = 512, MESH_TRIANGLES = 120_000;
/** Every resident mesh, by id; an evicted mesh's id goes to the next one (Metal replaces the buffer). */
const residentBatches = [];
const freeMeshIds = [];
let meshTriangles = 0;
let meshFrame = 0;
/**
 * Frees the least recently drawn mesh not drawn in the last two frames. Without this the cache
 * filled up in a long cave run (each baked chunk, and each re-bake after a wall breaks, is new)
 * and every mesh after that fell back to sending its triangles from JS each frame.
 */
function evictMesh() {
  let oldest = null;
  for (const b of residentBatches) if (b && b.lastFrame < meshFrame - 1 && (!oldest || b.lastFrame < oldest.lastFrame)) oldest = b;
  if (!oldest) return false;
  oldest.mesh[BATCH] = undefined;
  meshTriangles -= oldest.triangles;
  residentBatches[oldest.id - 1] = null;
  freeMeshIds.push(oldest.id);
  return true;
}
/** Small or scattered metal only glints: a mirror a few pixels wide shows nothing, and its pipeline costs more over the whole mesh. */
const MIRROR_AREA = 120, WAX = 5;
/** Worn metal and satin (their finish's fraction, FINISH in raster3d.ts) glint but are not worth a ray. */
const polished = finish => finish > 0 && finish < WAX && finish % 1 < 0.3;
function mirrors(tris) {
  let area = 0, whole = 0;
  for (const t of tris) {
    const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az, vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
    const a = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    whole += a;
    if (polished(t.finish)) area += a;
  }
  return area > MIRROR_AREA && area > whole * 0.2;
}
function captureMesh(mesh, transform, tint, emit, sunMul, lit, swayX = 0, swayY = 0, swayZ = 0, swayWeightScale = 0, spec = 0, shin = 0) {
  const triangles = mesh.tris.length;
  if (triangles === 0) return true;
  let batch = mesh[BATCH];
  if (!batch) {
    if (triangles > MESH_TRIANGLES) return false;
    const full = () => !freeMeshIds.length && residentBatches.length >= MESH_SLOTS;
    // Everything resident was drawn just now: leave this one on the streamed path.
    while (full() || meshTriangles + triangles > MESH_TRIANGLES) if (!evictMesh()) return false;
    const id = freeMeshIds.pop() ?? residentBatches.length + 1;
    batch = { id, mesh, triangles, lastFrame: meshFrame, instances: new Stream(), mirror: mirrors(mesh.tris) };
    residentBatches[id - 1] = batch;
    mesh[BATCH] = batch;
    meshTriangles += triangles;
    const geometry = new Stream();
    writeWorld(mesh.tris, geometry, mesh);
    newMeshes.push({ id: batch.id, triangles: geometry.view() });
  }
  const dst = batch.instances;
  batch.lastFrame = meshFrame;
  if (dst.size === 0) activeBatches.push(batch);
  const i = dst.size;
  dst.reserve(i + 24);
  const data = dst.data;
  data.set(transform, i);
  data[i + 12] = tint;
  data[i + 13] = emit ?? -1;
  data[i + 14] = sunMul;
  data[i + 15] = lit ? 1 : 0;
  data[i + 16] = swayX;
  data[i + 17] = swayY;
  data[i + 18] = swayZ;
  data[i + 19] = swayWeightScale;
  data[i + 20] = motionCode();
  // 1: water. 2: metal or ice big enough to trace reflections on.
  data[i + 21] = (spec >= 0.3 && shin >= 12) ? 1 : batch.mirror ? 2 : 0;
  data[i + 22] = data[i + 23] = 0;
  dst.size += 24;
  return true;
}

function captureRigidMesh(mesh, transform, tint, emit, sunMul, lit, swayX, swayY, swayZ, swayWeightScale, spec, shin) {
  return !swayX && !swayY && !swayZ && captureMesh(mesh, transform, tint, emit, sunMul, lit, 0, 0, 0, 0, spec, shin);
}

function packInstances() {
  meshFrame++;
  packedInstances.size = 0;
  batches.length = 0;
  for (const batch of activeBatches) {
    const src = batch.instances;
    batches.push(batch.id, packedInstances.size / 24, src.size / 24);
    packedInstances.reserve(packedInstances.size + src.size);
    packedInstances.data.set(src.view(), packedInstances.size);
    packedInstances.size += src.size;
    src.size = 0;
  }
  activeBatches.length = 0;
}

let riverVersion = -1;
let riverSeen = false;
let riverDirty = false;
function captureRiver(version, cells) {
  riverSeen = true;
  if (version === riverVersion) return;
  riverVersion = version;
  riverDirty = true;
  river.size = cells.length * 8;
  river.reserve(river.size);
  let i = 0;
  for (const cell of cells) {
    river.data[i++] = cell.qx;
    river.data[i++] = cell.qy;
    river.data[i++] = cell.step;
    river.data[i++] = -1.5;
    river.data[i++] = cell.br / 255;
    river.data[i++] = cell.bg / 255;
    river.data[i++] = cell.bb / 255;
    river.data[i++] = 0;
  }
}

function packTerrainBlock(block, lit) {
  let packed = packedLand.get(block);
  if (!packed || packed.lit !== lit) {
    const output = new Stream(block.length * 16);
    writeWorld(block, output, undefined, lit);
    packed = { data: output.data, lit };
    packedLand.set(block, packed);
  }
  return packed.data;
}

function packLandChunk(chunk, stream, lit, previous) {
  const previousSize = stream.size;
  stream.size = chunk.triCount * 16;
  stream.reserve(stream.size);
  const blocks = chunk.blocks;
  const old = previous?.lit === lit ? previous.chunk.blocks : undefined;
  let first = 0, last = blocks.length;
  let offset = 0;
  if (old) {
    const shared = Math.min(old.length, blocks.length);
    while (first < shared && old[first] === blocks[first]) offset += blocks[first++].length * 16;
    let oldLast = old.length;
    let suffixSize = 0;
    while (last > first && oldLast > first && old[oldLast - 1] === blocks[last - 1]) {
      suffixSize += blocks[--last].length * 16;
      oldLast--;
    }
    if (suffixSize && previousSize !== stream.size) {
      stream.data.copyWithin(stream.size - suffixSize, previousSize - suffixSize, previousSize);
    }
  }
  for (let i = first; i < last; i++) {
    const block = blocks[i];
    if (block.length === 0) continue;
    const packed = packTerrainBlock(block, lit);
    stream.data.set(packed, offset);
    offset += packed.length;
  }
}

function captureWorld(fb) {
  const camera = fb.recordCam;
  if (!camera || !fb.record) return true;
  capturing = true;
  packWeather(fb);
  grassCount = fb.gpuStatic?.key === "lf-land" ? fb.gpuGrassCount : 0;
  uniforms[132] = fb.gpuScorchCount;
  if (fb.gpuScorchCount) uniforms.set(fb.gpuScorches, 136);
  const mist = fb.mist;
  // Match WebGL's canvas-backend.ts (volAmount ?? amount, volTop ?? top) so cave haze stays light.
  const mistAmount = (mist?.volAmount ?? mist?.amount) ?? 0;
  uniforms[187] = mistAmount;
  // Wakes reach the grass as well as the fog, so send them whenever there are any.
  const clearings = mist?.clearings ?? [];
  const count = Math.min(clearings.length, 16);
  uniforms[195] = count;
  for (let i = 0; i < count; i++) {
    const clearing = clearings[i];
    const offset = 196 + i * 4;
    uniforms[offset] = clearing.x;
    uniforms[offset + 1] = clearing.y;
    uniforms[offset + 2] = clearing.r;
    uniforms[offset + 3] = clearing.strength;
  }
  if (mist && mistAmount > 0) {
    uniforms.set([
      mist.r / 255, mist.g / 255, mist.b / 255, mistAmount,
      mist.volTop ?? mist.top, mist.depth, mist.density ?? 1, mist.haze ?? 0.2,
      mist.shafts ?? 1, mist.glow ?? 1, volSteps(mistAmount), count,
    ], 184);
  }
  if (grassCount && fb.gpuGrassVersion !== grassVersion) {
    grassVersion = fb.gpuGrassVersion;
    grass = fb.gpuGrass.subarray(0, grassCount * 6);
  }
  const focus = fb.gpuGrassFocus;
  uniforms[128] = focus?.[0] ?? 0;
  uniforms[129] = focus?.[1] ?? 0;
  uniforms[130] = focus?.[2] ?? 0;
  uniforms[131] = fb.gpuGrassWind;
  uniforms.set(fb.gpuGrassLod, 260);
  const wetness = fb.gpuLandWetness;
  uniforms[267] = fb.waterScale ?? 1;
  uniforms[264] = wetness?.amount ?? 0;
  uniforms[265] = wetness?.side ?? 0;
  uniforms[266] = wetness?.extent ?? 0;
  if (wetness && wetness.puddles !== cachedPuddles) {
    cachedPuddles = wetness.puddles;
    puddleMap = cachedPuddles;
  }
  const packStart = performance.now();
  const land = fb.gpuStatic;
  const sameFlat = land && cachedLand && !land.chunks && land.key === cachedLand.key && land.version === cachedLand.version;
  if (land !== cachedLand && !sameFlat) {
    cachedLand = land;
    const next = new Map();
    const lit = !!fb.lights;
    const chunks = !land ? [] : !flatLand && land.chunks ? land.chunks : [{ key: "flat", bounds: null, records: land.records }];
    for (const chunk of chunks) {
      const previous = residentLand.get(chunk.key);
      if (previous?.chunk === chunk && previous.lit === lit) {
        next.set(chunk.key, previous);
        continue;
      }
      const stream = previous?.stream ?? new Stream();
      if (chunk.blocks) packLandChunk(chunk, stream, lit, previous);
      else writeWorld(chunk.records, stream);
      next.set(chunk.key, { chunk, stream, lit });
      terrainUpdates.push({ key: chunk.key, bounds: chunk.bounds, triangles: stream.view() });
    }
    for (const key of residentLand.keys()) if (!next.has(key)) terrainRemovals.push(key);
    residentLand = next;
    profile[9] += performance.now() - packStart;
  }
  const c = camera, rig = fb.lights;
  const sky = fb.recordSky;
  uniforms[0] = c.ex; uniforms[1] = c.ey; uniforms[2] = c.ez; uniforms[3] = c.focal / c.hw;
  uniforms[4] = c.rx; uniforms[5] = c.ry; uniforms[6] = c.rz; uniforms[7] = c.focal / c.hh;
  uniforms[8] = c.ux; uniforms[9] = c.uy; uniforms[10] = c.uz; uniforms[11] = c.near;
  uniforms[12] = c.fx; uniforms[13] = c.fy; uniforms[14] = c.fz; uniforms[15] = c.far;
  uniforms[16] = (sky?.horR ?? 20) / 255; uniforms[17] = (sky?.horG ?? 24) / 255; uniforms[18] = (sky?.horB ?? 35) / 255; uniforms[19] = sim.calm ? 0 : sim.t * 0.08;
  uniforms[20] = rig?.ambientR ?? 0.25; uniforms[21] = rig?.ambientG ?? 0.25; uniforms[22] = rig?.ambientB ?? 0.25; uniforms[23] = sim.t / 60;
  uniforms[24] = rig?.groundR ?? 0.15; uniforms[25] = rig?.groundG ?? 0.15; uniforms[26] = rig?.groundB ?? 0.15; uniforms[27] = 0;
  // u[7].w opts Little Fire into its authored fog, contacts and fine grain.
  uniforms[28] = rig?.sunDirX ?? 0; uniforms[29] = rig?.sunDirY ?? 0; uniforms[30] = rig?.sunDirZ ?? 1; uniforms[31] = sim instanceof LittleFireSim ? 1 : 0;
  uniforms[32] = rig?.sunR ?? 0; uniforms[33] = rig?.sunG ?? 0; uniforms[34] = rig?.sunB ?? 0; uniforms[35] = 0;
  uniforms[36] = fb.fogStart; uniforms[37] = fb.fogEnd; uniforms[38] = renderer.W; uniforms[39] = renderer.H;
  uniforms[40] = fb.fogR / 255; uniforms[41] = fb.fogG / 255; uniforms[42] = fb.fogB / 255; uniforms[43] = Math.min(rig?.points.length ?? 0, 16);
  // Underground the "sun" is a dim fill with nothing above to cast from: its shadow ray per pixel
  // only found cave walls, about a third of the cave's traced-shadow time.
  const hasSun = directionalShadows && rig && !sim?.cave && rig.sunDirZ > 0.08 &&
    rig.sunR * 0.299 + rig.sunG * 0.587 + rig.sunB * 0.114 > 0.045;
  uniforms[108] = hasSun ? 1 : 0;
  uniforms[109] = shadowDebug ? 1 : 0;
  if (hasSun) {
    lightCamera.eye[0] = c.ex; lightCamera.eye[1] = c.ey; lightCamera.eye[2] = c.ez;
    lightCamera.fwd[0] = c.fx; lightCamera.fwd[1] = c.fy; lightCamera.fwd[2] = c.fz;
    sunDirection[0] = rig.sunDirX; sunDirection[1] = rig.sunDirY; sunDirection[2] = rig.sunDirZ;
    buildLightVP(lightCamera, sunDirection, lightVP);
  }
  // u[6].w marks the hearth only while it occupies the first light slot.
  const fire = sim.attract?.guest?.fire ?? sim.fire;
  const first = rig?.points[0];
  const hasHearth = sim instanceof LittleFireSim && !sim.cave && fire?.lit && fire.fuel > 0 &&
    first?.x === fire.x && first.y === fire.y;
  uniforms[27] = hasHearth ? Math.min(1, fire.fuel / FIRE_MAX) : 0;
  let pointIndex = -1;
  let bestPriority = 0;
  if (pointShadows) {
    for (let i = 0; i < uniforms[43]; i++) {
      const p = rig.points[i];
      const priority = hasHearth && i === 0 ? 2 : p.shadow ?? 0;
      if (p.intensity > 0.04 && p.range > 16 && priority > bestPriority) {
        bestPriority = priority;
        pointIndex = i;
      }
    }
  }
  uniforms[35] = pointIndex >= 0 ? rig.points[pointIndex].shadowHole ?? 14 : 0;
  uniforms[110] = pointIndex + 1;
  uniforms[111] = pointDebug ? 1 : 0;
  if (hasSun || pointIndex >= 0) shadowCasters = fb.casterPos.subarray(0, fb.casterCount * 9);
  extraLights.fill(0);
  const lightCount = uniforms[43];
  for (let i = 0; i < lightCount; i++) {
    const p = rig.points[i];
    const dst = i < 8 ? uniforms : extraLights;
    const o = i < 8 ? 44 + i * 8 : (i - 8) * 8;
    dst[o] = p.x; dst[o + 1] = p.y; dst[o + 2] = p.z; dst[o + 3] = p.range;
    dst[o + 4] = p.r; dst[o + 5] = p.g; dst[o + 6] = p.b; dst[o + 7] = p.intensity;
  }
  return true;
}

function rgba255(color) {
  const c = rgba(color);
  return [Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255)];
}
const surface = {
  W: 233, H: 320,
  resize(w, h) { this.W = w; this.H = h; },
  drawFB(fb) { mode2d = false; return captureWorld(fb); },
  clear(c) {
    mode2d = true;
    surf2d.resize(this.W, this.H);
    const [r, g, b] = rgba255(c);
    surf2d.clear(r, g, b);
  },
  snapshot: noop, toImage: noop,
  drawRect(x, y, w, h, c, a) {
    if (mode2d) { const [r, g, b] = rgba255(c); surf2d.drawRect(x, y, w, h, r, g, b, a); return; }
    rect(x, y, w, h, c, a);
  },
  drawStrokeRect(x, y, w, h, c, a) {
    if (mode2d) { const [r, g, b] = rgba255(c); surf2d.drawStrokeRect(x, y, w, h, r, g, b, a); return; }
    rect(x, y, w, 1, c, a); rect(x, y + h - 1, w, 1, c, a);
    rect(x, y, 1, h, c, a); rect(x + w - 1, y, 1, h, c, a);
  },
  drawLine(x1, y1, x2, y2, c, a) {
    if (mode2d) { const [r, g, b] = rgba255(c); surf2d.drawLine(x1, y1, x2, y2, r, g, b, a); return; }
    const length = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)));
    for (let i = 0; i <= length; i++) {
      const t = i / Math.max(1, length);
      rect(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), 1, 1, c, a);
    }
  },
  drawCircle(cx, cy, r, c, a = 1, stroke) {
    if (mode2d) { const [cr, cg, cb] = rgba255(c); surf2d.drawCircle(cx, cy, r, cr, cg, cb, a, stroke); return; }
    if (!capturing || r <= 0 || a <= 0) return;
    const [cr, cg, cb] = rgba(c);
    // Unclipped filled circle: 1 GPU quad using nativeHUDFragment's radial disc test (-2 - a).
    if (!stroke && !hudClip) {
      const o = overlay.size;
      overlay.reserve(o + 8);
      const data = overlay.data;
      data[o] = cx - r; data[o + 1] = cy - r; data[o + 2] = r * 2; data[o + 3] = r * 2;
      data[o + 4] = cr; data[o + 5] = cg; data[o + 6] = cb; data[o + 7] = -2 - Math.min(1, a);
      overlay.size = o + 8;
      return;
    }
    if (r <= 1.25 && !stroke) {
      overlayQuad(cx - r, cy - r, r * 2, r * 2, cr, cg, cb, a);
      return;
    }
    const step = 1;
    const rows = Math.ceil(r);
    const innerR = Math.max(0, r - 1);
    const innerR2 = innerR * innerR;
    const r2 = r * r;
    if (!hudClip) {
      overlay.reserve(overlay.size + (rows * 2 + 1) * (stroke ? 16 : 8));
      const data = overlay.data;
      let o = overlay.size;
      for (let i = -rows; i <= rows; i++) {
        const d2 = r2 - i * i;
        if (d2 <= 0) continue;
        const outer = Math.sqrt(d2);
        const y0 = cy + i - 0.5;
        if (stroke) {
          const i2 = innerR2 - i * i;
          if (i2 <= 0) {
            data[o] = cx - outer; data[o + 1] = y0; data[o + 2] = outer * 2; data[o + 3] = step;
            data[o + 4] = cr; data[o + 5] = cg; data[o + 6] = cb; data[o + 7] = a;
            o += 8;
          } else {
            const inner = Math.sqrt(i2);
            const w = Math.max(0.75, outer - inner);
            data[o] = cx - outer; data[o + 1] = y0; data[o + 2] = w; data[o + 3] = step;
            data[o + 4] = cr; data[o + 5] = cg; data[o + 6] = cb; data[o + 7] = a;
            data[o + 8] = cx + inner; data[o + 9] = y0; data[o + 10] = w; data[o + 11] = step;
            data[o + 12] = cr; data[o + 13] = cg; data[o + 14] = cb; data[o + 15] = a;
            o += 16;
          }
        } else {
          data[o] = cx - outer; data[o + 1] = y0; data[o + 2] = outer * 2; data[o + 3] = step;
          data[o + 4] = cr; data[o + 5] = cg; data[o + 6] = cb; data[o + 7] = a;
          o += 8;
        }
      }
      overlay.size = o;
      return;
    }
    for (let i = -rows; i <= rows; i++) {
      const d2 = r2 - i * i;
      if (d2 <= 0) continue;
      const outer = Math.sqrt(d2);
      const y0 = cy + i - 0.5;
      if (stroke) {
        const i2 = innerR2 - i * i;
        if (i2 <= 0) {
          overlayQuad(cx - outer, y0, outer * 2, step, cr, cg, cb, a);
        } else {
          const inner = Math.sqrt(i2);
          const w = Math.max(0.75, outer - inner);
          overlayQuad(cx - outer, y0, w, step, cr, cg, cb, a);
          overlayQuad(cx + inner, y0, w, step, cr, cg, cb, a);
        }
      } else {
        overlayQuad(cx - outer, y0, outer * 2, step, cr, cg, cb, a);
      }
    }
  },
  drawGlyphs(font, indices, x, y, k, c, a = 1) {
    if (mode2d) {
      const [cr, cg, cb] = rgba255(c);
      for (const index of indices) {
        const runs = getGlyphRuns(font, index);
        for (let i = 0; i < runs.length; i += 3) {
          surf2d.drawRect(x + runs[i] * k, y + runs[i + 1] * k, runs[i + 2] * k, k, cr, cg, cb, a);
        }
        x += ADVANCE * k;
      }
      return;
    }
    if (!capturing || a <= 0 || k <= 0) return;
    // The colour once per string, not per pixel run.
    const [r, g, b] = rgba(c);
    const adv = ADVANCE * k;
    // Unclipped text: 1 GPU quad per non-empty 3x5 glyph (packed 15-bit mask + 8-bit alpha in color.a).
    if (!hudClip) {
      const alphaBits = Math.max(1, Math.min(255, Math.round(a * 255))) << 15;
      const gw = GLYPH_W * k, gh = GLYPH_H * k;
      overlay.reserve(overlay.size + indices.length * 8);
      const data = overlay.data;
      let o = overlay.size;
      for (let j = 0; j < indices.length; j++) {
        const mask = getGlyphMask(font, indices[j]);
        if (mask) {
          data[o] = x;
          data[o + 1] = y;
          data[o + 2] = gw;
          data[o + 3] = gh;
          data[o + 4] = r;
          data[o + 5] = g;
          data[o + 6] = b;
          data[o + 7] = alphaBits | mask;
          o += 8;
        }
        x += adv;
      }
      overlay.size = o;
      return;
    }
    for (let j = 0; j < indices.length; j++) {
      const runs = getGlyphRuns(font, indices[j]);
      for (let i = 0; i < runs.length; i += 3) {
        overlayQuad(x + runs[i] * k, y + runs[i + 1] * k, runs[i + 2] * k, k, r, g, b, a);
      }
      x += adv;
    }
  },
  drawImageRect(img, sx, sy, sw, sh, dx, dy, dw, dh, alpha = 1) {
    if (mode2d) { surf2d.drawImageRect(img, sx, sy, sw, sh, dx, dy, dw, dh, alpha); return; }
    if (!capturing || !img?.pixels || sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0 || alpha <= 0) return;
    const pixels = img.pixels, iw = img.w;
    const scaleX = dw / sw, scaleY = dh / sh;
    // Cache RLE runs for full-image draws (HUD icons, portraits, badges) so we don't rescan pixels every frame.
    if (sx === 0 && sy === 0 && sw === iw && sh === img.h) {
      let cached = img._nativeRuns;
      if (!cached) {
        const tmp = [];
        for (let row = 0; row < sh; row++) {
          let col = 0;
          while (col < sw) {
            const off = (row * iw + col) * 4;
            const pa = pixels[off + 3];
            if (pa === 0) { col++; continue; }
            const r = pixels[off], g = pixels[off + 1], b = pixels[off + 2];
            let run = 1;
            while (col + run < sw) {
              const n = (row * iw + col + run) * 4;
              if (pixels[n] !== r || pixels[n + 1] !== g || pixels[n + 2] !== b || pixels[n + 3] !== pa) break;
              run++;
            }
            tmp.push(col, row, run, r / 255, g / 255, b / 255, pa / 255);
            col += run;
          }
        }
        cached = new Float32Array(tmp);
        img._nativeRuns = cached;
      }
      if (!hudClip) {
        overlay.reserve(overlay.size + (cached.length / 7) * 8);
        const data = overlay.data;
        let o = overlay.size;
        for (let i = 0; i < cached.length; i += 7) {
          data[o] = dx + cached[i] * scaleX;
          data[o + 1] = dy + cached[i + 1] * scaleY;
          data[o + 2] = cached[i + 2] * scaleX;
          data[o + 3] = scaleY;
          data[o + 4] = cached[i + 3];
          data[o + 5] = cached[i + 4];
          data[o + 6] = cached[i + 5];
          data[o + 7] = cached[i + 6] * alpha;
          o += 8;
        }
        overlay.size = o;
      } else {
        for (let i = 0; i < cached.length; i += 7) {
          overlayQuad(dx + cached[i] * scaleX, dy + cached[i + 1] * scaleY, cached[i + 2] * scaleX, scaleY,
            cached[i + 3], cached[i + 4], cached[i + 5], cached[i + 6] * alpha);
        }
      }
      return;
    }
    for (let row = 0; row < sh; row++) {
      const py = sy + row;
      if (py < 0 || py >= img.h) continue;
      let col = 0;
      while (col < sw) {
        const px = sx + col;
        if (px < 0 || px >= iw) { col++; continue; }
        const off = (py * iw + px) * 4;
        const pa = pixels[off + 3];
        if (pa === 0) { col++; continue; }
        const r = pixels[off], g = pixels[off + 1], b = pixels[off + 2];
        let run = 1;
        while (col + run < sw && px + run < iw) {
          const n = (py * iw + px + run) * 4;
          if (pixels[n] !== r || pixels[n + 1] !== g || pixels[n + 2] !== b || pixels[n + 3] !== pa) break;
          run++;
        }
        overlayQuad(dx + col * scaleX, dy + row * scaleY, run * scaleX, scaleY, r / 255, g / 255, b / 255, (pa / 255) * alpha);
        col += run;
      }
    }
  },
  drawImage(img, x, y, alpha = 1) {
    if (img) this.drawImageRect(img, 0, 0, img.w, img.h, x, y, img.w, img.h, alpha);
  },
  drawHudImage(name, dx, dy, dw, dh, alpha = 1) {
    if (name !== "steam-logo" || !globalThis.nativeHasHudSprite || dw <= 0 || dh <= 0) return false;
    overlayQuad(dx, dy, dw, dh, 1, 1, 1, -4 - Math.max(0, Math.min(1, alpha)));
    return true;
  },
  drawTintedImage(img, x, y, c, alpha = 1) {
    if (mode2d) { const [r, g, b] = rgba255(c); surf2d.drawTintedImage(img, x, y, r, g, b, alpha); }
  },
  drawSprite(img, sx, sy, w, h, tx, ty, ang, alpha = 1) {
    if (mode2d) surf2d.drawSprite(img, sx, sy, w, h, tx, ty, ang, alpha);
  },
  drawStack(atlas, tx, ty, ang, opts) {
    if (mode2d) surf2d.drawStack(atlas, tx, ty, ang, opts);
  },
  drawShadow(atlas, tx, ty, ang, alpha, k) {
    if (mode2d) surf2d.drawShadow(atlas, tx, ty, ang, alpha, k);
  },
  drawRGBA(w, h, pixels, dx, dy, dw, dh, alpha = 1) {
    this.drawImageRect({ w, h, pixels }, 0, 0, w, h, dx, dy, dw, dh, alpha);
  },
  clipRect(x, y, w, h, run) {
    if (mode2d) { surf2d.clipRect(x, y, w, h, run); return; }
    // Nested clips intersect, as the canvas's do.
    const outer = hudClip;
    hudClip = outer
      ? [Math.max(x, outer[0]), Math.max(y, outer[1]), Math.min(x + w, outer[2]), Math.min(y + h, outer[3])]
      : [x, y, x + w, y + h];
    try { run(); } finally { hudClip = outer; }
  }
};
const backend = {
  createSurface: () => surface,
  makeImage: (w, h, pixels) => ({ w, h, pixels }),
  makeAtlas: model => ({ model, image: null, shadow: null })
};
let applyingHostFx = false;
subscribeArcadeFx(() => {
  if (!applyingHostFx) postHost({ type: "fx", fx: arcadeFx() });
});

let sceneOnly = false;
/** `--felag`: look for a group, play the hero by itself and say how it goes, to test a real connection hands off. */
function playByItself() {
  const bot = new Autopilot(), step = sim.step;
  let ticks = 0;
  sim.step = () => {
    // `--couch` starts the second player's copy by itself, and needs nobody else.
    if (fellowship.stage === "off" && ticks % 300 === 0 && !sim.couchWaiting && !second) fellowship.seek();
    if (fellowship.stage === "gathering" && fellowship.friends.length > 1) fellowship.setReady(true);
    if (fellowship.stage === "playing") {
      const { ask } = sim.trips;
      if (ask && !ask.yes.has(sim.local)) sim.trips.answer(true);
      if (sim.state === "play") bot.tick(sim);
      if (ticks % 1800 === 0) sim.felag.press(`call:${(ticks / 1800) % 5}`);
    }
    step();
    if (ticks % 600 === 0) postHost({ type: "link", do: "log", text: fellowship.pulse });
    if (ticks++ % 1800 === 120) postHost({ type: "link", do: "log", text: `said: ${[...sim.felag.bubbles].map(([id, { text }]) => `${sim.players[id].name} ${text}`).join(", ") || "nothing"}` });
  };
}

function bootGame(boot) {
  sceneOnly = boot?.id === "little-fire" && !!boot.captureScene;
  if (boot) {
    applyingHostFx = true;
    try { setArcadeFx(capCrisp(boot.fx ?? {}, PHONE_MAX_CRISP)); } finally { applyingHostFx = false; }
    lastW = boot.width;
    lastH = boot.height;
    // Without one, the margins follow the safe areas the view sends.
    hostHud = boot.hud ?? null;
    edgeToEdge = Boolean(boot.edgeToEdge);
    surface.W = boot.width;
    surface.H = boot.height;
    const spec = { width: boot.width, height: boot.height, hud: boot.hud ?? NO_HUD, inputMode: boot.inputMode ?? "touch",
      best: boot.best, projects: boot.data?.projects };
    if (boot.id === "little-fire") {
      sim = new LittleFireSim({ ...spec, save: boot.save, standalone: Boolean(boot.standalone), edgeToEdge, soundSettings: Boolean(boot.soundSettings), controller: boot.controller ?? false });
      if (sceneOnly) setupFireCapture(sim, lastW, lastH, boot.captureScene, boot.captureTicks, boot.captureWeather);
      if (boot.link && boot.standalone) {
        fellowship = new Fellowship(sim, postHost, boot.link.rank, () => performance.now());
        sim.felag = new Felag(sim, fellowship);
        second = Boolean(boot.second);
        // The first player's menu holds the settings, for both.
        if (second) globalThis.nativeHideGraphicsMenu = true;
        couch = new CouchSeat(sim, postHost, () => renderer.resize(lastW, lastH, screenHud));
        if (boot.link.auto) playByItself();
      }
      renderer = new LittleFireRenderer(backend, sim);
      // The second player's copy waits behind the first one's title, with no demo of its own to run.
      if (second) sim.attract = undefined;
    } else if (boot.id === "powder-run") {
      sim = new PowderRunSim(spec);
      renderer = new PowderRunRenderer(backend, sim);
    } else if (boot.id === "tideglass") {
      sim = new TideglassSim(spec);
      renderer = new TideglassRenderer(backend, sim);
    } else if (boot.id === "astro-miner") {
      sim = new AstroMinerSim(spec);
      renderer = new AstroMinerRenderer(backend, sim);
    } else if (boot.id === "wayfinder") {
      sim = new WayfinderSim(spec);
      renderer = new WayfinderRenderer(backend, sim);
    } else {
      throw new Error(`The native renderer does not run ${boot.id} yet`);
    }
    sim.calm = boot.calm;
    paused = boot.paused ?? false;
  } else {
    setArcadeFx({ acoustics: false });
    lastW = 233;
    lastH = 320;
    hostHud = null;
    surface.W = 233;
    surface.H = 320;
    sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", best: 0, standalone: true });
    setupNight8(sim, 233, 320);
    renderer = new LittleFireRenderer(backend, sim);
  }
  outbox = createGameOutbox(sim, boot?.best ?? 0, postHost, boot?.id ?? "little-fire");
}

// Touches by id, matching gpu-arcade-standalone.ts: either steer + hop button, or drag + action button.
let steerId = null, buttonId = null, dragId = null, lastX = 0, lastY = 0;
function cancelInput() {
  steerId = null;
  buttonId = null;
  dragId = null;
  sim.cancel();
}

function enterCozyNight(angle) {
  sim.setPhase("night");
  const penguin = sim.spawnPenguin();
  penguin.x = sim.fire.x + Math.cos(angle) * 26;
  penguin.y = sim.fire.y + Math.sin(angle) * 26;
  penguin.z = sim.surfaceZ(penguin.x, penguin.y);
  return sim.enterCozyMode(penguin);
}

globalThis.nativeGame = {
  /** Before anything else: the app's boot payload as JSON, or null for the fixture. */
  boot(json) {
    bootGame(json ? JSON.parse(json) : null);
    if (json) postHost({ type: "ready" });
  },
  /** A HostToGameMsg as JSON. Size comes from the view's own layout, while HUD insets come from the host. */
  command(json) {
    const msg = JSON.parse(json);
    if (msg.type === "link") fellowship?.hear(msg);
    else if (msg.type === "couch") couch?.hear(msg);
    else if (msg.type === "resize") {
      hostHud = screenHud = msg.hud;
      renderer.resize(lastW, lastH, hostHud);
    } else if (msg.type === "pause") {
      paused = msg.paused;
      if (paused) {
        cancelInput();
        outbox.paused();
      }
    } else if (msg.type === "wake") probe = msg.probe;
    else if (msg.type === "calm") sim.calm = msg.calm;
    else if (msg.type === "audioStats") sim.audioStats = msg.lines;
    else if (msg.type === "fx") {
      applyingHostFx = true;
      try { setArcadeFx(capCrisp(msg.fx, PHONE_MAX_CRISP)); } finally { applyingHostFx = false; }
    }
  },
  touch(kind, id, x, y) {
    if (kind === "cancel") return cancelInput();
    if (sim.pressButton && sim.releaseHop) {
      if (kind === "down") {
        if (paused) return;
        if (buttonId === null && sim.pressButton(x, y)) buttonId = id;
        else if (steerId === null) {
          steerId = id;
          sim.down(x, y, false);
        }
      } else if (kind === "move") {
        if (!paused && id === steerId) sim.move(x, y);
      } else if (id === buttonId) {
        buttonId = null;
        sim.releaseHop();
      } else if (id === steerId) {
        steerId = null;
        sim.up(false);
      }
      return;
    }
    if (kind === "down") {
      if (paused) return;
      if (sim.pressActionButton?.(x, y)) return;
      if (dragId !== null) return;
      dragId = id;
      lastX = x;
      lastY = y;
      sim.down(x, y);
    } else if (kind === "move") {
      if (!paused && id === dragId) {
        sim.move(x, y, x - lastX, y - lastY);
        lastX = x;
        lastY = y;
      }
    } else if (id === dragId) {
      dragId = null;
      sim.up();
    }
  },
  terrainWorkerSource: TERRAIN_WORKER_SOURCE,
  enableBackgroundTerrain() {
    backgroundTerrain = createTerrainBackground(work => {
      if (work.snapshot) {
        const { data, corner } = work.snapshot.ground;
        work = { ...work, snapshot: { ...work.snapshot, ground: { data: Array.from(data), corner: Array.from(corner) } } };
      }
      nativeTerrainRequest(JSON.stringify(work));
    });
  },
  /**
   * Metal could not allocate buffers for these resident meshes (their IDs). Forget them, as an eviction does, so
   * the next draw of each mesh re-sends its triangles instead of treating it as resident and leaving it invisible.
   */
  meshUploadFailed(ids) {
    for (const id of ids || []) {
      const batch = residentBatches[id - 1];
      if (!batch || batch.id !== id) continue;
      batch.mesh[BATCH] = undefined;
      meshTriangles -= batch.triangles;
      residentBatches[id - 1] = null;
      freeMeshIds.push(id);
    }
  },
  /** The Metal hearing map for the request in flight (1089 floats; empty without ray tracing). */
  hearingResult(values) {
    const pending = hearingPending;
    hearingPending = null;
    shaderCutaway = !!values && values.length === 1089;
    if (!pending || !values || values.length !== 1089 || typeof sim?.setTracedHearing !== "function") return;
    const blocked = new Uint8Array(HEARING_N * HEARING_N);
    for (let i = 0; i < blocked.length; i++) blocked[i] = values[i] > 0.5 ? 1 : 0;
    sim.setTracedHearing({
      originX: pending.originX, originY: pending.originY, spacing: HEARING_SPACING, n: HEARING_N, blocked,
      space: hearingSpace(values.slice(1024, 1088), pending.cave), at: Date.now(),
    });
    cutawayTarget = values[1088] > 0.5 ? 1 : 0;
  },
  /** The Metal acoustic grid for the request in flight (empty when Metal could not trace it). */
  acousticResult(samples) {
    const pending = acousticPending;
    acousticPending = null;
    if (!pending) return;
    if (pending.probe.impact) acousticLastImpact = pending.probe;
    if (!samples || samples.length !== 1024) return;
    if (acousticSpace !== pending.probe.space || performance.now() - pending.at > 350) return;
    const { source: [x, y, z], listener, unitsPerMeter } = pending.probe;
    const direct = Math.hypot(x - listener[0], y - listener[1], z - listener[2]) / unitsPerMeter;
    pending.accept(pending.probe, strongestReflection(Uint8Array.from(samples), direct));
  },
  terrainReady(reply) {
    const completed = reply ? JSON.parse(reply) : null;
    workerCells += completed?.cells.length ?? 0;
    backgroundTerrain?.finish(completed);
  },
  terrainStatus() {
    return backgroundTerrain && !backgroundTerrain.failed ? `background built ${workerCells} cells` : "synchronous";
  },
  grassTemplate: grassTemplate(),
  // Spatiotemporal blue noise (RG8): 16 slices of 64×64 stacked vertically. Slice 0 is an ordinary
  // blue-noise tile, so passes that read y & 63 still get one; traced GI steps a slice per frame.
  blueNoise: STBN_RG_B64,
  blueNoiseSize: STBN_SIZE,
  blueNoiseSlices: STBN_SLICES,
  /** Size in game pixels; safe-area insets in points (all 0: nothing to clear) and the points per game pixel. */
  resize(w, h, top, bottom, left, right, scale) {
    lastW = w;
    lastH = h;
    const clear = top || bottom || left || right;
    const hud = hostHud ?? (clear ? arcadeHud(cornerSafeInsets({ top, right, bottom, left }, { maxBottom: MAX_BOTTOM_RESERVE }), scale) : NO_HUD);
    // An empty side rail (the iPhone Duo's) holds only the camera at its top, which the top row clears.
    screenHud = edgeToEdge && right > left ? { ...hud, right: 0 } : hud;
    renderer.resize(w, h, screenHud);
  },
  down(x, y) { sim.down(x, y); },
  move(x, y, dx = 0, dy = 0) { sim.move(x, y, dx, dy); },
  up() { sim.up(); },
  key(code, down) { if (!paused) sim.setKey?.(code, down); },
  stick(x, y) { if (!paused) sim.setStick?.(x, y); },
  setController(mode) { sim?.setControllerConnected?.(mode); },
  /** Render one SFX event to mono Float32 PCM at `RATE` Hz for native AVAudioEngine playback. */
  renderSfx(key) {
    const [event, variant] = key.split("#");
    const takes = effectTakes(event);
    if (!takes.length) return null;
    return { rate: RATE, pcm: renderPcm(takes[Number(variant)] ?? takes[0], MASTER_RENDER_GAIN, RATE) };
  },
  /** Render one looping ambience bed to mono Float32 PCM at `BED_RATE` Hz for native AVAudioEngine playback,
   *  with its mix level (`LAYER_GAIN`) baked in, so the native player's volume is the game's 0–1 level. */
  renderAmbience(layer) {
    const pcm = renderAmbienceLoop(layer, undefined, BED_RATE);
    const gain = LAYER_GAIN[layer] ?? 1;
    for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
    return { rate: BED_RATE, pcm };
  },
  /** Render one looping stereo ambience bed (interleaved L/R Float32 PCM) with `LAYER_GAIN` baked in. */
  renderAmbienceStereo(layer) {
    const { left, right, rate } = renderAmbienceStereo(layer, undefined, BED_RATE);
    const gain = LAYER_GAIN[layer] ?? 1;
    const pcm = new Float32Array(left.length * 2);
    for (let i = 0; i < left.length; i++) {
      pcm[i * 2] = left[i] * gain;
      pcm[i * 2 + 1] = right[i] * gain;
    }
    return { rate, pcm };
  },
  /** Render one seamless stereo looping Nordic music track (interleaved L/R Float32 PCM at 22.05 kHz,
   *  dry — native AVAudioEngine applies hardware AVAudioUnitReverb so jitless tvOS renders ~10× faster). */
  renderMusic(trackId) {
    const { left, right, rate } = renderMusicTrack(trackId, BED_RATE, false);
    const pcm = new Float32Array(left.length * 2);
    for (let i = 0; i < left.length; i++) {
      pcm[i * 2] = left[i];
      pcm[i * 2 + 1] = right[i];
    }
    return { rate, pcm };
  },
  /** Render one stereo Nordic musical stinger (interleaved L/R Float32 PCM at 44.1 kHz). */
  renderStinger(stingerId) {
    const { left, right, rate } = renderMusicStinger(stingerId, MUSIC_RATE);
    const pcm = new Float32Array(left.length * 2);
    for (let i = 0; i < left.length; i++) {
      pcm[i * 2] = left[i];
      pcm[i * 2 + 1] = right[i];
    }
    return { rate, pcm };
  },
  setDaylight() { sim.setPhase("day"); },
  startBench() {
    bench = startBench(sim);
  },
  /** `--bench-night N`: night N from dusk to dawn, played by the autopilot; `--bench-minutes M` holds it M minutes. */
  startNightBench(day, minutes = 0) {
    bench = startNightBench(sim, day, minutes);
  },
  /** Prototype fixture (`--cave`): straight into the cavern from its mouth, by day. */
  setCave(wade) {
    if (sim.state === "title") sim.startGame("melee");
    sim.setPhase("day");
    sim.discoverCave();
    if (sim.caveEntrance) Object.assign(sim.hero, sim.caveEntrance);
    sim.enterCave();
    // `--cave-water`: stand the hero in the nearest pool, for checking water and wakes.
    const water = wade ? sim.cave?.world?.water ?? [] : [];
    let best = null, bestD = Infinity;
    for (const c of water) {
      const d = (c.x - sim.hero.x) ** 2 + (c.y - sim.hero.y) ** 2;
      if (d < bestD) { bestD = d; best = c; }
    }
    if (best) {
      sim.hero.x = best.x;
      sim.hero.y = best.y;
      sim.hero.z = sim.surfaceZ(best.x, best.y);
    }
  },
  /** Prototype fixture (`--realm`, Realms menu): a new day 10 run, in the dream camp ("camp") or just inside a realm. */
  setRealm(where, hero) {
    // "svartalfheim@F" stands before that realm's middle F mark (its room map's letters).
    const [id, mark] = where.split("@");
    cancelInput();
    bench = null;
    sim.standaloneSeed = 42;
    startOnDay(sim, 10, hero);
    // "camp" stays in the dream camp at the tree's roots.
    if (id !== "camp") enterRealm(sim, id);
    else {
      sim.fire.fuel = sim.fire.maxFuel;
      Object.assign(sim.hero, { x: sim.realmSystem.root.x, y: sim.realmSystem.root.y - 20 });
      sim.climbWorldTree();
    }
    const spots = mark && sim.realm?.rooms?.at(mark), at = spots?.[spots.length >> 1];
    if (!at) return;
    Object.assign(sim.hero, { x: at.x + 4, y: at.y - 28, z: at.z });
  },
  setCozyNight(exitAfterFrames) {
    if (sim.state === "title") {
      sim.standaloneSeed = 42;
      sim.startGame("melee");
    }
    sim.calm = true;
    sim.weather = "clear";
    sim.enemies.length = 0;
    if (enterCozyNight(0)) cozyExitFrames = exitAfterFrames;
  },
  setCozyCycle() { cozyCycleFrame = 0; },
  setTerrainWalk(edge) {
    terrainWalk = { x: sim.hero.x, y: sim.hero.y, frame: 0, edge };
    sim.calm = true;
    sim.weather = "clear";
  },
  disableRidgeCache() {
    const sample = renderer.heightAt.bind(renderer);
    renderer.heightAt = (x, y) => x < -BAKE_R || x >= BAKE_R || y < -BAKE_R || y >= BAKE_R
      ? sim.groundHeight(x, y) : sample(x, y);
  },
  /** The valley's weather, eased in at once (`--weather mist`). */
  setWeather(kind) {
    sim.weather = kind;
    renderer.fogK = kind === "mist" ? 1 : 0;
  },
  /** `part`: "" is the whole storm; "film" or "puddles" leaves only that on the ground, under a dry sky (to time each). */
  setWetGround(part) {
    sim.weather = part ? "clear" : "storm";
    renderer.wet = part === "puddles" ? 0 : 1;
    renderer.puddleLevel = part === "film" ? 0 : 1;
    renderer.rain = part ? 0 : 1;
  },
  frame(steps, alpha, residentRiver, residentMeshes, skipBlobShadows, metalSway, shadows, debug, point, pointView, flatTerrain) {
    const frameStart = performance.now();
    directionalShadows = shadows;
    shadowDebug = debug;
    pointShadows = point;
    pointDebug = pointView;
    uniforms[110] = 0;
    uniforms[187] = 0;
    shadowCasters = null;
    grass = null;
    puddleMap = null;
    uniforms[264] = 0;
    grassCount = 0;
    uniforms[108] = 0;
    profile.fill(0);
    const simStart = performance.now();
    if (cozyExitFrames > 0 && --cozyExitFrames === 0) sim.exitCozyMode();
    if (cozyCycleFrame >= 0) {
      // Hold the starting combat state between camera transitions.
      if (cozyCycleFrame === 120) enterCozyNight(0);
      if (cozyCycleFrame === 360) sim.exitCozyMode();
      if (cozyCycleFrame === 480) enterCozyNight(Math.PI / 2);
      if (cozyCycleFrame === 720) sim.exitCozyMode();
      cozyCycleFrame++;
      if (sim.cozyMode) for (let i = 0; i < steps; i++) sim.step();
    } else if (terrainWalk) {
      const ticks = Math.max(0, terrainWalk.frame++ - 60);
      if (terrainWalk.edge) {
        const route = ticks % 1100;
        const towardRim = Math.min(route, 1100 - route) / 550;
        sim.hero.x = terrainWalk.x + (WORLD_R - terrainWalk.x) * towardRim;
        sim.hero.y = terrainWalk.y + (WORLD_R - terrainWalk.y) * towardRim;
      } else {
        const route = ticks % 480;
        sim.hero.x = terrainWalk.x + Math.max(0, Math.min(route, 360 - route, 120)) * 1.5;
        sim.hero.y = terrainWalk.y + Math.max(0, Math.min(route - 120, 480 - route, 120)) * 1.5;
      }
      sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
    } else if (!paused && !sceneOnly) {
      for (let i = 0; i < steps; i++) {
        if (bench && bench.phase !== "done") {
          const b0 = performance.now();
          const entered = bench.enterMs;
          benchStep(sim, bench);
          // Cave generation is the game's cost (every player pays it), not the bot's.
          bench.botMs += performance.now() - b0 - (bench.enterMs - entered);
        }
        sim.step();
      }
    }
    if (couch && !paused) for (let i = 0; i < steps; i++) couch.step(lastW * (sim.couch?.view === "split" ? 2 : 1) / lastH);
    profile[0] = performance.now() - simStart;
    const simLoopMs = profile[0];
    let benchBotMs = 0;
    if (bench) {
      benchBotMs = bench.botMs;
      profile[0] -= benchBotMs;
      bench.botMs = 0;
    }
    const outboxStart = performance.now();
    if (!paused) outbox.afterSteps(arcadeFx(), true);
    const outboxMs = performance.now() - outboxStart;
    // A copy that draws no world has no moment of its own to start from.
    capturing = !!renderer.wordsOnly;
    mode2d = false;
    flatLand = flatTerrain;
    terrainUpdates.length = 0;
    terrainRemovals.length = 0;
    riverSeen = false;
    riverDirty = false;
    overlay.size = 0;
    world.size = 0;
    newMeshes.length = 0;
    const fb = activeFB();
    currentFB = fb;
    if (fb) {
      // The test harness attaches a span-only recorder to the game's existing profiler hook.
      // Only while the perf overlay shows or a bench runs: otherwise nobody reads the spans.
      fb.prof = profiling() ? profiler : null;
      fb.gpuOnly = true;
      fb.shaderCutaway = shaderCutaway;
      fb.overheadDeckCutaway = false;
      fb.captureGpuTriangle = captureWorldTriangle;
      fb.captureGpuQuad = captureWorldQuad;
      fb.prepareTerrainBlock = packTerrainBlock;
      fb.terrainBackground = backgroundTerrain;
      fb.shadowSlots = point ? 1 : 0;
      // The native shadows replace blobs. Decals still draw before the blob-shadow gate.
      fb.shadowActive = skipBlobShadows;
      fb.drawResidentRiver = residentRiver ? captureRiver : undefined;
      fb.drawResidentMesh = residentMeshes ? (metalSway ? captureMesh : captureRigidMesh) : undefined;
    }
    const drawStart = performance.now();
    if (sceneOnly) renderer.draw(0, true);
    else renderer.draw(alpha);
    const drawMs = performance.now() - drawStart;
    outbox.afterDraw(arcadeFx(), paused);
    outbox.ambience(performance.now(), paused);
    // At the top of the title screen the Apple TV's Menu button belongs to the system (Home).
    const menuRoot = sim.state === "title" && !sim.attract?.guest && !sim.showSettings && !sim.felag?.open && !sim.confirmNewRun && (sim.titleFocus ?? "class") === "class";
    if (menuRoot !== lastMenuRoot) {
      lastMenuRoot = menuRoot;
      postHost({ type: "menuRoot", root: menuRoot });
    }
    if (probe !== undefined) {
      postHost({ type: "frame", probe });
      probe = undefined;
    }
    const space = sim.cave ? "cave" : sim.realm?.kind ?? "";
    const demo = sim.attract?.guest;
    const cut = space !== wasSpace || mode2d !== was2d || demoWorld !== demo?.worldVersion;
    demoWorld = demo?.worldVersion;
    wasSpace = space;
    was2d = mode2d;
    if (renderer.wordsOnly) return { profile: null, uniforms, wordsOnly: true, overlay: overlay.view(), cut: true };
    if (mode2d) {
      uniforms[43] = 0;
      uniforms[108] = 0;
      uniforms[110] = 0;
      uniforms[187] = 0;
      batches.length = 0;
      packedInstances.size = 0;
      billboards.size = 0;
      return { profile: profiling() ? Array.from(profile) : null, uniforms, extraLights: null, cut,
        terrainUpdates, terrainRemovals,
        river: null, world: world.view(), overlay: overlay.view(),
        newMeshes, instances: packedInstances.view(), batches, shadowCasters: null, grass: null, grassCount: 0, puddleMap: null,
        post: null, grade: null, hasGrade: false, gradeSat: 1,
        sky: null, fog: null,
        backdrop: surf2d.pixels, backdropW: surf2d.w, backdropH: surf2d.h,
        bloomWide: 0, focus: null, billboards: billboards.view(), foam: 0, gi: 1 };
    }
    const packStart = performance.now();
    packInstances();
    packBillboards(fb.gpuBillboards);
    if (!riverSeen && riverVersion !== -1) {
      riverVersion = -1;
      river.size = 0;
      riverDirty = true;
    }
    const post = fb.gpuPost;
    const acoustic = requestAcoustics(fb);
    const hearing = requestHearing();
    // A known overhead deck also opens the cutaway when the hearing ray misses an edge.
    const deckTarget = shaderCutaway && fb.overheadDeckCutaway ? 1 : 0;
    deckCutaway += (deckTarget - deckCutaway) * 0.18;
    cutaway += (Math.max(cutawayTarget, deckTarget) - cutaway) * 0.12;
    const hero = sim?.attract?.guest?.hero ?? sim?.hero;
    const backdrop = fb.customBackdrop ? new Uint8Array(fb.buf32.buffer, fb.buf32.byteOffset, fb.w * fb.h * 4) : null;
    return { profile: profiling() ? Array.from(profile) : null, uniforms, extraLights: uniforms[43] > 8 ? extraLights : null, cut,
      captureState: sceneOnly ? JSON.stringify(renderer.captureState()) : null,
      terrainUpdates, terrainRemovals,
      river: riverDirty ? river.view() : null, world: world.view(), overlay: overlay.view(),
      newMeshes, instances: packedInstances.view(), batches, shadowCasters, grass, grassCount, puddleMap,
      // Lights that get a traced shadow ray: caves hold many torches close together, where the two
      // strongest carry the shadows you see and four rays a pixel cost most of the cave's GPU time.
      shadowRays: sim?.cave || sim?.realm ? 2 : 4,
      // What the scene held, for the bench's slowest-GPU-frame lines.
      gpuNote: bench ? `${sim.enemies.filter(e => e.hp > 0 && Math.hypot(e.x - sim.hero.x, e.y - sim.hero.y) < 200).length} foes near · ${sim.particles?.length ?? 0} particles · ${fb.gpuOverlays?.length ?? 0} weather bits` : null,
      // Balanced draws only this prefix of the tufts, as WebGL does.
      grassBalancedCount: grassCount ? Math.min(grassCount, fb.gpuGrassBalancedCount ?? grassCount) : 0,
      // The same grade and post settings WebGL's composite and TAA finish read.
      post: post ? [post.bloom, post.vignette, post.grain, post.seed] : null,
      grade: changedGrade(fb.gradeLUT), hasGrade: !!fb.gradeLUT, gradeSat: fb.gradeSat,
      sky: packSky(fb), fog: packFogExtra(fb),
      backdrop, backdropW: backdrop ? fb.w : 0, backdropH: backdrop ? fb.h : 0,
      bloomWide: fb.bloomWide ?? 0,
      drawMs, packMs: performance.now() - packStart, newMeshCount: newMeshes.length,
      outboxMs, preSimMs: simStart - frameStart, totalMs: performance.now() - frameStart, simLoopMs, steps,
      bench: bench?.phase ?? null, benchNote: bench ? [bench.note, bench.enterMs ? `cave generated in ${bench.enterMs.toFixed(0)} ms` : null,
        bench.region ? `reached ${bench.region}${bench.bossSeen ? " (guardian fought)" : ""}` : null, bench.replans ? `${bench.replans} walk replans` : null]
        .filter(Boolean).join("; ") || null : null, benchBotMs,
      focus: fb.focus && !fb.customBackdrop ? [fb.focus.dist, fb.focus.amount] : null, billboards: billboards.view(), foam: fb.waterFoam, gi: post?.gi ?? fb.giGain ?? 1,
      // Where the GI probe grid centres: the hero, in games that have one.
      acoustic, hearing,
      puddleLevel: fb.gpuLandWetness?.level ?? 0, rain: fb.gpuLandWetness?.rain ?? 0, aurora: fb.skyAurora ?? 0,
      heat: fb.heatHaze ? Array.from(fb.heatHaze) : null,
      cutaway: hero && cutaway > 0.01 ? [hero.x, hero.y, hero.z + 7, cutaway] : null,
      deckCutaway,
      probeCenter: hero ? [hero.x, hero.y, hero.z ?? 0] : null };
  }
};
