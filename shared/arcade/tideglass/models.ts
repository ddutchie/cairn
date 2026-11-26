/**
 * Tideglass voxel models — stacked sprite layers for the lighthouse
 * archipelago mystery. Same `makeModel` language as Wayfinder/Basecamp.
 */

import { LowPoly } from "../pixel/lowpoly";
import { makeModel, type Model } from "../pixel/models";
import type { Mesh3D } from "../pixel/raster3d";
import { mulberry32 } from "../pixel/terrain";

const INKY = "#0a0f1e";

/**
 * The Wick, facing -y: yellow oilskin with a flared hem and belt, swinging
 * arms, dark boots, red scarf, wide sou'wester with a long back brim, and a
 * pack with a rolled tarp on top, since the back is what the camera sees.
 * `pose` 0 stands; 1 and 2 are the two halves of a stride.
 */
export function wickModel(pose: 0 | 1 | 2): Model {
  const step = pose === 0 ? 0 : pose === 1 ? 2 : -2;
  return makeModel(13, 13, 18, (x, y, z) => {
    const side = x < 6 ? -1 : 1;
    const dx = Math.abs(x - 6), dy = Math.abs(y - 6);
    // Boots and legs: one forward, one back.
    if (z < 5) {
      if (dx < 1 || dx > 2) return null;
      const at = 6 + (side < 0 ? -step : step) * (z < 3 ? 1 : 0.5);
      if (z < 2) return y >= at - 2 && y <= at + 1 ? (z === 0 ? "#1d120c" : "#4a2e1c") : null;
      return y >= at - 1 && y <= at ? "#2b3a48" : null;
    }
    // Pack and the rolled tarp, behind.
    if (y >= 9 && y <= 10 && dx <= 2 && z >= 7 && z <= 10) return z === 8 ? "#5a3a22" : dx === 2 ? "#74492a" : "#8f5d36";
    if (y >= 8 && y <= 10 && dx <= 3 && z === 11) return dx === 2 ? "#2b3a48" : "#4f7f78";
    // Arms swing against the legs, hands below the sleeves.
    if (dx === 4 && z >= 5 && z <= 10) {
      const at = z <= 7 ? 6 + (side < 0 ? step : -step) * 0.5 : 6;
      if (y < at - 1 || y > at) return null;
      return z === 5 ? "#f0c8a0" : "#e8ac1e";
    }
    // Coat: flared hem, belt, a seam down the back.
    if (z < 11) {
      const half = z === 5 ? 4 : 3;
      if (dx > half || dy > 2 || (dx === half && dy === 2)) return null;
      if (z === 7) return "#6b3d12";
      if (dx === 0 && y >= 6) return "#c98a12";
      return z === 5 ? "#e0a21c" : "#ffcb2e";
    }
    if (z === 11) return dx <= 2 && dy <= 2 ? "#d8432f" : null;
    if (z < 15) {
      if (dx > 2 || dy > 2 || (dx === 2 && dy === 2)) return null;
      if (y === 4) return z === 13 && dx === 1 ? "#20140e" : "#f0c8a0";
      return "#5a3a24";
    }
    // Sou'wester: wide brim, longer at the back, and a round crown.
    if (z === 15) return dx <= 4 && y >= 3 && y <= 11 && !(dx === 4 && (y <= 3 || y >= 10)) ? "#ffd84a" : null;
    if (z === 16) return dx <= 2 && dy <= 2 && !(dx === 2 && dy === 2) ? "#ffcb2e" : null;
    return dx <= 1 && dy <= 1 ? "#e0a21c" : null;
  });
}

/** Lighthouse: striped tower with lamp room (beam drawn live). */
export const LIGHTHOUSE_MODEL: Model = makeModel(13, 13, 22, (x, y, z) => {
  const dx = x - 6, dy = y - 6;
  const r = Math.hypot(dx, dy);
  if (z < 2) return r < 6 ? "#485061" : null;
  if (z < 16) {
    if (r > 3.4) return null;
    if (r > 2.6) return z % 4 < 2 ? "#efe4c8" : "#c44536";
    return z % 4 < 2 ? "#d8ccb0" : "#a83a2e";
  }
  if (z < 19) {
    if (r > 3) return null;
    if (r > 2) return "#3a2416";
    return z === 18 ? "#fff2a0" : "#ffd97a";
  }
  if (z < 21) return r < 3.4 && r > 2.6 ? "#3a2416" : null;
  return r < 2 ? "#c44536" : null;
});

