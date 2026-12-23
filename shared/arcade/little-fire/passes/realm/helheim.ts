/**
 * Helheim, below the roots, rendered: a pitch-dark stone-and-bone descent
 * where no light reaches except the hero's lantern, ending at Hel's Hall with
 * pale bone pillars, spectral teal-violet flames, and the chunky voxel queen
 * Hel (half living-pale, half shadow-blue).
 */
import { trailSigns, trailTile } from "./trail";
import { hTrail, HEL_PACT_Y } from "../../helheim";
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { makeCam3D, meshFromModel, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import { hCenterX, HEL_HALF, HEL_Y, HELHEIM_LEN, helSpot, hProgressAt, hStretchAt } from "../../helheim";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, flushRealmDeaths, lanternFlicker } from "./shared";

const PIECE = 24;
const STONE: FaceStyle = { c: "#262430", top: "#343040", topAt: 0.55, vary: 0.06 };
const BONE: FaceStyle = { c: "#8e8894", top: "#b0a8b8", topAt: 0.6, vary: 0.06 };

const pieceMeshes = new Map<number, Mesh3D>();
let hallMesh: Mesh3D | null = null;
let helMesh: Mesh3D | null = null;

function getPathPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x48454c50 + i), true);
  const mid = i * PIECE + PIECE * 0.5;
  const hw = mid >= HEL_Y - 120 ? HEL_HALF + 26 : HEL_HALF;
  m.box(0, 0, -2, hw * 2, PIECE + 0.5, 2, STONE);
  const roll = mulberry32(0x48454c44 + i * 29);
  for (const side of [-1, 1]) {
    // Stepped stone curb along the dark descent
    m.box(side * (hw - 2), 0, -0.6, 4, PIECE + 0.5, 1.2, STONE);
    if (i % 3 === 0) {
      // Stepped plinth + pale bone pillar
      m.box(side * (hw - 4), 0, -1, 10, 10, 3.2, STONE);
      m.column(side * (hw - 4), 0, 2.2, 4.2, 3.0, 30, 6, BONE, { jitter: 0.08 });
    } else if (roll() < 0.55) {
      // Cracked headstone or weathered bone pile along the margin
      const cy = (roll() - 0.5) * 12;
      if (roll() < 0.5) {
        m.box(side * (hw - 5), cy, 0, 3.2, 6.4, 9.5, STONE, side * 0.18, (roll() - 0.5) * 0.25);
      } else {
        m.blob(side * (hw - 5), cy, 1.2, 3.8, 3.2, 1.8, BONE, 0, 0.25);
        m.blob(side * (hw - 7), cy + 2, 0.9, 2.2, 2.0, 1.3, BONE, 0, 0.22);
      }
    }
  }
  pieceMeshes.set(i, buildNoLod(m));
  return pieceMeshes.get(i)!;
}

export function getHelHallMesh(): Mesh3D {
  if (hallMesh) return hallMesh;
  const m = new LowPoly(mulberry32(0x48454c48), true);
  for (const side of [-1, 1]) {
    m.box(side * 36, 22, -2, 20, 18, 5, STONE);
    m.column(side * 36, 22, 3, 8.5, 6.0, 58, 6, BONE, { jitter: 0.08 });
  }
  m.box(0, 22, 58, 92, 10, 8, STONE);
  m.box(0, 22, 66, 62, 8, 5, BONE);
  m.box(0, 2, -1, 24, 16, 12, STONE); // Hel's dais / bargain altar
  m.box(0, 2, 11, 20, 12, 1.5, BONE);
  for (let i = 0; i < 3; i++) m.box(0, -13 + 4 * i, -1, 32 - 3 * i, 5, 4 + 3 * i, STONE);
  for (const side of [-1, 1]) {
    m.column(side * 32, 18, 30, 4, 2, 28, 5, BONE, { lean: [-side * 18, 0] });
    m.box(side * 36, 22, 4, 20, 18, 4, STONE);
  }
  hallMesh = buildNoLod(m);
  return hallMesh;
}

