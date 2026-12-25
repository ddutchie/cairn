import { lerpHex } from "../pixel/kinds";
import { makeModel } from "../pixel/models";
import { buildRig, HUMANOID_PARTS, QUAD_PARTS, type PartSpec } from "../pixel/rig";
import type { CaveBossProfile } from "./cave-boss";
import { REALM_BOSS_LOOKS } from "./realm-boss-looks";

type Profile = CaveBossProfile;
export type Material = "body" | "plate" | "trim" | "shadow" | "vein" | "core";
export type VoxelCell = { part: number; mat: Material } | null;

/** Push a colour away from grey so boss runes & cores burn as bright as overworld magma. */
function saturate(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255];
  const grey = (c[0] + c[1] + c[2]) / 3;
  return "#" + c.map(v => Math.round(Math.min(255, Math.max(0, grey + (v - grey) * amount))).toString(16).padStart(2, "0")).join("");
}

/** Exact same voxel scale as Cinder Titan so every boss belongs to the same craft. */
const VOXEL_SCALE = 1.85;

export interface BossStone { hideA: string; hideB: string; plate: string; trim: string; shadow: string; /** Polished all over but its shadows and its light. */ finish?: "metal" | "brushed" | "gloss" }

/** Variant base stone palettes: volcanic obsidian (Ash), glacial slate (Rime), eldritch basalt (Hollow). */
const VARIANT_STONE = [
  { hideA: "#2d1a22", hideB: "#1f1118", plate: "#482934", trim: "#693c46", shadow: "#160d12", finish: "gloss" },
  { hideA: "#1c2a3a", hideB: "#131e2c", plate: "#2c4157", trim: "#476580", shadow: "#0d1520" },
  { hideA: "#251c35", hideB: "#181226", plate: "#3a2d52", trim: "#584476", shadow: "#120d1c" },
] as const;

export interface BossBlueprint {
  w: number;
  d: number;
  h: number;
  scale: number;
  quad?: boolean;
  /** Optional custom arm shoulder pivots in voxel units (relative to model centre X, ground Z). */
  shoulder?: { x: number; z: number };
  /** Arms (part 4 left, 5 right) that stay one rigid piece, such as one holding a staff the length of the body. */
  stiffArms?: readonly (4 | 5)[];
  sample: (x: number, y: number, z: number, variant: number) => VoxelCell;
}

const cell = (part: number, mat: Material): VoxelCell => ({ part, mat });

