/**
 * A Little Fire — voxel and low-poly 3D models.
 *
 * Characters (Ranger, Mage, Warrior), scattered Wanderer NPCs with their own
 * little fires, camp props (tent, fire pit, wood log), night enemies (shadow imp,
 * forest stalker, task brute), and faceted low-poly forest & terrain landmarks
 * (round-canopy trees, birch trees, tree stumps, cavern arches, amber crag
 * pillars, crystal clusters, stone ruin pillars, rocks and flower clumps).
 */

import { lerpHex } from "../pixel/kinds";
import { LowPoly, type FaceStyle } from "../pixel/lowpoly";
import { makeModel, type Model } from "../pixel/models";
import { meshFromModel, type Mesh3D } from "../pixel/raster3d";
import { mulberry32 } from "../pixel/terrain";
import type { ArmorId, WeaponId } from "./equipment";
import type { Shine } from "../pixel/rig";

export type HeroClass = "range" | "magic" | "melee" | "keeper";

export interface HeroSpec {
  id: HeroClass;
  name: string;
  weapon: string;
  blurb: string;
  accent: string;
  cloak: string;
  range: number;
  cooldown: number;
  damage: number;
  chopPower: number;
  speed: number;
}

export const HERO_SPECS: Record<HeroClass, HeroSpec> = {
  range: {
    id: "range",
    name: "RANGER",
    weapon: "OAK BOW",
    blurb: "FAST ARROWS · LONG REACH",
    accent: "#a8e05f",
    cloak: "#4d7c32",
    range: 135,
    cooldown: 16,
    damage: 14,
    chopPower: 1.0,
    speed: 2.15,
  },
  magic: {
    id: "magic",
    name: "MYSTIC",
    weapon: "TEAL STAFF",
    blurb: "ARCANE BURST · SPLASH MAGIC",
    accent: "#2ee6c8",
    cloak: "#246b78",
    range: 112,
    cooldown: 22,
    damage: 18,
    chopPower: 1.1,
    speed: 1.98,
  },
  melee: {
    id: "melee",
    name: "WARDEN",
    weapon: "HEARTH AXE",
    blurb: "ARMOR · LIFESTEAL · FAST CHOP",
    accent: "#ff9e44",
    cloak: "#8f3d24",
    range: 48,
    cooldown: 18,
    damage: 26,
    chopPower: 1.8,
    speed: 2.12,
  },
  keeper: {
    id: "keeper",
    name: "KEEPER",
    weapon: "STORMBRAND",
    blurb: "SKY LIGHTNING · 2X HORDE",
    accent: "#ffe066",
    cloak: "#e8b43c",
    range: 145,
    cooldown: 18,
    damage: 32,
    chopPower: 2.0,
    speed: 2.25,
  },
};

const heroCache = new Map<string, Model>();

function forgedWeaponVoxel(cls: HeroClass, x: number, y: number, z: number): string | null {
  // Keep the entire weapon inside the right-arm section of the hero rig.
  if (x < 8 || z < 5) return null;
  if (x === 8 && y === 3 && z >= 8 && z <= 9) return "#814f30"; // hand grip
  if (cls === "range") {
    if (x === 9 && y === 1 && (z === 8 || z === 12)) return "#cdeb78";
    if (x === 9 && z <= 15) {
      const arc = 5.5 - 3.6 * Math.sin(Math.PI * (z - 5) / 10);
      if (Math.abs(y - arc) < 0.8) return z <= 6 || z >= 14 ? "#d9e6a0" : "#805335";
      if (y === 6) return "#f3e7b8";
    }
    if (x >= 8 && y === 2 && z >= 9 && z <= 11) return "#72a556";
  } else if (cls === "magic") {
    if (x === 9 && Math.abs(y - 3) === 2 && z >= 13 && z <= 14) return "#e79637";
    if (x === 9 && y === 3 && z <= 12) return z === 8 || z === 11 ? "#d99f54" : "#754423";
    if (z >= 12 && (z <= 14 || x === 9) && Math.abs(x - 9) + Math.abs(y - 3) <= 1) {
      return z === 14 ? "#fff0b2" : y === 3 ? "#ff7137" : "#c66d38";
    }
  } else if (cls === "keeper") {
    // Sunbreaker: grand gilded solar scepter-hammer with blazing white-gold core & twin gold wings
    if (x === 9 && y === 3 && z <= 12) return z === 7 || z === 10 ? "#fff2a8" : "#d49b2a";
    if (z >= 11 && z <= 15 && x >= 8 && x <= 10 && y >= 1 && y <= 5) {
      if (x === 9 && y === 3 && z >= 12 && z <= 14) return z === 13 ? "#ffffff" : "#ffe066";
      if ((y === 1 || y === 5) && z >= 12 && z <= 14 && x === 9) return "#ffd24a";
      if (x === 9 && y >= 2 && y <= 4 && (z === 11 || z === 15)) return "#ffbe3b";
      if (y === 3 && z >= 12 && z <= 14 && (x === 8 || x === 10)) return "#fff4b8";
    }
  } else {
    if (x === 9 && y === 4 && z >= 11 && z <= 13) return "#dc843c";
    if (x === 9 && y === 3 && z <= 12) return z === 8 ? "#d59450" : "#603924";
    if (x >= 9 && z >= 10 && z <= 14 && y >= (z === 14 || z === 10 ? 1 : 0) && y <= 3) {
      return y === 0 ? "#fff0c6" : z === 12 && y === 2 ? "#ff983d" : y === 1 ? "#bfccdb" : "#65748e";
    }
  }
  return null;
}

/**
 * Hero voxel model (11×11×16), facing -Y in local model coordinates.
 * Pose 0 = idle, 1 = left stride, 2 = right stride / swing.
 */
/**
 * A hero's weapon voxel at (x, y, z) in the hero model's grid, or null: held
 * on the right hand (+X side, extending forward toward −Y). The rig draws it
 * as a separate mesh at the hand socket (`heroWeaponModel`).
 */
function heroWeaponVoxel(cls: HeroClass, weapon: WeaponId, x: number, y: number, z: number): string | null {
  if (weapon === "cave" || weapon === "deep") {
    const deep = weapon === "deep";
    if (cls === "range" && x === 8 && z >= (deep ? 3 : 5) && z <= (deep ? 14 : 12)) {
      const arc = 5 - (deep ? 2.5 : 1.5) * Math.sin(Math.PI * (z - 3) / 11);
      if (Math.abs(y - arc) < 0.6) return deep ? "#b6794d" : "#9da863";
      if (y === 5) return "#efe0bd";
    }
    if (cls === "melee") {
      if (x === 8 && y === 3 && z >= 5 && z <= 11) return "#6c4a3b";
      if (deep && Math.abs(x - 8) <= 1 && y <= 5 && y >= 1 && z >= 10 && z <= 13) {
        return z === 13 || y === 1 ? "#c3bacf" : "#726d85";
      }
      if (!deep && x === 8 && z >= 10 && z <= 14 && y <= 3 && y >= 1
        && (z >= 13 || y === (z === 10 ? 3 : 1))) return z >= 13 ? "#b5f2da" : "#6b9f91";
    }
    if (cls === "magic" || cls === "keeper") {
      if (x === 8 && y === 3 && z >= 4 && z <= 12) return "#705348";
      const d = Math.abs(x - 8) + Math.abs(y - 3);
      if (cls === "magic" && z >= 12 && z <= 15 && d <= (z === 13 ? 2 : 0)) {
        return deep ? (z === 15 ? "#f2daff" : "#bc87ed") : (z === 15 ? "#e6faff" : "#86c6f1");
      }
      if (cls === "keeper" && z >= 12 && z <= 14 && (deep ? d === 1 : d <= 1 && z < 14)) {
        return deep ? "#ffce86" : "#84e8da";
      }
    }
    return null;
  }
  if (weapon === "forge") {
    const forgedVoxel = forgedWeaponVoxel(cls, x, y, z);
    if (forgedVoxel) return forgedVoxel;
  } else if (x >= 8 && z >= 5 && z <= 13) {
    if (cls === "range") {
      // Tall curved hunting bow in the x=8 plane (belly drawn toward -Y)
      // with a bright full-length string and a chunkier grip.
      if (x === 8 && z >= 4 && z <= 13) {
        const arcY = 4.5 - 2.0 * Math.sin((Math.PI * (z - 4)) / 9);
        if (Math.abs(y - arcY) < 0.6) return "#c98a4b";
        if (y === 5) return "#eef3fc";
      }
      if (x === 9 && z >= 7 && z <= 10) {
        const arcY = 4.5 - 2.0 * Math.sin((Math.PI * (z - 4)) / 9);
        if (Math.abs(y - arcY) < 0.9) return "#a8713a";
      }
    } else if (cls === "magic") {
      // Staff shaft + glowing teal crystal head
      if (x === 8 && y === 3 && z >= 4 && z <= 11) return "#6e4726";
      if (x >= 7 && x <= 9 && y >= 2 && y <= 4 && z >= 12 && z <= 14 && Math.abs(x - 8) + Math.abs(y - 3) <= 1) {
        return z === 13 ? "#a8fff0" : "#2ee6c8";
      }
    } else if (cls === "keeper") {
      // Stormbrand: gilded lightning scepter with twin gold prongs & radiant sky-gold orb
      if (x === 8 && y === 3 && z >= 4 && z <= 11) return z === 8 ? "#fff0a6" : "#c9942a";
      if (z >= 11 && z <= 14 && x >= 7 && x <= 9 && y >= 2 && y <= 4) {
        if (x === 8 && y === 3 && z === 13) return "#ffffff";
        if (x === 8 && y === 3 && z === 12) return "#8beeff";
        if ((y === 2 || y === 4) && x === 8 && z >= 12 && z <= 14) return z === 14 ? "#fff4b8" : "#ffd24a";
        if (z === 11 && Math.abs(x - 8) + Math.abs(y - 3) <= 1) return "#e8b43c";
      }
    } else {
      // Hearth axe: haft + broad iron/amber blade
      if (x === 8 && y === 3 && z >= 5 && z <= 11) return "#7a4a2a";
      if (x === 8 && y >= 1 && y <= 3 && z >= 10 && z <= 13) return y === 1 ? "#ffb347" : "#c7d4e6";
    }
  }
  return null;
}

/** Just the weapon, in the same grid as `heroModel`, so it lines up with the hand. */
export function heroWeaponModel(cls: HeroClass, weapon: WeaponId): Model {
  const key = `weapon:${cls}:${weapon}`;
  const hit = heroCache.get(key);
  if (hit) return hit;
  const glow = heroGlow(cls);
  const m = makeModel(11, 11, 16, (x, y, z) => heroWeaponVoxel(cls, weapon, x, y, z), glow ? { emissive: new Set(Object.keys(glow)) } : undefined);
  heroCache.set(key, m);
  return m;
}

