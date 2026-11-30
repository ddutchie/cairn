import type { ChamberKind } from "./cave-relief";
import type { FoeKind } from "./models";

/** Where in the chamber a foe waits, by floor height. */
export type FoePerch = "floor" | "low" | "high" | "top";

export interface CaveFoePlan {
  kind: FoeKind;
  perch: FoePerch;
  /** Asleep until the hero comes near or hits it: an ambush the room's shape hides. */
  dormant: boolean;
}

export interface CaveEncounterPlan {
  foes: CaveFoePlan[];
  /** A burrow that keeps sending imps until it is broken. */
  nest: boolean;
}

/** Height bands a perch accepts (inclusive), matched against tile z. */
export const PERCH_BANDS: Record<FoePerch, [number, number]> = {
  floor: [-6, 6],
  low: [-48, -12],
  high: [12, 18],
  top: [19, 48],
};

const COST: Partial<Record<FoeKind, number>> = { imp: 1, bat: 1, stalker: 2, brute: 3 };

/**
 * The fight a chamber holds. Each room shape hides its foes where that shape
 * makes them interesting: a pack asleep in a basin, bats roosting over a rift,
 * hunters waiting on balconies or a high terrace. The budget grows with depth.
 */
export function planCaveEncounter(kind: ChamberKind | null | undefined, index: number, roll: () => number): CaveEncounterPlan {
  const budget = 2 + Math.floor(index / 3) + (index >= 9 ? 1 : 0);
  const foes: CaveFoePlan[] = [];
  const add = (foe: FoeKind, perch: FoePerch, dormant = false) => foes.push({ kind: foe, perch, dormant });
  switch (kind) {
    case "sunken":
      add("stalker", "low", true);
      add("imp", "low", true);
      if (index >= 4) add("brute", "low", true);
      break;
    case "chasm":
      add("bat", "low", true);
      add("bat", "low", true);
      add("imp", "floor");
      break;
    case "balconies":
      add("stalker", "high", true);
      add("stalker", "high", true);
      add("imp", "floor");
      break;
    case "terraces":
      add("imp", "top", true);
      add("stalker", "high");
      if (index >= 6) add("brute", "floor");
      break;
    case "hall":
      if (index >= 3) add("brute", "floor");
      add("imp", "floor");
      add("imp", "floor");
      break;
    default:
      add("imp", "floor");
      add("stalker", "floor");
      break;
  }
  // Spend what's left of the budget on floor skirmishers, mixing in bats deeper down.
  let spent = foes.reduce((sum, foe) => sum + (COST[foe.kind] ?? 1), 0);
  while (spent < budget) {
    const extra: FoeKind = index >= 5 && roll() < 0.3 ? "bat" : roll() < 0.35 ? "stalker" : "imp";
    add(extra, "floor");
    spent += COST[extra] ?? 1;
  }
  return { foes, nest: index >= 3 && roll() < 0.5 };
}
