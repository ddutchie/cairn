/**
 * Svartalfheim's kit: four forges no two alike, a floor of grates that heat
 * when one is lit, drop hammers, channels of slag, and the Master Smith.
 */
import type { FaceStyle, LowPoly } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { meshFromModel, type Mesh3D } from "../../../pixel/raster3d";
import { CHANNEL_REACH, CHANNEL_TICKS, HAMMER_REACH, HAMMER_WARN, type Svartalfheim } from "../../systems/realms/svartalfheim";
import { floorDisc, floorRing, mesh, type RealmKit } from "./kit";

const STONE: FaceStyle = { c: "#4c4c58", top: "#666674", topAt: 0.6, vary: 0.08 };
const DARK: FaceStyle = { c: "#2c2627", vary: 0.05 };
const IRON: FaceStyle = { c: "#64636e", top: "#85848f", topAt: 0.7, vary: 0.05, finish: "brushed" };
const BRONZE: FaceStyle = { c: "#a5753c", top: "#d0a05c", topAt: 0.6, vary: 0.06, finish: "brushed" };
const COAL: FaceStyle = { c: "#1a1516", vary: 0.12 };

/** The mouth every forge shares: dark, with a bronze sill. */
function mouth(m: LowPoly, y: number, w: number, z = 4): void {
  m.box(0, y, z, w, 3, 9, { c: "#140e0d", vary: 0 });
  m.box(0, y - 1.4, z - 1.5, w + 5, 3.5, 2, BRONZE);
  for (const side of [-1, 1]) m.box(side * (w / 2 + 1.6), y - 1, z - 1, 2.6, 3, 11, BRONZE);
  m.box(0, y - 1, z + 9.5, w + 7, 3.2, 2.4, BRONZE);
}

/** The Iron Hearth: a squat, broad smithy hearth under a hood. */
const getForgeMesh = mesh(0x464f5247, m => {
  m.box(0, 0, 0, 32, 12, 5, STONE);
  m.box(0, 1, 5, 27, 10, 10, STONE);
  mouth(m, -4.6, 13);
  m.column(0, 1.5, 15, 13, 5, 11, 4, BRONZE, { spin: Math.PI / 4 });
  m.box(0, 1.5, 26, 7.5, 7, 20, IRON);
  m.box(0, 1.5, 34, 9, 8.5, 2, BRONZE);
  for (const side of [-1, 1]) m.box(side * 13, -4.5, 5, 4, 3, 3, COAL);
});

/** The Bellows Forge: two leather lungs feeding a round furnace. */
const getBellowsMesh = mesh(0x42454c4c, m => {
  m.column(0, 0, 0, 10, 9, 20, 8, IRON);
  m.column(0, 0, 20, 9, 4, 8, 8, BRONZE);
  m.column(0, 0, 28, 3.4, 3.4, 20, 6, IRON);
  mouth(m, -8, 9);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) m.box(side * 16, 1, 3 + i * 3.4, 11 - (i % 2) * 2, 12 - (i % 2) * 2, 3.2, { c: i % 2 ? "#4c2c20" : "#7a4a30", vary: 0.04 });
    m.box(side * 16, 1, 17, 12, 13, 2, BRONZE);
    m.seg([side * 11, 0, 6], [side * 6, 0, 6], 1.7, 1.7, 6, IRON);
  }
});

/** The Gate Forge: a plain tower with a wheel to the bars. */
const getGateForgeMesh = mesh(0x47465247, m => {
  m.box(0, 0, 0, 22, 12, 24, STONE);
  m.box(0, 0, 24, 25, 13, 3, IRON);
  mouth(m, -5.4, 9);
  m.box(-6, 1, 27, 5, 6, 15, STONE);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, b = ((i + 1) / 8) * Math.PI * 2;
    m.seg([9 + Math.cos(a) * 6, -7.5, 18 + Math.sin(a) * 6], [9 + Math.cos(b) * 6, -7.5, 18 + Math.sin(b) * 6], 1, 1, 4, BRONZE);
    if (i % 2) m.seg([9, -7.5, 18], [9 + Math.cos(a) * 6, -7.5, 18 + Math.sin(a) * 6], 0.7, 0.7, 4, IRON);
  }
});

