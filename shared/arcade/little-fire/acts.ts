/**
 * The four acts of a run: three days each, with the third night of each act its
 * boss night. An act sets the weather for its days, and a card opens it at
 * dawn. Pure, so the clock, the HUD and the tests agree.
 *
 * After night 12 comes Valhalla (`epilogueCard`, `valhallaLine`, and the
 * oaths in `oaths.ts`), with a Titan every third night; class skills arrive
 * with the acts (`skills.ts`).
 */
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
  { number: 1, numeral: "I", name: "THE CLEARING", firstDay: 1, weather: ["clear", "breeze", "mist"], accent: "#ffb347" },
  { number: 2, numeral: "II", name: "THE BURNED VILLAGE", firstDay: 4, weather: ["ash", "squall", "storm"], accent: "#ff7a4a" },
  { number: 3, numeral: "III", name: "THE CAVERN", firstDay: 7, weather: ["mist", "storm", "storm"], accent: "#a8d7ff" },
  { number: 4, numeral: "IV", name: "THE LONG WINTER", firstDay: 10, weather: ["snow", "snow", "blizzard"], accent: "#d6ecff" },
];

/** The last night of the last act: the Cinder Trial. */
export const FINAL_NIGHT = ACTS.length * ACT_DAYS;

/** The act a day belongs to; null once the four acts are over. */
export function actForDay(day: number): Act | null {
  if (day < 1 || day > FINAL_NIGHT) return null;
  return ACTS[Math.floor((day - 1) / ACT_DAYS)];
}

/** After the acts, the old four-day cycle carries on, with storms for squalls. */
const AFTER: readonly WeatherKind[] = ["clear", "mist", "snow", "storm", "blizzard"];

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
  /** The class skill the act brings (`skills.ts`). */
  skill?: { name: string; line: string };
}

/** What an act's card can name: the village's direction (Act I), the guardian (Act III), the act's class skill. */
export interface ActCardDetail {
  villageDir?: string;
  guardian?: string;
  /** The cavern guardian is dead (Act IV's card tells of the ember it kept). */
  guardianSlain?: boolean;
  skill?: { name: string; line: string };
}

/**
 * The card shown at dawn on an act's first day. Act I's opens a new run,
 * after the title screen (a resumed run shows none).
 */
export function actCard(act: Act, detail: ActCardDetail = {}): ActCard | null {
  const card = actCardText(act, detail);
  if (card && detail.skill) card.skill = { name: detail.skill.name, line: detail.skill.line };
  return card;
}

/** Compass points in full, for a sentence. */
const WINDS: Record<string, string> = {
  N: "NORTH", NE: "NORTHEAST", E: "EAST", SE: "SOUTHEAST", S: "SOUTH", SW: "SOUTHWEST", W: "WEST", NW: "NORTHWEST",
};

function actCardText(act: Act, detail: ActCardDetail): ActCard | null {
  const title = `ACT ${act.numeral} · ${act.name}`;
  const { guardian, villageDir } = detail;
  switch (act.number) {
    case 1:
      return {
        kind: "act", title, accent: act.accent,
        lines: ["A LITTLE FIRE IN A CLEARING: THE LAST WARM HEARTH IN THE VALLEY. KEEP IT ALIVE."],
        costs: [
          "CHOP BY DAY · FEED THE FIRE BEFORE DUSK",
          villageDir ? `BRAM TRADES IN THE VILLAGE TO THE ${WINDS[villageDir] ?? villageDir}` : "BRAM TRADES IN THE VILLAGE",
          "A TITAN COMES ON NIGHT 3",
        ],
      };
    case 2:
      return {
        kind: "act", title, accent: act.accent,
        lines: ["RAIDERS BURNED THE VILLAGE IN THE NIGHT, HUNTING FOR WARMTH. BRAM GOT OUT, AND WANDERS THE RIM NOW."],
        costs: [
          "SALVAGE BEAMS FROM THE RUINS · MIND THE EMBERS",
          "RAIDERS COME FROM THE RUINS",
          "THE WORLD TREE'S ROOT HAS OPENED ON THE RIM",
          "A STORM, AND A GIANT TITAN, ON NIGHT 6",
        ],
      };
    case 3:
      return {
        kind: "act", title, accent: act.accent,
        lines: [`THE GROUND SHAKES. ${guardian ? `THE ${guardian}` : "THE CAVERN GUARDIAN"} HAS WOKEN BELOW, STILL GUARDING THE FIRST EMBER.`],
        costs: [
          "WOUND IT IN THE CAVERN EACH DAY",
          "ALIVE AT DUSK ON DAY 9, IT CLIMBS OUT",
          "STORMS ON NIGHTS 8 AND 9",
        ],
      };
    case 4:
      return {
        kind: "act", title, accent: act.accent,
        lines: [detail.guardianSlain
          ? "THE FIRST SNOW FALLS, AND THIS TIME IT STAYS. THE FIRST EMBER BURNS IN YOUR FIRE NOW: THE LAST WARMTH IN THE VALLEY."
          : "THE FIRST SNOW FALLS, AND THIS TIME IT STAYS. YOUR FIRE IS THE LAST WARMTH IN THE VALLEY."],
        costs: ["SNOW EVERY DAY: THE FIRE BURNS FASTER", "THE CINDER TRIAL ON NIGHT 12"],
      };
    default:
      return null;
  }
}

/** What the run did, for its epilogue. */
export interface RunTally {
  trees: number;
  foes: number;
  trades: number;
  guardianSlain: boolean;
}

/**
 * The run's ending: dawn on day 13, after the Cinder Trial and before the
 * VALHALLA card. One line closes the story; the rest is what the run did.
 */
