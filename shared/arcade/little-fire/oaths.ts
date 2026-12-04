/**
 * Valhalla's oaths. After Act IV the run carries on, and each dawn offers
 * three oaths: hardships sworn for the rest of the run, each raising the
 * score multiplier. Refusing all three is allowed.
 */
import { mulberry32 } from "../pixel/terrain";
import { FINAL_NIGHT } from "./acts";

export type OathId = "no-torches" | "swift-foes" | "hungry-fire" | "glass-hero" | "dark-nights" | "lone-road";

export interface Oath {
  id: OathId;
  name: string;
  /** The hardship, short enough for one line of the panel. */
  line: string;
  /** What it adds to the score multiplier. */
  bonus: number;
}

export const OATHS: readonly Oath[] = [
  { id: "no-torches", name: "NO TORCHES", line: "YOUR TORCHES GUTTER OUT", bonus: 0.25 },
  { id: "swift-foes", name: "SWIFT FOES", line: "FOES MOVE 20% FASTER", bonus: 0.3 },
  { id: "hungry-fire", name: "HUNGRY FIRE", line: "THE FIRE BURNS 25% FASTER", bonus: 0.3 },
  { id: "dark-nights", name: "DARK NIGHTS", line: "A THIRD MORE RAIDERS", bonus: 0.3 },
  { id: "lone-road", name: "LONE ROAD", line: "NO CAMP WILL TRADE", bonus: 0.25 },
  { id: "glass-hero", name: "GLASS HERO", line: "ONE HIT POINT, DOUBLE DAMAGE", bonus: 1 },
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
  const left = OATHS.map(o => o.id).filter(id => !sworn.includes(id));
  for (let i = left.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [left[i], left[j]] = [left[j], left[i]];
  }
  return left.slice(0, 3);
}
