/**
 * Muspelheim's kit: cool blue-grey glass underfoot so that orange always means
 * heat, a sea of lava round it all, and Surtr standing waist-deep behind his
 * court.
 */
import type { FaceStyle } from "../../../pixel/lowpoly";
import { drawMovingRig, humanoidPose, posePart, type RigKit } from "../../../pixel/rig";
import { buildCaveBossRig } from "../../cave-boss-models";
import {
  BLAST_REACH, CUT_WARN, FLARE_LIMIT, type Muspelheim, SURTR, TIDE_WARN,
} from "../../systems/realms/muspelheim";
import { getCoalKeepsakeMesh } from "./keepsakes";
import { floorDisc, floorRect, floorRing, mesh, type RealmKit } from "./kit";

const GLASS: FaceStyle = { c: "#39424f", top: "#66748a", topAt: 0.62, vary: 0.08, finish: "crystal" };
const BASALT: FaceStyle = { c: "#2b2a33", top: "#4b4c5a", topAt: 0.6, vary: 0.1, finish: "satin" };
const CHAR: FaceStyle = { c: "#1d1719", vary: 0.12 };
const BONE: FaceStyle = { c: "#b9ab9a", top: "#dccfb9", topAt: 0.6, vary: 0.06 };
const LAVA: FaceStyle = { c: "#ff6a26", vary: 0.08 };
const IRON: FaceStyle = { c: "#4a4148", top: "#6b5f66", topAt: 0.6, vary: 0.06, finish: "worn" };

const getVentMesh = mesh(0x56454e54, m => {
  m.column(0, 0, 0.2, 9, 8, 1, 9, LAVA);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    m.column(Math.cos(a) * 11.5, Math.sin(a) * 11.5, -0.5, 4.2, 2.4, 4 + (i % 3) * 1.6, 5, BASALT, { lean: [-Math.cos(a) * 2, -Math.sin(a) * 2] });
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.2;
    m.box(Math.cos(a) * 19, Math.sin(a) * 19, 0.1, 4, 1.4, 0.5, LAVA, a + Math.PI / 2);
  }
});

