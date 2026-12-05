import { HERO_SPECS, type HeroClass } from "./models";

export type WeaponId = "standard" | "forge";
export type ArmorId = "clothes" | "trailcoat" | "hearthplate";
export type EquipmentId = WeaponId | ArmorId;

export const WEAPONS = {
  range: {
    standard: { name: HERO_SPECS.range.weapon, effect: "Steady single arrows", damage: 1, cooldown: 0, pierce: false, splash: 0, cleave: 0 },
    forge: { name: "Briar Longbow", effect: "Pierces one foe · slower draw", damage: 1.2, cooldown: 3, pierce: true, splash: 0, cleave: 0 },
  },
  magic: {
    standard: { name: HERO_SPECS.magic.weapon, effect: "Quick bolts with a small blast", damage: 1, cooldown: 0, pierce: false, splash: 0, cleave: 0 },
    forge: { name: "Cinder Staff", effect: "Wider blasts · slower cast", damage: 1.12, cooldown: 4, pierce: false, splash: 15, cleave: 0 },
  },
  melee: {
    standard: { name: HERO_SPECS.melee.weapon, effect: "Quick forward cleave", damage: 1, cooldown: 0, pierce: false, splash: 0, cleave: 0 },
    forge: { name: "Ashcleaver", effect: "Longer sweep · slower swing", damage: 1.16, cooldown: 4, pierce: false, splash: 0, cleave: 9 },
  },
  keeper: {
    standard: { name: HERO_SPECS.keeper.weapon, effect: "Calls sky lightning · chains to 2 foes", damage: 1, cooldown: 0, pierce: false, splash: 0, cleave: 0 },
    forge: { name: "Sunbreaker", effect: "Twin sky bolts · wider solar shockwave", damage: 1.22, cooldown: 2, pierce: false, splash: 24, cleave: 0 },
  },
} satisfies Record<HeroClass, Record<WeaponId, {
  name: string; effect: string; damage: number; cooldown: number; pierce: boolean; splash: number; cleave: number;
}>>;

export const ARMOR = {
  clothes: { name: "Travel Clothes", effect: "No speed or defense bonus", speed: 1, guard: 0 },
  trailcoat: { name: "Trailcoat", effect: "+12% speed · 10% less damage", speed: 1.12, guard: 0.1 },
  hearthplate: { name: "Hearthplate", effect: "28% less damage · -7% speed", speed: 0.93, guard: 0.28 },
} satisfies Record<ArmorId, { name: string; effect: string; speed: number; guard: number }>;
