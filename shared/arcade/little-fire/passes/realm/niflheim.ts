/**
 * Niflheim's kit: white mist over blue ice, with a lake that shows what it has
 * kept. Venom green is kept for one thing, the brood: whatever glows green is
 * about to strike.
 */
import type { FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { meshFromModel, type Cam3D, type Mesh3D } from "../../../pixel/raster3d";
import type { Enemy } from "../../sim";
import {
  GUST_BLOW, GUST_PERIOD, ICICLE_REACH, ICICLE_WARN, LOCK, type Niflheim, RISE, SPRING_HEAT, SPRING_REACH, STRIKE_HALF,
} from "../../systems/realms/niflheim";
import type { FrameCtx } from "../frame";
import { floorDisc, floorRing, mesh, type RealmKit } from "./kit";

const SNOW: FaceStyle = { c: "#a9c0d4", top: "#e2eef8", topAt: 0.5, vary: 0.05, finish: "wax" };
const ICE: FaceStyle = { c: "#4f94c4", top: "#a4daf4", topAt: 0.6, vary: 0.08, finish: "ice" };
const DEEP: FaceStyle = { c: "#2b5f92", top: "#5da5d6", topAt: 0.6, vary: 0.1, finish: "ice" };
const BASALT: FaceStyle = { c: "#36424e", top: "#566876", topAt: 0.6, vary: 0.1, finish: "satin" };
const WATER: FaceStyle = { c: "#3f9fa4", vary: 0.03, finish: "ice" };
const COLDWATER: FaceStyle = { c: "#3d6f8c", vary: 0.03, finish: "ice" };
const PLANK: FaceStyle = { c: "#4e4038", top: "#75645a", topAt: 0.6, vary: 0.1 };
const TAR: FaceStyle = { c: "#2c2624", top: "#453c38", topAt: 0.6, vary: 0.08 };
const SAIL: FaceStyle = { c: "#8a4a48", top: "#a86a64", topAt: 0.6, vary: 0.08, finish: "thin" };
const HIDE: FaceStyle = { c: "#264250", top: "#46707f", topAt: 0.55, vary: 0.1 };
const BELLY: FaceStyle = { c: "#8fb4b8", top: "#a8ccd0", topAt: 0.6, vary: 0.05 };
const VENOM: FaceStyle = { c: "#c8f25a", vary: 0 };
const TOOTH: FaceStyle = { c: "#e6f0ea", vary: 0.03 };

const wraith = (hit: boolean) => { let made: Mesh3D | null = null; return () => made ??= meshFromModel(makeModel(9, 9, 12, (x, y, z) => {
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
  }), 1.5, 1.5, true, false); };
const getWraithMesh = wraith(false), getWraithHitMesh = wraith(true);

/** A waterfall stopped in one night: hung curtains, a bulge halfway, and a skirt of broken ice. */
const getFallMesh = mesh(0x46414c4c, m => {
  m.blob(0, 5, 22, 25, 7, 34, BASALT, 1, 0.16);
  for (let i = -3; i <= 3; i++) {
    const tall = 58 - Math.abs(i) * 5, wide = 4.6 - (Math.abs(i) % 2) * 1.2;
    m.column(i * 6.2, -1 - (i % 2 ? 1.6 : 0), 3, wide, wide * 0.7, tall, 6, i % 2 ? ICE : DEEP, { jitter: 0.12 });
    m.blob(i * 6.2, -4, 22 + (i % 3) * 5, wide * 1.05, 3, 6, ICE, 0, 0.18);
    m.blob(i * 6.6, -6, 2, 5, 4.4, 4.6, i % 2 ? SNOW : ICE, 0, 0.24);
  }
  m.blob(0, 0, 61, 24, 8, 5, SNOW, 1, 0.14);
});
const getBoatMesh = mesh(0x424f4154, m => {
  // Turned over on the shore, ribs showing where the planks have gone.
  for (let i = -4; i <= 4; i++) {
    const k = Math.cos((i / 5.4) * Math.PI / 2);
    if (i !== 1 && i !== 2) m.blob(i * 5, 0, 1, 4.6, 11 * k, 11 * k, PLANK, 0, 0.07);
    else m.seg([i * 5, -11 * k, 1], [i * 5, 0, 11 * k], 1.4, 1.4, 5, TAR);
  }
  m.seg([-24, 0, 10], [24, 0, 10], 1.5, 1.5, 5, TAR);
  m.blob(-12, 3, 9.6, 11, 6, 3, SNOW, 0, 0.16);
});
/** The longship, frozen where it sank: whole to the north, stove in to the south. */
const getShipMesh = mesh(0x53484950, m => {
  m.box(0, 1, -0.2, 132, 36, 1, PLANK);
  for (let i = -5; i <= 5; i++) m.box(i * 12, 1, 0.7, 1, 35, 0.7, TAR);
  // North side, its shields still up.
  for (let j = 0; j < 4; j++) m.box(0, 20 + j * 1.3, j * 5, 146 - j * 2, 3, 5.2, j % 2 ? PLANK : TAR);
  for (let i = -5; i <= 5; i++) m.column(i * 12.4, 17.6, 9, 4.4, 1.3, 8.6, 9, i % 2 ? SAIL : { c: "#b7a05c", top: "#d2bd78", topAt: 0.6, vary: 0.05, finish: "brushed" });
  // South side: a low broken edge.
  for (const [x, w, z] of [[-52, 34, 5], [-26, 14, 3], [28, 20, 4], [50, 22, 6]]) m.box(x, -18, 0, w, 3, z, PLANK);
  for (let i = -4; i <= 4; i++) if (i && Math.abs(i) !== 1) m.seg([i * 13, -18, 0], [i * 13.4, -21, 8 + (i % 3) * 2], 1.3, 0.8, 5, TAR);
  // Stem and stern, curling up out of the ice, and a dragon with rime on its teeth.
  for (const side of [-1, 1]) {
    m.seg([side * 66, 1, 0], [side * 78, 1, 20], 7, 5, 7, TAR);
    m.seg([side * 78, 1, 20], [side * 79, 1, 40], 5, 3.6, 7, TAR);
  }
  m.blob(-81, 1, 45, 9, 4.6, 5, TAR, 1, 0.08);
  m.box(-90, 1, 41, 8, 5, 3, PLANK);
  for (const y of [-2, 4]) m.box(-85, y, 47, 2.4, 1.4, 2, SAIL);
  // The mast lies over the north side with its sail frozen stiff.
  m.seg([6, 6, 0], [24, 30, 64], 2.8, 2, 7, PLANK);
  m.seg([-14, 26, 50], [52, 33, 60], 1.6, 1.6, 6, PLANK);
  for (let i = 0; i < 6; i++) m.box(-8 + i * 11, 28 + i, 26 + (i % 2) * 5, 10, 1.4, 27 - (i % 3) * 6, i % 2 ? SAIL : { c: "#b9b0a4", top: "#cfc8bd", topAt: 0.6, vary: 0.06 });
  m.blob(-46, 20, 19, 18, 4, 3, SNOW, 0, 0.18);
  m.blob(44, 21, 19, 14, 4, 3, SNOW, 0, 0.18);
});
const spring = (hot: boolean) => mesh(0x53505247, m => {
  m.column(0, 0, -0.8, 27, 27, 1.5, 14, BASALT);
  m.column(0, 0, 0.2, 21, 21, 1, 14, hot ? WATER : COLDWATER);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    // Open to the south, where boots come in.
    if (Math.sin(a) < -0.7) continue;
    m.blob(Math.cos(a) * 23, Math.sin(a) * 23, 1.6, 4.6, 4.2, 3.2 + (i % 3) * 1.4, hot ? BASALT : SNOW, 0, 0.24);
  }
});
const getSpringMesh = spring(true), getColdSpringMesh = spring(false);
const getHvergelmirMesh = mesh(0x48564552, m => {
  m.column(0, 0, -0.6, 32, 20, 2, 16, WATER);
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2;
    m.blob(Math.cos(a) * 32, Math.sin(a) * 19, 2, 5.4, 4.8, 4 + (i % 3) * 1.6, BASALT, 0, 0.22);
  }
  for (const side of [-1, 1]) {
    m.column(side * 31, 18, 0, 7, 5, 48, 6, BASALT, { lean: [-side * 4, 0] });
    m.blob(side * 27, 18, 48, 6, 5, 4, SNOW, 0, 0.18);
    for (let i = 0; i < 3; i++) m.box(side * (31 - i), 13, 12 + i * 10, 4, 1, 1.8, WATER);
  }
  // The root it rises under, dripping.
  m.seg([-46, 26, 34], [0, 22, 58], 7, 9, 7, TAR);
  m.seg([0, 22, 58], [48, 27, 38], 9, 6, 7, TAR);
  for (let i = -3; i <= 3; i++) m.column(i * 9, 20, 50 - Math.abs(i) * 5 - 11, 0.3, 1.8, 12, 5, ICE);
});
/** A pool the brood uses: a ring of plates heaved up from below. */
const getPoolMesh = mesh(0x504f4f4c, m => {
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + 0.2, r = 19 + (i % 3);
    m.box(Math.cos(a) * r, Math.sin(a) * r, 9, 9, 5, 3 + (i % 3) * 2.4, i % 2 ? ICE : SNOW, a + Math.PI / 2);
  }
});
const getRockMesh = mesh(0x4e524f43, m => {
  m.blob(-4, 0, 9, 10, 7, 14, BASALT, 1, 0.24);
  m.blob(7, 1, 5, 7, 6, 9, BASALT, 1, 0.24);
  // Snow packed on the side the wind comes from.
  m.blob(-13, 0, 4, 7, 7, 7, SNOW, 0, 0.18);
  m.blob(-4, 1, 20, 8, 5.4, 3.4, SNOW, 0, 0.18);
});
const getIcicleMesh = mesh(0x4943494c, m => {
  m.column(0, 0, 0, 0.4, 5, 26, 6, ICE, { jitter: 0.1 });
  m.column(4, 1, 9, 0.3, 3, 17, 5, DEEP);
  m.column(-4, 1, 12, 0.3, 2.8, 14, 5, ICE);
});
const getShatteredMesh = mesh(0x53484154, m => {
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4;
    m.box(Math.cos(a) * (3 + i * 1.2), Math.sin(a) * (3 + i * 1.2), 0, 4.6, 3, 2 + (i % 3) * 1.6, i % 2 ? ICE : DEEP, a);
  }
});
/** The block a thrall stands in. */
const getBlockMesh = mesh(0x424c4f43, m => {
  m.column(0, 0, 0, 15, 11, 30, 7, ICE, { jitter: 0.1 });
  m.blob(3, 1, 30, 9, 8, 4, SNOW, 0, 0.2);
  for (let i = 0; i < 5; i++) m.blob(Math.cos(i * 1.3) * 14, Math.sin(i * 1.3) * 12, 1, 5, 4.4, 4, i % 2 ? SNOW : ICE, 0, 0.22);
});
/** Tall seams of old ice, blue at the heart. */
const getSeracMesh = mesh(0x53455241, m => {
  m.column(-10, 2, 0, 8, 6, 36, 5, DEEP, { jitter: 0.16, lean: [2, 1] });
  m.column(2, 2, 0, 9, 7, 45, 5, ICE, { jitter: 0.14 });
  m.column(13, 2, 0, 7, 6, 30, 5, DEEP, { jitter: 0.18, lean: [-2, 1] });
  m.blob(2, 2, 45, 7, 6, 3, SNOW, 0, 0.18);
});
const getStrataMesh = mesh(0x53545241, m => {
  for (let j = 0; j < 7; j++) m.box((j % 2) * 1.4 - 0.7, 2 + (j % 3) * 0.5, j * 6.4, 37, 6, 6.6, j % 3 === 1 ? { c: "#8cc8ea", top: "#c4e8f8", topAt: 0.6, vary: 0.05, finish: "ice" } : DEEP);
  // Something with too many ribs, a long way in.
  for (let i = 0; i < 6; i++) m.seg([-13 + i * 5, -1.6, 13], [-11 + i * 5, -1.6, 23 - Math.abs(i - 2)], 0.9, 0.5, 4, { c: "#1d4468", vary: 0 });
  m.seg([-16, -1.6, 13], [16, -1.6, 14], 1.2, 0.8, 4, { c: "#1d4468", vary: 0 });
});
const getCragMesh = mesh(0x43524147, m => {
  m.blob(-8, 2, 9, 13, 6, 20, BASALT, 1, 0.22);
  m.blob(9, 2, 6, 11, 6, 13, BASALT, 1, 0.24);
  m.blob(-7, 1, 27, 11, 5.6, 4, SNOW, 0, 0.18);
  m.blob(10, 1, 17, 9, 5.4, 3.4, SNOW, 0, 0.18);
  for (let i = 0; i < 4; i++) m.column(-14 + i * 8, -3.4, 11 + (i % 2) * 5, 0.3, 1.8, 11, 5, ICE);
});
const getDriftMesh = mesh(0x44524946, m => {
  m.blob(0, 0, 0, 7, 5, 3.6, SNOW, 1, 0.16);
  m.blob(5, -3, 0, 4, 3, 2, SNOW, 0, 0.16);
});
const getShardMesh = mesh(0x53484152, m => {
  for (let i = 0; i < 3; i++) m.column(i * 3 - 3, (i % 2) * 2, 0, 1.9, 0.4, 7 + (i % 2) * 5, 5, i % 2 ? ICE : DEEP, { lean: [(i - 1) * 2, 0] });
});
/** Two tusks of ice: nothing over the way to hide who walks under. */
const getGateFrameMesh = mesh(0x4e474652, m => {
  for (const side of [-1, 1]) {
    m.seg([side * 30, 1, 0], [side * 26, 1, 24], 8, 6, 6, DEEP);
    m.seg([side * 26, 1, 24], [side * 17, 0, 44], 6, 1.4, 6, ICE);
    m.blob(side * 32, 0, 2, 8, 7, 6, SNOW, 0, 0.2);
  }
});
const getGateBarsMesh = mesh(0x4e474241, m => {
  for (let i = -3; i <= 3; i++) m.column(i * 5.4, (i % 2) * 1.6, 0, 3.6, 1.2, 24 - Math.abs(i) * 2 + (i % 2) * 4, 5, i % 2 ? ICE : DEEP, { jitter: 0.12 });
});
const serpentHead = (open: boolean) => mesh(0x42524f4f, m => {
  // Long wedge of a skull facing south, brow horns swept back.
  m.blob(0, 2, 6, 11, 13, 8, HIDE, 1, 0.08);
  m.blob(0, -13, 5.4, 8, 12, 5, HIDE, 1, 0.08);
  m.blob(0, -11, open ? -4 : 0.6, 7, 12, 2.6, BELLY, 1, 0.06);
  if (open) m.blob(0, -7, 0.4, 5, 8, 3, { c: "#6d2438", vary: 0.05 }, 1, 0.05);
  for (const side of [-1, 1]) {
    m.box(side * 6.4, -5, 8.6, 3.4, 5, 3, VENOM);
    m.box(side * 6.6, -4, 11.6, 5, 9, 2, HIDE);
    m.seg([side * 7, 6, 11], [side * 13, 22, 18], 3, 0.6, 6, TOOTH);
    m.seg([side * 9, 7, 5], [side * 17, 15, 5], 2.4, 0.5, 5, TOOTH);
    for (let i = 0; i < 4; i++) m.column(side * (6.6 - i * 0.7), -10 - i * 3.6, open ? -1.4 : 0.4, 0.2, 1.1, 4.4, 4, TOOTH);
  }
  for (let i = 0; i < 3; i++) m.column(0, 4 + i * 5, 11 - i, 2.4, 0.3, 6 - i, 4, ICE);
});
const getHeadMesh = serpentHead(false), getHeadOpenMesh = serpentHead(true);
const getNeckMesh = mesh(0x4e45434b, m => {
  m.blob(0, 0, 0, 9, 9, 8.4, HIDE, 1, 0.08);
  m.blob(0, -5, -2, 6, 5, 6, BELLY, 0, 0.06);
  m.column(0, 3, 6, 2.6, 0.3, 6, 4, ICE);
});

