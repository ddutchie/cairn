/**
 * Tideglass simulation — a lighthouse-mountain traversal mystery.
 * Pure TypeScript, platform-agnostic: one long one-way descent, no loop.
 *
 * You start at the summit lighthouse and wind down the mountain, Short
 * Hike-style, through alpine, forest and shore to the ebb flats below. Four islanders keep
 * regional routines. No grind, no quest markers — a brass notebook records
 * what happens so the player learns the mountain: jam the mill so the
 * bridge stays down, witness the argument to learn the flare frequency,
 * intercept the flare, trace who moved the cargo crate, crank the lamp,
 * cross the ebb causeway. Five secrets, one awakening at the lens vault.
 *
 * The island is dealt from the workspace: same projects, notes and tasks
 * give the same seed — same gear wash-up, same culprit, same flare
 * frequency, same crew colours. A different workspace deals a different
 * island, and the brass notebook always records this island's frequency.
 */

import type { AmbienceLevels } from "../pixel/ambience";
import { DEMO_DATA, type ArcadeProject } from "../pixel/arcade-data";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { fnv1a } from "../pixel/sim-kit";
import { mulberry32 } from "../pixel/terrain";
import { textWidth } from "../pixel/font";
import { inRect, tickerDuration, type Rect } from "../pixel/ui";
import {
  altZone,
  edgesAt,
  FOOT_MARGIN,
  Island,
  JUNE_SUMMIT,
  LIGHTHOUSE_POS,
  LIP_MARGIN,
  sameShelf,
  shelfHeight,
  STRETCHES,
  SUMMIT_START,
  TAU,
  TURNS,
  WORLD_H,
  WORLD_W,
  type AltZone,
} from "./terrain";

export * from "./terrain";

/** One slow day, no loop: dawn holds at ebb once the day is spent. */
export const CYCLE_FRAMES = 60 * 720; // 12-minute day
export const LOCK_F = 0.22; // Mira locks the sluice
export const MOVE_F = 0.45; // crate is moved (or on first dock approach)
/** Once the move is due, how long it waits for the culprit to reach the dock before the crate goes unseen. */
export const MOVE_GRACE = 2400;
/** How early (fraction of the day) the culprit heads down for the crate, and how fast islanders walk. */
const CULPRIT_LEAD = 0.1;
const NPC_SPEED = 1.4;
/** Where the islanders (and the culprit) stand about their business, by turns and across. */
const SPOTS = {
  culprit: [2.494, 0.57],
  miraMill: [0.29, 0.46],
  miraDock: [2.475, 0.52],
  juneMast: [0.752, 0.5],
  piotrDock: [2.482, 0.66],
  piotrAboard: [2.514, 0.68],
} as const;
export const FLARE_F = 0.6; // flare window 0.60–0.78
export const FLARE_END_F = 0.78;
export const EBB_F = 0.8; // tide drops, causeway walkable

export const FREQS = ["84", "88", "91", "95"];

/**
 * The island's variation, seeded by the workspace: same projects, notes and
 * tasks give the same gear, culprit and flare frequency; a different
 * workspace deals a different island. FNV-1a over the stable content.
 */
export function seedFromWorkspace(projects: ArcadeProject[]): number {
  let h = 0x811c9dc5;
  const mix = (s: string): void => {
    h = Math.imul(fnv1a(s, h) ^ 0x9e3779b9, 0x01000193);
  };
  for (const p of projects) {
    mix(p.id);
    mix(p.name);
    mix(p.accent);
    for (const t of p.tasks) {
      mix(t.title);
      mix(t.priority);
      mix(t.overdue ? "!" : ".");
    }
    for (const n of p.notes) {
      mix(n.id);
      mix(n.title);
    }
  }
  return h >>> 0;
}

export type TideglassPhase = "calm" | "wind" | "squall" | "ebb";
export type TideglassState = "title" | "play";
export type SecretId = "stayed-bridge" | "missed-ferry" | "moved-crate" | "lit-beacon" | "tideglass";
export type TideglassEvent = "start" | "step" | "crank" | "tune" | "jam" | "lock" | "argue" | "flare" | "intercept" | "witness" | "secret" | "log" | "phase" | "shard" | "glass" | "drop" | "zone" | "win";

export interface Npc {
  id: "mira" | "ios" | "june" | "piotr";
  name: string;
  role: string;
  accent: string;
  x: number;
  y: number;
  a: number;
  homeX: number;
  homeY: number;
  say: string;
  sayTimer: number;
  sayDuration: number;
  /** Trail-following route to the current schedule stop. */
  path: { x: number; y: number }[];
  repath: number;
  gx: number;
  gy: number;
  /** Sailed with the ferry: off the island, not drawn and not talked to. */
  gone?: boolean;
}

export interface Pickup {
  id: number;
  kind: "gear" | "shard" | "glass";
  x: number;
  y: number;
  bob: number;
  taken: boolean;
}

export interface NoteEntry {
  loop: number;
  f: number;
  text: string;
}

export interface InteractTarget {
  kind: "sluice" | "lamp" | "radio" | "dock" | "chest" | "vault" | "hut" | "npc" | "gear";
  id: string;
  x: number;
  y: number;
  prompt: string;
  urgent?: boolean;
}

export interface SecretInfo {
  id: SecretId;
  title: string;
  clue: string;
  unlocked: boolean;
}

export const SECRET_DEFS: Omit<SecretInfo, "unlocked">[] = [
  { id: "stayed-bridge", title: "BRIDGE HELD", clue: "JAM THE MILL SLUICE WITH DRIFTWOOD BEFORE IT LOCKS" },
  { id: "missed-ferry", title: "FERRY MISSED", clue: "LEARN THE FLARE FREQ AT THE ARGUMENT, TUNE IT, CATCH THE FLARE" },
  { id: "moved-crate", title: "CRATE TRACED", clue: "SEE WHO MOVES THE CARGO (OR ASK AROUND), THEN REPORT AT THE HUT" },
  { id: "lit-beacon", title: "BEACON HELD", clue: "CRANK THE LAMP TO FULL AND KEEP IT THROUGH THE SQUALL" },
  { id: "tideglass", title: "TIDEGLASS LIT", clue: "BRING 3 SHARDS + 2 SECRETS TO THE LENS VAULT" },
];

export interface TideglassSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  projects?: ArcadeProject[];
}

export function phaseAt(cycleTick: number): TideglassPhase {
  // One-way day: dawn holds at ebb once the day is spent, no loop.
  const f = Math.min(cycleTick / CYCLE_FRAMES, 1);
  if (f < 0.3) return "calm";
  if (f < 0.55) return "wind";
  if (f < EBB_F) return "squall";
  return "ebb";
}

