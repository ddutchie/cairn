/**
 * Niflheim, the frost mists, rendered: a winding snow-and-glacier canyon
 * wrapped in dense mist that hides everything past the lantern's glow, dotted
 * with slick rime-ice patches, steaming geothermal hot springs, chunky voxel
 * frost wraiths, and Hvergelmir's ancestral stone spring basin at the end.
 */
import { trailSigns, trailTile } from "./trail";
import { nTrail } from "../../niflheim";
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { INK } from "../../../pixel/painter";
import { makeCam3D, meshFromModel, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { hash2, mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import {
  HOT_SPRINGS, HVERGELMIR_R, HVERGELMIR_Y, hvergelmirSpot, ICE_PATCHES, onIce, nCenterX, nFloorZ, nHalfWidth,
  NIFLHEIM_LEN, nProgressAt, nStretchAt, springSpot,
} from "../../niflheim";
import { VOID_GUST_WARN } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, drawWarmMotes, flushRealmDeaths, lanternFlicker } from "./shared";

type V3 = [number, number, number];

const PIECE = 24;
const SNOW: FaceStyle = { c: "#9db4cc", top: "#d0e0ee", topAt: 0.55, vary: 0.05 };
const ICE: FaceStyle = { c: "#6fa8cf", top: "#9cd2f0", topAt: 0.55, vary: 0.05 };
const CLIFF: FaceStyle = { c: "#4d6682", top: "#c6dae8", topAt: 0.62, vary: 0.09 };
const BASALT: FaceStyle = { c: "#3b4652", top: "#536470", topAt: 0.6, vary: 0.08 };
const SPRING_WATER: FaceStyle = { c: "#3cc9c4", vary: 0.03 };

const pieceMeshes = new Map<number, Mesh3D>();
let springMesh: Mesh3D | null = null;
let hvergelmirMesh: Mesh3D | null = null;
let wraithMesh: Mesh3D | null = null;
let wraithHitMesh: Mesh3D | null = null;

function getValleyPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x4e49464c + i), true);
  const y0 = i * PIECE, y1 = y0 + PIECE, mid = y0 + PIECE * 0.5;
  const cx0 = nCenterX(y0), cx1 = nCenterX(y1), cxm = nCenterX(mid);
  const z0 = nFloorZ(y0), z1 = nFloorZ(y1), zm = nFloorZ(mid);
  const hw0 = nHalfWidth(y0), hw1 = nHalfWidth(y1);
  const lp = (wx: number, wy: number, wz: number): V3 => [wx - cxm, wy - mid, wz - zm];

  // Snow valley floor divided across width so mist & lantern light read smoothly.
  const cols = 4;
  for (let c = 0; c < cols; c++) {
    const f0 = -1 + (c / cols) * 2;
    const f1 = -1 + ((c + 1) / cols) * 2;
    const a: V3 = lp(cx0 + f0 * hw0, y0, z0);
    const b: V3 = lp(cx0 + f1 * hw0, y0, z0);
    const cc: V3 = lp(cx1 + f1 * hw1, y1, z1);
    const d: V3 = lp(cx1 + f0 * hw1, y1, z1);
    m.tri(a, b, cc, SNOW, [0, 0, -4]);
    m.tri(a, cc, d, SNOW, [0, 0, -4]);
  }

  // Embedded slick rime-ice patches where present.
  for (const p of ICE_PATCHES) {
    if (p.y1 <= y0 || p.y0 >= y1) continue;
    const iy0 = Math.max(y0, p.y0), iy1 = Math.min(y1, p.y1);
    const ia: V3 = lp(nCenterX(iy0) + p.lo, iy0, nFloorZ(iy0) + 0.35);
    const ib: V3 = lp(nCenterX(iy0) + p.hi, iy0, nFloorZ(iy0) + 0.35);
    const ic: V3 = lp(nCenterX(iy1) + p.hi, iy1, nFloorZ(iy1) + 0.35);
    const id: V3 = lp(nCenterX(iy1) + p.lo, iy1, nFloorZ(iy1) + 0.35);
    m.tri(ia, ib, ic, ICE, [0, 0, -2]);
    m.tri(ia, ic, id, ICE, [0, 0, -2]);
  }

  // Flanking glacier cliff walls with snow ledges, frozen stumps, glacier cairns, and ice crystal clusters.
  const roll = mulberry32(0x474c4143 + i * 17);
  const frozenBark: FaceStyle = { c: "#4a4340", top: "#c6dae8", topAt: 0.55, vary: 0.08 };
  for (const side of [-1, 1]) {
    const h = 42 + roll() * 26;
    const hwMid = nHalfWidth(mid);
    const base = lp(cxm + side * (hwMid + 12), mid, zm - 2);
    m.blob(base[0], base[1], base[2] + h * 0.35, 16 + roll() * 8, 16 + roll() * 6, h * 0.52, CLIFF, 0, 0.24);
    if (roll() < 0.5) {
      m.column(base[0] - side * 8, base[1], base[2], 6.5, 1.2, 22 + roll() * 18, 5, ICE);
    }
    const edgeX = side * (hwMid - 4);
    const scatter = roll();
    if (scatter < 0.34) {
      // Frozen pine stump with snow cap
      m.column(edgeX, (roll() - 0.5) * 10, -0.5, 3.0, 2.4, 5.2, 6, frozenBark);
    } else if (scatter < 0.66) {
      // Cracked glacier cairn
      const cy = (roll() - 0.5) * 10;
      m.blob(edgeX, cy, 1.4, 3.8, 3.2, 2.2, BASALT, 0, 0.24);
      m.blob(edgeX, cy, 3.8, 2.5, 2.2, 1.5, CLIFF, 0, 0.22);
    } else {
      // Ice crystal cluster
      const cy = (roll() - 0.5) * 10;
      m.column(edgeX, cy, -0.4, 2.2, 0.2, 9.5, 5, ICE, { lean: [-side * 1.4, 0.6] });
      m.column(edgeX - side * 2.2, cy + 1.5, -0.4, 1.6, 0.2, 6.2, 5, ICE, { lean: [side * 0.8, -0.8] });
    }
  }

  const mesh = m.build();
  // A sled broke on the downwind bank just before the squall.
  if (y0 <= 1160 && y1 > 1160) {
    const x = -nHalfWidth(mid) + 9;
    for (const side of [-1, 1]) m.box(x + side * 4, 0, -0.6, 1.6, side < 0 ? 10 : 19, 2.5, frozenBark);
    for (let j = 0; j < 4; j++) m.box(x, -6 + j * 4, 1.6, 11, 3, 1.4, frozenBark, j === 3 ? 0.65 : 0);
    m.blob(x - 3, -5, 2.8, 5, 4, 1.8, SNOW, 0, 0.2);
  }
  pieceMeshes.set(i, mesh);
  return mesh;
}