const BLUEPRINTS: Record<Profile["move"], BossBlueprint> = {
  /**
   * Guardian (slam): Heavy horned cavern colossus with tapered obsidian torso,
   * glowing furnace ribcage, massive stone smash-gauntlets and a variant crown.
   */
  slam: {
    w: 19, d: 13, h: 22, scale: VOXEL_SCALE,
    shoulder: { x: 5.5, z: 13.5 },
    sample(x, y, z, variant) {
      const dx = x - 9, dy = y - 6;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      // Planted greaves & boots (parts 1, 2)
      if (z < 5) {
        if (adx >= 2 && adx <= 4 && ady <= 2 && !(adx === 4 && ady === 2)) {
          const leg = dx < 0 ? 1 : 2;
          if (z < 2) return cell(leg, dy === -2 ? "plate" : "shadow");
          if (z === 3 && dy === -2 && adx === 3) return cell(leg, "vein");
          return cell(leg, adx === 4 || dy === -2 ? "plate" : "body");
        }
        return null;
      }

      // Massive shoulders & weighted smash-gauntlets (parts 4, 5)
      if (adx >= 5 && z >= 4 && z <= 15) {
        const arm = dx < 0 ? 4 : 5;
        // Layered pauldrons
        if (z >= 11 && z <= 15 && adx <= 8 && ady <= 3) {
          if (z === 15 && (adx < 6 || adx > 7 || ady > 1)) return null;
          if (adx === 8 && ady >= 2) return null;
          if (z === 13 && (adx === 8 || dy === -3)) return cell(arm, "vein");
          if (z >= 14) return cell(arm, variant === 1 ? "core" : "trim");
          return cell(arm, adx >= 7 ? "trim" : "plate");
        }
        // Upper arm bridge
        if (z >= 8 && z <= 10 && adx >= 6 && adx <= 7 && ady <= 2) {
          return cell(arm, "body");
        }
        // Heavy slam gauntlets jutting slightly forward (-Y)
        if (z >= 4 && z <= 7 && adx >= 6 && adx <= 8 && dy >= -3 && dy <= 1) {
          if (adx === 8 && (dy === -3 || dy === 1)) return null;
          if (z === 5 && dy === -3) return cell(arm, "vein");
          if (z === 4) return cell(arm, "shadow");
          return cell(arm, z === 7 || adx === 8 ? "trim" : "plate");
        }
        return null;
      }

      // Tapered torso with furnace ribcage & dorsal plates (part 0)
      if (z >= 5 && z <= 14) {
        const maxX = z <= 6 ? 3 : 4;
        const maxY = z <= 6 ? 2 : 3;
        if (adx <= maxX && ady <= maxY && !(adx === maxX && ady === maxY)) {
          // Glowing furnace core & rib bars on chest (-Y)
          if (dy <= -2 && z >= 8 && z <= 12 && adx <= 2) {
            if (adx === 0 && z >= 9 && z <= 11) return cell(0, "core");
            if (adx === 1 && (z === 9 || z === 11)) return cell(0, "vein");
            if (adx === 1 && z === 10) return cell(0, "core");
            if (z === 8 || z === 12) return cell(0, "trim");
          }
          // Belt clasp
          if (z === 6) return cell(0, dy === -2 && adx <= 1 ? "vein" : "shadow");
          // Collar & dorsal spine
          if (z === 14 && (dy >= 1 || adx >= 3)) return cell(0, "trim");
          if (dy === maxY && adx <= 1 && z >= 8 && z <= 13 && z % 2 === 1) return cell(0, "trim");
          return cell(0, adx === maxX ? "plate" : "body");
        }
        return null;
      }

      // Armoured helm & variant horns/crown (part 3)
      if (z >= 15 && z <= 21) {
        // Base helm block
        if (z <= 18 && adx <= 2 && ady <= 2 && !(adx === 2 && ady === 2)) {
          if (z === 16 && dy === -2) return cell(3, adx === 1 ? "core" : "shadow");
          if (z === 17 && dy === -2 && adx <= 1) return cell(3, "trim");
          return cell(3, z === 18 ? "plate" : "body");
        }
        // Variant-specific horns / crown
        if (variant === 0) {
          // Ash: forward-sweeping bull horns
          if (z === 18 && adx === 3 && ady <= 1) return cell(3, "trim");
          if (z === 19 && adx === 4 && dy >= -1 && dy <= 0) return cell(3, "vein");
          if (z === 20 && adx === 4 && dy === -2) return cell(3, "core");
          if (z === 19 && adx === 0 && dy <= 1 && dy >= -1) return cell(3, "trim");
        } else if (variant === 1) {
          // Rime: 3-prong jagged frost crystal crown
          if (adx === 0 && ady === 0 && z >= 19 && z <= 21) return cell(3, z === 21 ? "core" : "vein");
          if (adx === 2 && ady <= 1 && z >= 19 && z <= 20) return cell(3, z === 20 ? "core" : "vein");
          if (adx === 3 && dy === 0 && z === 18) return cell(3, "trim");
        } else {
          // Hollow: tall twin forked obelisk horns
          if (adx === 3 && dy === 0 && z >= 17 && z <= 20) return cell(3, z >= 19 ? "vein" : "trim");
          if (adx === 2 && dy === 0 && z === 21) return cell(3, "core");
          if (adx === 0 && dy === 1 && z === 19) return cell(3, "vein");
        }
      }
      return null;
    },
  },

  /**
   * Breaker (line): Hunched, forward-driving siege charger with massive wedge
   * pauldrons, armoured forearm rams, low visor and forward-jutting tusks.
   */
  line: {
    w: 19, d: 15, h: 19, scale: VOXEL_SCALE,
    shoulder: { x: 5.5, z: 12 },
    sample(x, y, z, variant) {
      const dx = x - 9, dy = y - 7;
      const adx = Math.abs(dx);

      // Braced charger legs (parts 1, 2)
      if (z < 5) {
        if (adx >= 2 && adx <= 4 && dy >= -1 && dy <= 3 && !(adx === 4 && (dy === -1 || dy === 3))) {
          const leg = dx < 0 ? 1 : 2;
          if (z < 2) return cell(leg, "shadow");
          return cell(leg, dy === -1 ? "trim" : "body");
        }
        return null;
      }

      // Low forward-jutting head, visor & ramming tusks (part 3)
      if (dy <= -3 && z >= 9 && z <= 16) {
        // Forward tusks / battering horns
        if (adx === 3 && dy >= -7 && dy <= -4 && z >= 10 && z <= 12) {
          if (dy <= -6 && z !== 11) return null;
          return cell(3, dy <= -6 ? "core" : dy === -5 ? "vein" : "trim");
        }
        // Main armoured brow & jaw
        if (adx <= 2 && dy >= -5 && dy <= -3 && z >= 10 && z <= 14) {
          if (z === 12 && dy === -5) return cell(3, adx === 1 ? "core" : "shadow");
          if (z === 13 && dy === -5) return cell(3, "trim");
          if (z === 10 && dy === -5 && adx === 0) return cell(3, "shadow");
          return cell(3, z === 14 ? "trim" : "plate");
        }
        // Variant crest above brow
        if (z === 15 && dy === -3 && (variant === 1 ? adx <= 1 : adx === 0)) return cell(3, "vein");
        if (variant === 2 && z === 15 && adx === 2 && dy === -4) return cell(3, "vein");
      }

      // Massive wedge ramming pauldrons & shield forearms (parts 4, 5)
      if (adx >= 5 && z >= 5 && z <= 16) {
        const arm = dx < 0 ? 4 : 5;
        // Towering sloped shoulder wedges
        if (z >= 10 && z <= 15 && adx <= 8 && dy >= -3 && dy <= 3) {
          const cut = z - 10;
          if (adx === 8 && (dy < -1 || dy > 2 || z === 15)) return null;
          if (z === 15 && (adx < 6 || dy < -1 || dy > 1)) return null;
          if (dy === -3 && adx <= 7 && z >= 11 && z <= 13) return cell(arm, z === 12 ? "vein" : "trim");
          if (z === 15 && variant !== 0) return cell(arm, "vein");
          if (cut >= 4 && adx === 7) return cell(arm, "trim");
          return cell(arm, adx >= 7 ? "trim" : "plate");
        }
        // Heavy shield-ram forearms jutting forward
        if (z >= 5 && z <= 9 && adx >= 6 && adx <= 8 && dy >= -5 && dy <= 0) {
          if (adx === 8 && (dy === -5 || dy === 0)) return null;
          if (dy === -5 && z >= 6 && z <= 8) return cell(arm, z === 7 ? "core" : "vein");
          if (z === 5) return cell(arm, "shadow");
          return cell(arm, adx === 8 ? "trim" : "plate");
        }
        return null;
      }

      // Hunched armoured carapace torso with dorsal ridge (part 0)
      if (z >= 5 && z <= 16) {
        const maxX = z <= 6 ? 3 : 4;
        const minY = z >= 13 ? -2 : -3;
        const maxY = z >= 14 ? 3 : 4;
        if (adx <= maxX && dy >= minY && dy <= maxY && !(adx === maxX && (dy === minY || dy === maxY))) {
          if (z >= 15 && (adx > 2 || dy < 0)) return null;
          // Glowing chest core & side exhaust vents
          if (dy === -3 && adx <= 1 && z >= 7 && z <= 9) return cell(0, adx === 0 && z === 8 ? "core" : "vein");
          if (adx === 4 && dy === 0 && z === 9) return cell(0, "vein");
          // Variant dorsal ridge spines down the hunched back
          if (adx === 0 && dy >= 1 && z >= 13) {
            const ridge = variant === 0 ? dy % 2 === 1 : variant === 1 ? z >= 15 : dy === 2;
            if (ridge) return cell(0, z === 16 ? "core" : "vein");
          }
          if (z === 6) return cell(0, "shadow");
          return cell(0, z >= 14 || dy === maxY ? "trim" : adx === maxX ? "plate" : "body");
        }
      }
      // Tall variant back spikes at z = 16..18
      if (z >= 16 && z <= 18 && adx === 0 && dy >= 0 && dy <= 3) {
        if (variant === 0 && (dy === 0 || dy === 2) && z <= 17) return cell(0, z === 17 ? "vein" : "trim");
        if (variant === 1 && dy === 1 && z <= 18) return cell(0, z === 18 ? "core" : "vein");
        if (variant === 2 && (dy === 1 || dy === 3) && z <= 17) return cell(0, "vein");
      }
      return null;
    },
  },

  /**
   * Hexer (mark): Tall, slender floating lich-oracle in layered ritual robes,
   * tattered lower hem, antlered/crowned hood, offhand hex orb and hooked staff.
   */
  mark: {
    w: 17, d: 13, h: 24, scale: VOXEL_SCALE,
    shoulder: { x: 4.2, z: 15.5 },
    // The staff runs from the hem to above the hood: bent at the elbow, it would break in two.
    stiffArms: [5],
    sample(x, y, z, variant) {
      const dx = x - 8, dy = y - 6;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      // Trailing tattered lower robe hems (parts 1, 2 — hover 1 voxel off floor)
      if (z >= 1 && z <= 5) {
        const taper = z === 1 ? 1 : z === 2 ? 2 : 3;
        if (adx >= 1 && adx <= taper && ady <= 2 && !(adx === taper && ady === 2)) {
          if (z === 1 && (x + y) % 2 === 0) return null;
          const part = dx < 0 ? 1 : 2;
          if (z === 3 && dy === -2) return cell(part, "vein");
          return cell(part, z <= 2 ? "shadow" : "body");
        }
        return null;
      }

      // Right arm + crooked ritual staff with glowing crystal lantern (part 5)
      if (dx >= 4) {
        // Draped sleeve
        if (dx <= 5 && dy >= -2 && dy <= 1 && z >= 11 && z <= 15) {
          return cell(5, z === 15 ? "trim" : "plate");
        }
        // Staff shaft (x = 14..15, y = 4)
        if (dx === 6 && dy === -2 && z >= 4 && z <= 20) {
          if (z === 12 || z === 18) return cell(5, "trim");
          return cell(5, "shadow");
        }
        // Crooked staff finial framing a glowing orb (z = 19..23)
        if (z >= 19 && z <= 23 && dy >= -3 && dy <= -1) {
          if (dx === 6 && dy === -2 && z >= 20 && z <= 21) return cell(5, "core");
          if (dx === 7 && dy === -2 && z >= 19 && z <= 22) return cell(5, z === 22 ? "vein" : "trim");
          if (dx === 6 && dy === -2 && z === 23) return cell(5, "vein");
          if (dx === 5 && dy === -2 && (z === 19 || z === 22)) return cell(5, "trim");
        }
        return null;
      }

      // Left arm + hovering hex-censer orb (part 4)
      if (dx <= -4) {
        if (dx >= -5 && dy >= -2 && dy <= 1 && z >= 10 && z <= 15) {
          return cell(4, z === 15 ? "trim" : "plate");
        }
        if (dx <= -6 && dx >= -7 && dy >= -3 && dy <= -2 && z >= 10 && z <= 11) {
          return cell(4, dx === -6 && z === 11 ? "core" : "vein");
        }
        return null;
      }

      // Layered ritual robes, high collar & glowing vertical rune stole (part 0)
      if (z >= 5 && z <= 16) {
        const maxX = z <= 7 ? 3 : z <= 11 ? 2 : 3;
        const maxY = z <= 11 ? 2 : 2;
        if (adx <= maxX && ady <= maxY && !(adx === maxX && ady === maxY)) {
          // High swept collar behind neck
          if (z >= 15 && dy < 0) return null;
          if (z >= 14 && (dy >= 1 || adx === 3)) return cell(0, z === 16 ? "vein" : "trim");
          // Vertical glowing rune stole down the front (-Y)
          if (dy === -2 && adx === 0 && z >= 6 && z <= 13) {
            return cell(0, z === 11 || z === 12 ? "core" : "vein");
          }
          if (z === 9 && dy === -2 && adx === 1) return cell(0, "trim");
          return cell(0, z <= 6 ? "shadow" : adx === maxX ? "plate" : "body");
        }
        return null;
      }

      // Deep shadowed hood, glowing eyes & variant headdress (part 3)
      if (z >= 16 && z <= 23) {
        if (z <= 20 && adx <= 2 && ady <= 2 && !(adx === 2 && ady === 2)) {
          if (z === 20 && (adx > 1 || ady > 1)) return null;
          if (dy === -2 && z >= 17 && z <= 18) {
            if (z === 18 && adx === 1) return cell(3, "core");
            return cell(3, "shadow");
          }
          return cell(3, z === 19 && dy === -2 ? "trim" : "plate");
        }
        // Variant headdress
        if (variant === 0) {
          // Ash: tall ember mitre & floating spark crown
          if (z === 21 && adx <= 1 && ady <= 1 && (adx === 0 || ady === 0)) return cell(3, "vein");
          if (z === 22 && adx === 0 && ady === 0) return cell(3, "core");
          if (z === 20 && adx === 2 && dy === 0) return cell(3, "vein");
        } else if (variant === 1) {
          // Rime: jagged frost crystal spire crown
          if (adx === 0 && dy === 0 && z >= 21 && z <= 23) return cell(3, z === 23 ? "core" : "vein");
          if (adx === 2 && dy === 0 && z >= 19 && z <= 21) return cell(3, z === 21 ? "core" : "trim");
        } else {
          // Hollow: wide branching stag antlers
          if (adx === 2 && dy === 0 && z === 19) return cell(3, "trim");
          if (adx === 3 && dy === 0 && z >= 20 && z <= 22) return cell(3, z === 22 ? "vein" : "trim");
          if (adx === 4 && dy === 0 && (z === 21 || z === 23)) return cell(3, z === 23 ? "core" : "vein");
          if (adx === 2 && dy === 0 && z === 22) return cell(3, "vein");
        }
      }
      return null;
    },
  },

  /**
   * Reaver (ring): Muscular four-legged subterranean drake / basilisk hound
   * with sculpted fanged snout, swept horns, dorsal spine ridge and barbed tail.
   */
  ring: {
    w: 17, d: 21, h: 16, scale: VOXEL_SCALE * 1.15, quad: true,
    sample(x, y, z, variant) {
      const dx = x - 8;
      const adx = Math.abs(dx);

      // Four muscular legs with clawed feet (parts 1 FL, 2 FR, 3 BL, 4 BR)
      if (z < 7) {
        const front = y >= 5 && y <= 8;
        const back = y >= 13 && y <= 16;
        if ((front || back) && adx >= 3 && adx <= 5) {
          const part = front ? (dx < 0 ? 1 : 2) : (dx < 0 ? 3 : 4);
          // Upper haunches/shoulders thicker, lower legs tapered
          if (z <= 1) {
            // Splayed clawed paws slightly forward
            if (adx <= 5 && ((front && y <= 7) || (back && y <= 15))) {
              return cell(part, (front && y === 5) || (back && y === 13) ? "trim" : "shadow");
            }
            return null;
          }
          if (z <= 4) {
            if (adx >= 4 && ((front && y >= 6 && y <= 7) || (back && y >= 14 && y <= 15))) {
              return cell(part, z === 3 && adx === 5 ? "vein" : "body");
            }
            return null;
          }
          // Upper haunch / shoulder joint (z = 5..6)
          if (adx >= 3 && adx <= 5 && ((front && y >= 5 && y <= 8) || (back && y >= 13 && y <= 16))) {
            return cell(part, adx === 5 ? "plate" : "body");
          }
        }
      }

      // Sculpted fanged drake head, brow & swept horns (part 5)
      if (y <= 5 && z >= 6 && z <= 15) {
        // Swept-back horns / crest ears
        if (y >= 3 && y <= 5 && adx >= 2 && adx <= 4 && z >= 11) {
          const hz = 11 + (y - 3);
          if (z === hz || (z === hz + 1 && adx === y)) {
            return cell(5, y === 5 ? "core" : variant === 1 ? "vein" : "trim");
          }
        }
        // Cranium & brow ridge (y = 2..5, z = 7..11)
        if (y >= 2 && y <= 5 && adx <= 3 && z >= 7 && z <= 11) {
          if (adx === 3 && (z === 11 || y === 2 || y === 5)) return null;
          if (y === 2 && z === 10 && adx === 2) return cell(5, "core"); // glowing eyes
          if (y === 2 && z === 11 && adx <= 2) return cell(5, "trim"); // heavy brow
          return cell(5, z >= 10 ? "plate" : "body");
        }
        // Tapered snout & glowing fangs (y = 0..2, z = 6..9)
        if (y <= 2 && adx <= 2 && z >= 6 && z <= 9) {
          if (y === 0 && (adx === 2 || z === 9)) return null;
          if (z === 6 && y <= 1 && adx === 1) return cell(5, "core"); // fangs
          if (z === 6) return null;
          return cell(5, z === 9 ? "trim" : "plate");
        }
      }

      // Sweeping spiked tail (part 6)
      if (y >= 16 && y <= 20) {
        const ty = y - 16; // 0..4
        const tz = 8 + Math.floor(ty * 0.75);
        const rad = ty <= 1 ? 1 : 0;
        const thick = ty <= 2 ? 1 : 0;
        if (adx <= rad && z >= tz - thick && z <= tz + (ty >= 2 ? 1 : 0)) {
          if (ty === 4 && z > tz) return cell(6, "core");
          if (ty >= 3) return cell(6, z > tz ? "core" : "vein");
          return cell(6, z >= tz ? "trim" : "body");
        }
        // Tail blade barb
        if (ty === 3 && adx === 1 && z === tz) return cell(6, "vein");
        return null;
      }

      // Muscular body: deep chest narrowing to flanks + dorsal spine ridge (part 0)
      if (y >= 5 && y <= 15 && z >= 5 && z <= 14) {
        const chest = y <= 10;
        const maxX = chest ? 4 : 3;
        const minZ = chest ? 5 : 6;
        const maxZ = chest ? 11 : 10;
        // Variant dorsal crest spines along the spine
        if (z > maxZ && adx === 0 && y >= 6 && y <= 14) {
          const spike = variant === 0 ? y % 2 === 0 && z <= 13
            : variant === 1 ? (y === 7 || y === 10 || y === 13) && z <= 14
            : y >= 7 && y <= 13 && y % 2 === 1 && z <= 13;
          if (spike) return cell(0, z >= 13 ? "core" : "vein");
          return null;
        }
        if (z >= minZ && z <= maxZ && adx <= maxX) {
          if (adx === maxX && (z === minZ || z === maxZ)) return null;
          // Glowing rib/vent stripes along the flanks
          if (adx === maxX && z === 8 && (y === 7 || y === 9 || y === 12)) return cell(0, "vein");
          // Glowing chest core
          if (y === 5 && adx <= 1 && z >= 6 && z <= 7) return cell(0, "vein");
          // Armoured saddle plates on back
          if (z === maxZ) return cell(0, adx <= 1 ? "trim" : "plate");
          return cell(0, "body");
        }
      }
      return null;
    },
  },

  /**
   * Sentinel (cross): Ancient floating rune-construct / seraph monolith with a
   * cruciform blazing core, floating crown/halo, lower obelisk shards and swept
   * articulated wing-pylons that flare during its cross-beam cast.
   */
  cross: {
    w: 21, d: 11, h: 23, scale: VOXEL_SCALE,
    shoulder: { x: 6.5, z: 13 },
    sample(x, y, z, variant) {
      const dx = x - 10, dy = y - 5;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      // Twin hovering lower pendulum shards (parts 1, 2)
      if (z >= 2 && z <= 7 && adx >= 3 && adx <= 4 && ady <= 1) {
        if (z === 2 && adx === 4) return null;
        if (z === 7 && adx === 3) return null;
        const part = dx < 0 ? 1 : 2;
        return cell(part, z === 4 && dy === -1 ? "vein" : z <= 3 ? "trim" : "plate");
      }

      // Swept detached wing-pylons (parts 4, 5) — flare open on cast
      if (adx >= 6 && adx <= 10 && z >= 7 && z <= 19) {
        const arm = dx < 0 ? 4 : 5;
        // Swept upward wing contour: outer tip rises higher
        const minZ = 7 + (adx - 6);
        const maxZ = 15 + (adx - 6);
        if (z >= minZ && z <= maxZ && ady <= (adx >= 9 ? 1 : 2)) {
          if (ady === 2 && (z === minZ || z === maxZ)) return null;
          // Inner energy edge & outer stone feather blade
          if (adx === 6 && z >= 10 && z <= 13 && dy <= 0) return cell(arm, "vein");
          if (adx === 10 && z === maxZ) return cell(arm, "core");
          if (z === maxZ || z === minZ) return cell(arm, "trim");
          if (variant === 1 && adx === 8 && z === 13) return cell(arm, "vein");
          return cell(arm, adx >= 8 ? "plate" : "body");
        }
        return null;
      }

      // Floating crown / halo construct (part 3)
      if (z >= 19 && z <= 22) {
        if (variant === 0) {
          // Ash: crucible horns flanking a central blazing capstone
          if (adx === 0 && ady === 0 && z <= 21) return cell(3, z === 21 ? "core" : "vein");
          if (adx === 3 && ady <= 1 && z >= 19 && z <= 21) return cell(3, z === 21 ? "vein" : "trim");
        } else if (variant === 1) {
          // Rime: tall diamond ice obelisk spire
          if (adx + ady <= Math.max(0, 22 - z)) return cell(3, z >= 21 ? "core" : "vein");
        } else {
          // Hollow: floating segmented crescent halo
          if ((adx === 3 && z >= 19 && z <= 21 && ady === 0) || (adx <= 2 && z === 22 && ady === 0)) {
            return cell(3, adx === 0 ? "core" : "vein");
          }
        }
        return null;
      }

      // Central stepped rune-monolith torso with blazing cruciform core (part 0)
      if (z >= 4 && z <= 18) {
        // Diamond/hexagonal taper from bottom tip (z=4) to wide heart (z=12) to crown (z=18)
        const distFromMid = Math.abs(z - 12);
        const maxX = distFromMid <= 3 ? 4 : distFromMid <= 5 ? 3 : distFromMid <= 6 ? 2 : 1;
        const maxY = distFromMid <= 4 ? 3 : distFromMid <= 6 ? 2 : 1;
        if (adx <= maxX && ady <= maxY && !(adx === maxX && ady === maxY)) {
          // Recessed cruciform energy channels on both front (-Y) and back (+Y)
          const onFace = dy === -maxY || (dy === maxY && distFromMid <= 4);
          if (onFace) {
            if (adx === 0 && distFromMid === 0) return cell(0, "core");
            if (adx <= 1 && distFromMid <= 1 && dy === -maxY) return cell(0, adx === 0 || distFromMid === 0 ? "core" : "shadow");
            if (adx === 0 && distFromMid <= 4) return cell(0, "vein");
            if (distFromMid === 0 && adx <= 3) return cell(0, "vein");
          }
          // Stepped corner trim
          if (z === 17 || z === 7) return cell(0, "trim");
          return cell(0, adx === maxX ? "plate" : "body");
        }
      }
      return null;
    },
  },
};