export function heroModel(cls: HeroClass, armor: ArmorId = "clothes", weapon: WeaponId = "standard", withWeapon = true): Model {
  const key = `${cls}:${armor}:${withWeapon ? weapon : "-"}`;
  const hit = heroCache.get(key);
  if (hit) return hit;

  const spec = HERO_SPECS[cls];
  const plate = armor === "hearthplate", frost = armor === "rimeweave";
  const lamp = armor === "lamplighter", mine = armor === "delver";
  const trail = armor === "trailcoat", bare = armor === "clothes";
  const keeper = cls === "keeper", warden = cls === "melee";
  const cloth = keeper ? "#492746" : spec.cloak;
  const trim = keeper ? "#ebb745" : spec.accent;
  const steel = keeper ? "#b67b29" : "#758ba4";
  const edge = keeper ? "#ffe086" : "#c2d6e2";
  const fur = "#dcebec";

  const m = makeModel(11, 11, 16, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    if (withWeapon) {
      const wv = heroWeaponVoxel(cls, weapon, x, y, z);
      if (wv) return wv;
    }

    if (z < 4) {
      if (adx < 1 || adx > 2 || ady > 1) return null;
      if (z === 0) return "#291c1b";
      if (plate) return z === 2 ? edge : "#46536a";
      if (frost && z === 2) return fur;
      return z === 1 ? "#69402b" : keeper ? "#302039" : "#35394b";
    }

    if (z < 10) {
      // Keep outer shoulder voxels on the arm joints and the cape on the spine.
      if (adx === 4 && ady <= 1 && z >= 8) {
        if (plate) return z === 9 ? edge : steel;
        if (frost && z === 8) return "#a3becf";
        if (mine && dx < 0) return z === 9 ? "#ad8753" : "#594435";
      }
      if (adx === 3 && ady <= 1 && z >= 5) {
        if (keeper && bare) {
          if (z === 9) return "#c9b9a2";
          if (z === 8) return "#847565";
          if (z === 6) return trim;
        }
        if (z === 5) return bare && !keeper ? "#ca885d" : "#422832";
        if (z === 6) return plate ? steel : bare ? cloth : "#855332";
        if (plate) return z === 8 ? "#41516a" : edge;
        if (frost) return z >= 8 ? fur : "#617e99";
        if (trail && z >= 8) return "#bb723e";
        if (lamp && z === 8) return "#ecb050";
        return cloth;
      }
      if (adx > 2) return null;

      // The back is visible for most of a northward walk.
      if (dy === 3) {
        if (keeper && bare) {
          // Forked storm rune below the pelt.
          if (z === 9) return "#c9b9a2";
          if ((!dx && z >= 5 && z <= 7) || (adx === 1 && z === 8)) return "#8beeff";
          return cloth;
        }
        if (bare) return null;
        if (mine) {
          if (adx > 1 || z < 5 || z > 8) return null;
          return z === 8 ? "#bc8853" : z === 7 && !dx ? "#ffce78" : "#583a2e";
        }
        if (lamp && dx < 0 && z >= 5 && z <= 8) return z === 5 || z === 8 ? "#754323" : "#ffcf62";
        if (frost && z >= 8) return z === 9 ? fur : "#acc8d7";
        if (plate && z >= 8) return z === 9 ? edge : steel;
        if (trail && z === 4 && dx >= 0) return null;
        if (z === 5 + adx || (keeper && !dx && z === 7)) return trim;
        return z === 4 ? "#352838" : cloth;
      }
      if (dy === -3) {
        if (plate && z >= 7) return adx === 0 && z === 8 ? trim : z === 7 + adx ? edge : steel;
        if (lamp && dx === -2 && z >= 5 && z <= 8) return z === 5 || z === 8 ? "#925124" : "#ffcf62";
        if (mine && adx === 2 && z >= 5 && z <= 6) return z === 6 ? "#b98b58" : "#69462d";
        if (frost && z === 9) return fur;
        return null;
      }
      if (ady > 2) return null;
      if (keeper && bare && dy === -2 && z >= 7) {
        if (!dx) return z === 8 ? "#8beeff" : trim;
        if (z === 9) return adx === 2 ? "#c9b9a2" : trim;
      }
      if (z === 9) return frost ? fur : !dx && dy === -2 ? trim : cloth;
      if (z === 6) return !dx && dy === -2 ? "#e5ae63" : "#452c26";
      if (dy > 0) return z === 7 + adx && adx <= 1 ? trim : cloth;
      if (plate) return z >= 7 ? steel : "#364258";
      if (frost) return !dx ? cloth : "#63839e";
      if (mine) return adx === 1 ? "#54392a" : "#778065";
      if (lamp) return dx === 1 ? "#edaf4f" : "#89522d";
      if (trail) return z === 7 + adx ? "#e0a360" : "#83492e";
      if (cls === "range" && dx === z - 7) return "#be8949";
      if (cls === "magic" || keeper) return !dx && z >= 7 ? trim : keeper ? "#271e36" : "#193951";
      if (warden && adx === 2) return "#854327";
      return "#50352a";
    }

    // Headwear follows the head joint, including the edges of wide brims.
    const band = plate ? edge : frost ? fur : lamp ? "#edaf4f" : mine ? "#815336" : trail ? "#c58346" : cloth;
    // A brass lamp above the brow, a leather strap over the crown, or a
    // knotted scarf trailing behind the head. Keep these readable from above.
    if (lamp && dy === -3 && z >= 12 && z <= 13 && adx <= 1) return dx ? "#9b5d2b" : "#ffcf62";
    if (mine && dx === 1 && ady <= 2 && z === 13) return dy === 0 ? "#d2a862" : "#67402e";
    if (trail && dy === 3 && dx === -1 && z <= 12) return z === 12 ? "#edab60" : "#aa572e";
    if (cls === "magic" && z === 13 && adx <= 3 && ady <= 3 && adx + ady <= 4) {
      return adx + ady >= 3 ? bare ? "#378f99" : band : "#173c57";
    }
    // The Keeper's swept temple wings frame the crown on Hearthplate.
    if (keeper && dy === 0) {
      if (adx === 3 && z >= 12 && z <= 14) return z === 12 ? "#a97130" : trim;
      if (adx === 4 && z === 14) return plate ? "#fff6b8" : "#8beeff";
      if (adx === 4 && z === 15 && plate) return "#fff6b8";
    }
    if (z >= 14) {
      if (keeper && plate) {
        if (dy === 0 && adx <= 2 && (z === 14 || adx !== 1)) return z === 15 ? "#fff6b8" : trim;
        if (!dx && ady <= 2 && z === 14) return trim;
      } else if (cls === "range") {
        if (dy === 0 && (dx === -2 || (z === 15 && dx === -3))) return z === 15 ? "#e1ed98" : trim;
        if (z === 14 && adx <= 1 && ady <= 1) return cloth;
      } else if (cls === "magic") {
        if (z === 14 && adx <= 1 && ady <= 1) return plate ? steel : cloth;
        if (z === 15 && !dy && dx === -1) return trim;
      } else if (warden && plate && !dx && ady <= 1) {
        return z === 14 ? cloth : trim;
      } else if (frost && z === 14 && adx <= 1 && ady <= 1) return "#7496af";
      return null;
    }
    if (adx > 2 || ady > 2 || adx + ady > 3) return null;
    if (z === 11 && dy === -2 && adx === 1) return keeper ? "#fff6b0" : cls === "magic" ? trim : "#201620";
    if (lamp && z === 12 && dy === -2 && !dx) return "#975e2d";
    if (z === 12 && cls !== "magic") return bare ? keeper ? trim : warden ? "#cc5028" : cloth : band;
    if (plate && warden) return z === 11 && !dx && dy === -2 ? edge : steel;
    if (frost && z === 10 && dy >= 0) return fur;
    if (keeper) return dy < 0 && z <= 11 ? "#211b30" : plate ? steel : cloth;
    if (warden) {
      if (z === 11 && dy === -2) return "#efae76";
      if (z === 13 && !bare) return frost ? "#7496af" : cloth;
      return z === 10 ? "#613421" : "#482620";
    }
    if (cls === "range" && z === 10 && dy === -2) return "#36512a";
    if (dy <= -1 && z <= 11) return "#f0c8a0";
    return plate && cls === "range" && adx === 2 ? steel : cloth;
  }, heroGlow(cls) ? { emissive: new Set(Object.keys(heroGlow(cls)!)) } : undefined);

  heroCache.set(key, m);
  return m;
}

/** Emissive hex palette for lanterns and the Keeper’s crown, eyes and weapon. */
/** What shines on a hero in any class, weapon and armour: steel, gilding and the staffs' crystals. */
export const HERO_SHINE: Shine = {
  // Plate.
  "#758ba4": "metal", "#c2d6e2": "metal", "#b67b29": "metal", "#ffe086": "metal", "#46536a": "metal", "#41516a": "metal", "#364258": "metal",
  // Blades, heads and hafts.
  "#c7d4e6": "metal", "#ffb347": "metal", "#bfccdb": "metal", "#65748e": "metal", "#fff0c6": "metal",
  "#c3bacf": "metal", "#726d85": "metal", "#b5f2da": "metal", "#6b9f91": "metal",
  "#c9942a": "metal", "#fff0a6": "metal", "#e8b43c": "metal", "#ffd24a": "metal", "#fff4b8": "metal",
  "#d49b2a": "metal", "#fff2a8": "metal", "#ffbe3b": "metal", "#a97130": "metal",
  // Staff crystals.
  "#2ee6c8": "crystal", "#a8fff0": "crystal", "#86c6f1": "crystal", "#e6faff": "crystal", "#bc87ed": "crystal", "#f2daff": "crystal",
};

/** What shines on the traders: the smith's hammer, helm and rivets, brooches, and the mystic's orb. */
export const NPC_SHINE: Shine = {
  "#a8b4c4": "metal", "#525660": "metal", "#aa9370": "metal", "#c4cbd3": "metal", "#f7c969": "metal", "#ebb259": "metal", "#2ee6c8": "crystal",
};

export function heroGlow(cls: HeroClass): Readonly<Record<string, number>> | undefined {
  if (cls !== "keeper") return { "#ffcf62": 0.85 };
  return {
    "#ffcf62": 0.85,
    "#ffffff": 1,
    "#fff6b8": 0.9,
    "#fff6b0": 1,
    "#8beeff": 0.95,
  };
}

/** Scattered Wanderer NPCs and nomadic rim peddler who trade for wood. */
export type NpcRole = "smith" | "wayfarer" | "keeper" | "mystic" | "peddler";

const npcCache = new Map<string, Model>();

export function npcModel(role: NpcRole, accent: string, household = -1): Model {
  const key = `${role}:${accent}:${household}`;
  const hit = npcCache.get(key);
  if (hit) return hit;

  const cloak =
    role === "smith"
      ? "#8c4830"
      : role === "wayfarer"
        ? "#3d7a4c"
        : role === "keeper"
          ? "#c98636"
          : role === "peddler"
            ? "#5c3a6e"
            : "#2e6b7e";

  const beard = role === "smith" || role === "wayfarer" || (role === "peddler" && household < 0);
  const hair = ["#a14624", "#6d3825", "#cb843b", "#e5c28b", "#532d24", "#78301c", "#71503d"][household]
    ?? (beard ? "#a95e32" : "#d19a56");
  const wool = lerpHex(cloak, accent, .38);
  const braid = !beard && role !== "mystic";
  const m = makeModel(11, 11, 16, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Roll and cargo project from the torso without crossing the arm joints.
    if (role === "wayfarer" && dy === 3 && adx <= 2 && (z === 8 || z === 9)) {
      return adx === 1 ? "#503522" : z === 9 ? "#d5bc86" : "#ae8a58";
    }
    if (role === "peddler" && dy === 3 && adx <= 2 && z >= 5 && z <= 10) {
      if (z === 10 || z === 5 || (z === 8 && dx === 0)) return "#e8b75c";
      return adx === 1 ? "#4b2d21" : z >= 8 ? "#ae6541" : "#885034";
    }

    // Role prop held on side (hammer, lantern, staff)
    if (x === 8 && y === 3 && z >= 4 && z <= 11) {
      if (role === "smith") return z >= 9 ? "#a8b4c4" : "#6e4726";
      if (role === "keeper") return z >= 8 && z <= 10 ? "#fff2a0" : "#52331c";
      if (role === "peddler") return z >= 9 ? "#ffe066" : "#6e4726";
      return "#6e4726";
    }
    if (role === "mystic" && x === 8 && y === 3 && z === 12) return "#2ee6c8";
    if (role === "peddler" && ((x === 8 && y === 3 && z === 12) || (x === 8 && y === 2 && z >= 10 && z <= 11))) {
      return z === 12 ? "#fff6c2" : "#ffe066";
    }

    // Wool shoulder mantle, bronze brooches and tablet-woven tunic edging.
    if (z === 9 && adx <= 3 && ady <= 2) {
      if (dy === -2 && adx === 1) return "#f7c969";
      return adx + ady > 3 ? "#98816b" : "#d4c0a0";
    }
    if (z === 4 && adx <= 2 && ady <= 2) return (x + y) % 2 ? wool : "#dcac63";
    if (z === 6 && dx === 0 && dy === -2) return "#ebb259";
    if (z === 3 && adx >= 1 && adx <= 2 && ady <= 1) return "#97724f";
    if (beard && dy === -3 && z >= 8 && z <= 10 && adx <= z - 8)
      return z === 8 ? "#dca151" : dx === 0 ? hair : lerpHex(hair, "#321a11", .26);
    if (braid && dy === 3 && dx === 0 && z >= 7 && z <= 13)
      return z === 8 ? "#e7b04b" : z % 2 ? hair : lerpHex(hair, "#fff1c6", .24);
    if (z < 4) {
      return (adx === 1 || adx === 2) && ady <= 1 ? (z < 2 ? "#241810" : "#3a322c") : null;
    }
    if (z < 10) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      // Leather apron and steel rivets.
      if (role === "smith" && dy === -2 && adx <= 1) {
        if (z === 9 && adx === 1) return "#c4cbd3";
        return z === 6 ? "#291b14" : "#563122";
      }
      // Back details remain visible as traders turn away.
      if (dy === 2 && adx <= 2 && z >= 6 && z <= 9) {
        if (role === "smith") return adx === Math.abs(z - 7) ? "#39251c" : cloak;
        if (role === "mystic") return adx + Math.abs(z - 8) === 1 ? "#74ead7" : "#244459";
        if (role === "keeper") return adx === 0 || z === 9 ? "#ffe397" : "#924620";
        return adx === 1 ? "#503522" : "#805937";
      }
      if (z === 6) return "#4a2e1b";
      return (x + z) % 2 ? cloak : lerpHex(cloak, accent, 0.35);
    }
    if (z < 14) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 11 && dy === -2 && adx === 1) return "#1a1412";
      if (z === 13 && !beard) return dx === 0 && dy === -2 ? "#ffd176" : wool;
      if (dy <= -1 && z <= 12 && adx < 2) return "#ecc49c";
      return role === "mystic" ? cloak : hair;
    }
    if (role === "smith") return adx + ady <= (z === 14 ? 3 : 1) && adx <= 2 && ady <= 2 ? (dx ? "#525660" : "#aa9370") : null;
    if (role === "mystic" || role === "peddler") return adx + ady <= 16 - z ? (z === 15 ? accent : cloak) : null;
    if (z === 14 && adx <= 2 && ady <= 2 && adx + ady <= 3) return hair;
    if (z === 15 && adx <= 1 && dy >= 0 && dy <= 1 && household !== 5) return hair;
    return null;
  });

  npcCache.set(key, m);
  return m;
}