/** A steaming geothermal hot spring pool rimmed in dark mossy basalt. */
export function getSpringMesh(): Mesh3D {
  if (springMesh) return springMesh;
  const m = new LowPoly(mulberry32(0x5350524e), true);
  // Wet shingle reaches the warmth boundary, then a creek narrows into ice.
  m.column(0, 0, -1, 34, 34, 1.35, 16, BASALT);
  for (let j = 0; j < 5; j++) {
    m.box(3 * Math.sin(j), -25 - j * 5, -1.2, 9 - j, 6, 1.8, j < 2 ? SPRING_WATER : ICE);
  }
  // Warm turquoise water disc slightly above snow floor.
  m.column(0, 0, -0.5, 27, 27, 1.2, 12, SPRING_WATER);
  // Ring of faceted basalt boulders cradling the spring.
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    m.blob(Math.cos(a) * 27.5, Math.sin(a) * 27.5, 1.5, 5.2, 4.6, 3.0 + (i % 2) * 1.1, BASALT, 0, 0.26);
  }
  springMesh = buildNoLod(m);
  return springMesh;
}

/** Hvergelmir: the grand ancestral spring basin with twin ancient basalt monoliths. */
export function getHvergelmirMesh(): Mesh3D {
  if (hvergelmirMesh) return hvergelmirMesh;
  const m = new LowPoly(mulberry32(0x48564552), true);
  m.column(0, 0, -1, HVERGELMIR_R, HVERGELMIR_R, 1.8, 16, SPRING_WATER);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    m.blob(Math.cos(a) * (HVERGELMIR_R + 1), Math.sin(a) * (HVERGELMIR_R + 1), 2.5, 8, 7, 4.5 + (i % 3) * 1.2, BASALT, 0, 0.25);
  }
  // Twin ancient frost-carved monoliths crowning the north edge of the spring.
  for (const side of [-1, 1]) {
    m.column(side * 34, 38, -2, 8.5, 5.5, 62, 6, BASALT);
    m.blob(side * 34, 38, 60, 7.5, 7.0, 4.5, CLIFF, 0, 0.18);
  }
  m.box(0, 38, 56, 78, 9, 7, BASALT);
  m.blob(0, 38, 65, 12, 8, 6, ICE, 0, 0.18);
  hvergelmirMesh = buildNoLod(m);
  return hvergelmirMesh;
}

