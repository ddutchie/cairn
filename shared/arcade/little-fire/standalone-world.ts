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

/** What is written over a foe's head has room for this many letters. */
export const OMEN_LENGTH = 14;

/** Foes are named two ways: what they are ("BONE HERALD"), or who they are ("SKOLL ASHMAW"). */
const OMENS = [
  {
    first: ["ASHEN", "CINDER", "RIME", "HOLLOW", "BONE", "EMBER", "FROST", "DUSK", "GHOST", "IRON", "BLEAK", "WILD",
      "GRIM", "BLIND", "PALE", "STARVED", "MOSS", "BARROW", "WINTER", "OATHLESS", "GNARLED", "SUNKEN", "RAVEN", "SOOT"],
    last: ["STALKER", "WARDEN", "HERALD", "REAVER", "MAW", "HUNTER", "SENTINEL", "WRAITH", "GNAWER",
      "THRALL", "DRAUGR", "PROWLER", "HOWLER", "THIEF", "LURKER", "REVENANT", "FANG", "WALKER", "SHADE", "CREEPER", "DROWNER", "WATCHER", "RAIDER", "SPAWN"],
  },
  {
    first: ["SKOLL", "HATI", "GRIMR", "YRSA", "HROK", "ULF", "SKADI", "GEIR", "RAGNA", "STYRR", "VIDAR", "HELGA",
      "BRANN", "ORM", "SIGRUN", "TYRFI", "KARI", "FENJA", "MENJA", "HRIM", "DAGNY", "KETIL", "ASKR", "GUNNR"],
    last: ["ASHMAW", "COLDHAND", "ONE-EYE", "BONEBITE", "NOFIRE", "WOLFSKIN", "BLACKTOE", "RIMEBORN", "COALEATER", "CROWFOOD", "NIGHTFOOT", "THE LEAN",
      "ICETOOTH", "ROTBEARD", "LONGCLAW", "THE MUTE", "EMBERSICK", "GRAVELEG", "SPLITLIP", "HEARTHBANE", "THE UNFED", "STONEJAW", "SMOKEEYE", "HALFDEAD"],
  },
] as const;

/** A foe's name from two draws; one already `used`, or too long to show, gives way to the next along. */
function omenName(a: number, b: number, used: Set<string>): string {
  const scaled = a * OMENS.length, { first, last } = OMENS[Math.floor(scaled)];
  const row = Math.floor((scaled % 1) * first.length), column = Math.floor(b * last.length);
  for (let k = 0; k < first.length * last.length; k++) {
    const name = `${first[(row + Math.floor(k / last.length)) % first.length]} ${last[(column + k) % last.length]}`;
    if (name.length > OMEN_LENGTH || used.has(name)) continue;
    used.add(name);
    return name;
  }
  return first[row];
}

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
  const usedNames = new Set<string>(), usedOmens = new Set<string>();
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
        title: omenName(rnd(), rnd(), usedOmens),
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
