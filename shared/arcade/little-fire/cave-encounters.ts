import type { RoomObjective } from "./cave-graph";
import type { ChamberKind } from "./cave-relief";
import type { FoeKind } from "./models";

/** Where in the chamber a foe waits, by floor height. */
export type FoePerch = "floor" | "low" | "high" | "top";

export interface CaveFoePlan {
  kind: FoeKind;
  perch: FoePerch;
  /** Asleep until the hero comes near or hits it: an ambush the room's shape hides. */
  dormant: boolean;
  /** Marked keybearer / wing guardian (extra HP and distinct banner). */
  keybearer?: boolean;
}

export interface CaveEncounterPlan {
  foes: CaveFoePlan[];
  /** A burrow that keeps sending imps until it is broken. */
  nest: boolean;
  /** Reinforcements that pour in, one wave at a time, each once the room is empty. */
  waves: CaveFoePlan[][];
}

/** Height bands a perch accepts (inclusive), matched against tile z. */
export const PERCH_BANDS: Record<FoePerch, [number, number]> = {
  floor: [-6, 6],
  low: [-48, -12],
  high: [12, 18],
  top: [19, 48],
};

const COST: Partial<Record<FoeKind, number>> = { imp: 1, skeleton: 1, bat: 1, stalker: 2, spitter: 2, crawler: 2, shaman: 2, brute: 3 };

/**
 * The fight a chamber holds. Each room shape hides its foes where that shape
 * makes them interesting: a pack asleep in a basin with crawlers that climb
 * out of it, bats over a rift, spitters on balconies and high terraces where
 * the hero must find the stair to reach them. The budget grows with depth and with the day.
 */
export function planCaveEncounter(
  kind: ChamberKind | null | undefined,
  chamber: number,
  roll: () => number,
  day = 1,
  objective: RoomObjective = "clear",
): CaveEncounterPlan {
  // Tuned on a 12-chamber cavern; the cavern is 8 now, so a chamber counts as
  // deep as its place in the descent (the last fight meets the old last fight).
  const index = Math.round((chamber * 10) / 6);
  // Every second day past the first adds a skirmisher's worth to each chamber.
  const budget = 3 + Math.floor(index / 3) + (index >= 9 ? 1 : 0) + Math.floor(Math.max(0, day - 1) / 2);
  const foes: CaveFoePlan[] = [];
  const add = (foe: FoeKind, perch: FoePerch, dormant = false) => foes.push({ kind: foe, perch, dormant });
  switch (kind) {
    case "sunken":
      add("stalker", "low", true);
      add(index >= 2 ? "crawler" : "imp", "low", true);
      if (index >= 4) add("brute", "low", true);
      break;
    case "chasm":
      add("bat", "low", true);
      add("bat", "low", true);
      add(index >= 3 ? "crawler" : "imp", index >= 3 ? "low" : "floor", index >= 3);
      break;
    case "balconies":
      add("spitter", "high", true);
      add(index >= 4 ? "spitter" : "stalker", "high", true);
      add("imp", "floor");
      break;
    case "terraces":
      add("spitter", "top", true);
      add("stalker", "high");
      if (index >= 6) add("brute", "floor");
      break;
    case "hall":
      if (index >= 3) add("brute", "floor");
      // From the second chamber down, a hall holds a troupe of bone dancers, asleep until the
      // hero comes in, with the shaman who keeps raising them.
      if (index >= 2) {
        add("shaman", "floor");
        for (let i = 0; i < 3; i++) add("skeleton", "floor", true);
      } else {
        add("imp", "floor");
        add("imp", "floor");
      }
      break;
    default:
      add("imp", "floor");
      add(index >= 4 ? "crawler" : "stalker", "floor");
      break;
  }
  // Spend what's left of the budget on skirmishers, mixing in the deep-cave kinds further down.
  let spent = foes.reduce((sum, foe) => sum + (COST[foe.kind] ?? 1), 0);
  let shamans = foes.filter(foe => foe.kind === "shaman").length;
  while (spent < budget) {
    const r = roll();
    const extra: FoeKind = index >= 6 && !shamans && r < 0.12 ? "shaman"
      : index >= 5 && r < 0.3 ? "bat"
        : index >= 4 && r < 0.45 ? "spitter"
          : index >= 3 && r < 0.6 ? "crawler"
            : r < 0.8 ? "stalker" : "imp";
    if (extra === "shaman") shamans++;
    add(extra, "floor");
    spent += COST[extra] ?? 1;
  }
  if (objective === "keybearer" && foes.length > 0) {
    // Promote the toughest foe in the pack (or add a brute/stalker) as the marked Keybearer.
    const champion = foes.find(f => f.kind === "brute" || f.kind === "stalker" || f.kind === "shaman") ?? foes[0];
    champion.keybearer = true;
    champion.dormant = false;
  }
  const nest = objective === "anchor" ? true : (index >= 3 && roll() < 0.45);
  // Reinforcement waves: from the second fight on (from the first after day 3) a room sends
  // a second wave once the first is down, and deep or late rooms a third. A burrow room is
  // pressure enough already.
  const waves: CaveFoePlan[][] = [];
  const count = objective === "anchor" ? 0
    : (index >= 3 || (index >= 2 && day >= 3) ? 1 : 0) + (index >= 8 || (index >= 5 && day >= 5) ? 1 : 0);
  for (let w = 0; w < count; w++) {
    const wave: CaveFoePlan[] = [];
    const waveBudget = Math.ceil(budget * (w === 0 ? 0.7 : 0.6));
    let cost = 0;
    // A deep second wave brings a heavy with it.
    if (index >= 5 && w === 0) {
      wave.push({ kind: index >= 7 ? "brute" : "crawler", perch: "floor", dormant: false });
      cost += index >= 7 ? 3 : 2;
    }
    while (cost < waveBudget) {
      const r = roll();
      const extra: FoeKind = index >= 5 && r < 0.25 ? "bat"
        : index >= 4 && r < 0.42 ? "spitter"
          : index >= 3 && r < 0.6 ? "crawler"
            : r < 0.82 ? "stalker" : "imp";
      wave.push({ kind: extra, perch: "floor", dormant: false });
      cost += COST[extra] ?? 1;
    }
    waves.push(wave);
  }
  return { foes, nest, waves };
}

