/**
 * The Bifröst's kit: spans of rainbow light that show only where something
 * burns, dark stone piers trimmed in gold, and the void. Boughs of the World
 * Tree drift past below, then the golden roofs of Asgard.
 */
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel, voxelShades } from "../../../pixel/models";
import { shineMesh } from "../../../pixel/rig";
import { meshFromModel, type Cam3D, type Mesh3D } from "../../../pixel/raster3d";
import { hash2, mulberry32, rgb } from "../../../pixel/terrain";
import { caveTileKey } from "../../cave";
import { type Bifrost, DOUSE_TICKS, DRINK_TICKS, POST_WARMTH, RIM_WARN, SHARD_DEEP, SHARD_HALF, VOID_GUST_WARN } from "../../systems/realms/bifrost";
import { addTube } from "../world-tree";
import { BANDS, drawRainbowWindow, drawVoid, getBranchArchMesh, glowBox } from "./dream-camp";
import { floorRing, mesh, type RealmKit } from "./kit";
import { buildNoLod } from "./shared";

const STONE: FaceStyle = { c: "#464258", top: "#5b5670", topAt: 0.55, vary: 0.09, finish: "satin" };
const SLATE: FaceStyle = { c: "#322e4c", top: "#443f62", topAt: 0.55, vary: 0.09 };
const GOLD: FaceStyle = { c: "#c9ae68", top: "#f0dfa0", topAt: 0.55, vary: 0.07, finish: "metal" };
const DARK_GOLD: FaceStyle = { c: "#8f7538", top: "#b89a52", topAt: 0.6, vary: 0.06, finish: "brushed" };
const BARK: FaceStyle = { c: "#4a3f56", top: "#66795a", topAt: 0.6, vary: 0.12 };
const LEAF: FaceStyle = { c: "#2c4f48", top: "#4c8a68", topAt: 0.5, vary: 0.14, finish: "thin" };

let postMesh: Mesh3D | null = null;
let gateMesh: Mesh3D | null = null;
let heimdallMesh: Mesh3D | null = null;
let snufferMesh: Mesh3D | null = null;
let snufferHitMesh: Mesh3D | null = null;

