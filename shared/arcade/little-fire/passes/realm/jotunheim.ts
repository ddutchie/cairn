/**
 * Jötunheim, the giants' hills, rendered: twilight highlands framed by craggy
 * granite ridges, chunky voxel sleeping giants that wake with glowing amber
 * eyes and a telegraphed ground slam when open lantern light touches them, and
 * the friendly Giantess beside her warm hearth at the Giant's Hall.
 */
import { trailSigns, trailTile } from "./trail";
import { jTrail } from "../../jotunheim";
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { INK } from "../../../pixel/painter";
import { makeCam3D, meshFromModel, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import {
  GIANTS, onJotunheim, giantSpot, HALL_Y, hallSpot, jCenterX, jFloorZ, jHalfWidth, jProgressAt, jStretchAt, JOTUNHEIM_LEN,
} from "../../jotunheim";
import { GIANT_SLAM_RADIUS, GIANT_SLAM_WARN } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, flushRealmDeaths, lanternFlicker } from "./shared";

type V3 = [number, number, number];

const PIECE = 24;
const RIDGE: FaceStyle = { c: "#4b4c42", top: "#5c614c", topAt: 0.55, vary: 0.07 };
const CRAG: FaceStyle = { c: "#46424c", top: "#6b6672", topAt: 0.62, vary: 0.09 };
const PATH: FaceStyle = { c: "#787062", top: "#948a78", topAt: 0.6, vary: 0.06 };
const TIMBER: FaceStyle = { c: "#5a3d2a", vary: 0.07 };

const pieceMeshes = new Map<number, Mesh3D>();
let giantSleepMesh: Mesh3D | null = null;
let giantAwakeMesh: Mesh3D | null = null;
let giantessMesh: Mesh3D | null = null;
let hallMesh: Mesh3D | null = null;

function getRidgePiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x4a4f544e + i), true);
  const y0 = i * PIECE, y1 = y0 + PIECE, mid = y0 + PIECE * 0.5;
  const cx0 = jCenterX(y0), cx1 = jCenterX(y1), cxm = jCenterX(mid);
  const z0 = jFloorZ(y0), z1 = jFloorZ(y1), zm = jFloorZ(mid);
  const hw0 = jHalfWidth(y0), hw1 = jHalfWidth(y1);
  const lp = (wx: number, wy: number, wz: number): V3 => [wx - cxm, wy - mid, wz - zm];

  const cols = 4;
  for (let c = 0; c < cols; c++) {
    const f0 = -1 + (c / cols) * 2;
    const f1 = -1 + ((c + 1) / cols) * 2;
    const a: V3 = lp(cx0 + f0 * hw0, y0, z0);
    const b: V3 = lp(cx0 + f1 * hw0, y0, z0);
    const cc: V3 = lp(cx1 + f1 * hw1, y1, z1);
    const d: V3 = lp(cx1 + f0 * hw1, y1, z1);
    m.tri(a, b, cc, RIDGE, [0, 0, -4]);
    m.tri(a, cc, d, RIDGE, [0, 0, -4]);
  }
  const roll = mulberry32(0x43524147 + i * 19);
  const mossRock: FaceStyle = { c: "#4b5244", top: "#66784e", topAt: 0.52, vary: 0.1 };
  const hwMid = jHalfWidth(mid);
  for (const side of [-1, 1]) {
    const h = 44 + roll() * 30;
    const base = lp(cxm + side * (hwMid + 14), mid, zm - 3);
    m.blob(base[0], base[1], base[2] + h * 0.35, 18 + roll() * 8, 16 + roll() * 6, h * 0.52, CRAG, 0, 0.25);
    // Mossy boulders & stacked trail cairns along ridge margins.
    const edgeX = side * (hwMid - 4);
    const cy = (roll() - 0.5) * 10;
    if (roll() < 0.5) {
      m.blob(edgeX, cy, 1.5, 4.4, 3.8, 2.6, mossRock, 0, 0.24);
    } else {
      m.blob(edgeX, cy, 1.2, 3.4, 3.0, 1.8, CRAG, 0, 0.22);
      m.blob(edgeX, cy, 3.3, 2.2, 2.0, 1.4, PATH, 0, 0.2);
    }
  }
  // Occasional weathered giant footprint depressions along the highland path.
  if (i % 5 === 2 && mid < HALL_Y - 120) {
    const side = (i % 10 === 2) ? -1 : 1;
    const dirt = { c: "#39342c", vary: 0.07 };
    m.blob(side * 12, -4, 0, 4, 4, 0.58, dirt, 0, 0.12);
    m.blob(side * 13, 2, 0, 5, 4, 0.7, dirt, 0, 0.13);
    for (let toe = 0; toe < 4; toe++) m.blob(side * (9 + toe * 2.5), 7 - toe * 0.45, 0, 1.2, 1.6, 0.65, dirt, 0, 0.1);
  }
  const mesh = m.build();
  pieceMeshes.set(i, mesh);
  return mesh;
}

