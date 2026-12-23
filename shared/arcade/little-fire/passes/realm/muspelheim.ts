/**
 * Muspelheim, the realm of fire, rendered: volcanic obsidian causeway flanked
 * by molten rivers and jagged ash crags, glowing lava vents that spike the
 * lantern's heat, Surtr's Gate crowned with fire, and the towering chunky
 * voxel fire giant Surtr.
 */
import { trailSigns, trailTile } from "./trail";
import { mTrail } from "../../muspelheim";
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
  LAVA_HALF, VENT_RADIUS, LAVA_VENTS, mCenterX, mProgressAt, mStretchAt, MUSPELHEIM_LEN, SURTR_Y, surtrSpot, ventSpot,
} from "../../muspelheim";
import { EMBER_MAX, FLARE_LIMIT, VENT_MIN, VENT_SPARK_COST } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { getCoalKeepsakeMesh } from "./keepsakes";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, flushRealmDeaths, lanternFlicker } from "./shared";

const PIECE = 24;
const ASH: FaceStyle = { c: "#3a2824", top: "#4e342e", topAt: 0.55, vary: 0.07 };
const OBSIDIAN: FaceStyle = { c: "#261c1c", top: "#382624", topAt: 0.62, vary: 0.08 };
const LAVA: FaceStyle = { c: "#ff5a24", vary: 0.05 };

const pieceMeshes = new Map<number, Mesh3D>();
let ventMesh: Mesh3D | null = null;
let gateMesh: Mesh3D | null = null;
let surtrMesh: Mesh3D | null = null;

function getFieldPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x4d555350 + i), true);
  const mid = i * PIECE + PIECE * 0.5;
  const hw = mid >= SURTR_Y - 120 ? LAVA_HALF + 28 : LAVA_HALF;
  m.box(0, 0, -2, hw * 2, PIECE + 0.5, 2, ASH);
  const roll = mulberry32(0x4c415641 + i * 13);
  const crystal: FaceStyle = { c: "#ff6820", top: "#ffe066", topAt: 0.45, vary: 0.06 };
  for (const side of [-1, 1]) {
    // Stepped volcanic curb stones along causeway edges
    m.box(side * (hw - 2), 0, -0.5, 4, PIECE + 0.5, 1.2, OBSIDIAN);
    // Molten lava rivers flanking the causeway.
    m.box(side * (hw + 20), 0, -3.5, 38, PIECE + 0.5, 1.5, LAVA);
    const h = 38 + roll() * 30;
    m.blob(side * (hw + 44), 0, h * 0.3, 18, 16, h * 0.52, OBSIDIAN, 0, 0.25);
    // Jagged basalt spires & glowing obsidian crystals along the rim
    if (roll() < 0.65) {
      m.column(side * (hw + 32), (roll() - 0.5) * 10, -2, 5.5, 0.6, 22 + roll() * 18, 5, OBSIDIAN, { lean: [-side * 3.5, 0] });
    }
    if (roll() < 0.45) {
      m.column(side * (hw - 3), (roll() - 0.5) * 12, 0, 2.0, 0.2, 7.5, 5, crystal, { lean: [-side * 1.2, 0.5] });
    }
  }
  // A cooled shelf follows the outside of each vent. Leave a strip of ash between slabs.
  const vent = LAVA_VENTS.find(v => Math.abs(v.y - mid) < 96);
  if (vent) {
    const side = -Math.sign(vent.lat);
    for (let n = 0; n < 3; n++) {
      const x = side * (28 + roll() * 3);
      m.box(x, n * 8 - 8, -0.6, 17 + roll() * 6, 7.7, 1, { c: "#39404a", top: "#736d67", topAt: 0.5 });
    }
  }
  pieceMeshes.set(i, buildNoLod(m));
  return pieceMeshes.get(i)!;
}

