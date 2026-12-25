/**
 * Valhalla's oaths. After Act IV the run carries on, and each dawn offers
 * three oaths: hardships sworn for the rest of the run, each raising the
 * score multiplier. Refusing all three is allowed.
 */
import { mulberry32 } from "../pixel/terrain";
import { FINAL_NIGHT } from "./acts";

export type OathId = "no-torches" | "swift-foes" | "hungry-fire" | "glass-hero" | "dark-nights" | "lone-road"
  | "cold-hearth" | "no-bridges" | "open-ground" | "lantern-bearer" | "bound-ember";

export interface Oath {
  id: OathId;
  name: string;
  /** The hardship, short enough for one line of the panel. */
  line: string;
  /** What it adds to the score multiplier. */
  bonus: number;
  /** Who would swear it, in a few words: the card's flavour line. */
  quote: string;
}

/** How heavy an oath is, by its bonus: the card's frame and label (after Hades' boon rarities). */
export type OathTier = "light" | "heavy" | "dire";
export function oathTier(oath: Oath): OathTier {
  return oath.bonus >= 0.6 ? "dire" : oath.bonus >= 0.3 ? "heavy" : "light";
}

/** Oaths that cover the same ground: once one is sworn, the other is not offered. */
const EXCLUSIVE: readonly [OathId, OathId][] = [["no-torches", "lantern-bearer"]];

export const OATHS: readonly Oath[] = [
  { id: "no-torches", name: "NO TORCHES", line: "YOUR TORCHES GUTTER OUT", bonus: 0.25, quote: "LET THE DARK COME CLOSE" },
  { id: "swift-foes", name: "SWIFT FOES", line: "FOES MOVE 20% FASTER", bonus: 0.3, quote: "LET THEM RUN" },
  { id: "hungry-fire", name: "HUNGRY FIRE", line: "THE FIRE BURNS 25% FASTER", bonus: 0.3, quote: "LET IT EAT" },
  { id: "dark-nights", name: "DARK NIGHTS", line: "A THIRD MORE RAIDERS", bonus: 0.3, quote: "LET THEM ALL COME" },
  { id: "lone-road", name: "LONE ROAD", line: "NO CAMP WILL TRADE", bonus: 0.25, quote: "I NEED NO ONE" },
  { id: "glass-hero", name: "GLASS HERO", line: "ONE HIT POINT, DOUBLE DAMAGE", bonus: 1, quote: "ONE MISTAKE, AND IT ENDS" },
  { id: "cold-hearth", name: "COLD HEARTH", line: "NO FEEDING THE FIRE AT NIGHT", bonus: 0.35, quote: "STOCK IT BY DAY, OR LOSE IT" },
  { id: "no-bridges", name: "NO BRIDGES", line: "THE BRIDGES ARE BARRED AT NIGHT", bonus: 0.3, quote: "BE HOME BY DUSK" },
  { id: "open-ground", name: "OPEN GROUND", line: "NO WINDBREAKS", bonus: 0.2, quote: "LET THE STORM HAVE IT" },
  { id: "lantern-bearer", name: "LANTERN BEARER", line: "NO TORCHES, BUT YOU CARRY A LIGHT", bonus: 0.2, quote: "THE LIGHT GOES WHERE I GO" },
  { id: "bound-ember", name: "BOUND EMBER", line: "THE HEARTH BURNS INSIDE THE TREE", bonus: 0.35, quote: "HOME DOES NOT WAIT" },
];

export const OATH_BY_ID = Object.fromEntries(OATHS.map(o => [o.id, o])) as Record<OathId, Oath>;

/** The oaths' effects. */
export const SWIFT_FOES_SPEED = 1.2;
export const HUNGRY_FIRE_BURN = 1.25;
export const DARK_NIGHTS_RAIDERS = 4 / 3;
export const GLASS_HERO_DAMAGE = 2;

/** Whether `day` is in Valhalla: after the Cinder Trial on the last night of Act IV. */
export function inValhalla(day: number): boolean {
  return day > FINAL_NIGHT;
}

/** The score multiplier the sworn oaths give. */
export function oathMultiplier(sworn: readonly OathId[]): number {
  return Math.round((1 + sworn.reduce((m, id) => m + OATH_BY_ID[id].bonus, 0)) * 100) / 100;
}

/**
 * The three oaths offered at dawn on `day` (fewer once most are sworn), from
 * the run's seed, so a resumed run is offered the same.
 */
export function oathOffer(seed: number, day: number, sworn: readonly OathId[]): OathId[] {
  const rand = mulberry32((seed ^ Math.imul(day, 0x9e3779b1)) >>> 0);
  const barred = new Set(EXCLUSIVE.flatMap(([a, b]) => sworn.includes(a) ? [b] : sworn.includes(b) ? [a] : []));
  const left = OATHS.map(o => o.id).filter(id => !sworn.includes(id) && !barred.has(id));
  for (let i = left.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [left[i], left[j]] = [left[j], left[i]];
  }
  return left.slice(0, 3);
}