/** Towering chunky voxel hill-giant (asleep or awake with glowing amber eyes). */
export function getGiantMesh(awake: boolean): Mesh3D {
  if (awake && giantAwakeMesh) return giantAwakeMesh;
  if (!awake && giantSleepMesh) return giantSleepMesh;
  const m = makeModel(15, 15, 17, (x, y, z) => {
    const dx = x - 7, dy = y - 7;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    // Boots & heavy stone legs
    if (z < 4) {
      if ((adx === 2 || adx === 3) && ady <= 2) return z < 1 ? "#3e3a42" : "#5e5a66";
      return null;
    }
    // Broad stone torso wrapped in mossy fur mantle
    if (z <= 10) {
      if (adx > 4 || ady > 3 || (adx === 4 && ady === 3)) return null;
      if (z === 10 && adx >= 2 && ady >= 0) return "#566844"; // mossy shoulders
      if (z === 9 && adx <= 4 && ady <= 3) return (x + y) % 2 === 0 ? "#685848" : "#524438"; // fur collar
      if (z === 6) return dx === 0 && dy === -3 ? "#c8a052" : "#443428"; // belt
      if (adx === 4) return z < 6 ? "#4c4a54" : "#6c6874";
      return (x + z) % 2 === 0 ? "#6a6e7c" : "#5a5e6c";
    }
    // Head & curved stone horns
    if (z <= 14) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      if (z === 12 && dy === -2 && adx === 1) return awake ? "#ff8838" : "#221e24";
      if (z === 11 && dy === -2 && adx <= 1) return "#4a4650"; // beard
      if (dy === 2 && z >= 12) return "#546842"; // mossy crown
      return z === 14 ? "#7a7682" : "#6a6e7c";
    }
    if (z === 15 && adx === 3 && ady === 0) return "#d8ccb2";
    if (z === 16 && adx === 4 && ady === 0) return "#e8dec8";
    return null;
  });
  const mesh = meshFromModel(m, 2.05, 2.05, true, false);
  if (awake) giantAwakeMesh = mesh;
  else giantSleepMesh = mesh;
  return mesh;
}

/** Friendly Giantess standing by her warm hearth at the Giant's Hall. */
export function getGiantessMesh(): Mesh3D {
  if (giantessMesh) return giantessMesh;
  const m = makeModel(15, 15, 18, (x, y, z) => {
    const dx = x - 7, dy = y - 7;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    if (z < 4) {
      if ((adx === 2 || adx === 3) && ady <= 2) return "#4e3828";
      return null;
    }
    if (z <= 10) {
      if (adx > 4 || ady > 3 || (adx === 4 && ady === 3)) return null;
      if (z === 10 && ady <= 2) return "#d8c8a4"; // woven wool mantle
      if (z === 6) return dx === 0 && dy === -3 ? "#f0c860" : "#5a3824";
      if (z === 5) return (x + y) % 2 === 0 ? "#b85c38" : "#d8a84c";
      return (x + z) % 2 === 0 ? "#8e4028" : "#a85234";
    }
    if (z <= 15) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 13 && dy === -2 && adx === 1) return "#ffe090"; // warm watchful eyes
      if (dy <= -1 && z <= 14 && adx <= 1) return "#e4bc96";
      return "#c8a060"; // braided golden hair
    }
    if (z === 16 && adx <= 2 && ady <= 1) return "#d8b468";
    return null;
  });
  giantessMesh = meshFromModel(m, 2.0, 2.0, true, false);
  return giantessMesh;
}