/** Tide mill + sluice gate: timber wheelhouse over the channel. */
export const MILL_MODEL: Model = makeModel(15, 13, 12, (x, y, z) => {
  const dx = Math.abs(x - 7);
  if (z < 2) return y >= 2 && y <= 10 && dx <= 6 ? "#485061" : null;
  if (z < 7) {
    if (y < 2 || y > 10 || dx > 5) return null;
    if (x === 7 && y >= 4 && y <= 8) return "#1c2a3a";
    if (z === 6) return "#7a4a2a";
    return (x + y) % 2 ? "#8a5a32" : "#6e4526";
  }
  if (z < 10) {
    if (dx > 4 || y < 3 || y > 9) return null;
    if (y === 9 && dx <= 1) return "#0a0f1e";
    return (x >> 1) % 2 ? "#a86b3e" : "#8a5a32";
  }
  return z === 10 && dx <= 3 && y >= 4 && y <= 8 ? "#52301a" : null;
});

/** Radio mast: guy-wired tower with dish. */
export const RADIO_MODEL: Model = makeModel(11, 11, 18, (x, y, z) => {
  const cx = 5, cy = 5;
  const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
  if (z < 2) return dx <= 3 && dy <= 3 ? "#485061" : null;
  if (z < 14) {
    if (dx + dy > 1) {
      if (z < 6 && dx === 3 && dy === 3) return "#6c768a";
      return null;
    }
    return z % 2 ? "#8b93b8" : "#5b6b82";
  }
  if (z < 16) return dx <= 2 && dy <= 1 ? "#2ec4b6" : null;
  return z === 16 && x === cx && y === cy ? "#fff2a0" : null;
});

/** Dock + moored skiff. */
export const DOCK_MODEL: Model = makeModel(15, 11, 6, (x, y, z) => {
  if (z < 2) {
    if (y < 6) return x >= 1 && x <= 13 && (y % 2 === 0 || x % 3 === 0) ? "#7a4a2a" : null;
    const hx = x - 7, hy = (y - 8) * 2;
    return hx * hx + hy * hy < 16 ? (z === 1 ? "#1f5a63" : "#14343a") : null;
  }
  if (z < 4) {
    if (y >= 6) {
      const hx = x - 7;
      if (Math.abs(hx) <= 2 && y >= 7 && y <= 9) return "#8a5a32";
    }
    return y < 6 && (x === 1 || x === 13) ? "#52301a" : null;
  }
  return z === 4 && y >= 7 && y <= 9 && Math.abs(x - 7) <= 1 ? "#e8a33d" : null;
});

/** Harbour hut tinted by project accent. */
const hutCache = new Map<string, Model>();
export function hutModel(accent: string): Model {
  let m = hutCache.get(accent);
  if (m) return m;
  m = makeModel(13, 11, 10, (x, y, z) => {
    const dx = Math.abs(x - 6);
    if (z < 3) return y >= 1 && y <= 9 && dx <= 5 ? "#6c768a" : null;
    if (z < 7) {
      if (y < 2 || y > 8 || dx > 4) return null;
      if (y === 8 && dx <= 1) return INKY;
      if (z >= 4 && z <= 5 && y >= 4 && y <= 5 && dx <= 2) return "#ffe9a8";
      return dx === 4 ? accent : "#d8ccb0";
    }
    if (z < 9) {
      const h = 8 - dx;
      if (z > h || y < 2 || y > 8) return null;
      return accent;
    }
    return z === 9 && dx <= 1 && y >= 3 && y <= 7 ? "#52301a" : null;
  });
  hutCache.set(accent, m);
  return m;
}

/** Sunken chest, half-buried. */
export const CHEST_MODEL: Model = makeModel(11, 9, 7, (x, y, z) => {
  const dx = Math.abs(x - 5), dy = Math.abs(y - 4);
  if (z < 2) return dx <= 4 && dy <= 3 ? "#485061" : null;
  if (z < 5) return dx <= 3 && dy <= 2 ? (z === 4 ? "#e8a33d" : "#7a4a2a") : null;
  return z === 5 && dx <= 3 && dy <= 2 ? "#ffdf8a" : null;
});

/** Lens vault (the Fifth Tideglass): stone cairn with empty lens ring. */
export const VAULT_MODEL: Model = makeModel(11, 11, 12, (x, y, z) => {
  const dx = x - 5, dy = y - 5;
  const r = Math.hypot(dx, dy);
  if (z < 3) return r < 4.6 ? "#485061" : null;
  if (z < 8) {
    if (r > 3.4 || r < 1.6) return null;
    return (x + y + z) % 2 ? "#98a4b8" : "#6c768a";
  }
  if (z < 10) return r < 2.6 && r > 1.2 ? "#fff2a0" : null;
  return r < 1.4 ? "#a8f4e8" : null;
});