/** Sculpted Norse rune-brazier obelisk with stepped base, fluted shaft, and crowned fire basket. */
export function getPostMesh(): Mesh3D {
  if (postMesh) return postMesh;
  const m = new LowPoly(mulberry32(0x504f5354), true);
  const darkIron: FaceStyle = { c: "#34303e", vary: 0.06, finish: "worn" };
  // Stepped octagonal base pedestal with corner fins.
  m.column(0, 0, -2, 6.8, 6.2, 3.2, 8, STONE, { spin: Math.PI / 8 });
  m.column(0, 0, 1.2, 5.2, 4.4, 3.0, 8, STONE, { spin: Math.PI / 8 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    m.box(Math.cos(a) * 4.5, Math.sin(a) * 4.5, -1, 2.2, 2.2, 6.5, darkIron, a);
  }
  // Tapered fluted shaft with gold neck ring.
  m.column(0, 0, 4.2, 3.5, 2.7, 20.5, 6, STONE);
  m.column(0, 0, 23.8, 3.4, 3.6, 1.8, 6, DARK_GOLD);
  // Flared iron-and-stone brazier basket with four corner horns.
  m.column(0, 0, 25.6, 3.3, 5.6, 4.2, 8, darkIron, { spin: Math.PI / 8 });
  m.column(0, 0, 29.0, 4.8, 4.8, 1.0, 8, { c: "#3a241a", vary: 0.08 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const ca = Math.cos(a), sa = Math.sin(a);
    addTube(m, [
      [ca * 4.2, sa * 4.2, 27.5],
      [ca * 5.8, sa * 5.8, 31.5],
      [ca * 4.8, sa * 4.8, 34.5],
    ], [1.1, 0.9, 0.3], 4, DARK_GOLD);
  }
  postMesh = buildNoLod(m);
  return postMesh;
}

/** Monumental golden gate of Himinbjörg: stepped pillars, arched lintel, crown crest, and flanking braziers. */
export function getGateMesh(): Mesh3D {
  if (gateMesh) return gateMesh;
  const m = new LowPoly(mulberry32(0x47415445), true);
  for (const side of [-1, 1]) {
    const px = side * 38;
    // Stepped plinth base
    m.box(px, 0, -2, 16, 14, 5, STONE);
    m.box(px, 0, 3, 13, 11, 4, DARK_GOLD);
    // Fluted golden pillar
    m.column(px, 0, 7, 5.8, 4.8, 62, 8, GOLD, { spin: Math.PI / 8 });
    // Mid-shaft band & carved corbel capital
    m.box(px, 0, 36, 11.5, 11.5, 3, DARK_GOLD);
    m.box(px, 0, 68, 13.5, 12.5, 5, DARK_GOLD);
    m.box(px, 0, 73, 15.5, 13.5, 3.5, GOLD);
    // Side wing buttress fin
    m.box(px + side * 7.5, 0, 4, 3.5, 7, 34, DARK_GOLD);
    // Flanking gate brazier pedestals in front of the pillars
    const bx = side * 26, by = -14;
    m.column(bx, by, -2, 4.5, 3.4, 24, 6, GOLD);
    m.column(bx, by, 22, 3.2, 5.0, 3.6, 8, DARK_GOLD);
  }
  // Soaring twin-tier arched lintel with peaked Nordic crown.
  addTube(m, [
    [-40, 0, 74],
    [-24, 0, 82],
    [0, 0, 87],
    [24, 0, 82],
    [40, 0, 74],
  ], [5.8, 5.4, 6.2, 5.4, 5.8], 6, GOLD);
  m.box(0, 0, 76, 88, 10, 5.5, DARK_GOLD);
  // Peaked crest gable & hanging rainbow keystone crystal
  m.tri([-22, -4.8, 86], [22, -4.8, 86], [0, -4.8, 100], GOLD, [0, 0, 86], true);
  m.tri([-22, 4.8, 86], [22, 4.8, 86], [0, 4.8, 100], GOLD, [0, 0, 86], true);
  m.blob(0, -1, 72.5, 4.2, 3.0, 6.0, { c: "#c8b4ff", vary: 0.05, finish: "crystal" }, 0, 0.08);
  m.blob(0, -2, 89, 3.2, 2.2, 3.2, { c: "#ffe066", vary: 0.05, finish: "crystal" }, 0, 0.06);
  gateMesh = buildNoLod(m);
  return gateMesh;
}

/**
 * Heimdall, Watcher of the Bridge: a chunky voxel character matching the
 * proportions and craft of the valley's heroes and Wanderers (`models.ts`),
 * towering in ivory-and-gold armour with his winged horned helm, royal-blue
 * cloak, crystal-tipped spear Hofund, and curved Gjallarhorn at his hip.
 * Built facing local −y (toward the climbing hero).
 */
export function getHeimdallMesh(): Mesh3D {
  if (heimdallMesh) return heimdallMesh;
  const m = makeModel(13, 13, 21, (x, y, z) => {
    const dx = x - 6, dy = y - 6;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Hofund spear held on his left side (player's right, x = 10)
    if (x === 10 && y === 4 && z >= 0 && z <= 19) {
      if (z >= 17) return z === 19 ? "#ffffff" : "#b8e6ff";
      if (z === 16) return "#f0d060";
      if (z === 10) return "#d8b44c";
      return "#a8b4c4";
    }
    if ((x === 9 || x === 11) && y === 4 && z === 16) return "#f0d060"; // spear crossguard

    // Curved gilded Gjallarhorn slung at his right hip (player's left, x = 1..2)
    if (z === 6 && x === 2 && y === 4) return "#c8a038";
    if (z === 7 && (x === 1 || x === 2) && y === 3) return "#e8c860";
    if (z === 8 && x === 1 && (y === 2 || y === 3)) return "#f5dfa0";
    if (z === 9 && x === 1 && y === 2) return "#fff0b8";

    // Flowing royal-blue cloak with golden hem behind (dy = 3)
    if (dy === 3 && z >= 1 && z <= 10 && adx <= (z < 4 ? 3 : 2)) {
      return z === 1 ? "#d8b44c" : z % 2 === 0 ? "#244478" : "#2e5490";
    }

    // Boots & greaves (z = 0..4)
    if (z < 5) {
      if ((adx === 1 || adx === 2) && ady <= 1) {
        if (z < 2) return dy === -1 && z === 0 ? "#b8963e" : "#4a3828";
        return z === 4 ? "#c9a84c" : "#dcd4c0";
      }
      return null;
    }

    // Torso: white lamellar cuirass, gold trim, belt & broad pauldrons (z = 5..11)
    if (z <= 11) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      // Broad golden pauldrons on shoulders
      if (z === 10 && adx === 3 && ady <= 1) return "#f0d060";
      if (z === 11 && adx === 3 && ady === 0) return "#fff0a8";
      // Sleeves & gauntlets
      if (adx === 3 && z >= 6 && z <= 9 && ady <= 1) {
        return z === 6 ? "#c9a84c" : "#d8d0bc";
      }
      // Belt & buckle
      if (z === 6) return dx === 0 && dy === -2 ? "#ffe066" : "#5e3c20";
      // Tunic hem
      if (z === 5) return (x + y) % 2 === 0 ? "#2e5490" : "#d8b44c";
      // Royal gold breastplate stripe & wool mantle collar
      if (z === 11 && adx <= 2 && ady <= 2) {
        if (dy === -2 && adx === 1) return "#ffe066";
        return "#e8d29c";
      }
      if (dy === -2 && dx === 0) return "#e8c85a";
      if (dy === 2 && adx <= 2 && z >= 7) return "#244478";
      return (x + z) % 2 === 0 ? "#f2ead6" : "#e2d8c0";
    }

    // Bearded face & golden helm (z = 12..15)
    if (z <= 15) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      // Beard hanging slightly forward
      if (z === 12 && dy === -2 && adx <= 1) return "#d8ccb6";
      // Watchful glowing eyes
      if (z === 13 && dy === -2 && adx === 1) return "#ffe896";
      // Warm skin on face
      if (dy <= -1 && z <= 14 && adx <= 1) return z === 14 ? "#ecc49c" : "#e4b88c";
      // Helm nasal guard
      if (z === 14 && dy === -2 && dx === 0) return "#e8c85a";
      // Golden helm dome & cheekguards
      return z === 15 ? "#f5d870" : "#d4b048";
    }

    // Helm crown + sweeping gilded horns (z = 16..18)
    if (z === 16) {
      if (adx <= 1 && ady <= 1) return "#f5d870";
      if (adx === 3 && ady === 0) return "#f0e6cc";
      return null;
    }
    if (z === 17 && adx === 4 && ady === 0) return "#f5ecd6";
    if (z === 18 && adx === 4 && ady === 0) return "#ffffff";
    return null;
  });
  heimdallMesh = shineMesh(meshFromModel(m, 1.95, 1.95, true, false), Object.fromEntries([
    // His spear, horn, pauldrons, buckle and helm.
    "#b8e6ff", "#f0d060", "#a8b4c4", "#c8a038", "#e8c860", "#f5dfa0", "#fff0b8", "#fff0a8", "#c9a84c", "#ffe066", "#e8c85a", "#f5d870", "#d4b048",
  ].map(hex => [hex, "metal" as const])));
  return heimdallMesh;
}

/** Cold-flame wraith snuffer: a chunky voxel creature matching the hero & shadow imps. */
export function getSnufferMesh(hit: boolean): Mesh3D {
  if (hit && snufferHitMesh) return snufferHitMesh;
  if (!hit && snufferMesh) return snufferMesh;
  const m = makeModel(9, 9, 12, (x, y, z) => {
    const dx = x - 4, dy = y - 4;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const d = adx + ady;
    // Tapered charred ash tail
    if (z < 3) {
      if (d === 0 && z >= 1) return hit ? "#e6f6ff" : "#222e46";
      if (z === 2 && d === 1) return hit ? "#ffffff" : "#344668";
      return null;
    }
    // Rounded dark-ash body wrapped in pale cold-flame shell
    if (z <= 7) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      // Bright hollow spectral eyes facing local −y
      if ((z === 5 || z === 6) && dy === -2 && adx === 1) return hit ? "#fff4b8" : "#ffffff";
      if (z === 4 && dy === -2 && dx === 0) return hit ? "#ffffff" : "#101828";
      // Glowing icy outer wisps
      if (adx === 2 || ady === 2) {
        return (x + y + z) % 2 === 0 ? (hit ? "#ffffff" : "#8ec8ff") : (hit ? "#e0f4ff" : "#c8e6ff");
      }
      return hit ? "#f2fbff" : "#2a3854";
    }
    // Curling pale-blue cold-flame crown tongues
    if (z === 8 && d <= 2 && (x + y) % 2 === 0) return hit ? "#ffffff" : "#a8d8ff";
    if (z === 9 && d <= 1) return hit ? "#ffffff" : "#d8eeff";
    if (z === 10 && ((dx === 0 && dy === 0) || (dx === 1 && dy === -1))) return hit ? "#ffffff" : "#e8f6ff";
    if (z === 11 && dx === 0 && dy === 0) return hit ? "#ffffff" : "#9ec8f8";
    return null;
  });
  const mesh = shineMesh(meshFromModel(m, 1.28, 1.28, true, false), Object.fromEntries(
    ["#8ec8ff", "#c8e6ff", "#a8d8ff", "#d8eeff", "#e8f6ff", "#9ec8f8"].flatMap(voxelShades).map(hex => [hex, "thin"] as const)));
  if (hit) snufferHitMesh = mesh;
  else snufferMesh = mesh;
  return mesh;
}

