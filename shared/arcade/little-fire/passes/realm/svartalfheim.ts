/**
 * Svartalfheim, the dwarf forges, rendered: carved basalt halls lit by bronze
 * sconces and roaring forges, barred iron gates that open when their forge is
 * lit, and the chunky voxel Master Smith beside his anvil.
 */
import { trailSigns, trailTile } from "./trail";
import { sTrail } from "../../svartalfheim";
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { makeCam3D, meshFromModel, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import {
  FORGES, forgeSpot, GATES_Y, HALL_HALF, sCenterX, sHallAt, SMITH_Y, smithSpot, sProgressAt, SVARTALFHEIM_LEN,
} from "../../svartalfheim";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, drawWarmMotes, flushRealmDeaths, lanternFlicker } from "./shared";

const PIECE = 24;
const FLOOR: FaceStyle = { c: "#3a3538", top: "#484244", topAt: 0.55, vary: 0.06 };
const WALL: FaceStyle = { c: "#2f2a2d", top: "#443a36", topAt: 0.62, vary: 0.08 };
const IRON: FaceStyle = { c: "#4e4c54", vary: 0.05 };
const BRONZE: FaceStyle = { c: "#9c703c", top: "#c49454", topAt: 0.6, vary: 0.06 };

const pieceMeshes = new Map<number, Mesh3D>();
let forgeMesh: Mesh3D | null = null;
let gateFrameMesh: Mesh3D | null = null;
let gateBarsMesh: Mesh3D | null = null;
let smithMesh: Mesh3D | null = null;
let anvilMesh: Mesh3D | null = null;

function getHallPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x53564152 + i), true);
  m.box(0, 0, -2, HALL_HALF * 2 + 8, PIECE + 0.5, 2, FLOOR);
  for (const side of [-1, 1]) {
    const rail = side * (HALL_HALF - 16);
    m.box(rail, 0, -0.4, 1.6, PIECE + 0.4, 1.1, BRONZE);
    m.box(rail, 0, -0.2, 7, 2, 0.7, IRON);
    const wx = side * (HALL_HALF + 8);
    m.box(wx, 0, -1, 16, PIECE + 0.5, 42, WALL);
    if (i % 3 === 0) {
      // Faceted bronze-capped basalt pilaster + hanging forge sconce
      const px = wx - side * 8.5;
      m.column(px, 0, -1, 4.2, 3.6, 40, 6, WALL);
      m.box(px, 0, 38, 6.2, 6.2, 4, BRONZE);
      m.box(px - side * 3.2, 0, 26, 3.2, 1.6, 1.6, IRON);
      m.box(px - side * 4.5, 0, 22, 2.6, 2.6, 4.0, BRONZE);
    } else if (i % 3 === 1) {
      // Stacked bronze/iron ingots beside the hall walls
      const ix = side * (HALL_HALF - 5);
      m.box(ix, -4, 0, 5.5, 3.2, 2.0, BRONZE, side * 0.15);
      m.box(ix, 2, 0, 5.0, 3.0, 2.0, IRON, -side * 0.1);
      m.box(ix, -1, 2.0, 4.8, 2.8, 1.8, BRONZE, 0.08);
    }
  }
  pieceMeshes.set(i, buildNoLod(m));
  return pieceMeshes.get(i)!;
}

export function getForgeMesh(): Mesh3D {
  if (forgeMesh) return forgeMesh;
  const m = new LowPoly(mulberry32(0x464f5247), true);
  m.box(0, 0, -1, 20, 18, 6, WALL);
  m.box(0, 0, 5, 16, 14, 10, IRON);
  m.column(0, 2, 15, 6.5, 5.2, 16, 6, WALL); // faceted chimney stack
  m.box(0, -6.5, 5, 10, 4, 6, { c: "#1d1412", vary: 0 }); // dark mouth
  m.box(0, -7.2, 4, 14, 3.5, 1.5, BRONZE);
  for (const side of [-1, 1]) {
    m.box(side * 6, -7.5, 4, 2, 2, 10, BRONZE);
    m.box(side * 9, 0, 0, 3, 12, 9, IRON);
  }
  m.box(0, -7, 12, 15, 3, 2, BRONZE);
  m.column(0, 2, 28, 6, 6.5, 3, 6, BRONZE);
  forgeMesh = buildNoLod(m);
  return forgeMesh;
}