/** Hexagonal columns, broken off at different heights. */
const getColumnsMesh = mesh(0x434f4c53, m => {
  [[0, 0, 30], [6.5, 1.5, 21], [-6, 2, 24], [3, -6, 13], [-4, -5.5, 9], [9, -4, 6], [1, 6.5, 34]].forEach(([x, y, h]) => m.column(x, y, 0, 3.9, 3.7, h, 6, GLASS));
});
const getColumnWallMesh = mesh(0x43574c4c, m => {
  for (let i = -3; i <= 3; i++) m.column(i * 5.6, (i % 2) * 1.5, 0, 3.5, 3.4, 20 + ((i * 7 + 21) % 5) * 3.4, 6, i % 2 ? BASALT : GLASS);
});
/** Lava pouring off the rim into a cracked basin. */
const getFallMesh = mesh(0x46414c4c, m => {
  m.box(0, 1, 0, 24, 4, 30, BASALT);
  m.box(0, -1.4, 3, 9, 1.6, 27, LAVA);
  m.box(-2.5, -2.4, 6, 2.4, 1, 23, { c: "#ffb14a", vary: 0.05 });
  m.box(3, -2.4, 3, 1.6, 1, 22, { c: "#ffd06a", vary: 0.05 });
  m.column(0, -5, 0, 8, 7, 2, 8, BASALT);
  m.column(0, -5, 1.6, 6, 6, 0.8, 8, LAVA);
});
const getShardsMesh = mesh(0x53485244, m => {
  for (let i = 0; i < 6; i++) m.column((i - 2.5) * 4, (i % 2) * 2, 0, 2.6, 0.4, 10 + ((i * 5) % 7) * 2.2, 5, i % 3 ? BASALT : GLASS, { lean: [(i - 2.5) * 1.5, -2] });
});
/** A longship burnt to its ribs. */
const getShipMesh = mesh(0x53484950, m => {
  m.seg([-22, 0, 2], [18, 0, 2], 1.8, 1.8, 6, CHAR);
  for (let i = 0; i < 8; i++) {
    const x = -18 + i * 5, w = 9 - Math.abs(i - 3.5) * 1.3, h = 9 + (i % 3) * 3;
    for (const side of [-1, 1]) {
      m.seg([x, 0, 2], [x, side * w, 6], 1.1, 1, 5, CHAR);
      m.seg([x, side * w, 6], [x, side * (w + 1.5), i === 5 && side > 0 ? 7 : h], 1, 0.6, 5, i % 3 ? CHAR : { c: "#4a2f26", vary: 0.1 });
    }
  }
  m.seg([18, 0, 2], [25, 0, 17], 1.6, 1.2, 6, CHAR);
  m.blob(26, 0, 19, 3, 2.2, 2.6, CHAR);
  m.box(24, 0, 18, 1.4, 3.2, 1.2, LAVA);
  m.seg([-4, 0, 2], [-9, 3, 22], 1.4, 0.8, 6, CHAR);
});
/** The ribs of something Surtr once killed. */
const getRibsMesh = mesh(0x52494253, m => {
  m.seg([-13, 0, 2], [13, 0, 3], 2, 1.6, 6, BONE);
  for (let i = 0; i < 5; i++) {
    const x = -10 + i * 5;
    for (const side of [-1, 1]) {
      m.seg([x, 0, 3], [x, side * 8, 11], 1.3, 1.1, 5, BONE);
      m.seg([x, side * 8, 11], [x + 1, side * 4.5, 20 - Math.abs(i - 2) * 2], 1.1, 0.5, 5, BONE);
    }
  }
});
const getBrazierMesh = mesh(0x42525a52, m => {
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    m.seg([Math.cos(a) * 5, Math.sin(a) * 5, 0], [Math.cos(a) * 2, Math.sin(a) * 2, 12], 1.1, 0.9, 4, IRON);
  }
  m.column(0, 0, 11, 4, 7, 4.5, 8, IRON);
});
/** Where the coal waits: an anvil-stone gripped by black iron fingers. */
const getPedestalMesh = mesh(0x50454453, m => {
  m.column(0, 0, 0, 11, 8, 5, 6, GLASS);
  m.column(0, 0, 5, 6, 5, 7, 6, BASALT);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + 0.78;
    m.seg([Math.cos(a) * 5, Math.sin(a) * 5, 11], [Math.cos(a) * 6.4, Math.sin(a) * 6.4, 17], 1, 0.8, 4, IRON);
    m.seg([Math.cos(a) * 6.4, Math.sin(a) * 6.4, 17], [Math.cos(a) * 3.6, Math.sin(a) * 3.6, 21], 0.8, 0.4, 4, IRON);
  }
});
/** Low ground the lava visits: crust with the fire still in its cracks. */
const getCrustMesh = mesh(0x43525553, m => {
  m.box(0, 0, 0.05, 11.8, 11.8, 0.3, { c: "#a23c1c", vary: 0.15 });
  for (const [x, y, w, d] of [[-3, -3, 5.2, 5], [3, -3.4, 5, 4.4], [-3.4, 3, 4.4, 5], [2.8, 2.6, 5.4, 6]]) m.box(x, y, 0.2, w, d, 0.6, { c: "#332a2f", top: "#4a3d42", topAt: 0.4, vary: 0.12, finish: "gloss" });
});
const getSlabMesh = mesh(0x534c4142, m => {
  m.box(0, 0, 0, 11.2, 11.2, 0.9, GLASS);
  m.box(0, 0, 0.05, 11.9, 11.9, 0.3, { c: "#5a2a20", vary: 0.1 });
});
const getAshMesh = mesh(0x41534820, m => {
  m.blob(0, 0, 0, 5, 4, 1.8, { c: "#565058", top: "#79727a", topAt: 0.5, vary: 0.08 }, 0);
  m.blob(3.5, 2.5, 0, 2.6, 2.2, 1.2, { c: "#565058", vary: 0.08 }, 0);
});
const getClinkerMesh = mesh(0x434c4e4b, m => {
  for (let i = 0; i < 4; i++) m.blob((i % 2) * 5 - 2.5, i * 2 - 3, 0.6, 2 + (i % 3) * 0.6, 1.8, 1.6, i % 3 ? BASALT : { c: "#7d3420", vary: 0.1 }, 0);
});
const getGateFrameMesh = mesh(0x4d474652, m => {
  for (const side of [-1, 1]) {
    m.column(side * 25, 0, 0, 8.5, 5, 40, 6, BASALT, { lean: [-side * 4, 0] });
    m.column(side * 31, 3, 0, 5, 3, 25, 6, GLASS);
    m.box(side * 23.5, -6.2, 12, 1.6, 1.2, 12, LAVA);
  }
  m.box(0, 0, 36, 52, 8, 5, BASALT);
  m.box(0, -4.4, 37.4, 34, 1, 1.8, LAVA);
});
const getGateBarsMesh = mesh(0x4d474241, m => {
  for (let i = -3; i <= 3; i++) m.column(i * 5.2, 0, 0, 2.6, 0.5, 26 + (i % 2) * 4, 5, i % 2 ? BASALT : GLASS, { lean: [i * 0.5, 0] });
  m.box(0, 0, 7, 35, 2, 1.6, LAVA);
});