/** A watcher of the bridge, worn down by the wind. Low enough to see over. */
const getWatcherMesh = mesh(0x57415443, m => {
  m.box(0, 0, 0, 13, 13, 4, SLATE);
  m.column(0, 0, 4, 5, 3.8, 15, 7, STONE, { jitter: 0.08 });
  m.blob(0, -0.6, 22, 3.6, 3.4, 4, STONE, 1, 0.14);
  for (const side of [-1, 1]) m.seg([side * 3, 0, 24], [side * 7, 0, 30], 1.2, 0.3, 5, DARK_GOLD);
  m.box(0, -4.6, 5, 6, 1.4, 12, DARK_GOLD);
});
const getGateFrameMesh = mesh(0x42474652, m => {
  for (const side of [-1, 1]) {
    m.box(side * 25, 0, 0, 10, 10, 5, STONE);
    m.column(side * 25, 0, 5, 3.4, 2.8, 22, 7, GOLD);
    m.box(side * 25, 0, 27, 8, 8, 3, DARK_GOLD);
    m.blob(side * 25, 0, 32, 2.6, 2.6, 3, { c: "#c8b4ff", vary: 0.05, finish: "crystal" }, 0, 0.08);
  }
});
/** Bars of light. */
const getGateBarsMesh = mesh(0x42474241, m => {
  BANDS.forEach((c, i) => m.box((i - 2.5) * 6.6, 0, 0, 3, 1.6, 24, { c, vary: 0.03 }));
  m.box(0, 0, 11, 40, 2.2, 2, DARK_GOLD);
});
/** A piece of the bridge that came loose and never fell. */
const getShardMesh = mesh(0x42534852, m => {
  const w = (SHARD_HALF * 2) / BANDS.length;
  BANDS.forEach((c, i) => {
    const x = (i - 2.5) * w, cut = (i % 3) * 2.2;
    m.box(x, 0, -2.2, w - 0.4, SHARD_DEEP * 2 - 2 - cut, 2.2, { c, vary: 0.04 });
  });
  m.column(0, 0, -15, 3, 17, 12.6, 7, SLATE, { jitter: 0.2 });
});
/** A bough of the World Tree, far down. */
const bough = (seed: number) => mesh(0x424f5547 + seed, m => {
  const turn = seed * 1.7, c = Math.cos(turn), s = Math.sin(turn);
  addTube(m, [[-c * 95, -s * 95, -12], [-c * 30, -s * 30, 4], [c * 25, s * 25, -2], [c * 80, s * 80, 12]], [12, 10, 7, 3], 6, BARK);
  for (let i = 0; i < 9; i++) {
    const u = -46 + i * 15, side = i % 2 ? 1 : -1, x = c * u - s * side * 26, y = s * u + c * side * 26;
    m.seg([c * u, s * u, 2], [x, y, 8], 2.6, 1.2, 5, BARK);
    for (let j = 0; j < 5; j++) m.blob(x + Math.cos(j * 1.3 + i) * 8, y + Math.sin(j * 1.3 + i) * 7, 8 + (j % 3) * 2, 5.4, 4.8, 2.6, LEAF, 0, 0.3);
  }
});
/** A hall of Asgard on its own rock. */
const hall = (seed: number) => mesh(0x48414c4c + seed, m => {
  m.column(0, 0, -46, 6, 50, 44, 9, SLATE, { jitter: 0.2 });
  m.box(0, 0, -2, 58, 40, 6, STONE);
  m.box(0, 0, 4, 44, 26, 15, DARK_GOLD);
  for (const side of [-1, 1]) for (let i = -2; i <= 2; i++) m.column(i * 10, side * 16, 4, 2, 1.7, 14, 6, GOLD);
  for (const side of [-1, 1]) {
    m.tri([-27, side * 19, 18], [27, side * 19, 18], [23, 0, 36 + seed * 5], GOLD, [0, 0, 18], true);
    m.tri([-27, side * 19, 18], [23, 0, 36 + seed * 5], [-23, 0, 36 + seed * 5], GOLD, [0, 0, 18], true);
  }
  if (seed) { m.column(34, 8, 0, 8, 6, 40, 8, DARK_GOLD); m.column(34, 8, 40, 9, 0.5, 18, 8, GOLD); }
});
const BOUGHS = [bough(0), bough(1), bough(2)], HALLS = [hall(0), hall(1)];