export function epilogueCard(t: RunTally): ActCard {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return {
    kind: "act",
    title: "THE TWELFTH DAWN",
    accent: "#ffd27a",
    lines: [t.guardianSlain
      ? "TWELVE NIGHTS, AND THE LITTLE FIRE NEVER WENT OUT. THE FIRST EMBER BURNS IN IT NOW, AND THE VALLEY IS WARM AGAIN."
      : "TWELVE NIGHTS, AND THE LITTLE FIRE NEVER WENT OUT. THE VALLEY IS WARM AGAIN."],
    costs: [
      `${plural(t.trees, "TREE", "TREES")} FELLED FOR THE FIRE`,
      `${plural(t.foes, "RAIDER", "RAIDERS")} TURNED BACK`,
      t.trades > 0 ? `${plural(t.trades, "TRADE", "TRADES")} WITH THE CAMPS` : "NOT ONE TRADE: THE FIRE WAS YOURS ALONE",
    ],
  };
}

/**
 * The run's story, a line each dawn (days 2 to 12; the act cards carry days
 * 1, 4, 7 and 10, and Valhalla's card day 13). Who keeps the valley's last
 * fire, and why the dark hunts it: the raiders are fires fed until nothing
 * was left, the first fire burns below in the cavern, and its old Keeper
 * guards it still. The line rides on the dawn banner after the day's news.
 */
export function dawnLine(day: number, guardianSlain = false): string | null {
  switch (day) {
    case 2: return "BRAM SAYS A FIRE ONCE BURNED IN EVERY CAMP. NOW THERE IS YOURS";
    case 3: return "THE WANDERERS TELL OF A KEEPER WHO TENDED THE FIRST FIRE, DEEP BELOW THE VALLEY";
    case 5: return "WHAT HUNTS YOU WAS FIRE ONCE: EMBERS FED UNTIL NOTHING WAS LEFT";
    case 6: return "LYRA SAYS THE TITANS ARE NOT SENT. THEY ARE DRAWN TO WARMTH, LIKE MOTHS";
    case 8: return guardianSlain
      ? "THE FIRST EMBER WARMS YOUR PACK. THE CAVERN IS QUIET"
      : "ORIN READS THE OLD STONES: THE KEEPER WENT DOWN TO THE FIRST FIRE, AND NEVER CAME BACK UP";
    case 9: return guardianSlain
      ? "VELA KNOWS THE EMBER'S LIGHT. IT WAS THE KEEPER'S, AND NOW IT IS YOURS"
      : "THE GUARDIAN DOES NOT DIE. IT REMEMBERS, AND IT IS TIRED";
    case 11: return "THE PENGUINS COME IN FROM THE COLD. EVERYTHING COMES TO THE FIRE NOW";
    case 12: return "BRAM WALKS THE RIM WITH HIS LANTERN. HE MEANS TO GO HOME IN THE SPRING";
    default: return null;
  }
}

/**
 * Valhalla's story, a line each dawn after the oath (days 13 on, round again):
 * the keeper who stayed. One names a cottage of the burned village, from the
 * workspace's notes.
 */
export function valhallaLine(day: number, cottage?: string): string {
  const lines = [
    "SPRING COMES TO THE VALLEY. THE DARK DOES NOT CARE",
    cottage ? `BRAM REBUILDS ${cottage}, ONE BEAM AT A TIME` : "BRAM REBUILDS THE VILLAGE, ONE BEAM AT A TIME",
    "THE OLD KEEPER KEPT THIS FIRE FOR A HUNDRED WINTERS. THEY SAY HE NEVER SLEPT",
    "THE WANDERERS NAME THEIR CHILDREN AFTER YOU NOW",
    "EVERY OATH IS A LOG ON THE FIRE: IT BURNS BRIGHTER, AND FASTER",
    "THE PENGUINS STAYED. THEY KNOW A GOOD FIRE",
  ];
  return lines[(Math.max(1, day) - 1) % lines.length];
}

/** What `storySoFar` needs to tell a run's story as it happened. */
export interface StoryHistory {
  /** The day the guardian fell; dawns after it tell of the ember won. */
  guardianSlainDay?: number;
  /** The village's first cottage, named in some of Valhalla's lines. */
  cottage?: string;
  /** A Valhalla-mode run swears an oath every dawn from the first, each with a line of story. */
  valhallaRun?: boolean;
  /** The last day an oath was sworn or refused; that dawn's line has been told. */
  oathDay?: number;
}

/**
 * The story so far, for the runestone by camp: each act's opening line and
 * every dawn's line up to `day`, with Valhalla's lines where their oaths were
 * sworn. Built from saved state, so a resumed run reads the same.
 */
export function storySoFar(day: number, history: StoryHistory = {}): string[] {
  const { guardianSlainDay, cottage, valhallaRun, oathDay = day } = history;
  const lines: string[] = [];
  const last = Math.min(day, FINAL_NIGHT);
  for (let d = 1; d <= last; d++) {
    const guardianSlain = guardianSlainDay !== undefined && d > guardianSlainDay;
    const act = actForDay(d);
    if (act && act.firstDay === d) {
      const card = actCardText(act, { guardianSlain });
      if (card?.lines[0]) lines.push(card.lines[0]);
    }
    const line = dawnLine(d, guardianSlain);
    if (line) lines.push(line);
    if (valhallaRun && d <= oathDay) lines.push(valhallaLine(d, cottage));
  }
  for (let d = FINAL_NIGHT + 1; d <= day; d++) lines.push(valhallaLine(d, cottage));
  return lines;
}
