/**
 * Jötunheim's kit: twilight hills where the furniture is terrain. Sleepers lie
 * across the way as big as houses, breathing. Amber is kept for eyes: whatever
 * glows amber has seen the hero.
 */
import type { FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { meshFromModel, type Cam3D, type Mesh3D } from "../../../pixel/raster3d";
import { drawMovingRig, humanoidPose, posePart, type RigKit } from "../../../pixel/rig";
import { buildCaveBossRig } from "../../cave-boss-models";
import {
  HAND_HALF, HAND_WARN, JOTUN, type Jotunheim, SLAM_REACH, SLAM_WARN, SLEEPER_HALF, type Sleeper,
} from "../../systems/realms/jotunheim";
import type { FrameCtx } from "../frame";
import { floorDisc, floorRect, floorRing, mesh, type RealmKit } from "./kit";

const SKIN: FaceStyle = { c: "#77727c", top: "#96909a", topAt: 0.6, vary: 0.07 };
const FUR: FaceStyle = { c: "#5a4a3c", top: "#7d6a55", topAt: 0.5, vary: 0.16 };
const WOOL: FaceStyle = { c: "#6b4238", top: "#8a5a48", topAt: 0.6, vary: 0.1 };
const BEARD: FaceStyle = { c: "#8f7a5c", top: "#b09a76", topAt: 0.5, vary: 0.14 };
const LEATHER: FaceStyle = { c: "#4a3528", top: "#6b4f3a", topAt: 0.6, vary: 0.08 };
const WOOD: FaceStyle = { c: "#5f4632", top: "#86684a", topAt: 0.6, vary: 0.09 };
const CRAG: FaceStyle = { c: "#4a4754", top: "#747082", topAt: 0.6, vary: 0.1 };
const MOSS: FaceStyle = { c: "#46543c", top: "#6d8256", topAt: 0.5, vary: 0.12 };
const BONE: FaceStyle = { c: "#b8ad98", top: "#ddd3ba", topAt: 0.6, vary: 0.05 };
const CLAY: FaceStyle = { c: "#8a5a40", top: "#a87452", topAt: 0.6, vary: 0.06 };
const DARK: FaceStyle = { c: "#1c1a20", vary: 0.04 };

/** A sleeper from the neck down, on his back along x, head to the west. */
const getBodyMesh = mesh(0x4a424f44, m => {
  // Hips, thighs and the knees drawn up, then boots at the east end.
  m.blob(8, 0, 9, 17, 15, 11, WOOL, 1, 0.1);
  for (const side of [-1, 1]) {
    m.seg([14, side * 7, 10], [30, side * 9, 20 + side * 2], 8, 7, 7, WOOL);
    m.seg([30, side * 9, 20 + side * 2], [43, side * 9, 6], 7, 5.5, 7, WOOL);
    m.box(45, side * 9, 0, 13, 11, 8, LEATHER);
    m.box(50, side * 9, 7, 6, 11, 10, LEATHER);
    m.box(43, side * 9, 8, 9, 12, 2.4, FUR);
  }
  m.box(3, 0, 6, 4, 31, 12, LEATHER);
  m.box(3, -14.5, 9, 5.4, 4, 7, { c: "#a0803e", top: "#caa552", topAt: 0.6, vary: 0.04, finish: "metal" });
  // The far arm behind his head.
  m.seg([-26, 13, 12], [-42, 17, 10], 6.5, 5.5, 7, SKIN);
});
/** His chest and belly: this part breathes. */
const getChestMesh = mesh(0x43485354, m => {
  m.blob(-14, 0, 11, 21, 17, 15, FUR, 1, 0.12);
  m.blob(-24, 0, 11, 11, 17.5, 11, { c: "#7a6248", top: "#a58862", topAt: 0.45, vary: 0.18 }, 1, 0.2);
  for (let i = 0; i < 5; i++) m.box(-20 + i * 6, -14.8 + Math.abs(i - 2), 12, 1.4, 1.6, 5, LEATHER);
});
const head = (awake: boolean) => mesh(0x48454144, m => {
  m.blob(-41, 0, 11, 11, 11.5, 10.5, SKIN, 1, 0.08);
  // Brow, nose up, cheeks, and a beard over his chest.
  m.box(-41, 0, 19.4, 4, 15, 3.4, SKIN, 0, 0);
  m.blob(-37, 0, 22, 3.6, 3.2, 4.4, SKIN, 0, 0.1);
  m.blob(-30, 0, 16, 9, 9.5, 6.5, BEARD, 1, 0.2);
  m.blob(-23, 0, 19, 7, 6, 4.4, BEARD, 1, 0.22);
  m.blob(-50, 0, 11, 6, 12, 9, FUR, 1, 0.2);
  for (const side of [-1, 1]) {
    m.box(-43.5, side * 4.6, 20.6, 3.4, 4.6, 1.6, awake ? { c: "#ffb44a", vary: 0 } : DARK);
    m.blob(-42, side * 11.5, 11, 2.4, 2, 3.6, SKIN, 0, 0.1);
    m.seg([-46, side * 9, 17], [-52, side * 15, 25], 2.6, 0.6, 6, BONE);
  }
});
const getHeadMesh = head(false), getHeadAwakeMesh = head(true);
/** The near arm, thrown out across the way: its back is stepped so boots can climb it. */
const getArmMesh = mesh(0x41524d20, m => {
  m.box(-8, 0, -12, 112, 33, 5.7, FUR);
  m.box(-8, 0, -6.4, 112, 12.4, 6, SKIN);
  for (let i = 0; i < 6; i++) m.box(-54 + i * 17, 0, -6.2, 3, 13, 6.4, { c: "#5f5a66", vary: 0.06 });
  // The bracer and the open hand at the far end.
  m.box(26, 0, -6.3, 15, 13.4, 6.7, LEATHER);
  for (let i = 0; i < 4; i++) m.box(56, -9 + i * 6, -10, 15, 4.6, 7.4, SKIN);
});
const getBootMesh = mesh(0x424f4f54, m => {
  m.box(0, 2, 0, 24, 33, 4, DARK);
  m.blob(0, -8, 9, 11.5, 14, 9, LEATHER, 1, 0.08);
  m.column(0, 10, 4, 11, 12, 28, 8, LEATHER, { lean: [2, 2] });
  m.column(2, 12, 29, 13.5, 12.5, 6, 8, FUR, { jitter: 0.12 });
  for (let i = 0; i < 4; i++) m.box(0, -4 + i * 2.6, 13 + i * 4.6, 12, 1.6, 1.4, BONE, i % 2 ? 0.25 : -0.25);
});
const getTableLegMesh = mesh(0x5441424c, m => {
  m.column(0, 0, 0, 17, 13, 9, 8, WOOD);
  m.column(0, 0, 9, 11, 12, 34, 8, WOOD);
  m.column(0, 0, 43, 16, 17, 7, 8, WOOD);
  for (let i = 0; i < 3; i++) m.box(-6 + i * 6, -11.6, 12 + i * 5, 1.6, 1, 14, LEATHER);
});
const getCupMesh = mesh(0x43555020, m => {
  m.column(0, 0, 0, 13, 17, 27, 12, CLAY);
  m.column(0, 0, 26, 18, 18, 3, 12, { c: "#c98f5e", top: "#dba873", topAt: 0.6, vary: 0.04 });
  m.column(0, 0, 28.4, 14.5, 14.5, 0.9, 12, DARK);
  m.seg([16, 0, 21], [26, 0, 18], 2.8, 2.8, 6, CLAY);
  m.seg([26, 0, 18], [15, 0, 7], 2.8, 2.8, 6, CLAY);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    m.box(Math.cos(a) * 15.6, Math.sin(a) * 15.6, 13, 2.4, 1, 3, { c: "#3e6470", vary: 0.05 }, a + Math.PI / 2);
  }
});
const getSpoonMesh = mesh(0x53504f4e, m => {
  m.seg([-34, 0, 1.4], [12, 0, 1.4], 1.7, 2, 6, WOOD);
  m.blob(22, 0, 1.4, 12, 8.4, 2, WOOD, 1, 0.05);
  m.blob(22, 0, 2.9, 9.4, 6, 0.8, DARK, 1, 0.05);
});
const getCrumbMesh = mesh(0x4352554d, m => {
  m.blob(0, 0, 3.6, 8, 6.6, 5, { c: "#a07b4c", top: "#cda86c", topAt: 0.5, vary: 0.14 }, 1, 0.24);
  m.blob(7, -4, 1.6, 3.6, 3, 2.2, { c: "#8d6a40", top: "#b89058", topAt: 0.5, vary: 0.14 }, 0, 0.24);
});
/** The mouth of his coat pocket, laced round the ledge. */
const getPocketMesh = mesh(0x504f434b, m => {
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI * (i / 6);
    m.blob(Math.cos(a) * 15 + 1, Math.sin(a) * 9 + 9, 6, 5, 4, 8, WOOL, 0, 0.14);
  }
  for (let i = 0; i < 4; i++) m.box(-10 + i * 7, 18, 11, 1.4, 1.6, 6, BONE);
});
const getColdFireMesh = mesh(0x46495245, m => {
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    m.blob(Math.cos(a) * 10, Math.sin(a) * 10, 2, 3.4, 3, 3, CRAG, 0, 0.2);
  }
  for (let i = 0; i < 3; i++) m.seg([Math.cos(i * 2.1) * 9, Math.sin(i * 2.1) * 9, 2], [-Math.cos(i * 2.1) * 6, -Math.sin(i * 2.1) * 6, 6], 2.6, 2.2, 6, { c: "#2c2422", vary: 0.12 });
});
const getRockMesh = mesh(0x524f434b, m => {
  m.blob(-4, 0, 9, 10, 7, 15, CRAG, 1, 0.24);
  m.blob(7, 1, 5, 7, 6, 10, CRAG, 1, 0.24);
  m.blob(-4, 1, 21, 7, 5, 3, MOSS, 0, 0.2);
});
const getBenchMesh = mesh(0x42454e43, m => {
  for (const x of [-14, 14]) m.box(x, 0, 0, 5, 9, 11, WOOD);
  m.box(0, 0, 11, 40, 11, 3.4, WOOD);
  m.box(4, 0, 14.4, 17, 10, 1.6, WOOL);
});
const getHearthMesh = mesh(0x48525448, m => {
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    m.blob(Math.cos(a) * 17, Math.sin(a) * 17, 3, 5, 4.6, 5, CRAG, 0, 0.16);
  }
  for (let i = 0; i < 3; i++) m.seg([Math.cos(i * 2.1) * 14, Math.sin(i * 2.1) * 14, 3], [-Math.cos(i * 2.1) * 9, -Math.sin(i * 2.1) * 9, 8], 3.4, 3, 6, WOOD);
});
const getCliffMesh = mesh(0x434c4946, m => {
  m.blob(-9, 1, 10, 13, 6, 22, CRAG, 1, 0.22);
  m.blob(9, 2, 8, 12, 6, 17, CRAG, 1, 0.24);
  m.blob(-8, 1, 30, 9, 4.6, 3.6, MOSS, 0, 0.2);
});
const getPineMesh = mesh(0x50494e45, m => {
  m.column(0, 1, 0, 2.4, 1.8, 11, 6, WOOD);
  for (let i = 0; i < 4; i++) m.column(0, 1, 7 + i * 7, 10 - i * 2.1, 2, 9, 7, MOSS, { jitter: 0.12 });
});
/** Wainscot as high as a barn. */
const getWallMesh = mesh(0x57414c4c, m => {
  for (let i = -2; i <= 2; i++) m.box(i * 7.2, 2, 0, 6.8, 4, 32 + ((i * 5 + 10) % 3) * 2, WOOD);
  m.box(0, -0.6, 26, 37, 2.6, 3.4, LEATHER);
});
const getShieldMesh = mesh(0x53484c44, m => {
  m.box(0, 2, 0, 36, 4, 33, WOOD);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    m.box(Math.cos(a) * 9, -1, 18 + Math.sin(a) * 9 - 2.4, 5.4, 2, 5, i % 2 ? { c: "#7d3b34", vary: 0.05 } : { c: "#c2a65e", vary: 0.05 });
  }
  m.blob(0, -2, 18, 4, 2.4, 4, CRAG, 0, 0.05);
});
const getStonesMesh = mesh(0x53544f4e, m => {
  for (let i = 0; i < 3; i++) m.blob(i * 4 - 4, (i % 2) * 3, 1, 2.8, 2.4, 2, i ? CRAG : MOSS, 0, 0.24);
});
const getTuftMesh = mesh(0x54554654, m => {
  for (let i = 0; i < 6; i++) m.seg([i - 2.5, (i % 3) - 1, 0], [(i - 2.5) * 1.9, (i % 3) - 1.6, 5 + (i % 3) * 2], 0.9, 0.2, 4, MOSS);
});
/** Two standing stones that lean together and never meet, so nothing hides the hero passing under. */
const getGateFrameMesh = mesh(0x4a474652, m => {
  for (const side of [-1, 1]) {
    m.column(side * 28, 1, 0, 9, 5, 42, 6, CRAG, { jitter: 0.1, lean: [-side * 6, 0] });
    m.blob(side * 23, 0, 41, 6, 5, 3, MOSS, 0, 0.2);
    m.blob(side * 34, 3, 4, 6, 6, 7, CRAG, 0, 0.2);
    for (let i = 0; i < 3; i++) m.box(side * (26 - i), -7.4 + i * 0.7, 9 + i * 9, 5, 1, 1.6, BONE, 0, 0);
  }
});
/** Shut with a fallen branch as thick as a tree. */
const getGateBarsMesh = mesh(0x4a474241, m => {
  m.seg([-19, 0, 5], [19, 0, 8], 5.4, 4.6, 7, WOOD);
  m.seg([-18, 0, 19], [18, 0, 14], 4.4, 5, 7, WOOD);
  for (let i = -2; i <= 2; i++) m.seg([i * 7, 0, 6], [i * 8, -4, 22 + (i % 2) * 5], 1.9, 0.7, 5, WOOD);
});
/** The hand that comes down on the causeway, palm to the ground. */
const getHandMesh = mesh(0x48414e44, m => {
  m.box(0, 4, 0, 34, 20, 10, SKIN);
  for (let i = 0; i < 4; i++) {
    m.box(-12.6 + i * 8.4, -12, 0.5, 7.2, 15, 7.6, SKIN);
    m.box(-12.6 + i * 8.4, -18.6, 2, 5, 2.4, 4, BONE);
  }
  m.box(21, 1, 1, 9, 9, 7, SKIN, 0.5);
  m.box(0, 13, 1, 27, 8, 13, LEATHER);
  m.seg([0, 14, 8], [-70, 74, 62], 9, 13, 8, FUR);
});