/** Megalithic stone & timber Giant's Hall arch framing the warm hearth. */
export function getHallMesh(): Mesh3D {
  if (hallMesh) return hallMesh;
  const m = new LowPoly(mulberry32(0x48414c4c), true);
  const mossCap: FaceStyle = { c: "#4d5c42", top: "#6b7c54", topAt: 0.5, vary: 0.1 };
  for (const side of [-1, 1]) {
    // Stepped megalith plinth + faceted granite shaft + carved timber capital
    m.column(side * 42, 26, -2, 11.5, 10.5, 6, 6, CRAG, { jitter: 0.1 });
    m.column(side * 42, 26, 4, 9.2, 7.6, 54, 6, CRAG, { jitter: 0.12 });
    m.box(side * 42, 26, 57, 21, 19, 8, TIMBER);
    m.blob(side * 42 + side * 4, 24, 66, 7.5, 6.5, 3.8, mossCap, 0, 0.22);
  }
  m.box(0, 26, 60, 108, 16, 10, TIMBER);
  m.box(0, 26, 70, 74, 14, 7, CRAG);
  m.blob(0, 26, 77, 14, 9, 5.2, mossCap, 0, 0.22);
  // Low stone hearth ring in the hall centre.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    m.blob(Math.cos(a) * 14, Math.sin(a) * 14, 2, 4.5, 4.0, 2.6, CRAG, 0, 0.22);
  }
  for (const side of [-1, 1]) {
    for (const y of [-6, 12]) m.box(side * 33, y, -1, 9, 5, 11, CRAG);
    m.box(side * 33, 3, 10, 12, 30, 4, PATH);
  }
  hallMesh = buildNoLod(m);
  return hallMesh;
}

