/**
 * The places of the valley the hero knows, as the menu's WORLD page lists them: what
 * each is, which way it lies and how it does. `nextStep` reads the same list for the
 * one thing most worth doing now.
 */
import { gearBase, isWeapon, type EquipmentId } from "../equipment";
import type { EdgeEventKind, LittleFireSim, WandererCamp } from "../sim";
import { compassDir } from "./rim";

const DIR_WORDS: Record<string, string> = {
  N: "NORTH", NE: "NORTHEAST", E: "EAST", SE: "SOUTHEAST", S: "SOUTH", SW: "SOUTHWEST", W: "WEST", NW: "NORTHWEST",
};
/** What a trade or a gift does for the hero, said plainly. */
const CAMP_GIVES: Record<WandererCamp["id"], string> = {
  smith: "HIT AND CHOP HARDER", wayfarer: "WALK FASTER, MORE HEALTH", keeper: "A BIGGER FIRE", mystic: "WISPS GUARD THE FIRE", peddler: "A FAIR TRADE",
};
const EVENT_GIVES: Record<EdgeEventKind, string> = {
  meteor: "HIT HARDER FOR GOOD", waystone: "WALK FASTER, CARRY MORE", heartwood: "A BIGGER FIRE", lantern: "STRONGER TORCHES",
};
/** This close, the hero is there. */
const HERE = 60;
const GOOD = "#8dff9a", WARN = "#ffb347", BAD = "#ff6b84", QUIET = "#8b98bc", ASK = "#fff2a0";

export interface Place {
  id: string;
  name: string;
  accent: string;
  /** Unset for what is still to be found. */
  at?: { x: number; y: number };
  /** Which way from the hero, as a compass letter; empty when there. */
  dir: string;
  status: string;
  statusColor: string;
  /** Two lines about it, shown when it is chosen. */
  lines: readonly [string, string];
}

/** What to do next, and the page it is done or shown on. */
export interface NextStep {
  text: string;
  color: string;
  go: { gear: EquipmentId } | { place: string };
}

type World = Pick<LittleFireSim,
  | "hero" | "fire" | "npcs" | "rimNomad" | "fog" | "enemies" | "torches" | "phase" | "day" | "edgeEvent" | "edgeEventsClaimed"
  | "caveEntrance" | "hasAttemptedCave" | "realmSystem" | "npcUpgradeCost">;

const dirFrom = (s: World, x: number, y: number): string => {
  const dx = x - s.hero.x, dy = y - s.hero.y;
  return Math.hypot(dx, dy) < HERE ? "" : compassDir(dx, dy);
};
const raided = (s: World, camp: string): boolean =>
  s.enemies.some(e => e.hp > 0 && e.kind === "thief" && (e.brain as { campId?: string } | undefined)?.campId === camp);

export const dirWord = (dir: string): string => DIR_WORDS[dir] ?? "HERE";

export function placesOf(s: World): Place[] {
  const place = (id: string, name: string, accent: string, x: number, y: number, status: string, statusColor: string, lines: Place["lines"]): Place =>
    ({ id, name, accent, at: { x, y }, dir: dirFrom(s, x, y), status, statusColor, lines });
  const { fire, torches } = s;
  const fuel = fire.fuel / Math.max(1, fire.maxFuel);
  const list: Place[] = [place("hearth", "YOUR FIRE", "#ffb347", fire.x, fire.y,
    fuel > 0.5 ? "BURNING WELL" : fuel > 0.25 ? "BURNING LOW" : "NEEDS WOOD", fuel > 0.5 ? GOOD : fuel > 0.25 ? WARN : BAD,
    [`FUEL ${Math.ceil(fire.fuel)} OF ${fire.maxFuel}${torches.length ? ` · ${torches.length} ${torches.length === 1 ? "TORCH" : "TORCHES"}` : ""}`,
      s.edgeEventsClaimed ? `${s.edgeEventsClaimed} ${s.edgeEventsClaimed === 1 ? "GIFT" : "GIFTS"} FROM THE FOREST'S EDGE` : "KEEP IT LIT UNTIL DAWN"])];

  const root = s.realmSystem.root;
  if (root && s.realmSystem.rootOpen && !s.realmSystem.revealing) {
    const calls = s.realmSystem.rootCalls;
    list.push(place("tree", "WORLD TREE", "#c8b4ff", root.x, root.y, calls ? "OPEN TODAY" : "CLOSED FOR NOW", calls ? "#c8b4ff" : QUIET,
      ["CLIMB IT TO REACH OTHER REALMS", "OPEN BY DAY, ONE TRIP A DAY"]));
  }
  const ev = s.edgeEvent;
  if (ev && !ev.claimed) {
    list.push(place("event", ev.title.split(" ").at(-1)!, ev.accent, ev.x, ev.y, "ONLY TODAY", ASK, [ev.title, `GIVES: ${EVENT_GIVES[ev.kind]}`]));
  }
  const cave = s.caveEntrance;
  if (cave && s.phase === "day" && !s.hasAttemptedCave && s.fog.known(cave.x, cave.y)) {
    list.push(place("cave", "CAVE", "#a8eaff", cave.x, cave.y, "OPEN TODAY", "#a8eaff", ["FIGHT THROUGH IT FOR GEAR AND RELICS", "OPEN BY DAY, ONE TRIP A DAY"]));
  }
  let hidden = 0;
  for (const n of s.npcs) {
    if (!n.discovered && !s.fog.known(n.fireX, n.fireY)) { hidden++; continue; }
    const stack = n.stackFuel / Math.max(1, n.stackMax), attacked = raided(s, n.id), cost = s.npcUpgradeCost(n);
    const [status, color] = attacked ? ["UNDER ATTACK", BAD]
      : !n.level ? [`WANTS ${cost} WOOD`, ASK]
      : stack <= 0.25 ? ["NEEDS WOOD", BAD] : ["ALL WELL", GOOD];
    list.push(place(n.id, n.name, n.accent, n.fireX, n.fireY, status, color, [
      n.level ? `LEVEL ${n.level} OF ${n.maxLevel} · WOOD PILE ${Math.round(stack * 100)}%` : n.title.toUpperCase(),
      n.level < n.maxLevel ? `${cost} WOOD: ${CAMP_GIVES[n.id]}` : CAMP_GIVES[n.id],
    ]));
  }
  const nomad = s.rimNomad;
  if (nomad && (nomad.discovered || s.fog.known(nomad.fireX, nomad.fireY))) {
    list.push(place("bram", nomad.name, nomad.accent, nomad.fireX, nomad.fireY,
      nomad.tradedToday ? "TRADED TODAY" : `WANTS ${nomad.offerCost} WOOD`, nomad.tradedToday ? QUIET : ASK,
      ["A PEDDLER WHO MOVES EVERY DAWN", nomad.tradedToday ? "BACK TOMORROW WITH MORE" : `${nomad.offerCost} WOOD: ${nomad.offerLabel.toUpperCase()}`]));
  }
  if (hidden) {
    list.push({ id: "hidden", name: hidden === 1 ? "1 MORE CAMP" : `${hidden} MORE CAMPS`, accent: "#4a5470", dir: "", status: "NOT FOUND", statusColor: QUIET,
      lines: ["SOMEONE STILL CAMPS OUT THERE", "FOLLOW THE ROADS TO FIND THEM"] });
  }
  return list;
}