/** Chunky voxel frost wraith matching A Little Fire's creature style. */
export function getWraithMesh(hit: boolean): Mesh3D {
  if (hit && wraithHitMesh) return wraithHitMesh;
  if (!hit && wraithMesh) return wraithMesh;
  const m = makeModel(9, 9, 12, (x, y, z) => {
    const dx = x - 4, dy = y - 4;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const d = adx + ady;
    if (z < 3) {
      if (d === 0 && z >= 1) return hit ? "#ffffff" : "#2f4e6c";
      if (z === 2 && d === 1) return hit ? "#e8f8ff" : "#5e90b8";
      return null;
    }
    if (z <= 7) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if ((z === 5 || z === 6) && dy === -2 && adx === 1) return "#ffffff";
      if (z === 4 && dy === -2 && dx === 0) return hit ? "#ffffff" : "#182838";
      if (adx === 2 || ady === 2) {
        return (x + y + z) % 2 === 0 ? (hit ? "#ffffff" : "#9be0ff") : (hit ? "#e0f6ff" : "#dff2ff");
      }
      return hit ? "#f0fbff" : "#3a6288";
    }
    if (z === 8 && d <= 2) return hit ? "#ffffff" : "#bfe8ff";
    if (z === 9 && (adx === 1 && dy === 0 || (dx === 0 && dy === 0))) return hit ? "#ffffff" : "#e8f8ff";
    if (z === 10 && dx === 0 && dy === 0) return hit ? "#ffffff" : "#9be0ff";
    if (z === 11 && dx === 0 && dy === 0) return "#ffffff";
    return null;
  });
  const mesh = meshFromModel(m, 1.32, 1.32, true, false);
  if (hit) wraithHitMesh = mesh;
  else wraithMesh = mesh;
  return mesh;
}