function drawWraith(f: FrameCtx, cam: Cam3D, e: Enemy): void {
  const { fb, sim: s } = f, t = s.calm ? 0 : s.animT, was = fb.glowPaint;
  const yaw = -e.yaw + Math.PI, bob = Math.sin(t * 0.09 + e.id) * 2;
  if (e.dormant) fb.stipple = true;
  fb.glowPaint = e.hitFlash ? 200 : 70;
  fb.drawMesh(cam, e.hitFlash ? getWraithHitMesh() : getWraithMesh(), e.x, e.y, e.z + bob, yaw + Math.sin(t * 0.05 + e.id) * 0.2, 1, e.dormant ? 0.7 : 1.1);
  // It trails off into the mist behind it.
  fb.stipple = true;
  for (let i = 1; i <= 2; i++) {
    fb.drawMesh(cam, getWraithMesh(), e.x - Math.sin(e.yaw) * i * 5, e.y - Math.cos(e.yaw) * i * 5, e.z + bob + i * 1.5, yaw, 1 - i * 0.24, 0.9);
  }
  fb.stipple = false;
  fb.glowPaint = was;
}

function drawBrood(f: FrameCtx, cam: Cam3D, realm: Niflheim, e: Enemy): void {
  const { fb, sim: s } = f, b = realm.brood, from = realm.pool, t = s.calm ? 0 : s.animT;
  const sway = b.phase === "rise" ? Math.sin(t * 0.09) * 5 : b.phase === "trapped" ? Math.sin(t * 0.7) * 1.6 : 0;
  const head = { x: b.head.x + sway, y: b.head.y, z: b.head.z };
  // Its neck climbs out of the pool and over, higher the nearer the head is.
  const reach = Math.hypot(head.x - from.x, head.y - from.y), arch = 16 + Math.max(0, 40 - reach * 0.12);
  const n = 11, tint = e.hitFlash ? 1.9 : 1;
  for (let i = 0; i < n; i++) {
    const u = i / n, lift = b.phase === "sink" ? b.head.z : arch;
    const x = from.x + (head.x - from.x) * u + Math.sin(u * 5 + t * 0.06) * 4 * (1 - u), y = from.y + (head.y - from.y) * u + (1 - Math.min(1, reach / 40)) * 9 * Math.sin(u * Math.PI);
    fb.drawMesh(cam, getNeckMesh(), x, y, -10 + (head.z + 12) * u + Math.sin(u * Math.PI) * lift, Math.PI - e.yaw, 1.24 - u * 0.4, tint);
  }
  const open = b.phase === "strike" || (b.phase === "rise" && b.t < LOCK) || b.phase === "trapped";
  fb.drawMesh(cam, open ? getHeadOpenMesh() : getHeadMesh(), head.x, head.y, head.z + 4, Math.PI - e.yaw, 1.15, tint * 1.1);
}