/**
 * Tailored encounter for side areas: optional side wings, mid-tunnel grottoes,
 * and wardstone pockets — so the 25% of the cave off the main spine has real
 * risk and reward instead of empty corridors.
 */
export function planSideEncounter(
  zoneKind: "side_wing" | "grotto" | "ward_pocket" | "secret",
  depth: number,
  roll: () => number,
  day = 1,
): CaveEncounterPlan {
  const foes: CaveFoePlan[] = [];
  const add = (kind: FoeKind, dormant = false, keybearer = false) =>
    foes.push({ kind, perch: "floor", dormant, keybearer });
  const extra = Math.floor(Math.max(0, day - 1) / 3);
  if (zoneKind === "ward_pocket") {
    add(depth >= 3 ? "spitter" : "stalker", true);
    if (depth >= 2 || extra > 0) add("imp", true);
    return { foes, nest: false, waves: [] };
  }
  if (zoneKind === "grotto") {
    add("stalker", true);
    add(roll() < 0.5 ? "bat" : "crawler", true);
    if (depth >= 4 || extra > 0) add("spitter", true);
    return { foes, nest: false, waves: [] };
  }
  if (zoneKind === "secret") {
    add("stalker", true);
    return { foes, nest: false, waves: [] };
  }
  // Optional side_wing chamber: a compact, punchy fight with a tough guardian.
  if (depth >= 3 && roll() < 0.5) {
    add("shaman", false, true);
    add("skeleton", true);
    add("skeleton", true);
  } else {
    add(depth >= 2 ? "brute" : "stalker", false, true);
    add(roll() < 0.5 ? "spitter" : "crawler", true);
    add("imp", false);
  }
  if (extra > 0) add("stalker", false);
  return { foes, nest: false, waves: [] };
}
