/**
 * A saved run of A Little Fire, and the checks a host's stored copy must pass
 * before it is offered on the title screen.
 *
 * A save holds only what the world cannot rebuild. The world itself is
 * regenerated from the projects the run started with (kept in the save, since
 * the workspace may have changed since), and the save then puts back what the
 * run changed: the hero, the fire, chopped trees, camp levels, torches and so on.
 * The sim makes and applies saves (`snapshotRun` / `restoreRun` on the sim);
 * this file owns their shape.
 */
import type { OathId } from "./oaths";
import type { OwnedRelic } from "./relics";
import type { ArcadeProject } from "../pixel/arcade-data";
import type { EquipmentId, ArmorId, GearRoll, WeaponId } from "./equipment";
import type { HeroClass } from "./models";
import type { EdgeEventKind, LittleFireSim, RimNomad, TorchWard, WoodDrop, EdgeEvent, WeatherKind } from "./sim";
import type { Penguin } from "./systems/penguins";
import type { Windbreak } from "./systems/storm";
import type { GuardianState } from "./systems/cave";
import type { Village } from "./systems/village";
import type { RealmSave } from "./systems/realm";

/**
 * Bump whenever the shape or meaning of a save changes, and add the step that
 * upgrades the version before it to `MIGRATIONS`. A new field that an older
 * save can do without is optional instead, and needs no bump. A field added to
 * the hero, the fire, the upgrades or the boons needs neither: the sim lays a
 * save's copy over a new run's, so a missing field keeps its default.
 */
export const SAVE_VERSION = 1;

/** A save as stored by some version: only its `v` is known. */
type AnySave = Record<string, unknown> & { v: number };

/**
 * Steps that upgrade a save, keyed by the version they upgrade from: the step
 * at `n` takes a version `n` save to version `n + 1`. A step returns null
 * when the old save cannot be mapped (it is then cleared, with a note).
 * Keep every step: a player may come back after several versions.
 */
export const MIGRATIONS: Record<number, (save: AnySave) => AnySave | null> = {};

/**
 * Upgrades a stored save to `SAVE_VERSION`, one step at a time; null when it
 * comes from a newer build, or a step is missing or gives up.
 */
export function migrateSave(raw: AnySave, steps = MIGRATIONS, target = SAVE_VERSION): AnySave | null {
  let save: AnySave | null = raw;
  while (save && save.v < target) {
    const step: ((s: AnySave) => AnySave | null) | undefined = steps[save.v];
    if (!step) return null;
    const from: number = save.v;
    save = step(save);
    if (save && save.v !== from + 1) save = { ...save, v: from + 1 };
  }
  return save && save.v === target ? save : null;
}

/** Taken at dawn (the checkpoint) or during the day (when the player leaves, and every so often). */
export type SaveKind = "dawn" | "day";

/** A chopped or damaged tree: `[id, hp, respawnTimer]`. Untouched trees come back from the seed. */
export type TreeChange = [id: number, hp: number, respawnTimer: number];

/** What a wanderer camp gains during a run. Where it stands comes from the seed. */
export interface SavedCamp {
  id: string;
  level: number;
  maxLevel: number;
  stackFuel: number;
  discovered: boolean;
}