/** The one thing most worth doing in the valley now. `better` is gear in the pack that beats what is worn. */
export function nextStep(s: World & Pick<LittleFireSim, "heroClass">, better: EquipmentId | null): NextStep {
  const places = placesOf(s), get = (id: string) => places.find(p => p.id === id);
  const go = (p: Place) => p.dir ? `GO ${dirWord(p.dir)}` : "IT IS RIGHT HERE";
  const night = s.phase === "night";
  const fuel = s.fire.fuel / Math.max(1, s.fire.maxFuel);
  if (fuel <= 0.3) {
    return { text: s.hero.wood ? "YOUR FIRE IS LOW. TAKE IT WOOD" : "YOUR FIRE IS LOW. CHOP A TREE", color: BAD, go: { place: "hearth" } };
  }
  const attacked = s.npcs.map(n => get(n.id)).find(p => p?.status === "UNDER ATTACK");
  if (attacked) return { text: `${attacked.name} IS UNDER ATTACK. ${go(attacked)}`, color: BAD, go: { place: attacked.id } };
  if (night) return { text: "KEEP THE FIRE LIT UNTIL DAWN", color: WARN, go: { place: "hearth" } };
  const starving = s.npcs.map(n => get(n.id)).find(p => p?.status === "NEEDS WOOD");
  if (starving) return { text: `${starving.name} NEEDS WOOD. ${go(starving)}`, color: WARN, go: { place: starving.id } };
  if (s.phase === "dusk") return { text: "NIGHT IS NEAR. STOCK UP ON WOOD", color: WARN, go: { place: "hearth" } };
  const tree = get("tree");
  if (tree && s.realmSystem.rootNew) return { text: `THE WORLD TREE IS OPEN. ${go(tree)}`, color: tree.accent, go: { place: "tree" } };
  const event = get("event");
  if (event) return { text: `${event.name}, ONLY TODAY. ${go(event)}`, color: event.accent, go: { place: "event" } };
  const trade = s.npcs.find(n => get(n.id) && n.level < n.maxLevel && s.hero.wood >= s.npcUpgradeCost(n));
  if (trade) return { text: `${trade.name} WILL TRADE. ${go(get(trade.id)!)}`, color: trade.accent, go: { place: trade.id } };
  const cave = get("cave");
  if (cave) return { text: `THE CAVE IS OPEN. ${go(cave)}`, color: cave.accent, go: { place: "cave" } };
  if (better) {
    const name = gearBase(s.heroClass, better).name.toUpperCase();
    return { text: `TRY ${name}: ${isWeapon(better) ? "HITS HARDER" : "LESS HARM"}`, color: GOOD, go: { gear: better } };
  }
  if (get("hidden")) return { text: "EXPLORE. A CAMP IS STILL HIDDEN", color: ASK, go: { place: "hidden" } };
  return { text: "GATHER WOOD BEFORE NIGHT", color: ASK, go: { place: "hearth" } };
}
