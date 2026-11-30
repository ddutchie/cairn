import { type CrystalTier } from "./models";

export type PlanetKind = "terran" | "barren" | "gas-giant" | "ice";

export type SubsystemKey = "thrusters" | "laser" | "warp";

export type UpgradeKey = "laser" | "thrusters" | "magnet";

export interface UpgradeSpec {
  key: UpgradeKey;
  label: string;
  desc: string;
  costs: readonly [number, number, number];
}

export const UPGRADE_ORDER: readonly UpgradeKey[] = ["laser", "thrusters", "magnet"];

export const UPGRADE_SPECS: Record<UpgradeKey, UpgradeSpec> = {
  laser: { key: "laser", label: "MINING LASER", desc: "+35% BEAM +10 RNG", costs: [150, 320, 560] },
  thrusters: { key: "thrusters", label: "ION THRUSTERS", desc: "+18% SPEED", costs: [140, 300, 520] },
  magnet: { key: "magnet", label: "TRACTOR MAGNET", desc: "+PULL +12% VALUE", costs: [120, 260, 480] },
};

export const PLANET_ECONOMY: Record<PlanetKind, { demand: CrystalTier; surplus: CrystalTier }> = {
  barren: { demand: "emerald", surplus: "ruby" },
  terran: { demand: "amethyst", surplus: "emerald" },
  "gas-giant": { demand: "sapphire", surplus: "gold" },
  ice: { demand: "ruby", surplus: "sapphire" },
};