let surtrRig: RigKit | null = null;

/** Surtr wading behind his court: he follows the hero, lifts the sword, and brings it down on the marked ground. */
function drawSurtr(f: Parameters<NonNullable<RealmKit["extra"]>>[0], cam: Parameters<NonNullable<RealmKit["extra"]>>[1], realm: Muspelheim): void {
  const { fb, sim: s } = f, su = realm.surtr;
  if (realm.reached < realm.rooms.length - 1) return;
  const rig = surtrRig ??= buildCaveBossRig(SURTR);
  const pose = humanoidPose(rig.parts.length, rig.slot, s.calm ? 0 : s.animT * 0.04, 0, -1, 0);
  const breath = s.calm ? 0 : Math.sin(s.animT * 0.03) * 0.04;
  // The blade starts upright. Back over the shoulder, then down flat along the court.
  let arm = 0.1 + breath, lean = 0;
  if (su.phase === "wind") {
    const u = 1 - su.t / CUT_WARN;
    arm = u < 0.86 ? -0.75 * Math.min(1, u * 1.6) : -0.75 + 2.3 * ((u - 0.86) / 0.14) ** 2;
    lean = u < 0.86 ? -0.12 * u : -0.12 + 0.35 * ((u - 0.86) / 0.14);
  } else if (su.phase === "stuck") {
    arm = 1.55; lean = 0.23;
  } else if (su.phase === "done") {
    arm = 0.1; lean = 0.42;
    posePart(rig, pose, "head")!.pitch = 0.5;
  }
  pose.parts[0].pitch = lean;
  posePart(rig, pose, "armR")!.pitch = arm;
  const swordArm = 36;
  drawMovingRig(su, fb, cam, rig, pose, su.x - swordArm, realm.court.y1 - 4, -66, 0, su.phase === "wind" ? 1.3 : 1);
}

