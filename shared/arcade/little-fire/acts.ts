/**
 * The four acts of a run: three days each, with the third night of each act its
 * boss night. An act sets the weather for its days, and a card opens it at
 * dawn. Pure, so the clock, the HUD and the tests agree.
 *
 * Not built yet (see DESIGN.md "Planned: Acts"): mist and blizzard (Act I's and
 * Act III's mist days are breezes for now, Act IV's blizzard is snow), the
 * burned village, class skills and Valhalla (after night 12 the run goes on as
 * before, a Titan every third night).
 */
import type { ArcadeProject } from "../pixel/arcade-data";
import type { WeatherKind } from "./sim";

export interface Act {
  /** 1-based. */
  number: number;
  numeral: string;
  name: string;
  firstDay: number;
  /** The weather for each of the act's three days. */
  weather: readonly [WeatherKind, WeatherKind, WeatherKind];
  accent: string;
}

/** Days in each act. */
export const ACT_DAYS = 3;

export const ACTS: readonly Act[] = [
  { number: 1, numeral: "I", name: "THE CLEARING", firstDay: 1, weather: ["clear", "breeze", "breeze"], accent: "#ffb347" },
  { number: 2, numeral: "II", name: "THE BURNED VILLAGE", firstDay: 4, weather: ["clear", "squall", "storm"], accent: "#ff7a4a" },
  { number: 3, numeral: "III", name: "THE CAVERN", firstDay: 7, weather: ["breeze", "storm", "storm"], accent: "#a8d7ff" },
  { number: 4, numeral: "IV", name: "THE LONG WINTER", firstDay: 10, weather: ["snow", "snow", "snow"], accent: "#d6ecff" },
];

/** The last night of the last act: the Cinder Trial. */
export const FINAL_NIGHT = ACTS.length * ACT_DAYS;

/** The act a day belongs to; null once the four acts are over. */
export function actForDay(day: number): Act | null {
  if (day < 1 || day > FINAL_NIGHT) return null;
  return ACTS[Math.floor((day - 1) / ACT_DAYS)];
}

/** After the acts, the old four-day cycle carries on, with storms for squalls. */
const AFTER: readonly WeatherKind[] = ["clear", "breeze", "snow", "storm"];

export function actWeather(day: number): WeatherKind {
  const act = actForDay(day);
  return act ? act.weather[day - act.firstDay] : AFTER[(day - FINAL_NIGHT - 1) % AFTER.length];
}

/** Boss nights: the third night of each act, then every third night after. */
export function isBossNight(night: number): boolean {
  return night >= ACT_DAYS && night % ACT_DAYS === 0;
}

/** The night Act III's cavern guardian climbs out, if it still lives. */
export const GUARDIAN_NIGHT = 9;

/** The giant Titan closes Act II. */
export const GIANT_NIGHT = 6;
/** The giant's health and damage over an ordinary Titan's on the same night. */
export const GIANT_HP_MULT = 1.5;
export const GIANT_DAMAGE_MULT = 1.2;

/** What the boss bar calls tonight's boss. */
export function bossTitle(night: number): string {
  if (night === ACT_DAYS) return "A CONTENDER";
  if (night === GIANT_NIGHT) return "AN EVEN LARGER CONTENDER";
  if (night === FINAL_NIGHT) return "THE CINDER TRIAL";
  return "CINDER TITAN";
}

/** The night's boss, if any: a slain guardian leaves night 9 to the raiders. */
export function hasBossTonight(night: number, guardianSlain: boolean): boolean {
  return isBossNight(night) && !(night === GUARDIAN_NIGHT && guardianSlain);
}

/** The boss bar's shorter name, which leaves room for SLAM and ENRAGED. */
export function bossBarName(night: number): string {
  if (night === ACT_DAYS) return "CONTENDER";
  if (night === GIANT_NIGHT) return "GIANT TITAN";
  if (night === FINAL_NIGHT) return "CINDER TRIAL";
  return "CINDER TITAN";
}

/** The banner as night falls. */
export function nightBanner(night: number, guardianSlain = false): string {
  if (hasBossTonight(night, guardianSlain) && night <= FINAL_NIGHT) return `NIGHT ${night} · ${bossTitle(night)}`;
  return `NIGHT ${night} · PROTECT THE LITTLE FIRE`;
}

/** The card that opens an act: its name, a line of story, and what the act brings. */
export interface ActCard {
  kind: "act";
  title: string;
  accent: string;
  lines: string[];
  costs: string[];
}

/**
 * The card shown at dawn on an act's first day. Act I has none: the title
 * screen opens the run. A project's name sets the scene where it fits.
 */
export function actCard(act: Act, projects: readonly ArcadeProject[], guardian?: string): ActCard | null {
  const place = projects[0]?.name.toUpperCase();
  const title = `ACT ${act.numeral} · ${act.name}`;
  switch (act.number) {
    case 2:
      return {
        kind: "act", title, accent: act.accent,
        lines: [place ? `SMOKE RISES BEYOND THE ${place} BRIDGE. THE VILLAGE HAS BURNED.` : "SMOKE RISES DOWN THE VALLEY. THE VILLAGE HAS BURNED."],
        costs: ["RAIN, THEN A STORM ON NIGHT 6", "AN EVEN LARGER CONTENDER COMES FOR THE FIRE"],
      };
    case 3:
      return {
        kind: "act", title, accent: act.accent,
        lines: [`THE GROUND SHAKES. ${guardian ? `THE ${guardian}` : "THE CAVERN GUARDIAN"} HAS WOKEN BELOW.`],
        costs: [
          "WOUND IT IN THE CAVERN EACH DAY",
          "ALIVE AT DUSK ON DAY 9, IT CLIMBS OUT",
          "STORMS ON NIGHTS 8 AND 9",
        ],
      };
    case 4:
      return {
        kind: "act", title, accent: act.accent,
        lines: ["THE FIRST SNOW FALLS, AND THIS TIME IT STAYS."],
        costs: ["SNOW EVERY DAY: THE FIRE BURNS FASTER", "THE CINDER TRIAL ON NIGHT 12"],
      };
    default:
      return null;
  }
}