export interface LittleFireSave {
  v: typeof SAVE_VERSION;
  kind: SaveKind;
  /** The projects the run's world was built from, which may no longer match the workspace. */
  projects: ArcadeProject[];
  heroClass: HeroClass;
  day: number;
  phase: "day" | "dusk";
  cycleTick: number;
  nightsSurvived: number;
  weather: WeatherKind;
  snowCover: number;
  score: number;
  treesChopped: number;
  foesSlain: number;
  tradesMade: number;
  campTopUps: number;
  furthestDist: number;
  edgeEventsClaimed: number;
  t: number;
  nextId: number;
  /** The gameplay random generator's state, so a loaded save rolls the same way every time. */
  rand: number;
  caveRun: number;
  caveAttempted: boolean;
  caveEntrance: { x: number; y: number; z: number } | null;
  /** Before relics: the one chest reward carried, read by name into the first relic. */
  caveReward?: { name?: string } | null;
  /** The cave relics carried (optional; none until a chest). */
  relics?: OwnedRelic[];
  weapon: WeaponId;
  armor: ArmorId;
  selectedItem: EquipmentId;
  hasForgedWeapon: boolean;
  gearRolls?: GearRoll[];
  gearClaimDay?: number;
  /** Outfits unlocked by the first dawn in saves that predate cave loot. */
  legacyArmor?: ArmorId[];
  taskCursor: number;
  wispCd: number;
  lastEdgeKind: EdgeEventKind | null;
  prevNomadQuad: number;
  hero: LittleFireSim["hero"];
  fire: LittleFireSim["fire"];
  upgrades: LittleFireSim["upgrades"];
  boons: LittleFireSim["boons"];
  trees: TreeChange[];
  camps: SavedCamp[];
  torches: TorchWard[];
  drops: WoodDrop[];
  penguins: Penguin[];
  penguinSpawnCd: number;
  edgeEvent: EdgeEvent | null;
  /** The first meteor reveal was already played or skipped. */
  meteorShown?: boolean;
  rimNomad: RimNomad | null;
  /**
   * Storm state (added after v1 shipped, so a v1 save from before storms has
   * neither and loads with no windbreak and the first gust's default wait).
   */
  windbreak?: Windbreak | null;
  gustCd?: number;
  /** Act III's cavern guardian, once it has woken (optional for the same reason). */
  guardian?: GuardianState | null;
  /** The World Tree: rune posts lit on the Bifröst, climbs, and Heimdall's gift for tonight (optional; none before Act II). */
  realm?: RealmSave;
  /** The village as the run left it (optional for the same reason; a save without it rebuilds it from the seed). */
  village?: Village | null;
  /** The overlay map's fog of war, as hex (optional; a save without it starts the fog afresh). */
  fog?: string;
  /** Valhalla's sworn oaths (optional; none before Valhalla). */
  oaths?: OathId[];
  /** A run started from the title in Valhalla mode: oaths from the first dawn. */
  valhallaRun?: boolean;
  /**
   * The last day whose dawn oath was sworn or refused (optional; a save
   * without it counts its day as answered). A dawn save made before the
   * answer reopens the offer when the run is picked up again.
   */
  oathDay?: number;
  /** This player has reached Valhalla before (kept by every save, and by `ValhallaRecord` between runs). */
  valhalla?: true;
  /** Classes that have cleared the Cinder Trial (kept across runs and app launches for mastery pennants). */
  mastered?: HeroClass[];
}

/** What is stored between runs once a player has reached Valhalla or mastered a class, in place of no save at all. */
export interface ValhallaRecord {
  v: typeof SAVE_VERSION;
  kind: "record";
  valhalla?: true;
  mastered?: HeroClass[];
}

/** Whether a stored value (a run or a record) says Valhalla has been reached. */
export function hasReachedValhalla(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && (raw as { valhalla?: unknown }).valhalla === true;
}

/** Validated mastered classes from a stored run or record. */
export function readMasteredClasses(raw: unknown): HeroClass[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (raw as { mastered?: unknown }).mastered;
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is HeroClass => CLASSES.includes(c as HeroClass));
}

/** What a host's stored value turned out to be. */
export type SaveCheck =
  | { status: "ok"; save: LittleFireSave }
  /** A save that cannot be upgraded (from a newer build, or a change with no mapping): tell the player once, then clear it. */
  | { status: "stale" }
  | { status: "none" };

const CLASSES: readonly HeroClass[] = ["range", "magic", "melee", "keeper"];

/** Checks a stored value before it is trusted. Anything not shaped like a save counts as no save. */
export function checkSave(raw: unknown): SaveCheck {
  if (!raw || typeof raw !== "object") return { status: "none" };
  const stored = raw as Partial<LittleFireSave>;
  if (typeof stored.v !== "number") return { status: "none" };
  if ((stored as { kind?: unknown }).kind === "record") return { status: "none" };
  const migrated = migrateSave(stored as AnySave);
  if (!migrated) return { status: "stale" };
  const save = migrated as Partial<LittleFireSave>;
  if (save.village && save.village.layout !== "longhouse") return { status: "stale" };
  const shaped = (save.kind === "dawn" || save.kind === "day") && Array.isArray(save.projects) && save.projects.length > 0 &&
    CLASSES.includes(save.heroClass as HeroClass) && Number.isFinite(save.day) && (save.day ?? 0) >= 1 &&
    !!save.hero && !!save.fire && Array.isArray(save.trees) && Array.isArray(save.camps);
  return shaped ? { status: "ok", save: save as LittleFireSave } : { status: "stale" };
}

/** A plain copy, so a save never shares objects with the running sim. */
export function cloneSave<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