/** The Rune Forge: standing stones leaned together over a blue-black heart. */
const getRuneForgeMesh = mesh(0x52554e45, m => {
  m.box(0, 1, 0, 32, 11, 4, DARK);
  for (const [x, h, lean] of [[-13, 34, 5], [-7, 42, 3], [7, 42, -3], [13, 34, -5]]) {
    m.column(x, 2, 3, 4.2, 2.4, h, 5, { c: "#38404e", top: "#54607a", vary: 0.08 }, { lean: [lean, 0] });
    m.box(x + lean * 0.35, -1.7, h * 0.45, 1.2, 1, 5, { c: "#7ad8ff", vary: 0 }, 0.4);
  }
  mouth(m, -4, 9);
  m.box(0, 0, 14, 16, 8, 4, IRON);
});

/** The winch that lets the shaft's bridge down. */
const getWinchMesh = mesh(0x57494e43, m => {
  for (const side of [-1, 1]) m.box(side * 12, 0, 0, 3, 6, 17, IRON);
  m.seg([-12, 0, 13], [12, 0, 13], 4, 4, 8, { c: "#6e4c30", vary: 0.06 });
  for (let i = -3; i <= 3; i++) m.seg([i * 2.6, 0, 13], [i * 2.6 + 0.9, 0, 13], 4.7, 4.7, 8, IRON);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + 0.4;
    m.seg([15, 0, 13], [15, Math.cos(a) * 7, 13 + Math.sin(a) * 7], 0.9, 0.9, 4, BRONZE);
  }
});

const getGrateMesh = mesh(0x47524154, m => {
  m.box(0, 0, 0.1, 11.6, 11.6, 0.35, { c: "#191315", vary: 0 });
  for (let i = -2; i <= 2; i++) m.box(i * 2.6, 0, 0.4, 1.1, 11.6, 0.8, IRON);
  for (const y of [-5.3, 5.3]) m.box(0, y, 0.4, 11.8, 1.2, 1, IRON);
});
const getHotGrateMesh = mesh(0x484f5447, m => {
  m.box(0, 0, 0.1, 11.6, 11.6, 0.35, { c: "#e85a1a", vary: 0.2 });
  for (let i = -2; i <= 2; i++) m.box(i * 2.6, 0, 0.4, 1.1, 11.6, 0.8, { c: "#6a2a20", vary: 0.1 });
});

const getHammerMesh = mesh(0x48414d52, m => {
  m.box(0, 0, 0, 22, 22, 9, IRON);
  m.box(0, 0, 9, 17, 17, 6, DARK);
  m.box(0, 0, 3, 23, 23, 2, BRONZE);
  m.box(0, 0, 15, 6, 6, 60, { c: "#45434c", vary: 0.04, finish: "worn" });
});
const getAnvilBedMesh = mesh(0x42454431, m => {
  m.box(0, 0, 0.1, 26, 26, 0.9, DARK);
  for (const [x, y] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) m.box(x, y, 0.6, 3, 3, 1.2, BRONZE);
});

const getAnvilMesh = mesh(0x414e564c, m => {
  m.box(0, 0, 0, 10, 8, 4, STONE);
  m.box(0, 0, 4, 6, 5, 4, IRON);
  m.box(0, 0, 8, 14, 6, 4, IRON);
  m.column(-8, 0, 9, 2, 0, 3, 5, IRON, { lean: [-5, 0] });
});
const getOreCartMesh = mesh(0x43415254, m => {
  for (const [x, y] of [[-4, -5], [4, -5], [-4, 5], [4, 5]]) m.seg([x - 1, y, 2.4], [x + 1, y, 2.4], 2.6, 2.6, 7, DARK);
  m.box(0, 0, 3.5, 10, 14, 7, IRON);
  m.box(0, 0, 10, 11.5, 15.5, 1.4, BRONZE);
  for (let i = 0; i < 6; i++) m.blob((i % 3 - 1) * 3, i < 3 ? -3 : 3, 11.5, 2.6, 2.6, 2.2, i % 2 ? COAL : { c: "#8c6a4c", vary: 0.1 }, 0);
});
const getChannelMesh = mesh(0x4348414e, m => {
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    m.box(Math.cos(a) * 32, Math.sin(a) * 32, 0, 15, 3, 1.6, IRON, a + Math.PI / 2);
  }
  m.column(0, 0, 0, 7, 6, 2.4, 8, BRONZE);
  m.box(0, 0, 2.4, 9, 2, 1.6, IRON, 0.6);
});
const getLampMesh = mesh(0x4c414d50, m => {
  m.box(0, 0, 0, 8, 8, 3, STONE);
  m.column(0, 0, 3, 1.6, 1.4, 14, 6, IRON);
  m.column(0, 0, 17, 2.4, 4.5, 4, 6, BRONZE);
});

