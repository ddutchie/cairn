/**
 * The Workspace: an idle pixel office that mirrors the open workspace. The
 * workspace is one room; each project is a desk whose paper pile grows with
 * its open tasks and whose book pile grows with its notes. The people cards
 * are assigned to sit at the desks they're busiest on and run small errands.
 * Clicking a desk opens that project from above: its board, or its notes.
 *
 * It never changes the workspace. A click on a card or note emits an `open`
 * event and the host shows the real thing. `setData` swaps in a fresh snapshot
 * whenever the workspace changes, keeping the workers where they are.
 */

import { clip, textWidth } from "../pixel/font";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { ParticleBatch } from "../pixel/particles";
import { mulberry32 } from "../pixel/terrain";
import { fnv1a } from "../pixel/hash";
import { tickerDuration } from "../pixel/ui";
import { CONTRACTOR, DEMO_OFFICE, assigneeLabel, officeTitle, PLANT_MILESTONE, type OfficeData, type OfficeProject } from "./data";
import { burstLabel, diffOffice, FLURRY, groupChanges, type Burst, type OfficeChange } from "./events";
import { CAIRN_TRAY, SOFA_D, SOFA_W, inRect, layoutDesk, layoutFloor, layoutWeek, routeFree, type Desk, type DeskTab, type DeskView, type FloorLayout, type Pt, type Rect, type Ref, type SpotKind, type WeekView } from "./layout";
import { bucketWeek, toDateKey, weekDates, withDemoDates, type WeekDay } from "./week";
import { AWAY_MS, makeRecap, recapLine, seeOffice, type OfficeSeen, type Recap } from "./recap";
import { projectOfRef, type AgentStep, type AgentTask, type RobotPose, doingFor, POSE_LABEL } from "./agents";
import { type Look, lookFor, castLooks, workerKey } from "./character-looks";

export { type Look, type HairStyle, lookKey, workerKey, lookFor, castLooks } from "./character-looks";

export interface OfficeSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  office?: OfficeData;
  best?: number;
  seed?: number;
  /** Previously unlocked decor (host-persisted); new unlocks set decorDirty. */
  decor?: string[];
  /** The office when this device last saw you in it (host-persisted); updates set seenDirty. */
  seen?: OfficeSeen | null;
  /** Wall-clock source for the clock and daylight (tests pass a fixed one). */
  clock?: () => Date;
}

export type OfficeEvent = { k: "open"; ref: Ref } | { k: "openAgent"; session?: string };

export interface Worker {
  holder: string;
  look: Look;
  /** Desk index (into the office's projects) and where at it. */
  desk: number;
  spot: "seat" | "side";
  x: number;
  y: number;
  path: Pt[];
  mode: "sit" | "walk" | "stay";
  timer: number;
  /** Steps until this seated worker crumples another sheet (toss heartbeat). */
  tossIn: number;
  homeward: boolean;
  /** Walking out through the entrance at dusk, or in from it at dawn. */
  leaving: boolean;
  arriving: boolean;
  /** Leaving by day: their last card here is finished. */
  off?: boolean;
  /** Last walking direction, for facing. */
  dx: number;
  dy: number;
  layoutKey: string;
  /** What the current walk is for: kept until they're back at their desk. */
  errand: Errand | null;
  /** A line they're saying, and the frame they started. */
  say: { text: string; t0: number } | null;
  /** Staying late after dark: their desk has overdue work. */
  late: boolean;
  /** Frame a celebration started (a few hops). */
  hop: number;
  /** Frame a chair spin started (seated idle break). */
  spinAt: number;
  /** Frame until which a seated worker is taking a brief stretch break. */
  stretchUntil: number;
  /** Cooldown ticks before bumping another overloaded desk stack / coffee stumble. */
  bumpCd: number;
  /** Ultimate destination of the current walk (for re-routing when the floor re-lays). */
  dest: Pt | null;
}

/** Why a worker left their desk. */
export type Errand =
  | { k: "coffee" }
  | { k: "chat"; text: string }
  | { k: "water"; plant: number }
  | { k: "print"; project: string }
  | { k: "deliver"; project: string }
  | { k: "visit"; desk: number }
  | { k: "stack" }
  | { k: "rest"; seat: number }
  /** Taking `n` finished cards to the done board. */
  | { k: "pin"; project: string; n: number; color: string }
  | { k: "unjam"; project: string }
  | { k: "tidy"; messId: number };

/** Anyone who walks the floor along a path. */
interface Walker {
  x: number;
  y: number;
  path: Pt[];
  dx: number;
  dy: number;
  /** Ultimate destination of the current walk (for re-routing when the floor re-lays). */
  dest: Pt | null;
}

/** The night cleaner: comes in after dark, sweeps up missed paper, leaves at dawn. */
export interface Janitor extends Walker {
  mode: "walk" | "sweep" | "leave";
  timer: number;
  /** The floor paper it is walking to sweep up. */
  fetch: Paper | null;
  /** Non-paper floor mess (spill/mug/loose sheets) it is sweeping up. */
  fetchMess: Mess | null;
  fetchTrace?: Trace | null;
  say: { text: string; t0: number } | null;
  layoutKey: string;
}

/** A small thing the day left on the floor, for the night cleaner. */
export interface Trace {
  k: "scrap" | "crumbs" | "leaf";
  x: number;
  y: number;
}

/** The manager: peeks out of his office door by day with a pep talk, gone at night. */
export interface Manager {
  /** `stir`: blinds parting with his shadow behind them; `peek`: door open; `hidden`: shut. */
  mode: "hidden" | "stir" | "peek";
  /** Frames until the next stir (hidden) — the peek follows the stir on its own. */
  timer: number;
  /** A line he's saying, and the frame he started. */
  say: { text: string; t0: number } | null;
  /** Frame the current stir started, and the peek started. */
  stirAt: number;
  peekAt: number;
  /** Frame a PARKOUR hop started. */
  hop: number;
}

/** The office cat: wanders by day, curls up on a lit monitor at night. */
export interface Cat extends Walker {
  /** `prowl`: walking along the front edge of a desk top, from one end to the other. */
  mode: "walk" | "sit" | "sleep" | "prowl";
  timer: number;
  /** The desk it sleeps on (index into the projects), or null on the floor. */
  perch: number | null;
  /** The desk it is walking to, to sleep on. */
  bed: number | null;
  /** The desk it is walking to, to hop up and stroll across. */
  stroll: number | null;
  /** On a prowl: how far along the desk it is, in pixels from the desk's centre. */
  across: number;
  /** Whether the cat has already tried knocking something off on this prowl. */
  batted: boolean;
  /** Frames paused mid-prowl after batting an item off the desk. */
  batTimer: number;
  /** Walking toward the rug to curl up for a nap. */
  rugNap: boolean;
  /** Optional meow / chirp bubble. */
  say: { text: string; t0: number } | null;
  /** Last petted (hearts). */
  petAt: number;
  layoutKey: string;
}

/** The done board's list: this week's done count per project. */
export interface BoardPanel {
  rect: Rect;
  title: string;
  /** What the right-hand column says: a count, or the recap's "3 DONE · 1 NEW". */
  rows: { index: number; name: string; n: string; accent: string; rect: Rect }[];
  /** Finished tasks' titles under the rows (the recap). */
  done?: { text: string; x: number; y: number }[];
}

/**
 * A robot. The first one lives here: it docks on the front strip and does chores between jobs.
 * Each further agent session at work brings another (`MAX_HELPERS`), in at the door and out again after.
 */
export interface Robot {
  /** 0 for the resident robot, else the helper's number (its light colour). */
  n: number;
  /** The agent session it works for, and the last one it did. */
  session: string | null;
  last: string | null;
  /** How its last session ended, and when (it says so for a moment). */
  ended: { t0: number; ok: boolean } | null;
  /** Where it stands at its desk. */
  spot: Pt | null;
  x: number;
  y: number;
  path: Pt[];
  /** Idle at the dock, walking, or working at a desk. */
  mode: "idle" | "walk" | "work";
  /** Desk index it is at (or heading to), null at the dock. */
  desk: number | null;
  /** Ref its current tool call touched, if any. */
  ref: Ref | null;
  timer: number;
  dx: number;
  dy: number;
  /** True while its session's turn is running (glows). */
  active: boolean;
  /** The floor paper it is walking to pick up, if any. */
  fetch: Paper | null;
  /** Floor mess (mug/spill/sheet) it is rolling to clean up, if any. */
  fetchMess: Mess | null;
  /** Idle day curiosity trip (inspect cat, admire tall cairn, mist plant). */
  curiosity: "cat" | "cairn" | "plant" | null;
  curiosityPlant: number;
  curiosityCd: number;
  say: { text: string; t0: number } | null;
  /** Where it steps back to before shooting a fetched ball, if any. */
  windup: Pt | null;
  /** Ultimate destination of the current walk (for re-routing when the floor re-lays). */
  dest: Pt | null;
  layoutKey: string;
}

/** A transient office floor mess (knocked mug, coffee spill, fluttered sheet) separate from bin-toss stats. */
export interface Mess {
  id: number;
  kind: "mug" | "paper" | "spill";
  x: number;
  y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  t: number;
  dur: number;
  arcH: number;
  state: "fly" | "floor";
  color: string;
  desk: number | null;
}

/** A crumpled paper ball: arcs to the bin, or lands on the floor for the robot. */
export interface Paper {
  x: number;
  y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  t: number;
  dur: number;
  /** Arc peak in pixels, from the throw distance. */
  arcH: number;
  state: "fly" | "floor";
  /** True when aimed at the bin (a swish removes it); a miss lands. */
  scores: boolean;
}

export type Hit =
  | { k: "desk"; desk: Desk }
  | { k: "worker"; worker: Worker }
  | { k: "robot"; robot: Robot }
  | { k: "ask" }
  | { k: "clock" }
  | { k: "clockMode" }
  | { k: "bin" }
  | { k: "coffee" }
  | { k: "cooler" }
  | { k: "printer" }
  | { k: "cairn" }
  | { k: "plant"; i: number }
  | { k: "mess"; id: number }
  | { k: "rug" }
  | { k: "sofa" }
  | { k: "board" }
  | { k: "boardRow"; index: number | null }
  | { k: "janitor" }
  | { k: "cat" }
  | { k: "manager" }
  | { k: "closet" }
  | { k: "lights" }
  | { k: "window"; i: number }
  | { k: "card"; ref: Ref; rect: Rect; text: string }
  | { k: "note"; ref: Ref; rect: Rect; text: string }
  | { k: "back" | "prev" | "next" | "notesPrev" | "notesNext" }
  | { k: "tab"; tab: DeskTab }
  | { k: "week" }
  | { k: "ambient" }
  | { k: "bubble"; ref: Ref | null };

export interface Bubble {
  worker: Worker;
  rect: Rect;
  lines: { ref: Ref; title: string; rect: Rect }[];
}

export interface Hover {
  text: string;
  /** Screen rect to outline, when the thing is clickable. */
  rect: Rect | null;
  /** The desk under the pointer, for its glow. */
  desk?: number;
}

/** A short-lived effect over the office, started by a change. */
export interface Fx {
  /** `label` floats text up from a desk; `paper` flies a sheet (down onto a pile, or off to the done board). */
  k: "label" | "paper";
  project: string;
  text: string;
  color: string;
  t0: number;
  life: number;
  /** Papers: which way it flies. */
  to?: "desk" | "board";
  /** Stagger, so several papers don't fly as one. */
  delay: number;
  /** True when the change followed an agent tool call for the same id (phase 3 attribution). */
  agent?: boolean;
}

/** A tool call started within this many frames of a change attributes it to the agent (~2 s). */
export const AGENT_WINDOW = 120;
/** Robots beyond the resident one; more sessions than that wait for one to free up. */
export const MAX_HELPERS = 2;
/** How long a robot stays at the desk after its session ends. */
export const DONE_FRAMES = 150;
/** A pose holds at least this long after its call returns, so quick calls can be read. */
const POSE_HOLD = 90;
/** The session `agentIntent` works for when the host doesn't name one. */
const ANY_SESSION = "agent";
/** A desk is at full pace for this long after its project last changed, then slows to a stop. */
const FRESH_MS = 10 * 60_000;
const QUIET_MS = 120 * 60_000;
/** The demo office has no edit times: a steady pace. */
const DEMO_ENERGY = 0.6;

const HEADER = 13;
const FX_CAP = 24;
const FRESH_FRAMES = 150;
/** People taking finished cards to the board at once; more fly there. */
const MAX_PINNERS = 3;
/** Frames after you last touched the office that it draws at the full rate. */
const HANDS_ON = 90;
/** How long ambient mode says how to leave it. */
export const AMBIENT_HINT = 180;
/** Slips kept on the done board. */
const MAX_PINNED = 8;
/** Things on the floor at the end of a day. */
export const MAX_TRACES = 10;
/** How stale the "last saw you" snapshot may get while you're here. */
const SEEN_EVERY = 60_000;
/** Done cards that earn a project its plant (kept once unlocked). */
export { PLANT_MILESTONE } from "./data";
/** Extra plants on the floor, at most (two corners are always there). */
const MAX_EXTRA_PLANTS = 6;
const plantId = (projectId: string) => `plant:${projectId}`;
const DEMO_PLANTS = DEMO_OFFICE.projects.filter((p) => p.doneTotal >= PLANT_MILESTONE).map((p) => plantId(p.id));

/** Flight time and arc height for a throw of `dist` pixels. */
const flightFor = (dist: number) => ({
  dur: Math.max(24, Math.min(60, Math.round(dist / 2.2))),
  arcH: Math.max(12, Math.min(34, dist * 0.18)),
});
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const KIND_COLOR: Record<OfficeChange["k"], string> = {
  "task.added": "#7cc46a",
  "task.moved": "#5b8dd6",
  "task.done": "#ffe066",
  "task.removed": "#d9483b",
  "task.updated": "#e3a23b",
  "note.added": "#7cc46a",
  "note.updated": "#e3a23b",
  "note.removed": "#d9483b",
};
const FOOTER = 12;
const WALK = 0.4;
/** How long a printout takes, a celebration lasts, and a spoken line shows. */
export const PRINT_FRAMES = 50;
export const PARTY_FRAMES = 90;
/** The cairn: stones it keeps after a fall, how tall it can stand safely, and the most it can hold. */
export const CAIRN_BASE = 2;
export const CAIRN_SAFE = 5;
export const CAIRN_MAX = 10;
/** Frames a stone sways the cairn for, and that fallen stones lie on the floor. */
export const CAIRN_SWAY = 70;
export const CAIRN_FALL = 120;

/** The office cairn's state: placed stones, the tallest it has stood, and its last sway and fall. */
export interface CairnState {
  stones: number;
  best: number;
  placedAt: number;
  swayAt: number;
  /** Decided when the stone is placed: this sway ends in a fall. */
  falls: boolean;
  fallAt: number;
  /** How many stones came down in the last fall. */
  fallen: number;
  /** Already tried steadying the current wobble (max 1 nudge per sway). */
  nudged: boolean;
  /** Floor origin of the last stone placement for the toss arc. */
  tossFrom: Pt | null;
  /** Frame a new personal best cairn height was reached. */
  newBestAt: number;
  /** Scattered toppled stones with landing destinations & rotation. */
  fallenStones: { idx: number; sx: number; sy: number; tx: number; ty: number; t: number; dur: number; ang: number }[];
}

const CAIRN_GREYS = ["#7a7268", "#9a9083", "#5f6066", "#aaa192", "#8a7a68", "#727a80", "#b0a898"];
/** Stone widths up the cairn: narrowing, but unevenly, like a real stack. */
const CAIRN_WIDTHS = [15, 12, 13, 10, 11, 8, 9, 7, 6, 5];

/** Stone `i` up the cairn (0 is the base): wide flat ones at the bottom, smaller toward the top. */
export function cairnStone(i: number): { w: number; h: number; dx: number; color: string } {
  const r = (i * 37 + 11) % 7;
  return {
    w: CAIRN_WIDTHS[Math.min(i, CAIRN_WIDTHS.length - 1)],
    h: i < 2 ? 5 : i % 3 === 1 ? 4 : 3,
    dx: [0, 1, -1, 2, -2, 1, -1][r] ?? 0,
    color: CAIRN_GREYS[(i * 3 + r) % CAIRN_GREYS.length],
  };
}

/** Planter `i` along the back wall: the first milestone is a bonsai, the rest alternate snake-plant and pothos. */
export function planterKind(i: number): "tall" | "bush" | "bonsai" {
  return i % 3 === 0 ? "bonsai" : i % 2 ? "bush" : "tall";
}

/** The cairn's height in pixels for `n` stones. */
export function cairnHeight(n: number): number {
  let h = 0;
  for (let i = 0; i < n; i++) h += cairnStone(i).h;
  return h;
}
export const SAY_FRAMES = 160;
/** Visible width in speech bubbles before switching to news-ticker scroll. */
export const SAY_MAX_PX = 96;
/** Frames a spoken bubble stays visible, extended for long news-ticker lines. */
export function sayDuration(text: string): number {
  return tickerDuration(text, SAY_MAX_PX, SAY_FRAMES);
}
/** Frames the big clock takes to zoom off the wall, or back onto it. */
export const CLOCK_ZOOM = 12;
const REPLIES = ["NICE!", "NO WAY", "HA!", "SAME", "WOW", "TOLD YOU"];
const CLEANER_LINES = ["EVENING!", "MIND THE FLOOR", "ALL CLEAN", "LATE ONE?", "NIGHT NIGHT"];
/** What the robot says rolling up to the agent's desk, and sinking a paper ball. */
export const ROBOT_WORK = ["ON IT!", "GOT IT!"];
export const ROBOT_SHOOT = ["KOBE!", "SWISH!", "NOTHING BUT NET", "COUNT IT!"];
/** How long the blinds part before he bursts out, and how long a peek lasts. */
export const MANAGER_STIR = 70;
export const MANAGER_PEEK = 300;
const MANAGER_QUIPS = [
  "THAT'S WHAT SHE SAID!",
  "WOULD I LIE TO YOU?",
  "I DECLARE... PRODUCTIVITY!",
  "PARKOUR!",
  "YOU MISS 100% OF THE DEADLINES YOU IGNORE",
  "DON'T, DON'T, DON'T... DO IT!",
  "I'M NOT SUPERSTITIOUS, BUT I AM A LITTLE STITIOUS",
  "SOMETIMES I'LL START A SENTENCE AND I DON'T EVEN KNOW WHERE IT'S GOING",
  "DID I STUTTER?",
  "THAT'S WHAT I'M TALKING ABOUT!",
  "BUSINESS IS BOOMING!",
  "WINNERS NEVER QUIT!",
];
export const MANAGER: Look = { shirt: "#3a4a6a", hair: "#2b2118", skin: "#d9a57a", style: "short" };
export const managerLook = (): Look => MANAGER;
const CLEANER: Look = { shirt: "#4f7a4a", hair: "#9aa3b8", skin: "#d9a57a", style: "short" };
export const cleanerLook = (): Look => CLEANER;
export type Season = "snow" | "leaves" | null;
/** Snow from December to February, falling leaves from September to November. */
export const seasonAt = (d: Date): Season => {
  const m = d.getMonth();
  return m === 11 || m <= 1 ? "snow" : m >= 8 && m <= 10 ? "leaves" : null;
};
/** Deterministic cozy rain days outside winter snow (seeded by local calendar date). */
export const isRainyAt = (d: Date): boolean => seasonAt(d) !== "snow" && fnv1a(toDateKey(d)) % 5 === 0;

/** 0 at night, 1 in daylight, ramping at dawn (6–8) and dusk (17–20). */
export function daylightAt(d: Date): number {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 6 || h >= 20) return 0;
  if (h < 8) return (h - 6) / 2;
  if (h < 17) return 1;
  return 1 - (h - 17) / 3;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const ZERO: Rect = { x: 0, y: 0, w: 0, h: 0 };