export function drawNiflheim(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const prof = fb.prof;
  prof?.begin("setup");

  const hv = hvergelmirSpot();
  const gateBlend = clamp((hero.y - (HVERGELMIR_Y - 220)) / 180, 0, 1);
  const camDist = 108 + gateBlend * 38;
  const camHeight = 114 - gateBlend * 18;
  const cam = makeCam3D(
    { x: nCenterX(hero.y - camDist) * 0.3 + hero.x * 0.7, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: hero.y + 34 + gateBlend * 22, z: hero.z + 4 + gateBlend * 31 },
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
  fb.fogR = 28; fb.fogG = 42; fb.fogB = 62;
  fb.fogStart = Math.max(90, light * 0.85);
  fb.fogEnd = Math.max(240, light * 2.1) + gateBlend * 120;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = s.calm ? 0.5 : 0.9;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(14, 24, 42, fb.fogR, fb.fogG, fb.fogB, 0.4);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternX = hero.x + fwdX * 1.5 + rightX * 5.6;
  const lanternY = hero.y + fwdY * 1.5 + rightY * 5.6;
  const lanternZ = hero.z + 8.8;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);

  const flick = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.5, y: lanternY + rightY * 3.5, z: lanternZ + 2.2,
    r: 1, g: 0.72 + 0.1 * emberK, b: 0.44, intensity: (0.75 + 0.65 * emberK) * flick, range: Math.max(40, light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  for (const sp of HOT_SPRINGS) {
    const p = springSpot(sp);
    extras.push({ x: p.x, y: p.y, z: p.z + 18, r: 0.35, g: 0.92, b: 0.88, intensity: 1.15, range: 115 });
  }
  if (hv.y - hero.y < 600) {
    extras.push({ x: hv.x, y: hv.y, z: hv.z + 32, r: 0.45, g: 0.98, b: 0.92, intensity: 1.1, range: 185 });
  }
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.24, ambientG: 0.32, ambientB: 0.48,
    groundR: 0.12, groundG: 0.18, groundB: 0.28,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.18, sunG: 0.24, sunB: 0.38,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const from = Math.max(0, Math.floor((hero.y - 160) / PIECE));
  const to = Math.min(Math.ceil((NIFLHEIM_LEN + 40) / PIECE), Math.floor((hero.y + 520) / PIECE));
  for (let i = from; i <= to; i++) {
    const mid = i * PIECE + PIECE * 0.5;
    fb.drawMesh(cam, nTrail.active(mid) ? trailTile(nTrail, mid, ["#98d9ff", "#56edcf", "#6994b5", "#b5cfde"], "ice") : getValleyPiece(i), nCenterX(mid), mid, nFloorZ(mid), 0, 1, 1.0);
  }
  prof?.end("terrain");

  prof?.begin("props");
  for (const sp of HOT_SPRINGS) {
    const p = springSpot(sp);
    if (p.y < hero.y - 160 || p.y > hero.y + 520) continue;
    fb.drawMesh(cam, getSpringMesh(), p.x, p.y, p.z, 0, 1, 1.08, 0.22);
    // Gentle rising steam puffs.
    for (let k = 0; k < 2; k++) {
      const lift = ((s.animT * 0.35 + k * 14 + p.y) % 28);
      const sx = p.x + Math.sin(s.animT * 0.04 + k * 2.1 + p.y) * 9;
      const sy = p.y + Math.cos(s.animT * 0.03 + k * 1.7) * 9;
      fb.stipple = true;
      fb.drawBox(cam, sx - 2.6, sy - 2.6, p.z + lift, sx + 2.6, sy + 2.6, p.z + lift + 4.2, 200, 236, 244);
      fb.stipple = false;
    }
  }
  if (hv.y - hero.y < 600) {
    fb.drawMesh(cam, getHvergelmirMesh(), hv.x, hv.y, hv.z, 0, 1, 1.15, 0.28);
    for (let k = 0; k < 4; k++) {
      const lift = ((s.animT * 0.4 + k * 10) % 40);
      const sx = hv.x + Math.sin(s.animT * 0.035 + k * 1.8) * 20;
      const sy = hv.y + Math.cos(s.animT * 0.03 + k * 2.2) * 16;
      fb.stipple = true;
      fb.drawBox(cam, sx - 4, sy - 4, hv.z + lift, sx + 4, sy + 4, hv.z + lift + 6, 210, 244, 250);
      fb.stipple = false;
    }
  }
  // Falling snow motes suspended around the hero.
  const snowFirst = Math.floor((hero.y - 120) / 40), snowLast = Math.floor((hero.y + 420) / 40);
  for (let c = snowFirst; c <= snowLast; c++) {
    for (let k = 0; k < 4; k++) {
      const mx = nCenterX(c * 40) + (hash2(c, k, 31) - 0.5) * 180;
      const my = c * 40 + hash2(c, k, 32) * 40;
      const mz = hero.z + 4 + ((hash2(c, k, 33) * 110 - s.animT * 0.45) % 110 + 110) % 110;
      fb.drawBox(cam, mx - 0.8, my - 0.8, mz - 0.8, mx + 0.8, my + 0.8, mz + 0.8, 224, 240, 255, false, 1);
    }
  }
  prof?.end("props");

  prof?.begin("actors");
  const look = evaluateHero(f);
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
  if (realm.ember > 0) {
    drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  if (rs.warm) drawWarmMotes(fb, cam, hero.x, hero.y, hero.z, s.animT, s.calm, 96, 232, 224);
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const flick = s.calm ? 0 : Math.sin(s.animT * 0.12 + e.id) * 1.4;
    const hit = e.hitFlash > 0;
    const g = fb.glowPaint;
    fb.glowPaint = hit ? 255 : 210;
    if (!s.calm) for (let j = 1; j <= 3; j++) {
      const x = e.x - Math.sin(e.yaw) * j * 3, y = e.y - Math.cos(e.yaw) * j * 3;
      const z = e.z + flick - j;
      fb.drawBox(cam, x - 1, y - 1, z, x + 1, y + 1, z + 1, 140, 208, 246);
    }
    fb.drawMesh(cam, getWraithMesh(hit), e.x, e.y, e.z + flick, -e.yaw + Math.PI, 1.0, hit ? 1.5 : 1.05, hit ? 0.8 : 0.4);
    fb.glowPaint = g;
  }
  flushRealmDeaths(f, "#9be0ff", [0.55, 0.88, 1.0]);
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const sz = Math.max(0.6, p.size * 0.45);
    if (p.kind === "smoke") fb.stipple = true;
    fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, r, g, b);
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
    const pt = f.toScreen2D(cam, p.x, p.y, p.z);
    if (pt) f.textC(p.text, pt.x, pt.y, p.color);
  }
  prof?.end("world-overlay");

  prof?.begin("hud");
  drawNiflheimHud(f);
  prof?.end("hud");
}

