/**
 * Inside the World Tree, drawn: the dream camp at its roots (the reflected
 * hearth, the tent, the doorway back out and the first branch), then the
 * Bifröst, a bridge of light over the void that only shows (and only holds)
 * where the ember's glow reaches, with the rune posts, Heimdall's gate, the
 * snuffers, and the HUD. The rules are in `systems/realm.ts`; the layout in
 * `bifrost.ts`.
 *
 * Built like the cavern's pass: it owns the frame from sky to HUD.
 */
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly } from "../../../pixel/lowpoly";
import { INK } from "../../../pixel/painter";
import { type Cam3D, makeCam3D, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { hash2, mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import {
  BRANCH_FROM, BRANCH_HALF, BRIDGE_LEN, centerX, deckZ, DREAM, DREAM_DOOR, DREAM_TENT, GATE_FROM, halfWidth, heading,
  HEIMDALL_Y, HOLES, POSTS, postSpot, progressAt, spanAt,
} from "../../bifrost";
import { EMBER_MAX, EMBER_STEP, HEARTH_KEEP, POST_COST, VOID_GUST_WARN } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";

/** Deck pieces: this long along the bridge, each cut into six bands of colour across it. */
const PIECE = 12;
const BANDS = ["#ff5f6b", "#ffa24a", "#ffe066", "#72e08e", "#5ab4ff", "#b07cff"] as const;
/** How far a lit post's own glow shows the deck round it. */
const POST_GLOW = 95;

const pieceMeshes = new Map<number, Mesh3D>();
let postMesh: Mesh3D | null = null;
let gateMesh: Mesh3D | null = null;
let heimdallMesh: Mesh3D | null = null;
let campMesh: Mesh3D | null = null;
let doorMesh: Mesh3D | null = null;

const ROOT_BARK = { c: "#5b5162", top: "#6e7a5a", topAt: 0.7, vary: 0.1 };

/**
 * The dream camp's ground and the roots that wall it in, built round the
 * reflected hearth (`DREAM`), with the first branch out to the bridge's start.
 * The side toward the camera (−y) stays open, and so does the branch's way out (+y).
 */
function getCampMesh(): Mesh3D {
  if (campMesh) return campMesh;
  const m = new LowPoly(mulberry32(0x44524541));
  m.seg([0, 0, -10], [0, 0, 0], DREAM.r + 4, DREAM.r + 4, 20, { c: "#2f2a36", top: "#3f4a35", topAt: 0.8, vary: 0.12 });
  // Moss and leaf-litter patches.
  const roll = mulberry32(0x4d4f5353);
  for (let i = 0; i < 26; i++) {
    const a = roll() * Math.PI * 2, r = 20 + roll() * (DREAM.r - 26);
    m.box(Math.cos(a) * r, Math.sin(a) * r, -0.2, 6 + roll() * 10, 5 + roll() * 8, 0.6, { c: roll() < 0.5 ? "#4a5a3a" : "#3a3346", vary: 0.1 }, roll() * 3);
  }
  // Great roots rising out of the clearing's edge, curving up and over.
  for (let deg = -20; deg <= 200; deg += 22) {
    if (Math.abs(deg - 90) < 32) continue;
    const a = deg * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const r0 = DREAM.r - 4, r1 = DREAM.r + 28, r2 = DREAM.r + 6;
    const h = 70 + roll() * 50;
    m.seg([ca * r0, sa * r0, -6], [ca * r1, sa * r1, h * 0.55], 11, 8, 7, ROOT_BARK);
    m.seg([ca * r1, sa * r1, h * 0.55], [ca * r2, sa * r2, h], 8, 5, 7, ROOT_BARK);
    m.seg([ca * (r0 - 6), sa * (r0 - 6), 0], [ca * (r0 - 30), sa * (r0 - 30), -4], 4, 1.5, 5, { c: "#4a4250", vary: 0.08 });
  }
  campMesh = m.build();
  return campMesh;
}

/** The doorway back out: two roots arching over a pale glimpse of the valley, built facing local −y. */
function getDoorMesh(): Mesh3D {
  if (doorMesh) return doorMesh;
  const m = new LowPoly(mulberry32(0x444f4f52));
  for (const side of [-1, 1]) {
    m.seg([side * 22, 4, -3], [side * 13, 2, 22], 7, 5, 7, ROOT_BARK);
    m.seg([side * 13, 2, 22], [side * 1, 4, 32], 5, 4, 7, ROOT_BARK);
  }
  doorMesh = m.build();
  return doorMesh;
}

/** One piece of deck, from `i * PIECE` along the bridge, centred on its own middle. */
function getPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x42494652 + i));
  const y0 = i * PIECE, mid = y0 + PIECE / 2;
  const theta = heading(mid);
  const rx = Math.cos(theta), ry = -Math.sin(theta);
  const half = halfWidth(mid);
  const platform = half > 20;
  if (platform) {
    // A carved stone landing, rimmed with light at its edges.
    m.box(0, 0, -3, half * 2, PIECE + 0.4, 3, { c: "#3d3a57", vary: 0.12 }, -theta);
    for (const side of [-1, 1]) {
      m.box(rx * side * (half - 1.5), ry * side * (half - 1.5), -0.6, 3, PIECE + 0.4, 1, { c: side < 0 ? BANDS[0] : BANDS[5], vary: 0 }, -theta);
    }
  } else {
    const w = (half * 2) / BANDS.length;
    for (let b = 0; b < BANDS.length; b++) {
      const lo = -half + b * w, hi = lo + w;
      const broken = HOLES.some(h => h.y1 > y0 && h.y0 < y0 + PIECE && h.hi > lo && h.lo < hi);
      if (broken) continue;
      const o = (lo + hi) / 2;
      m.box(rx * o, ry * o, -2, w - 0.3, PIECE + 0.4, 2, { c: BANDS[b], vary: 0.05 }, -theta);
    }
  }
  const mesh = m.build();
  pieceMeshes.set(i, mesh);
  return mesh;
}