/** Cargo crate with rope. */
export const CRATE_MODEL: Model = makeModel(9, 9, 7, (x, y, z) => {
  const dx = Math.abs(x - 4), dy = Math.abs(y - 4);
  if (dx > 3 || dy > 3) return null;
  if (z === 0 || z === 6) return "#8a5a32";
  if (x === 4 || y === 4) return "#e8a33d";
  return "#a86b3e";
});

/** Driftwood gear small enough to jam the sluice. */
export const GEAR_MODEL: Model = makeModel(7, 7, 3, (x, y, z) => {
  const dx = x - 3, dy = y - 3;
  const r = Math.hypot(dx, dy);
  if (r > 2.8) {
    if ((x + y) % 2 === 0 && r < 3.6) return "#8a5a32";
    return null;
  }
  if (r < 1.2) return null;
  return z === 2 ? "#e8a33d" : "#7a4a2a";
});

/** Tide shard: glowing glass fragment. */
export const SHARD_MODEL: Model = makeModel(5, 5, 7, (x, y, z) => {
  const dx = Math.abs(x - 2), dy = Math.abs(y - 2);
  if (dx + dy > 2) return null;
  if (z >= 5) return dx + dy === 0 ? "#ffffff" : null;
  return z % 2 ? "#a8f4e8" : "#47a3e6";
});

/** Pines for the headlands. */
export const PINE_MODEL: Model = makeModel(7, 7, 12, (x, y, z) => {
  const dx = Math.abs(x - 3), dy = Math.abs(y - 3);
  if (z < 2) return dx <= 1 && dy <= 1 ? "#52301a" : null;
  if (z < 10) {
    const r = 4 - z * 0.32;
    return dx + dy <= r ? (z % 2 ? "#1f5a3c" : "#2a7a4e") : null;
  }
  return dx + dy <= 1 ? "#2a7a4e" : null;
});

/** Coastal & alpine boulders for 3D terrain landmarks. */
export const ROCK_MODEL: Model = makeModel(7, 7, 6, (x, y, z) => {
  const dx = x - 3, dy = y - 3;
  const r = Math.hypot(dx, dy);
  if (r > 3.1 - z * 0.45) return null;
  if (z >= 4) return "#98a4b8";
  return (x + y + z) % 2 ? "#6c768a" : "#485061";
});

/** Wooden trail fork signpost. */
export const SIGN_MODEL: Model = makeModel(5, 3, 9, (x, y, z) => {
  if (z < 5) return x === 2 && y === 1 ? "#52301a" : null;
  if (z >= 5 && z <= 7 && y === 1) return x === 0 || x === 4 ? "#d9b078" : "#8a5a32";
  return null;
});

/** Timber plank bridge spanning the mill channel. */
export const BRIDGE_MODEL: Model = makeModel(11, 7, 3, (x, y, z) => {
  if (z === 0) return y === 0 || y === 6 ? "#52301a" : "#8a5a32";
  if (z <= 2 && (y === 0 || y === 6) && x % 4 === 0) return "#7a4a2a";
  return null;
});

const npcCache = new Map<string, Model>();
/** One of the four islanders, tinted by role. */
export function npcModel(accent: string): Model {
  let m = npcCache.get(accent);
  if (m) return m;
  m = makeModel(7, 7, 11, (x, y, z) => {
    const dx = Math.abs(x - 3), dy = Math.abs(y - 3);
    if (z < 2) return dx <= 1 && dy <= 0 ? "#3a2416" : null;
    if (z < 6) return dx <= 2 && dy <= 1 ? accent : null;
    if (z < 9) {
      if (dx > 1 || dy > 1) return null;
      if (y === 2 && z === 7) return "#f0c8a0";
      return z === 8 ? "#ffe9a8" : accent;
    }
    return z === 9 && dx <= 1 && dy <= 1 ? "#ffe9a8" : null;
  });
  npcCache.set(accent, m);
  return m;
}

/** A storm-broken pine: where work is overdue. */
export const SNAG_MODEL: Model = makeModel(7, 7, 12, (x, y, z) => {
  if (x === 3 && y === 3) return z % 4 === 3 ? "#4a3426" : "#6b4a34";
  if (y !== 3) return null;
  // Two bare limbs and a splintered top.
  if (z === 6 && x > 3 && x < 6) return "#5a3f2c";
  if (z === 8 && x < 3 && x > 0) return "#5a3f2c";
  return z === 11 && x === 4 ? "#8a6a4c" : null;
});