let giantess: Mesh3D | null = null;
export function getGiantessMesh(): Mesh3D {
  if (giantess) return giantess;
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
  return giantess = meshFromModel(m, 4.4, 4.4, true, false);
}

let chaser: RigKit | null = null;

function drawSleeper(f: FrameCtx, cam: Cam3D, realm: Jotunheim, g: Sleeper, i: number): void {
  const { fb, sim: s } = f, awake = g.slams > 0;
  const t = s.calm ? 0 : s.animT;
  const slow = realm.sleepers[i].room === 3 ? realm.breath : 0.5 + 0.5 * Math.sin(t * 0.028 + i * 2);
  fb.drawMesh(cam, getBodyMesh(), g.x, g.y, g.z, 0, 1, 1);
  // Breath lifts his chest, and his head rolls once something bothers him.
  fb.drawMesh(cam, getChestMesh(), g.x, g.y, g.z + slow * 1.8, 0, 1 + slow * 0.03, 1);
  const restless = awake ? 0.12 * Math.sin(t * 0.2) : g.stir * 0.1 * Math.sin(t * 0.13);
  fb.drawMesh(cam, awake ? getHeadAwakeMesh() : getHeadMesh(), g.x, g.y, g.z + (awake ? 4 : 0), restless, 1, awake ? 1.35 : 1);
  if (awake) {
    const u = Math.min(1, 1 - (g.t - 0) / SLAM_WARN), z = s.surfaceZ(g.at.x, g.at.y);
    if (g.t <= SLAM_WARN) fb.drawMesh(cam, getHandMesh(), g.at.x, g.at.y, z + 130 * (1 - u * u * u) + 2, 0, 1, 1.1);
  }
}