export function drawJotunheim(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const shuttered = !!realm.shuttered;
  const prof = fb.prof;
  prof?.begin("setup");

  const hall = hallSpot();
  const hallBlend = clamp((hero.y - (HALL_Y - 220)) / 180, 0, 1);
  const camDist = 110 + hallBlend * 38;
  const camHeight = 116 - hallBlend * 20;
  const cam = makeCam3D(
    { x: jCenterX(hero.y - camDist) * 0.3 + hero.x * 0.7, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: hero.y + 34 + hallBlend * 24, z: hero.z + 4 + hallBlend * 32 },
    fb.w, fb.h, 50, 8, 860,
  );
  f.cam = cam;
  f.lastCam = cam;
  f.stepFlashes();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.mist = null;
  fb.waterScale = 1;
  fb.overheadDeckCutaway = false;
  const light = rs.light;
  fb.fogR = 30; fb.fogG = 28; fb.fogB = 38;
  fb.fogStart = shuttered ? 146 + hallBlend * 48 : Math.max(120, light * 0.9);
  fb.fogEnd = shuttered ? 290 + hallBlend * 82 : Math.max(300, light * 2.2);
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = s.calm ? 0.3 : 0.6;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(18, 16, 26, fb.fogR, fb.fogG, fb.fogB, 0.35);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternX = hero.x + fwdX * 1.5 + rightX * 5.6;
  const lanternY = hero.y + fwdY * 1.5 + rightY * 5.6;
  const lanternZ = hero.z + 8.8;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);

  const flick = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.5, y: lanternY + rightY * 3.5, z: lanternZ + 2.2,
    r: 1, g: shuttered ? 0.6 : 0.75, b: shuttered ? 0.38 : 0.45,
    intensity: (shuttered ? 0.56 : 0.85 + 0.6 * emberK) * flick,
    range: Math.max(54, light), shadow: shuttered ? 0 : 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  // Cool rim light marks the sleeper without exposing the keeper's lantern.
  for (const giant of GIANTS) {
    if (Math.abs(giant.y - hero.y) > 230) continue;
    const p = giantSpot(giant);
    extras.push({ x: p.x - 16, y: p.y - 18, z: p.z + 34, r: 0.53, g: 0.68, b: 1, intensity: 1.1, range: 81 });
  }
  if (hall.y - hero.y < 600) {
    extras.push({ x: hall.x, y: hall.y, z: hall.z + 24, r: 1, g: 0.68, b: 0.36, intensity: 1.8, range: 220 });
  }
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: shuttered ? 0.19 : 0.22, ambientG: shuttered ? 0.19 : 0.2, ambientB: shuttered ? 0.28 : 0.26,
    groundR: 0.1, groundG: 0.09, groundB: 0.12,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.14, sunG: 0.13, sunB: 0.18,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const from = Math.max(0, Math.floor((hero.y - 160) / PIECE));
  const to = Math.min(Math.ceil((JOTUNHEIM_LEN + 40) / PIECE), Math.floor((hero.y + 520) / PIECE));
  for (let i = from; i <= to; i++) {
    const mid = i * PIECE + PIECE * 0.5;
    fb.drawMesh(cam, jTrail.active(mid) ? trailTile(jTrail, mid, ["#ffae68", "#c9d6c0", "#685244", "#596454"], "hill") : getRidgePiece(i), jCenterX(mid), mid, jFloorZ(mid), 0, 1, 1.0);
    // In Stretch 3 (dark causeway), stepping stones only show clearly when the shutter is open.
    if (mid >= 1200 && mid < HALL_Y - 60 && !shuttered && (i & 1) === 0) {
      const cx = jCenterX(mid), cz = jFloorZ(mid);
      fb.drawBox(cam, cx - 10, mid - 8, cz, cx + 10, mid + 8, cz + 0.6, 130, 118, 96);
    }
  }
  prof?.end("terrain");

  prof?.begin("props");
  const slams = realm.giantSlams ?? {};
  for (const g of GIANTS) {
    const p = giantSpot(g);
    if (p.y < hero.y - 160 || p.y > hero.y + 540) continue;
    const slamLeft = slams[g.id] ?? 0;
    const awake = slamLeft > 0;
    const frac = awake ? 1 - slamLeft / GIANT_SLAM_WARN : 0;
    // Plant the feet. A sleeper shifts weight before the impact.
    const turn = g.turns ? Math.sin(realm.t * 0.03 + g.id * 2) * 0.25 : 0;
    const scale = s.calm ? 1 : awake ? 1 + 0.12 * Math.sin(frac * Math.PI) : 1 + 0.012 * Math.sin(s.animT * 0.04 + g.id);
    fb.drawMesh(cam, getGiantMesh(awake), p.x, p.y, p.z, turn, scale, awake ? 1.55 : 1.08);
    // The wake check is radial. Show its actual edge, including the turning reach.
    const radius = awake ? GIANT_SLAM_RADIUS : rs.giantWakeRadius(g);
    for (let k = 0; k < 40; k++) {
      const a = k * Math.PI / 20;
      const x = p.x + radius * Math.cos(a), y = p.y + radius * Math.sin(a);
      if (!onJotunheim(x, y)) continue;
      const z = jFloorZ(y) + 0.4;
      fb.drawBox(cam, x - 1, y - 1, z, x + 1, y + 1, z + 0.7, 248, awake ? 100 : 196, awake ? 48 : 132);
    }
    // Crisp Titan-style shockwave ground ring matching `drawSlamRings()` when woken.
    if (awake) {
      const rig = fb.lights;
      fb.setLights(null);
      fb.glowPaint = 195;
      fb.stipple = true;
      const rOuter = 14 + frac * (GIANT_SLAM_RADIUS - 14);
      const rInner = Math.max(4, rOuter - 5.5);
      const segs = 18;
      const gCol = Math.round(150 * (1 - frac) + 52);
      for (let k = 0; k < segs; k++) {
        const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const x0i = p.x + c0 * rInner, y0i = p.y + s0 * rInner, z0i = jFloorZ(y0i) + 0.85;
        const x0o = p.x + c0 * rOuter, y0o = p.y + s0 * rOuter, z0o = jFloorZ(y0o) + 0.85;
        const x1i = p.x + c1 * rInner, y1i = p.y + s1 * rInner, z1i = jFloorZ(y1i) + 0.85;
        const x1o = p.x + c1 * rOuter, y1o = p.y + s1 * rOuter, z1o = jFloorZ(y1o) + 0.85;
        fb.drawTri(cam, x0i, y0i, z0i, x0o, y0o, z0o, x1o, y1o, z1o, 255, gCol, 58, false);
        fb.drawTri(cam, x0i, y0i, z0i, x1o, y1o, z1o, x1i, y1i, z1i, 255, gCol, 58, false);
      }
      fb.stipple = false;
      fb.glowPaint = 0;
      fb.setLights(rig);
    }
  }
  if (hall.y - hero.y < 600) {
    fb.drawMesh(cam, getHallMesh(), hall.x, hall.y, hall.z, 0, 1, 1.15);
    drawVoxelFlame(fb, cam, { x: hall.x, y: hall.y, baseZ: hall.z + 3, size: 1.0, heat: 0.95, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
    fb.drawMesh(cam, getGiantessMesh(), hall.x + 20, hall.y + 16, hall.z, -0.3, 1, 1.15);
  }
  prof?.end("props");

  prof?.begin("actors");
  const look = evaluateHero(f);
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
  if (realm.ember > 0) {
    if (shuttered) {
      // Closed dark-iron lantern shutter casing so stealth state is unmistakable on the hero model.
      fb.drawBox(cam, lanternX - 1.5, lanternY - 1.5, lanternZ - 1.6, lanternX + 1.5, lanternY + 1.5, lanternZ + 2.1, 46, 48, 56);
      fb.drawBox(cam, lanternX - 0.5, lanternY - 1.6, lanternZ - 0.4, lanternX + 0.5, lanternY - 1.5, lanternZ + 0.8, 185, 118, 54);
    } else {
      drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
    }
  }
  flushRealmDeaths(f, "#d4b47c", [0.95, 0.78, 0.48]);
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const sz = Math.max(0.6, p.size * 0.45);
    fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, r, g, b);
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
    const pt = f.toScreen2D(cam, p.x, p.y, p.z);
    if (pt) f.textC(p.text, pt.x, pt.y, p.color);
  }
  prof?.end("world-overlay");

  prof?.begin("hud");
  drawJotunheimHud(f, shuttered);
  prof?.end("hud");
}

