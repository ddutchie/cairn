/**
 * Helheim's kit: grave stone and bone under great roots, black past the
 * lantern. Teal is kept for the dead: teal eyes that move are coming.
 */
import type { FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { meshFromModel, type Cam3D, type Mesh3D } from "../../../pixel/raster3d";
import { drawMovingRig, humanoidPose, posePart } from "../../../pixel/rig";
import type { Enemy } from "../../sim";
import { CANDLE_REACH, CHAIN, FERRY_HALF, GUTTER_WARN, type Helheim } from "../../systems/realms/helheim";
import type { FrameCtx } from "../frame";
import { floorRing, mesh, type RealmKit } from "./kit";

const STONE: FaceStyle = { c: "#3a3648", top: "#5a546c", topAt: 0.55, vary: 0.08 };
const SLATE: FaceStyle = { c: "#2a2736", top: "#423d54", topAt: 0.55, vary: 0.08 };
const BONE: FaceStyle = { c: "#8e8894", top: "#bdb4c2", topAt: 0.6, vary: 0.06 };
const ROOT: FaceStyle = { c: "#3c3034", top: "#5e4c4e", topAt: 0.55, vary: 0.12 };
const IRON: FaceStyle = { c: "#6a6e84", top: "#a6acca", topAt: 0.6, vary: 0.07, finish: "worn" };
const RUST: FaceStyle = { c: "#6b4238", top: "#8a5848", topAt: 0.6, vary: 0.1 };
const WAX: FaceStyle = { c: "#a8a0c4", top: "#d8d0ec", topAt: 0.6, vary: 0.04, finish: "wax" };
/** A corpse candle burns down from the skull. */
const TALLOW: FaceStyle = { ...BONE, finish: "wax" };
const NAIL: FaceStyle = { c: "#a39a8c", top: "#cfc6b2", topAt: 0.55, vary: 0.12 };
const CLOTH: FaceStyle = { c: "#52405e", top: "#6e587c", topAt: 0.6, vary: 0.08, finish: "thin" };

let helMesh: Mesh3D | null = null;
/** Chunky voxel Hel: half living pale skin, half spectral dark-blue shadow, hooded cloak. */
function getHelMesh(): Mesh3D {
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


/** Stones piled over someone, with the thing they would have wanted: a shield, a doll, a cup, a boot. */
const cairn = (keeps: number) => mesh(0x43414952 + keeps, m => {
  m.blob(0, 0, 2, 10, 8, 6, STONE, 1, 0.24);
  for (let i = 0; i < 6; i++) m.blob(Math.cos(i * 1.05) * 8, Math.sin(i * 1.05) * 6, 1, 3.6, 3, 3, i % 2 ? SLATE : STONE, 0, 0.26);
  m.blob(1, 1, 9, 5, 4.4, 4, SLATE, 1, 0.24);
  m.column(0, 1, 11, 2.6, 1.7, 8, 5, STONE, { jitter: 0.16 });
  if (keeps === 0) {
    m.box(0, -7.6, 1, 9, 1.4, 9, RUST, 0.1);
    m.box(0, -8.6, 4, 3, 1, 3, IRON);
  } else if (keeps === 1) {
    m.box(-4, -7.4, 1, 3, 2, 5, CLOTH);
    m.blob(-4, -7.4, 7.4, 1.8, 1.6, 1.7, NAIL, 0, 0.08);
    m.column(5, -7, 0.4, 1.4, 1.8, 3, 7, RUST);
  } else {
    m.box(4, -7.6, 0.4, 3.4, 5, 2.4, ROOT, 0.3);
    m.box(4, -5.8, 2, 3.2, 2.6, 4, ROOT, 0.3);
    m.seg([-7, -6, 0], [-4, -8, 13], 0.8, 0.6, 4, IRON);
  }
});
const CAIRNS = [cairn(0), cairn(1), cairn(2)];
/** A root of the World Tree, come down through the roof: a knee of it, low enough to see over. */
const getRootMesh = mesh(0x524f4f54, m => {
  m.seg([-15, 3, 0], [-5, 1, 17], 7, 6, 8, ROOT);
  m.seg([-5, 1, 17], [8, 2, 19], 6, 5, 8, ROOT);
  m.seg([8, 2, 19], [17, 5, 0], 5, 3, 8, ROOT);
  m.seg([2, 1, 19], [5, 9, 31], 3.4, 0.8, 6, ROOT);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3 + 0.4;
    m.seg([Math.cos(a) * 9, Math.sin(a) * 5, 6], [Math.cos(a) * 21, Math.sin(a) * 15, 0], 2.6, 0.8, 6, ROOT);
  }
});
/** One that goes all the way up, for the far wall. */
const getGreatRootMesh = mesh(0x47524f54, m => {
  m.seg([-16, 4, 0], [-5, 6, 30], 10, 8, 8, ROOT);
  m.seg([-5, 6, 30], [9, 9, 72], 8, 11, 8, ROOT);
  m.seg([12, 3, 0], [1, 6, 36], 5, 3.4, 7, ROOT);
  m.blob(8, 0, 4, 12, 7, 9, SLATE, 1, 0.22);
});
const getCandleMesh = mesh(0x43414e44, m => {
  m.column(0, 0, 0, 7, 5.6, 3, 7, SLATE);
  m.column(0, 0, 3, 2.6, 2.2, 13, 6, TALLOW, { jitter: 0.08 });
  m.blob(0, 0, 18, 4, 3.6, 3.6, BONE, 1, 0.08);
  m.box(-1.5, -3.4, 18, 1.4, 1.2, 1.6, SLATE);
  m.box(1.5, -3.4, 18, 1.4, 1.2, 1.6, SLATE);
  for (let i = 0; i < 4; i++) m.column(Math.cos(i * 1.7) * 6.4, Math.sin(i * 1.7) * 5, 0.4, 1.4, 1, 3 + i, 5, WAX);
});
/** Shields and spears where a line held, and didn't. */
const getShieldWallMesh = mesh(0x53484c44, m => {
  for (let i = -2; i <= 2; i++) {
    if (i === 1) { m.box(i * 9, -5, 0.4, 9, 9, 1.6, RUST, 0.4); continue; }
    for (let j = 0; j < 3; j++) m.box(i * 9, -1 + (i % 2), 1 + j * 4, 8.4 - Math.abs(j - 1) * 1.6, 1.6, 4, i % 2 ? RUST : SLATE);
    m.box(i * 9, -2.2 + (i % 2), 5, 2.4, 1.2, 2.6, IRON);
    m.seg([i * 9 + 3, 3, 0], [i * 9 + 5, -6, 25 - Math.abs(i) * 3], 0.7, 0.5, 4, ROOT);
    m.box(i * 9 + 5, -6, 24 - Math.abs(i) * 3, 1.4, 1, 4.4, IRON);
  }
});
const getBellMesh = mesh(0x42454c4c, m => {
  m.column(-6, 0, 0, 1.8, 1.4, 25, 5, ROOT);
  m.column(6, 0, 0, 1.8, 1.4, 25, 5, ROOT);
  m.box(0, 0, 24, 17, 3, 2.6, ROOT);
  m.column(0, 0, 13, 4.6, 2.6, 9, 8, RUST);
  m.box(0, 0, 11.6, 1.6, 1.6, 2, IRON);
});
/** The ferry: every plank of it is dead men's nails. */
const getFerryMesh = mesh(0x46455252, m => {
  for (let i = -4; i <= 4; i++) m.box(i * 6.8, 0, -1, 6.4, 34 - Math.abs(i) * 1.6, 1.4, i % 2 ? NAIL : { c: "#867d72", top: "#b2a892", topAt: 0.55, vary: 0.12 });
  for (const side of [-1, 1]) {
    for (let j = -3; j <= 3; j++) m.box(side * 31, j * 4.6, 0, 2.6, 4.2, 4 + (j % 2 ? 0.8 : 0), NAIL, side * 0.05);
    m.seg([side * 26, 16 * side, 0], [side * 33, 19 * side, 24], 2.6, 1.4, 5, BONE);
    m.seg([side * 33, 19 * side, 24], [side * 27, 20 * side, 32], 1.4, 0.4, 5, BONE);
  }
});
const blades = (seed: number) => mesh(seed, m => {
  for (let i = 0; i < 4; i++) {
    const a = i * 2.3 + seed, x = Math.cos(a) * 3.6, y = Math.sin(a) * 3.6, tall = 9 + (i % 3) * 5;
    m.seg([x, y, 0], [x + Math.sin(a) * 3, y, tall], 1.1, 0.4, 4, IRON);
    if (i % 2) { m.box(x + Math.sin(a) * 3, y, tall - 0.6, 4.4, 1, 1, RUST); m.box(x + Math.sin(a) * 3.2, y, tall, 1, 1, 3, ROOT); }
  }
});
const BLADES = [blades(1), blades(2), blades(3)];
const getPostMesh = mesh(0x504f5354, m => {
  m.column(0, 0, 0, 8, 6, 5, 8, IRON);
  m.column(0, 0, 5, 3.4, 3, 9, 7, IRON);
  m.box(0, -3, 8, 6, 3, 3, RUST);
});
const getSleepingHoundMesh = mesh(0x484f554e, m => {
  const fur: FaceStyle = { c: "#3a2c34", top: "#5c4650", topAt: 0.5, vary: 0.1 };
  m.blob(0, 0, 7, 22, 14, 11, fur, 1, 0.12);
  m.blob(-20, -9, 5, 9, 8, 7, fur, 1, 0.1);
  m.blob(-20, -17, 3.6, 5, 7, 4, fur, 0, 0.08);
  for (const side of [-1, 1]) m.box(-20 + side * 5, -6, 11, 3, 2, 4, fur, side * 0.3);
  m.seg([20, -4, 4], [2, -17, 2], 4, 2, 6, fur);
  m.column(-14, -5, 6, 9.4, 9.4, 3, 9, RUST);
});
const getPillarMesh = mesh(0x48504c52, m => {
  m.box(0, 0, 0, 12, 12, 5, STONE);
  for (let j = 0; j < 6; j++) m.column(0, 0, 5 + j * 7, 4.6, 3.6, 7.4, 7, BONE, { jitter: 0.08 });
  for (const side of [-1, 1]) m.seg([0, 0, 45], [side * 13, -2, 56], 3, 1.2, 5, BONE);
});
/** Hel's table: a long slab, a cold plate, and a chair back taller than a door. */
const getTableMesh = mesh(0x5441424c, m => {
  m.box(0, -2, 0, 34, 10, 8, SLATE);
  m.box(0, -2, 8, 38, 13, 2, STONE);
  for (const x of [-12, 12]) m.column(x, -4, 10, 1.2, 1, 6, 5, WAX);
  m.column(-3, -5, 10, 3, 3.4, 0.9, 8, IRON);
  m.box(0, 16, 0, 26, 5, 12, SLATE);
  for (let i = -3; i <= 3; i++) m.seg([i * 4, 17, 10], [i * 7, 18, 48 - Math.abs(i) * 6], 2, 0.8, 5, BONE);
});
const getCragMesh = mesh(0x48435247, m => {
  m.blob(-8, 2, 10, 13, 6, 22, SLATE, 1, 0.22);
  m.blob(9, 2, 7, 11, 6, 15, SLATE, 1, 0.24);
  m.seg([-16, -3, 40], [3, -4, 14], 3, 1.6, 6, ROOT);
  m.seg([3, -4, 14], [14, -5, 0], 1.8, 0.8, 5, ROOT);
});
const getNicheMesh = mesh(0x4e494348, m => {
  m.box(0, 2, 0, 36, 5, 34, SLATE);
  for (let j = 0; j < 2; j++) {
    m.box(0, -1, 6 + j * 13, 30, 2, 1.8, STONE);
    for (let i = -2; i <= 2; i++) if ((i + j) % 3) { m.blob(i * 6, -1.4, 9.8 + j * 13, 2.2, 2, 2.2, BONE, 0, 0.08); }
  }
});
const getBonesMesh = mesh(0x424f4e45, m => {
  m.blob(0, 0, 1, 2.4, 2.1, 2, BONE, 0, 0.12);
  for (let i = 0; i < 4; i++) m.seg([Math.cos(i * 1.7) * 3, Math.sin(i * 1.7) * 3, 0.6], [Math.cos(i * 1.7) * 7, Math.sin(i * 1.7) * 6, 0.6], 0.7, 0.7, 4, BONE);
});
const getRubbleMesh = mesh(0x48525542, m => {
  for (let i = 0; i < 3; i++) m.blob(i * 4 - 4, (i % 2) * 3, 1, 3, 2.4, 2.2, i ? STONE : SLATE, 0, 0.24);
});
const getGateFrameMesh = mesh(0x48474652, m => {
  for (const side of [-1, 1]) {
    m.box(side * 28, 1, 0, 14, 10, 6, STONE);
    m.seg([side * 28, 1, 5], [side * 32, 1, 26], 4.4, 3.8, 6, BONE);
    m.seg([side * 32, 1, 26], [side * 21, 0, 47], 3.6, 0.8, 6, BONE);
  }
});
const getGateBarsMesh = mesh(0x48474241, m => {
  for (let i = -3; i <= 3; i++) m.seg([i * 5.4, 0, 0], [i * 5, (i % 2) * 2, 25 - Math.abs(i) * 2], 1.6, 0.8, 5, BONE);
  m.box(0, 0, 12, 37, 2, 2.4, IRON);
});

/** The one in the hero's coat: the same clothes and weapon, gone to ash, with the pack still on. */
function drawBearer(f: FrameCtx, cam: Cam3D, e: Enemy): void {
  const { fb, sim: s } = f, rig = f.rigs.heroRig(s.heroClass, "clothes", "standard");
  const still = !!e.lost, pose = humanoidPose(rig.parts.length, rig.slot, still ? e.id : s.animT * 0.16, still ? 0 : 1, e.windup && e.windupMax ? 1 - e.windup / e.windupMax : -1, 0);
  const head = posePart(rig, pose, "head");
  if (head) head.roll = 0.35;
  const yaw = -e.yaw + Math.PI, was = fb.glowPaint;
  drawMovingRig(e, fb, cam, rig, pose, e.x, e.y, e.z, yaw, e.hitFlash ? 1.8 : 0.8, 1.12);
  const bx = Math.sin(e.yaw), by = Math.cos(e.yaw);
  fb.drawBox(cam, e.x - bx * 6 - 4, e.y - by * 6 - 3, e.z + 8, e.x - bx * 6 + 4, e.y - by * 6 + 3, e.z + 17, 128, 88, 58);
  fb.glowPaint = 230;
  for (const side of [-1.5, 1.5]) {
    const x = e.x + bx * 4.6 + by * side, y = e.y + by * 4.6 - bx * side;
    fb.drawBox(cam, x - 0.7, y - 0.7, e.z + 17.4, x + 0.7, y + 0.7, e.z + 18.8, 88, 240, 214);
  }
  fb.glowPaint = was;
}

export const HELHEIM_KIT: RealmKit<Helheim> = {
  accent: "#9b8ac4",
  fog: [16, 13, 27], fogEnd: 400,
  ambient: [0.24, 0.22, 0.34], ground: [0.07, 0.06, 0.1], sun: [0.1, 0.1, 0.16],
  spark: { color: "#9b8ac4", flash: [0.62, 0.56, 0.88] },
  sea: { rgb: [14, 12, 24], glow: 20, z: -60 },
  poolChars: "~f",
  pool: (_realm, _room, _t, char) => ({ rgb: [52, 60, 98], glow: 40, z: char === "f" ? -8 : 10, surface: "water" }),
  prop(realm, char, at, i, t) {
    switch (char) {
      case "A": return { mesh: CAIRNS[i % 3](), yaw: ((i * 37) % 7 - 3) * 0.12 };
      case "T": return { mesh: getRootMesh(), yaw: i * 1.9 };
      case "W": return { mesh: getShieldWallMesh() };
      case "L": return { mesh: getCandleMesh(), light: { z: 27, dy: -4, rgb: [0.66, 0.6, 1], power: 1.15, range: 90 } };
      case "B": return { mesh: getBellMesh(), yaw: 0 };
      case "X": return { mesh: getPostMesh() };
      case "H": return { mesh: getPillarMesh() };
      case "K": return { mesh: getTableMesh(), light: { z: 40, dy: -14, rgb: [0.62, 0.56, 0.95], power: 1.3, range: 170 } };
      // Blades stand up out of the river all along it.
      case "~": {
        const roll = Math.abs(Math.imul(Math.round(at.x) * 7349 ^ Math.round(at.y) * 9151, 0x2c1b3c6d) >>> 8);
        return roll % 4 ? null : { mesh: BLADES[(roll >> 4) % 3](), dz: 9 + Math.sin(t * 0.02 + roll) * 0.8, yaw: (roll % 314) / 50 };
      }
      default: return null;
    }
  },
  walls: room => (room === 4 ? [getNicheMesh()] : room === 0 ? [getGreatRootMesh(), getCragMesh()] : [getCragMesh(), getCragMesh(), getNicheMesh()]),
  litter: () => [getBonesMesh(), getRubbleMesh(), getRubbleMesh()],
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 36 },
  foe(f, cam, realm, e) {
    if (e !== realm.bearer) return false;
    drawBearer(f, cam, e);
    return true;
  },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, t = s.calm ? 0 : s.animT, was = fb.glowPaint;
    // The edge the dead can't cross. It shivers before it falls in.
    const reach = s.realmSystem.light, soon = realm.gutterIn <= GUTTER_WARN;
    fb.glowPaint = soon ? 220 : 130;
    const lit = s.joined ? s.players.map(p => p.body) : [s.hero];
    for (const at of lit) for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2, r = reach + (soon ? Math.sin(t * 0.8 + i * 2) * 1.6 : 0);
      const x = at.x + Math.cos(a) * r, y = at.y + Math.sin(a) * r;
      if (!s.canWalkTo(x, y, false)) continue;
      const z = s.surfaceZ(x, y);
      if (soon) fb.drawBox(cam, x - 1.1, y - 1.1, z + 0.3, x + 1.1, y + 1.1, z + 1.2, 88, 224, 200);
      else fb.drawBox(cam, x - 0.9, y - 0.9, z + 0.3, x + 0.9, y + 0.9, z + 1, 255, 196, 120);
    }
    fb.glowPaint = was;
    for (const at of realm.at("L")) if (Math.abs(at.y - h.y) < 230 * f.pull) floorRing(fb, cam, at.x, at.y, at.z + 0.7, CANDLE_REACH, 1.3, [150, 136, 226], 130);
    fb.glowPaint = 235;
    for (const at of realm.at("L")) {
      if (Math.abs(at.y - h.y) > 230 * f.pull) continue;
      const w = 1.7 + Math.sin(t * 0.2 + at.x) * 0.3;
      fb.drawBox(cam, at.x - w, at.y - w, at.z + 21, at.x + w, at.y + w, at.z + 25, 158, 142, 255);
      fb.drawBox(cam, at.x - w * 0.5, at.y - w * 0.5, at.z + 25, at.x + w * 0.5, at.y + w * 0.5, at.z + 28 + w, 224, 216, 255);
    }
    fb.glowPaint = was;
    // His chain, and how far it lets him come.
    const [post] = realm.at("X"), dog = realm.boss;
    if (Math.abs(post.y - h.y) > 260 * f.pull || !dog || dog.hp <= 0 || realm.fed) return;
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2, x = post.x + Math.cos(a) * (CHAIN + 14), y = post.y + Math.sin(a) * (CHAIN + 14);
      if (s.canWalkTo(x, y, false)) fb.drawBox(cam, x - 2.6, y - 0.8, 0.3, x + 2.6, y + 0.8, 0.9, 150, 62, 60);
    }
    const dx = dog.x - post.x, dy = dog.y - post.y, d = Math.hypot(dx, dy), slack = Math.max(0, 1 - d / CHAIN);
    for (let i = 1; i < 14; i++) {
      const u = i / 14, x = post.x + dx * u, y = post.y + dy * u, z = 1.5 + 11 * (Math.abs(u - 0.5) * 2) ** 2 + 9 * (1 - slack) * Math.sin(u * Math.PI);
      const wide = i % 2 ? 2.4 : 1.2;
      fb.drawBox(cam, x - wide, y - 1.4, z, x + wide, y + 1.4, z + 2, 118, 112, 128);
    }
  },
  extra(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, t = s.calm ? 0 : s.animT, was = fb.glowPaint;
    const boat = realm.ferry;
    if (Math.abs(boat.y - h.y) < 250 * f.pull) {
      const z = -5 + Math.sin(t * 0.04) * 0.5;
      fb.drawMesh(cam, getFerryMesh(), boat.x, boat.y, z, 0, 1, 1);
      // A lamp at the prow, so it can be seen coming.
      fb.glowPaint = 230;
      fb.drawBox(cam, boat.x + 25, boat.y - FERRY_HALF, z + 29, boat.x + 28, boat.y - FERRY_HALF + 3, z + 33, 158, 142, 255);
      fb.glowPaint = was;
    }
    if (realm.fed) {
      const [post] = realm.at("X");
      if (Math.abs(post.y - h.y) < 230 * f.pull) fb.drawMesh(cam, getSleepingHoundMesh(), post.x + 34, post.y + 6, Math.sin(t * 0.03) * 0.6, 0, 1.15, 1.1);
    }
    const [k] = realm.at("K");
    if (Math.abs(k.y - h.y) < 260 * f.pull) {
      const look = Math.max(-0.5, Math.min(0.5, (k.x - h.x) * 0.008));
      fb.drawMesh(cam, getHelMesh(), k.x, k.y + 11, k.z + 6 + Math.sin(t * 0.03) * 0.5, look, 1.45, 1.3);
      if (realm.pack || s.realmSystem.lastFallWood) for (let i = 0; i < 3; i++) fb.drawBox(cam, k.x + 7, k.y - 7 + i * 3, k.z + 10, k.x + 17, k.y - 4.4 + i * 3, k.z + 13, 158, 108, 74);
    }
    // Lights that were people, drifting the way the hero is going.
    if (s.calm) return;
    fb.glowPaint = 190;
    for (let i = 0; i < 7; i++) {
      const y = h.y - 50 + ((i * 61 + t * 0.22) % 270), x = h.x + Math.sin(t * 0.012 + i * 2.3) * 95, z = h.z + 12 + Math.sin(t * 0.05 + i * 1.9) * 6;
      fb.drawBox(cam, x - 0.9, y - 0.9, z - 0.9, x + 0.9, y + 0.9, z + 0.9, 150, 178, 224);
    }
    fb.glowPaint = was;
  },
  lights(realm) {
    const f = realm.ferry, out = [{ x: f.x + 24, y: f.y - 10, z: 30, r: 0.62, g: 0.58, b: 1, intensity: 0.9, range: 90 }];
    if (realm.boss && realm.boss.hp > 0 && !realm.fed) out.push({ x: realm.boss.x, y: realm.boss.y - 18, z: 34, r: 0.9, g: 0.45, b: 0.42, intensity: 0.8, range: 100 });
    const lost = realm.bearer;
    if (lost && lost.hp > 0) out.push({ x: lost.x + 6, y: lost.y - 14, z: 26, r: 0.45, g: 0.95, b: 0.85, intensity: 0.9, range: 60 });
    return out;
  },
  gallery: {
    HEL: getHelMesh, "SHIELD CAIRN": CAIRNS[0], "DOLL CAIRN": CAIRNS[1], "BOOT CAIRN": CAIRNS[2], ROOT: getRootMesh, "GREAT ROOT": getGreatRootMesh, "CORPSE CANDLE": getCandleMesh,
    "FALLEN LINE": getShieldWallMesh, "FERRY BELL": getBellMesh, "NAIL FERRY": getFerryMesh, "RIVER BLADES": BLADES[0], "CHAIN POST": getPostMesh,
    "SLEEPING HOUND": getSleepingHoundMesh, "BONE PILLAR": getPillarMesh, "HEL'S TABLE": getTableMesh, CRAG: getCragMesh, NICHE: getNicheMesh,
    BONES: getBonesMesh, RUBBLE: getRubbleMesh, "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh,
  },
  status(realm) {
    const wait = realm.gutterIn;
    if (realm.raised) return { text: `HELD HIGH · ${Math.ceil(realm.raised / 60)}`, color: "#ffd58c" };
    if (realm.here === 4) return null;
    if (realm.here === 3 && realm.boss && realm.boss.hp > 0 && !realm.fed) return { text: "BEYOND HIS CHAIN YOU ARE SAFE", color: "#d8a8a4" };
    if (wait <= 0) return { text: "DARK · THEY ARE COMING", color: "#58e0c8" };
    return wait <= GUTTER_WARN ? { text: "THE LANTERN GUTTERS", color: "#58e0c8" } : { text: `STEADY · ${Math.ceil(wait / 60)}`, color: "#b8acd8" };
  },
};

export function drawHelBargain(f: FrameCtx): void {
  const s = f.sim, rs = s.realmSystem;
  const rects = s.helBargainRects();
  const { x, y, w } = rects[0];
  if (!rs.helAsksHere) {
    f.bevelPanel({ x: x - 8, y: y - 24, w: w + 16, h: 34 }, { bg: "#181426", border: "#9b8ac4" });
    f.textC("HEL'S BARGAIN", x + w / 2, y - 16, "#d8d0ff");
    f.textC(`${s.players.find(p => p.id === s.realm?.leader)?.name ?? "A FRIEND"} SPEAKS FOR YOU ALL`, x + w / 2, y - 4, "#9b8ac4");
    return;
  }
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