function getPostMesh(): Mesh3D {
  if (postMesh) return postMesh;
  const m = new LowPoly(mulberry32(0x504f5354));
  const stone = { c: "#4d4b66", top: "#6a6788", topAt: 0.6, vary: 0.1 };
  m.seg([0, 0, -2], [0, 0, 28], 3.8, 3, 6, stone);
  m.box(0, 0, 27, 9, 9, 3, { c: "#3a302c", vary: 0.06 });
  m.box(0, 0, -2, 10, 10, 3, stone);
  postMesh = m.build();
  return postMesh;
}

/** Two gold-stone pillars and a lintel over Heimdall's platform. */
function getGateMesh(): Mesh3D {
  if (gateMesh) return gateMesh;
  const m = new LowPoly(mulberry32(0x47415445));
  const gold = { c: "#c9b277", top: "#e7d79c", topAt: 0.6, vary: 0.08 };
  for (const side of [-1, 1]) m.seg([side * 38, 0, -2], [side * 36, 0, 78], 6, 5, 8, gold);
  m.box(0, 0, 76, 92, 10, 8, gold);
  m.box(0, 0, 84, 70, 8, 5, gold);
  gateMesh = m.build();
  return gateMesh;
}

/** The watcher of the bridge: armoured in white and gold, a horn at his hip, facing the climb (−y). */
function getHeimdallMesh(): Mesh3D {
  if (heimdallMesh) return heimdallMesh;
  const m = new LowPoly(mulberry32(0x48454944));
  const armour = { c: "#d9d2c0", vary: 0.06 };
  const gold = { c: "#d8b84a", vary: 0.05 };
  for (const side of [-1, 1]) m.box(side * 2.2, 0, 0, 2.6, 3, 14, armour);
  m.box(0, 0, 13, 9.5, 5, 14, { c: "#ece2c8", vary: 0.04 });
  m.box(0, 2.6, 9, 11, 1.4, 19, { c: "#2e4a7a", vary: 0.05 });
  for (const side of [-1, 1]) m.box(side * 6, 0, 17, 2.6, 2.6, 10, armour);
  m.box(0, 0, 27, 4.8, 4.8, 5.4, { c: "#d9b08c", vary: 0.04 });
  m.box(0, 0, 31.6, 5.6, 5.6, 2.6, gold);
  for (const side of [-1, 1]) m.seg([side * 2.8, 0, 32.5], [side * 5.5, 1, 37], 0.9, 0.2, 4, gold);
  // Gjallarhorn at his hip, and his spear.
  m.seg([5.4, -1, 15], [8.6, -2.5, 21], 1.5, 0.6, 6, { c: "#e8d090", vary: 0 });
  m.seg([-7.5, -1.5, -1], [-7.5, -1.5, 44], 0.6, 0.5, 4, { c: "#b8bcc8", vary: 0 });
  m.seg([-7.5, -1.5, 44], [-7.5, -1.5, 49], 1.4, 0, 4, gold);
  heimdallMesh = m.build();
  return heimdallMesh;
}