const getButtressMesh = mesh(0x42555452, m => {
  m.box(0, 0, 0, 9, 6, 24, STONE);
  m.box(0, -0.6, 0, 11, 7, 4, STONE);
  m.box(0, -0.6, 22, 11, 7, 4, BRONZE);
});
const getGearMesh = mesh(0x47454152, m => {
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2, b = ((i + 1) / 10) * Math.PI * 2;
    m.seg([Math.cos(a) * 9, -1.5, 14 + Math.sin(a) * 9], [Math.cos(b) * 9, -1.5, 14 + Math.sin(b) * 9], 1.7, 1.7, 4, BRONZE);
    m.box(Math.cos(a) * 11.4, -1.5, 12.8 + Math.sin(a) * 11.4, 2.6, 3, 2.6, BRONZE);
    if (i % 2) m.seg([0, -1.5, 14], [Math.cos(a) * 9, -1.5, 14 + Math.sin(a) * 9], 1, 1, 4, IRON);
  }
  m.blob(0, -2, 14, 3, 2.4, 3, IRON, 0, 0);
});
const getPipesMesh = mesh(0x50495045, m => {
  for (const [x, r] of [[-5, 1.8], [0, 2.6], [5, 1.6]]) {
    m.column(x, -0.5, 0, r, r, 26, 7, x ? IRON : BRONZE);
    for (const z of [6, 17]) m.column(x, -0.5, z, r + 0.8, r + 0.8, 1.6, 7, BRONZE);
  }
});
const getChainMesh = mesh(0x434841, m => {
  for (let i = 0; i < 9; i++) m.box(-3, -2, 5 + i * 2.6, i % 2 ? 1 : 2.4, i % 2 ? 2.4 : 1, 2.8, IRON);
  for (let i = 0; i < 6; i++) m.box(4, -2, 11 + i * 2.6, i % 2 ? 1 : 2.4, i % 2 ? 2.4 : 1, 2.8, IRON);
  m.column(4, -2, 3, 3.5, 4.5, 7, 7, DARK);
  m.column(4, -2, 9.5, 4.8, 4.8, 1.4, 7, BRONZE);
});
const getIngotsMesh = mesh(0x494e474f, m => {
  for (let i = 0; i < 3; i++) m.box(i * 0.6 - 0.6, (i - 1) * 3.1, 0, 7, 2.6, 1.9, i === 1 ? IRON : BRONZE);
  m.box(0, -1.4, 1.9, 6.6, 2.5, 1.8, BRONZE);
});
const getRubbleMesh = mesh(0x5255424c, m => {
  for (let i = 0; i < 4; i++) m.blob((i % 2) * 5 - 2.5, i * 2 - 3, 0.8, 2 + (i % 3) * 0.6, 1.8, 1.7, i % 2 ? COAL : STONE, 0);
});