export const MUSPELHEIM_KIT: RealmKit<Muspelheim> = {
  accent: "#ff8a4a",
  fog: [58, 24, 18], fogEnd: 520,
  ambient: [0.34, 0.28, 0.32], ground: [0.3, 0.13, 0.08], sun: [0.24, 0.16, 0.14],
  spark: { color: "#ff7a3a", flash: [1, 0.45, 0.16] },
  sea: { rgb: [74, 26, 20], glow: 70, z: -20 },
  gauge: { label: "HEAT", color: k => (k > 0.8 ? "#ff4d3a" : k > 0.55 ? "#ff8a3a" : "#ffb347") },
  poolChars: "~wS",
  pool(realm, _room, t, char, at) {
    if (char === "~") return { rgb: [236, 86, 26], glow: 150, z: 2 };
    const dry = realm.tideIn(char, at);
    if (dry > TIDE_WARN) return null;
    // Rising in the cracks first, then over the ground.
    const u = 1 - dry / TIDE_WARN;
    const top = char === "w" ? 6.8 : 1.6;
    return { rgb: [255, 104 + 20 * Math.sin(t * 0.2), 30], glow: 90 + 90 * u, z: 0.9 + (top - 0.9) * u * u };
  },
  prop(realm, char, at, i, t) {
    switch (char) {
      case "V": return {
        mesh: getVentMesh(), glow: 40, flame: { z: 1, size: 0.62 + 0.08 * Math.sin(t * 0.07 + i) },
        light: { z: 14, rgb: [1, 0.44, 0.16], power: 1.3, range: 120 },
      };
      case "N": return { mesh: getColumnsMesh(), yaw: i * 1.3 };
      case "D": return { mesh: getShipMesh(), yaw: 0.5, light: { z: 10, rgb: [1, 0.4, 0.15], power: 0.5, range: 60 } };
      case "B": return { mesh: getRibsMesh(), yaw: i ? -0.5 : 0.7, scale: 1.15 };
      case "L": return { mesh: getBrazierMesh(), flame: { z: 14, size: 0.42 }, light: { z: 22, rgb: [1, 0.5, 0.2], power: 1, range: 90 } };
      case "K": return { mesh: getPedestalMesh(), light: { z: 20, dy: -8, rgb: [1, 0.56, 0.2], power: realm.surtr.phase === "done" ? 1.8 : 0.7, range: 110 } };
      case "w": return { mesh: getCrustMesh(), tint: 0.9 };
      case "S": return { mesh: getSlabMesh(), tint: realm.tideIn(char, at) < TIDE_WARN ? 1.35 : 1.05 };
      default: return null;
    }
  },
  walls: room => (room === 3 ? [getFallMesh(), getColumnWallMesh()] : room % 2 ? [getColumnWallMesh(), getFallMesh(), getShardsMesh()] : [getColumnWallMesh(), getShardsMesh(), getColumnWallMesh()]),
  litter: () => [getAshMesh(), getClinkerMesh(), getClinkerMesh()],
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 36 },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f, su = realm.surtr, r = s.realm!;
    for (const fuse of realm.fuses) {
      const u = 1 - fuse.t / 46;
      floorDisc(fb, cam, fuse.x, fuse.y, fuse.z + 1, 36 * (0.3 + 0.7 * u), [255, 170, 50], 90 + 140 * u);
      floorRing(fb, cam, fuse.x, fuse.y, fuse.z + 1.2, 36, 2, [255, 226, 140], 220);
    }
    // The blast, for a few ticks after a vent.
    const since = r.ventAt === undefined ? 99 : r.t - r.ventAt;
    if (since < 14) floorRing(fb, cam, s.hero.x, s.hero.y, s.hero.z + 2, BLAST_REACH * (since + 2) / 16, 5 * (1 - since / 14) + 1, [255, 190, 90], 230);
    if (su.phase === "wind") {
      const u = 1 - su.t / CUT_WARN;
      for (const cut of su.cuts) {
        floorRect(fb, cam, cut.x, cut.y, 0.8, cut.hx, cut.hy, [255, 70, 30], 70 + 140 * u, true);
        floorRect(fb, cam, cut.x, cut.y, 1, cut.hx * u, cut.hy * (cut.hx > cut.hy ? u : 1), [255, 170, 80], 120 + 110 * u, true);
      }
    } else if (su.phase === "stuck") {
      const pulse = s.calm ? 0.5 : 0.5 + 0.5 * Math.sin(s.animT * 0.14);
      for (const [i, cut] of su.cuts.entries()) floorRect(fb, cam, cut.x, cut.y, 0.8, cut.hx * (i ? 0.3 : 0.75), cut.hy * (i && cut.hx > cut.hy ? 0.3 : 1), i ? [190, 60, 30] : [255, 150 + 60 * pulse, 60], i ? 90 : 170 + 60 * pulse, false);
    }
  },
  extra(f, cam, realm) {
    drawSurtr(f, cam, realm);
    const [at] = realm.at("K"), s = f.sim;
    if (Math.abs(at.y - f.focus.y) > 230 * f.pull) return;
    const lift = realm.surtr.phase === "done" && !s.calm ? 3 + Math.sin(s.animT * 0.06) * 1.5 : 0;
    f.fb.drawMesh(cam, getCoalKeepsakeMesh(), at.x, at.y, at.z + 13 + lift, s.calm ? 0 : s.animT * 0.01, 1.5, 1.4, 0.5);
  },
  lights(realm) {
    const su = realm.surtr, near = realm.reached === realm.rooms.length - 1;
    return near ? [
      { x: su.x, y: realm.court.y1 - 30, z: 50, r: 1, g: 0.45, b: 0.16, intensity: 0.8, range: 200 },
      ...(su.phase === "stuck" ? [{ x: su.cuts[0].x, y: su.cuts[0].y, z: 14, r: 1, g: 0.5, b: 0.2, intensity: 1.4, range: 100 }] : []),
    ] : [];
  },
  gallery: {
    VENT: getVentMesh, "BASALT COLUMNS": getColumnsMesh, "COLUMN WALL": getColumnWallMesh, "LAVA FALL": getFallMesh, SHARDS: getShardsMesh,
    "BURNT SHIP": getShipMesh, RIBS: getRibsMesh, BRAZIER: getBrazierMesh, "COAL PEDESTAL": getPedestalMesh, CRUST: getCrustMesh,
    SLAB: getSlabMesh, "ASH MOUND": getAshMesh, CLINKER: getClinkerMesh, "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh,
  },
  status(realm) {
    const r = realm.flaring, su = realm.surtr;
    if (r) return { text: `BURSTING IN ${((FLARE_LIMIT - r) / 60).toFixed(1)}`, color: "#ff5a4a" };
    if (realm.reached < realm.rooms.length - 1) return null;
    return su.phase === "done" ? { text: "THE COAL IS YOURS", color: "#ffd58c" } : { text: `SURTR'S TEST · ${su.passed}/3`, color: "#ffb07a" };
  },
};