/**
 * Enemy kinds: shadow imp (fast flanker), stalker (hunter wolf), dusk bat
 * (flying swooper), task brute (siege tank), cinder titan (boss), ember
 * spitter (lobs fire from range), cave crawler (climbs cliffs; caverns only)
 * hollow shaman (wards the foes around it) and bone dancer (a cavern
 * skeleton that fights to its troupe's beat), ember thief (steals fuel from
 * the fire and runs) and snow lurker (Act IV: hides under the snow, bursts out).
 */
export type FoeKind = "imp" | "stalker" | "brute" | "titan" | "bat" | "spitter" | "crawler" | "shaman" | "skeleton" | "thief" | "lurker" | "husk";

/**
 * A realm's own colours on a known body: hides shift toward `hide`, every glow
 * turns to `glow`. `scale` makes it bigger or smaller than its kind.
 */
export interface FoeBreedLook { hide: string; mix: number; glow: string; scale?: number }
export const FOE_BREEDS = {
  /** Svartalfheim: soot and copper, lit from inside. */
  spark: { hide: "#4a2a1c", mix: 0.72, glow: "#ffb02e", scale: 0.86 },
  forge: { hide: "#5a5560", mix: 0.62, glow: "#ff8a2e" },
  /** Muspelheim: black crust over fire, and a brute of cooled ash that is nothing but heat inside. */
  magma: { hide: "#5c2a22", mix: 0.78, glow: "#ff5a18" },
  cinder: { hide: "#8b8a94", mix: 0.8, glow: "#ffcf4a", scale: 1.12 },
  /** Jötunheim: grey wolves the size of ponies, crows, and what lives in a giant's beard. */
  warg: { hide: "#8a8c98", mix: 0.72, glow: "#ffd257", scale: 1.22 },
  crow: { hide: "#2a2834", mix: 0.86, glow: "#ffb44a", scale: 0.95 },
  louse: { hide: "#b59a78", mix: 0.74, glow: "#ffe1a0", scale: 0.92 },
  /** Niflheim: drowned men gone blue, and cold with nothing in it (drawn by its realm's kit). */
  thrall: { hide: "#6d94ad", mix: 0.76, glow: "#c4f0ff" },
  wraith: { hide: "#bfe2f6", mix: 0.86, glow: "#ffffff" },
  /** Helheim: the dead, grave-grey, with one cold light left in the eyes. */
  draugr: { hide: "#8d8a9c", mix: 0.62, glow: "#58e0c8", scale: 1.08 },
  wight: { hide: "#4e4a62", mix: 0.78, glow: "#58e0c8" },
  /** The Bifröst: fires fed until nothing was left (drawn by its realm's kit), and raiders burned down to pale ash. */
  snuffer: { hide: "#2a3854", mix: 0.85, glow: "#c8e6ff" },
  burnt: { hide: "#b3aec4", mix: 0.74, glow: "#8ec8ff" },
  shade: { hide: "#322c48", mix: 0.86, glow: "#c8b4ff" },
} as const satisfies Record<string, FoeBreedLook>;
export type FoeBreed = keyof typeof FOE_BREEDS;

type Voxel = (x: number, y: number, z: number) => string | null;

/**
 * Each foe owns one glow colour family so a kind reads at night by its light
 * alone: ember imps, cyan stalkers, magma brutes, pale-edged violet bats,
 * green-throated spitters, mint crawlers, violet shamans. Colour → emissive.
 */
const FOE_GLOW: Record<FoeKind, Record<string, number>> = {
  imp: { "#ffd36b": 1, "#ff8a3d": 0.55, "#ffb347": 0.8, "#ff5a2a": 0.65 },
  stalker: { "#7cf5e6": 1, "#3fd1c4": 0.4 },
  brute: { "#ff7242": 0.55, "#ffb347": 1 },
  titan: { "#fff2a0": 1, "#ffb347": 0.75, "#ff7242": 0.5, "#ff5a2a": 0.45 },
  bat: { "#ff4d9e": 1, "#b49ad8": 0.3 },
  spitter: { "#d6ff6b": 1, "#ffd36b": 1, "#ff9a3d": 0.7 },
  crawler: { "#7dffb0": 1, "#4fd88a": 0.5 },
  shaman: { "#c9a6ff": 1, "#ffcf6b": 1, "#8e6bd1": 0.45 },
  skeleton: { "#b8ffe0": 1, "#7dffc0": 0.7 },
  thief: { "#ffd36b": 1, "#ffb347": 0.9, "#ff6a2a": 0.6 },
  lurker: { "#7fe9ff": 1, "#a8d7ff": 0.6 },
  husk: { "#ff9a3d": 1, "#ff6a2a": 0.75 },
};

const FOE_SIZE: Record<FoeKind, [number, number, number]> = {
  imp: [9, 9, 12], stalker: [9, 16, 11], brute: [13, 13, 16], titan: [15, 15, 20], bat: [13, 9, 9],
  spitter: [11, 11, 12], crawler: [13, 14, 7], shaman: [9, 9, 16], skeleton: [9, 7, 15], thief: [9, 9, 12], lurker: [11, 9, 13], husk: [13, 11, 16],
};