export class OfficeSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  data: OfficeData;
  state: "floor" | "desk" = "floor";
  t = 0;
  best = 0;
  calm = false;
  page = 0;
  /** Index into `data.projects` of the open desk, or null on the floor. */
  focus: number | null = null;
  tab: DeskTab = "board";
  notesPage = 0;
  floor!: FloorLayout;
  view: DeskView | null = null;
  workers = new Map<string, Worker>();
  /** Everyone's look, no two alike (recast when the people change). */
  looks = new Map<string, Look>();
  private castKey = "";
  robot!: Robot;
  /** Robots for further agent sessions, while there are any. */
  helpers: Robot[] = [];
  /** Agent sessions with a turn running, oldest first. */
  agents = new Map<string, AgentTask>();
  /** When an agent last worked on a project here (ms), on top of its cards' and notes' own edit times. */
  private touched = new Map<string, number>();
  private nowMs = 0;
  /** Calendar mode: the floor swaps for the week wall. */
  week = false;
  weekDays: WeekDay[] = [];
  weekView: WeekView | null = null;
  /** Visible day offset inside the week when narrow screens show 3 days at a time. */
  weekDayOffset = 0;
  /** The week the wall shows; paging never moves today. */
  weekAnchor!: Date;
  /** Crumpled paper balls in flight or on the floor. */
  papers: Paper[] = [];
  /** Transient floor messes (knocked mug, coffee spill, loose desk sheets). */
  messes: Mess[] = [];
  private nextMessId = 1;
  /** Swish / toast splashes (ring + label, 40 frames). */
  pops: { x: number; y: number; t0: number; label?: string }[] = [];
  /** Shared 2D particle batch (swish sparks, dust puffs, party confetti, rings, motes). Own RNG stream so game logic stays deterministic. */
  batch: ParticleBatch;
  /** No-progress watch: walkers pinned nose-to-goal by a camper restep aside and re-route. */
  private stuckWatch = new Map<object, { x: number; y: number; n: number }>();
  /** Toss stats for tests and tuning: made, swished (thrown or robot-sunk). */
  tossMade = 0;
  tossScored = 0;
  /** Tool-call intents by id, with the frame they arrived (attribution window). */
  intents = new Map<string, number>();
  /** Unlocked decor ids (`plant:<projectId>`); the host persists these. */
  decor = new Set<string>();
  /** Set when a refresh unlocks new decor; the host saves `decor` and clears it. */
  decorDirty = false;
  /** Set when `cairn.best` rises; the host saves `best` and clears it. */
  bestDirty = false;
  /** Temporary pathfinding debug overlay: P draws live routes, walkways and BFS blocks. */
  showPaths = false;
  /** The big pixel clock overlay (tap the wall clock). */
  clockOpen = false;
  /** When the overlay opened and closed, for its zoom out of the wall clock and back. */
  clockOpenedAt = -999;
  clockClosedAt = -999;
  /** The overlay shows the time digital instead of analogue. */
  clockDigital = false;
  private wasNight = false;
  hover: Hover | null = null;
  bubble: Bubble | null = null;
  events: OfficeEvent[] = [];
  /** The card or note just clicked, for a brief highlight. */
  opened: { ref: Ref; t: number } | null = null;
  /** New faces walk in through the entrance — but not on first load (the office opens alive). */
  private booted = false;
  clockText = "";
  daylight = 1;
  backBtn = ZERO;
  prevBtn = ZERO;
  nextBtn = ZERO;
  calBtn = ZERO;
  ambientBtn = ZERO;
  tabBtns: { tab: DeskTab; rect: Rect }[] = [];
  notesPrevBtn = ZERO;
  notesNextBtn = ZERO;
  /** Effects in flight, and what the last refresh changed (for tests and the host). */
  fx: Fx[] = [];
  lastChanges: OfficeChange[] = [];
  /** Ids of cards and notes that just arrived or changed, with the frame they did (a flash on an open desk). */
  fresh = new Map<string, number>();
  /** Notes the AI is writing right now, by id. */
  writing = new Set<string>();
  /** When the done board last counted up, for its pop. */
  boardPulse = -999;
  /** The night cleaner (after dark only) and the office cat. */
  janitor: Janitor | null = null;
  cat!: Cat;
  /** The manager, peeking out of his office door by day. */
  manager: Manager = { mode: "hidden", timer: 700, say: null, stirAt: -999, peekAt: -999, hop: -999 };
  /** Papers the cleaner swept up (tests and tuning). */
  swept = 0;
  /** Cups of coffee made today; the counter resets with the date. */
  cups = 0;
  private cupsDay = "";
  /** When the coffee machine last brewed and the cooler last gurgled (steam, bubbles). */
  steamAt = -999;
  coolerAt = -999;
  /** The office cairn: people stack stones on it; past five each stone sways it and may topple it. */
  cairn: CairnState = { stones: 3, best: 3, placedAt: -999, swayAt: -999, falls: false, fallAt: -999, fallen: 0, nudged: false, tossFrom: null, newBestAt: -999, fallenStones: [] };
  /** Planters by floor index: when last touched (a sway) and watered (drops). */
  plantTouched = new Map<number, number>();
  plantWatered = new Map<number, number>();
  /** The printout in progress (a new note), and the ones waiting. */
  printing: { project: string; t0: number } | null = null;
  printerJammed = false;
  printerBonkAt = -999;
  private printQueue: string[] = [];
  /** A celebration: a column emptied or a planter earned. */
  party: { project: string; t0: number } | null = null;
  /** Recent changes as lines of office gossip, newest last. */
  news: string[] = [];
  /**
   * The light switch: "auto" follows the daylight; tapping it switches the lights on or off
   * by hand, which holds until the next dusk or dawn.
   */
  lights: "auto" | "on" | "off" = "auto";
  /** Windows (by floor index) with the blinds down. */
  blinds = new Set<number>();
  /** What the windows show outside: snow, leaves or nothing. */
  season: Season = null;
  /** Gentle rainy weather outside on seeded non-winter dates. */
  raining = false;
  /** The done board's per-project list, while open. */
  boardPanel: BoardPanel | null = null;
  /** Finished work pinned to the done board, as its projects' colours, newest last. */
  pinned: string[] = [];
  /** What the day left on the floor. */
  traces: Trace[] = [];
  /** Sounds since the host last played them (`SOUNDS` names); the host empties it. */
  readonly cues: string[] = [];
  /** When someone's typing is next heard. */
  private typeAt = 300;
  /** Only the room: no header, footer or hover. Any click or Esc leaves it. */
  ambient = false;
  ambientAt = -999;
  /** When you last pointed at, clicked or typed in the office. */
  inputAt = 0;
  /** What changed while you were away, until you've read it. */
  recap: Recap | null = null;
  recapPanel: BoardPanel | null = null;
  seen: OfficeSeen | null = null;
  /** `seen` changed: the host persists it. */
  seenDirty = false;
  private seenData: OfficeData | null = null;
  /** The traces' own randomness, so they don't disturb anything else. */
  private readonly traceRnd: () => number;
  /** Decor the last layout unlocked (for the milestone celebration). */
  private unlocked: string[] = [];
  private lastFocus: number | null = null;
  private readonly rnd: () => number;
  private readonly clock: () => Date;
  private pointer: Pt | null = null;

  constructor(spec: OfficeSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.data = spec.office && spec.office.projects.length ? spec.office : DEMO_OFFICE;
    this.rnd = mulberry32(spec.seed ?? 7);
    this.batch = new ParticleBatch(mulberry32((spec.seed ?? 7) ^ 0x9e3779b9), 96);
    this.clock = spec.clock ?? (() => new Date());
    this.weekAnchor = this.clock();
    this.traceRnd = mulberry32((spec.seed ?? 7) ^ 0x51ed270b);
    this.decor = new Set((spec.decor ?? []).filter((id) => !DEMO_PLANTS.includes(id)));
    if (spec.best && spec.best > this.cairn.best) this.cairn.best = Math.floor(spec.best);
    this.best = this.cairn.best;
    this.tickClock();
    this.layout();
    this.wasNight = this.night;
    this.booted = true;
    this.litterSoFar();
    if (spec.seen !== undefined) this.setSeen(spec.seen);
  }

  /** After hours the office is empty: everyone went home (the robot keeps working). */
  get night(): boolean {
    return this.daylight <= 0;
  }

  /** How dark the room is: the dusk outside, mostly undone with the lights on, and dim by day with them off. */
  get gloom(): number {
    const dusk = 1 - this.daylight;
    if (this.lights === "on") return dusk * 0.2;
    if (this.lights === "off") return Math.max(dusk, 0.45);
    return dusk;
  }

  /** Whether the room reads as lit (the switch shows it). */
  get lightsOn(): boolean {
    return this.gloom < 0.4;
  }

  /** The done board: this week's done count and how many open cards are overdue. */
  get boardStats(): { done: number; overdue: number } {
    let overdue = 0;
    for (const p of this.projects) for (const c of p.cards) if (c.overdue) overdue++;
    return { done: this.projects.reduce((s, p) => s + this.doneCount(p), 0), overdue };
  }

  /** The count on the wall: cards still on their way there don't show yet. */
  get boardShown(): number {
    let coming = 0;
    for (const w of this.workers.values()) if (w.errand?.k === "pin" && w.mode === "walk" && !w.homeward && !w.leaving) coming += w.errand.n;
    return Math.max(0, this.boardStats.done - coming);
  }

  get donePeriod(): string {
    return this.data.doneTotalOnly ? "ALL TIME" : "THIS WEEK";
  }

  private doneCount(p: OfficeProject): number {
    return this.data.doneTotalOnly ? p.doneTotal : p.doneThisWeek;
  }

  /** The overlay's frame, in screen coords (null when closed). Up to 220 px wide. */
  clockPanel(): { x: number; y: number; w: number; h: number } | null {
    return this.clockOpen ? this.clockFrame() : null;
  }

  /** Where the overlay sits, open or not (it animates back to the wall after closing). */
  clockFrame(): Rect {
    const a = this.area;
    const w = Math.min(220, Math.max(120, a.w - 16));
    const h = Math.min(a.h - 24, Math.round(w * 0.85));
    return { x: Math.round(a.x + (a.w - w) / 2), y: Math.round(a.y + (a.h - h) / 2), w, h };
  }

  /** The overlay's analogue/digital toggle, in screen coords (null when closed). */
  clockToggleRect(): Rect | null {
    const p = this.clockPanel();
    if (!p) return null;
    const w = Math.min(120, p.w - 24), h = 12;
    return { x: Math.round(p.x + (p.w - w) / 2), y: p.y + p.h - h - 4, w, h };
  }

  /** The wall clock's centre (floor coords): the flip clock is wider, so it hangs a little left of the bin. */
  wallClockAt(): Pt {
    const c = this.floor.clock;
    return this.clockDigital ? { x: c.x - 6, y: c.y } : c;
  }

  /** Close the big clock: it shrinks back onto the wall. */
  closeClock(): void {
    this.clockOpen = false;
    this.clockClosedAt = this.t;
  }

  /** True while the big clock is open or still flying back to the wall. */
  get clockShown(): boolean {
    return this.clockOpen || (!this.calm && this.t - this.clockClosedAt < CLOCK_ZOOM);
  }

  /** The time now, to the second (the overlay's second hand). */
  get now(): Date {
    return this.clock();
  }

  /** "WED 25 NOV" for the big clock overlay. */
  get dateLine(): string {
    const d = this.clock();
    return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }

  /** Replace the unlocked decor (host load / workspace switch) and re-lay the floor. */
  setDecor(ids: string[]): void {
    this.decor = new Set(ids.filter((id) => !DEMO_PLANTS.includes(id)));
    this.decorDirty = false;
    this.layout();
  }

  /** Replace the persisted cairn height record (host load / workspace switch). */
  setBest(n: number): void {
    const v = Math.max(this.cairn.stones, Math.floor(n || 0));
    this.cairn.best = v;
    this.best = v;
    this.bestDirty = false;
  }

  get projects(): OfficeProject[] {
    return this.data.projects;
  }

  get frame() {
    return hudFrame(this.hud, this.W, this.H);
  }

  /** The room: everything between the header and the footer. */
  get area(): Rect {
    const f = this.frame;
    if (this.ambient) return { x: f.content.lx, y: f.top.y, w: f.content.rx - f.content.lx, h: f.bottom.y - f.top.y };
    const top = f.top.y + HEADER;
    const bottom = f.bottom.y - FOOTER;
    return { x: f.content.lx, y: top, w: f.content.rx - f.content.lx, h: bottom - top };
  }

  /** The open project's board or notes area (inside the desk-top frame). */
  get deskArea(): Rect {
    const a = this.area;
    return { x: a.x + 8, y: a.y + 8, w: a.w - 16, h: a.h - 16 };
  }

  get focused(): OfficeProject | null {
    return this.focus === null ? null : (this.projects[this.focus] ?? null);
  }

  /** A fresh workspace snapshot: the layout follows, workers stay put where they still have a desk. */
  setData(d: OfficeData): void {
    const was = this.focused?.id;
    const prev = this.data;
    this.data = d.projects.length ? d : DEMO_OFFICE;
    this.lastChanges = diffOffice(prev, this.data);
    const finished = this.react(this.lastChanges);
    const finishers = this.finishers(prev, finished);
    if (was) {
      const i = this.projects.findIndex((p) => p.id === was);
      this.focus = i >= 0 ? i : null;
      this.lastFocus = this.focus;
      this.state = this.focus === null ? "floor" : "desk";
    }
    this.bubble = null;
    this.boardPanel = null;
    this.layout();
    this.staying.clear();
    this.deliver(finished, finishers);
    // Something worth a high five: a column cleared, or a project earned its planter.
    if (this.lastChanges.length) {
      const earned = this.unlocked.map((id) => this.projects.find((p) => plantId(p.id) === id)).find((p) => p);
      const cleared = this.emptiedColumn(prev);
      if (earned) this.celebrate(earned.id, "MILESTONE!");
      else if (cleared) this.celebrate(cleared, "HIGH FIVE!");
    }
    this.point();
  }

  /** People who just finished a card, and their project's desk now: the next layout keeps them until they've left. */
  private readonly staying = new Map<Worker, number>();

  /** Who finished each project's cards, found while they still have their desk. */
  private finishers(prev: OfficeData, finished: readonly Burst[]): Map<string, Worker[]> {
    const out = new Map<string, Worker[]>();
    if (this.calm || this.night) return out;
    for (const b of finished) {
      const index = prev.projects.findIndex((p) => p.id === b.project);
      const cards = prev.projects[index]?.cards.filter((c) => b.ids.includes(c.id)) ?? [];
      const now = this.projects.findIndex((p) => p.id === b.project);
      const mine = [...this.workers.values()].filter((w) => w.desk === index && !w.leaving && !w.arriving && cards.some((c) => (c.assignee ?? CONTRACTOR) === w.holder));
      for (const w of mine) if (now === index || (now >= 0 && w.holder !== CONTRACTOR)) this.staying.set(w, now);
      out.set(b.project, mine);
    }
    return out;
  }

  /** Finished cards go to the done board: whoever finished them takes them, else someone free, else they fly. */
  private deliver(finished: readonly Burst[], finishers: ReadonlyMap<string, Worker[]>): void {
    const F = this.floor;
    const here = new Set(this.workers.values());
    for (const b of finished) {
      const color = this.projects.find((p) => p.id === b.project)?.accent ?? "#7cc46a";
      const desk = F.desks.find((d) => d.project.id === b.project);
      const pinners = [...here].filter((w) => w.errand?.k === "pin").length;
      const free = (w: Worker) => here.has(w) && (w.mode === "sit" || w.mode === "stay") && !w.errand && !w.late && !!this.deskFor(w);
      // They may be on their way to their next desk already: the card comes first.
      const theirs = (finishers.get(b.project) ?? []).find((w) => here.has(w) && !w.errand && !w.leaving && !w.arriving && !!this.deskFor(w));
      const who =
        this.calm || this.night || !desk || pinners >= MAX_PINNERS
          ? null
          : (theirs ?? [...here].find((w) => w.desk === desk.index && free(w)) ?? this.idleWorker({ x: desk.cx, y: desk.cy }));
      if (who) {
        this.sendTo(who, { x: F.doneBoard.x + F.doneBoard.w / 2 + [0, -17, 17][pinners], y: F.wall.h + 18 }, { k: "pin", project: b.project, n: b.ids.length, color });
        const title = b.title ?? "";
        who.say = { text: b.ids.length > 1 ? `${b.ids.length} DONE!` : title || "DONE!", t0: this.t };
      } else {
        for (let i = 0; i < Math.min(3, b.ids.length, FX_CAP - this.fx.length); i++) this.fx.push({ k: "paper", project: b.project, text: "", color, t0: this.t, life: 70, to: "board", delay: i * 10 });
        this.pin(color, b.ids.length);
        this.boardPulse = this.t + 60;
        this.hear("office-pin", false);
      }
      if (desk) this.scrapBy(desk);
    }
    // Finished here, with nothing to carry: they go home.
    for (const list of finishers.values()) for (const w of list) if (here.has(w) && w.errand?.k !== "pin" && !this.belongs(w)) this.goHome(w);
  }

  private pin(color: string, n: number): void {
    for (let i = 0; i < Math.min(n, MAX_PINNED); i++) this.pinned.push(color);
    if (this.pinned.length > MAX_PINNED) this.pinned.splice(0, this.pinned.length - MAX_PINNED);
  }

  /** Whether the desk they're at is still theirs. */
  private belongs(w: Worker): boolean {
    const d = this.deskFor(w);
    return !!d && (w.spot === "seat" ? d.holder : d.visitor) === w.holder;
  }

  /** Out through the entrance by day. */
  private goHome(w: Worker): void {
    this.standUp(w);
    const at = this.entryDoor();
    Object.assign(w, { leaving: true, off: true, arriving: false, homeward: false, errand: null, dest: { x: at.x, y: at.y }, path: this.workerPath(w, at), mode: "walk" as const });
  }

  // ── What the day leaves behind ────────────────────────────────────────

  /** Drop something small near a point, on open floor. */
  private litter(k: Trace["k"], x: number, y: number): void {
    if (this.night || this.traces.length >= MAX_TRACES) return;
    const F = this.floor;
    const blocks = [...this.propBlocks(), ...F.desks.map((d) => d.hit)];
    for (let i = 0; i < 8; i++) {
      const r = 6 + i * 3;
      const at = { x: Math.round(x + (this.traceRnd() - 0.5) * 2 * r), y: Math.round(y + (this.traceRnd() - 0.5) * r) };
      if (at.x < 8 || at.x > F.w - 8 || at.y < F.wall.h + 10 || at.y > F.h - 8 || blocks.some((b) => inRect(b, at.x, at.y, 2))) continue;
      this.traces.push({ k, ...at });
      return;
    }
  }

  /** Beside a desk's chair, clear of its name tag. */
  private scrapBy(d: Desk): void {
    const k = this.floor.zoom / 2;
    this.litter("scrap", d.cx + (this.traceRnd() < 0.5 ? -30 : 30) * k, d.cy + 24 * k);
  }

  /** Opened partway through a day: a little is on the floor already, the more the later it is. */
  private litterSoFar(): void {
    const d = this.clock();
    const n = Math.min(MAX_TRACES / 2, Math.floor((d.getHours() - 9) / 2));
    const F = this.floor;
    for (let i = 0; i < n; i++) {
      const desk = F.desks[i % Math.max(1, F.desks.length)];
      if (i % 3 === 2) this.litter("crumbs", F.cooler.x - 16, F.cooler.y);
      else if (desk && this.energy(desk.project) > 0) this.scrapBy(desk);
    }
  }

  // ── While you were away ───────────────────────────────────────────────

  /** Take up the host's snapshot of when you were last here (on opening, or for another workspace). */
  setSeen(seen: OfficeSeen | null): void {
    this.seen = seen;
    this.seenData = null;
    this.recap = null;
    this.recapPanel = null;
    this.touch();
  }

  /** You're here: after a long absence, say what changed. True when that just opened. */
  private touch(): boolean {
    if (this.data.demo) return false;
    const at = this.clock().getTime();
    const before = this.seen;
    // A snapshot from the future is a clock that was put back: start over from now.
    if (before && at >= before.at && this.seenData === this.data && at - before.at < SEEN_EVERY) return false;
    const recap = before && at - before.at > AWAY_MS ? makeRecap(before, this.data, at) : null;
    this.markSeen(at);
    if (!recap) return false;
    this.recap = recap;
    for (const r of recap.rows) if (r.done) this.pin(this.projects.find((p) => p.id === r.project)?.accent ?? "#7cc46a", r.done);
    this.layoutRecap();
    return this.recapOpen;
  }

  private markSeen(at: number): void {
    this.seen = seeOffice(this.data, at);
    this.seenData = this.data;
    this.seenDirty = true;
  }

  /** The host is closing the office: you saw everything up to now, unless you'd been gone a while. */
  leave(): void {
    const at = this.clock().getTime();
    if (!this.data.demo && (!this.seen || at - this.seen.at <= AWAY_MS)) this.markSeen(at);
  }

  /** The recap is up: only on the floor, like the done board's list. */
  get recapOpen(): boolean {
    return !!this.recapPanel && this.focus === null && !this.week;
  }

  private closeRecap(): void {
    this.recap = null;
    this.recapPanel = null;
  }

  private layoutRecap(): void {
    const r = this.recap;
    this.recapPanel = null;
    if (!r) return;
    const a = this.area;
    const max = Math.max(1, Math.floor((a.h - 40) / 9));
    const rows = r.rows.map((x) => ({ x, index: this.projects.findIndex((p) => p.id === x.project) })).filter((x) => x.index >= 0).slice(0, Math.min(5, max));
    if (!rows.length) return;
    const title = `WHILE YOU WERE AWAY · ${r.away}`;
    const right = rows.map(({ x }) => recapLine(x));
    const names = rows.map(({ index }, i) => clip(this.projects[index].name, Math.max(4, Math.min(16, Math.floor((a.w - 34 - textWidth(right[i])) / 4)))));
    const left = r.titles.length - 4;
    const titles = r.titles.slice(0, Math.min(4, max - rows.length)).map((t) => clip(t, Math.floor((a.w - 30) / 4)));
    if (left > 0 && titles.length === 4) titles[3] = `+${left + 1} MORE`;
    const w = Math.min(a.w - 8, Math.max(textWidth(title) + 8, ...right.map((t, i) => textWidth(names[i]) + textWidth(t) + 26), ...titles.map((t) => textWidth(t) + 18)));
    const h = 12 + rows.length * 9 + (titles.length ? 4 + titles.length * 8 : 0) + 3;
    const x = Math.round(a.x + (a.w - w) / 2), y = Math.round(a.y + (a.h - h) / 2);
    this.recapPanel = {
      rect: { x, y, w, h },
      title,
      rows: rows.map(({ index }, i) => ({ index, name: names[i], n: right[i], accent: this.projects[index].accent, rect: { x: x + 2, y: y + 12 + i * 9, w: w - 4, h: 9 } })),
      done: titles.map((text, i) => ({ text, x: x + 4, y: y + 12 + rows.length * 9 + 4 + i * 8 })),
    };
  }

  /** A project whose open column just emptied through work finished or moved on (not deletions). */
  private emptiedColumn(prev: OfficeData): string | null {
    const worked = new Set(this.lastChanges.filter((c) => c.k === "task.done" || c.k === "task.moved").map((c) => c.id));
    for (const p of this.projects) {
      const was = prev.projects.find((q) => q.id === p.id);
      if (!was) continue;
      for (const col of p.columns) {
        if (col.zone === "done") continue;
        const before = was.cards.filter((c) => c.columnId === col.id);
        if (before.some((c) => worked.has(c.id)) && !p.cards.some((c) => c.columnId === col.id)) return p.id;
      }
    }
    return null;
  }

  /** Everyone in the room hops, confetti falls over the desk, and a label rises. */
  private celebrate(project: string, text: string): void {
    this.party = { project, t0: this.t };
    this.hear("office-cheer", false);
    for (const w of this.workers.values()) if (w.mode !== "walk") w.hop = this.t;
    if (this.fx.length < FX_CAP) this.fx.push({ k: "label", project, text, color: "#ffe066", t0: this.t, life: PARTY_FRAMES, delay: 0 });
    const d = this.floor.desks.find((x) => x.project.id === project);
    if (d) {
      this.batch.confetti(d.cx, d.cy - 20, 60 * (this.floor.zoom / 2), ["#ffe066", "#d9483b", "#5b8dd6", "#7cc46a", "#c45aa8"]);
      this.batch.ring(d.cx, d.cy, "#ffe066", 30, 40);
    }
    // Sometimes the manager pops out to take credit.
    if (!this.night && this.focus === null && !this.week && this.rnd() < 0.35) {
      this.peekManager("THAT'S WHAT I'M TALKING ABOUT!");
    }
  }

  /** Start the effects for a refresh's changes: a few per project and kind, and a sample of a flurry. Returns what was finished. */
  private react(changes: readonly OfficeChange[]): Burst[] {
    if (!changes.length) return [];
    // Attribution: a change for an id the agent just touched is the agent's.
    // It is a timing guess, not an audit log (plan phase 3).
    const mine = new Set<string>();
    for (const c of changes) {
      const id = "id" in c ? (c as { id: string }).id : null;
      if (id && this.t - (this.intents.get(id) ?? -Infinity) <= AGENT_WINDOW) mine.add(id);
    }
    const bursts = groupChanges(changes.length > FLURRY ? changes.slice(0, FLURRY) : changes);
    for (const b of bursts) {
      for (const id of b.ids) if (b.kind !== "task.removed" && b.kind !== "note.removed" && b.kind !== "task.done") this.fresh.set(id, this.t);
      this.spawn(b, mine);
      // The office talks about it at the water cooler.
      const name = this.projects.find((p) => p.id === b.project)?.name;
      if (name) this.news.push(`${name}: ${burstLabel(b)}`);
      // A new note comes off the printer (a few at most).
      if (b.kind === "note.added" && this.printQueue.length < 3) this.printQueue.push(b.project);
    }
    if (this.news.length > 6) this.news.splice(0, this.news.length - 6);
    return bursts.filter((b) => b.kind === "task.done");
  }

  private spawn(b: Burst, mine: ReadonlySet<string>): void {
    const agent = b.ids.some((id) => mine.has(id));
    const color = agent ? "#8fe0ff" : KIND_COLOR[b.kind];
    const room = FX_CAP - this.fx.length;
    if (room <= 0) return;
    this.fx.push({ k: "label", project: b.project, text: burstLabel(b), color, t0: this.t, life: 90, delay: 0, agent });
    // A few sheets drop onto the pile for a new task (`deliver` sees to the finished ones).
    const sheets = Math.min(3, b.ids.length, room - 1);
    if (b.kind === "task.added") for (let i = 0; i < sheets; i++) this.fx.push({ k: "paper", project: b.project, text: "", color, t0: this.t, life: 36, to: "desk", delay: i * 8, agent });
  }

  /** Every robot in the room, the resident first. */
  get robots(): Robot[] {
    return this.robot ? [this.robot, ...this.helpers] : [];
  }

  /** The agent touched a task or note: a change to it soon after is the agent's. */
  private noteIntent(id: string): void {
    this.intents.set(id, this.t);
    if (this.intents.size > 60) this.intents.delete(this.intents.keys().next().value!);
  }

  /** The agent started a tool call touching a task or note: its robot walks to that desk. */
  agentIntent(ref: Ref, session = ANY_SESSION): void {
    this.agentWork({ session, ref });
  }

  /**
   * An agent session's turn started, or it called a tool: its robot goes to the desk of the task or
   * note it touches, else to the session's own project.
   */
  agentWork(s: AgentStep): void {
    let a = this.agents.get(s.session);
    if (!a) {
      a = { id: s.session, title: "", home: null, at: null, doing: "think", since: -999, calls: new Set(), asks: new Set() };
      this.agents.set(s.session, a);
    }
    if (s.title) a.title = officeTitle(s.title);
    if (s.project !== undefined) a.home = s.project;
    if (s.tool) {
      a.doing = doingFor(s.tool);
      a.since = this.t;
    }
    if (s.call) a.calls.add(s.call);
    if (s.ref) this.noteIntent(s.ref.id);
    const touched = s.ref ? projectOfRef(this.data, s.ref.id)?.id : undefined;
    a.at = touched ?? a.home ?? a.at;
    if (a.at) this.touched.set(a.at, this.nowMs);
    const r = this.robotFor(a);
    if (!r) return;
    r.ref = s.ref ?? r.ref;
    this.dispatch(r, a);
  }

  /** A tool call returned, naming what it touched when that is a task or note. */
  agentResult(session: string, call: string, ref?: Ref | null): void {
    if (ref) this.noteIntent(ref.id);
    const a = this.agents.get(session);
    if (!a) return;
    // An answered question, or an approval settled some other way.
    a.asks.delete(call);
    if (a.calls.delete(call)) a.since = this.t;
  }

  /** A session is waiting for your approval or answer (or no longer is). */
  agentAsk(session: string, call: string, on: boolean): void {
    const a = this.agents.get(session);
    if (!a) return;
    if (on && !a.asks.size) this.hear("office-ask", false);
    if (on) a.asks.add(call);
    else a.asks.delete(call);
  }

  /** A session's turn ended: its robot says so, then goes back to its dock (or out of the door). */
  agentDone(session: string, ok = true): void {
    if (!this.agents.delete(session)) return;
    this.hear("office-done", false);
    const r = this.robots.find((x) => x.session === session);
    if (!r) return;
    r.session = null;
    r.active = false;
    r.ref = null;
    r.ended = { t0: this.t, ok };
    if (r.mode === "work") r.timer = Math.min(r.timer, DONE_FRAMES);
    // Someone may have been waiting for a robot; whoever needs you goes first.
    const waiting = [...this.agents.values()].filter((a) => !this.robots.some((x) => x.session === a.id));
    const next = waiting.find((a) => a.asks.size) ?? waiting[0];
    if (next) {
      const free = this.robotFor(next);
      if (free) this.dispatch(free, next);
    }
  }

  /** The agent's turn ended with no more tool calls in flight: the robot powers down. */
  agentIdle(): void {
    this.agentDone(ANY_SESSION);
  }

  /** Sessions waiting on you, oldest first. */
  get asking(): AgentTask[] {
    return [...this.agents.values()].filter((a) => a.asks.size > 0);
  }

  /** What a robot is showing, or null when it is off duty. */
  poseOf(r: Robot): RobotPose | null {
    const a = r.session !== null ? this.agents.get(r.session) : undefined;
    if (a) return a.asks.size ? "ask" : a.calls.size || this.t - a.since < POSE_HOLD ? a.doing : "think";
    if (r.ended && this.t - r.ended.t0 < DONE_FRAMES) return r.ended.ok ? "done" : "stopped";
    return null;
  }

  /** An agent is at work at this desk, or on its way there. */
  agentAt(d: Desk): boolean {
    return this.robots.some((r) => r.session !== null && r.desk === d.index);
  }

  /** The robot working for a session: its own, the one it had last, the resident, then a helper. */
  private robotFor(a: AgentTask): Robot | null {
    const all = this.robots;
    let r = all.find((x) => x.session === a.id) ?? all.find((x) => x.session === null && x.last === a.id) ?? all.find((x) => x.session === null);
    if (!r && this.helpers.length < MAX_HELPERS) {
      const n = [1, 2].find((k) => !this.helpers.some((h) => h.n === k)) ?? 1;
      // In at the door, or straight to its place when nobody would see the walk.
      const hidden = this.calm || this.focus !== null || this.week;
      r = this.makeRobot(n, hidden ? this.dock(n) : this.entryDoor());
      this.helpers.push(r);
    }
    if (!r) return null;
    if (r.session !== a.id) {
      r.session = a.id;
      r.last = a.id;
      r.ended = null;
      r.ref = null;
    }
    r.active = true;
    return r;
  }

  /** Send a robot to its session's desk, or to its dock when that isn't on this page. */
  private dispatch(r: Robot, a: AgentTask): void {
    r.fetch = null;
    r.fetchMess = null;
    r.curiosity = null;
    r.windup = null;
    const i = a.at ? this.projects.findIndex((p) => p.id === a.at) : -1;
    const desk = i >= 0 ? this.floor.desks.find((d) => d.index === i) : undefined;
    if (!desk) {
      r.spot = null;
      const home = this.dock(r.n);
      const there = Math.abs(r.x - home.x) < 0.5 && Math.abs(r.y - home.y) < 0.5;
      if (r.desk !== null || (!there && r.mode !== "walk")) {
        r.desk = null;
        this.routeRobot(r, home);
      }
      return;
    }
    const spot = r.desk === desk.index && r.spot ? r.spot : this.robotSpot(r, desk);
    const moved = !r.spot || r.spot.x !== spot.x || r.spot.y !== spot.y;
    if (r.desk === desk.index && !moved) {
      if (r.mode !== "walk") {
        r.mode = "work";
        r.timer = 300;
      }
      return;
    }
    r.desk = desk.index;
    r.spot = spot;
    r.timer = 300;
    this.routeRobot(r, spot);
  }

  /** Where a robot stands at a desk: beside it, else on the other side, clear of whoever is already there. */
  private robotSpot(r: Robot, d: Desk): Pt {
    const dx = d.side.x - d.cx;
    const front = Math.round(16 * (this.floor.zoom / 2));
    const places: Pt[] = [d.side, { x: d.cx - dx, y: d.side.y }, { x: d.cx - dx, y: d.side.y + front }, { x: d.side.x, y: d.side.y + front }];
    const taken = [...this.floor.desks.filter((o) => o.visitor && !this.night).map((o) => o.side), ...this.robots.flatMap((o) => (o !== r && o.spot ? [o.spot] : []))];
    return places.find((p) => p.x > 4 && p.x < this.floor.w - 4 && taken.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 12)) ?? d.side;
  }

  /** How busy a project's desk looks, 0 to 1: an agent on it, or how lately its tasks and notes changed. */
  energy(p: OfficeProject): number {
    if (this.data.demo) return DEMO_ENERGY;
    for (const a of this.agents.values()) if (a.at === p.id) return 1;
    const last = Math.max(p.activeAt ?? 0, this.touched.get(p.id) ?? 0);
    const age = this.nowMs - last;
    return Math.max(0, Math.min(1, 1 - (age - FRESH_MS) / (QUIET_MS - FRESH_MS)));
  }

  /**
   * Which hand a seated worker has on the keys (1 or 2), 0 while they pause. They type in bursts:
   * long and quick at a busy desk, a few slow keys at a quiet one.
   */
  typing(w: Worker): 0 | 1 | 2 {
    if (this.calm || w.mode !== "sit" || w.say || this.t < w.stretchUntil || this.t - w.spinAt < 36) return 0;
    const p = this.projects[w.desk];
    if (!p) return 0;
    const e = this.energy(p);
    const t = this.t + (fnv1a(w.holder) % 240);
    if (t % 240 >= 240 * (0.2 + 0.7 * e)) return 0;
    return Math.floor(t / (e > 0.5 ? 5 : 9)) % 2 ? 1 : 2;
  }

  /** The AI started (or finished) writing a note: its desk shows a writing bubble while it lasts. */
  setNoteWriting(noteId: string, on: boolean): void {
    if (on) this.writing.add(noteId);
    else this.writing.delete(noteId);
  }

  /** The desk (project id) a note sits at, if it's in this office. */
  projectOfNote(noteId: string): OfficeProject | undefined {
    return this.projects.find((p) => p.notes.some((n) => n.id === noteId));
  }

  /** A sound for the host. Those of the room are only heard while you're looking at it. */
  private hear(cue: string, room = true): void {
    if ((room && (this.focus !== null || this.week)) || this.cues.length >= 8) return;
    this.cues.push(cue);
  }

  /** Every so often, a few keys from whoever is typing. */
  private stepTyping(): void {
    if (this.t < this.typeAt) return;
    if (![...this.workers.values()].some((w) => this.typing(w))) return;
    this.hear("office-type");
    this.typeAt = this.t + 360 + Math.floor(this.traceRnd() * 600);
  }

  /** Just the room, for a second screen: no header or footer. */
  setAmbient(on: boolean): void {
    if (on === this.ambient) return;
    if (on) {
      this.week = false;
      this.focus = null;
      this.state = "floor";
      this.clockOpen = false;
      this.boardPanel = null;
      this.ambientAt = this.t;
    }
    this.ambient = on;
    this.bubble = null;
    this.hover = null;
    this.layout();
  }

  /** What's under the pointer now. */
  private point(): void {
    const p = this.pointer;
    this.hover = p && (!this.ambient || this.recapOpen) ? this.describe(this.hit(p.x, p.y)) : null;
  }

  /**
   * Steps (at 60 a second) a drawn frame may last: every one while you're using it, every other while
   * something crosses the room, and one in four for typing, snow and dust.
   */
  get frameSteps(): 1 | 2 | 4 {
    if (this.t - this.inputAt < HANDS_ON || (this.clockShown && this.t - Math.max(this.clockOpenedAt, this.clockClosedAt) < CLOCK_ZOOM)) return 1;
    return this.moving ? 2 : 4;
  }

  /** Something is on its way somewhere. */
  private get moving(): boolean {
    if (this.clockOpen || this.fx.length || this.pops.length || this.party || this.cairnBusy || this.manager.mode !== "hidden") return true;
    if (this.papers.some((p) => p.state === "fly") || this.messes.some((m) => m.state === "fly")) return true;
    if (this.robots.some((r) => r.mode === "walk") || (this.janitor && this.janitor.mode !== "sweep")) return true;
    if (this.cat.mode === "walk" || this.cat.mode === "prowl") return true;
    for (const w of this.workers.values()) if (w.mode === "walk" || w.say || this.t - w.hop < 40 || this.t - w.spinAt < 36) return true;
    return false;
  }

  /** True while an effect or flash is still playing, so a host can stop redrawing a still office. */
  get busy(): boolean {
    return this.fx.length > 0 || this.writing.size > 0 || this.fresh.size > 0 || this.robots.some((r) => r.mode === "walk" && r.path.length > 0);
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    this.bubble = null;
    this.boardPanel = null;
    this.layout();
  }

  private traceRoom: { w: number; h: number } | null = null;

  layout(): void {
    const a = this.area;
    const extra = this.syncDecor();
    const previousWindows = this.floor?.windows;
    this.floor = layoutFloor(this.projects, a.w, a.h, this.page, extra);
    const windows = this.floor.windows;
    if (previousWindows && (previousWindows.length !== windows.length || previousWindows.some((w, i) => w.x !== windows[i].x || w.w !== windows[i].w))) {
      this.blinds.clear();
    }
    this.page = this.floor.page;
    const p = this.focused;
    this.view = p ? layoutDesk(p, this.deskArea, this.notesPage, this.doneCount(p)) : null;
    if (this.view) this.notesPage = this.view.notesPage;
    this.syncWorkers();
    this.syncRobot();
    this.syncJanitor();
    this.syncCat();
    this.syncWeek();
    this.layoutHeader();
    this.repath();
    this.layoutRecap();
    // Another room size: what's on the floor keeps its place in it.
    const was = this.traceRoom;
    if (was && (was.w !== this.floor.w || was.h !== this.floor.h)) {
      for (const t of this.traces) {
        t.x = Math.round((t.x / was.w) * this.floor.w);
        t.y = Math.round(this.floor.wall.h + ((t.y - this.floor.wall.h) / (was.h - this.floor.wall.h)) * (this.floor.h - this.floor.wall.h));
      }
    }
    this.traceRoom = { w: this.floor.w, h: this.floor.h };
  }

  /**
   * Re-route in-flight walkers on the fresh walkability map. Desks move when
   * the workspace changes, which would otherwise leave old waypoints cutting
   * through the new arrangement.
   */
  private repath(): void {
    const live = new Set<object>([...this.workers.values()]);
    for (const r of this.robots) live.add(r);
    if (this.janitor) live.add(this.janitor);
    if (this.cat) live.add(this.cat);
    for (const k of this.stuckWatch.keys()) if (!live.has(k)) this.stuckWatch.delete(k);
    for (const w of this.workers.values()) {
      if (w.mode !== "walk" || !w.dest) continue;
      w.path = this.workerPath(w, w.dest);
    }
    for (const r of this.robots) if (r.mode === "walk" && r.dest) r.path = this.robotPath(r, r.dest);
    const j = this.janitor;
    if (j && (j.mode === "walk" || j.mode === "leave") && j.dest) j.path = this.freePath(j, j.dest);
    const c = this.cat;
    if (c && c.mode === "walk" && c.dest) c.path = this.freePath(c, c.dest);
  }

  private syncWeek(): void {
    if (!this.week || this.focus !== null) {
      this.weekView = null;
      return;
    }
    const today = this.clock();
    // The demo office has no dates of its own, so its wall is dated around today.
    const projects = this.data.demo ? withDemoDates(this.projects, today) : this.projects;
    const { days, overdue } = bucketWeek(projects, today, this.weekAnchor);
    this.weekDays = days;
    this.weekView = layoutWeek(days, overdue, this.area, this.weekDayOffset);
    this.weekDayOffset = this.weekView.dayOffset;
  }

  /** The week wall, or the office floor. Opening the wall returns to this week. */
  setWeek(on: boolean): void {
    if (this.focus !== null) return;
    this.week = on;
    this.ambient = false;
    this.boardPanel = null;
    if (on) {
      this.weekAnchor = this.clock();
      this.weekDayOffset = Math.max(0, Math.min(4, this.weekAnchor.getDay() - 1));
    }
    this.bubble = null;
    this.hover = null;
    this.layout();
  }

  /** Step the wall a week (or 3-day narrow slice) at a time (‹ › and arrow keys while it is open). */
  shiftWeek(d: number): void {
    const a = this.weekAnchor;
    if (this.weekView?.narrow) {
      if (d > 0) {
        if (this.weekDayOffset < 4) {
          this.weekDayOffset = Math.min(4, this.weekDayOffset + 3);
        } else {
          this.weekAnchor = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 7);
          this.weekDayOffset = 0;
        }
      } else if (d < 0) {
        if (this.weekDayOffset > 0) {
          this.weekDayOffset = Math.max(0, this.weekDayOffset - 3);
        } else {
          this.weekAnchor = new Date(a.getFullYear(), a.getMonth(), a.getDate() - 7);
          this.weekDayOffset = 4;
        }
      }
    } else {
      this.weekAnchor = new Date(a.getFullYear(), a.getMonth(), a.getDate() + d * 7);
    }
    this.bubble = null;
    this.hover = null;
    this.layout();
  }

  /** "NOV 22-28" (or 3-day slice on narrow screens): the week on the wall, for the header. */
  get weekLabel(): string {
    if (this.weekView?.narrow && this.weekView.cols.length > 0) {
      const parse = (k: string) => {
        const [y, m, d] = k.split("-").map(Number);
        return new Date(y, m - 1, d);
      };
      const s = parse(this.weekView.cols[0].key);
      const e = parse(this.weekView.cols[this.weekView.cols.length - 1].key);
      const sm = MONTHS[s.getMonth()], em = MONTHS[e.getMonth()];
      return sm === em ? `${sm} ${s.getDate()}-${e.getDate()}` : `${sm} ${s.getDate()}-${em} ${e.getDate()}`;
    }
    const [s, e] = [weekDates(this.weekAnchor)[0], weekDates(this.weekAnchor)[6]];
    const sm = MONTHS[s.getMonth()], em = MONTHS[e.getMonth()];
    return sm === em ? `${sm} ${s.getDate()}-${e.getDate()}` : `${sm} ${s.getDate()}-${em} ${e.getDate()}`;
  }

  /** Floor-local to screen. */
  sx(x: number): number {
    return this.area.x + x;
  }
  sy(y: number): number {
    return this.area.y + y;
  }

  /** A person's look: their place in the cast, or their own when they aren't in it. */
  lookOf(holder: string): Look {
    return this.looks.get(holder) ?? lookFor(holder);
  }

  /** The main entrance on the right wall, in floor coords. */
  private entryDoor(): Pt {
    const E = this.floor.entry;
    return { x: E.x + 4, y: E.y + E.h / 2 };
  }

  /** True while someone is coming or going through the entrance (its door stands open). */
  get doorOpen(): boolean {
    for (const w of this.workers.values()) if (w.leaving || w.arriving) return true;
    // A helper robot on the mat.
    const E = this.entryDoor();
    return this.helpers.some((r) => r.mode === "walk" && Math.hypot(r.x - E.x, r.y - E.y) < 26);
  }

  private syncWorkers(): void {
    // Dress everyone with work in the office, so nobody shares a look (sticky initials match too).
    const people = new Set<string>([CONTRACTOR]);
    for (const p of this.projects) for (const c of p.cards) if (c.assignee) people.add(c.assignee);
    const castKey = [...people].sort().join("\n");
    if (castKey !== this.castKey) {
      this.castKey = castKey;
      this.looks = castLooks(people);
      for (const w of this.workers.values()) w.look = this.lookOf(w.holder);
    }
    const key = `${this.floor.w}x${this.floor.h}p${this.page}`;
    const live = new Set<string>();
    const night = this.night;
    const entry = this.entryDoor();
    if (!night) {
      // Dawn caught them mid-exit: back to their desks.
      for (const [wk, w] of this.workers) {
        if (!w.leaving || w.off) continue;
        const d = this.floor.desks.find((dd) => dd.index === w.desk);
        if (!d) {
          this.workers.delete(wk);
          continue;
        }
        const home = w.spot === "seat" ? d.seat : d.side;
        w.leaving = false;
        w.arriving = true;
        w.homeward = true;
        w.dest = { x: home.x, y: home.y };
        w.path = this.workerPath(w, w.dest);
        w.mode = "walk";
      }
    }
    for (const d of this.floor.desks) {
      // After dark only whoever has overdue work stays on, at their own desk.
      if (night && !d.project.cards.some((c) => c.overdue)) continue;
      const places: [string | null, "seat" | "side"][] = night
        ? [[d.holder, "seat"]]
        : [
            [d.holder, "seat"],
            [d.visitor, "side"],
          ];
      for (const [holder, spot] of places) {
        if (!holder) continue;
        const wKey = workerKey(holder, d.index);
        live.add(wKey);
        const home = spot === "seat" ? d.seat : d.side;
        // The room and this place in it: a desk can move without the room changing size.
        const at = `${key}@${home.x},${home.y}`;
        let w = this.workers.get(wKey);
        if (!w) {
          // New faces walk in through the entrance (unless the room is hidden or still).
          const walkIn = this.booted && !night && !this.calm && this.focus === null && !this.week;
          w = { holder, look: this.lookOf(holder), desk: d.index, spot, x: walkIn ? entry.x : home.x, y: walkIn ? entry.y : home.y, path: [], mode: "walk", timer: this.sitTime(), tossIn: this.tossTime(), homeward: walkIn, leaving: false, arriving: walkIn, dx: 0, dy: -1, layoutKey: at, errand: null, say: null, late: night, hop: -999, spinAt: -999, stretchUntil: 0, bumpCd: 0, dest: null };
          if (walkIn) {
            w.dest = { x: home.x, y: home.y };
            w.path = this.workerPath(w, w.dest);
          } else {
            w.mode = spot === "seat" ? "sit" : "stay";
          }
          this.workers.set(wKey, w);
        }
        // Work again before they were out of the door: back to the desk.
        if (w.off) {
          Object.assign(w, { off: false, leaving: false, arriving: true, homeward: true, mode: "walk" as const, dest: { x: home.x, y: home.y }, path: this.workerPath(w, home) });
        }
        w.late = night;
        const moved = w.desk !== d.index || w.spot !== spot;
        const newRoom = !w.layoutKey.startsWith(`${key}@`);
        if (newRoom || (!moved && w.layoutKey !== at)) {
          // Still walking in from the entrance: keep the walk, just re-anchor it.
          if (w.arriving) {
            w.desk = d.index;
            w.spot = spot;
            w.layoutKey = at;
          } else {
            Object.assign(w, { desk: d.index, spot, x: home.x, y: home.y, path: [], mode: spot === "seat" ? "sit" : "stay", homeward: false, leaving: false, arriving: false, layoutKey: at, dx: 0, dy: -1, errand: null, say: null, dest: null });
          }
        } else if (moved) {
          w.layoutKey = at;
          this.standUp(w);
          // Their work moved to another desk: walk over on the fresh map.
          w.desk = d.index;
          w.spot = spot;
          w.path = this.workerPath(w, home);
          w.mode = "walk";
          w.homeward = true;
          w.leaving = false;
          w.arriving = false;
          w.dest = home;
          w.errand = null;
        }
      }
    }
    // Dusk: the day crew heads for the entrance instead of vanishing
    // (`late` is fresh by now, so whoever stays late is spared).
    if (night) {
      for (const w of this.workers.values()) {
        if (w.leaving || w.late || live.has(workerKey(w.holder, w.desk))) continue;
        this.standUp(w);
        w.leaving = true;
        w.arriving = false;
        w.homeward = false;
        w.errand = null;
        w.say = null;
        w.dest = { x: entry.x, y: entry.y };
        w.path = this.workerPath(w, w.dest);
        w.mode = "walk";
      }
    }
    // Whoever isn't seated anywhere is gone — unless they're still on their way out.
    for (const k of [...this.workers.keys()]) {
      if (live.has(k)) continue;
      const w = this.workers.get(k)!;
      // Taking their last card to the board, or about to.
      const stay = this.staying.get(w) ?? (w.errand?.k === "pin" && !w.homeward ? w.desk : -1);
      if (w.layoutKey.startsWith(`${key}@`) && this.floor.desks.some((d) => d.index === stay)) {
        w.desk = stay;
        continue;
      }
      if (w.leaving && this.projects.some((_, i) => i === w.desk)) continue;
      this.workers.delete(k);
    }
  }

  /** The cleaner comes in at the door (bottom left) after dark and leaves by it at dawn. */
  private door(): Pt {
    return { x: 4, y: this.floor.janitorMat.y + 6 };
  }

  private syncJanitor(): void {
    const j = this.janitor;
    if (!j) return;
    const key = `${this.floor.w}x${this.floor.h}p${this.page}`;
    if (j.layoutKey === key) return;
    const at = this.door();
    Object.assign(j, { x: at.x, y: at.y, path: [], mode: j.mode === "leave" ? "leave" : "sweep", timer: 60, fetch: null, dest: null, layoutKey: key });
  }

  private syncCat(): void {
    const key = `${this.floor.w}x${this.floor.h}p${this.page}`;
    const home = { x: Math.round(this.floor.w * 0.62), y: this.floor.h - 24 };
    if (!this.cat) {
      this.cat = { x: home.x, y: home.y, path: [], dx: 0, dy: 1, mode: "sit", timer: 300, perch: null, bed: null, stroll: null, across: 0, batted: false, batTimer: 0, rugNap: false, say: null, petAt: -999, dest: null, layoutKey: key };
      return;
    }
    const c = this.cat;
    if (c.layoutKey === key) {
      if (c.perch !== null && !this.floor.desks.some((d) => d.index === c.perch)) {
        c.perch = null;
        if (c.mode === "prowl") c.mode = "sit";
      }
      return;
    }
    Object.assign(c, { x: home.x, y: home.y, path: [], mode: c.mode === "walk" || c.mode === "prowl" ? "sit" : c.mode, timer: 200, perch: null, bed: null, stroll: null, batted: false, batTimer: 0, rugNap: false, dest: null, layoutKey: key });
  }

  /** Mint plants for projects past the done milestone; returns the floor's extra plant count. */
  private syncDecor(): number {
    this.unlocked = [];
    if (this.data.demo) return Math.min(MAX_EXTRA_PLANTS, DEMO_PLANTS.length);
    for (const p of this.projects) {
      if (p.doneTotal >= PLANT_MILESTONE && !this.decor.has(plantId(p.id))) {
        this.decor.add(plantId(p.id));
        this.unlocked.push(plantId(p.id));
        this.decorDirty = true;
      }
    }
    return Math.min(MAX_EXTRA_PLANTS, this.decor.size);
  }

  /** Where a robot docks: the resident's charging pad on the front strip, helpers beside it. */
  private dock(n = 0): Pt {
    return { x: 24 + n * 17, y: this.floor.h - 13 };
  }

  /** The charging pad, in floor coords, for the renderer. */
  dockHome(): Pt {
    return this.dock();
  }

  private roomKey(): string {
    return `${this.floor.w}x${this.floor.h}p${this.page}`;
  }

  private makeRobot(n: number, at: Pt): Robot {
    return { n, session: null, last: null, ended: null, spot: null, x: at.x, y: at.y, path: [], mode: "idle", desk: null, ref: null, timer: 0, dx: 0, dy: -1, active: false, fetch: null, fetchMess: null, curiosity: null, curiosityPlant: 0, curiosityCd: 720, say: null, windup: null, dest: null, layoutKey: this.roomKey() };
  }

  private syncRobot(): void {
    const key = this.roomKey();
    if (!this.robot) {
      this.robot = this.makeRobot(0, this.dock());
      return;
    }
    // A helper on its way out doesn't survive a change of room.
    this.helpers = this.helpers.filter((r) => r.session !== null || r.layoutKey === key);
    for (const r of this.robots) {
      const a = r.session !== null ? this.agents.get(r.session) : undefined;
      const newRoom = r.layoutKey !== key;
      r.layoutKey = key;
      if (a) {
        // Its desk may have moved, changed number or gone to another page.
        const i = a.at ? this.projects.findIndex((p) => p.id === a.at) : -1;
        const d = this.floor.desks.find((x) => x.index === i);
        const was = r.spot;
        r.spot = null;
        const spot = d ? this.robotSpot(r, d) : null;
        if (newRoom) {
          const at = spot ?? this.dock(r.n);
          Object.assign(r, { x: at.x, y: at.y, path: [], dest: null, mode: spot ? ("work" as const) : ("idle" as const), desk: d ? d.index : null, spot, timer: 300, dx: 0, dy: -1, fetch: null, fetchMess: null, curiosity: null, windup: null });
        } else if (d && spot && was && was.x === spot.x && was.y === spot.y) {
          r.desk = d.index;
          r.spot = spot;
        } else this.dispatch(r, a);
        continue;
      }
      if (!newRoom) continue;
      const home = this.dock(r.n);
      Object.assign(r, { x: home.x, y: home.y, path: [], dest: null, spot: null, mode: "idle" as const, desk: null, dx: 0, dy: -1, fetch: null, fetchMess: null, curiosity: null, windup: null });
    }
  }

  private layoutHeader(): void {
    const f = this.frame;
    const y = f.top.y + 2;
    this.backBtn = { x: f.top.lx + 2, y, w: textWidth("< OFFICE") + 8, h: 9 };
    this.nextBtn = { x: f.top.rx - 11, y, w: 9, h: 9 };
    // Room between the arrows for the week range ("NOV 30-DEC 6" needs ~48px).
    this.prevBtn = { x: this.nextBtn.x - (this.week && this.focus === null ? 66 : 34), y, w: 9, h: 9 };
    this.tabBtns = [];
    if (this.focus !== null) {
      let x = this.prevBtn.x - 6;
      for (const tab of ["notes", "board"] as const) {
        const label = this.tabLabel(tab);
        const w = textWidth(label) + 8;
        x -= w;
        this.tabBtns.unshift({ tab, rect: { x, y, w, h: 9 } });
        x -= 3;
      }
    } else {
      // The week wall toggle sits left of the page arrows.
      const label = this.week ? "OFFICE" : "WEEK";
      const w = textWidth(label) + 8;
      this.calBtn = { x: this.prevBtn.x - 6 - w, y, w, h: 9 };
      this.ambientBtn = { x: this.calBtn.x - 13, y, w: 9, h: 9 };
    }
    const d = this.deskArea;
    this.notesNextBtn = { x: d.x + d.w - 10, y: d.y + d.h - 10, w: 9, h: 9 };
    this.notesPrevBtn = { x: this.notesNextBtn.x - 34, y: this.notesNextBtn.y, w: 9, h: 9 };
  }

  tabLabel(tab: DeskTab): string {
    return tab === "board" ? `BOARD ${this.focused?.cards.length ?? 0}` : `NOTES ${this.focused?.notes.length ?? 0}`;
  }

  /** Frames between a worker's breaks. */
  private sitTime(): number {
    return 900 + Math.floor(this.rnd() * 1800);
  }

  /** Frames between a seated worker's throws at the bin. */
  private tossTime(): number {
    return 1500 + Math.floor(this.rnd() * 3000);
  }

  private tickClock(): void {
    const d = this.clock();
    this.nowMs = d.getTime();
    this.clockText = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    this.daylight = daylightAt(d);
    this.season = seasonAt(d);
    this.raining = isRainyAt(d);
  }

  deskFor(w: Worker): Desk | undefined {
    return this.floor.desks.find((d) => d.index === w.desk);
  }

  step(): void {
    this.t++;
    if (this.t % 60 === 0) this.tickClock();
    const night = this.night;
    if (night !== this.wasNight) {
      this.wasNight = night;
      // Dusk and dawn hand the lights back to the daylight.
      this.lights = "auto";
      this.syncWorkers();
      // Swept by morning; with Reduce Motion nobody comes to do it, so it is just gone.
      if (!night || this.calm) this.traces = [];
    }
    if (this.party && this.t - this.party.t0 > PARTY_FRAMES) this.party = null;
    if (this.opened && this.t - this.opened.t > 40) this.opened = null;
    if (this.fx.length) this.fx = this.fx.filter((f) => this.t - f.t0 < f.life + f.delay);
    if (this.pops.length) this.pops = this.pops.filter((p) => this.t - p.t0 < 40);
    this.batch.update();
    // Sunbeam motes: a couple alive per open window while the sun is up.
    if (!this.calm && !this.raining && this.daylight > 0.3 && this.t % 6 === 0) {
      const open = this.floor.windows.map((w, i) => ({ w, i })).filter(({ i }) => !this.blinds.has(i));
      if (open.length) {
        const { w } = open[Math.floor(this.rnd() * open.length)];
        this.batch.mote(w.x + 4 + this.rnd() * Math.max(4, w.w - 6), this.floor.wall.h + 4);
      }
    }
    if (this.fresh.size) for (const [id, t] of this.fresh) if (this.t - t > FRESH_FRAMES) this.fresh.delete(id);
    if (this.intents.size) for (const [id, t] of this.intents) if (this.t - t > AGENT_WINDOW) this.intents.delete(id);
    for (const w of this.workers.values()) this.stepWorker(w);
    this.stepPapers();
    this.stepMesses();
    for (const r of this.robots) this.stepRobot(r);
    this.stepPrinter();
    this.stepCairn();
    this.stepTyping();
    this.stepJanitor();
    this.stepCat();
    this.stepManager();
    this.separate();
  }

  /**
   * Progress watchdog for in-flight walkers. Every 30 frames a walker that
   * covered less than 6px (half the walking pace) counts a slow check; after
   * six slow checks it resteps aside and re-routes, jittering an errand goal
   * so a camper standing on the exact spot can't pin it there forever.
   */
  private unstick(
    e: { x: number; y: number; mode: string; dest: Pt | null },
    repath: () => void,
    jitter: boolean,
  ): void {
    let s = this.stuckWatch.get(e);
    if (!s) {
      s = { x: e.x, y: e.y, n: 0 };
      this.stuckWatch.set(e, s);
    }
    if (e.mode !== "walk" || this.t % 30 !== 0) return;
    const moved = Math.hypot(e.x - s.x, e.y - s.y);
    s.x = e.x;
    s.y = e.y;
    if (moved >= 6) {
      s.n = 0;
      return;
    }
    if (++s.n < 6) return;
    s.n = 0;
    e.x += (this.rnd() - 0.5) * 4;
    e.y += (this.rnd() - 0.5) * 4;
    if (jitter && e.dest) e.dest = { x: e.dest.x + (this.rnd() - 0.5) * 6, y: e.dest.y + (this.rnd() - 0.5) * 6 };
    repath();
  }

  /**
   * Soft body separation so walkers never overlap each other or sitters.
   * Two passes: movers are repelled radially, and sidestep right whenever a
   * body is ahead of them — single-file followers step off the lane and walk
   * around instead of pinning the leader nose-to-tail, and head-on pairs
   * pass each other rather than stalling. Nudges stay capped near one step
   * so they can't fight arrival.
   */
  private separate(): void {
    if (this.calm) return;
    interface Body {
      x: number;
      y: number;
      dx: number;
      dy: number;
    }
    const all: Body[] = [];
    const movers: { e: Body; path: Pt[] }[] = [];
    const consider = (e: Body, isMoving: boolean, path: Pt[]) => {
      all.push(e);
      if (isMoving) movers.push({ e, path });
    };
    for (const w of this.workers.values()) consider(w, w.mode === "walk", w.path);
    for (const r of this.robots) consider(r, r.mode === "walk", r.path);
    if (this.janitor) consider(this.janitor, this.janitor.mode === "walk" || this.janitor.mode === "leave", this.janitor.path);
    if (this.cat) consider(this.cat, this.cat.mode === "walk" || this.cat.mode === "prowl", this.cat.path);
    const R = 9;
    for (let pass = 0; pass < 2; pass++) {
      for (const { e: m, path } of movers) {
        // Arrival grip: separation yields near the walker's own goal so the
        // final step onto a crowded spot still lands.
        const end = path[path.length - 1];
        const grip = end ? Math.max(0.15, Math.min(1, (Math.hypot(end.x - m.x, end.y - m.y) - 2) / 7)) : 1;
        const hl = Math.hypot(m.dx, m.dy) || 1;
        const hx = m.dx / hl, hy = m.dy / hl;
        let px = 0, py = 0;
        for (const o of all) {
          if (o === m) continue;
          const rx = o.x - m.x, ry = o.y - m.y;
          const d = Math.hypot(rx, ry);
          if (d <= 0.01 || d >= R) continue;
          const f = ((R - d) / R) * grip;
          // Radial: out of the bubble.
          px += (-rx / d) * f;
          py += (-ry / d) * f;
          // Sidestep right when the body is ahead: flow around, never stall.
          const ahead = (rx * hx + ry * hy) / d;
          if (ahead > 0.3) {
            const s = ahead * f * 0.9;
            px += -hy * s;
            py += hx * s;
          }
        }
        const n = Math.hypot(px, py);
        if (n > 0.01) {
          const cap = Math.min(0.5, n);
          m.x += (px / n) * cap;
          m.y += (py / n) * cap;
        }
      }
    }
  }

  /** One step along a walker's path; true once it has arrived. */
  private walkOn(e: Walker, speed = WALK): boolean {
    const next = e.path[0];
    if (!next) return true;
    const dx = next.x - e.x;
    const dy = next.y - e.y;
    const dist = Math.hypot(dx, dy);
    e.dx = dx / (dist || 1);
    e.dy = dy / (dist || 1);
    if (dist <= speed) {
      e.x = next.x;
      e.y = next.y;
      e.path.shift();
    } else {
      e.x += e.dx * speed;
      e.y += e.dy * speed;
    }
    return false;
  }

  /** Machine and planter footprints the BFS walkers steer around (no walls, no desks). */
  propBlocks(): Rect[] {
    const F = this.floor;
    const blocks: Rect[] = [];
    const prop = (x: number, y: number, w: number, h: number) => blocks.push({ x: x - w / 2, y: y - h / 2, w, h });
    prop(F.coffee.x, F.coffee.y, 14, 12);
    prop(F.cooler.x, F.cooler.y, 14, 12);
    prop(F.printer.x, F.printer.y, 16, 12);
    prop(F.bin.x, F.bin.y, 8, 8);
    blocks.push({ x: F.cairn.x - CAIRN_TRAY, y: F.cairn.y - 6, w: CAIRN_TRAY * 2, h: 12 });
    if (F.lounge) {
      const k = F.zoom / 2;
      prop(F.lounge.sofa.x, F.lounge.sofa.y, SOFA_W * k, SOFA_D * k);
      prop(F.lounge.lamp.x, F.lounge.lamp.y, 8, 8);
    }
    for (const p of F.plants) blocks.push({ x: p.x - 9, y: p.y - 10, w: 18, h: 14 });
    return blocks;
  }

  /** Solid footprints the BFS walkers steer around: desks, propBlocks, and wall margins. */
  walkBlocks(): Rect[] {
    const F = this.floor;
    const blocks = F.desks.map((d) => d.hit);
    blocks.push(...this.propBlocks());
    // Keep clear of the walls all round (the top strip covers the wall itself).
    blocks.push({ x: 0, y: 0, w: F.w, h: 40 });
    blocks.push({ x: 0, y: 0, w: 4, h: F.h });
    blocks.push({ x: F.w - 4, y: 0, w: 4, h: F.h });
    blocks.push({ x: 0, y: F.h - 4, w: F.w, h: 4 });
    // The entrance doorway itself (leavers step onto its exact point last).
    blocks.push({ x: F.entry.x, y: F.entry.y, w: F.entry.w, h: F.entry.h });
    return blocks;
  }

  /** A walk around the desks (cleaner and cat), like the robot's. */
  private freePath(from: Pt, to: Pt): Pt[] {
    if (!this.floor.desks.length) return [{ x: Math.round(to.x), y: Math.round(to.y) }];
    return routeFree(from, to, this.walkBlocks(), this.floor.w, this.floor.h);
  }

  /** A random clear spot on the floor, away from the desks. */
  private freeSpot(): Pt {
    const F = this.floor;
    for (let i = 0; i < 12; i++) {
      const p = { x: Math.round(12 + this.rnd() * (F.w - 24)), y: Math.round(F.wall.h + 14 + this.rnd() * (F.h - F.wall.h - 26)) };
      if (!F.desks.some((d) => inRect(d.hit, p.x, p.y, 5))) return p;
    }
    return { x: Math.round(F.w / 2), y: F.h - 24 };
  }

  // ── Errands and props ────────────────────────────────────────────────

  private spot(kind: SpotKind): { kind: SpotKind; at: Pt } | undefined {
    return this.floor.spots.find((s) => s.kind === kind);
  }

  /** Where someone stands to water planter `i`: just in front of it, by the back wall. */
  plantSpot(i: number): Pt | null {
    const p = this.floor.plants[i];
    return p ? { x: p.x, y: p.y + 10 } : null;
  }

  /** Planter `i`'s name: the corner one is the office's, the rest are projects' milestones. */
  plantLabel(i: number): string {
    if (i === 0) return "OFFICE PLANT";
    const ids = this.data.demo ? DEMO_PLANTS : [...this.decor];
    const id = ids[i - 1];
    const p = id ? this.projects.find((q) => plantId(q.id) === id) : undefined;
    return p ? `${p.name} · ${p.doneTotal} DONE` : "A FINISHED PROJECT";
  }

  /** The seated worker nearest `near` who is free to get up (not staying late, not already out). */
  private idleWorker(near: Pt, except?: Worker): Worker | null {
    let best: Worker | null = null;
    let bd = Infinity;
    for (const w of this.workers.values()) {
      if (w === except || w.mode !== "sit" || w.late || w.errand || !this.deskFor(w)) continue;
      const d = Math.abs(w.x - near.x) + Math.abs(w.y - near.y);
      if (d < bd) {
        bd = d;
        best = w;
      }
    }
    return best;
  }

  /** A worker's walk to a point: BFS around everything placed in the room,
   * then the last step onto the exact spot (chair, machine, garden edge).
   * The walkability map is rebuilt from the placed rectangles on every trip,
   * so it can never disagree with the room the way fixed lanes could. */
  private workerPath(from: Pt, to: Pt): Pt[] {
    const path = routeFree(from, to, this.walkBlocks(), this.floor.w, this.floor.h);
    const end = path[path.length - 1];
    if (end && (end.x !== Math.round(to.x) || end.y !== Math.round(to.y))) {
      path.push({ x: Math.round(to.x), y: Math.round(to.y) });
    }
    return path;
  }

  /** Send a worker from their desk to `to` on an errand. */
  private sendTo(w: Worker, to: Pt, errand: Errand): void {
    const d = this.deskFor(w);
    if (!d) return;
    w.path = this.workerPath(w, to);
    w.mode = "walk";
    w.homeward = false;
    w.errand = errand;
    w.dest = { x: to.x, y: to.y };
    w.say = null;
  }

  /** Sitting on the sofa. */
  resting(w: Worker): boolean {
    return w.mode === "stay" && w.errand?.k === "rest";
  }

  /** A sofa seat nobody is in or on the way to. */
  private freeSeat(): number | null {
    const seats = this.floor.lounge?.seats ?? [];
    const i = seats.findIndex((_, n) => ![...this.workers.values()].some((w) => w.errand?.k === "rest" && w.errand.seat === n));
    return i < 0 ? null : i;
  }

  private sendToSofa(w: Worker): boolean {
    const seat = this.freeSeat();
    if (seat === null) return false;
    this.sendTo(w, this.floor.lounge!.seats[seat].front, { k: "rest", seat });
    return true;
  }

  /** Off the sofa and onto the floor in front of it, before walking anywhere. */
  private standUp(w: Worker): void {
    if (!this.resting(w) || w.errand?.k !== "rest") return;
    const front = this.floor.lounge?.seats[w.errand.seat]?.front;
    if (front) Object.assign(w, front);
  }

  /** A worker reached the far end of an errand. */
  private arrive(w: Worker): void {
    const e = w.errand;
    if (!e) return;
    switch (e.k) {
      case "coffee":
        this.brew();
        w.timer = 150;
        return;
      case "pin": {
        this.pin(e.color, e.n);
        this.boardPulse = this.t;
        this.hear("office-pin", false);
        w.hop = this.t;
        w.say = null;
        w.timer = 80;
        const b = this.floor.doneBoard;
        if (!this.calm) this.batch.ring(b.x + b.w - 10, b.y + b.h / 2, e.color, 16, 30);
        return;
      }
      case "rest": {
        const seat = this.floor.lounge?.seats[e.seat];
        if (!seat) return;
        w.x = seat.at.x;
        w.y = seat.at.y;
        w.timer = 500 + Math.floor(this.rnd() * 600);
        this.litter("crumbs", seat.front.x, seat.front.y);
        const company = [...this.workers.values()].some((o) => o !== w && this.resting(o));
        w.say = { text: company ? this.gossip() || "HI!" : "AHH", t0: this.t };
        return;
      }
      case "chat":
        if (e.text) w.say = { text: e.text, t0: this.t };
        w.timer = (e.text ? sayDuration(e.text) : SAY_FRAMES) + 20;
        return;
      case "water":
        this.plantWatered.set(e.plant, this.t);
        this.plantTouched.set(e.plant, this.t);
        if (this.floor.plants[e.plant]) this.litter("leaf", this.floor.plants[e.plant].x, this.floor.plants[e.plant].y + 12);
        w.timer = 110;
        return;
      case "print": {
        if (this.printerJammed) {
          w.errand = { k: "unjam", project: e.project };
          w.timer = 60;
          w.say = { text: "C'MON...", t0: this.t };
          this.printerBonkAt = this.t;
          return;
        }
        // Collect the printout and take it to its desk.
        const i = this.projects.findIndex((p) => p.id === e.project);
        const desk = this.floor.desks.find((d) => d.index === i);
        if (!desk) {
          w.errand = { k: "deliver", project: e.project };
          w.timer = 60;
          return;
        }
        w.errand = { k: "deliver", project: e.project };
        w.dest = { x: desk.side.x, y: desk.side.y };
        w.path = this.workerPath(w, w.dest);
        w.mode = "walk";
        return;
      }
      case "unjam":
        return;
      case "deliver":
        w.timer = 60;
        w.errand = null;
        return;
      case "tidy": {
        const idx = this.messes.findIndex((m) => m.id === e.messId);
        if (idx >= 0) {
          const m = this.messes.splice(idx, 1)[0];
          this.pops.push({ x: m.x, y: m.y, t0: this.t, label: "TIDY!" });
        }
        w.timer = 45;
        return;
      }
      case "visit": {
        const od = this.floor.desks.find((d) => d.index === e.desk);
        if (od) {
          const greet = this.rnd() < 0.5 ? `HOW'S ${clip(od.project.name, 14)}?` : "NEED A HAND?";
          w.say = { text: greet, t0: this.t };
          w.timer = Math.max(w.timer, sayDuration(greet) + 20);
          const partner = [...this.workers.values()].find((p) => p !== w && p.desk === od.index && p.mode === "sit" && !p.say);
          if (partner) {
            const reply = od.project.doneThisWeek > 0 ? "SHIPPING IT!" : od.project.cards.length ? `${od.project.cards.length} TO GO` : "ALMOST THERE";
            partner.say = { text: reply, t0: this.t + 16 };
            if (od.project.doneThisWeek > 0) {
              w.hop = this.t;
              partner.hop = this.t;
            }
          }
        }
        return;
      }
      case "stack":
        // Too late if it is already swaying or down: they look at the mess instead.
        if (this.cairnBusy) w.say = { text: this.cairnFalling ? "WHOA..." : "OH NO", t0: this.t };
        else this.addStone({ x: w.x, y: w.y });
        w.timer = 70;
        return;
    }
  }

  /** The cairn is swaying from its last stone, or its stones are still on the floor. */
  get cairnBusy(): boolean {
    const c = this.cairn;
    return c.falls || this.t - c.swayAt < CAIRN_SWAY || this.t - c.fallAt < CAIRN_FALL;
  }

  /** Swaying toward a fall right now. */
  get cairnFalling(): boolean {
    return this.cairn.falls && this.t - this.cairn.swayAt < CAIRN_SWAY;
  }

  /** One more stone. Past five it sways, and the taller it stands the likelier the sway ends in a fall. */
  addStone(from?: Pt): void {
    const c = this.cairn;
    if (this.cairnBusy) return;
    c.stones = Math.min(CAIRN_MAX, c.stones + 1);
    if (c.stones > c.best) {
      c.best = c.stones;
      this.best = c.best;
      this.bestDirty = true;
      c.newBestAt = this.t;
    }
    c.placedAt = this.t;
    this.hear("office-stone");
    if (!this.calm) {
      const fc = this.floor.cairn;
      this.batch.puff(fc.x - 6, fc.y - 1);
      this.batch.puff(fc.x + 6, fc.y - 1);
    }
    c.tossFrom = from ? { ...from } : null;
    c.nudged = false;
    if (c.stones > CAIRN_SAFE) {
      c.swayAt = this.t;
      c.falls = c.stones >= CAIRN_MAX || this.rnd() < (c.stones - CAIRN_SAFE) * 0.2;
    }
  }

  /** A sway that was going to fall does: the top stones scatter with bounces and whoever stacked the last one reacts. */
  private stepCairn(): void {
    const c = this.cairn;
    for (const fs of c.fallenStones) fs.t++;
    if (c.fallenStones.length && this.t - c.fallAt >= CAIRN_FALL) c.fallenStones = [];
    if (!c.falls || this.t - c.swayAt < CAIRN_SWAY) return;
    c.falls = false;
    c.fallAt = this.t;
    this.hear("office-tumble");
    if (!this.calm) {
      const fc = this.floor.cairn;
      this.batch.puff(fc.x - 8, fc.y - 1);
      this.batch.puff(fc.x + 8, fc.y - 1);
      this.batch.puff(fc.x, fc.y - 3);
    }
    c.fallen = c.stones - CAIRN_BASE;
    const fc = this.floor.cairn;
    let h = cairnHeight(CAIRN_BASE);
    const scattered: CairnState["fallenStones"] = [];
    for (let j = 0; j < c.fallen; j++) {
      const idx = CAIRN_BASE + j;
      const st = cairnStone(idx);
      const side = j % 2 ? 1 : -1;
      const tx = Math.max(8, Math.min(this.floor.w - 8, fc.x + side * (9 + ((j * 7) % 13)) + ((idx % 3) - 1) * 2));
      const ty = Math.min(this.floor.h - 4, fc.y + 2 + ((j * 5) % 6));
      scattered.push({
        idx,
        sx: fc.x + st.dx,
        sy: fc.y - h - st.h,
        tx,
        ty,
        t: 0,
        dur: 16 + j * 2,
        ang: (this.rnd() - 0.5) * 1.4,
      });
      h += st.h;
    }
    c.fallenStones = scattered;
    c.stones = CAIRN_BASE;
    const s = this.spot("cairn");
    for (const w of this.workers.values()) {
      if (w.errand?.k === "stack" && s && Math.abs(w.x - s.at.x) + Math.abs(w.y - s.at.y) < 4) {
        w.say = { text: this.rnd() < 0.5 ? "WHOOPS!" : "SO CLOSE!", t0: this.t };
      }
    }
  }

  private tapCairn(): void {
    // Allow one steady nudge during a non-max wobble; at CAIRN_MAX the stack always topples.
    if (this.cairnFalling && this.cairn.stones < CAIRN_MAX && !this.cairn.nudged) {
      this.cairn.nudged = true;
      if (this.rnd() < 0.45) {
        this.cairn.falls = false;
        this.pops.push({ x: this.floor.cairn.x, y: this.floor.cairn.y - cairnHeight(this.cairn.stones), t0: this.t, label: "PHEW!" });
      }
      return;
    }
    if (this.cairnBusy) return;
    const s = this.spot("cairn");
    const w = s && !this.calm ? this.idleWorker(s.at) : null;
    const d = w && this.deskFor(w);
    // Someone walks over with a stone; with nobody free (or Reduce Motion) it just goes on.
    if (w && s && d) this.sendTo(w, s.at, { k: "stack" });
    else this.addStone();
  }

  /** The coffee machine makes a cup: steam, and one more on today's count. */
  private brew(): void {
    const day = toDateKey(this.clock());
    if (day !== this.cupsDay) {
      this.cupsDay = day;
      this.cups = 0;
    }
    this.cups++;
    this.steamAt = this.t;
    this.hear("office-brew");
  }

  /** Today's cups (zero once the date has moved on). */
  get cupsToday(): number {
    return this.cupsDay === toDateKey(this.clock()) ? this.cups : 0;
  }

  /** Office gossip for the water cooler: mostly the latest changes, else how the week is going. */
  gossip(): string {
    if (this.news.length && this.rnd() < 0.7) return `HEARD? ${this.news[Math.floor(this.rnd() * this.news.length)]}`;
    const { done, overdue } = this.boardStats;
    const busiest = [...this.projects].sort((a, b) => b.cards.length - a.cards.length)[0];
    const lines = [
      done ? `${done} DONE THIS WEEK!` : "SLOW WEEK, HUH?",
      overdue ? `${overdue} OVERDUE...` : "ALL ON TIME!",
      busiest ? `${busiest.name} IS BUSY` : "QUIET TODAY",
    ];
    return lines[Math.floor(this.rnd() * lines.length)];
  }

  private tapCoffee(): void {
    const s = this.spot("coffee");
    const w = s && !this.calm ? this.idleWorker(s.at) : null;
    // Someone gets up for it; with nobody free the machine just brews.
    const d = w && this.deskFor(w);
    if (w && s && d) this.sendTo(w, s.at, { k: "coffee" });
    else this.brew();
  }

  private tapCooler(): void {
    const s = this.spot("cooler");
    this.coolerAt = this.t;
    this.hear("office-water");
    if (!s || this.calm) return;
    const a = this.idleWorker(s.at);
    if (!a) return;
    const b = this.idleWorker(s.at, a);
    const da = this.deskFor(a);
    if (!da) return;
    this.sendTo(a, s.at, { k: "chat", text: this.gossip() });
    // A second person a step further along answers (they arrive a moment later).
    const db = b && this.deskFor(b);
    if (b && db) this.sendTo(b, { x: s.at.x - 12, y: s.at.y }, { k: "chat", text: REPLIES[Math.floor(this.rnd() * REPLIES.length)] });
  }

  private tapPlant(i: number): void {
    this.plantTouched.set(i, this.t);
    const p = this.floor.plants[i];
    if (!this.calm && p && this.cat && this.cat.perch === null && this.cat.mode !== "walk" && Math.hypot(p.x - this.cat.x, p.y - this.cat.y) < 75) {
      this.cat.dest = { x: p.x, y: p.y + 8 };
      this.cat.path = this.freePath(this.cat, this.cat.dest);
      this.cat.mode = "walk";
      this.cat.stroll = null;
      this.cat.bed = null;
      this.cat.rugNap = false;
    }
    const at = this.plantSpot(i);
    const w = at && !this.calm ? this.idleWorker(at) : null;
    const d = w && this.deskFor(w);
    if (w && at && d) this.sendTo(w, at, { k: "water", plant: i });
  }

  private openBoard(): void {
    const a = this.area;
    const F = this.floor;
    const rows = this.projects
      .map((p, index) => ({ p, index, n: this.doneCount(p) }))
      .filter((r) => r.n > 0)
      .sort((x, y) => y.n - x.n || x.index - y.index)
      .slice(0, 8);
    const title = `DONE ${this.donePeriod} · ${this.boardStats.done}`;
    const names = rows.map((r) => clip(r.p.name, 16));
    const width = Math.min(a.w - 8, Math.max(textWidth(title) + 8, textWidth("NOTHING YET") + 8, ...rows.map((r, i) => textWidth(names[i]) + textWidth(`${r.n}`) + 22)));
    const height = 12 + Math.max(1, rows.length) * 9 + 3;
    const cx = this.sx(F.doneBoard.x + F.doneBoard.w / 2);
    const x = Math.round(Math.max(a.x + 2, Math.min(a.x + a.w - width - 2, cx - width / 2)));
    const y = Math.round(Math.max(a.y + 2, Math.min(a.y + a.h - height - 2, this.sy(F.doneBoard.y + F.doneBoard.h + 3))));
    this.boardPanel = {
      rect: { x, y, w: width, h: height },
      title,
      rows: rows.map((r, i) => ({ index: r.index, name: names[i], n: `${r.n}`, accent: r.p.accent, rect: { x: x + 2, y: y + 12 + i * 9, w: width - 4, h: 9 } })),
    };
  }

  /** New notes print one at a time (with occasional jams); then someone carries each to its desk. */
  private print(project: string): void {
    this.printing = { project, t0: this.t };
    this.hear("office-print");
  }

  private stepPrinter(): void {
    if (!this.printing) {
      const project = this.printQueue.shift();
      if (project) this.print(project);
      return;
    }
    if (this.t - this.printing.t0 < PRINT_FRAMES) return;
    const { project } = this.printing;
    this.printing = null;
    if (!project) return;
    if (!this.calm && this.rnd() < 0.25) this.printerJammed = true;
    const s = this.spot("printer");
    const w = s && !this.calm ? this.idleWorker(s.at) : null;
    const d = w && this.deskFor(w);
    if (w && s && d) this.sendTo(w, s.at, { k: "print", project });
  }

  private stepJanitor(): void {
    if (!this.janitor) {
      if (!this.night) return;
      const at = this.door();
      this.janitor = { x: at.x, y: at.y, path: [], dx: 1, dy: 0, mode: "sweep", timer: 30, fetch: null, fetchMess: null, say: null, dest: null, layoutKey: `${this.floor.w}x${this.floor.h}p${this.page}` };
    }
    const j = this.janitor;
    if (j.say && !this.isSpeaking(j.say)) j.say = null;
    // Dawn: head for the door.
    if (!this.night && j.mode !== "leave") {
      j.mode = "leave";
      j.fetch = null;
      j.fetchMess = null;
      j.dest = this.door();
      j.path = this.freePath(j, j.dest);
    }
    if (j.mode === "leave") {
      if (this.walkOn(j, WALK * 0.8)) this.janitor = null;
      return;
    }
    if (j.mode === "walk") {
      if (!this.walkOn(j, WALK * 0.8)) return;
      const p = j.fetch;
      j.fetch = null;
      if (p && p.state === "floor" && this.papers.includes(p)) {
        this.papers.splice(this.papers.indexOf(p), 1);
        this.swept++;
      }
      const left = j.fetchTrace ? this.traces.indexOf(j.fetchTrace) : -1;
      j.fetchTrace = null;
      if (left >= 0) {
        this.traces.splice(left, 1);
        this.swept++;
      }
      const m = j.fetchMess;
      j.fetchMess = null;
      if (m && m.state === "floor") {
        const mi = this.messes.indexOf(m);
        if (mi >= 0) this.messes.splice(mi, 1);
      }
      j.mode = "sweep";
      j.timer = 90 + Math.floor(this.rnd() * 120);
      return;
    }
    if (this.calm || --j.timer > 0) return;
    // Next: a missed paper ball, else a floor mess, else another patch of floor.
    let target: Pt | null = null;
    let bd = Infinity;
    for (const p of this.papers) {
      if (p.state !== "floor") continue;
      const d = Math.abs(p.x - j.x) + Math.abs(p.y - j.y);
      if (d < bd) {
        bd = d;
        target = p;
        j.fetch = p;
        j.fetchMess = null;
      }
    }
    if (!target) {
      for (const m of this.messes) {
        if (m.state !== "floor") continue;
        const d = Math.abs(m.x - j.x) + Math.abs(m.y - j.y);
        if (d < bd) {
          bd = d;
          target = m;
          j.fetchMess = m;
          j.fetch = null;
        }
      }
    }
    if (!target) {
      for (const t of this.traces) {
        const d = Math.abs(t.x - j.x) + Math.abs(t.y - j.y);
        if (d >= bd) continue;
        bd = d;
        target = t;
        j.fetchTrace = t;
      }
    }
    if (!target) target = this.freeSpot();
    j.dest = { x: target.x, y: target.y };
    j.path = this.freePath(j, target);
    j.mode = "walk";
  }

  /** Where the cat is drawn and clicked: on the floor, or curled on top of a desk's monitor. */
  catAt(): Pt & { lift: number } {
    const c = this.cat;
    const d = c.perch !== null ? this.floor.desks.find((x) => x.index === c.perch) : undefined;
    if (!d) return { x: c.x, y: c.y, lift: 0 };
    const z = this.floor.zoom;
    // Strolling along the desk's front edge, in front of the monitor and keyboard.
    if (c.mode === "prowl") return { x: Math.round(d.cx + c.across), y: d.cy + Math.round(2.5 * z), lift: 5 * z };
    return { x: d.cx, y: d.cy - Math.round(3.5 * z), lift: 10 * z };
  }

  private stepCat(): void {
    const c = this.cat;
    if (!c) return;
    if (c.say && !this.isSpeaking(c.say)) c.say = null;
    const k = this.floor.zoom / 2;
    if (c.mode === "prowl") {
      if (c.batTimer > 0) {
        c.batTimer--;
        return;
      }
      const d = this.floor.desks.find((x) => x.index === c.perch);
      const end = 17 * k;
      // Mid-prowl bump: occasionally bat a mug off the front of the desk.
      if (d && !c.batted && c.across >= 4 * k) {
        c.batted = true;
        if (!this.calm && this.messes.length < 5 && this.rnd() < 0.35) {
          c.batTimer = 22;
          c.say = { text: "MEOW", t0: this.t };
          const sx = d.cx + Math.round(7 * k);
          const sy = d.cy;
          const tx = Math.max(12, Math.min(this.floor.w - 12, d.cx + Math.round((8 + (this.rnd() - 0.5) * 8) * k)));
          const ty = Math.min(this.floor.h - 14, d.cy + Math.round(22 * k));
          this.spawnMess("mug", sx, sy, tx, ty, 12, 26, "#f4f6fa", d.index);
          const sitter = [...this.workers.values()].find((w) => w.desk === d.index && w.mode === "sit");
          if (sitter) {
            sitter.say = { text: "HEY!", t0: this.t + 10 };
            sitter.hop = this.t + 10;
          }
          return;
        }
      }
      c.across += 0.3;
      c.dx = 1;
      c.dy = 0;
      if (d && c.across < end) return;
      // Off the far end, back onto the floor.
      if (d) {
        c.x = Math.min(this.floor.w - 4, d.hit.x + d.hit.w + 3);
        c.y = d.cy + Math.round(6 * k);
      }
      c.perch = null;
      c.batted = false;
      c.mode = "sit";
      c.timer = 200 + Math.floor(this.rnd() * 300);
      return;
    }
    if (c.mode === "walk") {
      if (!this.walkOn(c, WALK * 0.9)) return;
      const strollOn = c.stroll !== null ? this.floor.desks.find((d) => d.index === c.stroll) : undefined;
      c.stroll = null;
      if (strollOn) {
        // Hop up at the near end and walk across the desk.
        c.perch = strollOn.index;
        c.mode = "prowl";
        c.across = -17 * k;
        c.batted = false;
        c.batTimer = 0;
        return;
      }
      if (c.rugNap) {
        c.rugNap = false;
        c.mode = "sleep";
        c.timer = 1500;
        return;
      }
      if (c.bed !== null && this.floor.desks.some((d) => d.index === c.bed)) {
        c.perch = c.bed;
        c.mode = "sleep";
        c.timer = 2400 + Math.floor(this.rnd() * 2400);
      } else {
        c.mode = this.rnd() < 0.35 ? "sleep" : "sit";
        c.timer = c.mode === "sleep" ? 900 + Math.floor(this.rnd() * 1200) : 300 + Math.floor(this.rnd() * 600);
      }
      c.bed = null;
      return;
    }
    if (this.calm || --c.timer > 0) return;
    // Hop down off a desk before going anywhere.
    if (c.perch !== null) {
      const d = this.floor.desks.find((x) => x.index === c.perch);
      if (d) {
        c.x = d.side.x;
        c.y = d.side.y;
      }
      c.perch = null;
    }
    // After dark it looks for a warm monitor to sleep on.
    const lit = this.night ? this.floor.desks.filter((d) => d.holder) : [];
    if (lit.length) {
      const d = lit[Math.floor(this.rnd() * lit.length)];
      c.bed = d.index;
      c.dest = { x: d.side.x, y: d.side.y };
      c.path = this.freePath(c, c.dest);
    } else if (this.floor.desks.length && this.rnd() < 0.3) {
      // Up onto a desk, to walk across it (left end to right end).
      const d = this.floor.desks[Math.floor(this.rnd() * this.floor.desks.length)];
      c.stroll = d.index;
      c.dest = { x: Math.max(4, d.hit.x - 3), y: d.cy + Math.round(6 * k) };
      c.path = this.freePath(c, c.dest);
    } else {
      c.dest = this.freeSpot();
      c.path = this.freePath(c, c.dest);
    }
    c.mode = "walk";
  }

  private petCat(): void {
    const c = this.cat;
    c.petAt = this.t;
    this.hear("office-purr");
    // A pet wakes it; it sits a while, purring.
    if (c.mode !== "walk" && c.mode !== "prowl") {
      c.mode = "sit";
      c.timer = 240;
    }
  }

  private isSpeaking(say: { text: string; t0: number } | null): boolean {
    return Boolean(say && this.t - say.t0 < sayDuration(say.text));
  }

  /** A line for the manager: mostly office-quips, sometimes the workspace talking back. */
  managerLine(): string {
    if (this.rnd() < 0.3) {
      const { done, overdue } = this.boardStats;
      const busiest = [...this.projects].sort((a, b) => b.cards.length - a.cards.length)[0];
      const pool: string[] = [];
      if (this.news.length) pool.push(`HEARD? ${this.news[Math.floor(this.rnd() * this.news.length)]}`);
      if (busiest) pool.push(`SO... ${clip(busiest.name, 18)} IS BUSY, HUH?`);
      pool.push(done ? `${done} DONE THIS WEEK!` : "SLOW WEEK, HUH?");
      if (overdue) pool.push(`${overdue} OVERDUE... YIKES.`);
      else pool.push("ALL ON TIME! NICE.");
      const pick = pool[Math.floor(this.rnd() * pool.length)];
      // Full news-ticker lines deliver without cutting off early.
      return pick.toUpperCase();
    }
    return MANAGER_QUIPS[Math.floor(this.rnd() * MANAGER_QUIPS.length)];
  }

  /** The manager checks the office: first his blinds part with his shadow
   * behind them and one line through the slats, then the door opens. Tapping
   * while he is actively delivering a message waits for it to finish; once
   * done, tapping gets a fresh line and extends his stay. */
  private peekManager(text?: string): void {
    const m = this.manager;
    if (m.mode === "peek") {
      if (!text && this.isSpeaking(m.say)) return;
      m.say = { text: text ?? this.managerLine(), t0: this.t };
      m.peekAt = this.t;
      if (m.say.text === "PARKOUR!") m.hop = this.t;
      return;
    }
    if (m.mode === "stir") {
      m.mode = "peek";
      m.peekAt = this.t;
      if (!this.calm) this.batch.puff(this.floor.manager.x + 18, this.floor.manager.y, "#d8cfae");
      if (text || !this.isSpeaking(m.say)) m.say = { text: text ?? this.managerLine(), t0: this.t };
      if (m.say?.text === "PARKOUR!") m.hop = this.t;
      return;
    }
    const line = text ?? this.managerLine();
    m.mode = "stir";
    m.stirAt = this.t;
    if (!this.calm) this.batch.puff(this.floor.manager.x + 18, this.floor.manager.y, "#d8cfae");
    m.say = { text: line, t0: this.t };
    m.timer = 2400 + Math.floor(this.rnd() * 3600);
  }

  /** The manager's idle loop: hidden by night or off the floor, stirring then peeking until his message finishes delivering. */
  private stepManager(): void {
    const m = this.manager;
    if (m.say && !this.isSpeaking(m.say)) m.say = null;
    // Gone at night, and offstage while a desk or the week wall is open.
    if (this.night || this.focus !== null || this.week) {
      if (m.mode !== "hidden") {
        m.mode = "hidden";
        m.say = null;
      }
      return;
    }
    if (this.calm) return;
    if (m.mode === "peek") {
      if (this.t - m.peekAt > MANAGER_PEEK && !this.isSpeaking(m.say)) {
        m.mode = "hidden";
        m.timer = 2400 + Math.floor(this.rnd() * 3600);
      }
      return;
    }
    if (m.mode === "stir") {
      // The line was said through the blinds; the hop waits for the burst out.
      if (this.t - m.stirAt > MANAGER_STIR) {
        m.mode = "peek";
        m.peekAt = this.t;
        if (m.say?.text === "PARKOUR!") m.hop = this.t;
      }
      return;
    }
    if (--m.timer <= 0) this.peekManager();
  }

  /** Tapping the mat summons him for a pep talk (or barges straight in while he's stirring). */
  private tapManager(): void {
    if (this.night || this.focus !== null || this.week) return;
    this.peekManager();
  }

  /** Knocking on the janitor's closet: he answers when he's in, else a note on the door. */
  private tapCloset(): void {
    if (this.focus !== null || this.week) return;
    const j = this.janitor;
    if (j) {
      if (this.isSpeaking(j.say) && textWidth(j.say!.text) > SAY_MAX_PX) return;
      j.say = { text: CLEANER_LINES[Math.floor(this.rnd() * CLEANER_LINES.length)], t0: this.t };
      return;
    }
    const m = this.floor.janitorMat;
    this.pops.push({ x: m.x + m.w / 2, y: m.y + m.h / 2, t0: this.t, label: "BACK AT NIGHT" });
  }

  /** Tapping the bin makes a seated worker shoot one (misses included). */
  private forceToss(): void {
    if (this.focus !== null || this.week || this.papers.length >= 12) return;
    const sitters = [...this.workers.values()].filter((w) => w.mode === "sit" && this.deskFor(w));
    if (!sitters.length) return;
    this.toss(sitters[Math.floor(this.rnd() * sitters.length)]);
  }

  /** A seated worker shoots a crumpled paper ball at the bin; most land, some miss. */
  private toss(w: Worker): void {
    const F = this.floor;
    const k = F.zoom / 2;
    const sx = w.x, sy = w.y - 8 * k;
    const scores = this.rnd() >= 0.35;
    let tx = F.bin.x + (scores ? (this.rnd() - 0.5) * 4 : 0);
    let ty = F.bin.y + (scores ? (this.rnd() - 0.5) * 4 : 0);
    if (!scores) {
      const a = this.rnd() * Math.PI * 2, r = 10 + this.rnd() * 14;
      tx = F.bin.x + Math.cos(a) * r;
      ty = F.bin.y + Math.sin(a) * r * 0.6;
    }
    tx = Math.max(4, Math.min(F.w - 4, tx));
    ty = Math.max(F.wall.h + 8, Math.min(F.h - 4, ty));
    const dist = Math.hypot(tx - sx, ty - sy);
    const arcH = Math.max(12, Math.min(34, dist * 0.18));
    this.papers.push({ x: sx, y: sy, sx, sy, tx, ty, t: 0, dur: Math.max(24, Math.min(60, Math.round(dist / 2.2))), arcH, state: "fly", scores });
    this.tossMade++;
  }

  private stepPapers(): void {
    for (let i = this.papers.length - 1; i >= 0; i--) {
      const p = this.papers[i];
      if (p.state !== "floor") {
        p.t++;
        const f = Math.min(1, p.t / p.dur);
        p.x = p.sx + (p.tx - p.sx) * f;
        p.y = p.sy + (p.ty - p.sy) * f;
        if (f < 1) continue;
        if (p.scores) {
          this.papers.splice(i, 1);
          this.tossScored++;
          this.hear("office-bin");
          this.pops.push({ x: p.tx, y: p.ty, t0: this.t });
          // Paper bits and gold stars fountain out of the bin mouth, with a splash ring.
          if (!this.calm) {
            this.batch.burst(p.tx, p.ty, 6 + Math.floor(this.rnd() * 5), ["#f3eedf", "#ffe066", "#8fe0ff"]);
            this.batch.ring(this.floor.bin.x, this.floor.bin.y, "#ffe066", 24, 26);
          }
        } else {
          p.state = "floor";
        }
      }
    }
  }

  spawnMess(kind: Mess["kind"], sx: number, sy: number, tx: number, ty: number, arcH = 0, dur = 0, color = "#f4f6fa", desk: number | null = null): void {
    if (this.messes.length >= 6) return;
    const F = this.floor;
    const lx = Math.max(6, Math.min(F.w - 6, tx));
    const ly = Math.max(F.wall.h + 8, Math.min(F.h - 6, ty));
    this.messes.push({
      id: this.nextMessId++,
      kind,
      x: dur > 0 ? sx : lx,
      y: dur > 0 ? sy : ly,
      sx,
      sy,
      tx: lx,
      ty: ly,
      t: 0,
      dur,
      arcH,
      state: dur > 0 ? "fly" : "floor",
      color,
      desk,
    });
  }

  private stepMesses(): void {
    for (const m of this.messes) {
      if (m.state !== "fly") continue;
      m.t++;
      const f = m.dur > 0 ? Math.min(1, m.t / m.dur) : 1;
      m.x = m.sx + (m.tx - m.sx) * f;
      m.y = m.sy + (m.ty - m.sy) * f;
      if (f >= 1) {
        m.state = "floor";
        if (m.kind === "mug" && this.messes.length < 6) {
          this.spawnMess("spill", m.tx + 2, m.ty + 1, m.tx + 2, m.ty + 1, 0, 0, "#5a321a", m.desk);
        }
      }
    }
  }

  private stepRobot(r: Robot): void {
    if (r.say && !this.isSpeaking(r.say)) r.say = null;
    if (r.mode === "walk") {
      const next = r.path[0];
      if (!next) {
        // Arrived: take the shot from the windup spot, collect a fetched ball, clean a mess, or start work.
        if (r.windup) {
          r.windup = null;
          this.robotShoot(r);
        } else if (r.fetch) {
          const p = r.fetch;
          r.fetch = null;
          if (p.state === "floor" && this.papers.includes(p)) {
            this.papers.splice(this.papers.indexOf(p), 1);
            // Back off a step and shoot it back; the robot never misses.
            const away = Math.atan2(p.y - this.floor.bin.y, p.x - this.floor.bin.x);
            const d = 20 + this.rnd() * 12;
            const to = {
              x: Math.max(4, Math.min(this.floor.w - 4, p.x + Math.cos(away) * d)),
              y: Math.max(this.floor.wall.h + 8, Math.min(this.floor.h - 4, p.y + Math.sin(away) * d)),
            };
            r.windup = to;
            this.routeRobot(r, to);
            return;
          }
        } else if (r.fetchMess) {
          const m = r.fetchMess;
          r.fetchMess = null;
          const idx = this.messes.indexOf(m);
          if (idx >= 0) {
            this.messes.splice(idx, 1);
            this.pops.push({ x: m.x, y: m.y, t0: this.t, label: "TIDY!" });
          }
        } else if (r.curiosity) {
          const cKind = r.curiosity;
          r.curiosity = null;
          if (cKind === "cat") {
            r.say = { text: "BEEP BOOP?", t0: this.t };
            if (this.cat) this.cat.say = { text: "PRR?", t0: this.t + 16 };
          } else if (cKind === "cairn") {
            if (this.cairn.fallenStones.length) {
              this.cairn.fallenStones = [];
              this.pops.push({ x: this.floor.cairn.x, y: this.floor.cairn.y, t0: this.t, label: "TIDY!" });
            } else {
              r.say = { text: "NICE STACK", t0: this.t };
            }
          } else if (cKind === "plant") {
            this.plantWatered.set(r.curiosityPlant, this.t);
            r.say = { text: "HYDRATED", t0: this.t };
          }
          r.mode = "work";
          r.timer = 70;
          return;
        } else if (r.desk !== null) {
          r.mode = "work";
          r.timer = r.active ? 300 : DONE_FRAMES;
          r.dx = 0;
          r.dy = -1;
          if (r.active && !this.calm) r.say = { text: ROBOT_WORK[Math.floor(this.rnd() * ROBOT_WORK.length)], t0: this.t };
          return;
        }
        r.mode = "idle";
        r.timer = 0;
        r.dx = 0;
        r.dy = -1;
        this.decideRobot(r);
        return;
      }
      const dx = next.x - r.x;
      const dy = next.y - r.y;
      const dist = Math.hypot(dx, dy);
      r.dx = dx / (dist || 1);
      r.dy = dy / (dist || 1);
      if (dist <= WALK) {
        r.x = next.x;
        r.y = next.y;
        r.path.shift();
      } else {
        r.x += r.dx * WALK;
        r.y += r.dy * WALK;
        this.unstick(
          r,
          () => {
            if (r.dest) r.path = this.robotPath(r, r.dest);
          },
          true,
        );
      }
      return;
    }
    if (r.mode === "work") {
      if (--r.timer > 0) return;
      // Done working: stay while a tool call is in flight, else find the next job.
      if (r.active && r.desk !== null) {
        r.timer = 300;
        return;
      }
      r.desk = null;
      r.spot = null;
      r.mode = "idle";
    }
    if (r.mode === "idle") this.decideRobot(r);
    else if (r.active && r.desk !== null) r.mode = "work";
  }

  /** The robot's next job: fetch a missed paper, clean floor mess, tidy fallen cairn stones, dock, or inspect curiosities. */
  private decideRobot(r: Robot): void {
    if (r.mode !== "idle") return;
    if (r.active && r.desk !== null) {
      r.mode = "work";
      r.timer = 300;
      return;
    }
    // A helper with nothing left to do goes out the way it came in; chores are the resident's.
    if (r.n > 0 && !r.active) {
      const out = this.entryDoor();
      if (this.calm || Math.hypot(r.x - out.x, r.y - out.y) < 14) this.helpers = this.helpers.filter((h) => h !== r);
      else {
        r.desk = null;
        r.spot = null;
        this.routeRobot(r, out);
      }
      return;
    }
    // After dark the cleaner sweeps up; the robot stays on its pad unless the agent needs it.
    if (!r.active && !this.night) {
      const paper = this.nearestPaper(r);
      if (paper) {
        r.fetch = paper;
        this.routeRobot(r, { x: paper.x, y: paper.y });
        return;
      }
      const mess = this.nearestMess(r);
      if (mess) {
        r.fetchMess = mess;
        this.routeRobot(r, { x: mess.x, y: mess.y });
        return;
      }
      if (this.cairn.fallenStones.length > 0 && this.t - this.cairn.fallAt > 25) {
        const s = this.spot("cairn");
        if (s) {
          r.curiosity = "cairn";
          this.routeRobot(r, s.at);
          return;
        }
      }
    }
    const home = this.dock(r.n);
    if (r.desk === null && Math.abs(r.x - home.x) < 0.5 && Math.abs(r.y - home.y) < 0.5) {
      if (!r.active && !this.night && !this.calm && this.floor.desks.length) {
        if (--r.curiosityCd <= 0) {
          r.curiosityCd = 700 + Math.floor(this.rnd() * 500);
          const roll = this.rnd();
          if (roll < 0.38 && this.cat && this.cat.perch === null) {
            r.curiosity = "cat";
            this.routeRobot(r, { x: this.cat.x, y: this.cat.y + 8 });
          } else if (roll < 0.72 && this.cairn.stones >= 4) {
            const s = this.spot("cairn");
            if (s) {
              r.curiosity = "cairn";
              this.routeRobot(r, s.at);
            }
          } else if (this.floor.plants.length) {
            const pi = Math.floor(this.rnd() * this.floor.plants.length);
            const at = this.plantSpot(pi);
            if (at) {
              r.curiosity = "plant";
              r.curiosityPlant = pi;
              this.routeRobot(r, at);
            }
          }
        }
      }
      return;
    }
    if (!this.floor.desks.length) {
      r.x = home.x;
      r.y = home.y;
      r.desk = null;
      return;
    }
    r.desk = null;
    r.fetch = null;
    r.fetchMess = null;
    r.curiosity = null;
    r.windup = null;
    this.routeRobot(r, home);
  }

  private nearestMess(r: Pt): Mess | null {
    let best: Mess | null = null;
    let bd = Infinity;
    for (const m of this.messes) {
      if (m.state !== "floor") continue;
      const d = Math.abs(m.x - r.x) + Math.abs(m.y - r.y);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  private routeRobot(r: Robot, to: Pt): void {
    r.dest = { x: to.x, y: to.y };
    r.path = this.robotPath(r, to);
    r.mode = "walk";
  }

  /** The robot's walk to a point, around desks instead of through them. */
  private robotPath(r: Robot, to: Pt): Pt[] {
    if (!this.floor.desks.length) return [{ x: Math.round(to.x), y: Math.round(to.y) }];
    return routeFree({ x: r.x, y: r.y }, to, this.walkBlocks(), this.floor.w, this.floor.h);
  }

  /** The robot's own shot: a guaranteed swish from where it stands. */
  private robotShoot(r: Robot): void {
    const F = this.floor;
    const jx = (this.rnd() - 0.5) * 4, jy = (this.rnd() - 0.5) * 4;
    const tx = F.bin.x + jx, ty = F.bin.y + jy;
    const dist = Math.hypot(tx - r.x, ty - r.y);
    const f = flightFor(dist);
    // The same ball thrown again: it was counted when it was first made.
    this.papers.push({ x: r.x, y: r.y - 8, sx: r.x, sy: r.y - 8, tx, ty, t: 0, dur: f.dur, arcH: f.arcH, state: "fly", scores: true });
    if (!this.calm) r.say = { text: ROBOT_SHOOT[Math.floor(this.rnd() * ROBOT_SHOOT.length)], t0: this.t };
  }

  private nearestPaper(r: Robot): Paper | null {
    let best: Paper | null = null;
    let bd = Infinity;
    for (const p of this.papers) {
      if (p.state !== "floor") continue;
      const d = Math.abs(p.x - r.x) + Math.abs(p.y - r.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  private stepWorker(w: Worker): void {
    const d = this.deskFor(w);
    if (!d) {
      // A leaver mid-exit whose desk is on another page: keep walking out.
      if (w.leaving && w.mode === "walk") {
        if (!this.walkOn(w)) {
          this.unstick(
            w,
            () => {
              if (w.dest) w.path = this.workerPath(w, w.dest);
            },
            true,
          );
          return;
        }
        this.stuckWatch.delete(w);
        this.workers.delete(workerKey(w.holder, w.desk));
      }
      return;
    }
    const home = w.spot === "seat" ? d.seat : d.side;
    if (w.say && !this.isSpeaking(w.say)) w.say = null;
    if (w.bumpCd > 0) w.bumpCd--;
    if (w.mode === "walk") {
      // A tidy target someone else already cleared: stop where you are.
      const tidyId = w.errand && w.errand.k === "tidy" ? w.errand.messId : null;
      if (tidyId !== null && !this.messes.some((m) => m.id === tidyId)) {
        w.mode = "stay";
        w.timer = 45;
        w.errand = null;
        w.dest = null;
        return;
      }
      if (!this.calm && w.bumpCd <= 0 && this.messes.length < 5) {
        // Walking past an overloaded desk can flutter a couple of sheets loose.
        const crowded = this.floor.desks.find((od) => od.paper >= 7 && Math.abs(w.x - od.cx) < 24 && Math.abs(w.y - od.cy) < 20);
        if (crowded && this.rnd() < 0.012) {
          w.bumpCd = 360;
          w.say = { text: "OOPS!", t0: this.t };
          for (let i = 0; i < 2; i++) {
            this.spawnMess("paper", crowded.cx - 8, crowded.cy - 4, crowded.cx - 6 + (this.rnd() - 0.5) * 14, crowded.cy + Math.round(26 * (this.floor.zoom / 2)) - 2 + this.rnd() * 4, 8, 20, "#f3eedf", crowded.index);
          }
        } else if (w.errand?.k === "coffee" && w.homeward && this.rnd() < 0.0025) {
          w.bumpCd = 420;
          w.say = { text: "HOT!", t0: this.t };
          this.spawnMess("spill", w.x, w.y + 1, w.x, w.y + 1, 0, 0, "#5a321a", null);
        }
      }
      if (!this.walkOn(w)) {
        this.unstick(
          w,
          () => {
            if (w.dest) w.path = this.workerPath(w, w.dest);
          },
          !w.homeward,
        );
        return;
      }
      if (w.homeward) {
        w.mode = w.spot === "seat" ? "sit" : "stay";
        w.timer = this.sitTime();
        w.homeward = false;
        w.arriving = false;
        w.errand = null;
        w.dest = null;
        w.dx = 0;
        w.dy = -1;
      } else if (w.leaving) {
        // Out through the entrance: gone for the night.
        this.stuckWatch.delete(w);
        this.workers.delete(workerKey(w.holder, w.desk));
      } else {
        w.mode = "stay";
        w.timer = 120 + Math.floor(this.rnd() * 200);
        w.dest = null;
        this.arrive(w);
      }
      return;
    }
    if (this.calm) return;
    // Working late: no errands and no paper toss, and anyone caught out walks straight back.
    if (w.late) {
      if (w.mode === "sit") return;
      w.timer = Math.min(w.timer, 1);
    }
    // A seated worker's own cadence: a crumpled sheet at the bin every so often.
    if (w.mode === "sit" && this.focus === null && !this.week &&
        Math.abs(w.x - home.x) < 0.5 && Math.abs(w.y - home.y) < 0.5) {
      if (--w.tossIn <= 0) {
        w.tossIn = this.tossTime();
        if (this.papers.length < 12 && this.rnd() < 0.75) this.toss(w);
      }
    }
    if (--w.timer > 0) return;
    // Finishing a printer unjam bonk -> now carry the printout to its destination desk.
    if (w.errand?.k === "unjam") {
      const project = w.errand.project;
      this.printerJammed = false;
      w.say = { text: "FIXED!", t0: this.t };
      const pi = this.projects.findIndex((p) => p.id === project);
      const desk = this.floor.desks.find((x) => x.index === pi);
      if (!desk) {
        w.errand = { k: "deliver", project };
        w.timer = 40;
        return;
      }
      w.errand = { k: "deliver", project };
      w.dest = { x: desk.side.x, y: desk.side.y };
      w.path = this.workerPath(w, w.dest);
      w.mode = "walk";
      return;
    }
    const atHome = Math.abs(w.x - home.x) < 0.5 && Math.abs(w.y - home.y) < 0.5;
    // Nothing left for them here: home, by way of the door.
    if (w.errand?.k === "pin" && !this.belongs(w)) {
      this.goHome(w);
      return;
    }
    if (!atHome) {
      // Back from an errand, straight home across the fresh map.
      this.standUp(w);
      w.path = this.workerPath(w, home);
      w.mode = "walk";
      w.homeward = true;
      w.dest = { x: home.x, y: home.y };
      return;
    }
    // Mostly they keep working, the more so at a busy desk: a spin or a stretch in the chair, or nothing.
    if (this.rnd() > 0.4 - 0.2 * this.energy(d.project)) {
      const breakRoll = this.rnd();
      if (w.mode === "sit" && breakRoll < 0.12) w.spinAt = this.t;
      else if (w.mode === "sit" && breakRoll < 0.22) {
        w.stretchUntil = this.t + 100;
        w.say = { text: "PHEW", t0: this.t };
      }
      w.timer = this.sitTime();
      return;
    }
    if (w.mode === "sit") {
      if (d.project.cards.some((c) => c.overdue) && this.rnd() < 0.45) {
        const coffee = this.spot("coffee");
        if (coffee) {
          w.say = { text: "COFFEE...", t0: this.t };
          this.sendTo(w, coffee.at, { k: "coffee" });
          return;
        }
      }
    }
    // An errand: coffee, the water cooler, a planter that needs water, cairn stone, or a colleague's desk.
    const roll = this.rnd();
    // Not to a desk a robot is at: it stands where a caller would.
    const others = this.floor.desks.filter((x) => x.index !== d.index && !this.agentAt(x));
    const plants = this.floor.plants.length;
    const cairn = this.spot("cairn");
    if (roll >= 0.12 && roll < 0.2 && cairn && !this.cairnBusy) {
      this.sendTo(w, cairn.at, { k: "stack" });
    } else if (roll < 0.12 && plants) {
      const i = Math.floor(this.rnd() * plants);
      const at = this.plantSpot(i)!;
      this.sendTo(w, at, { k: "water", plant: i });
    } else if (roll < 0.4 && this.sendToSofa(w)) {
      return;
    } else if (roll < 0.7 || !others.length) {
      const spots = this.floor.spots.filter((s) => s.kind === "coffee" || s.kind === "cooler");
      const s = spots[Math.floor(this.rnd() * spots.length)];
      this.sendTo(w, s.at, s.kind === "coffee" ? { k: "coffee" } : { k: "chat", text: this.rnd() < 0.5 ? this.gossip() : "" });
    } else {
      const o = others[Math.floor(this.rnd() * others.length)];
      this.sendTo(w, { x: o.cx - Math.round(26 * (this.floor.zoom / 2)), y: o.cy + 6 }, { k: "visit", desk: o.index });
    }
  }

  // ── Input ────────────────────────────────────────────────────────────

  hit(x: number, y: number): Hit | null {
    // The open clock overlay eats every tap; only its toggle answers.
    if (this.clockOpen) {
      const t = this.clockToggleRect();
      return t && inRect(t, x, y) ? { k: "clockMode" } : null;
    }
    const b = this.bubble;
    if (b && inRect(b.rect, x, y)) {
      const line = b.lines.find((l) => inRect(l.rect, x, y));
      return { k: "bubble", ref: line?.ref ?? null };
    }
    const bp = this.recapOpen ? this.recapPanel : this.boardPanel;
    if (bp && inRect(bp.rect, x, y)) return { k: "boardRow", index: bp.rows.find((r) => inRect(r.rect, x, y))?.index ?? null };
    const focused = this.focus !== null;
    if (this.asking.length && inRect(this.footerRect, x, y)) return { k: "ask" };
    if (focused && inRect(this.backBtn, x, y, 2)) return { k: "back" };
    const arrows = focused ? this.projects.length > 1 : this.week || this.floor.pageCount > 1;
    if (arrows && inRect(this.prevBtn, x, y, 2)) return { k: "prev" };
    if (arrows && inRect(this.nextBtn, x, y, 2)) return { k: "next" };
    for (const t of this.tabBtns) if (inRect(t.rect, x, y, 1)) return { k: "tab", tab: t.tab };
    if (!focused && inRect(this.calBtn, x, y, 1)) return { k: "week" };
    if (!focused && !this.week && inRect(this.ambientBtn, x, y, 1)) return { k: "ambient" };
    if (focused) return this.hitDesk(x, y);
    if (this.week) return this.hitWeek(x, y);

    const lx = x - this.area.x;
    const ly = y - this.area.y;
    // The robot first (it stands in front of desks), then workers, nearest the viewer first.
    const k = this.floor.zoom / 2;
    for (const r of this.robots.sort((a, b) => b.y - a.y)) {
      if (lx >= r.x - 8 * k && lx <= r.x + 8 * k && ly >= r.y - 27 * k && ly <= r.y + 2) return { k: "robot", robot: r };
    }
    // The cat (small, and it may be curled up on a desk).
    if (this.cat) {
      const c = this.catAt();
      if (Math.abs(lx - c.x) <= 6 * k && ly >= c.y - c.lift - 9 * k && ly <= c.y - c.lift + 3) return { k: "cat" };
    }
    // Workers (they stand in front of desks), nearest the viewer first.
    // At night only whoever stays late is here; the robot still answers.
    const ws = [...this.workers.values()].filter((w) => this.deskFor(w)).sort((a, b) => b.y - a.y);
    for (const w of ws) {
      const tall = (w.mode === "sit" ? 10 : 24) * k;
      if (lx >= w.x - 6 * k && lx <= w.x + 6 * k && ly >= w.y - tall && ly <= w.y + 2) return { k: "worker", worker: w };
    }
    const j = this.janitor;
    if (j && lx >= j.x - 6 * k && lx <= j.x + 6 * k && ly >= j.y - 24 * k && ly <= j.y + 2) return { k: "janitor" };
    if (inRect(this.floor.managerMat, lx, ly, 2)) return { k: "manager" };
    if (inRect(this.floor.janitorMat, lx, ly, 2)) return { k: "closet" };
    for (let i = this.messes.length - 1; i >= 0; i--) {
      const m = this.messes[i];
      if (m.state === "floor" && Math.abs(lx - m.x) <= 6 && Math.abs(ly - m.y) <= 5) return { k: "mess", id: m.id };
    }
    const desk = [...this.floor.desks].reverse().find((d) => inRect(d.hit, lx, ly));
    if (desk) return { k: "desk", desk };
    const F = this.floor;
    if (inRect(F.doneBoard, lx, ly)) return { k: "board" };
    const wc = this.wallClockAt();
    if (Math.abs(lx - wc.x) <= (this.clockDigital ? 17 : 9) && Math.abs(ly - wc.y) <= 9) return { k: "clock" };
    if (Math.abs(lx - F.coffee.x) < 8 && ly > F.coffee.y - 26 && ly < F.coffee.y + 4) return { k: "coffee" };
    if (Math.abs(lx - F.cooler.x) < 7 && ly > F.cooler.y - 30 && ly < F.cooler.y + 4) return { k: "cooler" };
    if (Math.abs(lx - F.bin.x) < 6 && ly > F.bin.y - 14 && ly < F.bin.y + 4) return { k: "bin" };
    if (Math.abs(lx - F.printer.x) < 9 && ly > F.printer.y - 16 && ly < F.printer.y + 4) return { k: "printer" };
    // The stones, or anywhere on their sand garden.
    if (Math.abs(lx - F.cairn.x) < 7 && ly > F.cairn.y - cairnHeight(this.cairn.stones) - 3 && ly < F.cairn.y + 5) return { k: "cairn" };
    if (Math.abs(lx - F.cairn.x) <= CAIRN_TRAY && ly >= F.cairn.y - 7 && ly <= F.cairn.y + 5) return { k: "cairn" };
    for (let i = F.plants.length - 1; i >= 0; i--) {
      const p = F.plants[i];
      // The visible leaves only, so the window above stays clickable for its blinds.
      const kind = planterKind(i);
      const tall = kind === "tall" ? 22 : kind === "bonsai" ? 18 : 16;
      if (Math.abs(lx - p.x) < 9 && ly > p.y - tall && ly < p.y + 5) return { k: "plant", i };
    }
    if (inRect(F.lightSwitch, lx, ly, 3)) return { k: "lights" };
    const win = F.windows.findIndex((r) => inRect(r, lx, ly, 1));
    if (win >= 0) return { k: "window", i: win };
    if (F.lounge) {
      const { sofa } = F.lounge, k = F.zoom / 2;
      if (Math.abs(lx - sofa.x) < (SOFA_W / 2) * k && ly > sofa.y - 19 * k && ly < sofa.y + (SOFA_D / 2) * k) return { k: "sofa" };
    }
    if (F.rug && inRect(F.rug, lx, ly)) return { k: "rug" };
    return null;
  }

  private hitDesk(x: number, y: number): Hit | null {
    const v = this.view;
    if (!v) return null;
    if (this.tab === "board") {
      for (const c of v.columns) {
        const s = c.stickies.find((k) => inRect(k, x, y));
        if (!s) continue;
        const card = s.card;
        const bits = [card.title];
        if (card.assignee) bits.push(assigneeLabel(card.assignee));
        if (card.overdue) bits.push("OVERDUE");
        else if (card.dueToday) bits.push("DUE TODAY");
        if (card.priority === "urgent" || card.priority === "high") bits.push(card.priority.toUpperCase());
        return { k: "card", ref: { type: "task", id: card.id }, rect: s, text: bits.join(" · ") };
      }
      return null;
    }
    if (v.notesPages > 1 && inRect(this.notesPrevBtn, x, y, 2)) return { k: "notesPrev" };
    if (v.notesPages > 1 && inRect(this.notesNextBtn, x, y, 2)) return { k: "notesNext" };
    const n = v.notes.find((r) => inRect(r, x, y));
    return n ? { k: "note", ref: n.ref, rect: n, text: `${n.title}${n.pinned ? " · PINNED" : ""}` } : null;
  }

  private hitWeek(x: number, y: number): Hit | null {
    const v = this.weekView;
    if (!v) return null;
    for (const c of v.cols) {
      const p = c.pins.find((k) => inRect(k, x, y));
      if (p) return { k: "card", ref: p.ref, rect: { ...p }, text: `${p.title} · ${c.label}` };
    }
    const t = v.tray.pins.find((k) => inRect(k, x, y));
    if (t) return { k: "card", ref: t.ref, rect: { ...t }, text: `${t.title} · OVERDUE` };
    return null;
  }

  down(x: number, y: number): void {
    this.pointer = { x, y };
    this.inputAt = this.t;
    // The click that finds you back opens the recap, and does nothing else.
    if (this.touch()) return;
    // So does the one that brings the header and footer back.
    if (this.ambient && !this.recapOpen) return this.setAmbient(false);
    // The big clock covers the room: the toggle switches it, any other tap closes it.
    if (this.clockOpen) {
      const h = this.hit(x, y);
      if (h?.k === "clockMode") this.clockDigital = !this.clockDigital;
      else this.closeClock();
      this.bubble = null;
      return;
    }
    const h = this.hit(x, y);
    if (h?.k !== "bubble") this.bubble = null;
    if (this.recapOpen) {
      // Any click puts it away; on a project it goes there.
      this.closeRecap();
      if (h?.k === "boardRow" && h.index !== null) this.setFocus(h.index);
      return;
    }
    if (h?.k !== "boardRow") this.boardPanel = null;
    if (!h) return;
    switch (h.k) {
      case "board":
        this.openBoard();
        return;
      case "boardRow":
        if (h.index !== null) {
          this.boardPanel = null;
          this.setFocus(h.index);
        }
        return;
      case "coffee":
        this.tapCoffee();
        return;
      case "cooler":
        this.tapCooler();
        return;
      case "plant":
        this.tapPlant(h.i);
        return;
      case "cairn":
        this.tapCairn();
        return;
      case "printer":
        if (this.printerJammed) {
          const s = this.spot("printer");
          const w = s && !this.calm ? this.idleWorker(s.at) : null;
          const d = w && this.deskFor(w);
          if (w && s && d) this.sendTo(w, s.at, { k: "print", project: "" });
          else {
            this.printerJammed = false;
            this.printerBonkAt = this.t;
          }
          return;
        }
        // A test page: it prints, and nobody comes for it.
        if (!this.printing) this.print("");
        return;
      case "mess": {
        const m = this.messes.find((x) => x.id === h.id && x.state === "floor");
        if (!m) return;
        const r = this.robot;
        if (r && !r.active && !this.night && r.mode === "idle") {
          r.fetchMess = m;
          this.routeRobot(r, { x: m.x, y: m.y });
          return;
        }
        const w = !this.calm ? this.idleWorker(m) : null;
        const d = w && this.deskFor(w);
        if (w && d) {
          this.sendTo(w, { x: m.x, y: m.y }, { k: "tidy", messId: m.id });
          return;
        }
        this.messes.splice(this.messes.indexOf(m), 1);
        this.pops.push({ x: m.x, y: m.y, t0: this.t, label: "TIDY!" });
        return;
      }
      case "sofa": {
        const w = this.floor.lounge && !this.calm ? this.idleWorker(this.floor.lounge.sofa) : null;
        if (w) this.sendToSofa(w);
        return;
      }
      case "rug": {
        const rug = this.floor.rug;
        if (rug && this.cat) {
          this.cat.perch = null;
          this.cat.bed = null;
          this.cat.stroll = null;
          this.cat.rugNap = true;
          // The end the sofa leaves free.
          this.cat.dest = { x: Math.round(rug.x + rug.w * 0.12), y: Math.round(rug.y + rug.h * 0.55) };
          this.cat.path = this.freePath(this.cat, this.cat.dest);
          this.cat.mode = "walk";
        }
        return;
      }
      case "janitor":
        if (this.janitor) this.janitor.say = { text: CLEANER_LINES[Math.floor(this.rnd() * CLEANER_LINES.length)], t0: this.t };
        return;
      case "manager":
        this.tapManager();
        return;
      case "closet":
        this.tapCloset();
        return;
      case "cat":
        this.petCat();
        return;
      case "lights":
        this.lights = this.lightsOn ? "off" : "on";
        this.hear("office-switch");
        return;
      case "window":
        if (this.blinds.has(h.i)) this.blinds.delete(h.i);
        else this.blinds.add(h.i);
        return;
      case "clock":
        this.bubble = null;
        this.clockOpen = true;
        this.clockOpenedAt = this.t;
        return;
      case "bubble":
        if (h.ref) this.open(h.ref);
        return;
      case "card":
      case "note":
        this.open(h.ref);
        return;
      case "desk":
        this.setFocus(h.desk.index);
        return;
      case "worker":
        this.openBubble(h.worker);
        return;
      case "robot":
        this.bubble = null;
        this.opened = null;
        {
          // Just finished counts too: its answer is what you'd want to read.
          const session = this.poseOf(h.robot) ? (h.robot.session ?? h.robot.last) : null;
          this.events.push(session && session !== ANY_SESSION ? { k: "openAgent", session } : { k: "openAgent" });
        }
        return;
      case "ask":
        this.bubble = null;
        this.events.push({ k: "openAgent", session: this.asking[0]?.id });
        return;
      case "bin":
        this.forceToss();
        return;
      case "back":
        this.setFocus(null);
        return;
      case "prev":
      case "next":
        this.cycle(h.k === "next" ? 1 : -1);
        return;
      case "tab":
        this.setTab(h.tab);
        return;
      case "week":
        this.setWeek(!this.week);
        return;
      case "ambient":
        this.setAmbient(true);
        return;
      case "notesPrev":
      case "notesNext": {
        const n = this.view?.notesPages ?? 1;
        this.notesPage = (this.notesPage + (h.k === "notesNext" ? 1 : -1) + n) % n;
        this.layout();
        return;
      }
    }
  }

  move(x: number, y: number): void {
    this.pointer = { x, y };
    this.inputAt = this.t;
    this.touch();
    this.point();
  }

  up(): void {}

  cancel(): void {}

  setKey(code: string, down: boolean): boolean {
    if (!down) return false;
    this.inputAt = this.t;
    if (this.touch()) return true;
    if (code === "Escape") {
      if (this.recapOpen && !this.clockOpen) {
        this.closeRecap();
        return true;
      }
      if (this.ambient) {
        this.setAmbient(false);
        return true;
      }
      if (this.clockOpen) {
        this.closeClock();
        return true;
      }
      if (this.bubble || this.boardPanel) {
        this.bubble = null;
        this.boardPanel = null;
        return true;
      }
      if (this.week && this.focus === null) {
        this.setWeek(false);
        return true;
      }
      if (this.focus !== null) {
        this.setFocus(null);
        return true;
      }
      return false;
    }
    if (code === "ArrowRight" || code === "ArrowLeft") {
      this.cycle(code === "ArrowRight" ? 1 : -1);
      return true;
    }
    if (this.focus !== null && (code === "KeyB" || code === "KeyN")) {
      this.setTab(code === "KeyB" ? "board" : "notes");
      return true;
    }
    if (code === "KeyA" && this.focus === null) {
      this.setAmbient(!this.ambient);
      return true;
    }
    if (code === "KeyC" && this.focus === null) {
      this.setWeek(!this.week);
      return true;
    }
    if (code === "KeyP" && this.focus === null && !this.week) {
      this.showPaths = !this.showPaths;
      return true;
    }
    return false;
  }

  setFocus(i: number | null): void {
    if (i !== null) this.lastFocus = i;
    this.ambient = false;
    this.focus = i;
    this.state = i === null ? "floor" : "desk";
    this.notesPage = 0;
    this.bubble = null;
    this.hover = null;
    if (i === null && this.lastFocus !== null && this.floor.pageCount > 1) {
      // Back on the floor, on the page that holds the desk you left.
      this.page = Math.floor(this.lastFocus / this.floor.perPage);
    }
    this.layout();
  }

  setTab(tab: DeskTab): void {
    this.tab = tab;
    this.hover = null;
    this.layout();
  }

  private cycle(d: number): void {
    if (this.focus !== null) {
      const n = this.projects.length;
      this.setFocus((this.focus + d + n) % n);
    } else if (this.week) {
      this.shiftWeek(d);
    } else if (this.floor.pageCount > 1) {
      this.page = (this.page + d + this.floor.pageCount) % this.floor.pageCount;
      this.hover = null;
      this.layout();
    }
  }

  private open(ref: Ref): void {
    this.bubble = null;
    this.opened = { ref, t: this.t };
    this.events.push({ k: "open", ref });
  }

  /** Cards this person holds in progress (or open cards when staffed from backlog fallback). */
  cardsOf(holder: string, deskIndex?: number) {
    const scope = holder === CONTRACTOR && deskIndex !== undefined && this.projects[deskIndex] ? [this.projects[deskIndex]] : this.projects;
    const doing = scope.flatMap((p) => p.cards.filter((c) => c.zone === "doing" && (c.assignee ?? CONTRACTOR) === holder).map((c) => ({ c, p })));
    if (doing.length > 0) return doing;
    const fallbackScope = deskIndex !== undefined && this.projects[deskIndex] ? [this.projects[deskIndex]] : scope;
    return fallbackScope.flatMap((p) =>
      p.cards
        .filter((c) => c.zone !== "done" && (holder === CONTRACTOR ? !c.assignee || c.zone !== "doing" : c.assignee === holder))
        .map((c) => ({ c, p })),
    );
  }

  private openBubble(w: Worker): void {
    const cards = this.cardsOf(w.holder, w.desk).slice(0, 6);
    const tap = this.inputMode === "pointer" ? "CLICK" : "TAP";
    const a = this.area;
    const width = Math.min(a.w - 8, Math.max(textWidth(w.holder) + 8, ...cards.map(({ c }) => textWidth(c.title) + 12), textWidth(`${tap} ONE TO OPEN`) + 8));
    const height = 10 + cards.length * 8 + 9;
    const ax = this.sx(w.x);
    const ay = this.sy(w.y) - 26 * (this.floor.zoom / 2);
    const x = Math.round(Math.max(a.x + 2, Math.min(a.x + a.w - width - 2, ax - width / 2)));
    const y = Math.round(Math.max(a.y + 2, Math.min(a.y + a.h - height - 2, ay - height)));
    const maxChars = Math.floor((width - 12) / 4);
    this.bubble = {
      worker: w,
      rect: { x, y, w: width, h: height },
      lines: cards.map(({ c }, i) => ({ ref: { type: "task", id: c.id }, title: clip(c.title, maxChars), rect: { x: x + 2, y: y + 10 + i * 8, w: width - 4, h: 8 } })),
    };
  }

  private describe(h: Hit | null): Hover | null {
    if (!h) return null;
    const tap = this.inputMode === "pointer" ? "CLICK" : "TAP";
    switch (h.k) {
      case "desk": {
        const p = h.desk.project;
        const doing = p.cards.filter((c) => c.zone === "doing").length;
        const late = p.cards.filter((c) => c.overdue).length;
        const bits = [p.name, `${p.cards.length} OPEN`, `${doing} IN PROGRESS`, `${p.notes.length} NOTES`];
        if (late) bits.push(`${late} OVERDUE`);
        return { text: bits.join(" · "), rect: null, desk: h.desk.index };
      }
      case "worker": {
        const mine = this.cardsOf(h.worker.holder, h.worker.desk);
        const who = h.worker.holder === CONTRACTOR ? "UNASSIGNED WORK" : assigneeLabel(h.worker.holder);
        const p = this.projects[h.worker.desk];
        if (h.worker.late && p) return { text: `${who} · WORKING LATE · ${p.cards.filter((c) => c.overdue).length} OVERDUE AT ${p.name}`, rect: null };
        const where = p?.name ?? "";
        const hasDoing = p ? p.cards.some((c) => c.zone === "doing" && (c.assignee ?? CONTRACTOR) === h.worker.holder) : false;
        if (mine.length === 0 && p && p.notes.length > 0) {
          return { text: `${who} · ${p.notes.length} NOTES${where ? ` · AT ${where}` : ""}`, rect: null };
        }
        const kindLabel = hasDoing ? "IN PROGRESS" : "OPEN";
        return { text: `${who} · ${mine.length} ${kindLabel}${where ? ` · AT ${where}` : ""}`, rect: null };
      }
      case "board":
        return { text: `DONE THIS WEEK · ${this.boardStats.done} · ${tap} FOR EACH PROJECT`, rect: null };
      case "boardRow":
        return h.index !== null ? { text: `${tap} TO OPEN ${this.projects[h.index]?.name ?? "THE DESK"}`, rect: (this.recapOpen ? this.recapPanel : this.boardPanel)?.rows.find((r) => r.index === h.index)?.rect ?? null } : null;
      case "coffee": {
        const n = this.cupsToday;
        return { text: `COFFEE · ${n} ${n === 1 ? "CUP" : "CUPS"} TODAY · ${tap} FOR ANOTHER`, rect: null };
      }
      case "cooler":
        return { text: `WATER COOLER · ${tap} FOR A CHAT`, rect: null };
      case "cairn": {
        const c = this.cairn;
        if (this.cairnFalling && c.stones < CAIRN_MAX && !c.nudged) {
          return { text: `CAIRN · WOBBLING! · ${tap} TO STEADY · BEST ${c.best}`, rect: null };
        }
        if (this.cairnFalling || this.t - c.fallAt < CAIRN_FALL) return { text: `CAIRN · ${this.t - c.fallAt < CAIRN_FALL ? "TOPPLED!" : "WOBBLING..."} · BEST ${c.best}`, rect: null };
        if (this.t - c.swayAt < CAIRN_SWAY) return { text: `CAIRN · WOBBLING... · ${c.stones} STONES`, rect: null };
        return { text: `CAIRN · ${c.stones} STONES · BEST ${c.best} · ${tap} TO ADD ONE`, rect: null };
      }
      case "printer":
        return { text: this.printerJammed ? `PRINTER · JAMMED! · ${tap} TO FIX` : this.printing ? "PRINTER · PRINTING..." : "PRINTER · NEW NOTES PRINT HERE", rect: null };
      case "mess": {
        const m = this.messes.find((x) => x.id === h.id);
        const what = m?.kind === "mug" ? "KNOCKED MUG" : m?.kind === "spill" ? "COFFEE SPILL" : "LOOSE PAPER";
        return { text: `${what} · ${tap} TO TIDY`, rect: null };
      }
      case "sofa":
        return { text: `SOFA · ${tap} TO CALL A BREAK`, rect: null };
      case "rug":
        return { text: `WOVEN RUG · ${tap} TO CALL THE CAT`, rect: null };
      case "plant":
        return { text: `${this.plantLabel(h.i)} · ${tap} TO WATER`, rect: null };
      case "janitor":
        return { text: `NIGHT CLEANER · ${this.swept} SWEPT UP · ${tap} TO SAY HI`, rect: null };
      case "cat":
        return { text: this.cat.mode === "sleep" ? `OFFICE CAT · ASLEEP · ${tap} TO PET` : `OFFICE CAT · ${tap} TO PET`, rect: null };
      case "manager":
        return {
          text: this.manager.mode === "peek"
            ? this.isSpeaking(this.manager.say)
              ? "MANAGER · SPEAKING..."
              : `MANAGER · ${tap} FOR ANOTHER PEP TALK`
            : `MANAGER'S OFFICE · ${tap} FOR A PEP TALK`,
          rect: null,
        };
      case "closet":
        return { text: this.janitor ? `JANITOR'S CLOSET · ${tap} TO SAY HI` : `JANITOR'S CLOSET · BACK AT NIGHT`, rect: null };
      case "lights":
        return { text: `LIGHTS ${this.lightsOn ? "ON" : "OFF"} · ${tap} TO SWITCH`, rect: null };
      case "window": {
        const outside = this.blinds.has(h.i) ? "BLINDS DOWN" : this.season === "snow" ? "SNOWING" : this.raining ? "RAINING" : this.season === "leaves" ? "LEAVES FALLING" : this.daylight > 0 ? "SUNNY" : "STARRY";
        return { text: `WINDOW · ${outside} · ${tap} FOR THE BLINDS`, rect: null };
      }
      case "robot": {
        const r = h.robot;
        const a = r.session !== null ? this.agents.get(r.session) : undefined;
        const at = r.desk !== null ? (this.projects[r.desk]?.name ?? "") : "";
        const pose = this.poseOf(r);
        const what = pose ? POSE_LABEL[pose] : "IDLE";
        return { text: [a?.title ? `AGENT: ${a.title}` : "AGENT", what, at && `AT ${at}`, `${tap} TO OPEN CHAT`].filter(Boolean).join(" · "), rect: null };
      }
      case "ask":
        return null;
      case "clock":
        return { text: `TIME · ${tap} TO ENLARGE`, rect: null };
      case "clockMode":
        return { text: `SHOW ${this.clockDigital ? "ANALOGUE" : "DIGITAL"}`, rect: this.clockToggleRect() };
      case "bin":
        return { text: `PAPER BIN · ${tap} FOR A TOSS`, rect: null };
      case "card":
        return { text: `TASK · ${h.text}`, rect: h.rect };
      case "note":
        return { text: `NOTE · ${h.text}`, rect: h.rect };
      case "back":
        return { text: "BACK TO THE OFFICE", rect: this.backBtn };
      case "prev":
      case "next":
        return { text: this.focus !== null ? `${h.k === "next" ? "NEXT" : "PREVIOUS"} DESK` : this.week ? `${h.k === "next" ? "NEXT" : "PREVIOUS"} WEEK` : "MORE DESKS", rect: h.k === "prev" ? this.prevBtn : this.nextBtn };
      case "tab":
        return { text: h.tab === "board" ? "THE BOARD" : "THE NOTES", rect: this.tabBtns.find((t) => t.tab === h.tab)?.rect ?? null };
      case "week":
        return { text: this.week ? "BACK TO THE OFFICE" : "THE WEEK WALL", rect: this.calBtn };
      case "ambient":
        return { text: `JUST THE ROOM${this.inputMode === "pointer" ? " · A" : ""}`, rect: this.ambientBtn };
      case "notesPrev":
      case "notesNext":
        return { text: "MORE NOTES", rect: h.k === "notesPrev" ? this.notesPrevBtn : this.notesNextBtn };
      case "bubble":
        return h.ref ? { text: `${tap} TO OPEN`, rect: null } : null;
    }
  }

  /** The strip under the room (hints, and whoever is waiting on you). */
  get footerRect(): Rect {
    const f = this.frame;
    return { x: f.bottom.lx, y: f.bottom.y - FOOTER, w: f.bottom.rx - f.bottom.lx, h: FOOTER };
  }

  /** "LAUNCH: AGENT NEEDS YOU", shown in every view while a session waits on you. */
  get askLine(): string | null {
    const asking = this.asking;
    if (!asking.length) return null;
    const tap = this.inputMode === "pointer" ? "CLICK" : "TAP";
    if (asking.length > 1) return `${asking.length} AGENTS NEED YOU · ${tap} HERE TO OPEN THE FIRST`;
    const a = asking[0];
    const where = a.title || this.projects.find((p) => p.id === (a.home ?? a.at))?.name;
    return `${where ? `${where} · ` : ""}AN AGENT NEEDS YOU · ${tap} HERE TO OPEN IT`;
  }

  /** The footer line when nothing is hovered. */
  get hint(): string {
    if (this.recapOpen) return this.inputMode === "touch" ? "TAP A PROJECT TO OPEN IT · ANYWHERE ELSE TO CLOSE" : "CLICK A PROJECT TO OPEN IT · ANYWHERE ELSE TO CLOSE";
    if (this.data.demo && this.focus === null) return "A DEMO OFFICE · ADD TASKS AND NOTES TO FILL YOURS";
    const tap = this.inputMode === "pointer" ? "CLICK" : "TAP";
    if (this.focus === null && this.week) {
      return this.inputMode === "pointer" ? `${tap} A PIN TO OPEN ITS TASK · C: THE OFFICE` : `${tap} A PIN TO OPEN ITS TASK`;
    }
    if (this.focus === null) return `${tap} A DESK TO OPEN ITS PROJECT · ${tap} SOMEONE TO SEE THEIR WORK`;
    const what = this.tab === "board" ? "A CARD" : "A NOTE";
    return this.inputMode === "pointer" ? `${tap} ${what} TO OPEN IT · ESC: THE OFFICE` : `${tap} ${what} TO OPEN IT`;
  }
}