/** Chunky voxel Hel: half living pale skin, half spectral dark-blue shadow, hooded cloak. */
export function getHelMesh(): Mesh3D {
  if (helMesh) return helMesh;
  const m = makeModel(11, 11, 17, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const leftSide = dx < 0;
    if (z < 4) {
      if (adx <= 2 && ady <= 1) return leftSide ? "#282238" : "#1c1828";
      return null;
    }
    if (z <= 10) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      if (z === 10) return "#7c6ea8"; // pale lavender mantle collar
      return leftSide ? "#2e2842" : "#203048";
    }
    if (z <= 15) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 13 && dy === -2 && adx === 1) return leftSide ? "#d8d0ff" : "#58e0c8";
      if (dy <= -1 && z <= 14 && adx <= 1) return leftSide ? "#d8c8bc" : "#445c7a"; // dual face
      return "#1e182a"; // deep hood
    }
    if (z === 16 && adx <= 1 && ady <= 1) return "#9b8ac4"; // crown peak
    return null;
  });
  helMesh = meshFromModel(m, 1.75, 1.75, true, false);
  return helMesh;
}

export function drawHelheim(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const prof = fb.prof;
  prof?.begin("setup");

  const hel = helSpot();
  const hBlend = clamp((hero.y - (HEL_Y - 220)) / 180, 0, 1);
  const camDist = 104 + hBlend * 38;
  const camHeight = 110 - hBlend * 18;
  const cam = makeCam3D(
    { x: hCenterX(hero.y - camDist) * 0.3 + hero.x * 0.7, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: hero.y + 32 + hBlend * 22, z: hero.z + 4 + hBlend * 16 },
    fb.w, fb.h, 50, 8, 820,
  );
  f.cam = cam;
  f.lastCam = cam;
  f.stepFlashes();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.mist = null;
  fb.waterScale = 1;
  fb.overheadDeckCutaway = false;
  fb.fogR = 10; fb.fogG = 8; fb.fogB = 18;
  fb.fogStart = 80 + 58 * hBlend; fb.fogEnd = Math.max(245, rs.light * 1.65) + 105 * hBlend;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = 0;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(4, 3, 8, fb.fogR, fb.fogG, fb.fogB, 0.3);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternX = hero.x + fwdX * 1.5 + rightX * 5.6;
  const lanternY = hero.y + fwdY * 1.5 + rightY * 5.6;
  const lanternZ = hero.z + 8.8;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);

  const flick = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.5, y: lanternY + rightY * 3.5, z: lanternZ + 2.2,
    r: 1, g: 0.72 + 0.1 * emberK, b: 0.44, intensity: (0.8 + 0.7 * emberK) * flick, range: Math.max(40, rs.light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  if (Math.abs(hero.y - hTrail.start) < 180) {
    const y = hTrail.start + 40;
    extras.push({ x: hTrail.mid(y, -1), y, z: 18, r: 1, g: 0.68, b: 0.48, intensity: 1.15, range: 100 },
      { x: hTrail.mid(y, 1), y, z: 18, r: 0.55, g: 0.55, b: 1, intensity: 1.25, range: 100 });
  }
  if (hel.y - hero.y < 520) {
    extras.push({ x: hel.x, y: hel.y - 15, z: 34, r: 0.58, g: 0.52, b: 0.85, intensity: 1.4, range: 170 });
  }
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.12, ambientG: 0.1, ambientB: 0.19,
    groundR: 0.04, groundG: 0.03, groundB: 0.06,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.04, sunG: 0.04, sunB: 0.08,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const from = Math.max(0, Math.floor((hero.y - 160) / PIECE));
  const to = Math.min(Math.ceil((HELHEIM_LEN + 40) / PIECE), Math.floor((hero.y + 460) / PIECE));
  for (let i = from; i <= to; i++) {
    const mid = i * PIECE + PIECE * 0.5;
    fb.drawMesh(cam, hTrail.active(mid) ? trailTile(hTrail, mid, ["#e6b78c", "#b4a1fc", "#4c3842", "#3e3854"], "crypt") : getPathPiece(i), hCenterX(mid), mid, 0, 0, 1, 1.0);
  }
  prof?.end("terrain");

  prof?.begin("props");
  if (!realm.pact && Math.abs(hero.y - HEL_PACT_Y) < 200) {
    const x = hTrail.mid(HEL_PACT_Y, -1), y = HEL_PACT_Y;
    for (let i = 0; i < 4; i++) fb.drawBox(cam, x - 8, y + i * 3, 0, x + 8, y + i * 3 + 2.7, 4, 199, 145, 91);
    drawVoxelFlame(fb, cam, { x: hTrail.mid(y, 1), y, baseZ: 1, size: 0.6, heat: 0.85,
      glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
  }
  // Drifting pale spectral soul-wisps floating along Helheim's descent.
  if (!s.calm) {
    const g = fb.glowPaint;
    fb.glowPaint = 200;
    for (let k = 0; k < 6; k++) {
      const wy = hero.y - 40 + ((k * 78 + s.animT * 0.25) % 380);
      const wx = hCenterX(wy) + Math.sin(s.animT * 0.03 + k * 2.3) * (HEL_HALF - 10);
      const wz = 8 + Math.sin(s.animT * 0.06 + k * 1.9) * 5;
      fb.drawBox(cam, wx - 1.1, wy - 1.1, wz - 1.1, wx + 1.1, wy + 1.1, wz + 1.1, 158, 198, 224, false, 1);
    }
    fb.glowPaint = g;
  }
  if (hel.y - hero.y < 520) {
    if (rs.lastFallWood) {
      for (let i = 0; i < 3; i++) {
        const y = hel.y - 5 + i * 3;
        fb.drawBox(cam, hel.x - 22, y, 0, hel.x - 12, y + 2.8, 4, 158, 108, 74);
      }
    }
    fb.drawMesh(cam, getHelHallMesh(), hel.x, hel.y, 0, 0, 1, 1.1);
    fb.drawMesh(cam, getHelMesh(), hel.x, hel.y + 6, 12.5, 0, 1, 1.35);
    for (const side of [-1, 1]) {
      const g = fb.glowPaint;
      fb.glowPaint = 220;
      fb.drawBox(cam, hel.x + side * 20 - 1.6, hel.y + 10 - 1.6, 12, hel.x + side * 20 + 1.6, hel.y + 10 + 1.6, 19, 155, 138, 220, false, 1);
      fb.glowPaint = g;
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
  flushRealmDeaths(f, "#9b8ac4", [0.62, 0.56, 0.88]);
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
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#9b8ac4";
  f.band(0, top + 30, 0.65);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`HELHEIM · ${hStretchAt(s.hero.y)}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  trailSigns(f, hTrail, top + 51);
  const k = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const label = `EMBER ${Math.ceil(realm.ember)}`;
  f.text(label, lx, top + 10, k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#161224");
  f.rect(bx, top + 11, Math.round(bw * k), 4, k < 0.25 ? "#ff6b4a" : "#ffb347");
  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#161224");
  f.rect(lx, top + 21, Math.round(pw * hProgressAt(s.hero.y)), 2, accent);
  if (s.bannerTimer > 0) {
    f.bannerBar(top + 34, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
  }
  if (rs.helBargainOpen) {
    drawHelBargain(f);
    prof?.end("hud");
    return;
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
  prof?.end("hud");
}

function drawHelBargain(f: FrameCtx): void {
  const s = f.sim, rs = s.realmSystem;
  const rects = s.helBargainRects();
  const { x, y, w } = rects[0];
  f.bevelPanel({ x: x - 8, y: y - 24, w: w + 16, h: rects.length * 28 + 26 }, { bg: "#181426", border: "#9b8ac4" });
  f.textC("HEL'S BARGAIN", x + w / 2, y - 16, "#d8d0ff");
  const rows = (["wood", "fire", "keep"] as const).map((choice, i) => {
    const offer = rs.helOffer(choice);
    return {
      key: s.controllerMode === "remote" ? ["PLAY", "OK", "BACK"][i] : s.controllerConnected ? ["X", "A", "B"][i] : i + 1,
      title: [s.realm?.pact === "wood" ? "CLAIM SALVAGE" : "RESTORE LOST PACK", "BARGAIN FOR FIRE", "KEEP YOUR EMBER"][i],
      sub: offer.reason || `-${offer.cost} EMBER · +${Math.round(offer.gain)} FIRE` +
        (offer.wood ? ` · +${offer.wood} WOOD +${offer.hp} HP` : ""),
      color: offer.reason ? "#918aa2" : ["#9be0ff", "#ffb347", "#c8b4ff"][i],
    };
  });
  rects.forEach((r, i) => {
    const row = rows[i];
    f.bevelPanel(r, { bg: "#262038", border: row.color });
    f.text(`${row.key}  ${row.title}`, r.x + 6, r.y + 4, row.color);
    f.text(row.sub, r.x + 6, r.y + 13, "#d8d0ec");
  });
}