export function getVentMesh(): Mesh3D {
  if (ventMesh) return ventMesh;
  const m = new LowPoly(mulberry32(0x56454e54), true);
  m.column(0, 0, -0.5, 21, 21, 1.2, 10, LAVA);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    m.blob(Math.cos(a) * 21.5, Math.sin(a) * 21.5, 2, 5.2, 4.6, 3.2, OBSIDIAN, 0, 0.26);
  }
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12;
    const x = Math.cos(a), y = Math.sin(a);
    m.box(x * VENT_RADIUS, y * VENT_RADIUS, -0.2, 3, 3, 0.8, LAVA);
    if (i % 3 === 0) m.blob(x * 14, y * 14, 0.7, 5, 3, 1, OBSIDIAN, 0, 0.2);
  }
  ventMesh = buildNoLod(m);
  return ventMesh;
}

export function getSurtrGateMesh(): Mesh3D {
  if (gateMesh) return gateMesh;
  const m = new LowPoly(mulberry32(0x53555247), true);
  for (const side of [-1, 1]) {
    m.column(side * 44, 24, -2, 11, 7.5, 76, 6, OBSIDIAN);
    m.blob(side * 44, 24, 74, 8, 8, 6, LAVA, 0, 0.16);
  }
  m.box(0, 24, 68, 108, 12, 9, OBSIDIAN);
  m.box(0, 24, 77, 74, 8, 5, LAVA);
  gateMesh = buildNoLod(m);
  return gateMesh;
}

/** Towering chunky voxel fire giant Surtr in cracked obsidian armour with blazing greatsword. */
export function getSurtrMesh(): Mesh3D {
  if (surtrMesh) return surtrMesh;
  const m = makeModel(15, 15, 20, (x, y, z) => {
    const dx = x - 7, dy = y - 7;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    // Blazing molten greatsword held on his left side (x = 12)
    if (x === 12 && y === 5 && z >= 2 && z <= 18) {
      if (z <= 5) return "#3a2824";
      return z % 2 === 0 ? "#ff6820" : "#ffe066";
    }
    if (z < 4) {
      if ((adx === 2 || adx === 3) && ady <= 2) return z === 2 ? "#ff6820" : "#241a18";
      return null;
    }
    if (z <= 11) {
      if (adx > 4 || ady > 3 || (adx === 4 && ady === 3)) return null;
      if (z === 11 && adx >= 3) return "#ff6820";
      if (dy === -3 && (dx === 0 || z === 8)) return "#ffe066"; // magma chest fissures
      if (z === 6) return "#ff5818";
      return (x + y + z) % 3 === 0 ? "#382420" : "#201614";
    }
    if (z <= 16) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      if (z === 14 && dy === -2 && adx === 1) return "#fff080";
      if (z === 16) return adx <= 2 ? "#ff6820" : "#ffe066"; // flaming crown
      return "#241816";
    }
    if (z >= 17 && z <= 19 && adx === 3 && ady === 0) return z === 19 ? "#fff080" : "#ff6820";
    return null;
  });
  surtrMesh = meshFromModel(m, 2.1, 2.1, true, false);
  return surtrMesh;
}