export function getGateFrameMesh(): Mesh3D {
  if (gateFrameMesh) return gateFrameMesh;
  const m = new LowPoly(mulberry32(0x44474154), true);
  for (const side of [-1, 1]) {
    m.column(side * (HALL_HALF - 4), 0, -1, 7.2, 6.4, 40, 6, WALL);
    m.box(side * (HALL_HALF - 4), 0, 38, 16, 14, 6, BRONZE);
  }
  m.box(0, 0, 38, HALL_HALF * 2, 10, 6, BRONZE);
  gateFrameMesh = buildNoLod(m);
  return gateFrameMesh;
}

export function getGateBarsMesh(): Mesh3D {
  if (gateBarsMesh) return gateBarsMesh;
  const m = new LowPoly(mulberry32(0x44474241), true);
  for (let x = -HALL_HALF + 10; x <= HALL_HALF - 10; x += 10) {
    m.box(x, 0, -1, 3.2, 3.2, 39, IRON);
  }
  m.box(0, 0, 18, HALL_HALF * 2 - 12, 4.0, 3.6, BRONZE);
  gateBarsMesh = buildNoLod(m);
  return gateBarsMesh;
}

export function getAnvilMesh(): Mesh3D {
  if (anvilMesh) return anvilMesh;
  const m = new LowPoly(mulberry32(0x414e564c), true);
  m.box(0, 0, -1, 10, 8, 5, WALL);
  m.box(0, 0, 4, 6, 5, 4, IRON);
  m.box(0, 0, 8, 14, 6, 4, IRON);
  anvilMesh = buildNoLod(m);
  return anvilMesh;
}

/** Chunky bearded voxel dwarf Master Smith matching A Little Fire's character style. */
export function getSmithMesh(): Mesh3D {
  if (smithMesh) return smithMesh;
  const m = makeModel(11, 11, 14, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    // Glowing forge hammer held on his right side (x = 8)
    if (x === 8 && y === 3 && z >= 4 && z <= 10) {
      if (z >= 9) return "#c8d0dc";
      return "#6e4726";
    }
    if (z < 3) {
      if ((adx === 1 || adx === 2) && ady <= 1) return "#36261d";
      return null;
    }
    if (z <= 8) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      if (dy === -2 && adx <= 1) return z === 5 ? "#d89a44" : "#5e3622"; // leather apron + bronze buckle
      if (z === 8 && adx <= 3 && ady <= 2) return "#8c4a2e";
      return (x + z) % 2 === 0 ? "#7a3b24" : "#5c2e1c";
    }
    if (z <= 12) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (dy === -2 && z >= 9 && z <= 10 && adx <= 1) return z === 9 ? "#b86228" : "#d87a34"; // braided copper beard
      if (z === 11 && dy === -2 && adx === 1) return "#1a1412";
      if (dy <= -1 && z <= 11 && adx <= 1) return "#e8be96";
      return z === 12 ? "#8c7a64" : "#6a523e"; // iron helm cap
    }
    if (z === 13 && adx <= 1 && ady <= 1) return "#d89a44";
    return null;
  });
  smithMesh = meshFromModel(m, 1.55, 1.55, true, false);
  return smithMesh;
}