const FOE_VOXELS: Record<FoeKind, Voxel> = {
  // Dusk bat, facing −Y: compact violet body, wide scalloped wings with a pale
  // leading edge so the wingspan reads against dark ground, magenta eyes.
  bat: (x, y, z) => {
    const dx = Math.abs(x - 6);
    if (dx <= 1) {
      if (z >= 2 && z <= 6 && y >= 2 && y <= 6) {
        if (y === 2 && z === 5 && dx === 1) return "#ff4d9e";
        if (y === 2 && z === 4 && dx === 0) return "#1c1328";
        return (x + y + z) % 2 ? "#2c1e3e" : "#1e142c";
      }
      if (z === 7 && y === 3 && dx === 1) return "#4a2c63";
      return null;
    }
    if (dx >= 2 && dx <= 6 && y >= 3 && y <= 6) {
      const topZ = dx <= 4 ? 6 : 5;
      const botZ = dx === 2 ? 3 : dx === 3 ? 2 : dx === 4 ? 3 : dx === 5 ? 2 : 3;
      if (z >= botZ && z <= topZ) {
        if (y === 3 && z === topZ) return "#b49ad8";
        if (y === 6 && z === botZ) return null;
        return (x + z) % 2 ? "#28193b" : "#3a2352";
      }
    }
    return null;
  },
  // Shadow imp: a hovering horned ember-wisp with clawed arms, glowing belly and flame crest.
  imp: (x, y, z) => {
    const dx = Math.abs(x - 4), dy = Math.abs(y - 4);
    // Trailing wisp tail wisps (z < 2)
    if (z < 2) {
      if (dx === 1 && dy <= 1 && (z === 1 || y >= 4)) return "#191126";
      if (dx === 0 && y === 5 && z === 1) return "#241838";
      return null;
    }
    // Clawed hovering arms (dx === 3, z = 3..6)
    if (dx === 3 && z >= 3 && z <= 6) {
      if (z >= 5 && dy <= 1) return "#2d1f44";
      if (z === 4 && y >= 2 && y <= 4) return "#241838";
      if (z === 3 && y === 2) return "#ff8a3d"; // glowing claw tips
      return null;
    }
    // A dimmer ember seam stays visible when the pack turns away.
    if (y === 6 && dx === 0 && (z === 4 || z === 5)) return "#ff5a2a";
    // Tapered body with glowing ember belly
    if (z < 7) {
      if (dx > 2 || dy > 2 || (dx === 2 && dy === 2)) return null;
      if (z === 2 && (dx === 2 || dy === 2)) return null;
      if (y <= 2 && dx <= 1 && z >= 3 && z <= 5) {
        return dx === 0 && z === 4 ? "#ffb347" : "#ff8a3d";
      }
      return (x + y + z) % 2 ? "#2d1f44" : "#3f2b5e";
    }
    // Head with brow, swept pointed ears & glowing eyes
    if (z < 10) {
      if (dx === 3 && y === 4 && z === 9) return "#3f2b5e"; // pointed ears
      if (dx > 2 || dy > 2 || (dx === 2 && dy === 2)) return null;
      if (z === 8 && y === 2 && dx === 1) return "#ffd36b";
      if (z === 9 && y === 2 && dx === 1) return "#ff8a3d";
      return z === 9 ? "#2d1f44" : "#221634";
    }
    // Curved flame-tipped devil horns & central fire crest
    if (z === 10 && dx === 2 && dy <= 1) return "#ff5a2a";
    if (z === 11 && dx === 2 && y === 3) return "#ffb347";
    if (dx === 0 && dy <= 1 && z <= 11) return z === 11 ? "#ffb347" : "#ff8a3d";
    return null;
  },
  // Forest stalker: a lean shadow wolf with cyan eyes and a glowing spine.
  stalker: (x, y, z) => {
    const dx = Math.abs(x - 4);
    if (z < 4) return (x === 2 || x === 6) && (y === 4 || y === 11) ? "#16202a" : null;
    if (z < 8 && y >= 3 && y <= 12) {
      if (dx > 2 || (z === 7 && dx > 1)) return null;
      if (z === 7 && dx === 0 && y >= 4 && y <= 11 && y % 2 === 0) return "#3fd1c4";
      return z === 7 ? "#2f4659" : (x + y + z) % 2 ? "#263849" : "#1b2836";
    }
    if (y <= 3 && z >= 5 && z <= 8) {
      if (dx > 1 || (y === 0 && z > 6)) return null;
      if (z === 7 && y === 1 && dx === 1) return "#7cf5e6";
      return "#2f4659";
    }
    if ((z === 9 || z === 10) && y === 2 && dx === 1) return z === 10 ? "#6a93ad" : "#527994";
    if (x >= 3 && x <= 5 && y >= 13 && y <= 15 && z === 6 + (y - 13) && (x === 4 || y === 14)) return "#263849";
    return null;
  },
  // Cinder titan boss: obsidian armour over a magma core, club fists.
  titan: (x, y, z) => {
    const dx = Math.abs(x - 7), dy = Math.abs(y - 7);
    if (z < 4) return dx >= 1 && dx <= 3 && dy <= 2 ? (z < 2 ? "#1c121a" : "#2c1a26") : null;
    if (z < 14) {
      if (dx >= 5 && dx <= 6 && dy <= 2 && z >= 5 && z <= 13) return z >= 12 || z <= 7 ? "#ff7242" : "#3a222e";
      if (dx <= 4 && dy <= 3 && !(dx === 4 && dy === 3)) {
        if (y <= 4 && dx <= 1 && z >= 6 && z <= 11) {
          return z >= 8 && z <= 9 && dx === 0 ? "#fff2a0" : z >= 7 && z <= 10 ? "#ffb347" : "#ff5a2a";
        }
        if (z === 12 && dx >= 3) return "#ff7242";
        return (x + y + z) % 2 ? "#2d1924" : "#1f1119";
      }
      return null;
    }
    if (z < 18) {
      if (dx > 2 || dy > 2 || (dx === 2 && dy === 2)) return null;
      if (z === 15 && y === 5 && dx === 1) return "#fff2a0";
      return z === 17 ? "#3a1d2b" : "#24131c";
    }
    return z <= 19 && dx === 3 && dy <= 1 ? (z === 19 ? "#ffb347" : "#ff5a2a") : null;
  },
  // Task brute: a broad siege tank with a magma band, raised shoulder plates
  // that square off its silhouette, and horns.
  brute: (x, y, z) => {
    const dx = Math.abs(x - 6), dy = Math.abs(y - 6);
    if (z < 3) return dx >= 1 && dx <= 3 && dy <= 2 ? "#22161c" : null;
    if (z < 11) {
      // Stepped basalt fists with a hot seam just below each wrist.
      if (dx >= 5 && z <= 7 && dy <= 1 && (dx === 5 || (z >= 4 && z <= 6))) {
        if (z === 6 && dx === 6) return "#ff7242";
        return z === 7 ? "#7a4450" : "#492331";
      }
      if (z >= 9 && dx >= 4 && dx <= 5 && dy <= 2) return z === 10 ? "#7a4450" : "#5e333e";
      if (dx > 4 || dy > 3 || (dx === 4 && dy === 3)) return null;
      if (z === 7 || z === 8) return dx === 4 || (y === 3 && dx <= 1) ? "#ff7242" : "#592832";
      return (x + y + z) % 2 ? "#3d1e28" : "#2b141d";
    }
    if (z < 15) {
      if (dx > 2 || dy > 2) return null;
      if (z === 12 && y === 4 && dx === 1) return "#ffb347";
      return "#4f2532";
    }
    return z === 15 && dx === 2 && dy <= 1 ? "#ff7242" : null;
  },
  // Ember spitter: a crouched magma-toad with wide splayed haunches, glowing
  // throat sac, dorsal ember vents and brow-mounted chartreuse eyes.
  spitter: (x, y, z) => {
    const dx = Math.abs(x - 5), dy = y - 5;
    // Planted toad feet (z < 2)
    if (z < 2) {
      if ((dx === 3 || dx === 4) && dy >= 1 && dy <= 3 && !(dx === 4 && dy === 3)) return "#1c1a13";
      if ((dx === 2 || dx === 3) && dy >= -3 && dy <= -1 && z === 0) return "#1c1a13";
      return null;
    }
    // Hunched toad torso, haunches & swollen glowing gullet (z = 2..7)
    if (z < 8) {
      // Wide hind haunches at back (+Y)
      if (z <= 5 && dx === 4 && dy >= 0 && dy <= 3 && !(z === 5 && dy === 3)) {
        return z === 5 ? "#434627" : "#2b2c1a";
      }
      // Rounded glowing throat sac jutting forward (-Y)
      if (dy <= -2 && dy >= -4 && dx <= 2 && z >= 2 && z <= 6) {
        if (dy === -4 && (dx === 2 || z === 2 || z === 6)) return null;
        if (dx === 2 && (z === 2 || z === 6)) return null;
        return dx <= 1 && z >= 3 && z <= 5 ? "#ffd36b" : "#ff9a3d";
      }
      // Sloped olive-basalt back with glowing magma pustules
      const r2 = dx * dx + (dy - 0.6) * (dy - 0.6);
      const limit = z >= 6 ? 10 : z === 5 ? 14 : 16;
      if (r2 > limit) return null;
      if (z === 7 && dx === 1 && (dy === 1 || dy === 3)) return "#ff9a3d"; // dorsal ember vents
      if (z === 6 && dx === 2 && dy === 2) return "#ff9a3d";
      if (z >= 6) return (x + y) % 2 ? "#4a4d2c" : "#3a3d23";
      return (x + y + z) % 2 ? "#353720" : "#262817";
    }
    // Wide crouched toad head, snout & brow-ridge eyes (z = 8..10)
    if (z < 11) {
      if (dy < -3 || dy > 2 || dx > 3) return null;
      if (z === 10) {
        // Twin brow ridges holding glowing chartreuse eyes (no antenna stalks)
        if (dx >= 1 && dx <= 2 && dy >= -2 && dy <= 0) {
          return dx === 2 && dy === -2 ? "#d6ff6b" : "#4a4d2c";
        }
        return null;
      }
      if (z === 9 && dy === -3 && dx === 2) return "#d6ff6b"; // front-facing eyes
      if (dx === 3 && (dy === -3 || dy === 2)) return null;
      if (z === 8 && dy === -3 && dx <= 1) return "#ff9a3d"; // fiery maw slit
      return z === 9 ? "#46492a" : "#33351f";
    }
    return null;
  },
  // Cave crawler: a low dark-chitin subterranean arachnid on splayed jointed
  // legs, with pincer mandibles, mint compound eyes, glowing dorsal seams and a barbed tail.
  crawler: (x, y, z) => {
    const dx = Math.abs(x - 6);
    const legRow = y === 3 || y === 4 || y === 7 || y === 10 || y === 11;
    // Jointed splayed legs (dx = 4..6, z = 0..2)
    if (z < 3 && legRow && dx >= 4) {
      if (dx === 4 && z === 2) return "#3d4a58";
      if (dx === 5 && (z === 1 || z === 2)) return z === 2 ? "#4f6072" : "#222a34";
      if (dx === 6 && z <= 1) return z === 0 ? "#181e26" : "#2a3440";
      return null;
    }
    // Segmented dark-slate carapace with glowing bioluminescent dorsal ribs
    if (z >= 2 && z <= 5 && y >= 3 && y <= 11 && dx <= 3) {
      if (z === 5 && (dx >= 3 || y === 3 || y === 11)) return null;
      if (z === 2 && dx === 3 && (y === 3 || y === 11)) return null;
      if (z === 5 && dx === 0 && (y === 5 || y === 7 || y === 9)) return "#7dffb0";
      if (z === 5 && dx === 1 && (y === 5 || y === 7 || y === 9)) return "#4fd88a";
      if (z === 4 && dx === 3 && (y === 5 || y === 8)) return "#4fd88a"; // flank glow vents
      if (z === 5) return y % 2 ? "#3d4a58" : "#2e3946";
      return (x + y + z) % 2 ? "#252e39" : "#1c232d";
    }
    // Head carapace, glowing eyes & forward pincer mandibles (y = 0..2)
    if (y <= 2 && z >= 2 && z <= 4 && dx <= 2) {
      if (y === 0) {
        if (dx === 2 && z === 2) return "#7dffb0"; // curved glowing pincer tips
        if (dx === 1 && z === 4) return "#7dffb0"; // bright compound eyes
        return null;
      }
      if (y === 1 && dx === 2 && z === 2) return "#4f6072"; // pincer base
      if (y === 1 && z === 4 && dx >= 1) return "#7dffb0";
      return z === 4 ? "#3a4756" : "#222a34";
    }
    // Curved segmented stinger tail (y = 12..13)
    if (y >= 12 && y <= 13 && dx <= 1 && z >= 3 && z <= 5) {
      if (y === 12 && z <= 4) return z === 4 ? "#3a4756" : "#222a34";
      if (y === 13 && dx === 0 && z >= 4) return z === 5 ? "#7dffb0" : "#4fd88a";
    }
    return null;
  },
  // Snow lurker: a heavy white-furred brawler facing −Y, shaggy shoulders,
  // long icy claws and pale blue eyes under a frosted brow.
  lurker: (x, y, z) => {
    const dx = Math.abs(x - 5), dy = y - 4;
    const fur = (x + y + z) % 2 ? "#e8f0f8" : "#d2dde8";
    const shade = "#a9b8c8";
    // Legs: thick and short.
    if (z < 4) return dx >= 1 && dx <= 2 && dy >= -1 && dy <= 1 ? (z === 0 ? shade : fur) : null;
    // Long arms with icy claws reaching below the hips.
    if (dx >= 4) {
      if (dx > 4 || dy < -1 || dy > 0 || z < 3 || z > 9) return null;
      if (z <= 4) return dy === -1 ? "#7fe9ff" : "#a8d7ff";
      return fur;
    }
    // Broad body with a shaggy hump (z 4..9).
    if (z <= 9) {
      if (dx > 3 || Math.abs(dy) > 2 || (dx === 3 && Math.abs(dy) === 2)) return null;
      if (z === 9 && dy === -2) return null;
      if (dy === -2 && z >= 5 && z <= 7 && dx <= 1) return "#a8d7ff"; // frost on the chest
      return z >= 8 && dy >= 1 ? "#f4f8fc" : fur;
    }
    // Head set low and forward, frosted brow, glowing eyes.
    if (dx > 2 || dy < -2 || dy > 1) return null;
    if (z === 10 && dy === -2) return dx === 1 ? "#7fe9ff" : dx === 0 ? "#5a6878" : shade;
    if (z === 11 && dy === -2) return dx === 1 ? "#7fe9ff" : "#c2d0de";
    if (z === 12) return dx <= 1 && dy >= -1 ? "#f4f8fc" : null;
    return fur;
  },
  // Forge husk: an empty suit of dwarf plate facing −Y, slab shoulders and a
  // grated chest with the last of a furnace behind it, a hammer for one fist.
  husk: (x, y, z) => {
    const dx = Math.abs(x - 6), dy = y - 5;
    const iron = (x + y + z) % 3 ? "#6b6a75" : "#5b5a65";
    const dark = "#33323a", bronze = "#a8783e";
    if (z < 5) {
      if (dx < 1 || dx > 3 || dy < -1 || dy > 1) return null;
      return z === 0 ? dark : z === 4 ? bronze : iron;
    }
    // Arms from the slab shoulders: the west one ends in a hammer head.
    if (dx >= 4) {
      if (z >= 10 && z <= 13 && Math.abs(dy) <= 2) return z === 13 ? bronze : dx === 6 ? dark : iron;
      if (x < 6 && z >= 3 && z <= 6 && dx >= 4 && dy >= -4 && dy <= 1) return dy === -4 ? "#8f8e9a" : z === 6 ? bronze : dark;
      return dx <= 5 && z >= 4 && z <= 9 && dy >= -1 && dy <= 1 ? (z === 4 ? bronze : iron) : null;
    }
    // Barrel chest with a glowing grate.
    if (z <= 12) {
      if (Math.abs(dy) > 3 || (dx === 3 && Math.abs(dy) === 3)) return null;
      if (dy === -3 && z >= 7 && z <= 10 && dx <= 2) return dx % 2 ? dark : z === 8 ? "#ff9a3d" : "#ff6a2a";
      return z === 5 || z === 12 ? bronze : iron;
    }
    // Low bucket helm with one slit.
    if (dx > 2 || Math.abs(dy) > 2) return null;
    if (z === 14 && dy === -2) return dx <= 1 ? "#ff9a3d" : dark;
    return z === 15 ? (dx <= 1 && Math.abs(dy) <= 1 ? bronze : null) : iron;
  },
  // Ember thief: a hunched ash-grey sneak facing −Y, a glowing sack of stolen
  // embers slung on its back (+Y) and ember eyes.
  thief: (x, y, z) => {
    const dx = Math.abs(x - 4), dy = y - 3;
    const ash = (x + y + z) % 2 ? "#3a3236" : "#2e272b";
    // The sack (y 5..8, z 3..9): a lumpy bag, bright where the embers show through.
    if (dy >= 2 && dy <= 5 && z >= 3 && z <= 9) {
      const r = Math.abs(dy - 3.5) + dx * 0.9 + Math.abs(z - 6) * 0.6;
      if (r > 3.6) return null;
      // Cinch the sack and leave strips of scorched leather over the coals.
      if (z === 9) return dx === 0 ? "#a47b49" : null;
      if (z === 8) return "#5a3824";
      if (dx === 1 && dy >= 3) return z === 5 ? "#d49b4b" : "#693e29";
      return (x + z) % 3 === 0 ? "#ffd36b" : r < 2.4 ? "#ffb347" : "#ff6a2a";
    }
    // Legs, bent and quick.
    if (z < 3) return dx === 1 && dy >= -1 && dy <= 0 ? (z === 0 ? "#1e191c" : ash) : null;
    // Arms reaching forward low.
    if (dx === 3) return z >= 4 && z <= 7 && dy >= -2 && dy <= 0 ? (z === 4 && dy === -2 ? "#ff8a3d" : ash) : null;
    // Hunched body leaning forward (z 3..8).
    if (z <= 8) return dx <= 2 && dy >= -2 + (z > 6 ? 1 : 0) && dy <= 1 && !(dx === 2 && dy === 1) ? ash : null;
    // Hooded head, forward of the body (z 9..11), with ember eyes.
    if (dx > 1 || dy < -2 || dy > 0) return null;
    if (z === 10 && dy === -2) return dx === 1 ? "#ffd36b" : "#1e191c";
    return z === 11 && dy === -2 ? null : "#2a2327";
  },
  // Bone dancer: a lanky skeleton facing −Y, bone over dark gaps so the ribs
  // read, pale green eyes in a dark skull.
  skeleton: (x, y, z) => {
    const dx = Math.abs(x - 4), dy = y - 3;
    const bone = (x + z) % 2 ? "#e8e0c8" : "#d6cdb2", shade = "#a89f86";
    // Legs: thin shins and thighs, with a foot pointing forward.
    if (z < 5) {
      if (dx !== 1 || Math.abs(dy) > (z === 0 ? 1 : 0)) return null;
      if (z === 0) return dy <= 0 ? shade : null;
      return z === 2 ? "#f2ecd8" : bone;
    }
    // Pelvis.
    if (z === 5) return dx <= 2 && Math.abs(dy) <= 1 && !(dx === 0 && dy === -1) ? shade : null;
    // Arms hang from the shoulders: humerus, a knobbly elbow, claw tips.
    if (dx === 3) {
      if (z < 6 || z > 10 || dy !== 0) return null;
      if (z === 6) return "#f2ecd8";
      return z === 8 ? shade : bone;
    }
    // Ribcage and spine (z 6..10): ribs on alternate rows, the spine behind.
    if (z <= 10) {
      if (dx === 0 && dy === 1) return shade;
      // A pale soul-flame inside the ribs, seen between them.
      if (z >= 6 && z <= 9 && dx <= 1 && dy === 0) return z === 8 && dx === 0 ? "#b8ffe0" : "#7dffc0";
      if (z === 10) return dx <= 2 && Math.abs(dy) <= 1 ? bone : null;
      if (z % 2 === 0 && dx <= 2 && Math.abs(dy) <= 1 && !(dx === 2 && dy === 1)) return dy === -1 ? "#f2ecd8" : bone;
      return null;
    }
    // Skull (z 11..14) with dark sockets and pale eyes, a jaw at the bottom.
    if (dx > 2 || Math.abs(dy) > 1) return null;
    if (z === 11) return dx <= 1 && dy <= 0 ? shade : null;
    if (z === 12 && dy === -1) return dx === 1 ? "#b8ffe0" : dx === 0 ? "#2a2620" : bone;
    if (z === 13 && dy === -1 && dx === 1) return "#7dffc0";
    if (z === 14) return dx <= 1 ? bone : null;
    return bone;
  },
  // Hollow shaman: a hunched hooded cultist with a pointed cowl, glowing rune stole
  // and a crooked lantern staff.
  shaman: (x, y, z) => {
    const dx = Math.abs(x - 4), dy = y - 4;
    const ady = Math.abs(dy);
    // Crooked lantern staff on right side (x = 7..8, part 5)
    if (x === 8 && y === 3) {
      if (z >= 1 && z <= 14) return z === 14 ? "#735a40" : "#4f3d2b";
      return null;
    }
    if (x === 7 && y === 2 && z >= 12 && z <= 15) {
      if (z === 15) return "#735a40"; // hook arm
      if (z === 13 || z === 14) return "#ffcf6b"; // hanging lantern glow
      if (z === 12) return "#3d3026"; // lantern base
    }
    // Draped sleeves (dx === 3, z = 5..9)
    if (dx === 3 && z >= 5 && z <= 9 && dy >= -2 && dy <= 1) {
      if (z === 5 && dy === -2) return "#8e6bd1"; // glowing cuff rune
      return z >= 8 ? "#3a2c4c" : "#281e36";
    }
    // Layered robe & rune stole (z = 0..9)
    if (z < 10) {
      if (dx > 2 || ady > 2 || (dx === 2 && ady === 2)) return null;
      if (z < 2) return "#1e162a";
      if (z === 2) return "#8e6bd1"; // glowing hem band
      if (y === 2 && dx === 0 && z >= 4 && z <= 8) return z === 6 || z === 7 ? "#c9a6ff" : "#8e6bd1";
      if (z === 9 && (dy >= 1 || dx === 2)) return "#4a3961"; // mantle shoulder trim
      return (x + y + z) % 2 ? "#362848" : "#2a1f3b";
    }
    // Overhanging pointed hood & shadow face with glowing violet eyes (z = 10..15)
    if (z < 15) {
      if (z === 13 && y === 1 && dx <= 1) return "#4a3961"; // overhanging hood brow
      if (z === 14 && dx <= 1 && dy >= 0 && dy <= 2) return "#3a2c4c"; // sweeping hood crown
      if (z <= 13 && dx <= 2 && ady <= 2 && !(dx === 2 && ady === 2)) {
        if (y === 2 && dx <= 1 && z >= 11 && z <= 12) return z === 12 && dx === 1 ? "#c9a6ff" : "#110b19";
        return z === 13 ? "#4a3961" : "#362848";
      }
      return null;
    }
    // Trailing pointed hood tip at back (+Y)
    return z === 15 && dx === 0 && dy >= 1 && dy <= 2 ? "#4a3961" : null;
  },
};

