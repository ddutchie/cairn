/**
 * Procedural standalone world generator for A Little Fire (used by standalone
 * macOS / Apple TV builds when no Cairn workspace is attached).
 *
 * Produces an `ArcadeProject[]` filled with atmospheric Little Fire lore
 * regions and omens, seeded freshly on every new run unless loading a save.
 */
import type { Priority } from "../../types/domain";
import { ACCENTS, type ArcadeProject, type ArcadeTask } from "../pixel/arcade-data";
import { BIOME_ORDER, mulberry32 } from "../pixel/terrain";

const REGION_PREFIXES = [
  "ASHEN", "CINDER", "FROST", "GLOOM", "EMBER", "MOSS", "RIME", "DUSK", "IRON", "HOLLOW", "BLACK", "PALE",
] as const;

const REGION_SUFFIXES = [
  "WOODS", "CRAGS", "VALE", "REACH", "HOLLOW", "RUINS", "FEN", "SPIRE", "WATCH", "DEEP", "MIRE", "RIDGE",
] as const;

const OMEN_ADJECTIVES = [
  "ASHEN", "CINDER", "RIME", "HOLLOW", "BONE", "EMBER", "FROST", "DUSK", "GHOST", "IRON", "BLEAK", "WILD",
] as const;

const OMEN_NOUNS = [
  "TITAN", "STALKER", "WARDEN", "HERALD", "REAVER", "SHAMAN", "MAW", "HUNTER", "SENTINEL", "WRAITH", "BRUTE", "GNAWER",
] as const;

const LORE_NOTES = [
  "OLD HEARTH", "RUNESTONE", "CHARRED SIGN", "BROKEN BRIDGE", "DEEP CAVERN", "COLD WIND",
  "WANDERER CAMP", "ASHEN PYRE", "SILVER BIRCH", "RIVER CROSSING", "NORTHERN LIGHTS", "LAST COAL",
] as const;

const PRIORITIES: readonly Priority[] = ["urgent", "high", "medium", "low"];

/** Generate a fresh procedural set of game-specific regions and omens for a standalone run. */
export function generateStandaloneWorld(seed?: number): ArcadeProject[] {
  const s = (seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0)) || 1;
  const rnd = mulberry32(s);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];

  const count = 4 + Math.floor(rnd() * 3); // 4..6 regions
  const usedNames = new Set<string>();
  const projects: ArcadeProject[] = [];

  for (let i = 0; i < count; i++) {
    let name = `${pick(REGION_PREFIXES)} ${pick(REGION_SUFFIXES)}`;
    for (let tries = 0; tries < 8 && usedNames.has(name); tries++) {
      name = `${pick(REGION_PREFIXES)} ${pick(REGION_SUFFIXES)}`;
    }
    usedNames.add(name);

    const taskCount = 3 + Math.floor(rnd() * 4);
    const tasks: ArcadeTask[] = [];
    for (let j = 0; j < taskCount; j++) {
      const overdue = rnd() < 0.35;
      tasks.push({
        id: `lf-${s}-${i}-${j}`,
        title: `${pick(OMEN_ADJECTIVES)} ${pick(OMEN_NOUNS)}`,
        priority: PRIORITIES[Math.floor(rnd() * PRIORITIES.length)],
        dueMin: overdue ? -Math.floor(15 + rnd() * 240) : Math.floor(30 + rnd() * 480),
        overdue,
        dueScope: overdue ? "overdue" : "today",
      });
    }

    const noteCount = 2 + Math.floor(rnd() * 3);
    const notes = Array.from({ length: noteCount }, (_, j) => ({
      id: `lfn-${s}-${i}-${j}`,
      title: pick(LORE_NOTES),
      words: 40 + Math.floor(rnd() * 220),
      links: [],
    }));

    projects.push({
      id: `region-${s}-${i}`,
      name,
      accent: ACCENTS[i % ACCENTS.length],
      biome: BIOME_ORDER[i % BIOME_ORDER.length],
      tasks,
      notes,
    });
  }

  return projects;
}