export function drawSvartalfheim(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const litForges = realm.litForges ?? [];
  const openGates = realm.openGates ?? [];
  const prof = fb.prof;
  prof?.begin("setup");

  const sm = smithSpot();
  const smBlend = clamp((hero.y - (SMITH_Y - 220)) / 180, 0, 1);
  const camDist = 108 + smBlend * 36;
  const camHeight = 114 - smBlend * 18;
  const cam = makeCam3D(
    { x: sCenterX(hero.y - camDist) * 0.3 + hero.x * 0.7, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: hero.y + 34 + smBlend * 20, z: hero.z + 4 + smBlend * 14 },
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
  fb.fogR = 26; fb.fogG = 18; fb.fogB = 18;
  fb.fogStart = 180; fb.fogEnd = 620;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = 0;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(14, 10, 10, fb.fogR, fb.fogG, fb.fogB, 0.3);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternX = hero.x + fwdX * 1.5 + rightX * 5.6;
  const lanternY = hero.y + fwdY * 1.5 + rightY * 5.6;
  const lanternZ = hero.z + 8.8;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);

  const flick = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.5, y: lanternY + rightY * 3.5, z: lanternZ + 2.2,
    r: 1, g: 0.7 + 0.1 * emberK, b: 0.42, intensity: (0.8 + 0.6 * emberK) * flick, range: Math.max(40, rs.light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  for (const fg of FORGES) {
    const p = forgeSpot(fg);
    if (!litForges[fg.id]) {
      if (!openGates[fg.opensGate]) extras.push({ x: p.x, y: p.y - 18, z: 23, r: 0.6, g: 0.72, b: 1, intensity: 1, range: 66 });
      continue;
    }
    extras.push({ x: p.x, y: p.y - 8, z: 18, r: 1, g: 0.56, b: 0.24, intensity: 1.5, range: 165 });
  }
  if (sm.y - hero.y < 600) {
    extras.push({ x: sm.x, y: sm.y, z: 24, r: 1, g: 0.64, b: 0.28, intensity: 1.28, range: 190 });
  }
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.22, ambientG: 0.17, ambientB: 0.16,
    groundR: 0.12, groundG: 0.08, groundB: 0.08,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.15, sunG: 0.11, sunB: 0.1,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const from = Math.max(0, Math.floor((hero.y - 160) / PIECE));
  const to = Math.min(Math.ceil((SVARTALFHEIM_LEN + 40) / PIECE), Math.floor((hero.y + 520) / PIECE));
  for (let i = from; i <= to; i++) {
    const mid = i * PIECE + PIECE * 0.5;
    fb.drawMesh(cam, sTrail.active(mid) ? trailTile(sTrail, mid, ["#df983f", "#90e4ff", "#4a3830", "#454653"], "forge") : getHallPiece(i), sCenterX(mid), mid, 0, 0, 1, 1.0);
  }
  prof?.end("terrain");

  prof?.begin("props");
  for (const fg of FORGES) {
    const p = forgeSpot(fg);
    if (p.y < hero.y - 160 || p.y > hero.y + 540) continue;
    const isLit = !!litForges[fg.id];
    fb.drawMesh(cam, getForgeMesh(), p.x, p.y, 0, 0, 1, isLit ? 1.15 : 0.85);
    if (isLit) {
      drawVoxelFlame(fb, cam, { x: p.x, y: p.y - 6.5, baseZ: 6, size: 0.72, heat: 1.0, glowK: 1.1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
    } else {
      const g = fb.glowPaint;
      fb.glowPaint = 180;
      fb.drawBox(cam, p.x - 1.5, p.y - 9, 8, p.x + 1.5, p.y - 7.5, 11, 255, 168, 92, false, 1);
      fb.glowPaint = g;
    }
  }
  const lifts = realm.gateLift ?? [];
  GATES_Y.forEach((gy, i) => {
    if (gy < hero.y - 160 || gy > hero.y + 540) return;
    const gx = sCenterX(gy);
    fb.drawMesh(cam, getGateFrameMesh(), gx, gy, 0, 0, 1, 1.0);
    const lift = lifts[i] ?? (openGates[i] ? 1 : 0);
    if (lift < 1) {
      fb.drawMesh(cam, getGateBarsMesh(), gx, gy, lift * 38, 0, 1, 1.0);
    }
  });
  // Telegraphed falling molten slag drops in Halls 2 & 3.
  for (const sl of realm.slag ?? []) {
    const frac = 1 - sl.timer / Math.max(1, sl.max);
    const rig = fb.lights;
    fb.setLights(null);
    fb.glowPaint = 215;
    fb.stipple = true;
    const rr = 6 + frac * 12;
    const segs = 12;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
      fb.drawTri(cam, sl.x, sl.y, 0.7, sl.x + Math.cos(a0) * rr, sl.y + Math.sin(a0) * rr, 0.7, sl.x + Math.cos(a1) * rr, sl.y + Math.sin(a1) * rr, 0.7, 255, 118, 42, false);
    }
    fb.stipple = false;
    const dropZ = Math.max(1, (1 - frac) * 58);
    fb.drawBox(cam, sl.x - 2.4, sl.y - 2.4, dropZ, sl.x + 2.4, sl.y + 2.4, dropZ + 4.8, 255, 138, 52, false, 1);
    fb.glowPaint = 0;
    fb.setLights(rig);
  }
  if (sm.y - hero.y < 600) {
    fb.drawMesh(cam, getForgeMesh(), sm.x, sm.y + 22, 0, 0, 1.25, 1.2);
    drawVoxelFlame(fb, cam, { x: sm.x, y: sm.y + 14, baseZ: 7, size: 0.95, heat: 1.0, glowK: 1.15, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
    fb.drawMesh(cam, getAnvilMesh(), sm.x - 14, sm.y - 4, 0, 0.2, 1, 1.0);
    fb.drawMesh(cam, getSmithMesh(), sm.x + 12, sm.y - 2, 0, -0.35, 1, 1.15);
  }
  prof?.end("props");

  prof?.begin("actors");
  const look = evaluateHero(f);
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
  if (realm.ember > 0) {
    drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  if (rs.warm) drawWarmMotes(fb, cam, hero.x, hero.y, hero.z, s.animT, s.calm, 255, 168, 72);
  flushRealmDeaths(f, "#ffa85c", [1.0, 0.62, 0.24]);
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const sz = Math.max(0.6, p.size * 0.45);
    fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, r, g, b);
  }
  prof?.end("actors");

  prof?.begin("post");
  if (f.tryGpuPost()) prof?.end("post");
  else {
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
  drawSvartalfheimHud(f);
  prof?.end("hud");
}

function drawSvartalfheimHud(f: FrameCtx): void {
  const s = f.sim, realm = s.realm!, rs = s.realmSystem;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#ffa85c";
  f.band(0, top + 30, 0.65);
  const hall = sHallAt(s.hero.y);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`SVARTALFHEIM · ${hall.name}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  trailSigns(f, sTrail, top + 51);

  const k = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const label = rs.warm ? `EMBER ${Math.ceil(realm.ember)} · WARM` : `EMBER ${Math.ceil(realm.ember)}`;
  f.text(label, lx, top + 10, k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#241a18");
  f.rect(bx, top + 11, Math.round(bw * k), 4, k < 0.25 ? "#ff6b4a" : "#ffb347");

  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#241a18");
  f.rect(lx, top + 21, Math.round(pw * sProgressAt(s.hero.y)), 2, accent);
  GATES_Y.forEach((gy, i) => {
    const x = lx + Math.round(pw * sProgressAt(gy));
    f.rect(x - 1, top + 19, 2, 6, realm.openGates?.[i] ? "#ffd58c" : "#6b5444");
  });

  if (s.bannerTimer > 0) {
    f.bannerBar(top + 34, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
  }
  const fi = rs.forgeToLight;
  if (fi >= 0 && !s.showSheet && !s.showSettings) {
    const fg = FORGES[fi];
    if (fg.hall === 3) {
      f.textC("LEFT · GATE     RIGHT · +10 FIRE", hud.content.cx, s.feedButtonRect().y - 14, "#ffd58c");
    }
    const can = rs.canLightForge;
    const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
    f.bevelButton(s.feedButtonRect(), can ? `${fg.name} · -${fg.cost}` : "NOT ENOUGH EMBER", {
      shape: "chamfer", bg: can ? "#5a3218" : "#2a2020", accent: can ? "#ffa85c" : "#6b5848",
      fg: can ? "#fff0c8" : "#9b8878", keyBadge: can ? kbE : null, disabled: !can, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