export function loopClock(cycleTick: number): string {
  // The day is one-way: once it's spent the clock holds at its end, never wraps to 0:00.
  const s = Math.floor(Math.min(Math.max(0, cycleTick), CYCLE_FRAMES) / 60);
  return `${String((s / 60) | 0).padStart(1, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// ── Sea glass & glide ───────────────────────────────────────────────
// Sea glass sits on cliff lips and ridge tops off the trail: the reward for
// hopping and gliding instead of walking the switchbacks. Every few pieces
// lengthen the oilskin glide, which opens longer lines down the mountain.

export const GLASS_COUNT = 24;
export const GLASS_PER_TIER = 4;
/** Frames of glide on a full oilskin, and what each tier of sea glass adds. */
export const GLIDE_BASE = 75;
export const GLIDE_PER_TIER = 30;

// ── Leads ───────────────────────────────────────────────────────────
// Places the Wick has seen or been told about. They sit on the compass and
// glow when their moment in the day is close. Nothing is marked until
// it's known.

export type LeadId = "lamp" | "mill" | "radio" | "hut" | "dock" | "vault" | "flats";
export const LEAD_LABELS: Record<LeadId, string> = { lamp: "LAMP", mill: "MILL", radio: "MAST", hut: "HUT", dock: "DOCK", vault: "VAULT", flats: "FLATS" };
/** How close the Wick must come to spot a place without being told. */
export const SIGHT_RANGE = 210;

export interface Lead {
  id: LeadId;
  x: number;
  y: number;
  label: string;
  /** Its moment is now or soon. */
  hot: boolean;
}

const NPC_DEFS: Omit<Npc, "x" | "y" | "a" | "homeX" | "homeY" | "say" | "sayTimer" | "sayDuration" | "path" | "repath" | "gx" | "gy">[] = [
  { id: "mira", name: "MIRA", role: "HABOURMASTER", accent: "#e3a23b" },
  { id: "ios", name: "IOS", role: "KEEPER", accent: "#47a3e6" },
  { id: "june", name: "JUNE", role: "OPERATOR", accent: "#2ec4b6" },
  { id: "piotr", name: "PIOTR", role: "FERRYMAN", accent: "#c45aa8" },
];

/** Pathfinding grid. */
const CELL = 20;
const COLS = Math.ceil(WORLD_W / CELL);
const ROWS = Math.ceil(WORLD_H / CELL);
/** Headings tried when the way straight ahead is blocked, to slide along a wall or lip. */
const SLIDES = [0, 0.5, -0.5, 0.95, -0.95];

const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
export class TideglassSim {
  /** The mountain, made from the workspace. */
  readonly island: Island;
  private stepCache: (Uint8Array | undefined)[] = [];
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  private readonly projects: ArcadeProject[];
  /** Workspace seed: same workspace deals the same island. */
  readonly seed: number;
  readonly islandAccent: string;
  rand: () => number = mulberry32(1);
  private nextPickupId = 1;

  state: TideglassState = "title";
  calm = false;
  /** Screen shake + white flash, decaying per step; suppressed when calm. */
  shake = 0;
  flash = 0;
  t = 0;
  loop = 1;
  cycleTick = 0;
  phase: TideglassPhase = "calm";
  score = 0;
  best: number;
  events: TideglassEvent[] = [];

  wick = { x: SUMMIT_START.x, y: SUMMIT_START.y, z: 2.7, vx: 0, vy: 0, vz: 0, a: 0, walkPhase: 0, air: 0, gliding: false, glide: GLIDE_BASE };
  /** Sea glass found, and the places the Wick knows about. */
  glass = 0;
  known = new Set<LeadId>(["lamp"]);
  /** Where the camera looks (world radians): down the path from where the Wick stands. */
  heading = 0;

  npcs: Npc[] = [];
  pickups: Pickup[] = [];
  pops: { text: string; color: string; x: number; y: number; life: number }[] = [];
  rings: { x: number; y: number; r: number; color: string; life: number }[] = [];
  notes: NoteEntry[] = [];
  secrets = new Set<SecretId>();

  // Clockwork flags (jam + notebook persist across loops)
  sluiceOpen = true;
  jammed = false;
  lockedFired = false;
  hasGear = false;
  lampCrank = 0; // 0..3
  beaconHeld = false;
  freq = 0;
  /** This island's flare frequency, dealt by the workspace seed. */
  flareFreq = 1;
  freqKnown = false;
  argueFired = false;
  flareActive = false;
  flareFiredLoop = 0;
  intercepted = false;
  ferryGone = false;
  crateAtDock = true;
  moveFired = false;
  /** Progress trigger: the crate moves shortly after you first reach the dock. */
  moveAt = -1;
  witnessedMove = false;
  culprit = 0;
  shards = 0;
  chestOpened = false;
  vaultLit = false;
  causewaySeen = false;
  dayEnded = false;
  won = false;
  showWin = false;

  showLog = false;
  /** The mountain map, opened like the notebook; the day holds still while either is up. */
  showMap = false;
  /** Turns walked down at the furthest, for the map. */
  walked = 0;
  bannerText = "";
  bannerColor = "#fff2a0";
  bannerTimer = 0;
  bannerDuration = 180;

  private keys = new Set<string>();
  dragOrigin: { x: number; y: number } | null = null;
  dragCurrent: { x: number; y: number } | null = null;
  private dragMoved = false;
  /** Tap-to-walk route: cliff-aware waypoints, not a straight line. */
  walkPath: { x: number; y: number }[] = [];
  nearby: InteractTarget | null = null;
  /** 3D screen-to-world raycast provided by the renderer. */
  raycast: ((sx: number, sy: number) => { x: number; y: number } | null) | null = null;

  /** Null without a renderer, or when its ray misses the island (a tap on the sky): not a place to walk to. */
  private screenToWorld(sx: number, sy: number): { x: number; y: number } | null {
    return this.raycast?.(sx, sy) ?? null;
  }
  /** The ground under the finger when it went down; a still tap walks there even if the camera moved meanwhile. */
  private pressWorld: { x: number; y: number } | null = null;

  constructor(spec: TideglassSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.best = spec.best ?? 0;
    this.projects = spec.projects?.length ? spec.projects.slice(0, STRETCHES) : DEMO_DATA.projects.slice(0, STRETCHES);
    this.islandAccent = this.projects[0]?.accent ?? "#e3a23b";
    this.seed = seedFromWorkspace(this.projects);
    this.rand = mulberry32(this.seed);
    this.culprit = Math.floor(this.rand() * NPC_DEFS.length);
    this.flareFreq = this.seed % FREQS.length;
    this.island = new Island(spec.projects?.length ? spec.projects : this.projects);
    this.heading = this.island.pathHeading(SUMMIT_START.x, SUMMIT_START.y);
    this.buildWorld();
  }

  /** Where a story place is on this mountain. */
  placeOf(id: LeadId): { x: number; y: number } {
    return id === "lamp" ? LIGHTHOUSE_POS : this.island.places[id];
  }

  private spotOf(name: keyof typeof SPOTS): { x: number; y: number } {
    const [turns, across] = SPOTS[name];
    return this.island.spot(turns, across);
  }

  /** The cargo manifest names the most pressing real task: overdue first. */
  manifestTask(): string {
    for (const p of this.projects) {
      const overdue = p.tasks.find((t) => t.overdue);
      if (overdue) return overdue.title;
    }
    return this.projects[0]?.tasks[0]?.title ?? "SALT PORK";
  }

  // Descent tracking: which bands you've dropped through this loop.
  visitedZones = new Set<AltZone>(["PEAK"]);
  deepest = 2.7;

  private buildWorld(): void {
    this.wick.x = SUMMIT_START.x;
    this.wick.y = SUMMIT_START.y;
    this.wick.z = this.island.heightAt(SUMMIT_START.x, SUMMIT_START.y);
    this.wick.air = 0;
    this.deepest = this.wick.z;
    this.npcs = NPC_DEFS.map((d, i) => {
      const { x: hx, y: hy } = [this.spotOf("miraMill"), { x: LIGHTHOUSE_POS.x + 18, y: LIGHTHOUSE_POS.y + 22 }, JUNE_SUMMIT, this.spotOf("piotrDock")][i];
      // Islanders wear their project's colours: same workspace, same crew.
      const accent = this.projects[i % this.projects.length]?.accent ?? d.accent;
      return { ...d, accent, x: hx, y: hy, a: 0, homeX: hx, homeY: hy, say: "", sayTimer: 0, sayDuration: 180, path: [], repath: 0, gx: hx, gy: hy };
    });
    // Driftwood gears washed up along the upper trail and by the mill.
    for (const g of [this.island.spot(0.09, 0.36), this.island.spot(0.275, 0.62)]) {
      const jx = (this.rand() - 0.5) * 16, jy = (this.rand() - 0.5) * 12;
      this.spawnPickup("gear", g.x + jx, g.y + jy);
    }
    // One tide shard already glints on the flats, for whoever gets down early.
    const shard = this.island.spot(2.948, 0.58);
    this.spawnPickup("shard", shard.x, shard.y);
    this.placeGlass();
  }

  /**
   * Scatter sea glass away from the trail, mostly near the drops, a quota per
   * altitude band so every stretch of the descent has some. Its own
   * stream from the seed, so the rest of the island deals the same.
   */
  private placeGlass(): void {
    const rand = mulberry32(this.island.seed ^ 0x51ea55);
    const quota: Record<AltZone, number> = { PEAK: 4, ALPINE: 7, FOREST: 7, SHORE: 6 };
    const avoid = [LIGHTHOUSE_POS, this.island.places.mill, this.island.places.radio, this.island.places.hut, this.island.places.vault, this.island.places.dock, this.island.places.flats];
    const placed: { x: number; y: number }[] = [];
    for (let tries = 0; tries < 8000 && placed.length < GLASS_COUNT; tries++) {
      const turns = 0.04 + rand() * 2.8;
      // Mostly out toward the lip, where a glide starts.
      const { x, y } = this.island.spot(turns, rand() < 0.7 ? 0.7 + rand() * 0.24 : 0.12 + rand() * 0.6);
      const h = this.island.heightAt(x, y);
      if (h < 0.12 || this.island.inChannel(x, y)) continue;
      // On firm ground, clear of walls, drops and ribs, so it never hangs over an edge.
      const edges = edgesAt(this.island.shelfAt(x, y), h);
      if (edges.foot < FOOT_MARGIN + 3 || edges.lip < LIP_MARGIN + 4) continue;
      if ([[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].some(([ox, oy]) => this.island.inSpur(x + ox, y + oy))) continue;
      const zone = altZone(h);
      if (quota[zone] <= 0) continue;
      if (this.island.trailDist(x, y) < 28) continue;
      if (avoid.some((p) => Math.hypot(x - p.x, y - p.y) < 46)) continue;
      if (placed.some((p) => Math.hypot(x - p.x, y - p.y) < 70)) continue;
      quota[zone]--;
      placed.push({ x, y });
      this.spawnPickup("glass", x, y);
    }
  }

  /** Glide frames on a full oilskin, from the sea glass found. */
  /** Ambient bed levels (slice 26): wind and surf follow the day's phase; the squall adds tension. */
  get ambience(): AmbienceLevels {
    if (this.state === "title") return { surf: 0.4, wind: 0.2 };
    const p = this.phase;
    return {
      wind: p === "squall" ? 1 : p === "wind" ? 0.6 : p === "ebb" ? 0.3 : 0.2,
      surf: p === "squall" ? 0.9 : p === "ebb" ? 0.35 : 0.55,
      tension: p === "squall" ? 0.4 : 0,
    };
  }

  get glideMax(): number {
    return GLIDE_BASE + Math.floor(this.glass / GLASS_PER_TIER) * GLIDE_PER_TIER;
  }

  private learn(id: LeadId): void {
    if (this.known.has(id)) return;
    this.known.add(id);
    this.log(`NOTED THE ${LEAD_LABELS[id]} ON THE COMPASS.`);
  }

  /** Known places, with the ones whose moment is near marked hot. */
  leads(): Lead[] {
    const f = Math.min(this.cycleTick / CYCLE_FRAMES, 1);
    const hot: Record<LeadId, boolean> = {
      lamp: (!this.argueFired && f < 0.5) || (this.phase === "squall" && this.lampCrank < 3) || (f > 0.45 && f < EBB_F && this.lampCrank < 3),
      mill: !this.lockedFired && (this.hasGear || f > LOCK_F - 0.08),
      radio: this.flareActive || (f > FLARE_F - 0.06 && f < FLARE_END_F && !this.intercepted),
      hut: this.moveFired && !this.secrets.has("moved-crate"),
      dock: !this.moveFired && f > MOVE_F - 0.08,
      vault: !this.vaultLit && this.shards >= 3 && this.secrets.size >= 2,
      flats: this.causewayOpen && (!this.chestOpened || this.pickups.some((p) => p.kind === "shard" && !p.taken)),
    };
    return [...this.known].map((id) => ({ id, ...this.placeOf(id), label: LEAD_LABELS[id], hot: hot[id] }));
  }

  /** The next beat of the day the Wick knows about, for the HUD. */
  nextBeat(): { label: string; at: string } | null {
    const f = Math.min(this.cycleTick / CYCLE_FRAMES, 1);
    // A dock approach can bring the crate move forward.
    const moveF = this.moveAt > 0 ? Math.min(MOVE_F, this.moveAt / CYCLE_FRAMES) : MOVE_F;
    const beats: { label: string; f: number; ok: boolean }[] = [
      { label: "SLUICE LOCKS", f: LOCK_F, ok: !this.lockedFired && this.known.has("mill") },
      { label: "CRATE MOVES", f: moveF, ok: !this.moveFired && this.known.has("dock") && f < moveF },
      { label: `FLARE ON ${FREQS[this.flareFreq]}`, f: FLARE_F, ok: f < FLARE_F && this.freqKnown },
      { label: "SQUALL", f: 0.55, ok: this.phase !== "squall" && f < 0.55 },
      { label: "EBB TIDE", f: EBB_F, ok: f < EBB_F },
    ];
    // The earliest one coming up, not the first in this list.
    let next: (typeof beats)[number] | null = null;
    for (const b of beats) if (b.ok && (!next || b.f < next.f)) next = b;
    return next ? { label: next.label, at: loopClock(Math.round(next.f * CYCLE_FRAMES)) } : null;
  }

  private spawnPickup(kind: Pickup["kind"], x: number, y: number): void {
    this.pickups.push({ id: this.nextPickupId++, kind, x, y, bob: this.rand() * Math.PI * 2, taken: false });
  }

  private addScore(pts: number): void {
    this.score += pts;
    if (this.score > this.best) this.best = this.score;
  }

  private pop(text: string, color: string, x: number, y: number): void {
    this.pops.push({ text, color, x, y, life: 70 });
  }

  private banner(text: string, color = "#fff2a0"): void {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerDuration = tickerDuration(text, Math.max(120, this.W - 16), 180);
    this.bannerTimer = this.bannerDuration;
  }

  log(text: string): void {
    const f = Math.min(this.cycleTick / CYCLE_FRAMES, 1);
    this.notes.push({ loop: this.loop, f, text });
    if (this.notes.length > 40) this.notes.shift();
  }

  private unlock(id: SecretId, pts: number, label: string, x: number, y: number): void {
    if (this.secrets.has(id)) return;
    this.secrets.add(id);
    this.addScore(pts);
    this.events.push("secret");
    this.log(`SECRET — ${label} +${pts}`);
    this.banner(`SECRET: ${label} +${pts}`, "#fff2a0");
    this.pop(`SECRET +${pts}`, "#fff2a0", x, y - 14);
  }

  get causewayOpen(): boolean {
    return this.phase === "ebb" && this.sluiceOpen;
  }

  get bridgeDown(): boolean {
    return this.sluiceOpen;
  }

  getSecretList(): SecretInfo[] {
    return SECRET_DEFS.map((d) => ({ ...d, unlocked: this.secrets.has(d.id) }));
  }

  culpritName(): string {
    return this.npcs[this.culprit].name;
  }

  logButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.rx - 44, y: f.top.y - 1, w: 44, h: 11 };
  }

  mapButtonRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.rx - 44, y: f.top.y + 35, w: 44, h: 11 };
  }

  waitButtonRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.rx - 92, y: f.top.y + 35, w: 44, h: 11 };
  }

  /** The notebook or the map is up. */
  get reading(): boolean {
    return this.showLog || this.showMap;
  }

  private toggle(page: "showLog" | "showMap"): void {
    const open = !this[page];
    this.showLog = this.showMap = false;
    this[page] = open;
    this.events.push("log");
  }

  /** Touch only: hop (tap) and glide (hold), bottom-right of the content. */
  hopButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.bottom.rx - 30, y: f.bottom.y - 32, w: 30, h: 30 };
  }

  private hopHeld = false;
  private hintAt = 0;
  private stuck = 0;
  private lastWalk = { x: 0, y: 0 };

  actButtonRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const left = f.content.lx + 8;
    const right = this.inputMode === "touch" ? this.hopButtonRect().x - 6 : f.content.rx - 8;
    const w = Math.min(156, Math.max(48, right - left));
    return { x: Math.round((left + right - w) / 2), y: f.bottom.y - 22, w, h: 20 };
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    // Same as Basecamp: a drag measured in the old screen is dropped, not turned into a tap.
    this.pressWorld = null;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  /**
   * A finger on one of the on-screen buttons (log, map, hop, act). Apps with more
   * than one finger ask this first, so hopping never interrupts steering.
   */
  pressButton(x: number, y: number): boolean {
    if (this.state !== "play" || this.showWin) return false;
    const lb = this.logButtonRect();
    if (x >= lb.x - 4 && x <= lb.x + lb.w + 4 && y >= lb.y - 4 && y <= lb.y + lb.h + 4) {
      this.toggle("showLog");
      return true;
    }
    const mb = this.mapButtonRect();
    if (!this.showLog && inRect(mb, x, y, 4)) {
      this.toggle("showMap");
      return true;
    }
    if (!this.reading) {
      const wb = this.waitButtonRect();
      if (inRect(wb, x, y, 4)) {
        if (this.cycleTick < CYCLE_FRAMES) return this.waitToNextBeat();
        if (this.dayEnded && !this.won) return this.restartDay();
      }
    }
    if (this.reading) return false;
    if (this.inputMode === "touch") {
      const hb = this.hopButtonRect();
      if (x >= hb.x - 6 && x <= hb.x + hb.w + 6 && y >= hb.y - 6 && y <= hb.y + hb.h + 6) {
        // Hop now; keep holding to open the oilskin. Any walk route carries on.
        this.hopHeld = true;
        this.keys.add("Jump");
        this.tryJump();
        return true;
      }
    }
    const ab = this.actButtonRect();
    if (this.nearby && x >= ab.x - 6 && x <= ab.x + ab.w + 6 && y >= ab.y - 6 && y <= ab.y + ab.h + 6) {
      this.interact();
      return true;
    }
    return false;
  }

  /** The finger on the hop button lifted. */
  releaseHop(): void {
    if (!this.hopHeld) return;
    this.hopHeld = false;
    this.keys.delete("Jump");
  }

  down(x: number, y: number): void {
    if (this.state === "title") {
      this.state = "play";
      this.events.push("start");
      this.banner("ONE MOUNTAIN, ONE DAY — HEAD DOWN", "#a8f4e8");
      this.log("STARTED AT THE SUMMIT. HEAD DOWN AND DOWN.");
      return;
    }
    if (this.showWin) {
      this.showWin = false;
      this.events.push("log");
      return;
    }
    if (this.pressButton(x, y)) return;
    if (this.reading) {
      this.showLog = this.showMap = false;
      this.events.push("log");
      return;
    }
    // Screen tap -> world (3D raycast if renderer attached, else volume unproject).
    const w = this.screenToWorld(x, y);
    if (w && this.nearby && Math.hypot(w.x - this.nearby.x, w.y - this.nearby.y) <= 24) {
      this.interact();
      return;
    }
    this.pressWorld = w;
    this.dragOrigin = { x, y };
    this.dragCurrent = { x, y };
    this.dragMoved = false;
  }

  move(x: number, y: number): void {
    if (this.state !== "play" || this.reading || !this.dragOrigin) return;
    this.dragCurrent = { x, y };
    if (Math.hypot(x - this.dragOrigin.x, y - this.dragOrigin.y) >= 6) {
      this.dragMoved = true;
      this.walkPath = [];
    }
  }

  up(): void {
    // With one finger, lifting off the hop button releases it. A steering finger lifting leaves another's hop held.
    if (this.hopHeld && !this.dragOrigin) {
      this.releaseHop();
      return;
    }
    if (this.state === "play" && !this.reading && this.dragOrigin && !this.dragMoved) {
      // Quick tap -> route around cliffs via the passes, not straight at them.
      const w = this.pressWorld;
      if (w) {
        const tx = clamp(w.x, 24, WORLD_W - 24);
        const ty = clamp(w.y, 30, WORLD_H - 24);
        // No route means nowhere reachable: stay put rather than press against a cliff or the channel.
        this.walkPath = this.findPath(this.wick.x, this.wick.y, tx, ty);
      }
    }
    this.pressWorld = null;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  /** The OS took the touch away: let go of the hop and the drag, but don't treat it as a tap to walk. */
  cancel(): void {
    this.releaseHop();
    this.pressWorld = null;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  setKey(code: string, isDown: boolean): boolean {
    if (isDown && this.state === "title") {
      if (code === "Space" || code === "Enter") {
        this.state = "play";
        this.events.push("start");
        this.log("STARTED AT THE SUMMIT. HEAD DOWN AND DOWN.");
        return true;
      }
      return false;
    }
    if (isDown && this.showWin && (code === "Space" || code === "Enter" || code === "Escape")) {
      this.showWin = false;
      this.events.push("log");
      return true;
    }
    if (isDown && (code === "KeyL" || code === "Tab")) {
      this.toggle("showLog");
      return true;
    }
    if (isDown && code === "KeyM" && this.state === "play") {
      this.toggle("showMap");
      return true;
    }
    if (isDown && code === "KeyT" && this.state === "play" && !this.reading && !this.showWin) {
      return this.waitToNextBeat();
    }
    if (isDown && code === "KeyR" && this.state === "play" && !this.reading && !this.showWin && this.dayEnded && !this.won) {
      return this.restartDay();
    }
    if (isDown && code === "Escape") {
      if (this.reading) {
        this.showLog = this.showMap = false;
        this.events.push("log");
        return true;
      }
      return false;
    }
    if (isDown && (code === "Space" || code === "Enter" || code === "KeyE")) {
      if (this.reading) {
        this.showLog = this.showMap = false;
        return true;
      }
      if (this.nearby) return this.interact();
      if (code === "Space") {
        this.keys.add("Jump");
        this.tryJump();
        return true;
      }
      return false;
    }
    if (!isDown && code === "Space") {
      this.keys.delete("Jump");
      return true;
    }
    if (code === "KeyJ" || code === "ShiftLeft" || code === "ShiftRight") {
      if (isDown) {
        this.keys.add("Jump");
        this.tryJump();
      } else {
        this.keys.delete("Jump");
      }
      return true;
    }
    if (
      code === "ArrowUp" || code === "ArrowDown" || code === "ArrowLeft" || code === "ArrowRight" ||
      code === "KeyW" || code === "KeyA" || code === "KeyS" || code === "KeyD"
    ) {
      if (isDown) {
        this.keys.add(code);
        this.walkPath = [];
      } else this.keys.delete(code);
      return true;
    }
    return false;
  }

  /** Fast-forward to just before the next beat of the day so players never idle-wait. */
  waitToNextBeat(): boolean {
    if (this.state !== "play" || this.reading || this.showWin || this.cycleTick >= CYCLE_FRAMES) return false;
    const moveDue = this.moveAt > 0 ? Math.min(this.moveAt, Math.round(MOVE_F * CYCLE_FRAMES)) : Math.round(MOVE_F * CYCLE_FRAMES);
    const beats = [
      Math.round(LOCK_F * CYCLE_FRAMES),
      moveDue,
      Math.round(0.55 * CYCLE_FRAMES),
      Math.round(FLARE_F * CYCLE_FRAMES),
      Math.round(EBB_F * CYCLE_FRAMES),
      CYCLE_FRAMES,
    ].sort((a, b) => a - b);
    const next = beats.find((b) => b > this.cycleTick + 240) ?? CYCLE_FRAMES;
    const target = next === CYCLE_FRAMES ? CYCLE_FRAMES : Math.max(this.cycleTick + 60, next - 180);
    while (this.cycleTick < target) {
      const step = Math.min(30, target - this.cycleTick);
      this.advanceClock(step);
      this.stepNpcs();
    }
    this.events.push("phase");
    this.pop("TIME PASSED", "#fff2a0", this.wick.x, this.wick.y - 16);
    return true;
  }

  /** Explicit next-dawn retry after ebb if the player still wants missed daytime secrets. */
  restartDay(): boolean {
    if (this.state !== "play" || !this.dayEnded || this.won) return false;
    this.loop++;
    this.cycleTick = 0;
    this.phase = "calm";
    this.dayEnded = false;
    this.lockedFired = false;
    this.sluiceOpen = true;
    this.flareActive = false;
    this.ferryGone = false;
    this.crateAtDock = true;
    this.moveFired = false;
    this.moveAt = -1;
    this.causewaySeen = false;
    for (const n of this.npcs) n.gone = false;
    this.banner(`DAWN OF DAY ${this.loop}`, "#fff2a0");
    this.log(`DAY ${this.loop} BEGINS AT DAWN.`);
    this.events.push("phase");
    return true;
  }

  /** Advance the day clock (also used by tests). One way: no reset. */
  advanceClock(frames: number): void {
    this.cycleTick = Math.min(this.cycleTick + frames, CYCLE_FRAMES);
    const p = phaseAt(this.cycleTick);
    if (p !== this.phase) {
      this.phase = p;
      this.events.push("phase");
      if (p === "wind") this.banner("WIND RISES · FERRY LOADS AT THE DOCK", "#fff2a0");
      if (p === "squall") this.banner("SQUALL — HOLD THE BEACON", "#ff9e44");
      if (p === "ebb") {
        this.banner(this.sluiceOpen ? "EBB TIDE · CAUSEWAY STONES BARE!" : "EBB TIDE · CHANNEL STILL FLOODED", "#8fb8ff");
        if (this.causewayOpen && !this.causewaySeen) {
          this.causewaySeen = true;
          this.log("LOW WATER REVEALS THE SUNKEN CAUSEWAY.");
        }
      }
    }
    if (this.cycleTick >= CYCLE_FRAMES && !this.dayEnded) {
      this.dayEnded = true;
      this.log("THE DAY HOLDS AT EBB. FINISH THE DESCENT.");
    }
    this.fireTimeline(false);
  }

  /** Fire one-shot beats: day fractions plus progress triggers. No reset. */
  private fireTimeline(fromStep: boolean): void {
    const f = Math.min(this.cycleTick / CYCLE_FRAMES, 1);
    void fromStep;
    if (!this.lockedFired && f >= LOCK_F) {
      this.lockedFired = true;
      if (this.jammed) {
        this.sluiceOpen = true;
        this.log("MIRA LOCKS THE SLUICE — THE GEAR HOLDS IT OPEN.");
        this.pop("GEAR HOLDS!", "#8dff9a", this.island.places.mill.x, this.island.places.mill.y - 14);
        this.unlock("stayed-bridge", 300, "BRIDGE HELD", this.island.places.mill.x, this.island.places.mill.y);
      } else {
        this.sluiceOpen = false;
        this.log("MIRA LOCKED THE SLUICE. THE BRIDGE IS UP.");
        this.pop("SLUICE LOCKED", "#ff9a6b", this.island.places.mill.x, this.island.places.mill.y - 12);
        this.banner("SLUICE LOCKED · FIND ANOTHER WAY DOWN", "#ff9a6b");
      }
      this.events.push("lock");
    }
    // The crate moves on schedule — or shortly after you first reach the dock.
    if (!this.moveFired && this.moveAt < 0 && Math.hypot(this.wick.x - this.island.places.dock.x, this.wick.y - this.island.places.dock.y) < 150) {
      this.moveAt = this.cycleTick + 900;
    }
    // The move happens when it's due and the culprit has got to the crate. Someone who can't make it in
    // MOVE_GRACE frames (Ios from the summit, say) leaves it to go unseen: only the ledger tells then.
    const dueAt = this.moveAt > 0 ? Math.min(this.moveAt, Math.round(MOVE_F * CYCLE_FRAMES)) : Math.round(MOVE_F * CYCLE_FRAMES);
    // Well inside the dock circle, so their next step home does not carry them out of it this frame.
    const there = this.culpritAtDock && Math.hypot(this.npcs[this.culprit].x - this.spotOf("culprit").x, this.npcs[this.culprit].y - this.spotOf("culprit").y) < 20;
    if (!this.moveFired && this.cycleTick >= dueAt && (there || this.cycleTick >= dueAt + MOVE_GRACE)) {
      this.moveFired = true;
      this.crateAtDock = false;
      const near = there && Math.hypot(this.wick.x - this.island.places.dock.x, this.wick.y - this.island.places.dock.y) < 70;
      if (near) {
        this.witnessedMove = true;
        this.log(`${this.culpritName()} MOVED THE CARGO CRATE. REPORT AT THE HUT.`);
        this.pop(`${this.culpritName()} MOVED IT!`, "#fff2a0", this.island.places.dock.x, this.island.places.dock.y - 14);
        this.events.push("witness");
      } else {
        this.log("THE CARGO CRATE IS GONE FROM THE DOCK.");
        this.pop("CRATE GONE?", "#c7e4ff", this.island.places.dock.x, this.island.places.dock.y - 14);
      }
    }
    if (!this.argueFired && f >= 0.06 && f <= 0.8) {
      const nearLight = Math.hypot(this.wick.x - LIGHTHOUSE_POS.x, this.wick.y - LIGHTHOUSE_POS.y) < 90;
      if (nearLight) {
        this.argueFired = true;
        this.freqKnown = true;
        this.log(`ARGUMENT OVERHEARD — JUNE: "FLARE ON ${FREQS[this.flareFreq]}!"`);
        this.pop(`FLARE ON ${FREQS[this.flareFreq]}!`, "#fff2a0", LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y - 16);
        this.rings.push({ x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y, r: 6, color: "#fff2a0", life: 50 });
        this.events.push("argue");
        this.learn("radio");
      }
    }
    if (f >= FLARE_F && f <= FLARE_END_F) {
      if (!this.flareActive) {
        this.flareActive = true;
        this.flareFiredLoop = this.loop;
        this.log(`SIGNAL FLARE UP OVER THE SUMMIT.`);
        this.rings.push({ x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y - 10, r: 5, color: "#ff5e8a", life: 60 });
        this.events.push("flare");
      }
    } else if (this.flareActive && f > FLARE_END_F) {
      this.flareActive = false;
      if (!this.intercepted && !this.ferryGone) {
        this.ferryGone = true;
        this.log("THE FERRY SAILED ON TIME WITH THE FLARE SEEN.");
      }
    }
    // Beacon check: full crank held through the squall (or cranked during ebb recovery).
    if ((this.phase === "squall" || this.phase === "ebb") && this.lampCrank >= 3 && !this.beaconHeld) {
      this.beaconHeld = true;
      this.log("SQUALL — LAMP AT FULL. THE BEACON HOLDS.");
      this.pop("BEACON HOLDS!", "#ffe9a8", LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y - 18);
      this.shards++;
      this.addScore(100);
      this.events.push("shard");
      if (!this.calm) {
        this.flash = Math.max(this.flash, 6);
        this.shake = Math.max(this.shake, 3);
      }
      this.unlock("lit-beacon", 350, "BEACON HELD", LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y);
    }
  }

  private findNearby(): InteractTarget | null {
    const wx = this.wick.x, wy = this.wick.y;
    const out: { d: number; t: InteractTarget }[] = [];
    const push = (d: number, maxR: number, t: InteractTarget) => {
      if (d <= maxR) out.push({ d, t });
    };
    if (!this.hasGear) {
      for (const p of this.pickups) {
        if (p.kind === "gear" && !p.taken) {
          push(Math.hypot(wx - p.x, wy - p.y), 22, { kind: "gear", id: `gear-${p.id}`, x: p.x, y: p.y, prompt: "TAKE DRIFTWOOD GEAR", urgent: true });
        }
      }
    }
    push(Math.hypot(wx - this.island.places.mill.x, wy - this.island.places.mill.y), 30, {
      kind: "sluice", id: "sluice", x: this.island.places.mill.x, y: this.island.places.mill.y,
      prompt: this.jammed ? "SLUICE JAMMED OPEN" : this.hasGear ? "JAM THE SLUICE" : this.sluiceOpen ? "CLOSE SLUICE" : "OPEN SLUICE",
      urgent: !this.jammed && Math.min(this.cycleTick / CYCLE_FRAMES, 1) < LOCK_F,
    });
    push(Math.hypot(wx - LIGHTHOUSE_POS.x, wy - LIGHTHOUSE_POS.y), 32, {
      kind: "lamp", id: "lamp", x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y,
      prompt: this.lampCrank >= 3 ? "LAMP AT FULL" : `CRANK THE LAMP (${this.lampCrank}/3)`,
      urgent: this.phase === "squall" && this.lampCrank < 3,
    });
    push(Math.hypot(wx - this.island.places.radio.x, wy - this.island.places.radio.y), 30, {
      kind: "radio", id: "radio", x: this.island.places.radio.x, y: this.island.places.radio.y,
      prompt: this.flareActive ? `CATCH FLARE ON ${FREQS[this.freq]}` : `TUNE DIAL (${FREQS[this.freq]})`,
      urgent: this.flareActive && this.freq === this.flareFreq,
    });
    push(Math.hypot(wx - this.island.places.dock.x, wy - this.island.places.dock.y), 28, {
      kind: "dock", id: "dock", x: this.island.places.dock.x, y: this.island.places.dock.y,
      prompt: this.crateAtDock ? "INSPECT CARGO CRATE" : this.witnessedMove ? "CRATE MOVED — REPORT!" : "ASK PIOTR",
    });
    if (this.causewayOpen && !this.chestOpened) {
      push(Math.hypot(wx - this.island.places.chest.x, wy - this.island.places.chest.y), 26, {
        kind: "chest", id: "chest", x: this.island.places.chest.x, y: this.island.places.chest.y, prompt: "PRY SUNKEN CHEST", urgent: true,
      });
    }
    push(Math.hypot(wx - this.island.places.vault.x, wy - this.island.places.vault.y), 28, {
      kind: "vault", id: "vault", x: this.island.places.vault.x, y: this.island.places.vault.y,
      prompt: this.vaultLit ? "TIDEGLASS SHINES" : `FIT THE LENS (${this.shards}/3)`,
      urgent: !this.vaultLit && this.shards >= 3 && this.secrets.size >= 2,
    });
    push(Math.hypot(wx - this.island.places.hut.x, wy - this.island.places.hut.y), 30, {
      kind: "hut", id: "hut", x: this.island.places.hut.x, y: this.island.places.hut.y,
      prompt: this.moveFired && !this.secrets.has("moved-crate") ? (this.witnessedMove ? `REPORT: ${this.culpritName()} MOVED IT` : "CHECK THE LEDGER") : "READ HARBOUR LEDGER",
    });
    for (const n of this.npcs) {
      if (n.gone) continue;
      push(Math.hypot(wx - n.x, wy - n.y), 22, { kind: "npc", id: n.id, x: n.x, y: n.y, prompt: `TALK: ${n.name}` });
    }
    if (!out.length) return null;
    out.sort((a, b) => Number(Boolean(b.t.urgent)) - Number(Boolean(a.t.urgent)) || a.d - b.d);
    return out[0].t;
  }

  interact(): boolean {
    if (this.state !== "play") return false;
    const t = this.nearby ?? this.findNearby();
    if (!t) return false;
    switch (t.kind) {
      case "gear": {
        // The gear the Wick is standing at, not just the first one left on the island.
        const p = this.pickups.find((q) => q.kind === "gear" && !q.taken && `gear-${q.id}` === t.id);
        if (!p) return false;
        p.taken = true;
        this.hasGear = true;
        this.addScore(25);
        this.events.push("step");
        this.pop("+ DRIFTWOOD GEAR", "#d9b078", p.x, p.y - 10);
        this.log(`FOUND DRIFTWOOD GEAR. JAM THE MILL SLUICE BEFORE ${loopClock(Math.round(LOCK_F * CYCLE_FRAMES))}.`);
        this.learn("mill");
        return true;
      }
      case "sluice": {
        if (this.jammed) {
          this.pop("JAMMED OPEN", "#8dff9a", this.island.places.mill.x, this.island.places.mill.y - 12);
          return true;
        }
        if (this.hasGear) {
          this.hasGear = false;
          this.jammed = true;
          this.sluiceOpen = true;
          this.addScore(50);
          this.events.push("jam");
          if (!this.calm) this.shake = Math.max(this.shake, 3);
          this.pop("SLUICE JAMMED!", "#8dff9a", this.island.places.mill.x, this.island.places.mill.y - 12);
          this.log("JAMMED THE SLUICE. IT WILL HOLD PAST THE LOCK.");
          if (Math.min(this.cycleTick / CYCLE_FRAMES, 1) >= LOCK_F) {
            this.unlock("stayed-bridge", 300, "BRIDGE HELD", this.island.places.mill.x, this.island.places.mill.y);
          }
          if (this.phase === "ebb") {
            this.banner("EBB TIDE · CAUSEWAY STONES BARE!", "#8fb8ff");
            if (!this.causewaySeen) {
              this.causewaySeen = true;
              this.log("LOW WATER REVEALS THE SUNKEN CAUSEWAY.");
            }
          }
          return true;
        }
        if (this.lockedFired) {
          // Mira's lock holds; only a jammed gear (above) beats it.
          this.pop("LOCKED. NEEDS A GEAR", "#ff9e44", this.island.places.mill.x, this.island.places.mill.y - 12);
          return true;
        }
        this.sluiceOpen = !this.sluiceOpen;
        this.events.push("step");
        this.pop(this.sluiceOpen ? "SLUICE OPEN" : "SLUICE SHUT", "#47a3e6", this.island.places.mill.x, this.island.places.mill.y - 12);
        return true;
      }
      case "lamp": {
        if (this.lampCrank >= 3) {
          this.pop("LAMP AT FULL", "#ffe9a8", LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y - 12);
          return true;
        }
        this.lampCrank++;
        this.events.push("crank");
        this.rings.push({ x: LIGHTHOUSE_POS.x, y: LIGHTHOUSE_POS.y - 8, r: 4, color: "#ffe9a8", life: 30 });
        this.pop(`CRANK ${this.lampCrank}/3`, "#ffe9a8", LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.y - 12);
        if (this.lampCrank >= 3) this.log("LAMP CRANKED TO FULL. HOLD IT THROUGH THE SQUALL.");
        return true;
      }
      case "radio": {
        if (this.flareActive && this.freq === this.flareFreq && this.intercepted) {
          this.pop("ALREADY CAUGHT", "#c7d0e6", this.island.places.radio.x, this.island.places.radio.y - 12);
          return true;
        }
        if (this.flareActive && this.freq === this.flareFreq) {
          this.intercepted = true;
          this.ferryGone = true;
          this.shards++;
          this.addScore(100);
          this.events.push("intercept");
          if (!this.calm) this.shake = Math.max(this.shake, 2);
          this.pop("FLARE CAUGHT!", "#ff5e8a", this.island.places.radio.x, this.island.places.radio.y - 12);
          this.log(`INTERCEPTED THE FLARE ON ${FREQS[this.freq]} — PIOTR MISSED THE FERRY.`);
          this.unlock("missed-ferry", 350, "FERRY MISSED", this.island.places.radio.x, this.island.places.radio.y);
          return true;
        }
        if (this.flareActive) {
          this.pop(`WRONG FREQ (${FREQS[this.freq]})`, "#8fb8ff", this.island.places.radio.x, this.island.places.radio.y - 12);
          this.log(`FLARE SLIPPED — DIAL ON ${FREQS[this.freq]}, NEED ${this.freqKnown ? FREQS[this.flareFreq] : "??"}.`);
          return true;
        }
        this.freq = (this.freq + 1) % FREQS.length;
        this.events.push("tune");
        this.pop(`DIAL ${FREQS[this.freq]}`, "#2ec4b6", this.island.places.radio.x, this.island.places.radio.y - 12);
        return true;
      }
      case "dock": {
        if (this.crateAtDock) {
          const title = this.manifestTask();
          this.pop(title.slice(0, 18), "#d9b078", this.island.places.dock.x, this.island.places.dock.y - 12);
          this.log(`MANIFEST: "${title.slice(0, 24)}" SAILS AT THE FLARE.`);
        } else if (this.witnessedMove) {
          this.pop("REPORT AT THE HUT!", "#fff2a0", this.island.places.dock.x, this.island.places.dock.y - 12);
        } else {
          const p = this.npcs.find((n) => n.id === "piotr")!;
          p.say = this.intercepted ? "NO FLARE... MISSED HER." : "FLARE MEANS SAIL, FRIEND.";
          p.sayDuration = tickerDuration(p.say, 120, 180);
          p.sayTimer = p.sayDuration;
        }
        this.events.push("log");
        return true;
      }
      case "chest": {
        if (!this.causewayOpen || this.chestOpened) return false;
        this.chestOpened = true;
        this.shards++;
        this.addScore(100);
        this.events.push("shard");
        this.pop("+ TIDE SHARD", "#a8f4e8", this.island.places.chest.x, this.island.places.chest.y - 12);
        this.log("EBB — PRIED THE SUNKEN CHEST. A SHARD OF CALM GLASS.");
        return true;
      }
      case "vault": {
        if (this.vaultLit) {
          this.pop("TIDEGLASS SHINES", "#a8f4e8", this.island.places.vault.x, this.island.places.vault.y - 12);
          return true;
        }
        if (this.shards >= 3 && this.secrets.size >= 2) {
          this.shards -= 3;
          this.vaultLit = true;
          this.won = true;
          this.showWin = true;
          if (!this.calm) {
            this.flash = 8;
            this.shake = 4;
          }
          this.unlock("tideglass", 600, "TIDEGLASS LIT!", this.island.places.vault.x, this.island.places.vault.y);
          this.banner("THE LENS TAKES THE LIGHT — DESCENT COMPLETE", "#a8f4e8");
          this.log("THE LENS TAKES THE LIGHT. THE MOUNTAIN IS MAPPED.");
          this.events.push("win");
        } else {
          this.pop(`NEED 3 SHARDS (${this.shards}/3) + 2 SECRETS`, "#c7e4ff", this.island.places.vault.x, this.island.places.vault.y - 12);
        }
        return true;
      }
      case "hut": {
        // Missed the move? The harbour ledger names who signed for the crate, which counts as the report.
        if (this.moveFired && !this.witnessedMove) {
          this.witnessedMove = true;
          this.log(`LEDGER: ${this.culpritName()} SIGNED FOR THE CRATE.`);
        }
        if (this.witnessedMove && !this.secrets.has("moved-crate")) {
          this.unlock("moved-crate", 300, `CRATE TRACED: ${this.culpritName()}`, this.island.places.hut.x, this.island.places.hut.y);
          this.addScore(50);
        } else {
          const hint = this.witnessedMove
            ? `LEDGER: ${this.culpritName()} SIGNED FOR IT.`
            : this.freqKnown
              ? `LEDGER: FLARE ON ${FREQS[this.flareFreq]}. TUNE THE MAST.`
              : "LEDGER: WATCH THE DOCK. LISTEN AT THE SUMMIT.";
          this.pop(hint.slice(0, 26), "#c7e4ff", this.island.places.hut.x, this.island.places.hut.y - 12);
          this.log(hint);
          this.learn("dock");
          this.learn("radio");
        }
        this.events.push("log");
        return true;
      }
      case "npc": {
        const n = this.npcs.find((q) => q.id === t.id);
        if (!n) return false;
        if (n.sayTimer > 0 && textWidth(n.say) > 120) return false;
        n.say = this.npcHint(n.id);
        n.sayDuration = tickerDuration(n.say, 120, 200);
        n.sayTimer = n.sayDuration;
        // What they talk about goes on the compass.
        const teaches: Record<Npc["id"], LeadId[]> = { mira: ["mill", "flats"], ios: ["lamp", "vault"], june: ["radio"], piotr: ["dock", "hut"] };
        for (const id of teaches[n.id]) this.learn(id);
        this.events.push("log");
        return true;
      }
      default:
        return false;
    }
  }

  /** The culprit is standing at the crate. */
  get culpritAtDock(): boolean {
    const c = this.npcs[this.culprit];
    return Boolean(c) && Math.hypot(c.x - this.spotOf("culprit").x, c.y - this.spotOf("culprit").y) < 24;
  }

  private npcHint(id: Npc["id"]): string {
    switch (id) {
      case "mira":
        return !this.lockedFired ? "THE SLUICE LOCKS EARLY. JAM IT IF YOU DARE." : this.jammed ? "THE GEAR HOLDS. CLEVER." : "BRIDGE IS UP. THE TIDE WILL TELL.";
      case "ios":
        return this.phase === "squall" ? "CRANK HER TO FULL, HOLD HER!" : "JUNE NEVER LISTENS. BRING HER UP HERE.";
      case "june":
        return this.freqKnown ? `FLARE'S ON ${FREQS[this.flareFreq]}. YOU HEARD IT.` : "CATCH OUR ARGUMENT AT THE SUMMIT IF YOU WANT THE FREQ.";
      case "piotr":
        return this.crateAtDock ? `CRATE SAILS AT THE FLARE. SOMEONE MOVES IT ABOUT ${loopClock(Math.round(MOVE_F * CYCLE_FRAMES))}.` : this.witnessedMove ? "SAW WHO TOOK IT? TELL THE HUT." : "CRATE'S GONE. SOMEONE SIGNED. ASK THE HUT.";
    }
  }

  /**
   * Can anything step from (fx,fy) to (tx,ty)? A cliff stops walkers both
   * ways and ribs stop them too; the way between turns is round the mountain.
   * `leap` is a glide, which may go anywhere downhill. Water rules are shared
   * by all walkers unless `ignoreWater` (locals know the fords; the wick
   * does not).
   */
  canStep(fx: number, fy: number, tx: number, ty: number, ignoreWater = false, leap = false): boolean {
    if (tx < 18 || tx > WORLD_W - 18 || ty < 18 || ty > WORLD_H - 18) return false;
    if (Math.hypot(tx - LIGHTHOUSE_POS.x, ty - LIGHTHOUSE_POS.y) < 12) return false;
    // Each point is placed on the mountain once: this runs thousands of times when finding a way.
    const to = this.island.shelfAt(tx, ty);
    if (to.n >= TURNS) return false;
    const h = shelfHeight(to.n, to.phi, to.r, to.outer, tx, ty);
    if (!ignoreWater) {
      const toFlats = Math.hypot(tx - this.island.places.flats.x, ty - this.island.places.flats.y);
      if (!this.causewayOpen && toFlats < 40) return false;
      // Open sea: the Wick can't swim. At ebb the flats around the causeway are bare.
      // (Only low ground can be sea, so higher ground is not asked.)
      if (h < 0.11 && this.island.isSea(tx, ty) && !(this.causewayOpen && (toFlats < 64 || this.island.onCauseway(tx, ty)))) return false;
      if (!this.bridgeDown && this.island.channelAt(to)) return false;
    }
    const from = this.island.shelfAt(fx, fy);
    const drop = shelfHeight(from.n, from.phi, from.r, from.outer, fx, fy) - h;
    if (leap && drop >= -0.05) return true;
    if (this.island.spurAt(to) && !this.island.spurAt(from)) return false;
    if (!sameShelf(from, to) && Math.abs(drop) > 0.06) return false;
    // Keep back from a wall's foot and a drop's lip, though walking away from them is always fine.
    const edges = edgesAt(to, h);
    if (edges.foot < FOOT_MARGIN && to.r - to.inner < from.r - from.inner) return false;
    if (edges.lip < LIP_MARGIN && to.outer - to.r < from.outer - from.r) return false;
    return true;
  }

  /** Sea glass patched into the oilskin lets a glide leave a cliff. */
  get canLeap(): boolean {
    return this.glass >= GLASS_PER_TIER;
  }

  private blockedAt(x: number, y: number): boolean {
    return !this.canStep(this.wick.x, this.wick.y, x, y, false, this.wick.gliding && this.canLeap);
  }

  // ── Pathfinding ─────────────────────────────────────────────────────
  // Coarse-grid BFS over the mountain, so a tap below a cliff or past a rib
  // is walked round rather than pressed against.

  private cellOf(x: number, y: number): [number, number] {
    return [clamp(Math.floor(x / CELL), 0, COLS - 1), clamp(Math.floor(y / CELL), 0, ROWS - 1)];
  }

  private cellCenter(gx: number, gy: number): { x: number; y: number } {
    return { x: gx * CELL + CELL / 2, y: gy * CELL + CELL / 2 };
  }

  private los(ax: number, ay: number, bx: number, by: number, ignoreWater: boolean): boolean {
    // 4-unit samples: narrower than the gap any open water leaves (see isSea).
    const d = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(d / 4));
    let px = ax, py = ay;
    for (let i = 1; i <= steps; i++) {
      const qx = ax + ((bx - ax) * i) / steps, qy = ay + ((by - ay) * i) / steps;
      if (!this.canStep(px, py, qx, qy, ignoreWater)) return false;
      px = qx;
      py = qy;
    }
    return true;
  }

  /** Furthest-line-of-sight smoothing over a cell path. */
  private smoothPath(sx: number, sy: number, pts: { x: number; y: number }[], ignoreWater: boolean): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    let ax = sx, ay = sy, idx = 0;
    while (idx < pts.length) {
      let far = idx;
      for (let j = idx; j < pts.length; j++) {
        if (this.los(ax, ay, pts[j].x, pts[j].y, ignoreWater)) far = j;
        else break;
      }
      out.push(pts[far]);
      ax = pts[far].x;
      ay = pts[far].y;
      idx = far + 1;
    }
    return out;
  }

  /** Waypoints from (sx,sy) to (tx,ty). Falls back to the nearest reachable cell when the target itself is blocked (flooded flat, solid rock). */
  /**
   * Whether the grid step from a cell in direction `d` is walkable. The island
   * never changes, so each answer is kept (per state of the bridge and tide).
   */
  private cellStep(i: number, j: number, d: number, ignoreWater: boolean): boolean {
    const variant = ignoreWater ? 0 : 1 + (this.bridgeDown ? 1 : 0) + (this.causewayOpen ? 2 : 0);
    const known = (this.stepCache[variant] ??= new Uint8Array(COLS * ROWS * DIRS.length));
    const at = (j * COLS + i) * DIRS.length + d;
    if (!known[at]) {
      const a = this.cellCenter(i, j), b = this.cellCenter(i + DIRS[d][0], j + DIRS[d][1]);
      // Check halfway too: a narrow strip of sea between two dry cell centres still blocks.
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      known[at] = this.canStep(a.x, a.y, mx, my, ignoreWater) && this.canStep(mx, my, b.x, b.y, ignoreWater) ? 2 : 1;
    }
    return known[at] === 2;
  }

  findPath(sx: number, sy: number, tx: number, ty: number, ignoreWater = false): { x: number; y: number }[] {
    if (this.los(sx, sy, tx, ty, ignoreWater)) return [{ x: tx, y: ty }];
    const [si, sj] = this.cellOf(sx, sy);
    const [ti, tj] = this.cellOf(tx, ty);
    // Same cell but no line of sight: the target is blocked (the closed channel, say), so there is no route.
    if (si === ti && sj === tj) return [];
    const key = (i: number, j: number): number => j * COLS + i;
    const prev = new Map<number, number>();
    const seen = new Set<number>([key(si, sj)]);
    const queue: [number, number][] = [[si, sj]];
    let found = false;
    let best = key(si, sj), bestD = Infinity;
    let goal = key(ti, tj);
    const target = this.island.shelfAt(tx, ty);
    const cellDist = (i: number, j: number): number => Math.hypot(i - ti, j - tj);
    for (let head = 0; head < queue.length; head++) {
      const [ci, cj] = queue[head];
      const dd = cellDist(ci, cj);
      if (dd < bestD) {
        // A cell just across a cliff is no nearer than the long way round.
        const c = this.cellCenter(ci, cj);
        const score = sameShelf(this.island.shelfAt(c.x, c.y), target) ? dd : dd + COLS;
        if (score < bestD) {
          bestD = score;
          best = key(ci, cj);
        }
      }
      // Arrived: a cell by the target with a clear walk onto it.
      if (dd <= 1.5) {
        const c = this.cellCenter(ci, cj);
        if (this.los(c.x, c.y, tx, ty, ignoreWater)) {
          found = true;
          goal = key(ci, cj);
          break;
        }
      }
      for (let d = 0; d < DIRS.length; d++) {
        const [di, dj] = DIRS[d];
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || ni >= COLS || nj < 0 || nj >= ROWS || seen.has(key(ni, nj))) continue;
        if (!this.cellStep(ci, cj, d, ignoreWater)) continue;
        // A diagonal must not cut a corner: both square steps (dirs 0..3) have to be open too.
        if (di !== 0 && dj !== 0 && !(this.cellStep(ci, cj, di > 0 ? 0 : 1, ignoreWater) && this.cellStep(ci, cj, dj > 0 ? 2 : 3, ignoreWater))) continue;
        seen.add(key(ni, nj));
        prev.set(key(ni, nj), key(ci, cj));
        queue.push([ni, nj]);
      }
    }
    const end = found ? goal : best;
    if (end === key(si, sj)) return [];
    const cells: [number, number][] = [];
    let k = end;
    while (k !== key(si, sj)) {
      cells.push([k % COLS, Math.floor(k / COLS)]);
      const p = prev.get(k);
      if (p === undefined) return [];
      k = p;
    }
    cells.reverse();
    const pts = cells.map(([i, j]) => this.cellCenter(i, j));
    // A target off the grid's reach is still walked to if the last stretch is clear.
    const last = pts[pts.length - 1];
    if (found || this.los(last.x, last.y, tx, ty, ignoreWater)) pts.push({ x: tx, y: ty });
    return this.smoothPath(sx, sy, pts, ignoreWater);
  }

  private tryJump(): boolean {
    if (this.state !== "play" || this.reading || this.showWin) return false;
    const h = this.island.heightAt(this.wick.x, this.wick.y);
    if (this.wick.z <= h + 0.08 && this.wick.air === 0) {
      this.wick.vz = 0.14;
      this.wick.z = h + 0.09;
      this.wick.air = 18;
      this.events.push("step");
      this.rings.push({ x: this.wick.x, y: this.wick.y, r: 3, color: "#a8f4e8", life: 16 });
      return true;
    }
    return false;
  }

  private stepWarden(): void {
    // Keys and drags are read as the player sees them: up is away down the path, right is right.
    let right = 0, ahead = 0;
    if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) right -= 1;
    if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) right += 1;
    if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) ahead += 1;
    if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) ahead -= 1;
    if (right === 0 && ahead === 0 && this.dragOrigin && this.dragCurrent && this.dragMoved) {
      const vx = this.dragCurrent.x - this.dragOrigin.x, vy = this.dragCurrent.y - this.dragOrigin.y;
      if (Math.hypot(vx, vy) > 4) {
        right = vx;
        ahead = -vy;
      }
    }
    const fx = Math.cos(this.heading), fy = Math.sin(this.heading);
    let dx = fx * ahead + fy * right, dy = fy * ahead - fx * right;
    const pushed = Math.hypot(dx, dy);
    if (pushed > 0) {
      dx /= pushed;
      dy /= pushed;
    } else if (dx === 0 && dy === 0 && this.walkPath.length) {
      // A route that stops making progress gets one re-plan from here, then is dropped.
      if (Math.hypot(this.wick.x - this.lastWalk.x, this.wick.y - this.lastWalk.y) < 0.5) {
        if (++this.stuck === 20) {
          const goal = this.walkPath[this.walkPath.length - 1];
          this.walkPath = this.findPath(this.wick.x, this.wick.y, goal.x, goal.y);
        } else if (this.stuck > 50) {
          this.walkPath = [];
          this.stuck = 0;
        }
      } else this.stuck = 0;
      this.lastWalk = { x: this.wick.x, y: this.wick.y };
    }
    if (dx === 0 && dy === 0 && !(this.dragOrigin && this.dragMoved) && this.walkPath.length) {
      const wp = this.walkPath[0];
      const vx = wp.x - this.wick.x;
      const vy = wp.y - this.wick.y;
      if (Math.hypot(vx, vy) > 3) {
        dx = vx / Math.hypot(vx, vy);
        dy = vy / Math.hypot(vx, vy);
      } else {
        this.walkPath.shift();
      }
    }
    const hBefore = this.island.heightAt(this.wick.x, this.wick.y);
    const airborne = this.wick.z > hBefore + 0.06 || this.wick.air > 0;
    const jumpHeld = this.keys.has("Jump");
    this.wick.gliding = airborne && jumpHeld && this.wick.vz <= 0.04 && this.wick.glide > 0;
    if (this.wick.gliding) this.wick.glide--;
    else if (!airborne) this.wick.glide = Math.min(this.glideMax, this.wick.glide + 3);

    const len = Math.hypot(dx, dy);
    if (len > 0.01) {
      // Slope shapes the descent: downhill hurries, uphill drags; gliding boosts airspeed.
      const h0 = hBefore;
      const probeX = this.wick.x + dx / len, probeY = this.wick.y + dy / len;
      const dh = this.island.heightAt(probeX, probeY) - h0;
      const glideMul = this.wick.gliding ? 1.35 : 1.0;
      const spd = 2.6 * glideMul * (airborne ? 1.05 : dh < -0.2 ? 1.25 : dh > 0.2 ? 0.55 : 1.0);
      const nx = (dx / len) * spd, ny = (dy / len) * spd;
      const wasAir = this.wick.air > 0;
      const before = this.island.shelfAt(this.wick.x, this.wick.y);
      // Straight ahead if possible, else slide along whatever is in the way.
      const moved = SLIDES.some((turn) => {
        const c = Math.cos(turn), sn = Math.sin(turn);
        const px = this.wick.x + (nx * c - ny * sn) * c, py = this.wick.y + (nx * sn + ny * c) * c;
        if (this.blockedAt(px, py)) return false;
        this.wick.x = px;
        this.wick.y = py;
        return true;
      });
      if (!moved) this.cliffHint(dx / len, dy / len);
      const hNow = this.island.heightAt(this.wick.x, this.wick.y);
      // Gliding off a cliff is a real drop.
      const dropped = this.wick.gliding && hNow < h0 && !sameShelf(before, this.island.shelfAt(this.wick.x, this.wick.y));
      if (this.wick.z - hNow > 0.35 || dropped) {
        if (!wasAir) {
          this.events.push("drop");
          this.rings.push({ x: this.wick.x, y: this.wick.y, r: 3, color: "#ffffff", life: 22 });
        }
        this.wick.air = Math.max(this.wick.air, 12);
      }
      this.wick.a = Math.atan2(ny, nx) + Math.PI / 2;
      if (!airborne) {
        this.wick.walkPhase += 0.22 * (dh < -0.2 ? 1.3 : 1);
        if (this.t % 18 === 0) this.events.push("step");
      }
    } else this.wick.walkPhase *= 0.8;

    // Vertical physics: gravity + optional oilskin glide, then soft landing.
    const h = this.island.heightAt(this.wick.x, this.wick.y);
    const wasAir = this.wick.air > 0 || this.wick.z > h + 0.08;
    if (this.wick.z > h + 0.02 || this.wick.vz > 0) {
      const grav = this.wick.gliding ? 0.004 : 0.015;
      this.wick.vz -= grav;
      if (this.wick.gliding && this.wick.vz < -0.025) this.wick.vz = -0.025;
      this.wick.z += this.wick.vz;
      if (this.wick.z <= h) {
        const hardDrop = this.wick.vz < -0.18;
        this.wick.z = h;
        this.wick.vz = 0;
        this.wick.air = 0;
        this.wick.gliding = false;
        if (wasAir && hardDrop) {
          this.rings.push({ x: this.wick.x, y: this.wick.y, r: 5, color: "#d9c48a", life: 26 });
          if (!this.calm) this.shake = Math.max(this.shake, 1.5);
          this.pop("DROPPED", "#ffffff", this.wick.x, this.wick.y - 14);
        }
      } else {
        this.wick.air = Math.max(1, Math.round((this.wick.z - h) * 16));
      }
    } else {
      this.wick.z += (h - this.wick.z) * 0.35;
      if (Math.abs(this.wick.z - h) < 0.05) this.wick.z = h;
      this.wick.vz = 0;
      this.wick.air = 0;
      this.wick.gliding = false;
    }
    // Zone tracking: log each band the first time you drop into it.
    const zone = altZone(h);
    if (!this.visitedZones.has(zone)) {
      this.visitedZones.add(zone);
      this.events.push("zone");
      const label = zone === "ALPINE" ? "DOWN INTO THE ALPINE." : zone === "FOREST" ? "DOWN INTO THE FOREST." : "DOWN TO THE SHORE. THE SEA SMELLS CLOSE.";
      this.log(label);
      if (zone === "SHORE") this.addScore(50);
    }
    if (h < this.deepest) this.deepest = h;
    if (this.t % 15 === 0) {
      for (const id of Object.keys(LEAD_LABELS) as LeadId[]) {
        const d = this.placeOf(id);
        if (!this.known.has(id) && Math.hypot(this.wick.x - d.x, this.wick.y - d.y) < SIGHT_RANGE) this.learn(id);
      }
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.bob += 0.08;
      if (p.taken) continue;
      if (p.kind === "glass") {
        if (Math.hypot(this.wick.x - p.x, this.wick.y - p.y) <= 13 && this.wick.z >= this.island.heightAt(p.x, p.y) - 0.1) {
          p.taken = true;
          const tierBefore = Math.floor(this.glass / GLASS_PER_TIER);
          this.glass++;
          this.addScore(30);
          this.events.push("glass");
          this.rings.push({ x: p.x, y: p.y, r: 4, color: "#8ff0ff", life: 24 });
          if (Math.floor(this.glass / GLASS_PER_TIER) > tierBefore) {
            this.wick.glide = this.glideMax;
            const first = this.glass === GLASS_PER_TIER;
            this.banner(first ? "THE OILSKIN CAN CARRY YOU OFF CLIFFS" : `SEA GLASS ${this.glass}/${GLASS_COUNT} - THE OILSKIN GLIDES LONGER`, "#8ff0ff");
            this.log(`${this.glass} PIECES OF SEA GLASS. THE OILSKIN CATCHES MORE AIR.`);
          } else {
            this.pop(`SEA GLASS ${this.glass}/${GLASS_COUNT}`, "#8ff0ff", p.x, p.y - 10);
          }
        }
        continue;
      }
      if (p.kind !== "shard") continue;
      if (!(this.phase === "ebb" && this.causewayOpen)) continue;
      if (Math.hypot(this.wick.x - p.x, this.wick.y - p.y) <= 16) {
        p.taken = true;
        if (p.kind === "shard") {
          this.shards++;
          this.addScore(100);
          this.events.push("shard");
          this.pop("+ TIDE SHARD", "#a8f4e8", p.x, p.y - 10);
          this.log("POCKETED A TIDE SHARD.");
        }
      }
    }
  }

  /** Says why the Wick can't go that way, now and then. */
  private cliffHint(dx: number, dy: number): void {
    if (this.t < this.hintAt) return;
    const x = this.wick.x + dx * 12, y = this.wick.y + dy * 12;
    if (this.canStep(this.wick.x, this.wick.y, x, y)) return;
    const here = this.island.shelfAt(this.wick.x, this.wick.y);
    const edges = edgesAt(here, this.island.heightAt(this.wick.x, this.wick.y));
    const text = this.island.inSpur(x, y) ? "ROCK RIB - GO ROUND ITS END"
      : edges.lip < LIP_MARGIN + 10 ? (this.canLeap ? "HOP AND HOLD TO GLIDE OFF" : "TOO STEEP - FOLLOW THE PATH")
        : edges.foot < FOOT_MARGIN + 10 ? "THE WAY WINDS ROUND THE MOUNTAIN" : "";
    if (!text) return;
    this.hintAt = this.t + 150;
    this.pop(text, "#fff2a0", this.wick.x, this.wick.y - 14);
  }

  /** Swings the camera round to look down the path, never faster than the eye can follow. */
  private turnCamera(): void {
    const off = this.island.pathHeading(this.wick.x, this.wick.y) - this.heading;
    const d = ((((off + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    this.heading += clamp(d * 0.12, -0.05, 0.05);
  }

  private stepNpcs(): void {
    const f = Math.min(this.cycleTick / CYCLE_FRAMES, 1);
    for (let i = 0; i < this.npcs.length; i++) {
      const n = this.npcs[i];
      if (n.gone) continue;
      if (n.sayTimer > 0) n.sayTimer--;
      let tx = n.homeX, ty = n.homeY;
      if (n.id === "mira") {
        // Harbourmaster: the mill until the lock, the dock afterwards.
        if (this.lockedFired && !this.jammed) {
          tx = this.spotOf("miraDock").x;
          ty = this.spotOf("miraDock").y;
        } else {
          tx = this.spotOf("miraMill").x;
          ty = this.spotOf("miraMill").y;
        }
      } else if (n.id === "ios") {
        // The keeper waits at the summit until the argument is heard.
        if (!this.argueFired) {
          tx = LIGHTHOUSE_POS.x - 24;
          ty = LIGHTHOUSE_POS.y + 30;
        } else {
          tx = LIGHTHOUSE_POS.x + 18;
          ty = LIGHTHOUSE_POS.y + 22;
        }
      } else if (n.id === "june") {
        // The operator minds the summit relay until the argument, then her mast.
        if (!this.argueFired) {
          tx = JUNE_SUMMIT.x;
          ty = JUNE_SUMMIT.y;
        } else {
          tx = this.spotOf("juneMast").x;
          ty = this.spotOf("juneMast").y;
        }
      } else {
        // Piotr: at the dock until the ferry sails, then gone (or waiting if missed).
        if (this.ferryGone && !this.intercepted) {
          // Out to the end of the dock (a spot he can reach), and aboard once he's there.
          tx = this.spotOf("piotrAboard").x;
          ty = this.spotOf("piotrAboard").y;
          if (Math.hypot(n.x - tx, n.y - ty) < 6) {
            n.gone = true;
            continue;
          }
        } else if (f >= MOVE_F - 0.03 && f <= MOVE_F + 0.03 && this.npcs[this.culprit].id === "piotr") {
          tx = this.spotOf("piotrAboard").x;
          ty = this.spotOf("piotrAboard").y;
        } else {
          tx = this.spotOf("piotrDock").x;
          ty = this.spotOf("piotrDock").y;
        }
      }
      // Whoever the culprit is visits the dock around the move beat (covers the early, dock-triggered move too).
      // From a little before the scheduled move (or as soon as an early one is set) until the crate is moved.
      const driftWindow = !this.moveFired && (f >= MOVE_F - CULPRIT_LEAD || this.moveAt > 0);
      if (n.id === this.npcs[this.culprit].id && driftWindow) {
        tx = this.spotOf("culprit").x;
        ty = this.spotOf("culprit").y;
      }
      // Walk the trail: recompute the route when the stop changes or the
      // old route runs out, then follow it waypoint by waypoint.
      // Their way never changes, so they only plan again for a new stop, or if left short of it.
      if (Math.hypot(tx - n.gx, ty - n.gy) > 30 || (--n.repath <= 0 && !n.path.length && Math.hypot(tx - n.x, ty - n.y) > 6)) {
        n.path = this.findPath(n.x, n.y, tx, ty, true);
        n.repath = 300;
        n.gx = tx;
        n.gy = ty;
      }
      const wp = n.path[0];
      if (wp) {
        const vx = wp.x - n.x, vy = wp.y - n.y, d = Math.hypot(vx, vy);
        if (d < 3) n.path.shift();
        else {
          n.x += (vx / d) * NPC_SPEED;
          n.y += (vy / d) * NPC_SPEED;
          n.a = Math.atan2(vy, vx) + Math.PI / 2;
        }
      }
      void i;
    }
  }

  step(): void {
    this.t++;
    if (!this.calm) {
      if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.25);
      if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.5);
    } else {
      this.shake = 0;
      this.flash = 0;
    }
    if (this.bannerTimer > 0) this.bannerTimer--;
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.y -= 0.18;
      if (--p.life <= 0) this.pops.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += 1.6;
      if (--r.life <= 0) this.rings.splice(i, 1);
    }
    if (this.state === "title") {
      this.stepNpcs();
      return;
    }
    if (!this.reading) {
      this.advanceClock(1);
      this.stepWarden();
      this.turnCamera();
      this.walked = Math.max(this.walked, Math.min(TURNS, this.island.shelfAt(this.wick.x, this.wick.y).phi / TAU));
      this.stepNpcs();
    }
    this.nearby = this.findNearby();
  }
}