export function drawMuspelheim(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const flaring = (realm.flareTicks ?? 0) > 0;
  const prof = fb.prof;
  prof?.begin("setup");

  const su = surtrSpot();
  const suBlend = clamp((hero.y - (SURTR_Y - 220)) / 180, 0, 1);
  const camDist = 110 + suBlend * 58;
  const camHeight = 116 - suBlend * 20;
  const cam = makeCam3D(
    { x: mCenterX(hero.y - camDist) * 0.3 + hero.x * 0.7, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: hero.y + 34 + suBlend * 26, z: hero.z + 4 + suBlend * 44 },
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
  fb.fogR = 54; fb.fogG = 22; fb.fogB = 16;
  fb.fogStart = 180; fb.fogEnd = 640;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = 0;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(32, 12, 10, fb.fogR, fb.fogG, fb.fogB, 0.35);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternX = hero.x + fwdX * 1.5 + rightX * 5.6;
  const lanternY = hero.y + fwdY * 1.5 + rightY * 5.6;
  const lanternZ = hero.z + 8.8;
  const emberK = clamp(realm.ember / EMBER_MAX, 0, 1);

  const flick = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.5, y: lanternY + rightY * 3.5, z: lanternZ + 2.2,
    r: 1, g: flaring ? 0.35 : 0.65, b: flaring ? 0.2 : 0.35,
    intensity: (flaring ? 1.8 : 0.8 + 0.7 * emberK) * flick,
    range: Math.max(48, rs.light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  for (const v of LAVA_VENTS) {
    const p = ventSpot(v);
    extras.push({ x: p.x, y: p.y, z: 14, r: 1, g: 0.42, b: 0.14, intensity: 1.4, range: 130 });
  }
  if (su.y - hero.y < 620) {
    extras.push({ x: su.x, y: su.y, z: 32, r: 1, g: 0.5, b: 0.18, intensity: 1.18, range: 190 });
  }
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.28, ambientG: 0.14, ambientB: 0.12,
    groundR: 0.22, groundG: 0.08, groundB: 0.05,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.22, sunG: 0.1, sunB: 0.08,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const from = Math.max(0, Math.floor((hero.y - 160) / PIECE));
  const to = Math.min(Math.ceil((MUSPELHEIM_LEN + 40) / PIECE), Math.floor((hero.y + 540) / PIECE));
  for (let i = from; i <= to; i++) {
    const mid = i * PIECE + PIECE * 0.5;
    fb.drawMesh(cam, mTrail.active(mid) ? trailTile(mTrail, mid, ["#ff7236", "#85b5ca", "#663129", "#465163"], "lava") : getFieldPiece(i), mCenterX(mid), mid, 0, 0, 1, 1.0);
  }
  prof?.end("terrain");

  prof?.begin("props");
  for (const v of LAVA_VENTS) {
    const p = ventSpot(v);
    if (p.y < hero.y - 160 || p.y > hero.y + 540) continue;
    fb.drawMesh(cam, getVentMesh(), p.x, p.y, 0, 0, 1, 1.15, 0.35);
    drawVoxelFlame(fb, cam, { x: p.x, y: p.y, baseZ: 1.5, size: 0.55, heat: 1.0, glowK: 1.0, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
  }
  if (su.y - hero.y < 620) {
    fb.drawMesh(cam, getSurtrGateMesh(), su.x, su.y, 0, 0, 1, 1.18, 0.28);
    // Iron tongs cradle the same coal that lands at the hearth.
    if (!rs.muspelCoalUsed) {
      const lift = s.calm ? 0 : 4 * clamp(1 - (su.y - hero.y - 62) / 100, 0, 1);
      for (const dx of [-3, 3]) fb.drawBox(cam, su.x - 12 + dx, su.y - 17, 15 + lift, su.x - 10 + dx, su.y, 17 + lift, 118, 112, 104);
      fb.drawMesh(cam, getCoalKeepsakeMesh(), su.x - 11, su.y - 15, 16 + lift, 0, 1, 1.4, 0.55);
    }
    fb.drawMesh(cam, getSurtrMesh(), su.x, su.y, 0, 0, 1, 1.25, 0.25);
    drawVoxelFlame(fb, cam, { x: su.x - 44, y: su.y + 24, baseZ: 74, size: 0.72, heat: 1.0, glowK: 1.1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
    drawVoxelFlame(fb, cam, { x: su.x + 44, y: su.y + 24, baseZ: 74, size: 0.72, heat: 1.0, glowK: 1.1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
  }
  prof?.end("props");

  prof?.begin("actors");
  const look = evaluateHero(f);
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
  if (realm.ember > 0) {
    drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.16 + 0.22 * emberK, heat: 0.7 + 0.4 * emberK, glowK: 1.1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  const sinceVent = realm.t - (realm.ventAt ?? -100);
  if (sinceVent < 18 && !s.calm) {
    for (let i = 0; i < 20; i++) {
      const a = i * Math.PI / 10, radius = 80 * (sinceVent + 1) / 18;
      const x = hero.x + radius * Math.cos(a), y = hero.y + radius * Math.sin(a);
      fb.drawBox(cam, x - 1, y - 1, 1, x + 1, y + 1, 2, 255, 204, 118);
    }
  }
  for (const side of [-1, 1]) {
    const x = lanternX + side * (flaring ? 4 : 2);
    fb.drawBox(cam, x - 0.6, lanternY - 1, lanternZ - 2, x + 0.6, lanternY + 1, lanternZ + 3, 102, 76, 55);
  }
  // Fire chasers spawned when the lantern flares past its limit.
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const fr = f.rigs.foeRig("imp", false, false);
    const hop = s.calm ? 0 : Math.abs(Math.sin(s.animT * 0.2 + e.id)) * 3;
    const g = fb.glowPaint;
    fb.glowPaint = e.hitFlash > 0 ? 255 : 190;
    fb.drawMesh(cam, fr.kit.parts[0].mesh, e.x, e.y, e.z + hop, -e.yaw + Math.PI, 1.15, e.hitFlash > 0 ? 1.8 : 1.35, 0.45);
    fb.glowPaint = g;
  }
  flushRealmDeaths(f, "#ff7248", [1.0, 0.48, 0.18]);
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
  drawMuspelheimHud(f, flaring);
  prof?.end("hud");
}

function drawMuspelheimHud(f: FrameCtx, flaring: boolean): void {
  const s = f.sim, realm = s.realm!;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#ff7248";
  f.band(0, top + 30, 0.65);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`MUSPELHEIM · ${mStretchAt(s.hero.y)}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  trailSigns(f, mTrail, top + 51);

  const k = clamp(realm.ember / EMBER_MAX, 0, 1);
  const label = flaring ? `FLARING ${Math.round(realm.ember)}/${EMBER_MAX}!` : `HEAT ${Math.round(realm.ember)}/${EMBER_MAX}`;
  f.text(label, lx, top + 10, flaring || k > 0.8 ? "#ff4d4d" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#2c1412");
  f.rect(bx, top + 11, Math.round(bw * k), 4, flaring || k > 0.8 ? "#ff4d4d" : "#ff8a3a");

  if (realm.ember >= VENT_MIN) f.rect(bx + Math.round(bw * (realm.ember - VENT_SPARK_COST) / EMBER_MAX), top + 10, 1, 6, "#fff0d0");
  if (flaring) f.rect(bx, top + 16, Math.ceil(bw * (1 - realm.flareTicks! / FLARE_LIMIT)), 2, "#fff0d0");
  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#2c1412");
  f.rect(lx, top + 21, Math.round(pw * mProgressAt(s.hero.y)), 2, accent);
  for (const v of LAVA_VENTS) {
    const x = lx + Math.round(pw * mProgressAt(v.y));
    f.rect(x - 1, top + 19, 2, 6, "#ff5a24");
  }

  let y = top + 34;
  if (s.bannerTimer > 0 && !flaring) {
    f.bannerBar(y, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
    y += 16;
  }
  if (flaring) {
    const text = "OVERHEATING · VENT SPARKS NOW";
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, "#ff6840");
  }
  if (!s.showSheet && !s.showSettings) {
    const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
    const ready = s.realmSystem.canInteract;
    f.bevelButton(s.feedButtonRect(), ready ? `VENT -${VENT_SPARK_COST}` : `NEED ${VENT_MIN} HEAT`, {
      disabled: !ready,
      shape: "chamfer", bg: flaring ? "#7a2414" : "#5a2e18", accent: flaring ? "#ffe066" : "#ff7248",
      fg: "#fff0d0", keyBadge: kbE, pulse: flaring && !s.calm && ((s.t >> 3) & 1) === 1, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
