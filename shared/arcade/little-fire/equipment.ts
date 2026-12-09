import { mulberry32 } from "../pixel/terrain";
import { HERO_SPECS, type HeroClass } from "./models";

export const WEAPON_IDS = ["standard", "forge", "cave", "deep"] as const;
export type WeaponId = typeof WEAPON_IDS[number];
export const ARMOR_IDS = ["clothes", "trailcoat", "hearthplate", "delver", "lamplighter", "rimeweave"] as const;
export type ArmorId = typeof ARMOR_IDS[number];
export type EquipmentId = WeaponId | ArmorId;

export const TRAILCOAT_DAY = 3;
export const HEARTHPLATE_DAY = 7;
export const RIMEWEAVE_DAY = 10;

export function isWeapon(id: EquipmentId): id is WeaponId {
  return (WEAPON_IDS as readonly string[]).includes(id);
}

interface WeaponSpec {
  name: string;
  effect: string;
  damage: number;
  cooldown: number;
  pierce?: boolean;
  splash?: number;
  cleave?: number;
  reach?: number;
  color?: string;
}

export const WEAPONS: Record<HeroClass, Record<WeaponId, WeaponSpec>> = {
  range: {
    standard: { name: HERO_SPECS.range.weapon, effect: "Steady single arrows", damage: 1, cooldown: 0 },
    forge: { name: "Briar Longbow", effect: "Pierces one foe · slower draw", damage: 1.2, cooldown: 3, pierce: true },
    cave: { name: "Reedbow", effect: "Three weak arrows · wide fan", damage: 0.8, cooldown: 2, reach: -20, color: "#c8d78b" },
    deep: { name: "Yew Hunter", effect: "Hits harder at long range", damage: 1.06, cooldown: 6, reach: 24, color: "#e1a477" },
  },
  magic: {
    standard: { name: HERO_SPECS.magic.weapon, effect: "Quick bolts with a small blast", damage: 1, cooldown: 0 },
    forge: { name: "Cinder Staff", effect: "Wider blasts · slower cast", damage: 1.12, cooldown: 4, splash: 15 },
    cave: { name: "Rime Staff", effect: "Slows foes · small blast", damage: 0.92, cooldown: 1, splash: -27, color: "#a6deff" },
    deep: { name: "Prism Staff", effect: "Bolts bank off stone once", damage: 1.04, cooldown: 3, splash: -13, color: "#d6a6ff" },
  },
  melee: {
    standard: { name: HERO_SPECS.melee.weapon, effect: "Quick forward cleave", damage: 1, cooldown: 0 },
    forge: { name: "Ashcleaver", effect: "Longer sweep · slower swing", damage: 1.16, cooldown: 4, cleave: 9 },
    cave: { name: "Hookblade", effect: "Pulls light foes · narrow sweep", damage: 0.95, cooldown: 0, reach: 13, color: "#72d6ba" },
    deep: { name: "Cairn Maul", effect: "Heavy push · slow recovery", damage: 1.32, cooldown: 9, color: "#b7b6cd" },
  },
  keeper: {
    standard: { name: HERO_SPECS.keeper.weapon, effect: "Calls sky lightning · chains to 2 foes", damage: 1, cooldown: 0 },
    forge: { name: "Sunbreaker", effect: "Twin sky bolts · wider solar shockwave", damage: 1.22, cooldown: 2 },
    cave: { name: "Groundwire", effect: "Leaves a charged patch", damage: 0.83, cooldown: 2, color: "#79e6e1" },
    deep: { name: "Beacon Scepter", effect: "Extra bolt near friendly fire", damage: 1.02, cooldown: 4, reach: -18, color: "#ffc887" },
  },
};

interface ArmorSpec {
  name: string;
  effect: string;
  speed: number;
  guard: number;
  color?: string;
}

export const ARMOR: Record<ArmorId, ArmorSpec> = {
  clothes: { name: "Travel Clothes", effect: "No speed or defense bonus", speed: 1, guard: 0 },
  trailcoat: { name: "Trailcoat", effect: "+12% speed · 10% less damage", speed: 1.12, guard: 0.1 },
  hearthplate: { name: "Hearthplate", effect: "28% less damage · -7% speed", speed: 0.93, guard: 0.28 },
  delver: { name: "Delver's Leathers", effect: "Less trap damage · quicker recovery", speed: 1.04, guard: 0.08, color: "#8b937b" },
  lamplighter: { name: "Lamplighter Vest", effect: "Greater lantern reach", speed: 1.06, guard: 0.06, color: "#b4824b" },
  rimeweave: { name: "Rimeweave Coat", effect: "Slower chill buildup", speed: 0.99, guard: 0.16, color: "#829fb8" },
};

export const RARITIES = ["common", "rare", "legendary"] as const;
export type GearRarity = typeof RARITIES[number];
export const RARITY_COLOR: Record<GearRarity, string> = {
  common: "#c7d4e6", rare: "#7ed5ff", legendary: "#ffbe62",
};