function drawChase(f: FrameCtx, cam: Cam3D, realm: Jotunheim): void {
  const { fb, sim: s } = f, c = realm.chase;
  if (c.phase === "asleep" && realm.here !== 4) return;
  if (c.phase === "done") return;
  const rig = chaser ??= buildCaveBossRig(JOTUN);
  const pose = humanoidPose(rig.parts.length, rig.slot, s.calm ? 0 : s.animT * 0.05, c.phase === "on" ? 0.5 : 0, -1, 0);
  const up = c.hand ? 1 - c.t / HAND_WARN : 0;
  posePart(rig, pose, "head")!.pitch = 0.3;
  posePart(rig, pose, c.side > 0 ? "armL" : "armR")!.pitch = -1.6 * Math.min(1, up * 2.4);
  // He wades beside the causeway, a little ahead, where the camera can see him.
  const y = (c.phase === "on" ? c.y : realm.causeway.y0 + 60) + 150, sink = c.phase === "on" ? 0 : -34;
  drawMovingRig(c, fb, cam, rig, pose, Math.max(-104, Math.min(-74, s.hero.x - 74)), y, 54 - 74 + sink, -0.55, c.phase === "on" ? 1.15 : 0.7, 1);
  if (c.hand) fb.drawMesh(cam, getHandMesh(), c.hand.x, c.hand.y, 54 + 150 * (1 - up ** 3), 0, 0.95, 1.1);
}