const getGateFrameMesh = mesh(0x44474154, m => {
  for (const side of [-1, 1]) {
    m.box(side * 24, 0, 0, 11, 13, 32, STONE);
    m.box(side * 24, -0.5, 0, 13, 15, 5, STONE);
    m.box(side * 24, -0.5, 28, 13, 15, 5, BRONZE);
  }
  m.box(0, 0, 32, 60, 11, 7, IRON);
  m.box(0, -6, 33, 10, 2, 9, BRONZE);
});
const getGateBarsMesh = mesh(0x44474241, m => {
  for (let x = -16; x <= 16; x += 5.3) m.box(x, 0, 0, 2.4, 2.4, 31, IRON);
  for (const z of [7, 20]) m.box(0, 0, z, 36, 3.6, 3, BRONZE);
});
const getVaultFrameMesh = mesh(0x5641554c, m => {
  for (const side of [-1, 1]) m.box(0, side * 9, 0, 11, 6, 24, STONE);
  m.box(0, 0, 24, 12, 24, 5, BRONZE);
});
const getVaultDoorMesh = mesh(0x56444f4f, m => {
  m.box(0, 0, 0, 5, 13, 24, IRON);
  for (const z of [4, 11, 18]) m.box(0, 0, z, 6.4, 13, 2, BRONZE);
  m.box(3, 0, 10, 2, 5, 5, { c: "#ffbe62", vary: 0 });
});
const getBridgeMesh = mesh(0x42524944, m => {
  m.box(0, 0, -1, 36, 12.2, 1.6, IRON);
  for (let x = -14; x <= 14; x += 7) m.box(x, 0, 0.6, 2, 12.2, 0.7, BRONZE);
  for (const side of [-1, 1]) m.box(side * 17.4, 0, 0, 1.6, 12.2, 5, BRONZE);
});