export type GearAffix = "quick" | "reach" | "stride" | "guard";
export interface GearRoll {
  id: EquipmentId;
  rarity: GearRarity;
  /** Bonus damage or guard, in hundredths. */
  power: number;
  affix?: GearAffix;
}

/** The base gear stays identifiable, and a rarer roll of the same base has higher power. */
function rollGear(id: EquipmentId, rand: () => number, day: number, valhalla: boolean): GearRoll {
  const chance = rand();
  const legendaryChance = valhalla ? 0.19 : 0.005;
  const rareOrBetterChance = valhalla ? 0.73 : day >= HEARTHPLATE_DAY ? 0.36 : 0.19;
  const rarity = chance < legendaryChance ? "legendary" : chance < rareOrBetterChance ? "rare" : "common";
  const roll = Math.floor(rand() * 3);
  const weapon = isWeapon(id);
  const power = (weapon ? { common: 1, rare: 6, legendary: 12 } : { common: 1, rare: 4, legendary: 10 })[rarity] + roll;
  if (rarity === "common") return { id, rarity, power };
  const affix = rand() < 0.5 ? (weapon ? "quick" : "stride") : (weapon ? "reach" : "guard");
  return { id, rarity, power, affix };
}

/** These rolls depend on the run, day and cache, with a fixed armor milestone offer until claimed. */
export function gearOffer(seed: number, day: number, valhalla: boolean, hasPlate: boolean, hasWinterCoat: boolean): GearRoll[] {
  const rand = mulberry32(seed >>> 0);
  const pick = <T>(pool: readonly T[]) => pool[Math.floor(rand() * pool.length)];
  const pool: readonly WeaponId[] = day >= HEARTHPLATE_DAY || valhalla ? WEAPON_IDS : ["standard", "cave"];
  const weapon = day === 1 ? "cave" : pick(pool);
  const armors: ArmorId[] = day === TRAILCOAT_DAY ? ["trailcoat"] : ["trailcoat", "delver", "lamplighter"];
  if (day >= HEARTHPLATE_DAY) armors.push("hearthplate");
  if (day >= RIMEWEAVE_DAY) armors.push("rimeweave");
  const armor = day < TRAILCOAT_DAY ? "delver" : day >= RIMEWEAVE_DAY && !hasWinterCoat ? "rimeweave"
    : day >= HEARTHPLATE_DAY && !hasPlate ? "hearthplate" : pick(armors);
  return [rollGear(weapon, rand, day, valhalla), rollGear(armor, rand, day, valhalla)];
}

export function readGearRolls(raw: unknown): Partial<Record<EquipmentId, GearRoll>> {
  const rolls: Partial<Record<EquipmentId, GearRoll>> = {};
  if (!Array.isArray(raw)) return rolls;
  const ids: readonly EquipmentId[] = [...WEAPON_IDS, ...ARMOR_IDS];
  for (const item of raw) {
    if (!item || !ids.includes(item.id) || !RARITIES.includes(item.rarity)
      || !Number.isInteger(item.power) || item.power < 1 || item.power > 14) continue;
    const affixes: readonly GearAffix[] = isWeapon(item.id) ? ["quick", "reach"] : ["stride", "guard"];
    rolls[item.id as EquipmentId] = { id: item.id, rarity: item.rarity, power: item.power,
      affix: affixes.includes(item.affix) ? item.affix : undefined };
  }
  return rolls;
}

export function gearBase(cls: HeroClass, id: EquipmentId): { name: string; effect: string } {
  return isWeapon(id) ? WEAPONS[cls][id] : ARMOR[id];
}

export function legendaryPerk(cls: HeroClass, id: EquipmentId): string {
  if (!isWeapon(id)) return {
    clothes: "WARMS FASTER", trailcoat: "FASTER ON ROADS", hearthplate: "QUICKER RECOVERY",
    delver: "EVEN LESS TRAP DAMAGE", lamplighter: "WIDER LANTERN", rimeweave: "WARMS FASTER",
  }[id];
  if (id === "cave") return {
    range: "CENTER ARROW BURSTS", magic: "CHILLED BURST", melee: "HOOK BURST", keeper: "LONGER CHARGE",
  }[cls];
  if (id === "deep") return {
    range: "DISTANT IMPACT BURST", magic: "BANKED BOLTS BURST", melee: "HEAVIER PUSH", keeper: "STRONGER FOLLOW-UP",
  }[cls];
  return "IMPACT BURST";
}

export function gearAffixLine(roll: GearRoll): string {
  const bonus = isWeapon(roll.id) ? "POWER" : "GUARD";
  const affix = { quick: " · QUICKER", reach: " · +12 REACH", stride: " · +4% SPD", guard: " · +3 GUARD" };
  return `+${roll.power}% ${bonus}${roll.affix ? affix[roll.affix] : ""}`;
}