/** Glowing colours (with emissive strength) for a foe's rig; the cave variant's crystal tints included. */
export function foeGlow(kind: FoeKind, cave = false, breed?: FoeBreed): Record<string, number> {
  const glow = FOE_GLOW[kind];
  if (breed) return Object.fromEntries(Object.entries(glow).map(([hex, emit]) => [breedTint(hex, true, FOE_BREEDS[breed]), emit]));
  if (!cave || BONE_WHITE.has(kind)) return glow;
  const out: Record<string, number> = {};
  // Softer than the surface glow: the cave is dark enough that full strength blooms to white.
  for (const [hex, emit] of Object.entries(glow)) out[caveTint(hex, true)] = emit * 0.7;
  return out;
}

/**
 * The cavern breed: hides shift toward cool deep slate while keeping dark-to-light
 * contrast intact, and every glow turns to crystal cyan.
 */
function caveTint(hex: string, glowing: boolean): string {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  if (glowing) {
    const bright = Math.max(r, g, b) / 255;
    return lerpHex("#2b86b0", "#7fe9ff", bright * bright);
  }
  const lum = (r * 0.3 + g * 0.59 + b * 0.11) / 255;
  const target = lerpHex("#1e2736", "#8ea1b8", Math.min(1, lum * 1.45));
  return lerpHex(hex, target, 0.58);
}

function breedTint(hex: string, glowing: boolean, look: FoeBreedLook): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255;
  if (glowing) return lerpHex(look.glow, "#fff6dc", Math.max(0, lum - 0.6) * 0.8);
  // Keep the model's light and dark so its shape still reads.
  return lerpHex(hex, lerpHex("#0c0a0e", look.hide, Math.min(1.5, 0.55 + lum * 1.6)), look.mix);
}

/** Kinds that keep their own colours underground (bone stays bone). */
const BONE_WHITE: ReadonlySet<FoeKind> = new Set(["skeleton"]);

const foeCache = new Map<string, Model>();

const HUSK_PLATE = ["#6b6a75", "#5b5a65", "#33323a", "#a8783e", "#8f8e9a"];
/** The husk is an empty suit of plate; nothing else that hunts you wears metal. */
export function foeShine(kind: FoeKind, cave = false, breed?: FoeBreed): Shine | undefined {
  if (kind !== "husk") return undefined;
  return Object.fromEntries(HUSK_PLATE.map(hex => [breed ? breedTint(hex, false, FOE_BREEDS[breed]) : cave ? caveTint(hex, false) : hex, "metal"]));
}

export function foeModel(kind: FoeKind, cave = false, breed?: FoeBreed): Model {
  if (BONE_WHITE.has(kind) || breed) cave = false;
  const key = breed ? `${kind}:${breed}` : cave ? `${kind}:cave` : kind;
  const hit = foeCache.get(key);
  if (hit) return hit;
  const [w, d, h] = FOE_SIZE[kind];
  const voxel = FOE_VOXELS[kind];
  const glow = FOE_GLOW[kind];
  const m = makeModel(w, d, h, breed
    ? (x, y, z) => {
      const c = voxel(x, y, z);
      return c && breedTint(c, c in glow, FOE_BREEDS[breed]);
    }
    : cave
    ? (x, y, z) => {
      const c = voxel(x, y, z);
      return c && caveTint(c, c in glow);
    }
    : voxel, { emissive: new Set(Object.keys(foeGlow(kind, cave, breed))) });
  foeCache.set(key, m);
  return m;
}

let cachedPenguin: Model | null = null;

/**
 * Friendly campfire penguin (9×9×13), facing -Y.
 * Waddles in to cozy up by the hearth and sometimes leaves carrying a glowing ember.
 */
export function penguinModel(): Model {
  if (cachedPenguin) return cachedPenguin;
  cachedPenguin = makeModel(9, 9, 13, (x, y, z) => {
    const dx = x - 4, dy = y - 4;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Webbed orange feet
    if (z < 2) {
      if ((x === 2 || x === 3 || x === 5 || x === 6) && y >= 2 && y <= 5) {
        return z === 0 ? "#e07020" : "#ff9436";
      }
      return null;
    }

    // Side flippers (classified separately in the penguin rig)
    if (adx === 3 && y >= 3 && y <= 5 && z >= 3 && z <= 7) {
      return z <= 4 ? "#2c3852" : "#1c2436";
    }

    // Little tail stub at back (+Y)
    if (x === 4 && y === 7 && z >= 2 && z <= 3) return "#1c2436";

    // Plump oval torso with crisp white belly on front (-Y)
    if (z < 9) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (y <= 3 && adx <= 1) return z === 2 ? "#d7e2ec" : "#f0f5fa";
      if (y === 2 && adx === 2 && z >= 3 && z <= 7) return "#dce6f0";
      return (x + y + z) % 2 ? "#253047" : "#1a2233";
    }

    // Orange beak sticking forward at -Y
    if (x === 4 && y <= 1 && z === 10) return y === 0 ? "#ffb347" : "#ff8c32";

    // Rounded head + bright eyes + white cheeks
    if (z <= 11) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 11 && y === 2 && adx === 1) return "#0b0f18"; // eyes
      if (z === 10 && y === 2 && adx <= 1) return "#eef4fa"; // bright face/cheeks
      if (z === 10 && y === 3 && adx === 2) return "#dde7f0";
      return (x + z) % 2 ? "#242e44" : "#1a2233";
    }

    // Crown top
    if (z === 12 && adx <= 1 && ady <= 1) return "#242e44";
    return null;
  });
  return cachedPenguin;
}

let cachedRanges: Mesh3D[] | null = null;

/**
 * Distant alpine ranges (Alaska Range look): three archetypes sharing one
 * ridgeline footprint (~700 wide along local X) so the horizon never reads as
 * triplets — a broad snow dome massif, a snowfield bristling with dark rock
 * needles, and a serrated knife-edge ridge. Every variant overlaps its peaks
 * and stitches them with high snowy saddles so it reads as one continuous
 * range, over a dark forested foothill mass.
 *
 * Snow vs rock is picked per face by slope (`top`/`topAt`): gentle faces carry
 * the snowfields, steep faces and ribs show the dark rock underneath.
 * (Poly budget assumes the GPU path; the auto-LOD still covers software.)
 */