/** Fallen rock, rust-red so it reads as fresh trouble. */
export const RUBBLE_MODEL: Model = makeModel(7, 7, 4, (x, y, z) => {
  const d = Math.abs(x - 3) + Math.abs(y - 3) + z * 2;
  if (d > 5 || (x * 5 + y * 3 + z) % 7 === 0) return null;
  return (x + y + z) % 3 === 0 ? "#a85a40" : "#7c4636";
});

/** A flag on a pole in a project's colour, marking where its stretch begins. */
export function flagModel(accent: string): Model {
  return makeModel(7, 3, 16, (x, y, z) => {
    if (y !== 1) return null;
    if (x === 0) return z === 15 ? "#fff2a0" : "#5a3a24";
    return z >= 10 && z <= 14 && x <= 6 - Math.abs(z - 12) ? accent : null;
  });
}

// ── Faceted Low-Poly Scenery Meshes (`LowPoly`) ──────────────────────────

let tgPineMesh: Mesh3D | null = null;
let tgRockMesh: Mesh3D | null = null;
let tgSnagMesh: Mesh3D | null = null;
let tgRubbleMesh: Mesh3D | null = null;

/** Faceted low-poly coastal pine tree: tapered trunk + 3 layered conical tiers. */
export function buildTideglassPineMesh(): Mesh3D {
  if (tgPineMesh) return tgPineMesh;
  const lp = new LowPoly(mulberry32(3101));
  lp.column(0, 0, 0, 2.3, 1.7, 9, 5, { c: "#52301a", vary: 0.04 });
  const leaf = { c: "#1f5a3c", top: "#3b8c5c", topAt: 0.45, vary: 0.07 };
  lp.column(0, 0, 7, 10.5, 0, 13, 6, leaf, { lean: [0.6, -0.4] });
  lp.column(0.3, -0.2, 13, 8.2, 0, 11, 6, leaf, { lean: [-0.5, 0.3] });
  lp.column(0, 0, 19, 5.8, 0, 9.5, 6, leaf);
  tgPineMesh = lp.build();
  return tgPineMesh;
}

/** Faceted low-poly coastal/alpine boulder. */
export function buildTideglassRockMesh(): Mesh3D {
  if (tgRockMesh) return tgRockMesh;
  const lp = new LowPoly(mulberry32(3102));
  lp.blob(0, 0, 5, 8.5, 7.2, 5.8, { c: "#5a6475", top: "#8d99ad", topAt: 0.58, vary: 0.09 }, 1, 0.25);
  lp.blob(5, -2, 3, 4.5, 4.0, 3.4, { c: "#485061", top: "#798599", topAt: 0.6, vary: 0.09 }, 0, 0.22);
  tgRockMesh = lp.build();
  return tgRockMesh;
}

/** Storm-broken low-poly snag tree (overdue task marker). */
export function buildTideglassSnagMesh(): Mesh3D {
  if (tgSnagMesh) return tgSnagMesh;
  const lp = new LowPoly(mulberry32(3103));
  const bark = { c: "#5c402c", top: "#8a6a4c", topAt: 0.7, vary: 0.06 };
  lp.column(0, 0, 0, 2.6, 1.8, 15, 5, bark, { lean: [1.5, -0.8] });
  lp.column(1.0, -0.5, 14, 1.8, 0.4, 9, 4, bark, { lean: [-2.2, 1.2] });
  // Splintered side limbs
  lp.column(0.8, -0.3, 10, 1.1, 0.3, 7, 4, bark, { lean: [5.5, 2.0] });
  lp.column(0.4, -0.4, 13, 1.0, 0.3, 6, 4, bark, { lean: [-5.0, -1.5] });
  tgSnagMesh = lp.build();
  return tgSnagMesh;
}

/** Faceted rust-red rockfall rubble (overdue task marker). */
export function buildTideglassRubbleMesh(): Mesh3D {
  if (tgRubbleMesh) return tgRubbleMesh;
  const lp = new LowPoly(mulberry32(3104));
  const rust = { c: "#7c4636", top: "#a85a40", topAt: 0.52, vary: 0.08 };
  lp.blob(-2.5, 0, 3.2, 5.2, 4.5, 3.8, rust, 0, 0.28);
  lp.blob(3.2, 1.5, 2.5, 4.2, 3.8, 3.0, rust, 0, 0.28);
  lp.blob(0.5, -2.8, 2.0, 3.6, 3.2, 2.5, rust, 0, 0.25);
  tgRubbleMesh = lp.build();
  return tgRubbleMesh;
}