export const JOTUNHEIM_KIT: RealmKit<Jotunheim> = {
  accent: "#d4b47c",
  fog: [42, 44, 62], fogEnd: 540,
  ambient: [0.38, 0.38, 0.47], ground: [0.16, 0.15, 0.17], sun: [0.24, 0.22, 0.28],
  spark: { color: "#d4b47c", flash: [1, 0.8, 0.5] },
  sea: { rgb: [58, 62, 84], glow: 40, z: -70 },
  poolChars: "~",
  pool: () => ({ rgb: [56, 60, 82], glow: 40, z: 0 }),
  prop(realm, char, _at, i) {
    switch (char) {
      case "A": return { mesh: getArmMesh() };
      case "B": return { mesh: getBootMesh(), yaw: -0.7 };
      case "T": return { mesh: getTableLegMesh(), yaw: i * 0.7 };
      case "U": return { mesh: getCupMesh(), yaw: 0.8 };
      case "W": return { mesh: getSpoonMesh(), yaw: -0.3 };
      case "E": return { mesh: getCrumbMesh(), yaw: i * 2 };
      case "C": return { mesh: getPocketMesh(), light: { z: 16, rgb: [1, 0.78, 0.45], power: 0.8, range: 60 } };
      case "L": return { mesh: getColdFireMesh(), light: { z: 10, rgb: [1, 0.45, 0.2], power: 0.5, range: 60 } };
      case "N": return { mesh: getRockMesh(), yaw: i % 2 ? Math.PI : 0 };
      case "J": return { mesh: getBenchMesh() };
      case "H": return {
        mesh: getHearthMesh(), flame: { z: 5, size: 1.3 }, light: { z: 30, rgb: [1, 0.66, 0.34], power: realm.here === 5 ? 1.9 : 1.2, range: 200 },
      };
      default: return null;
    }
  },
  walls: room => (room === 2 || room === 5 ? [getWallMesh(), getWallMesh(), getShieldMesh()] : [getCliffMesh(), getCliffMesh(), getPineMesh()]),
  litter: room => (room === 2 || room === 5 ? [getCrumbMesh()] : [getStonesMesh(), getTuftMesh(), getTuftMesh()]),
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 36 },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, c = realm.chase;
    for (const g of realm.sleepers) {
      if (Math.abs(g.y - h.y) > 210 * f.pull) continue;
      if (g.slams) {
        if (g.t > SLAM_WARN) continue;
        const u = 1 - g.t / SLAM_WARN, z = s.surfaceZ(g.at.x, g.at.y) + 1;
        floorDisc(fb, cam, g.at.x, g.at.y, z, SLAM_REACH * u, [255, 150, 50], 90 + 120 * u);
        floorRing(fb, cam, g.at.x, g.at.y, z + 0.3, SLAM_REACH, 2.4, [255, 200, 110], 225);
        continue;
      }
      // Where light or a footfall would reach him: dots, amber as he stirs.
      const reach = realm.wakeReach, k = Math.min(1, g.stir * 1.6), was = fb.glowPaint;
      const corners: [number, number, number][] = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]];
      fb.glowPaint = 110 + 110 * k;
      const dot = (x: number, y: number) => {
        if (!s.canWalkTo(x, y, false)) return;
        const z = s.surfaceZ(x, y);
        fb.drawBox(cam, x - 0.9, y - 0.9, z + 0.3, x + 0.9, y + 0.9, z + 1, 150 + 105 * k, 170 + 10 * k, 190 - 130 * k);
      };
      for (const [sx, sy, q] of corners) for (let n = 0; n < 7; n++) {
        const a = (q + n / 7) * Math.PI / 2;
        dot(g.x + sx * SLEEPER_HALF.x + Math.cos(a) * reach, g.y + sy * SLEEPER_HALF.y + Math.sin(a) * reach);
      }
      for (let x = -48; x <= 48; x += 12) for (const side of [-1, 1]) dot(g.x + x, g.y + side * (SLEEPER_HALF.y + reach));
      fb.glowPaint = was;
    }
    // Crows about to cry, and the hand's shadow.
    for (const e of s.enemies) {
      const k = e.breed === "crow" ? realm.watching(e) : 0;
      if (k > 0.35) floorRing(fb, cam, e.x, e.y, s.surfaceZ(e.x, e.y) + 1, 5 + 15 * (1 - k), 1.6, [255, 180, 74], 120 + 120 * k);
    }
    if (c.hand) {
      const u = 1 - c.t / HAND_WARN;
      floorRect(fb, cam, c.hand.x, c.hand.y, h.z + 0.8, HAND_HALF.x, HAND_HALF.y, [255, 140, 50], 70 + 150 * u, true);
      floorRect(fb, cam, c.hand.x, c.hand.y, h.z + 1.1, HAND_HALF.x * u, HAND_HALF.y * u, [255, 205, 120], 210, true);
    }
    // His breath, coming down the stair.
    const g = realm.sleepers.find(it => it.room === 3)!, blow = realm.breath;
    if (blow > 0.05 && Math.abs(g.y - h.y) < 230 * f.pull) {
      const was = fb.glowPaint;
      fb.glowPaint = 120;
      for (let i = 0; i < 26; i++) {
        const x = g.x - 84 + (i * 37) % 170, y = g.y - 24 - ((i * 53 + s.animT * 4.4) % 170);
        if (!s.canWalkTo(x, y, false) || realm.sheltered(x, y)) continue;
        const z = s.surfaceZ(x, y) + 5 + (i % 4) * 4;
        fb.drawBox(cam, x - 0.6, y - 9 * blow, z, x + 0.6, y + 5 * blow, z + 0.9, 206, 218, 235);
      }
      fb.glowPaint = was;
    }
  },
  extra(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus;
    realm.sleepers.forEach((g, i) => { if (Math.abs(g.y - h.y) < 270 * f.pull) drawSleeper(f, cam, realm, g, i); });
    if (realm.reached >= 3) drawChase(f, cam, realm);
    const [k] = realm.at("K");
    if (Math.abs(k.y - h.y) > 260 * f.pull) return;
    // She sits by the fire and turns to whoever comes in.
    const look = Math.max(-0.6, Math.min(0.6, (k.x - h.x) * 0.006)), nod = s.calm ? 0 : Math.sin(s.animT * 0.03) * 0.8;
    fb.drawMesh(cam, getGiantessMesh(), k.x + 24, k.y + 4, k.z + nod - 1, look, 1, 1.15);
  },
  lights(realm) {
    const out = realm.sleepers.map(g => ({
      x: g.x - 30, y: g.y - 26, z: g.z + 36, r: g.slams ? 1 : 0.5, g: g.slams ? 0.66 : 0.62, b: g.slams ? 0.28 : 0.95, intensity: g.slams ? 1.4 : 0.8, range: 110,
    }));
    if (realm.chase.phase === "on") out.push({ x: -40, y: realm.chase.y + 60, z: 120, r: 0.75, g: 0.72, b: 0.8, intensity: 0.6, range: 200 });
    return out;
  },
  gallery: {
    "SLEEPER BODY": getBodyMesh, "SLEEPER CHEST": getChestMesh, "SLEEPER HEAD": getHeadMesh, "SLEEPER HEAD AWAKE": getHeadAwakeMesh, "SLEEPER ARM": getArmMesh,
    "GIANT HAND": getHandMesh, "GIANT BOOT": getBootMesh, "TABLE LEG": getTableLegMesh, "GIANT CUP": getCupMesh, "GIANT SPOON": getSpoonMesh,
    CRUMB: getCrumbMesh, POCKET: getPocketMesh, "COLD FIRE": getColdFireMesh, "MOSSY ROCK": getRockMesh, BENCH: getBenchMesh, HEARTH: getHearthMesh,
    CLIFF: getCliffMesh, PINE: getPineMesh, WAINSCOT: getWallMesh, "SHIELD WALL": getShieldMesh, STONES: getStonesMesh, TUFT: getTuftMesh,
    "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh, GIANTESS: getGiantessMesh,
  },
  status(realm) {
    const near = realm.sleepers.find(g => g.room === realm.here);
    if (realm.chase.phase === "on") return { text: realm.shut ? "HE IS GUESSING · RUN" : "HE SEES YOUR LIGHT · RUN", color: realm.shut ? "#c8d2e0" : "#ffb44a" };
    if (near?.slams) return { text: `AWAKE · ${near.slams} MORE`, color: "#ffb44a" };
    if (near && near.stir > 0.02) return { text: `HE STIRS · ${Math.round(near.stir * 100)}`, color: near.stir > 0.6 ? "#ffb44a" : "#d8c8a0" };
    return realm.shut ? { text: "SHUT · THE WARGS ARE BLIND", color: "#a8b4c4" } : null;
  },
};
