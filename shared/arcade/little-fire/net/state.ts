/**
 * What of the game travels from the host to its guests, and how each piece is
 * watched. A guest builds the same valley, cavern or realm from the same seed,
 * so only what changes after that is listed here.
 */
import type { HeroClass } from "../models";
import type { RealmState } from "../systems/realm";
import type { LittleFireSim, StoryCard } from "../sim";
import type { Change, Rule, Shape } from "./mirror";

/** Ticks between looks at the state, and between position messages: fifteen a second. */
export const NET_EVERY = 4;

const only = (names: string, keys: Record<string, Rule> = {}): Shape => ({
  only: true, keys: { ...Object.fromEntries(names.split(" ").filter(Boolean).map(name => [name, NOTHING_SPECIAL])), ...keys },
});
const NOTHING_SPECIAL: Shape = {};
const skip = (names: string, keys: Record<string, Rule> = {}): Shape => ({
  keys: { ...Object.fromEntries(names.split(" ").map(name => [name, "skip" as const])), ...keys },
});
/** Positions of these go in the quick messages. */
const WALKS = { x: "born", y: "born", z: "born", yaw: "born" } as const;

const ENEMY = skip("vx vy speed aggroTimer prey steerDir steerTimer stuckTicks progress belowFloorTicks", WALKS);
const PROJECTILE = skip("volleyHits piercedFoe originX originY");

const SIM = only(
  "day cycleTick phase nightsSurvived treesChopped foesSlain tradesMade campTopUps furthestDist weather snowCover t animT score "
  + "state overFocus bossSpawnedTonight waveClearedTonight waveBudget edgeEvent edgeEventsClaimed upgrades boons fire rimNomad caveEntrance oathDay valhallaRun",
  {
    cleared: "whole", oaths: "whole",
    heroFall: skip("card"),
    npcs: { each: only("discovered level maxLevel say sayTimer sayDuration stackFuel stackMax yaw") },
    enemies: { list: true, each: ENEMY },
    projectiles: { list: true, each: PROJECTILE, drift: { x: "vx", y: "vy", z: "vz", life: -1 } },
    drops: { list: true, drift: { bob: 0.1, ttl: -1 } },
    torches: { list: true },
  },
);

export const PLAYER = only("weapon armor hasForgedWeapon gearClaimDay fallen lift chill healFxT skillShots", {
  gearRolls: "whole", relics: "whole", dropHop: "whole",
  finds: skip("sightKey sightRadius", { chestOffer: "whole", gearChoices: "whole" }),
  body: only("hp maxHp wood maxWood attackCd swingTimer forgedSwing hurtTimer knockdownTimer knockdownFrom knockGrace blinkCd dashTimer dashCd"),
});

const CAVE_MODE = only("caveAttempted caveRun guardian vault gearCache visitedRegions clearedRegions collectedKeys triggeredSideZones", {
  caveSeen: { grows: true }, caveGlimpsed: { grows: true }, guardianFoe: "foe",
});

const TRAPS: Rule = { each: only("state timer roll cycle sprung") };
const CAVE = only("index cleared", {
  gates: { each: only("unbarred") }, sideZones: { each: only("claimed") }, wards: { each: only("lit") }, springs: { each: only("used") },
  sluice: only("drained drainProgress"), traps: TRAPS,
  world: only("", { pots: { each: only("broken") }, secrets: { each: only("hits") } }),
});

const REALM_SYSTEM = only(
  "litPosts climbs gift lastTrip ratatoskrTalked rimeResinDay niflheimCleared jotunheimCleared hearthstoneLevel svartalfheimCleared grateLevel "
  + "muspelheimCleared muspelCoalUsed coalAt fewestFlares fewestWakes helheimCleared lastFallWood",
);

const FOES: Rule = { foes: true };
const ROOMS = skip("s r plan stage marks rooms tall posts broken looseKeys causeway", {
  gates: { each: only("open lift") }, boss: "foe", bearer: "foe", foes: FOES, watch: FOES, hurt: FOES, thaw: FOES, messenger: NOTHING_SPECIAL,
});

/** Where everyone is. A realm's name means its rooms; "camp" is the dream camp before them. */
export type Place = "valley" | "cave" | "camp" | RealmState["kind"];

export const placeOf = (sim: LittleFireSim): Place => sim.cave ? "cave" : !sim.realm ? "valley" : sim.realm.rooms ? sim.realm.kind : "camp";

/** What holds a group's world or asks it something. */
export interface Board {
  card: StoryCard | null;
  oaths: readonly string[] | null;
  votes: [number, number][];
  ask: { what: string; cost: string; by: number; yes: number[]; t: number; going: number | null } | null;
  /** Heroes nobody holds any more: nobody waits for their vote. */
  gone: number[];
}