/** What drifts by below, every so far along: boughs first, then halls. */
function drawBelow(f: Parameters<NonNullable<RealmKit<Bifrost>["ground2"]>>[0], cam: Cam3D, realm: Bifrost): void {
  const { fb, sim: s } = f, h = f.focus, end = realm.rooms[realm.rooms.length - 1].y1, mid = realm.at("K")[0].x;
  for (let i = Math.floor((h.y - 160 * f.pull) / 105); i <= Math.floor((h.y + 260 * f.pull) / 105); i++) {
    const side = i % 2 ? 1 : -1, y = i * 105 + hash2(i, 3, 5) * 40, near = Math.max(0, Math.min(1, y / end));
    const asgard = hash2(i, 7, 9) < near * 1.7 - 0.35;
    // The fork's middle is open: something passes there too.
    const x = mid + side * (realm.roomAt(y) === 2 ? 30 : 88 + hash2(i, 5, 1) * 60), z = -92 + Math.sin((s.calm ? 0 : s.animT) * 0.01 + i) * 2;
    const was = fb.glowPaint;
    fb.glowPaint = asgard ? 80 + 70 * near : 45;
    fb.drawMesh(cam, asgard ? HALLS[Math.abs(i >> 1) % 2]() : BOUGHS[Math.abs(i) % 3](), x, y, z, asgard ? side * -0.35 : i * 0.9, 1, asgard ? 1.25 : 2.2);
    fb.glowPaint = was;
  }
}