/** Chunky bearded voxel dwarf Master Smith matching A Little Fire's character style. */
let smithMesh: Mesh3D | null = null;
function getSmithMesh(): Mesh3D {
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

const FORGE_MESHES: Record<string, () => Mesh3D> = { F: getForgeMesh, B: getBellowsMesh, M: getGateForgeMesh, N: getRuneForgeMesh };

export const SVARTALFHEIM_KIT: RealmKit<Svartalfheim> = {
  accent: "#ffa85c",
  fog: [20, 19, 26],
  ambient: [0.27, 0.28, 0.35], ground: [0.15, 0.14, 0.17], sun: [0.15, 0.16, 0.2],
  spark: { color: "#ffa85c", flash: [1, 0.62, 0.24] },
  prop(realm, char, at, i) {
    const forge = FORGE_MESHES[char];
    if (forge) {
      const lit = realm.lit.has(char), rune = char === "N", dy = char === "B" ? -9 : -5.5;
      return {
        mesh: forge(), tint: lit ? 1.2 : 0.95,
        flame: lit ? { z: 5, dy, size: 0.62 } : undefined,
        // A cold forge still catches the eye: a last coal, or its runes.
        light: lit ? { z: 16, dy: -14, rgb: rune ? [0.6, 0.8, 1] : [1, 0.56, 0.24], power: 1.15, range: 150 }
          : { z: 14, dy: -14, rgb: rune ? [0.45, 0.72, 1] : [1, 0.6, 0.34], power: 0.7, range: 58 },
      };
    }
    const hot = realm.powered(realm.roomAt(at.y));
    switch (char) {
      case "W": return { mesh: getWinchMesh(), light: { z: 18, dy: -10, rgb: [1, 0.7, 0.4], power: 0.7, range: 60 } };
      case "H": return hot ? { mesh: getHotGrateMesh(), glow: 120, light: i % 5 === 2 ? { z: 6, rgb: [1, 0.42, 0.14], power: 0.8, range: 56 } : undefined } : { mesh: getGrateMesh() };
      case "T": return { mesh: getAnvilBedMesh() };
      case "Q": return { mesh: getOreCartMesh(), yaw: 0.2 };
      case "A": return { mesh: getAnvilMesh(), yaw: 0.3 };
      case "L": return { mesh: getLampMesh(), flame: { z: 20, size: 0.3 }, light: { z: 24, rgb: [1, 0.7, 0.36], power: 1, range: 80 } };
      case "U": return { mesh: getChannelMesh(), light: realm.channels[i] ? { z: 8, rgb: [1, 0.5, 0.16], power: 1.5, range: 92 } : undefined };
      default: return null;
    }
  },
  walls: room => [
    [getButtressMesh(), getChainMesh()],
    [getButtressMesh(), getPipesMesh(), getGearMesh()],
    [getGearMesh(), getPipesMesh(), getChainMesh()],
    [getButtressMesh(), getChainMesh(), getPipesMesh()],
    [getPipesMesh(), getGearMesh(), getButtressMesh()],
    [getButtressMesh(), getChainMesh()],
  ][room],
  litter: () => [getIngotsMesh(), getRubbleMesh(), getRubbleMesh()],
  gate: { get frame() { return getGateFrameMesh(); }, get bars() { return getGateBarsMesh(); }, width: 36 },
  sideGate: { get frame() { return getVaultFrameMesh(); }, get bars() { return getVaultDoorMesh(); } },
  get bridge() { return getBridgeMesh(); },
  // Slag, crusted over until the shaft's grates heat.
  pool: (realm, room) => (realm.powered(room) ? { rgb: [255, 122, 38], glow: 190 } : { rgb: [120, 52, 30], glow: 60 }),
  get keeper() { return { mesh: getSmithMesh(), light: [1, 0.64, 0.28] as const }; },
  ground2(f, cam, realm) {
    const { fb, sim: s } = f;
    realm.at("U").forEach((at, i) => {
      const left = realm.channels[i];
      if (!left) return;
      const k = Math.min(1, (CHANNEL_TICKS - left) / 40) * Math.min(1, left / 60);
      floorDisc(fb, cam, at.x, at.y, at.z + 0.6, CHANNEL_REACH * k, [255, 116, 34], 185, false);
      if (realm.boss && !realm.bossSoft) floorRing(fb, cam, at.x, at.y, at.z + 1, CHANNEL_REACH - 2 + (s.calm ? 0 : Math.sin(s.animT * 0.12) * 1.6), 2, [255, 226, 140], 230);
    });
    realm.at("T").forEach((at, i) => {
      if (Math.abs(at.y - f.focus.y) > 220 * f.pull) return;
      const left = realm.hammerIn(i, at);
      // It hangs over its bed, shivers, drops in five ticks and is winched slowly back.
      const since = Number.isFinite(left) ? 169 - left : 999;
      const z = left <= 5 ? 44 * (left / 5) : since < 16 ? 0 : since < 90 ? 44 * ((since - 16) / 74) : 44;
      if (left <= HAMMER_WARN) {
        const u = 1 - left / HAMMER_WARN;
        floorDisc(fb, cam, at.x, at.y, at.z + 1.1, HAMMER_REACH * (0.35 + 0.65 * u), [255, 96, 40], 90 + 130 * u);
        floorRing(fb, cam, at.x, at.y, at.z + 1.2, HAMMER_REACH, 1.6, [255, 190, 110], 210);
      }
      const shake = left <= HAMMER_WARN && left > 5 && !s.calm ? Math.sin(s.animT * 1.9) * 0.6 : 0;
      fb.drawMesh(cam, getHammerMesh(), at.x + shake, at.y, at.z + 1 + z, 0, 1, 1);
    });
  },
  gallery: {
    "MASTER SMITH": getSmithMesh, "IRON HEARTH": getForgeMesh, "BELLOWS FORGE": getBellowsMesh, "GATE FORGE": getGateForgeMesh,
    "RUNE FORGE": getRuneForgeMesh, WINCH: getWinchMesh, "GRATE COLD": getGrateMesh, "GRATE HOT": getHotGrateMesh,
    "DROP HAMMER": getHammerMesh, "HAMMER BED": getAnvilBedMesh, ANVIL: getAnvilMesh, "ORE CART": getOreCartMesh, CHANNEL: getChannelMesh,
    LAMP: getLampMesh, BUTTRESS: getButtressMesh, GEAR: getGearMesh, PIPES: getPipesMesh, CHAINS: getChainMesh,
    INGOTS: getIngotsMesh, RUBBLE: getRubbleMesh, "GATE FRAME": getGateFrameMesh, "GATE BARS": getGateBarsMesh,
    "VAULT FRAME": getVaultFrameMesh, "VAULT DOOR": getVaultDoorMesh, BRIDGE: getBridgeMesh,
  },
  status(realm) {
    const boss = realm.boss;
    if (!boss || boss.hp <= 0) return null;
    return realm.bossSoft ? { text: "PLATES SOFT · STRIKE", color: "#ffd36b" } : { text: "PLATES HOLD · LURE IT OVER A CHANNEL", color: "#c8c4d4" };
  },
};