function drawJotunheimHud(f: FrameCtx, shuttered: boolean): void {
  const s = f.sim, realm = s.realm!;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#d4b47c";
  f.band(0, top + 30, 0.65);
  const st = jStretchAt(s.hero.y);
  const where = s.hero.y >= HALL_Y - 120 ? "GIANT'S HALL" : st ? st.name : "GIANTS' HILLS";
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`JOTUNHEIM · ${where}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  trailSigns(f, jTrail, top + 51);

  const k = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const label = shuttered ? `EMBER ${Math.ceil(realm.ember)} · SHUTTERED` : `EMBER ${Math.ceil(realm.ember)} · OPEN`;
  f.text(label, lx, top + 10, shuttered ? "#b0b8c8" : k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#242028");
  f.rect(bx, top + 11, Math.round(bw * k), 4, shuttered ? "#8d98a8" : k < 0.25 ? "#ff6b4a" : "#ffb347");

  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#242028");
  f.rect(lx, top + 21, Math.round(pw * jProgressAt(s.hero.y)), 2, accent);
  for (const g of GIANTS) {
    const x = lx + Math.round(pw * jProgressAt(g.y));
    const awake = (realm.giantSlams?.[g.id] ?? 0) > 0;
    f.rect(x - 1, top + 19, 2, 6, awake ? "#ff7040" : "#8b7a5e");
  }

  let y = top + 34;
  if (s.bannerTimer > 0) {
    f.bannerBar(y, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
    y += 16;
  }
  const waking = GIANTS.some(g => {
    if (!realm.giantSlams?.[g.id]) return false;
    const p = giantSpot(g);
    return Math.hypot(s.hero.x - p.x, s.hero.y - p.y) <= GIANT_SLAM_RADIUS + 14;
  });
  if (waking) {
    const text = "SLAM · LEAVE THE RING";
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, "#ff9e44");
  }
  if (!s.showSheet && !s.showSettings) {
    const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
    f.bevelButton(s.feedButtonRect(), shuttered ? "OPEN LANTERN" : "SHUTTER LANTERN", {
      shape: "chamfer", bg: shuttered ? "#3a3644" : "#5a4224", accent: shuttered ? "#b0b8c8" : "#ffd58c",
      fg: shuttered ? "#f0f2f8" : "#fff2a0", keyBadge: kbE, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