type BifrostFrame = FrameCtx;

export function drawBifrost(f: BifrostFrame): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const prof = fb.prof;
  prof?.begin("setup");
  const caught = realm.catchT > 0;
  // A missed step fades to the void and back while the light carries the hero to the last post.
  const fade = caught ? 1 - Math.abs(realm.catchT - 22) / 22 : 0;

  const lookY = hero.y + 30;
  const cam = makeCam3D(
    { x: centerX(hero.y - 100) * 0.35 + hero.x * 0.65, y: hero.y - 104, z: hero.z + 112 },
    { x: hero.x, y: lookY, z: hero.z + 4 },
    fb.w, fb.h, 50, 8, 760,
  );
  f.cam = cam;
  f.lastCam = cam;
  f.stepFlashes();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.mist = null;
  fb.waterScale = 1;
  fb.overheadDeckCutaway = false;
  fb.fogR = 26; fb.fogG = 20; fb.fogB = 52;
  fb.fogStart = 300; fb.fogEnd = 720;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = s.calm ? 0.6 : 1;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(10, 8, 30, fb.fogR, fb.fogG, fb.fogB, 0.4);

  // The ember lights the way; lit posts and Heimdall's gate light their own.
  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const sway = s.calm ? 0 : Math.sin(s.animT * 0.1) * 0.35;
  const lanternX = hero.x + fwdX * 1.5 + rightX * (5.6 + sway);
  const lanternY = hero.y + fwdY * 1.5 + rightY * (5.6 + sway);
  const lanternZ = hero.z + 8.8 + (s.calm ? 0 : Math.sin(hero.walkPhase * 2) * 0.45);
  const light = rs.light;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const points: RigPointLight[] = [{
    x: lanternX + rightX * 3.7, y: lanternY + rightY * 3.7, z: lanternZ + 2.2,
    r: 1, g: 0.72 + 0.1 * emberK, b: 0.45, intensity: 0.7 + 0.6 * emberK, range: Math.max(30, light), shadow: 1, shadowHole: 3,
  }];
  POSTS.forEach((_, i) => {
    if (!rs.litPosts[i]) return;
    const p = postSpot(i);
    if (Math.abs(p.y - hero.y) > 500) return;
    points.push({ x: p.x, y: p.y, z: p.z + 34, r: 1, g: 0.78, b: 0.5, intensity: 1.2, range: 120 });
  });
  const gate = { x: centerX(HEIMDALL_Y), y: HEIMDALL_Y, z: deckZ(HEIMDALL_Y) };
  if (gate.y - hero.y < 620) points.push({ x: gate.x, y: gate.y - 10, z: gate.z + 40, r: 0.85, g: 0.8, b: 1, intensity: 1.6, range: 170 });
  // The reflected hearth burns as bright as the real one in the valley.
  const fire = s.fire;
  const fireK = fire.lit ? clamp(fire.fuel / 100, 0, 1) : 0;
  const nearCamp = hero.y < 420;
  if (nearCamp && fireK > 0) {
    const flick = s.calm ? 1 : 0.92 + 0.08 * Math.sin(s.animT * 0.23);
    points.push({ x: DREAM.x, y: DREAM.y, z: 14, r: 1, g: 0.66, b: 0.38, intensity: (0.9 + 0.8 * fireK) * flick, range: 90 + 110 * fireK, shadow: 1 });
  }
  if (nearCamp) points.push({ x: DREAM_DOOR.x - 6, y: DREAM_DOOR.y, z: 14, r: 0.7, g: 0.9, b: 0.75, intensity: 0.7, range: 60 });
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.18, ambientG: 0.15, ambientB: 0.32,
    groundR: 0.1, groundG: 0.08, groundB: 0.2,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.12, sunG: 0.1, sunB: 0.22,
    points: points.slice(0, fb.gpuOnly ? 16 : 8),
  });
  prof?.end("setup");

  prof?.begin("terrain");
  // Motes drifting in the void, above and below the bridge: the only sense of how far there is to fall.
  drawVoid(f, cam, hero.y);
  if (nearCamp) drawDreamCamp(f, cam, fireK);
  if (fade < 0.6) {
    // The deck shows only inside a glow: the ember's, a lit post's, or the landings at either end.
    const from = Math.max(0, Math.floor((hero.y - 150) / PIECE));
    const to = Math.min(Math.ceil((BRIDGE_LEN + 40) / PIECE), Math.floor((hero.y + 520) / PIECE));
    for (let i = from; i <= to; i++) {
      const mid = i * PIECE + PIECE / 2;
      const cx = centerX(mid), cz = deckZ(mid);
      let k = light > 0 ? 1 - clamp((Math.hypot(cx - hero.x, mid - hero.y) - light * 0.75) / (light * 0.35), 0, 1) : 0;
      if (mid < 70 || mid >= GATE_FROM - 20) k = Math.max(k, 0.8);
      POSTS.forEach((p, j) => {
        if (rs.litPosts[j]) k = Math.max(k, 1 - clamp((Math.abs(mid - p) - POST_GLOW * 0.6) / (POST_GLOW * 0.4), 0, 1));
      });
      if (k <= 0.02) continue;
      fb.drawMesh(cam, getPiece(i), cx, mid, cz, 0, 1, 0.6 + 0.4 * k, 0.15 + 0.3 * k);
    }
  }
  prof?.end("terrain");

  prof?.begin("props");
  POSTS.forEach((_, i) => {
    const p = postSpot(i);
    if (p.y < hero.y - 160 || p.y > hero.y + 560) return;
    fb.drawMesh(cam, getPostMesh(), p.x, p.y, p.z, 0, 1, rs.litPosts[i] ? 1.1 : 0.7);
    if (rs.litPosts[i]) {
      drawVoxelFlame(fb, cam, { x: p.x, y: p.y, baseZ: p.z + 30, size: 0.55, heat: 0.9, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
    } else {
      // Its runes stir as the ember comes near.
      const near = clamp(1 - (Math.hypot(p.x - hero.x, p.y - hero.y) - 30) / 60, 0, 1);
      if (near > 0) glowBox(fb, cam, p.x, p.y, p.z + 14, 1.2, 4.5, Math.round(120 + 80 * near), Math.round(100 + 60 * near), 255);
    }
  });
  if (gate.y - hero.y < 640) {
    fb.drawMesh(cam, getGateMesh(), gate.x, gate.y + 14, gate.z, 0, 1, 1.15, 0.2);
    fb.drawMesh(cam, getHeimdallMesh(), gate.x, gate.y, gate.z, 0, 1.35, 1.2);
  }
  prof?.end("props");

  prof?.begin("actors");
  if (fade < 0.6) {
    const look = evaluateHero(f);
    drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
    drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
    const hipX = hero.x + fwdX * 1.2 + rightX * 4.2, hipY = hero.y + fwdY * 1.2 + rightY * 4.2, hipZ = hero.z + 10.6 - 6 * look.down;
    fb.drawRibbon(cam, hipX, hipY, hipZ, lanternX, lanternY, lanternZ + 2, 0.45, 68, 56, 50, 255);
    fb.drawBox(cam, lanternX - 1.1, lanternY - 1.1, lanternZ - 1.5, lanternX + 1.1, lanternY + 1.1, lanternZ - 0.8, 58, 48, 44);
    fb.drawBox(cam, lanternX - 1.2, lanternY - 1.2, lanternZ + 1.6, lanternX + 1.2, lanternY + 1.2, lanternZ + 2.3, 58, 48, 44);
    if (realm.ember > 0) {
      drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
    }
  }
  // Snuffers: pale, cold flames.
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const flick = s.calm ? 0 : Math.sin(s.animT * 0.3 + e.id) * 0.8;
    const hit = e.hitFlash > 0;
    const [r, g, b] = hit ? [255, 255, 255] : [168, 196, 232];
    glowBox(fb, cam, e.x, e.y, e.z + 2, 3.2, 3.4 + flick * 0.5, r, g, b);
    glowBox(fb, cam, e.x, e.y, e.z + 6 + flick, 1.8, 2.4, hit ? 255 : 226, hit ? 255 : 240, 255);
    glowBox(fb, cam, e.x, e.y, e.z + 9.5 + flick, 0.9, 1.4, 120, 140, 190);
  }
  // The render side owns the death queue; a snuffer just goes out (its burst is the sim's).
  s.deaths.length = 0;
  for (const p of s.projectiles) {
    fb.drawRibbon(cam, p.x - p.vx * 2, p.y - p.vy * 2, p.z - p.vz * 2, p.x, p.y, p.z, 2, 130, 239, 223, 235);
  }
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const size = Math.max(0.6, p.size * 0.45);
    if (p.kind === "smoke") fb.stipple = true;
    fb.drawBox(cam, p.x - size, p.y - size, p.z - size, p.x + size, p.y + size, p.z + size, r, g, b);
    fb.stipple = false;
  }
  prof?.end("actors");

  prof?.begin("post");
  if (f.tryGpuPost()) {
    prof?.end("post");
  } else {
    f.applyPost();
    prof?.end("post");
    prof?.begin("blit");
    f.blitFB(fb);
    prof?.end("blit");
  }

  prof?.begin("world-overlay");
  for (const p of s.pops) {
    const point = f.toScreen2D(cam, p.x, p.y, p.z);
    if (point) f.textC(p.text, point.x, point.y, p.color);
  }
  prof?.end("world-overlay");
  prof?.begin("hud");
  drawBifrostHud(f, fade);
  prof?.end("hud");
}

