/**
 * The World Tree's bosses: each takes the body of a cavern boss's move
 * (`cave-boss-models.ts`), so it poses and strikes like one, and re-carves it
 * into the realm's own creature.
 */
import type { BossBlueprint, BossStone, VoxelCell } from "./cave-boss-models";
import type { CaveAttackShape } from "./cave-boss";

export type RealmBossLook = "unfinished" | "surtr" | "jotun" | "brood" | "garmr" | "snuffer";

interface RealmBossBody {
  body: CaveAttackShape;
  stone: BossStone;
  /** What it changes of the body's own frame. Width and depth stay, so its joints do. */
  shape?: Partial<Pick<BossBlueprint, "h" | "scale" | "stiffArms">>;
  /** The voxel at a place, given what the stone body has there. */
  sample: (x: number, y: number, z: number, was: VoxelCell) => VoxelCell;
}

export const REALM_BOSS_LOOKS: Record<RealmBossLook, RealmBossBody> = {
  // The Smith's iron giant, one side never plated: bare frame with the fire showing through.
  unfinished: {
    body: "slam",
    stone: { hideA: "#4a4a54", hideB: "#3e3e48", plate: "#70707e", trim: "#a8783e", shadow: "#201d22", finish: "brushed" },
    shape: { scale: 2.05 },
    sample(x, y, z, was) {
      const dx = x - 9, dy = y - 6;
      // A bucket helm with one slit, in place of horns.
      if (z >= 19) return z === 19 && Math.abs(dx) <= 1 && Math.abs(dy) <= 1 ? { part: 3, mat: "trim" } : null;
      if (z === 16 && dy === -2 && Math.abs(dx) <= 1) return { part: 3, mat: "core" };
      if (!was) return null;
      // Its east arm and shoulder are still ribs of scaffold iron.
      if (was.part === 5 && z >= 8) {
        if (dx >= 8 || z === 15) return null;
        return z % 2 ? { part: 5, mat: dy === 0 ? "vein" : "shadow" } : { part: 5, mat: "trim" };
      }
      // Rivet lines down the finished plates.
      return was.mat === "plate" && (z % 4 === 0) && (x + y) % 3 === 0 ? { part: was.part, mat: "trim" } : was;
    },
  },
  // Surtr: black glass over fire, waist-deep in it, with a sword twice his height.
  surtr: {
    body: "slam",
    stone: { hideA: "#26161a", hideB: "#1a0f13", plate: "#38222a", trim: "#6a3a34", shadow: "#0e090b", finish: "gloss" },
    shape: { h: 50, scale: 5.2, stiffArms: [5] },
    sample(x, y, z, was) {
      const dx = x - 9, dy = y - 6;
      if (dy <= -3 && dy >= -4 && x >= 15 && x <= 17 && z >= 7) {
        if (z <= 9) return x === 16 ? { part: 5, mat: "shadow" } : null;
        if (z === 10) return { part: 5, mat: "trim" };
        if (z >= 48 || (z >= 45 && x !== 16)) return null;
        return { part: 5, mat: x === 16 ? "core" : "vein" };
      }
      // A crown of flame.
      if (z >= 19) {
        const tall = [24, 22, 23][Math.abs(dx)] ?? 0;
        return Math.abs(dy) <= 1 && z <= tall ? { part: 3, mat: z >= tall - 1 ? "core" : "vein" } : null;
      }
      return was;
    },
  },
  // The giant who wakes: granite under fur, with a long beard and moss on his shoulders.
  jotun: {
    body: "slam",
    stone: { hideA: "#77727c", hideB: "#69646e", plate: "#8d8894", trim: "#5d6b46", shadow: "#2b2830" },
    shape: { scale: 5.2 },
    sample(x, y, z, was) {
      const dx = x - 9, dy = y - 6;
      if (z >= 19) return z === 19 && Math.abs(dx) <= 2 && Math.abs(dy) <= 2 ? { part: 3, mat: "shadow" } : null;
      if (z >= 9 && z <= 14 && dy === -3 && Math.abs(dx) <= (z - 7) / 2) return { part: 3, mat: z % 2 ? "shadow" : "plate" };
      if (!was) return null;
      if (was.part === 0 && z >= 13) return { part: 0, mat: (x + y) % 2 ? "body" : "shadow" };
      return was.mat === "vein" || was.mat === "trim" || (was.part === 0 && was.mat === "core") ? { part: was.part, mat: "body" } : was;
    },
  },
  // One of Níðhöggr's brood: a wingless drake, pale-bellied, that lives under the ice.
  brood: {
    body: "ring",
    stone: { hideA: "#2c4a5a", hideB: "#223c4a", plate: "#4a7488", trim: "#a8d2dc", shadow: "#12222c", finish: "gloss" },
    sample: (x, y, z, was) => (was?.mat === "core" && y >= 16 ? { part: was.part, mat: "trim" } : (was && z <= 6 && was.part === 0 ? { part: 0, mat: "trim" } : was)),
  },
  // Garmr: a hound the colour of old blood, still wearing his broken chain.
  garmr: {
    body: "ring",
    stone: { hideA: "#3a2c34", hideB: "#2e222a", plate: "#54414a", trim: "#8a7c88", shadow: "#171016" },
    shape: { scale: 2.45 },
    sample(x, y, z, was) {
      const dx = Math.abs(x - 8);
      // Ears, not horns.
      if (y >= 3 && y <= 5 && dx >= 2 && dx <= 4 && z >= 11) return dx === 2 && y >= 4 && z <= 13 ? { part: 5, mat: "plate" } : null;
      if (!was) return null;
      if (was.part === 0 && y === 6) return { part: 0, mat: (x + z) % 2 ? "trim" : "shadow" };
      if (was.part === 0 && y === 5 && dx <= 2 && z <= 9) return { part: 0, mat: "vein" };
      if (was.part === 6) return { part: 6, mat: "body" };
      return was.mat === "vein" ? { part: was.part, mat: "body" } : was;
    },
  },
  // The Great Snuffer: a tall pale flame-ghost in a bell-shaped hood.
  snuffer: {
    body: "mark",
    stone: { hideA: "#a9bed6", hideB: "#90a6c0", plate: "#c8daf0", trim: "#e8f2ff", shadow: "#3c4c66" },
    shape: { h: 29, scale: 2.1 },
    sample(x, y, z, was) {
      const dx = Math.abs(x - 8), dy = Math.abs(y - 6);
      if (z >= 20 && x < 13) {
        const r = (29 - z) / 3;
        return dx + dy <= r ? { part: 3, mat: z >= 27 ? "vein" : "plate" } : null;
      }
      return was;
    },
  },
};