export const NIFLHEIM_KIT: RealmKit<Niflheim> = {
  accent: "#9be0ff",
  fog: [104, 132, 158], fogEnd: 400,
  ambient: [0.42, 0.48, 0.58], ground: [0.2, 0.25, 0.32], sun: [0.26, 0.29, 0.34],
  spark: { color: "#cfeeff", flash: [0.6, 0.85, 1] },
  poolChars: "~i",
  pool(realm, _room, t, char, at) {
    if (char === "~") return { rgb: [20, 46, 76], glow: 40, z: 12, surface: "water" };
    const tile = realm.iceAt(at.x, at.y)!;
    if (tile.open) {
      const k = tile.open < 60 ? 1 - tile.open / 60 : 0;
      return { rgb: [18 + 60 * k, 50 + 90 * k, 78 + 110 * k], glow: 40, z: 0.5, surface: "water" };
    }
    // Clear in places, with the dark showing through, and white where it has begun to go.
    const deep = Math.sin(at.x * 0.043 + 1.7) * Math.sin(at.y * 0.051 + at.x * 0.02), clear = 0.92 - 0.12 * deep + 0.02 * Math.sin(at.x * 1.7 + at.y * 2.3), c = Math.min(1, tile.crack * 1.2);
    const flick = tile.crack > 0.6 && !((t >> 2) & 1) ? 1.14 : 1;
    return { rgb: [(84 * clear + 120 * c) * flick, (150 * clear + 80 * c) * flick, (196 * clear + 44 * c) * flick], glow: 60, z: 0.5, surface: "ice" };
  },
  prop(realm, char, at, i, t) {
    switch (char) {
      // From the lake beyond, only their broken lip stands between the camera and the hero.
      case "F": return realm.here > realm.roomAt(at.y) ? { mesh: getDriftMesh(), scale: 2.6 } : { mesh: getFallMesh(), light: { z: 26, dy: -20, rgb: [0.45, 0.75, 1], power: 0.8, range: 100 } };
      case "O": return { mesh: getBoatMesh(), yaw: 0.3 };
      case "D": return { mesh: getShipMesh(), dx: -14, dy: 0, light: { z: 30, dy: -10, rgb: [0.6, 0.8, 1], power: 0.7, range: 120 } };
      case "S": {
        const it = realm.springs[i], k = it.heat / SPRING_HEAT;
        return k > 0 ? { mesh: getSpringMesh(), light: { z: 16, rgb: [0.45, 0.95, 0.9], power: 0.45 + 0.4 * k, range: 85 } } : { mesh: getColdSpringMesh() };
      }
      case "N": return { mesh: getRockMesh() };
      case "Q": return { mesh: getPoolMesh(), yaw: i * 1.3 };
      case "K": return { mesh: getHvergelmirMesh(), light: { z: 24, dy: -10, rgb: [0.45, 0.95, 0.9], power: 0.9, range: 140 } };
      case "d": {
        const left = realm.icicles[i].t;
        if (left === 0) return { mesh: getShatteredMesh() };
        const u = left === null ? 0 : Math.max(0, 1 - left / 12), shake = left === null ? 0 : Math.sin(t * 1.3) * 1.4;
        return { mesh: getIcicleMesh(), dx: shake, dz: 64 * (1 - u * u), light: undefined, tint: 1.15, yaw: at.x };
      }
      default: return null;
    }
  },
  walls: room => (room === 3 ? [getStrataMesh(), getSeracMesh(), getStrataMesh()] : room === 0 || room === 4 ? [getCragMesh(), getCragMesh(), getSeracMesh()] : [getSeracMesh(), getCragMesh()]),
  litter: room => (room === 3 ? [getShardMesh(), getShardMesh(), getDriftMesh()] : [getDriftMesh(), getDriftMesh(), getShardMesh()]),
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 36 },
  foe(f, cam, realm, e) {
    if (e.breed === "wraith") { drawWraith(f, cam, e); return true; }
    if (e !== realm.boss) return false;
    drawBrood(f, cam, realm, e);
    return true;
  },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, b = realm.brood, t = s.calm ? 0 : s.animT, was = fb.glowPaint;
    const bar = (x: number, y: number, z: number, hx: number, hy: number, [r, g, bl]: readonly [number, number, number]) =>
      fb.drawBox(cam, x - hx, y - hy, z, x + hx, y + hy, z + 0.5, r, g, bl);
    // Cracks run out from where weight has been.
    fb.glowPaint = 130;
    for (const tile of realm.ice.values()) {
      if (tile.open || tile.crack < 0.18 || Math.abs(tile.y - h.y) > 200 * f.pull || Math.abs(tile.x - h.x) > 150 * f.pull) continue;
      const k = tile.crack, z = tile.z + 0.6;
      bar(tile.x, tile.y, z, 5.6 * k, 0.5, [238, 250, 255]);
      bar(tile.x + 1.5, tile.y, z, 0.5, 5.6 * k, [238, 250, 255]);
      if (k > 0.55) { bar(tile.x - 3, tile.y + 2.6, z, 2.6, 0.5, [30, 62, 92]); bar(tile.x + 3, tile.y - 3, z, 0.5, 2.6, [30, 62, 92]); }
    }
    for (const at of realm.icicles) {
      if (!at.t) continue;
      const u = 1 - at.t / ICICLE_WARN;
      floorDisc(fb, cam, at.x, at.y, at.z + 1, ICICLE_REACH * u, [40, 84, 130], 60);
      floorRing(fb, cam, at.x, at.y, at.z + 1.2, ICICLE_REACH, 2, [255, 255, 255], 190);
    }
    // Steam off a hot spring, less as it cools.
    fb.stipple = true;
    for (const at of realm.springs) {
      if (at.heat <= 0 || Math.abs(at.y - h.y) > 220 * f.pull) continue;
      const k = at.heat / SPRING_HEAT;
      for (let i = 0; i < 7 * k; i++) {
        const u = ((t * 0.006 + i * 0.37) % 1), a = i * 2.4, r = 2 + 4 * u;
        const x = at.x + Math.cos(a) * 13 + Math.sin(t * 0.02 + i) * 3, y = at.y + Math.sin(a) * 11, z = at.z + 4 + u * 30;
        fb.drawBox(cam, x - r, y - r, z, x + r, y + r, z + r, 222, 244, 246);
      }
    }
    fb.stipple = false;
    for (const at of realm.springs) if (at.heat > 0 && Math.abs(at.y - h.y) < 220 * f.pull) floorRing(fb, cam, at.x, at.y, at.z + 0.8, SPRING_REACH, 1.2, [120, 240, 230], 90 + 70 * (at.heat / SPRING_HEAT));
    // The brood: bubbles where it will come up, then the line of its strike.
    const from = realm.pool;
    if (b.phase === "under" && b.t < 74) {
      const u = 1 - b.t / 74;
      floorDisc(fb, cam, from.x, from.y, 0.8, 18 * u, [120, 170, 60], 110);
      fb.glowPaint = 200;
      for (let i = 0; i < 9; i++) {
        const p = (t * 0.03 + i * 0.29) % 1, a = i * 2.4, r = 1 + 2.4 * u * (1 - p);
        const x = from.x + Math.cos(a) * (3 + (i % 4) * 4), y = from.y + Math.sin(a) * (3 + (i % 4) * 4);
        fb.drawBox(cam, x - r, y - r, 1 + p * 5, x + r, y + r, 1 + p * 5 + r * 2, 200, 242, 90);
      }
    } else if (b.phase === "rise" || b.phase === "strike") {
      const locked = b.phase === "strike" || b.t <= LOCK, u = Math.min(1, 1 - (b.t - LOCK) / (RISE - LOCK));
      const dx = b.to.x - from.x, dy = b.to.y - from.y, d = Math.hypot(dx, dy) || 1;
      for (let along = 26; along < d; along += 13) {
        floorDisc(fb, cam, from.x + (dx / d) * along, from.y + (dy / d) * along, 1, locked ? 8 : 4, [190, 240, 80], locked ? 200 : 80 + 60 * u);
      }
      floorRing(fb, cam, b.to.x, b.to.y, 1.2, STRIKE_HALF + 4, 2.4, locked ? [235, 255, 140] : [170, 210, 90], locked ? 230 : 130);
    }
    fb.glowPaint = was;
  },
  extra(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, t = s.animT;
    // Thralls in their ice: it goes thin, then goes.
    for (const e of s.enemies) {
      const k = realm.thawed(e);
      if (k === null || k >= 1 || e.hp <= 0 || Math.abs(e.y - h.y) > 230 * f.pull) continue;
      fb.stipple = k > 0;
      fb.drawMesh(cam, getBlockMesh(), e.x + (k ? Math.sin(t * 0.9) * 0.6 * k : 0), e.y, e.z, e.id, 1 - 0.12 * k, 1 + 0.4 * k);
    }
    fb.stipple = false;
    // Snow on the wind: slow everywhere, sideways and thick in the squall.
    if (s.calm) return;
    const was = fb.glowPaint, blow = realm.here === 4 ? 0.25 + realm.gust * 1.6 : 0.06, n = realm.here === 4 ? 46 : 20;
    fb.glowPaint = 150;
    for (let i = 0; i < n; i++) {
      const x = h.x - 130 + ((i * 71 + t * (0.5 + blow * 4.2)) % 260), y = h.y - 70 + (i * 47) % 230, z = h.z + 4 + ((i * 29 + (260 - (t * 0.4) % 260)) % 60);
      const w = 0.7 + blow * 5;
      fb.drawBox(cam, x - w, y - 0.6, z, x + w, y + 0.6, z + 1, 236, 246, 252);
    }
    fb.glowPaint = was;
  },
  lights(realm) {
    const b = realm.brood;
    if (b.phase === "away") return [];
    if (b.phase === "under") return b.t < 74 ? [{ x: realm.pool.x, y: realm.pool.y - 6, z: 12, r: 0.7, g: 1, b: 0.3, intensity: 1.1, range: 80 }] : [];
    return [{ x: b.head.x, y: b.head.y - 18, z: b.head.z + 24, r: 0.8, g: 1, b: 0.5, intensity: 1, range: 90 }];
  },
  gallery: {
    WRAITH: getWraithMesh, "FROZEN FALL": getFallMesh, "TURNED BOAT": getBoatMesh, LONGSHIP: getShipMesh, SPRING: getSpringMesh, "COLD SPRING": getColdSpringMesh,
    HVERGELMIR: getHvergelmirMesh, "BROOD POOL": getPoolMesh, "SNOW ROCK": getRockMesh, ICICLE: getIcicleMesh, SHATTERED: getShatteredMesh, "ICE BLOCK": getBlockMesh,
    SERAC: getSeracMesh, STRATA: getStrataMesh, CRAG: getCragMesh, DRIFT: getDriftMesh, SHARDS: getShardMesh, "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh,
    "BROOD HEAD": getHeadMesh, "BROOD HEAD OPEN": getHeadOpenMesh, "BROOD NECK": getNeckMesh,
  },
  status(realm) {
    const b = realm.brood;
    if (b.phase === "trapped") return { text: "ITS HEAD IS STUCK · STRIKE", color: "#ffd58c" };
    if (realm.reached === 5 && b.phase !== "away") return { text: "STAND ON ICE · STEP OFF THE LINE", color: "#c8f25a" };
    const spring = realm.spring;
    if (spring) return { text: `HOT SPRING · ${Math.ceil(spring.heat / 60)}S LEFT`, color: "#98f2ef" };
    if (realm.here === 4) {
      const wait = GUST_PERIOD - GUST_BLOW - realm.time % GUST_PERIOD;
      return wait > 0 ? { text: `GUST IN ${Math.ceil(wait / 60)}`, color: "#cfe4f4" } : { text: "GUST · GET BEHIND A ROCK", color: "#ffffff" };
    }
    return null;
  },
};