/** The dream camp: ground and roots, the reflected hearth, the tent, the doorway, and the branch out. */
function drawDreamCamp(f: BifrostFrame, cam: Cam3D, fireK: number): void {
  const s = f.sim, fb = f.fb;
  fb.drawMesh(cam, getCampMesh(), DREAM.x, DREAM.y, 0, 0, 1, 0.95, 0.06);
  // The branch: bark planks from the clearing's edge to the bridge's start landing.
  for (let y = BRANCH_FROM; y < 0; y += 12) {
    const mid = y + 6, cx = centerX(mid);
    fb.drawBox(cam, cx - BRANCH_HALF, mid - 6.3, -4, cx + BRANCH_HALF, mid + 6.3, 0, 84, 70, 76);
    fb.drawBox(cam, cx - BRANCH_HALF - 2, mid - 6.3, -10, cx + BRANCH_HALF + 2, mid + 6.3, -4, 64, 54, 62);
  }
  // The tent, as it stands at home.
  fb.drawMesh(cam, f.tentMesh, DREAM_TENT.x, DREAM_TENT.y, 0, Math.PI / 2, 1, 0.9);
  // The reflected hearth: the camp's own fire pit, with the real fire's flame in it.
  fb.drawMesh(cam, s.fire.lit ? f.pitLit : f.pitUnlit, DREAM.x, DREAM.y, 0, 0, 1, 0.95);
  if (fireK > 0) {
    drawVoxelFlame(fb, cam, { x: DREAM.x, y: DREAM.y, baseZ: 3, size: 0.45 + 0.6 * fireK, heat: 0.55 + 0.45 * fireK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
  }
  // The doorway back out, facing the hearth, with the valley's daylight between its roots.
  fb.drawMesh(cam, getDoorMesh(), DREAM_DOOR.x, DREAM_DOOR.y, 0, Math.PI / 2, 1, 1);
  const pulse = s.calm ? 1 : 0.85 + 0.15 * Math.sin(s.animT * 0.05);
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 200;
  fb.drawBox(cam, DREAM_DOOR.x - 5, DREAM_DOOR.y - 10, 0, DREAM_DOOR.x - 3, DREAM_DOOR.y + 10, 24,
    Math.round(150 * pulse), Math.round(210 * pulse), Math.round(160 * pulse), false, 1);
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** A small self-lit box, unaffected by the scene's lights. */
function glowBox(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, half: number, tall: number, r: number, g: number, b: number): void {
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 220;
  fb.drawBox(cam, x - half, y - half, z - tall / 2, x + half, y + half, z + tall / 2, r, g, b, false, 1);
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** Motes in the void round the bridge, fixed to the bridge so they slide by as the hero walks. */
function drawVoid(f: BifrostFrame, cam: Cam3D, y: number): void {
  const fb = f.fb;
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 180;
  const first = Math.floor((y - 160) / 40), last = Math.floor((y + 560) / 40);
  for (let c = first; c <= last; c++) {
    for (let k = 0; k < 3; k++) {
      const side = hash2(c, k, 11) < 0.5 ? -1 : 1;
      const lat = side * (45 + hash2(c, k, 12) * 210);
      const my = c * 40 + hash2(c, k, 13) * 40;
      const mz = deckZ(my) - 140 + hash2(c, k, 14) * 300;
      const mx = centerX(my) + lat;
      const tone = hash2(c, k, 15);
      const sz = 0.6 + tone * 0.9;
      const r = tone < 0.33 ? 200 : tone < 0.66 ? 150 : 255;
      const g = tone < 0.33 ? 170 : tone < 0.66 ? 210 : 220;
      fb.drawBox(cam, mx - sz, my - sz, mz - sz, mx + sz, my + sz, mz + sz, r, g, 255, false, 1);
    }
  }
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** The climb's HUD: where on the bridge, the ember, health, and the post or the way down. */
function drawBifrostHud(f: BifrostFrame, fade: number): void {
  const s = f.sim, realm = s.realm!, rs = s.realmSystem;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#c8b4ff";
  f.band(0, top + 30, 0.65);
  const span = spanAt(s.hero.y);
  const camp = rs.inCamp;
  const where = s.hero.y >= GATE_FROM ? "HEIMDALL'S GATE" : span ? `SPAN ${span.index}/6` : "THE FIRST BRANCH";
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(camp ? "THE ROOTS OF THE WORLD TREE" : `THE BIFROST · ${where}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  // The ember: what is left in the lantern (in the camp, out of what it holds), and whether a post's warmth holds it.
  const k = clamp(realm.ember / Math.max(1, camp ? EMBER_MAX : realm.emberMax), 0, 1);
  const label = camp ? `LANTERN ${Math.ceil(realm.ember)}/${EMBER_MAX} · HEARTH ${Math.round(s.fire.fuel)}`
    : rs.warm ? `EMBER ${Math.ceil(realm.ember)} · WARM` : `EMBER ${Math.ceil(realm.ember)}`;
  f.text(label, lx, top + 10, !camp && k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#1c1630");
  f.rect(bx, top + 11, Math.round(bw * k), 4, !camp && k < 0.25 ? "#ff6b4a" : "#ffb347");
  // How far along the bridge, with a tick per post.
  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#1c1630");
  f.rect(lx, top + 21, Math.round(pw * progressAt(s.hero.y)), 2, accent);
  POSTS.forEach((p, i) => {
    const x = lx + Math.round(pw * progressAt(p));
    f.rect(x - 1, top + 19, 2, 6, rs.litPosts[i] ? "#ffd58c" : "#5b5478");
  });

  let y = top + 34;
  if (s.bannerTimer > 0) {
    f.bannerBar(y, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
    y += 16;
  }
  if (rs.needsEmber) {
    const text = "TAKE AN EMBER AT THE HEARTH TO CROSS";
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, "#ffb347");
    y += 14;
  }
  if (realm.gustWarn > 0 && !camp) {
    const sheltered = POSTS.some((_, i) => Math.hypot(postSpot(i).x - s.hero.x, postSpot(i).y - s.hero.y) <= 42);
    const text = sheltered ? "GUST COMING · THE POST SHELTERS YOU" : "GUST COMING · GET TO A POST";
    const flash = !s.calm && ((s.t >> 3) & 1) === 1;
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, flash ? "#ffffff" : sheltered ? accent : "#ff9e44");
    // Wind lines across the screen as it nears.
    if (!s.calm) {
      const kk = 1 - realm.gustWarn / VOID_GUST_WARN;
      for (let i = 0; i < 4 + Math.round(kk * 8); i++) {
        const ly = Math.round(y + 16 + ((i * 53) % Math.max(1, f.H - y - 60)));
        const len = 14 + ((i * 29) % 22);
        const lx2 = f.W - ((s.t * (5 + (i % 3) * 2) + i * 71) % (f.W + len));
        f.rect(lx2, ly, len, 1, "#b9a8e8", 0.35 + 0.4 * kk);
      }
    }
  }
  if (fade > 0) {
    f.rect(0, 0, f.W, f.H, "#120c24", clamp(fade, 0, 1));
    if (fade > 0.5) f.textC("THE LIGHT CATCHES YOU", f.W / 2, f.H / 2 - 4, accent);
    return;
  }
  if (s.showSheet || s.showSettings) return;
  const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
  if (rs.postToLight >= 0) {
    const can = rs.canLightPost;
    f.bevelButton(s.feedButtonRect(), can ? `LIGHT THE RUNE POST (-${POST_COST} EMBER)` : "TOO LITTLE EMBER TO LIGHT IT", {
      shape: "chamfer", bg: can ? "#5a3a1c" : "#2a2436", accent: can ? "#ffd58c" : "#6b6380", fg: can ? "#fff2a0" : "#9b93b0",
      keyBadge: can ? kbE : null, disabled: !can, pulse: can && !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
    });
  } else if (rs.atHearth) {
    const blocked = rs.takeBlocked;
    f.bevelButton(s.feedButtonRect(), blocked === "full" ? "THE LANTERN IS FULL"
      : blocked === "hearth" ? `THE HEARTH MUST KEEP ${HEARTH_KEEP}`
      : `TAKE AN EMBER · +${EMBER_STEP} TO THE LANTERN`, {
      shape: "chamfer", bg: blocked ? "#2a2436" : "#5a3a1c", accent: blocked ? "#6b6380" : "#ffb35c", fg: blocked ? "#9b93b0" : "#fff2a0",
      keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atDoor) {
    f.bevelButton(s.feedButtonRect(), realm.ember > 0 ? "GO BACK OUT · RETURN THE EMBER" : "GO BACK OUT TO THE VALLEY", {
      shape: "chamfer", bg: "#2b2a44", accent, fg: "#f4efff", keyBadge: kbE, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