/**
 * Where each limb bends: the middle of its height, for an arm or leg at least
 * four voxels tall; −1 (no bend) for a shorter one. `elbow` is [left, right]
 * arm, `knee` [left, right] leg, as voxel heights.
 */
function limbBend(grid: readonly VoxelCell[], w: number, d: number, h: number): { elbow: [number, number]; knee: [number, number] } {
  const lo = [h, h, h, h, h, h], hi = [-1, -1, -1, -1, -1, -1];
  for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) {
    const p = grid[(z * d + y) * w + x]?.part;
    if (p === undefined || p < 1 || p > 5) continue;
    lo[p] = Math.min(lo[p], z);
    hi[p] = Math.max(hi[p], z);
  }
  const mid = (p: number) => (hi[p] - lo[p] + 1 >= 4 ? lo[p] + Math.floor((hi[p] - lo[p] + 1) / 2) : -1);
  return { elbow: [mid(4), mid(5)], knee: [mid(1), mid(2)] };
}

function bossBody(boss: Profile): { blueprint: BossBlueprint; stone: BossStone } {
  const look = boss.look && REALM_BOSS_LOOKS[boss.look];
  const base = BLUEPRINTS[look?.body ?? boss.move];
  return {
    blueprint: look ? { ...base, ...look.shape, sample: (x, y, z, variant) => look.sample(x, y, z, base.sample(x, y, z, variant)) } : base,
    stone: look?.stone ?? VARIANT_STONE[boss.variant] ?? VARIANT_STONE[0],
  };
}