export function getMountainRanges(): Mesh3D[] {
  if (cachedRanges) return cachedRanges;
  const SNOW = "#dfe8f2";
  const ROCK = "#1f2733";
  const SLATE = "#283242";
  /** Snow on anything gentler than `topAt`, dark rock on the steep cliffs. */
  const alpine = (topAt: number, cliff = SLATE): FaceStyle => ({ c: cliff, top: SNOW, topAt, vary: 0.05 });
  const rock: FaceStyle = { c: ROCK, top: SLATE, topAt: 0.52, vary: 0.08 };
  const forest: FaceStyle = { c: "#1a241e", top: "#26362b", topAt: 0.42, vary: 0.08 };
  type R = (a: number, b: number) => number;

  /**
   * Pin base vertices to z = 0 and scale local X/Y around (cx, cy).
   * Because every column is rooted at z0 = 0 and its bottom ring is snapped
   * to z = 0, no face can ever terminate in mid-air above the base.
   */
  const groundDeform = (cx: number, cy: number, sx: number, sy: number, pinZ = 22) => (v: [number, number, number]): void => {
    v[0] = cx + (v[0] - cx) * sx;
    v[1] = cy + (v[1] - cy) * sy;
    if (v[2] < pinZ) v[2] = 0;
  };

  /**
   * Dark forested foothill mass hugging the base of the range (front, core,
   * and back) so the snow slopes rise directly out of the timberline with no
   * gap in profile or 3/4 views.
   */
  const foothills = (lp: LowPoly, r: R): void => {
    for (let i = 0; i < 9; i++) {
      const x = -315 + i * 78 + r(-12, 12);
      const rf = r(62, 76), rb = r(62, 76);
      lp.column(x, r(-48, -36), 0, rf, rf * 0.18, r(36, 50), 6, forest, {
        jitter: 0.22,
        lean: [r(-10, 10), r(-6, 4)],
        deform: groundDeform(x, -42, 1.15, 0.72, 10),
      });
      lp.column(x + 36, r(36, 48), 0, rb, rb * 0.18, r(36, 50), 6, forest, {
        jitter: 0.22,
        lean: [r(-10, 10), r(-4, 6)],
        deform: groundDeform(x + 36, 42, 1.15, 0.72, 10),
      });
    }
  };

  /**
   * High snowy saddle connecting two summits: a ground-rooted ridge frustum
   * stretched along X so its snowfields sweep continuously from the ridge
   * crest all the way down into the foothills (no overhanging blob equator).
   */
  const saddle = (lp: LowPoly, r: R, x0: number, x1: number, y: number, crest: number, steep = 0.28): void => {
    const xm = (x0 + x1) * 0.5;
    const span = Math.abs(x1 - x0);
    const rad = r(88, 102);
    lp.column(xm, y, 0, rad, rad * 0.12, crest, 6, alpine(steep), {
      jitter: 0.16,
      lean: [r(-12, 12), r(-6, 6)],
      deform: groundDeform(xm, y, (span * 0.72) / rad, 0.78, 24),
    });
  };

  /**
   * One alpine summit: a broad ground-rooted cone (snow on its sweeping
   * flanks, exposed rock on its steeper headwall) plus full-height dark rock
   * buttresses/ribs rooted at z = 0 that break through the upper snow faces.
   */
  const peak = (lp: LowPoly, r: R, x: number, y: number, h: number, ribs: number, steep = 0.34, ySquash = 0.64): void => {
    const lean: [number, number] = [r(-22, 22), r(-12, 12)];
    const r0 = h * r(0.68, 0.8);
    const deform = groundDeform(x, y, 1, ySquash, 26);
    lp.column(x, y, 0, r0, 0, h, 7, alpine(steep), { jitter: 0.18, lean, deform });
    // Broad glacial apron shoulder rooted at z = 0 to flare the lower snowfields.
    const sx = x + r(-24, 24), sy = y + r(-10, 10);
    lp.column(sx, sy, 0, r0 * r(0.75, 0.88), 0, h * r(0.58, 0.68), 6, alpine(0.26), {
      jitter: 0.18,
      lean: [lean[0] * 0.7 + r(-14, 14), lean[1] * 0.5],
      deform: groundDeform(sx, sy, 1.08, ySquash, 22),
    });
    for (let k = 0; k < ribs; k++) {
      // Ribs face ±Y (toward the viewer on the horizon ring) and are rooted at
      // z = 0 inside the base, emerging proud of the upper snow slope as dark
      // angular rock buttresses.
      const a = (k % 2 ? Math.PI / 2 : -Math.PI / 2) + r(-0.75, 0.75);
      const ft = r(0.72, 0.88);
      const cb = r0 * 0.48;
      const ct = r0 * (1 - ft) * 1.12;
      const bx = x + Math.cos(a) * cb, by = y + Math.sin(a) * cb;
      const tx = x + lean[0] * ft + Math.cos(a) * ct, ty = y + lean[1] * ft + Math.sin(a) * ct;
      lp.column(bx, by, 0, r(20, 28), 0, h * ft, 4, rock, {
        jitter: 0.2,
        lean: [tx - bx, ty - by],
        deform,
      });
    }
  };

  // Variant 0 — Broad snow dome massif (Denali-like): one dominant snow
  // summit flanked by overlapping sub-peaks and high glacial saddles.
  const dome = (): Mesh3D => {
    const rand = mulberry32(6101);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    const peaks: [number, number, number][] = [
      [-260, -4, 162],
      [-145, 10, 206],
      [-15, -6, 254],
      [115, 8, 216],
      [250, -4, 168],
    ];
    for (let i = 0; i < peaks.length - 1; i++) {
      const [xa, ya, ha] = peaks[i];
      const [xb, yb, hb] = peaks[i + 1];
      saddle(lp, r, xa, xb, (ya + yb) * 0.5, Math.min(ha, hb) * r(0.76, 0.84), 0.26);
    }
    for (const [x, y, h] of peaks) peak(lp, r, x, y, h, h > 200 ? 4 : 3, 0.34);
    // Back-row shoulders offset in X and +Y so the massif layers in depth.
    const back: [number, number, number][] = [
      [-205, 24, 182],
      [-78, 26, 224],
      [58, 24, 232],
      [188, 20, 188],
    ];
    for (const [x, y, h] of back) peak(lp, r, x, y, h, 2, 0.33);
    return lp.build();
  };

  // Variant 1 — Glaciated massif with craggy granite spires/horns (Moose's
  // Tooth / Ruth Gorge): a continuous snow-covered range out of which steep,
  // snow-streaked dark rock horns and needles rise — every spire rooted at z=0.
  const needles = (): Mesh3D => {
    const rand = mulberry32(6102);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    // Continuous snow massif backbone carrying the horns.
    const shelf: [number, number, number][] = [
      [-250, -4, 152],
      [-120, 8, 178],
      [10, -6, 192],
      [135, 8, 176],
      [255, -4, 148],
    ];
    for (let i = 0; i < shelf.length - 1; i++) {
      const [xa, ya, ha] = shelf[i];
      const [xb, yb, hb] = shelf[i + 1];
      saddle(lp, r, xa, xb, (ya + yb) * 0.5, Math.min(ha, hb) * r(0.8, 0.88), 0.25);
    }
    for (const [x, y, h] of shelf) peak(lp, r, x, y, h, 2, 0.3);

    // 7 tall angular horns/spires rooted at z = 0, leaning asymmetrically so
    // their windward faces carry steep snowfields and their leeward faces are
    // sheer dark granite cliffs.
    const n = 7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = -245 + t * 490 + r(-14, 14);
      const y = r(-16, 14);
      const h = 198 + 56 * Math.sin(t * Math.PI) + (i % 2 ? r(-18, -4) : r(6, 22));
      const rb = h * r(0.36, 0.44);
      const leanX = (i % 2 ? 1 : -1) * r(18, 30) - (t - 0.5) * 22;
      const leanY = (i % 2 ? 1 : -1) * r(14, 22);
      const deform = groundDeform(x, y, 1, 0.72, 24);
      // Main horn: 5-sided pyramid with snow on the gentler windward flank,
      // dark rock on the steep leeward cliff faces.
      lp.column(x, y, 0, rb, 0, h, 5, alpine(0.28, ROCK), {
        jitter: 0.22,
        lean: [leanX, leanY],
        deform,
      });
      // Adjacent dark rock gendarme / buttress blade fused to the horn, also rooted at z = 0.
      const s2 = i % 2 ? 1 : -1;
      lp.column(x + s2 * rb * 0.35, y - leanY * 0.35, 0, rb * 0.58, 0, h * r(0.76, 0.88), 4, rock, {
        jitter: 0.2,
        lean: [leanX + s2 * 14, -leanY * 0.5],
        deform,
      });
    }
    return lp.build();
  };

  // Variant 2 — Serrated knife-edge ridge: a long, continuous, jagged alpine
  // arête of overlapping ground-rooted triangular summits and dark rock ribs.
  const ridge = (): Mesh3D => {
    const rand = mulberry32(6103);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    // High continuous knife-edge spine spanning the full range.
    const spine: [number, number, number][] = [
      [-270, -6, 164],
      [-155, 8, 196],
      [-35, -8, 224],
      [90, 10, 212],
      [205, -6, 188],
      [275, 4, 156],
    ];
    for (let i = 0; i < spine.length - 1; i++) {
      const [xa, ya, ha] = spine[i];
      const [xb, yb, hb] = spine[i + 1];
      saddle(lp, r, xa, xb, (ya + yb) * 0.5, Math.min(ha, hb) * r(0.8, 0.88), 0.28);
    }
    for (const [x, y, h] of spine) peak(lp, r, x, y, h, 2, 0.36, 0.58);
    // Serrated gendarmes / ridge teeth along the crest — every tooth is rooted
    // at z = 0 and compressed in Y so it forms a sharp sawtooth ridge line
    // with snow on one face and dark rock on the steep cleaved face.
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = -255 + t * 510 + r(-10, 10);
      const y = r(-14, 14);
      const h = 168 + 46 * Math.sin(t * Math.PI) + ((i * 29) % 28) - 10;
      const r0 = h * r(0.48, 0.58);
      const side = i % 2 ? 1 : -1;
      lp.column(x, y, 0, r0, 0, h, 5, alpine(0.34, ROCK), {
        jitter: 0.2,
        lean: [side * r(16, 26), -side * r(10, 16)],
        deform: groundDeform(x, y, 1, 0.56, 24),
      });
    }
    return lp.build();
  };

  cachedRanges = [dome(), needles(), ridge()];
  return cachedRanges;
}

/** Firewood for pickups and camp stacks. Both cut faces share the bark rim. */
export function buildLogMesh(): Mesh3D {
  const lp = new LowPoly(mulberry32(318), true);
  type Point = [number, number, number];
  const center: Point = [0, 0, 2];
  const bark = ["#754122", "#925630", "#69381e", "#824823", "#61371f", "#794426", "#995f34", "#6d381d"];
  const ring = (x: number, radius: number, z: number) => bark.map((_, i): Point => {
    const angle = (i + 0.5) * Math.PI / 4;
    return [x, Math.cos(angle) * radius, z + Math.sin(angle) * radius];
  });
  const ends = [-1, 1].map(side => {
    const x = side * 4.9;
    const r = side < 0 ? 2.2 : 1.95;
    const z = r * Math.cos(Math.PI / 8);
    const outer = ring(x, r, z);
    const cut = ring(x, r * 0.81, z);
    const heart = ring(x, r * 0.46, z + 0.1);
    for (let i = 0; i < bark.length; i++) {
      const j = (i + 1) % bark.length;
      for (const [a, b, c] of [[outer, cut, "#59321e"], [cut, heart, "#efbc77"]] as const) {
        lp.tri(a[i], a[j], b[j], { c }, center);
        lp.tri(a[i], b[j], b[i], { c }, center);
      }
      lp.tri(heart[i], heart[j], [x, 0, z], { c: "#c57c40" }, center);
    }
    return outer;
  });
  for (let i = 0; i < bark.length; i++) {
    const j = (i + 1) % bark.length;
    const style = { c: bark[i], vary: 0 };
    lp.tri(ends[0][i], ends[1][i], ends[1][j], style, center);
    lp.tri(ends[0][i], ends[1][j], ends[0][j], style, center);
  }
  // A snapped branch breaks the straight silhouette.
  lp.seg([-1.6, -0.8, 3], [-2.2, -1.65, 4.45], 0.82, 0.55, 5, { c: "#63351e", top: "#e1a664", topAt: 0.65 });
  return lp.build();
}

/** Campfire stone ring & stacked kindling. */
export function buildFirePitMesh(lit: boolean): Mesh3D {
  const rand = mulberry32(409);
  const lp = new LowPoly(rand, true);
  // 8 stones in a circle, raised slightly so tops stay proud of uneven camp ground.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    lp.blob(Math.cos(a) * 10, Math.sin(a) * 10, 2.1, 4.5, 4.1, 2.9 + (i % 3) * 0.35, { c: i % 2 ? "#6e737b" : "#555a63", top: "#999995", topAt: 0.65 }, 1, 0.13);
  }
  // Ash bed
  lp.column(0, 0, 0, 9.5, 8.5, 1.5, 7, { c: lit ? "#4a2a1c" : "#2c2e33" });
  // A teepee of logs: each rests on the ash bed inside the stones and leans in,
  // so the tips meet under the flame core instead of poking out the far side.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const c = Math.cos(a), s = Math.sin(a);
    lp.seg([c * 6.8, s * 6.8, 1.3], [c * 1, s * 1, 6.2], 1.5, 1.1, 5, { c: lit ? (i % 2 ? "#7a4022" : "#8a4b26") : "#5c4028" });
  }
  // Keep the coal bed in place when the last flame dies.
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5 + 0.8;
    const r = i % 2 ? 5.2 : 3.7;
    lp.blob(Math.cos(angle) * r, Math.sin(angle) * r, 1.6, 1.9, 1.5, 1.1,
      { c: lit ? (i % 3 ? "#d94a1d" : "#ffac3c") : "#575254" }, 0);
  }
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

export const TENT_SIZE = { w: 16, d: 19, h: 21 } as const;

function addTentFrame(lp: LowPoly): void {
  const { w, d, h } = TENT_SIZE;
  const wood = { c: "#754324" };
  const rope = { c: "#e9c48a" };
  lp.seg([0, -d - 2, h], [0, d + 2, h], 1.1, 1.1, 6, wood);
  for (const end of [-1, 1]) {
    lp.seg([0, end * (d - 1), h], [0, end * (d + 0.6), h], 1.4, 1.4, 6, rope);
    for (const side of [-1, 1]) {
      const x = side * w, y = end * d;
      lp.seg([0, y - end, h], [x, y, 0], 0.72, 0.9, 4, wood);
      lp.column(x, y, -1, 1, 0.9, 5, 5, wood);
      lp.column(x, y, 1.6, 1.15, 1.15, 1.2, 5, rope);
    }
  }
}

/** Rigid parts drawn alongside the moving cloth in camp. */
export function buildTentFrame(): Mesh3D {
  const lp = new LowPoly(mulberry32(912), true);
  addTentFrame(lp);
  return lp.build();
}