const COLOURS = BANDS.map(c => rgb(c));

export const BIFROST_KIT: RealmKit<Bifrost> = {
  accent: "#c8b4ff",
  fog: [26, 20, 52], fogEnd: 520,
  ambient: [0.3, 0.27, 0.44], ground: [0.11, 0.09, 0.2], sun: [0.2, 0.18, 0.28],
  spark: { color: "#c8e6ff", flash: [0.65, 0.86, 1] },
  poolChars: "sr",
  pool(realm, _room, t, char, at) {
    if (char === "r" && realm.rimOut) return null;
    const column = Math.round((at.x - realm.at("K")[0].x) / 12), colour = COLOURS[((column + 3) % 6 + 6) % 6];
    // It is only as bright as what burns near it.
    let k = 0.16 + 0.84 * realm.glow(at.x, at.y);
    if (char === "r" && realm.rimIn < RIM_WARN) k *= 0.45 + 0.35 * Math.sin(t * 0.5 + at.y);
    return { rgb: [colour[0] * k, colour[1] * k, colour[2] * k], glow: 40 + 90 * k, z: 0.4, still: true };
  },
  prop(realm, char, at, i) {
    if (char === "L" || char === "U") {
      const n = char === "L" ? realm.posts.indexOf(at) : i, k = char === "L" ? +realm.lit[n] : Math.min(1, realm.pyres[n] / DRINK_TICKS * 2);
      const drunk = char === "L" ? 1 - realm.doused[n] / DOUSE_TICKS : 1;
      if (!k) return { mesh: getPostMesh(), scale: char === "U" ? 1.12 : 1, tint: 0.8 };
      return {
        mesh: getPostMesh(), scale: char === "U" ? 1.12 : 1, tint: 1.15,
        flame: { z: 29.5, size: (0.3 + 0.4 * k) * (0.35 + 0.65 * drunk) },
        light: { z: 34, dy: -5, rgb: [1, 0.78, 0.5], power: 0.5 + 0.8 * k * drunk, range: 130 },
      };
    }
    if (char === "S") return { mesh: getWatcherMesh(), yaw: i % 2 ? -0.5 : 0.5 };
    if (char === "R") return { mesh: getBranchArchMesh("bifrost"), dy: 10, light: { z: 16, dy: -8, rgb: [0.7, 0.9, 0.75], power: 0.6, range: 60 } };
    if (char === "K") return { mesh: getGateMesh(), dy: 24, tint: 1.2, glow: 40, light: { z: 40, dy: -6, rgb: [1, 0.86, 0.55], power: 1.3, range: 190 } };
    return null;
  },
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 40 },
  keeper: { get mesh() { return getHeimdallMesh(); }, light: [0.85, 0.8, 1] },
  foe(f, cam, realm, e) {
    if (e.breed !== "snuffer") return false;
    const { fb, sim: s } = f, hit = e.hitFlash > 0, was = fb.glowPaint;
    fb.glowPaint = hit ? 255 : 210;
    fb.drawMesh(cam, getSnufferMesh(hit), e.x, e.y, e.z + (s.calm ? 0 : Math.sin(s.animT * 0.14 + e.id) * 1.4), -e.yaw + Math.PI, realm.latched(e) ? 0.85 : 1.15, hit ? 1.5 : 1.05);
    fb.glowPaint = was;
    return true;
  },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f, h = f.focus, t = s.calm ? 0 : s.animT;
    drawVoid(f, cam, h.y, () => realm.at("K")[0].x);
    drawBelow(f, cam, realm);
    // The way back is the same window the hero came through.
    const r = s.realm, stir = r ? Math.max(0, 1 - (r.t - (r.through ?? 0)) / 150) : 0;
    for (const at of realm.at("R")) drawRainbowWindow(f, cam, at.x, at.y + 10, at.z + 1.2, 0, 1, stir);
    for (const at of realm.shards) {
      if (Math.abs(at.y - h.y) > 230 * f.pull) continue;
      const k = 0.35 + 0.65 * realm.glow(at.x, at.y), was = fb.glowPaint;
      fb.glowPaint = 90 * k;
      fb.drawMesh(cam, getShardMesh(), at.x, at.y, realm.at("m")[0].z, 0, 1, k * 1.1);
      fb.glowPaint = was;
    }
    // Gold along the edges of the piers, so a pier and the drop never read alike.
    const { floor } = realm.stage.world, { bare } = realm.stage;
    for (const cell of floor.values()) {
      if (Math.abs(cell.y - h.y) > 220 * f.pull || realm.loose(cell.x + 6, cell.y + 6)) continue;
      for (const side of [-1, 1]) {
        const key = caveTileKey(cell.x + side * 12, cell.y);
        if (floor.has(key) && !bare?.has(key)) continue;
        const x = cell.x + 6 + side * 5;
        fb.drawBox(cam, x - 1, cell.y, cell.z, x + 1, cell.y + 12, cell.z + 1.2, 176, 146, 78);
      }
    }
    // Runes on the posts, waking as the lantern comes near, and the ring each one warms.
    realm.posts.forEach((at, i) => {
      if (Math.abs(at.y - h.y) > 230 * f.pull) return;
      const near = Math.max(0, Math.min(1, 1 - (Math.hypot(at.x - h.x, at.y - h.y) - 30) / 70)), on = realm.lit[i];
      glowBox(fb, cam, at.x, at.y - 3.4, at.z + 14.5, 0.75, 7, on ? 255 : 95 + 115 * near, on ? 200 : 80 + 85 * near, on ? 105 : 255);
      if (on) floorRing(fb, cam, at.x, at.y, at.z + 0.7, POST_WARMTH, 1.2, [214, 168, 96], 110);
      const z = at.z + 9 + Math.sin(t * 0.07 + i * 1.7) * 2.2;
      glowBox(fb, cam, at.x - 14, at.y + 6, z, 1, 3.2, 185, 160, 255);
      glowBox(fb, cam, at.x + 14, at.y - 5, z + 2, 0.9, 2.8, 128, 224, 240);
    });
    // Light runs from each of its posts into the Great Snuffer: thin while it drinks, thick once it burns open.
    const boss = realm.boss;
    if (!boss || boss.hp <= 0) return;
    realm.at("U").forEach((at, i) => {
      if (!realm.pyres[i]) return;
      const wide = realm.open ? 1.8 : 0.8;
      for (let n = 0; n < 9; n++) {
        const u = ((n + (t * 0.06)) % 9) / 9;
        glowBox(fb, cam, at.x + (boss.x - at.x) * u, at.y + (boss.y - at.y) * u, at.z + 32 + Math.sin(u * Math.PI) * 14 - 8 * u, wide, wide * 2, 255, 200, 110);
      }
    });
    if (realm.open) floorRing(fb, cam, boss.x, boss.y, boss.z + 0.8, 24, 2, [255, 200, 110], 220);
  },
  extra(f) {
    // The wind, before it lands.
    const { fb, sim: s } = f, realm = s.realm!.rooms as Bifrost, h = f.focus;
    if (s.calm || realm.here !== 2 || !(realm.windRun || realm.gustIn < VOID_GUST_WARN) || !f.cam) return;
    const k = realm.windRun ? 1 : 1 - realm.gustIn / VOID_GUST_WARN;
    for (let i = 0; i < 4 + k * 10; i++) {
      const x = h.x + 150 - ((s.animT * (5 + i % 3) + i * 71) % 300), y = h.y - 60 + (i * 47) % 190;
      fb.drawRibbon(f.cam, x, y, h.z + 12 + (i * 13) % 22, x + 26, y + 2, h.z + 12 + (i * 13) % 22, 0.5, 200, 188, 240, 220);
    }
  },
  lights(realm) {
    const boss = realm.boss;
    if (!boss || boss.hp <= 0) return [];
    return [realm.open
      ? { x: boss.x, y: boss.y - 14, z: 40, r: 1, g: 0.75, b: 0.4, intensity: 1.5, range: 150 }
      : { x: boss.x, y: boss.y - 18, z: 40, r: 0.5, g: 0.7, b: 1, intensity: 0.45, range: 110 }];
  },
  gallery: {
    HEIMDALL: getHeimdallMesh, SNUFFER: () => getSnufferMesh(false), "SNUFFER STRUCK": () => getSnufferMesh(true), "RUNE POST": getPostMesh, "HEIMDALL'S GATE": getGateMesh,
    WATCHER: getWatcherMesh, "LOOSE SHARD": getShardMesh, BOUGH: BOUGHS[0], HALL: HALLS[0], "HALL AND TOWER": HALLS[1],
    "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh,
  },
  status(realm) {
    const boss = realm.boss;
    if (boss && boss.hp > 0) {
      if (realm.open) return { text: `BURNING OPEN · ${Math.ceil(realm.open / 60)}`, color: "#ffd58c" };
      const lit = realm.pyres.filter(k => k > 0).length;
      return { text: realm.rimOut ? "THE EDGE IS GONE · RELIGHT A POST" : `LIGHT BOTH POSTS AT ONCE · ${lit}/2`, color: "#c8e6ff" };
    }
    if (realm.windRun) return { text: `OUTRUN THE WIND · ${(realm.windRun / 60).toFixed(1)}`, color: "#ffe0a8" };
    if (realm.here === 2 && realm.gustIn < VOID_GUST_WARN) {
      return realm.sheltered ? { text: "THE POST SHELTERS YOU", color: "#c8b4ff" } : { text: "GUST COMING · GET TO A LIT POST", color: "#ff9e44" };
    }
    if (realm.doused.some(n => n > 30)) return { text: "THEY ARE DRINKING THE POST", color: "#c8e6ff" };
    return { text: `POSTS LIT ${realm.litCount}/${realm.posts.length}`, color: "#b8acd8" };
  },
};