export const boardOf = (sim: LittleFireSim): Board => {
  const { ask } = sim.trips;
  return {
    // A card of lore holds nobody: each reads their own.
    card: sim.storyCard && sim.storyCard.kind !== "lore" ? sim.storyCard : null,
    oaths: sim.oathChoices,
    votes: [...sim.votes],
    ask: ask && { what: ask.what, cost: ask.cost, by: ask.by.id, yes: [...ask.yes].map(p => p.id), t: ask.t, going: ask.going },
    gone: sim.players.filter(p => p.mind).map(p => p.id),
  };
};

export interface Root {
  name: string;
  /** The piece in this game, or null while there is none. */
  of: (sim: LittleFireSim) => object | null;
  rule: Shape;
  /** Looked at every so many looks. */
  every?: number;
}

const pieces = (sim: LittleFireSim) => sim as unknown as Record<string, Record<string, object>>;

/** Everything that is watched but the players, in the order it is applied: foes before what points at them. */
export const ROOTS: readonly Root[] = [
  { name: "sim", of: sim => sim, rule: SIM },
  { name: "trees", of: sim => placeOf(sim) === "valley" ? sim : null, rule: only("", { trees: { each: only("hp respawnTimer shake burn") } }), every: 2 },
  { name: "penguins", of: sim => pieces(sim).penguinSystem, rule: only("", { penguins: { list: true, each: { keys: WALKS } } }) },
  { name: "storm", of: sim => pieces(sim).stormSystem, rule: only("gustCd gustWarn windbreak") },
  { name: "village", of: sim => sim.village, rule: only("burned refuge noteRead", { cottages: { each: only("", { beams: { each: only("hp wood shake") } }) } }), every: 2 },
  { name: "caveMode", of: sim => pieces(sim).caveMode, rule: CAVE_MODE },
  { name: "cave", of: sim => sim.cave, rule: CAVE },
  { name: "realmSystem", of: sim => pieces(sim).realmSystem, rule: REALM_SYSTEM },
  { name: "realm", of: sim => sim.realm, rule: skip("stage rooms marks") },
  { name: "rooms", of: sim => sim.realm?.rooms ?? null, rule: ROOMS },
  { name: "stage", of: sim => sim.realm?.stage ?? null, rule: only("", { traps: TRAPS, world: only("", { pots: { each: only("broken") } }) }) },
];
export const BOARD: Shape = { keys: { card: "whole", oaths: "whole", votes: "whole", gone: "whole", ask: { keys: { yes: "whole" } } } };

/** Ground that gave way, rose or was laid bare: tiles and their new height. */
export interface Ground { collapses: number; z: [number, number][]; bare?: number[] }

/** Something that happened, for guests to see or hear: `to` is for one player only. */
export type Tap = [kind: string, ...args: unknown[]];

/** The host's guaranteed message: the state's changes, and what happened, up to `tick`. */
export interface StateMessage {
  tick: number;
  /** Everyone has gone here, and stands so. Everything below is then sent afresh. */
  place?: { to: Place; at: [x: number, y: number, z: number, yaw: number][] };
  ground?: Ground;
  roots?: Record<string, Change>;
  players?: Record<number, Change>;
  board?: Change;
  taps?: Tap[];
}

/** Seconds of the run a quick message describes; numbers to a tenth, which is finer than a pixel. */
export interface MovesMessage {
  tick: number;
  /** Per player: the last input used, exactly where it left them, their yaw, swing and knockdown. */
  used: Record<number, [n: number, x: number, y: number, yaw: number, swing: number, knocked: number]>;
  heroes: number[][];
  /** id, x, y, z, yaw, over and over. */
  foes: number[];
  penguins: number[];
}

/** One tick of a player's steering: direction in hundredths, whether it is a drag or stick, and a dash's direction. */
export type Steer = [x: number, y: number, drag: 0 | 1, dash?: [x: number, y: number]];

/** Begin the run every device plays: the same valley from the same seed, the same players in the same seats. */
export function seatPlayers(sim: LittleFireSim, seed: number, classes: readonly HeroClass[], mine: number): void {
  const fixed = sim.standaloneSeed;
  sim.standaloneSeed = seed;
  sim.startGame(classes[0]);
  sim.standaloneSeed = fixed;
  for (const heroClass of classes.slice(1)) sim.addPlayer(heroClass);
  const me = sim.players[mine];
  sim.local = me;
  sim["me"] = me;
  sim.hero = me.body;
}