/** Camp A-frame tent beside the fire, warm gold/ochre canvas like the original game. */
export function buildTentMesh(accent = "#d49b4b"): Mesh3D {
  const rand = mulberry32(911);
  const lp = new LowPoly(rand, true);
  const { w, d, h } = TENT_SIZE;
  const canvas = { c: accent, top: lerpHex(accent, "#fff2a0", 0.12), topAt: 0.6, vary: 0.05 };
  const dark = { c: "#2b1d14", vary: 0.04 };
  const trim = { c: "#7a4e28", vary: 0.04 };

  // Left & right pitched roof slopes
  const fl: [number, number, number] = [-w, -d, 0];
  const fr: [number, number, number] = [w, -d, 0];
  const bl: [number, number, number] = [-w, d, 0];
  const br: [number, number, number] = [w, d, 0];
  const tf: [number, number, number] = [0, -d + 1, h];
  const tb: [number, number, number] = [0, d - 1, h];

  lp.tri(fl, bl, tb, canvas, [0, 0, 6]);
  lp.tri(fl, tb, tf, canvas, [0, 0, 6]);
  lp.tri(fr, tf, tb, canvas, [0, 0, 6]);
  lp.tri(fr, tb, br, canvas, [0, 0, 6]);
  // Back gable
  lp.tri(bl, br, tb, trim, [0, 0, 6]);
  // Front door opening (dark interior + flaps)
  const left: [number, number, number] = [-7, -d, 0];
  const right: [number, number, number] = [7, -d, 0];
  lp.tri(fl, left, tf, canvas, [0, 0, 6]);
  lp.tri(left, right, tf, dark, [0, 0, 6]);
  lp.tri(right, fr, tf, canvas, [0, 0, 6]);
  for (const edge of [left, right]) lp.seg(edge, tf, 0.65, 0.45, 4, trim);
  addTentFrame(lp);
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

/**
 * Arched wooden river bridge mesh (matching screenshot 2):
 * Thick 3D timber deck planks with side faces, curved side beams,
 * vertical railing posts, and two smooth curved handrails.
 */
export function buildBridgeMesh(halfW = 16, halfLen = 40, archH = 10): Mesh3D {
  const rand = mulberry32(707);
  const lp = new LowPoly(rand, true);
  const plankLight = { c: "#8f5e32", top: "#a67140", topAt: 0.5, vary: 0.04 };
  const plankDark = { c: "#784c26", top: "#8f5e32", topAt: 0.5, vary: 0.04 };
  const beamStyle = { c: "#5e3a1c", top: "#784c26", topAt: 0.5, vary: 0.03 };
  const railStyle = { c: "#9c6838", top: "#b87f4a", topAt: 0.5, vary: 0.04 };

  const archZ = (y: number) => {
    const u = y / halfLen;
    return 1.8 + Math.max(0, 1 - u * u) * archH;
  };

  // Helper: 3D oriented box between y0 and y1 following the arch curve
  // `ends` skips the end faces a continuous run hides (bit 1 = y0 end, bit 2 = y1 end):
  // the stringers and rails are runs of segments, and their inner ends are never seen.
  const spanBox = (x0: number, x1: number, y0: number, y1: number, zOff0: number, zOff1: number, h: number, style: { c: string; top?: string; topAt?: number; vary?: number }, ends = 3) => {
    const z0 = archZ(y0) + zOff0;
    const z1 = archZ(y1) + zOff1;
    const inside: [number, number, number] = [(x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5 + h * 0.5];
    const b00: [number, number, number] = [x0, y0, z0];
    const b10: [number, number, number] = [x1, y0, z0];
    const b11: [number, number, number] = [x1, y1, z1];
    const b01: [number, number, number] = [x0, y1, z1];
    const t00: [number, number, number] = [x0, y0, z0 + h];
    const t10: [number, number, number] = [x1, y0, z0 + h];
    const t11: [number, number, number] = [x1, y1, z1 + h];
    const t01: [number, number, number] = [x0, y1, z1 + h];
    // Top
    lp.tri(t00, t10, t11, style, inside);
    lp.tri(t00, t11, t01, style, inside);
    // Left & right sides
    lp.tri(b00, b01, t01, style, inside);
    lp.tri(b00, t01, t00, style, inside);
    lp.tri(b10, t10, t11, style, inside);
    lp.tri(b10, t11, b11, style, inside);
    // Front & back ends
    if (ends & 1) {
      lp.tri(b00, t00, t10, style, inside);
      lp.tri(b00, t10, b10, style, inside);
    }
    if (ends & 2) {
      lp.tri(b01, b11, t11, style, inside);
      lp.tri(b01, t11, t01, style, inside);
    }
  };

  // 1. Two continuous curved stringer beams underneath the deck
  const segs = 8;
  const segLen = (halfLen * 2) / segs;
  const runEnds = (s: number) => (s === 0 ? 1 : 0) | (s === segs - 1 ? 2 : 0);
  for (let s = 0; s < segs; s++) {
    const y0 = -halfLen + s * segLen;
    const y1 = y0 + segLen;
    for (const side of [-1, 1]) {
      const cx = side * (halfW - 2.5);
      spanBox(cx - 1.6, cx + 1.6, y0, y1, -1.6, -1.6, 2.0, beamStyle, runEnds(s));
    }
  }

  // 2. Thick transverse deck planks with subtle chinks
  const weathered = { c: "#755338", top: "#987050", topAt: 0.5, vary: 0.035 };
  const boards = [plankLight, weathered, plankDark, plankLight, plankLight, weathered, plankDark];
  const planks = 11;
  const pStep = (halfLen * 2) / planks;
  for (let i = 0; i < planks; i++) {
    const y0 = -halfLen + i * pStep + 0.35;
    const y1 = y0 + pStep - 0.7;
    // Uneven sawn ends outside the rails leave the path and arch untouched.
    spanBox(-halfW - rand() * 0.85, halfW + rand() * 0.85, y0, y1, 0, 0, 1.8, boards[i % boards.length]);
  }

  // 3. Vertical railing posts + double arched handrails on left & right sides
  const posts = 5;
  for (const side of [-1, 1]) {
    const rx = side * (halfW - 1.4);
    for (let p = 0; p < posts; p++) {
      const py = -halfLen + 3 + (p / (posts - 1)) * (halfLen * 2 - 6);
      const pz = archZ(py) + 1.5;
      const end = p === 0 || p === posts - 1;
      const height = end ? 12 : 10;
      lp.column(rx, py, pz, end ? 2.1 : 1.6, 1.6, height, 4, beamStyle);
      if (end) {
        // Pale lashings mark each entrance against the darker handrail.
        lp.column(rx, py, pz + 6, 2.05, 2.05, 1.6, 6, { c: "#d6ac70" });
        lp.column(rx, py, pz + height - 0.4, 2.45, 1.85, 1.6, 4, { c: "#473634", top: "#ac8051", topAt: 0.8 });
      }
    }
    // Upper and mid curved rails
    for (let s = 0; s < segs; s++) {
      const y0 = -halfLen + 2 + (s / segs) * (halfLen * 2 - 4);
      const y1 = -halfLen + 2 + ((s + 1) / segs) * (halfLen * 2 - 4);
      spanBox(rx - 1.1, rx + 1.1, y0, y1, 9.2, 9.2, 1.6, railStyle, runEnds(s));
      spanBox(rx - 0.9, rx + 0.9, y0, y1, 5.2, 5.2, 1.3, plankDark, runEnds(s));
    }
  }

  const mesh = lp.build();
  mesh.lod = undefined; // Always draw full bridge detail
  return mesh;
}

export interface ForestMeshes {
  /** Faceted low-poly round-canopy trees (like screenshot 1). */
  oakTrees: Mesh3D[];
  /** White-bark birch trees by the river path (like screenshot 2). */
  birchTrees: Mesh3D[];
  /** Cut tree stump. */
  stump: Mesh3D;
  /** Regrowing sapling when a tree is partway back. */
  sapling: Mesh3D;
  /** Low-poly faceted rocks. */
  rocks: Mesh3D[];
  /** Small flower / mushroom clusters (red, purple, cream). */
  flowers: Mesh3D[];
  /** Gloomstone cavern arch / stalagmite mouth. */
  cavernArch: Mesh3D;
  /** Glowing teal/amethyst cavern crystal spires. */
  crystalCluster: Mesh3D;
  /** Tall amber/ochre faceted cliff pillars (like top of screenshot 1). */
  amberCrag: Mesh3D;
  /** Ancient mossy stone ruin column / monolith. */
  ruinPillar: Mesh3D;
  /** Carved Nordic granite runestone slab with crimson-ochre knotwork & base boulders. */
  runestone: Mesh3D;
  /** The runestone split for drawing: the stone without its carvings, the carvings as cut, and the carvings lit rune green (a story line waits unread). */
  runestoneParts: { body: Mesh3D; runes: Mesh3D; runesLit: Mesh3D };
}

/** Carved Nordic granite runestone monolith with iron-oxide knotwork, rune ticks, and base anchor rocks. */
export function buildRunestoneMesh(): Mesh3D {
  return runestoneMesh("whole");
}

/** The rune green the carvings take when they glow; the same green as the story card. */
const RUNE_LIT = ["#a8f4e8", "#6fd9c8", "#8ee8da"] as const;

/** The runestone split in two, so its carvings can be swapped for glowing ones. */
export function buildRunestoneParts(): { body: Mesh3D; runes: Mesh3D; runesLit: Mesh3D } {
  return { body: runestoneMesh("body"), runes: runestoneMesh("runes"), runesLit: runestoneMesh("lit") };
}

function runestoneMesh(part: "whole" | "body" | "runes" | "lit"): Mesh3D {
  const m = makeModel(13, 7, 22, (x, y, z) => {
    const c = runestoneVoxel(x, y, z);
    if (c === null) return null;
    if (part === "whole") return c.color;
    if (part === "body") return c.carved ? null : c.color;
    if (!c.carved) return null;
    return part === "runes" ? c.color : RUNE_LIT[c.tone];
  });

  const mesh = meshFromModel(m, 1.25, 1.25, true);
  mesh.lod = undefined;
  return mesh;
}

function runestoneVoxel(x: number, y: number, z: number): { color: string; carved: boolean; tone: 0 | 1 | 2 } | null {
  const plain = (color: string) => ({ color, carved: false, tone: 0 as const });
  const cut = (color: string, tone: 0 | 1 | 2) => ({ color, carved: true, tone });
  // Low mossy anchor boulders flanking the foot of the slab
  if (y <= 2 && z <= 3) {
    if ((x <= 2 && x + y + z <= 4) || (x >= 10 && 12 - x + y + z <= 3)) {
      return plain(z >= 2 && (x === 1 || x === 11) ? "#566b4c" : "#676f6c");
    }
  }

  const dx = x - 6;
  const adx = Math.abs(dx);
  // Asymmetric rounded monolith taper toward a slightly lopsided granite crown
  const tilt = z > 15 ? (dx < 0 ? 0.45 : -0.15) : 0;
  const t = z / 21;
  const halfW = 5.3 - t * t * 3.1 - (z > 17 ? (z - 17) * 0.55 : 0) + tilt;
  if (adx > halfW) return null;

  // Flat broad front face at y = 1 facing −Y; slightly rounded back/crown
  const minY = z >= 19 ? 2 : 1;
  const maxY = z >= 18 ? 4 : adx >= halfW - 0.8 ? 4 : 5;
  if (y < minY || y > maxY) return null;

  // Carved crimson-ochre Nordic knotwork & runes on the front face (y = 1) and subtle rear echo (y = 5)
  const carvedFace = y === 1 || (y === 5 && z >= 6 && z <= 14);
  if (carvedFace) {
    const borderBand = z >= 2 && z <= 17 && (Math.abs(adx - (halfW - 1.1)) < 0.7 || z === 3 || (z >= 15 && z <= 16 && adx <= 2));
    // Interlaced serpent / figure-8 rings down the heart of the stone
    const r1 = Math.hypot(dx, (z - 12.2) * 0.95);
    const r2 = Math.hypot(dx, (z - 7.4) * 0.95);
    const serpentLoop = (r1 >= 1.9 && r1 <= 3.1) || (r2 >= 1.9 && r2 <= 3.1);
    const runeTicks = adx <= 1 && ((z >= 5 && z <= 14 && (z + adx) % 2 === 0) || (z === 4 && adx === 1));
    if (y === 1 && (borderBand || serpentLoop || runeTicks)) {
      return z >= 8 && z <= 13 && (serpentLoop || runeTicks) ? cut("#994330", 0) : (x + z) % 3 === 0 ? cut("#522119", 1) : cut("#7a3122", 2);
    }
    if (y === 5 && serpentLoop && adx <= 2) return cut("#6b3126", 1);
  }

  // Weathered Nordic granite + subtle damp foot & moss flecks
  if (z <= 2) return plain((x + y) % 2 === 0 ? "#5d6460" : "#566b4c");
  if (z >= 19) return plain("#aeb5b0");
  if ((z >= 15 || z <= 4) && ((x * 7 + y * 13 + z * 5) % 11 === 0)) return plain("#566b4c");
  return plain((x + y * 2 + z * 3) % 5 === 0 ? "#7c8480" : (x + z) % 2 === 0 ? "#9aa19d" : "#8c9390");
}

let cachedForest: ForestMeshes | null = null;

export function getForestMeshes(): ForestMeshes {
  if (cachedForest) return cachedForest;
  const rand = mulberry32(1337);
  const r = (a: number, b: number) => a + rand() * (b - a);

  const oakTrees: Mesh3D[] = Array.from({ length: 4 }, (_, i) => {
    const lp = new LowPoly(rand, true);
    const trunkH = r(22, 30);
    const leanX = r(-4, 4), leanY = r(-4, 4);
    lp.column(0, 0, 0, 3.4, 2.2, trunkH, 5, { c: "#3b281a", vary: 0.05 }, { lean: [leanX, leanY] });
    // Two side branches
    lp.column(leanX * 0.6, leanY * 0.6, trunkH * 0.65, 1.6, 1.0, 9, 4, { c: "#3b281a" }, { lean: [7, -4] });
    lp.column(leanX * 0.6, leanY * 0.6, trunkH * 0.72, 1.5, 0.9, 8, 4, { c: "#3b281a" }, { lean: [-6, 5] });

    const leafPalette = [
      { c: "#2e4631", top: "#466844", topAt: 0.45, vary: 0.09 },
      { c: "#263d29", top: "#3d5e3c", topAt: 0.45, vary: 0.09 },
    ][i % 2];

    // Main faceted canopy blobs (icosahedra for that low-poly Unity/Blender look in the screenshot)
    lp.blob(leanX, leanY, trunkH + 9, r(13, 16), r(13, 16), r(10, 13), leafPalette, 1, 0.16);
    lp.blob(leanX + 8, leanY - 4, trunkH + 3, r(8.5, 11), r(8.5, 11), r(7, 9), leafPalette, 1, 0.16);
    lp.blob(leanX - 7, leanY + 5, trunkH + 4, r(8, 10.5), r(8, 10.5), r(7, 9), leafPalette, 1, 0.16);
    return lp.build();
  });

  const birchBuilders = Array.from({ length: 3 }, () => {
    const lp = new LowPoly(rand, true);
    const trunkH = r(24, 32);
    const leanX = r(-3, 3), leanY = r(-3, 3);
    // Segmented silver/white birch bark
    for (let s = 0; s < 3; s++) {
      const z0 = (trunkH / 3) * s;
      const h = trunkH / 3 + 0.5;
      lp.column(
        (leanX * s) / 3,
        (leanY * s) / 3,
        z0,
        2.6 - s * 0.35,
        2.25 - s * 0.35,
        h,
        5,
        { c: s === 1 ? "#aeb5ad" : "#d8ded6", vary: 0.06 },
        { lean: [leanX / 3, leanY / 3] },
      );
    }
    const leaf = { c: "#355234", top: "#53784c", topAt: 0.4, vary: 0.08 };
    lp.blob(leanX, leanY, trunkH + 8, 12, 12, 10, leaf, 1, 0.15);
    lp.blob(leanX - 6, leanY + 4, trunkH + 2, 8, 8, 7, leaf, 0, 0.15);
    return { lp, leanX, leanY, trunkH };
  });

  const stumpLp = new LowPoly(rand, true);
  stumpLp.column(0, 0, 0, 4.2, 3.5, 5.5, 6, { c: "#4a3220", top: "#c89d66", topAt: 0.75, vary: 0.05 });


  const sapLp = new LowPoly(rand, true);
  sapLp.column(0, 0, 0, 2.2, 1.6, 8, 5, { c: "#4a3220", vary: 0.04 });
  sapLp.blob(0, 0, 10, 6.5, 6.5, 6, { c: "#3d663a", top: "#5c8c51", topAt: 0.4, vary: 0.08 }, 0, 0.15);


  const rockBuilders = Array.from({ length: 4 }, (_, i) => {
    const lp = new LowPoly(rand, true);
    const sz = 7 + (i % 2) * 4;
    lp.blob(
      0,
      0,
      sz * 0.4,
      sz * 1.2,
      sz * 0.95,
      sz * 0.75,
      { c: i % 2 ? "#596052" : "#6b5b45", top: "#6f7a58", topAt: 0.6, vary: 0.1 },
      1,
      0.26,
    );
    return { lp, sz };
  });

  const flowerCols = ["#d9534f", "#7a52aa", "#e8dfc5"];
  const flowerBuilders = flowerCols.map((col, variety) => {
    const lp = new LowPoly(rand, true);
    const blooms = Array.from({ length: 3 }, (_, k) => {
      const a = (k / 3) * Math.PI * 2 + 0.3 + variety * 0.7;
      const x = Math.cos(a) * 3, y = Math.sin(a) * 3;
      const z = 3.2 + ((k + variety) % 3) * 0.85;
      lp.blob(x, y, z, 1.9, 1.9, 1.25, { c: col, vary: 0.06 }, 0, 0.1);
      return { x, y, z, a };
    });
    return { lp, blooms };
  });

  // Gloomstone Cavern Arch: buttressed slate portal frame with stepped keystone brow,
  // flanking rock shoulders, recessed dark cavern throat and threshold stones.
  const cavLp = new LowPoly(rand, true);
  const slate = { c: "#394252", top: "#5c6a7d", topAt: 0.56, vary: 0.09 };
  const slateDark = { c: "#2b3240", top: "#4a576a", topAt: 0.58, vary: 0.08 };
  const slateMoss = { c: "#3b4452", top: "#546b53", topAt: 0.68, vary: 0.09 };
  const pinGround = (v: [number, number, number]): void => {
    if (v[2] < 1) v[2] = -1.2;
  };
  // Inner rock jambs framing the portal mouth (clear opening x = -9..+9, y = -6..+4)
  cavLp.column(-17, 0, 0, 9.5, 7.2, 26, 6, slate, { lean: [5, 1], jitter: 0.18, deform: pinGround });
  cavLp.column(17, 0, 0, 9.5, 7.2, 26, 6, slate, { lean: [-5, 1], jitter: 0.18, deform: pinGround });
  // Outer buttress crags merging the portal into the hillside
  cavLp.column(-23, 3, 0, 9.5, 5.2, 18, 6, slateMoss, { lean: [3, 0], jitter: 0.2, deform: pinGround });
  cavLp.column(23, 3, 0, 9.5, 5.2, 18, 6, slateMoss, { lean: [-3, 0], jitter: 0.2, deform: pinGround });
  // Stepped rock lintel & proud keystone brow over the mouth
  cavLp.blob(-8, 1.5, 25.5, 12, 9.5, 6.2, slateDark, 1, 0.18);
  cavLp.blob(8, 1.5, 25.5, 12, 9.5, 6.2, slateDark, 1, 0.18);
  cavLp.blob(0, 0.5, 28, 13.5, 10, 6.5, slateMoss, 1, 0.16);
  // Enclosed rear rock hood so side/back views read as solid mountainside
  cavLp.column(0, 10.5, 0, 19.5, 14.5, 27, 7, slateDark, {
    jitter: 0.16,
    deform: (v) => {
      v[1] = 10.5 + (v[1] - 10.5) * 0.55;
      if (v[2] < 1) v[2] = -1.2;
    },
  });
  // Recessed pitch-dark cave throat tucked cleanly behind the jambs
  cavLp.box(0, 3, -0.5, 18.5, 6, 22.5, { c: "#0f131d", vary: 0.02 });
  // Low flanking threshold cairn stones outside the portal beacon spots
  cavLp.blob(-13.5, -6.5, 1.4, 3.6, 2.8, 2.4, slateDark, 0, 0.2);
  cavLp.blob(13.5, -6.5, 1.4, 3.6, 2.8, 2.4, slateDark, 0, 0.2);


  // Glowing cavern crystal spires
  const cryLp = new LowPoly(rand, true);
  cryLp.column(0, 0, 0, 4.5, 0, 18, 5, { c: "#2ee6c8", top: "#a8fff0", topAt: 0.4, vary: 0.08, finish: "crystal" }, { lean: [2, 1] });
  cryLp.column(-4, 2, 0, 3.2, 0, 12, 5, { c: "#7a52aa", top: "#b58cff", topAt: 0.4, vary: 0.08, finish: "crystal" }, { lean: [-3, 2] });
  cryLp.column(4, -2, 0, 3.0, 0, 11, 5, { c: "#2ee6c8", vary: 0.08, finish: "crystal" }, { lean: [3, -1] });
  const crystalCluster = cryLp.build();
  crystalCluster.lod = undefined;

  // Tall Amber Crag Pillar (like the golden-tan faceted cliff columns in screenshot 1)
  const cragLp = new LowPoly(rand, true);
  const amberRock = { c: "#9c7a4c", top: "#657848", topAt: 0.72, vary: 0.09 };
  cragLp.column(0, 0, 0, 14, 11, 28, 6, amberRock, { jitter: 0.18, lean: [2, -1] });
  cragLp.column(10, -4, 0, 9, 7, 18, 5, { c: "#82643d", top: "#586b3f", topAt: 0.72, vary: 0.09 }, { jitter: 0.2 });
  const amberCrag = cragLp.build();

  // Ancient Mossy Stone Ruin Pillar
  const ruinLp = new LowPoly(rand, true);
  const stone = { c: "#6e7368", top: "#4f6b46", topAt: 0.65, vary: 0.08 };
  ruinLp.column(0, 0, 0, 6.5, 6.0, 4, 6, stone);
  ruinLp.column(0, 0, 4, 4.8, 4.4, 17, 6, stone, { lean: [1.2, -0.8], jitter: 0.1 });
  ruinLp.column(0, 0, 21, 5.8, 5.4, 3.5, 6, stone);
  // Add wear after all base shapes so the shared seeded sequence stays stable.
  const moss = { c: "#49603b", top: "#74814b", topAt: 0.55 };
  ruinLp.column(1, -0.7, 18.8, 4.9, 5.2, 1.4, 6, { c: "#51574e" });
  ruinLp.blob(-2.4, -2, 24.3, 3.3, 2.7, 1.3, moss);
  ruinLp.blob(-4, -2.4, 22.2, 1.5, 1.5, 3.2, moss);
  ruinLp.blob(4, 2, 3, 3.2, 2.8, 2.2, stone);
  const ruinPillar = ruinLp.build();

  // Splayed roots and exposed heartwood tie a felled tree to its pickup.
  stumpLp.column(0.2, 0, 5.38, 1.8, 1.7, 0.2, 8, { c: "#b16c39", vary: 0.025 });
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 0.4;
    const x = Math.cos(angle), y = Math.sin(angle);
    stumpLp.seg([2.5 * x, 2.5 * y, 1.65], [5.3 * x, 5.3 * y, -0.55],
      1.8, 0.55, 5, { c: i % 2 ? "#51331e" : "#613b21" });
  }
  const stump = stumpLp.build();
  stump.lod = undefined;

  // Stack slate markers clear of the doorway and its beacon positions.
  for (const side of [-1, 1]) {
    const x = side * 16;
    cavLp.blob(x, -9, 1.6, 5, 4, 3, slate);
    cavLp.blob(x + 0.5, -9, 4.6, 3.6, 3, 1.9, slateDark);
    cavLp.blob(x, -9, 6.7, 2.6, 2.2, 1.3, slateMoss);
  }
  cavLp.blob(-8, -4, 28.8, 6, 4.5, 2.8, moss);
  const cavernArch = cavLp.build();
  const runestone = buildRunestoneMesh();
  const runestoneParts = buildRunestoneParts();

  const birchTrees = birchBuilders.map(({ lp, leanX, leanY, trunkH }, index) => {
    const side = index % 2 ? -1 : 1;
    const x = leanX + side * 7, y = leanY - 4;
    lp.seg([leanX * 0.55, leanY * 0.55, trunkH * 0.55], [x, y, trunkH - 1],
      1.35, 0.6, 4, { c: "#a4ab99" }, { cap: false });
    lp.blob(x, y, trunkH, 6.8, 6, 5.4, { c: "#436335", top: "#73904c", topAt: 0.45, finish: "thin" });
    // Short dark bark scars break up the silver trunk.
    for (const t of [0.18, 0.47, 0.68]) {
      const radius = 2.6 - t;
      lp.box(leanX * t, leanY * t, trunkH * t, 1.6, radius * 2.1, 0.75, { c: "#55594d" }, t * 3);
    }
    return lp.build();
  });

  // Different heights keep the flowers readable from either side of the path.
  const flowers = flowerBuilders.map(({ lp, blooms }) => {
    for (const { x, y, z, a } of blooms) {
      lp.seg([x * 0.5, y * 0.5, -0.5], [x, y, z], 0.42, 0.28, 3, { c: "#487039" }, { cap: false });
      for (const side of [-1, 1]) {
        lp.frond(x * 0.65, y * 0.65, (z + 0.5) * 0.3 - 0.5, a + side * 1.2, 2.8, 1.1, -1.8,
          { c: side > 0 ? "#68863e" : "#416332", finish: "thin" });
      }
    }
    const mesh = lp.build();
    mesh.lod = undefined;
    return mesh;
  });

  sapLp.blob(-3.6, 0, 7.4, 3.5, 3.2, 3, { c: "#548439", top: "#88aa55", topAt: 0.45, finish: "thin" });
  sapLp.blob(3, 1, 8, 3, 3, 3.6, { c: "#355a33", top: "#73954b", topAt: 0.45, finish: "thin" });
  const sapling = sapLp.build();
  sapling.lod = undefined;

  const rocks = rockBuilders.map(({ lp, sz }, i) => {
    const side = i < 2 ? 1 : -1;
    lp.blob(side * sz * 0.71, -sz * 0.34, sz * 0.13, sz * 0.48, sz * 0.35, sz * 0.32,
      { c: "#625d4b", top: "#788255", topAt: 0.55 }, 0);
    return lp.build();
  });

  cachedForest = {
    oakTrees,
    birchTrees,
    stump,
    sapling,
    rocks,
    flowers,
    cavernArch,
    crystalCluster,
    amberCrag,
    ruinPillar,
    runestone,
    runestoneParts,
  };
  return cachedForest;
}