/** Whether a boss goes on four legs. */
export function isQuadBoss(boss: Profile): boolean {
  return !!bossBody(boss).blueprint.quad;
}

export function buildCaveBossRig(boss: Profile) {
  const { blueprint: bp, stone } = bossBody(boss), { finish } = stone;
  const hot = saturate(boss.color, 1.85);
  const hideA = lerpHex(stone.hideA, hot, 0.1);
  const hideB = lerpHex(stone.hideB, hot, 0.06);
  const palette: Record<Material, string> = {
    body: hideA,
    plate: lerpHex(stone.plate, hot, 0.14),
    trim: lerpHex(stone.trim, hot, 0.24),
    shadow: stone.shadow,
    vein: hot,
    core: lerpHex(hot, "#fff6dc", 0.65),
  };

  const { w, d, h } = bp;
  const grid: VoxelCell[] = Array(w * d * h).fill(null);
  const idx = (x: number, y: number, z: number) => (z * d + y) * w + x;
  for (let z = 0; z < h; z++) {
    for (let y = 0; y < d; y++) {
      for (let x = 0; x < w; x++) {
        grid[idx(x, y, z)] = bp.sample(x, y, z, boss.variant);
      }
    }
  }

  const model = makeModel(w, d, h, (x, y, z) => {
    const c = grid[idx(x, y, z)];
    if (!c) return null;
    if (c.mat === "body") return (x + y + z) % 2 ? hideA : hideB;
    return palette[c.mat];
  }, { emissive: new Set([palette.core, palette.vein]) });

  const parts: PartSpec[] = bp.quad
    ? QUAD_PARTS
    : [
      ...HUMANOID_PARTS.map((part, i) =>
        (i === 4 || i === 5) && bp.shoulder
          ? { ...part, pivot: [(i === 4 ? -1 : 1) * bp.shoulder.x * bp.scale, 0, bp.shoulder.z * bp.scale] as [number, number, number] }
          : part,
      ),
      // Elbows and knees, where a limb is long enough to bend (`limbBend`).
      { name: "foreArmL", parent: "armL", pivot: "top", cap: 1, optional: true },
      { name: "foreArmR", parent: "armR", pivot: "top", cap: 1, optional: true },
      { name: "shinL", parent: "legL", pivot: "top", cap: 1, optional: true },
      { name: "shinR", parent: "legR", pivot: "top", cap: 1, optional: true },
    ];
  const bend = bp.quad ? null : limbBend(grid, w, d, h);
  const partAt = (x: number, y: number, z: number): number => {
    const p = grid[idx(x, y, z)]?.part ?? -1;
    if (!bend) return p;
    // Lower halves of the arms (4, 5) and legs (1, 2) become forearms (6, 7) and shins (8, 9).
    if ((p === 4 || p === 5) && !bp.stiffArms?.includes(p) && z < bend.elbow[p - 4]) return p + 2;
    if ((p === 1 || p === 2) && z < bend.knee[p - 1]) return p + 7;
    return p;
  };

  return buildRig(
    model,
    parts,
    (x, y, z) => (x < 0 || x >= w || y < 0 || y >= d || z < 0 || z >= h ? -1 : partAt(x, y, z)),
    bp.scale,
    true,
    { [palette.core]: 1, [palette.vein]: 0.65 },
    finish && Object.fromEntries([hideA, hideB, palette.plate, palette.trim].map(hex => [hex, finish])),
  );
}