function drawNiflheimHud(f: FrameCtx): void {
  const s = f.sim, realm = s.realm!, rs = s.realmSystem;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#9be0ff";
  f.band(0, top + 30, 0.65);
  const st = nStretchAt(s.hero.y);
  const where = s.hero.y >= HVERGELMIR_Y - 110 ? "HVERGELMIR" : st ? st.name : "FROST MISTS";
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`NIFLHEIM · ${where}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  trailSigns(f, nTrail, top + 51);

  const k = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const footing = rs.warm ? "WARM" : realm.chillTimer ? "CHILLED" : onIce(s.hero.x, s.hero.y) ? "ICE · GLIDE" : "COLD 2X";
  const label = `EMBER ${Math.ceil(realm.ember)} · ${footing}`;
  f.text(label, lx, top + 10, k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#182434");
  f.rect(bx, top + 11, Math.round(bw * k), 4, k < 0.25 ? "#ff6b4a" : "#ffb347");

  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#182434");
  f.rect(lx, top + 21, Math.round(pw * nProgressAt(s.hero.y)), 2, accent);
  for (const sp of HOT_SPRINGS) {
    const x = lx + Math.round(pw * nProgressAt(sp.y));
    f.rect(x - 1, top + 19, 2, 6, "#4de0d6");
  }

  let y = top + 34;
  if (s.bannerTimer > 0) {
    f.bannerBar(y, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
    y += 16;
  }
  if (realm.gustWarn > 0) {
    const text = rs.warm ? "BLIZZARD · THE SPRING SHELTERS YOU" : "BLIZZARD · GET TO A HOT SPRING";
    const flash = !s.calm && ((s.t >> 3) & 1) === 1;
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, flash ? "#ffffff" : rs.warm ? accent : "#ff9e44");
    if (!s.calm) {
      const kk = 1 - realm.gustWarn / VOID_GUST_WARN;
      for (let i = 0; i < 6 + Math.round(kk * 10); i++) {
        const ly = Math.round(y + 14 + ((i * 47) % Math.max(1, f.H - y - 50)));
        const len = 18 + ((i * 23) % 24);
        const lx2 = f.W - ((s.t * (7 + (i % 3) * 2) + i * 67) % (f.W + len));
        f.rect(lx2, ly, len, 1, "#d8f0ff", 0.4 + 0.4 * kk);
      }
    }
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
