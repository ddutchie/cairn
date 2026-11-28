/**
 * Astro Miner — pure-TypeScript simulation engine.
 *
 * Maps Cairn workspace projects, tasks, overdue tasks, and notes onto a 3D
 * orbital mining belt with warp trade routes, fixable ship subsystems, pirate
 * raider drones, and an RPG Orbital Comms portrait dialogue system.
 */

import { DEMO_ARCADE_PROJECTS, type ArcadeNote, type ArcadeProject } from "../pixel/arcade-data";
import { fontSafe, wrap } from "../pixel/font";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { DragStick, KeyAxes, fnv1a, seedFromProjects } from "../pixel/sim-kit";
import { mulberry32 } from "../pixel/terrain";
import { inRect, type Rect } from "../pixel/ui";
import {
  CRYSTAL_ORDER,
  CRYSTAL_TIERS,
  SPEAKERS,
  tierForPriority,
  type CommsSpeaker,
  type CrystalTier,
} from "./models";

export type AstroState = "title" | "play" | "warp" | "over";
export type PlanetKind = "terran" | "barren" | "gas-giant" | "ice";
export type SubsystemKey = "thrusters" | "laser" | "warp";
export type UpgradeKey = "laser" | "thrusters" | "magnet";
export type StationTab = "market" | "upgrades";

export interface UpgradeSpec {
  key: UpgradeKey;
  label: string;
  desc: string;
  costs: readonly [number, number, number];
}

export const UPGRADE_ORDER: readonly UpgradeKey[] = ["laser", "thrusters", "magnet"];

export const UPGRADE_SPECS: Record<UpgradeKey, UpgradeSpec> = {
  laser: { key: "laser", label: "MINING LASER", desc: "+35% BEAM +10 RNG", costs: [150, 320, 560] },
  thrusters: { key: "thrusters", label: "ION THRUSTERS", desc: "+18% SPEED", costs: [140, 300, 520] },
  magnet: { key: "magnet", label: "TRACTOR MAGNET", desc: "+PULL +12% VALUE", costs: [120, 260, 480] },
};

export const PLANET_ECONOMY: Record<PlanetKind, { demand: CrystalTier; surplus: CrystalTier }> = {
  barren: { demand: "emerald", surplus: "ruby" },
  terran: { demand: "amethyst", surplus: "emerald" },
  "gas-giant": { demand: "sapphire", surplus: "gold" },
  ice: { demand: "ruby", surplus: "sapphire" },
};

export const BELT_R = 320;
export const MINE_RANGE = 78;
export const BEACON_DOCK_R = 58;
export const PULSE_MAX_CD = 210;
export const PULSE_RADIUS = 115;
export const WARP_DURATION = 114;
/** Half-angle (rad, ~40°) of the forward mining/combat cone, and frames a target must be held to lock. */
export const CONE_HALF = 0.7;
export const LOCK_FRAMES = 18;
/** Frames after arriving in a system before the beam can lock, so you can get your bearings. */
export const ARRIVAL_GRACE = 150;
/** Radar range (world units) normally, and how long a PULSE scan reveals the whole belt. */
export const RADAR_RANGE = 170;
export const SCAN_FRAMES = 420;

export interface StarSystem {
  index: number;
  projectId: string;
  name: string;
  accent: string;
  planetKind: PlanetKind;
  planetBody: readonly [number, number, number];
  planetBand: readonly [number, number, number];
  hasRing: boolean;
  skyTop: readonly [number, number, number];
  skyHor: readonly [number, number, number];
  starColor: string;
  mapX: number;
  mapY: number;
  tradeRoutes: number[];
  demandTier: CrystalTier;
  surplusTier: CrystalTier;
  marketStock: Record<CrystalTier, number>;
  tasks: ArcadeProject["tasks"];
  notes: ArcadeNote[];
  clearedCount: number;
  clearedSystem: boolean;
}

export interface Asteroid {
  id: number;
  x: number;
  y: number;
  z: number;
  orbitR: number;
  orbitAngle: number;
  orbitSpeed: number;
  radius: number;
  variant: number;
  tier: CrystalTier;
  hp: number;
  maxHp: number;
  yaw: number;
  spin: number;
  bobPhase: number;
  hitFlash: number;
  taskTitle?: string;
  taskId?: string;
}

export interface CrystalShard {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  tier: CrystalTier;
  value: number;
  warpBoost: number;
  yaw: number;
  life: number;
  taskTitle?: string;
}

export interface PirateDrone {
  id: number;
  title: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  heading: number;
  hp: number;
  maxHp: number;
  orbitDir: number;
  lockDelay: number;
  telegraphT: number;
  fireCd: number;
  hitFlash: number;
}

export interface LaserBolt {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  life: number;
}

export interface SubsystemState {
  key: SubsystemKey;
  label: string;
  hp: number;
  maxHp: number;
  damaged: boolean;
}

export interface CommsState {
  speaker: CommsSpeaker;
  name: string;
  role: string;
  accent: string;
  rawText: string;
  pages: string[][];
  page: number;
  revealedChars: number;
  holdT: number;
  maxHold: number;
  /** Pre-wrapped charsPerLine used to detect resize re-wrapping. */
  wrapCols: number;
}

export interface ShipState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  heading: number;
  roll: number;
  pitch: number;
  hull: number;
  maxHull: number;
  invuln: number;
  pulseCd: number;
  magnetBoostT: number;
  miningTargetKind: "asteroid" | "drone" | null;
  miningTargetId: number | null;
  miningX: number;
  miningY: number;
  miningZ: number;
  /** Forward-cone lock-on: the candidate target and frames held on it (beam fires at LOCK_FRAMES). */
  lockKind: "asteroid" | "drone" | null;
  lockId: number | null;
  lockT: number;
  thrusting: boolean;
}

export interface VfxCue {
  kind: "crack" | "shard" | "pulse" | "hit" | "drone-kill" | "laser-spark" | "repair";
  x: number;
  y: number;
  z: number;
  rgb: readonly [number, number, number];
}

export interface Floater {
  x: number;
  y: number;
  z: number;
  text: string;
  col: string;
  age: number;
  life: number;
}

export interface AstroSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  projects?: readonly ArcadeProject[];
}

const PLANET_PALETTES: Record<PlanetKind, { body: readonly [number, number, number]; band: readonly [number, number, number]; ring: boolean }> = {
  terran: { body: [56, 128, 198], band: [76, 178, 118], ring: false },
  barren: { body: [168, 112, 82], band: [216, 162, 118], ring: false },
  "gas-giant": { body: [204, 146, 94], band: [242, 206, 152], ring: true },
  ice: { body: [122, 194, 232], band: [206, 238, 255], ring: true },
};

const SKY_PALETTES: readonly [readonly [number, number, number], readonly [number, number, number]][] = [
  [[6, 10, 26], [16, 28, 62]],
  [[14, 8, 28], [34, 20, 66]],
  [[6, 18, 28], [14, 42, 60]],
  [[18, 10, 18], [46, 24, 42]],
];

const PLANET_KINDS: readonly PlanetKind[] = ["terran", "gas-giant", "ice", "barren"];

export class AstroMinerSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  readonly seed: number;

  state: AstroState = "title";
  stateT = 0;
  t = 0;
  calm = false;
  best: number;
  score = 0;
  credits = 0;
  sectorLoop = 1;
  warpCharge = 0;
  warpTarget = 0;
  warpT = 0;
  warpTradeRoute = false;
  warpSwapped = false;
  warpOriginX = 0;
  warpOriginY = 0;
  /** Completed warps this run; drives difficulty. */
  jumps = 0;
  /** Frames left on the arrival grace (beam locked out, drones holding fire). */
  arrivalGrace = 0;
  /** Frames left on a PULSE scan (radar shows the whole belt, markers on every asteroid). */
  scanT = 0;

  readonly events: string[] = [];
  readonly cleared: string[] = [];
  readonly clearedSet = new Set<string>();
  readonly vfxCues: VfxCue[] = [];
  readonly floaters: Floater[] = [];

  systems: StarSystem[] = [];
  curSystemIdx = 0;

  ship: ShipState;
  systemsStatus!: Record<SubsystemKey, SubsystemState>;
  upgrades!: Record<UpgradeKey, number>;
  cargo!: Record<CrystalTier, number>;

  asteroids: Asteroid[] = [];
  shards: CrystalShard[] = [];
  drones: PirateDrone[] = [];
  bolts: LaserBolt[] = [];
  pulseWave: { x: number; y: number; r: number; maxR: number; age: number; maxAge: number } | null = null;
  beaconDocked = false;

  comms: CommsState | null = null;
  private commsQueue: { speaker: CommsSpeaker; text: string }[] = [];
  private raiderTauntedInSector = false;
  private beaconGreetedInSector = false;
  private warpReadyHailedInSector = false;
  private respawnClock = 0;
  private nextEntityId = 1;
  private hitDamageOrder = 0;
  private rand: () => number;

  showMap = false;
  showShip = false;
  showStation = false;
  stationTab: StationTab = "market";

  private readonly projects: readonly ArcadeProject[];
  private readonly stick = new DragStick(6);
  private readonly keys = new KeyAxes();

  constructor(opts: AstroSpec) {
    this.W = opts.width;
    this.H = opts.height;
    this.hud = opts.hud ?? NO_HUD;
    this.inputMode = opts.inputMode ?? "touch";
    this.best = opts.best ?? 0;
    this.projects = opts.projects && opts.projects.length > 0 ? opts.projects : DEMO_ARCADE_PROJECTS;
    this.seed = seedFromProjects(this.projects);
    this.rand = mulberry32(this.seed);
    this.ship = this.makeShip();
    this.resetRunState(false);
    this.loadSystem(0, false);
  }

  get currentSystem(): StarSystem {
    return this.systems[this.curSystemIdx]!;
  }

  get cargoCount(): number {
    let n = 0;
    for (const k of CRYSTAL_ORDER) n += this.cargo[k];
    return n;
  }

  get cargoValue(): number {
    let v = 0;
    for (const k of CRYSTAL_ORDER) v += this.cargo[k] * CRYSTAL_TIERS[k].value;
    return v;
  }

  sellPrice(tier: CrystalTier, sys = this.currentSystem): number {
    const mult = tier === sys.demandTier ? 1.6 : tier === sys.surplusTier ? 0.85 : 1.0;
    const bonus = 1 + (this.upgrades.magnet - 1) * 0.12;
    return Math.max(1, Math.round(CRYSTAL_TIERS[tier].value * mult * bonus));
  }

  buyPrice(tier: CrystalTier, sys = this.currentSystem): number {
    const mult = tier === sys.surplusTier ? 0.78 : tier === sys.demandTier ? 1.45 : 1.15;
    return Math.max(1, Math.round(CRYSTAL_TIERS[tier].value * mult));
  }

  stationCargoValue(sys = this.currentSystem): number {
    let v = 0;
    for (const k of CRYSTAL_ORDER) v += this.cargo[k] * this.sellPrice(k, sys);
    return v;
  }

  upgradeCost(key: UpgradeKey): number | null {
    const lv = this.upgrades[key];
    if (lv >= 4) return null;
    return UPGRADE_SPECS[key].costs[lv - 1] ?? null;
  }

  get damagedSystems(): SubsystemState[] {
    return (["laser", "thrusters", "warp"] as const)
      .map((k) => this.systemsStatus[k])
      .filter((s) => s.damaged);
  }

  get warpReady(): boolean {
    return this.warpCharge >= 100 && !this.systemsStatus.warp.damaged && this.systems.length > 1;
  }

  private makeShip(): ShipState {
    return {
      x: 0,
      y: -52,
      z: 0,
      vx: 0,
      vy: 0,
      heading: Math.PI / 2,
      roll: 0,
      pitch: 0,
      hull: 5,
      maxHull: 5,
      invuln: 0,
      pulseCd: 0,
      magnetBoostT: 0,
      miningTargetKind: null,
      miningTargetId: null,
      miningX: 0,
      miningY: 0,
      miningZ: 0,
      lockKind: null,
      lockId: null,
      lockT: 0,
      thrusting: false,
    };
  }

  private resetRunState(clearEvents = true): void {
    this.rand = mulberry32(this.seed);
    this.score = 0;
    this.credits = 0;
    this.sectorLoop = 1;
    this.jumps = 0;
    this.scanT = 0;
    this.warpCharge = 0;
    this.warpT = 0;
    this.showMap = false;
    this.showShip = false;
    this.showStation = false;
    this.stationTab = "market";
    this.comms = null;
    this.commsQueue.length = 0;
    this.cleared.length = 0;
    this.clearedSet.clear();
    this.floaters.length = 0;
    this.vfxCues.length = 0;
    if (clearEvents) this.events.length = 0;

    this.cargo = { carbon: 0, emerald: 0, sapphire: 0, ruby: 0, amethyst: 0, gold: 0 };
    this.upgrades = { laser: 1, thrusters: 1, magnet: 1 };
    this.systemsStatus = {
      thrusters: { key: "thrusters", label: "THRUSTERS", hp: 2, maxHp: 2, damaged: false },
      laser: { key: "laser", label: "LASER", hp: 2, maxHp: 2, damaged: false },
      warp: { key: "warp", label: "WARP CORE", hp: 2, maxHp: 2, damaged: false },
    };
    this.ship = this.makeShip();
    this.systems = this.buildGalaxy(this.projects);
    this.curSystemIdx = 0;
    this.warpTarget = this.systems.length > 1 ? 1 : 0;
  }

  private buildGalaxy(projects: readonly ArcadeProject[]): StarSystem[] {
    const n = projects.length;
    const noteToSys = new Map<string, number>();
    projects.forEach((p, idx) => {
      for (const note of p.notes) noteToSys.set(note.id, idx);
    });

    const routeSets = Array.from({ length: n }, () => new Set<number>());
    projects.forEach((p, idx) => {
      for (const note of p.notes) {
        for (const targetId of note.links) {
          const targetIdx = noteToSys.get(targetId);
          if (targetIdx !== undefined && targetIdx !== idx) {
            routeSets[idx]!.add(targetIdx);
            routeSets[targetIdx]!.add(idx);
          }
        }
      }
    });

    const systems: StarSystem[] = projects.map((p, idx) => {
      const h = fnv1a(`${p.id}:${p.name}:${this.seed}`);
      const pKind = PLANET_KINDS[(h + idx) % PLANET_KINDS.length]!;
      const pal = PLANET_PALETTES[pKind];
      const sky = SKY_PALETTES[(idx + (h >>> 3)) % SKY_PALETTES.length]!;
      const ang = (idx / Math.max(1, n)) * Math.PI * 2 - Math.PI * 0.65;
      const radX = n <= 2 ? 0.25 : 0.31;
      const radY = n <= 2 ? 0.14 : 0.28;
      const jx = (((h >>> 5) % 100) / 100 - 0.5) * 0.06;
      const jy = (((h >>> 12) % 100) / 100 - 0.5) * 0.05;
      if (n > 1 && routeSets[idx]!.size === 0) {
        const next = (idx + 1) % n;
        routeSets[idx]!.add(next);
        routeSets[next]!.add(idx);
      }
      const eco = PLANET_ECONOMY[pKind];
      const marketStock: Record<CrystalTier, number> = {
        carbon: 8,
        emerald: eco.surplus === "emerald" ? 5 : 3,
        sapphire: eco.surplus === "sapphire" ? 5 : 3,
        ruby: eco.surplus === "ruby" ? 5 : 2,
        amethyst: 2,
        gold: eco.surplus === "gold" ? 4 : 2,
      };
      return {
        index: idx,
        projectId: p.id,
        name: fontSafe(p.name) || `SECTOR ${idx + 1}`,
        accent: p.accent,
        planetKind: pKind,
        planetBody: pal.body,
        planetBand: pal.band,
        hasRing: pal.ring,
        skyTop: sky[0],
        skyHor: sky[1],
        starColor: CRYSTAL_TIERS[CRYSTAL_ORDER[(idx + 1) % CRYSTAL_ORDER.length]].color,
        mapX: clamp(0.5 + Math.cos(ang) * radX + jx, 0.16, 0.84),
        mapY: clamp(0.5 + Math.sin(ang) * radY + jy, 0.2, 0.8),
        tradeRoutes: [...routeSets[idx]!].sort((a, b) => a - b),
        demandTier: eco.demand,
        surplusTier: eco.surplus,
        marketStock,
        tasks: p.tasks,
        notes: p.notes,
        clearedCount: 0,
        clearedSystem: false,
      };
    });

    return systems;
  }

  private loadSystem(sysIdx: number, announce = true): void {
    this.curSystemIdx = ((sysIdx % this.systems.length) + this.systems.length) % this.systems.length;
    const sys = this.currentSystem;
    const r = mulberry32(fnv1a(`${sys.projectId}:${this.sectorLoop}:${this.seed}`));
    this.warpCharge = 0;
    this.warpTarget = sys.tradeRoutes[0] ?? (this.systems.length > 1 ? (this.curSystemIdx + 1) % this.systems.length : 0);
    this.showStation = false;
    this.raiderTauntedInSector = false;
    this.beaconGreetedInSector = false;
    this.warpReadyHailedInSector = false;
    this.respawnClock = 0;

    this.ship.x = 0;
    this.ship.y = -52;
    this.ship.z = 0;
    this.ship.vx = 0;
    this.ship.vy = 0;
    this.ship.heading = Math.PI / 2;
    this.ship.roll = 0;
    this.ship.pitch = 0;
    this.ship.miningTargetKind = null;
    this.ship.miningTargetId = null;

    this.asteroids = [];
    this.shards = [];
    this.drones = [];
    this.bolts = [];
    this.pulseWave = null;
    this.arrivalGrace = ARRIVAL_GRACE;
    this.scanT = 0;
    this.ship.lockKind = null;
    this.ship.lockId = null;
    this.ship.lockT = 0;

    const openTasks = sys.tasks.filter((t) => !t.overdue);
    const overdueTasks = sys.tasks.filter((t) => t.overdue);
    const desiredRocks = Math.max(24, Math.min(32, openTasks.length * 2 + 16));
    const placed: { x: number; y: number; r: number }[] = [];

    for (let i = 0; i < desiredRocks; i++) {
      let tier: CrystalTier = CRYSTAL_ORDER[(i + sys.index) % 4]!;
      let taskTitle: string | undefined;
      let taskId: string | undefined;
      if (i < openTasks.length) {
        const task = openTasks[i]!;
        tier = tierForPriority(task.priority);
        taskTitle = fontSafe(task.title) || "CONTRACT ORE";
        taskId = task.id;
      } else if (i === openTasks.length || i === openTasks.length + 1 || i % 11 === 0) {
        tier = "gold";
      }

      // Place nearest contract rock close enough to engage right away
      const baseRing = i === 0 ? 96 : 86 + ((i * 173) % 210);
      let ax = 0;
      let ay = 0;
      let angle = i === 0 ? Math.PI * 0.48 : r() * Math.PI * 2;
      let orbR = baseRing;
      for (let attempt = 0; attempt < 28; attempt++) {
        ax = Math.cos(angle) * orbR;
        ay = Math.sin(angle) * orbR;
        if (Math.hypot(ax - this.ship.x, ay - this.ship.y) > 90 && !placed.some((p) => Math.hypot(p.x - ax, p.y - ay) < 34)) {
          break;
        }
        angle += 0.49;
        orbR = Math.min(BELT_R - 24, orbR + 11);
      }
      placed.push({ x: ax, y: ay, r: 15 });
      const radius = tier === "gold" ? 15 : tier === "amethyst" || tier === "ruby" ? 14.5 : 11.5 + (i % 3) * 1.2;
      const maxHp = (tier === "amethyst" ? 3.8 : tier === "ruby" ? 3.3 : tier === "gold" ? 3.4 : tier === "sapphire" ? 2.7 : 2.1) * (1 + 0.1 * this.jumps);
      this.asteroids.push({
        id: this.nextEntityId++,
        x: ax,
        y: ay,
        z: (r() - 0.5) * 10,
        orbitR: Math.hypot(ax, ay),
        orbitAngle: Math.atan2(ay, ax),
        orbitSpeed: (0.00045 + r() * 0.00055) * (r() < 0.5 ? 1 : -1),
        radius,
        variant: (i + Math.floor(r() * 4)) % 4,
        tier,
        hp: maxHp,
        maxHp,
        yaw: r() * Math.PI * 2,
        spin: (r() - 0.5) * 0.018,
        bobPhase: r() * Math.PI * 2,
        hitFlash: 0,
        taskTitle,
        taskId,
      });
    }

    const droneTargets = overdueTasks.length > 0
      ? overdueTasks.slice(0, 4)
      : [{ title: `BELT PATROL ${this.sectorLoop}`, overdue: true, priority: "medium" as const, dueMin: -60 }];
    const droneCount = Math.min(6, droneTargets.length + 1 + Math.floor(this.jumps / 2) + (this.sectorLoop > 1 ? 1 : 0));
    for (let i = 0; i < droneCount; i++) {
      const ang = (i / Math.max(1, droneCount)) * Math.PI * 2 + 0.9;
      const dist = 165 + i * 38;
      const task = droneTargets[i % droneTargets.length]!;
      const maxHp = 2 + Math.floor(this.jumps / 2) + Math.min(2, this.sectorLoop - 1);
      this.drones.push({
        id: this.nextEntityId++,
        title: fontSafe(task.title) || "PIRATE RAIDER",
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 3,
        vx: 0,
        vy: 0,
        heading: ang + Math.PI / 2,
        hp: maxHp,
        maxHp,
        orbitDir: i % 2 === 0 ? 1 : -1,
        lockDelay: ARRIVAL_GRACE + 120 + i * 40,
        telegraphT: 0,
        fireCd: 45,
        hitFlash: 0,
      });
    }

    if (announce) this.announceSystemArrival();
  }

  private announceSystemArrival(): void {
    const sys = this.currentSystem;
    const note = sys.notes[0];
    const nextRoute = this.systems[this.warpTarget]?.name ?? "NEXT SECTOR";
    const noteBit = note ? ` DISPATCH NOTE: ${fontSafe(note.title)}.` : "";
    this.queueComms(
      "nova",
      `ARRIVED AT ${sys.name} BELT.${noteBit} MINE CRYSTAL VEINS TO CHARGE WARP FOR ${nextRoute}!`,
      true,
    );
  }

  // -------------------------------------------------------------------------
  // Orbital Comms Dialogue Queue & Wrapping
  // -------------------------------------------------------------------------

  private commsWrapCols(): number {
    const r = this.commsBoxRect();
    const portraitSize = r.w < 230 ? 32 : 36;
    const textW = Math.max(48, r.w - portraitSize - 18);
    return Math.max(14, Math.floor((textW + 1) / 4));
  }

  private paginateComms(rawText: string, cols: number): string[][] {
    const clean = fontSafe(rawText);
    const lines = wrap(clean, cols);
    if (lines.length === 0) return [[""]];
    const pages: string[][] = [];
    for (let i = 0; i < lines.length; i += 3) {
      pages.push(lines.slice(i, i + 3));
    }
    return pages;
  }

  private openCommsNow(speaker: CommsSpeaker, text: string): void {
    const meta = SPEAKERS[speaker];
    const cols = this.commsWrapCols();
    const pages = this.paginateComms(text, cols);
    const curLen = pages[0]!.join(" ").length;
    this.comms = {
      speaker,
      name: meta.name,
      role: meta.role,
      accent: meta.accent,
      rawText: fontSafe(text),
      pages,
      page: 0,
      revealedChars: this.calm ? curLen : 0,
      holdT: 0,
      maxHold: 230,
      wrapCols: cols,
    };
    this.events.push("comms");
  }

  queueComms(speaker: CommsSpeaker, text: string, replace = false): void {
    const safe = fontSafe(text);
    if (!safe) return;
    if (replace) {
      this.commsQueue.length = 0;
      this.openCommsNow(speaker, safe);
      return;
    }
    if (!this.comms) {
      this.openCommsNow(speaker, safe);
      return;
    }
    // Avoid queueing exact duplicates back-to-back
    if (this.comms.rawText === safe || this.commsQueue.some((q) => q.text === safe)) return;
    if (this.commsQueue.length < 4) {
      this.commsQueue.push({ speaker, text: safe });
    }
  }

  /** Advance active comms (complete typing -> next page -> next queued or close). Returns true if consumed. */
  advanceComms(): boolean {
    const c = this.comms;
    if (!c) return false;
    const pageChars = c.pages[c.page]!.join("\n").length;
    if (c.revealedChars < pageChars) {
      c.revealedChars = pageChars;
      return true;
    }
    if (c.page + 1 < c.pages.length) {
      c.page++;
      const nextLen = c.pages[c.page]!.join("\n").length;
      c.revealedChars = this.calm ? nextLen : 0;
      c.holdT = 0;
      this.events.push("page");
      return true;
    }
    const next = this.commsQueue.shift();
    if (next) {
      this.openCommsNow(next.speaker, next.text);
    } else {
      this.comms = null;
    }
    this.events.push("page");
    return true;
  }

  private stepComms(): void {
    const c = this.comms;
    if (!c) return;
    const cols = this.commsWrapCols();
    if (cols !== c.wrapCols) {
      c.wrapCols = cols;
      c.pages = this.paginateComms(c.rawText, cols);
      if (c.page >= c.pages.length) c.page = c.pages.length - 1;
    }
    const pageChars = c.pages[c.page]!.join("\n").length;
    if (c.revealedChars < pageChars) {
      c.revealedChars = this.calm ? pageChars : Math.min(pageChars, c.revealedChars + 1);
    } else {
      c.holdT++;
      if (c.holdT >= c.maxHold) {
        if (c.page + 1 < c.pages.length) {
          c.page++;
          c.revealedChars = this.calm ? c.pages[c.page]!.join("\n").length : 0;
          c.holdT = 0;
        } else {
          const next = this.commsQueue.shift();
          if (next) this.openCommsNow(next.speaker, next.text);
          else this.comms = null;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // HUD & Interactive Geometry (shared with renderer)
  // -------------------------------------------------------------------------

  mapPillRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = 24;
    return { x: f.top.rx - w, y: f.top.y, w, h: 14 };
  }

  shipPillRect(): Rect {
    const m = this.mapPillRect();
    const w = 28;
    return { x: m.x - w - 4, y: m.y, w, h: 14 };
  }

  commsBoxRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const lx = Math.max(f.content.lx, f.bottom.lx);
    const rx = Math.min(f.content.rx, f.bottom.rx);
    const w = Math.min(340, Math.max(150, rx - lx));
    const x = Math.round((lx + rx - w) / 2);
    const h = w < 230 ? 44 : 46;
    return { x, y: f.bottom.y - h - 2, w, h };
  }

  pulseBtnRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const r = this.W < 250 ? 30 : 34;
    const rx = Math.min(f.content.rx, f.bottom.rx) - 2;
    const baseY = f.bottom.y - r - 2;
    const y = this.comms ? Math.min(baseY, this.commsBoxRect().y - r - 4) : baseY;
    return { x: rx - r, y, w: r, h: r };
  }

  /** Dome radar, bottom centre: bounding box of the dome (width = 2r). Never overlaps the buttons or comms box. */
  radarRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const r = this.W < 250 ? 30 : 34;
    const cx = Math.round((Math.max(f.content.lx, f.bottom.lx) + Math.min(f.content.rx, f.bottom.rx)) / 2);
    const h = Math.round(r * 0.58 * 2 + r * 0.5);
    const bottom = this.comms ? this.commsBoxRect().y - 3 : f.bottom.y - 2;
    return { x: cx - r, y: bottom - h, w: r * 2, h };
  }

  /** Width left for the left-side button stack, between the safe left edge and the radar. */
  private leftStackWidth(lx: number): number {
    return Math.max(70, Math.min(152, this.radarRect().x - 4 - lx));
  }

  ctaBtnRect(): Rect | null {
    if (this.state !== "play" || this.showMap || this.showShip || this.showStation) return null;
    const f = hudFrame(this.hud, this.W, this.H);
    const lx = Math.max(f.content.lx, f.bottom.lx) + 2;
    const baseY = this.comms ? this.commsBoxRect().y - 28 : f.bottom.y - 22;
    return { x: lx, y: baseY, w: this.leftStackWidth(lx), h: 20 };
  }

  stationBtnRect(): Rect | null {
    if (this.state !== "play" || !this.beaconDocked || this.showMap || this.showShip || this.showStation) {
      return null;
    }
    const f = hudFrame(this.hud, this.W, this.H);
    const lx = Math.max(f.content.lx, f.bottom.lx) + 2;
    const hasCta = this.ctaInfo() !== null;
    const baseBot = this.comms ? this.commsBoxRect().y - 28 : f.bottom.y - 22;
    const y = hasCta ? baseBot - 24 : baseBot;
    return { x: lx, y, w: this.leftStackWidth(lx), h: 20 };
  }

  ctaInfo(): { kind: "repair" | "warp"; label: string; subLabel: string | null; key?: SubsystemKey } | null {
    const damaged = this.damagedSystems;
    if (this.warpReady) {
      const targetName = this.systems[this.warpTarget]?.name ?? "SECTOR";
      return { kind: "warp", label: "WARP JUMP", subLabel: targetName };
    }
    if (damaged.length > 0) {
      const target = damaged[0]!;
      const canRepair = this.beaconDocked || this.cargo.carbon >= 2 || this.credits >= 25;
      return {
        kind: "repair",
        key: target.key,
        label: `FIX ${target.label}`,
        subLabel: this.beaconDocked ? "FREE AT BEACON" : canRepair ? "2 CARBON / 25CR" : "NEED 2 CARBON",
      };
    }
    return null;
  }

  overlayPanelRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const lx = f.content.lx + 4;
    const rx = f.content.rx - 4;
    const top = f.top.y + 18;
    const bot = f.bottom.y - 6;
    const w = Math.min(340, rx - lx);
    const h = Math.min(248, bot - top);
    return { x: Math.round((lx + rx - w) / 2), y: Math.round((top + bot - h) / 2), w, h };
  }

  overlayCloseRect(): Rect {
    const p = this.overlayPanelRect();
    return { x: p.x + p.w - 30, y: p.y + 5, w: 24, h: 13 };
  }

  mapNodeRect(idx: number): Rect {
    const p = this.overlayPanelRect();
    const sys = this.systems[idx]!;
    const areaX = p.x + 12;
    const areaY = p.y + 24;
    const areaW = p.w - 24;
    const areaH = p.h - 62;
    const nx = Math.round(areaX + sys.mapX * areaW);
    const ny = Math.round(areaY + sys.mapY * areaH);
    return { x: nx - 12, y: ny - 12, w: 24, h: 24 };
  }

  mapWarpBtnRect(): Rect {
    const p = this.overlayPanelRect();
    return { x: p.x + Math.round((p.w - 116) / 2), y: p.y + p.h - 24, w: 116, h: 18 };
  }

  shipRepairRect(rowIdx: number): Rect {
    const p = this.overlayPanelRect();
    const ry = p.y + 38 + rowIdx * 24;
    return { x: p.x + p.w - 58, y: ry, w: 50, h: 16 };
  }

  stationTabRect(tab: StationTab): Rect {
    const p = this.overlayPanelRect();
    const w = Math.floor((p.w - 22) / 2);
    return { x: p.x + 8 + (tab === "upgrades" ? w + 6 : 0), y: p.y + 27, w, h: 15 };
  }

  stationMarketRowRect(idx: number): Rect {
    const p = this.overlayPanelRect();
    const rowH = Math.min(24, Math.floor((p.h - 90) / 6));
    return { x: p.x + 8, y: p.y + 56 + idx * rowH, w: p.w - 16, h: rowH - 2 };
  }

  stationBuyRect(idx: number): Rect {
    const r = this.stationMarketRowRect(idx);
    const bw = r.w < 205 ? 40 : 48;
    const sw = bw;
    return { x: r.x + r.w - bw - sw - 5, y: r.y + 1, w: bw, h: r.h - 2 };
  }

  stationSellRect(idx: number): Rect {
    const r = this.stationMarketRowRect(idx);
    const sw = r.w < 205 ? 40 : 48;
    return { x: r.x + r.w - sw - 2, y: r.y + 1, w: sw, h: r.h - 2 };
  }

  stationSellAllRect(): Rect {
    const p = this.overlayPanelRect();
    return { x: p.x + 12, y: p.y + p.h - 24, w: p.w - 24, h: 18 };
  }

  stationUpgradeRowRect(idx: number): Rect {
    const p = this.overlayPanelRect();
    const rowH = Math.min(34, Math.floor((p.h - 58) / 5));
    return { x: p.x + 8, y: p.y + 47 + idx * rowH, w: p.w - 16, h: rowH - 3 };
  }

  stationUpgradeBtnRect(idx: number): Rect {
    const r = this.stationUpgradeRowRect(idx);
    const bw = r.w < 210 ? 52 : 62;
    return { x: r.x + r.w - bw - 3, y: r.y + Math.max(2, Math.floor((r.h - 18) / 2)), w: bw, h: Math.min(18, r.h - 4) };
  }

  titleBtnRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(148, f.content.rx - f.content.lx - 16);
    const h = 24;
    return { x: Math.round(f.content.cx - w / 2), y: Math.min(f.bottom.y - h - 10, Math.round(this.H * 0.72)), w, h };
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  private spawnFloater(x: number, y: number, z: number, text: string, col: string): void {
    if (this.floaters.length >= 10) this.floaters.shift();
    this.floaters.push({ x, y, z, text: fontSafe(text), col, age: 0, life: 42 });
  }

  private addScore(points: number): void {
    this.score += points;
    if (this.score > this.best) this.best = this.score;
  }

  triggerPulse(): boolean {
    if (this.state !== "play" || this.ship.pulseCd > 0) return false;
    this.ship.pulseCd = PULSE_MAX_CD;
    this.ship.magnetBoostT = 95;
    this.scanT = SCAN_FRAMES;
    this.pulseWave = { x: this.ship.x, y: this.ship.y, r: 10, maxR: PULSE_RADIUS, age: 0, maxAge: 20 };
    this.vfxCues.push({ kind: "pulse", x: this.ship.x, y: this.ship.y, z: 3, rgb: [92, 238, 255] });
    this.events.push("pulse");
    this.events.push("scan");

    for (const a of [...this.asteroids]) {
      if (Math.hypot(a.x - this.ship.x, a.y - this.ship.y) <= 60 + a.radius) {
        this.damageAsteroid(a, 0.5);
      }
    }
    for (const d of this.drones) {
      if (Math.hypot(d.x - this.ship.x, d.y - this.ship.y) <= PULSE_RADIUS + 12) {
        this.damageDrone(d, 2);
      }
    }
    // Clear enemy bolts inside pulse blast
    this.bolts = this.bolts.filter((b) => Math.hypot(b.x - this.ship.x, b.y - this.ship.y) > PULSE_RADIUS);
    return true;
  }

  sellCargo(tradeRouteBonus = false): number {
    const val = this.stationCargoValue();
    if (val <= 0) return 0;
    const payout = tradeRouteBonus ? Math.round(val * 1.35) : val;
    for (const k of CRYSTAL_ORDER) this.cargo[k] = 0;
    this.credits += payout;
    this.addScore(payout);
    this.spawnFloater(this.ship.x, this.ship.y, 14, `+${payout} CR`, "#ffd84d");
    this.events.push("deliver");
    return payout;
  }

  openStation(): boolean {
    if (this.state !== "play" || !this.beaconDocked) return false;
    this.showStation = true;
    this.showMap = false;
    this.showShip = false;
    this.comms = null;
    this.events.push("dock");
    return true;
  }

  buyCrystal(tier: CrystalTier): boolean {
    if (!this.beaconDocked) return false;
    const sys = this.currentSystem;
    if (sys.marketStock[tier] <= 0) return false;
    const cost = this.buyPrice(tier, sys);
    if (this.credits < cost) return false;
    this.credits -= cost;
    sys.marketStock[tier]--;
    this.cargo[tier]++;
    this.events.push("pickup");
    return true;
  }

  sellCrystal(tier: CrystalTier): number {
    if (!this.beaconDocked || this.cargo[tier] <= 0) return 0;
    const sys = this.currentSystem;
    const payout = this.sellPrice(tier, sys);
    this.cargo[tier]--;
    sys.marketStock[tier]++;
    this.credits += payout;
    this.addScore(payout);
    this.events.push("deliver");
    return payout;
  }

  sellAllAtStation(): number {
    if (!this.beaconDocked) return 0;
    const sys = this.currentSystem;
    let total = 0;
    for (const k of CRYSTAL_ORDER) {
      const count = this.cargo[k];
      if (count > 0) {
        total += count * this.sellPrice(k, sys);
        sys.marketStock[k] += count;
        this.cargo[k] = 0;
      }
    }
    if (total <= 0) return 0;
    this.credits += total;
    this.addScore(total);
    this.spawnFloater(this.ship.x, this.ship.y, 14, `+${total} CR`, "#ffd84d");
    this.events.push("deliver");
    return total;
  }

  buyUpgrade(key: UpgradeKey): boolean {
    const cost = this.upgradeCost(key);
    if (cost === null || this.credits < cost) return false;
    this.credits -= cost;
    this.upgrades[key]++;
    const spec = UPGRADE_SPECS[key];
    this.spawnFloater(this.ship.x, this.ship.y, 16, `${spec.label} LV ${this.upgrades[key]}`, "#42e3d0");
    this.events.push("upgrade");
    return true;
  }

  stationOverhaul(): boolean {
    if (!this.beaconDocked) return false;
    const damaged = this.damagedSystems;
    if (damaged.length === 0 && this.ship.hull >= this.ship.maxHull) return false;
    if (damaged.length === 0) {
      if (this.credits < 60) return false;
      this.credits -= 60;
    }
    for (const sub of damaged) {
      sub.hp = sub.maxHp;
      sub.damaged = false;
    }
    this.ship.hull = this.ship.maxHull;
    this.vfxCues.push({ kind: "repair", x: this.ship.x, y: this.ship.y, z: 4, rgb: [66, 227, 208] });
    this.spawnFloater(this.ship.x, this.ship.y, 16, "HULL & RIGS 100%", "#42e3d0");
    this.events.push("repair");
    return true;
  }

  buyWarpCell(): boolean {
    if (!this.beaconDocked || this.warpCharge >= 100 || this.credits < 90) return false;
    this.credits -= 90;
    this.warpCharge = Math.min(100, this.warpCharge + 35);
    this.spawnFloater(this.ship.x, this.ship.y, 16, "WARP +35%", "#ffd84d");
    this.events.push("power");
    return true;
  }

  repairSubsystem(key: SubsystemKey): boolean {
    const sub = this.systemsStatus[key];
    if (!sub || !sub.damaged) return false;
    if (!this.beaconDocked) {
      if (this.cargo.carbon >= 2) this.cargo.carbon -= 2;
      else if (this.credits >= 25) this.credits -= 25;
      else return false;
    }
    sub.hp = sub.maxHp;
    sub.damaged = false;
    this.ship.hull = Math.min(this.ship.maxHull, this.ship.hull + 1);
    this.vfxCues.push({ kind: "repair", x: this.ship.x, y: this.ship.y, z: 4, rgb: [66, 227, 208] });
    this.spawnFloater(this.ship.x, this.ship.y, 16, `${sub.label} FIXED`, "#42e3d0");
    this.events.push("repair");
    return true;
  }

  launchWarp(targetIdx = this.warpTarget): boolean {
    if (this.state !== "play" || !this.warpReady) return false;
    const next = ((targetIdx % this.systems.length) + this.systems.length) % this.systems.length;
    if (next === this.curSystemIdx && this.systems.length > 1) return false;
    this.warpTarget = next;
    this.showMap = false;
    this.showShip = false;
    this.showStation = false;
    this.comms = null;
    this.commsQueue.length = 0;
    this.ship.miningTargetKind = null;
    this.ship.miningTargetId = null;
    this.bolts = [];
    this.state = "warp";
    this.stateT = 0;
    this.warpT = 0;

    const cur = this.currentSystem;
    cur.clearedSystem = true;
    const isTradeRoute = cur.tradeRoutes.includes(next);
    this.warpTradeRoute = isTradeRoute;
    this.warpSwapped = false;
    this.warpOriginX = this.ship.x;
    this.warpOriginY = this.ship.y;
    const sold = this.sellCargo(isTradeRoute);
    const jumpBonus = isTradeRoute ? 150 : 90;
    this.credits += jumpBonus;
    this.addScore(jumpBonus + (sold > 0 ? 40 : 0));
    this.ship.hull = Math.min(this.ship.maxHull, this.ship.hull + 1);
    this.events.push("warp");
    return true;
  }

  private runCta(): boolean {
    const info = this.ctaInfo();
    if (!info) return false;
    if (info.kind === "warp") return this.launchWarp(this.warpTarget);
    if (info.kind === "repair" && info.key) return this.repairSubsystem(info.key);
    return false;
  }

  // -------------------------------------------------------------------------
  // Lifecycle & Input
  // -------------------------------------------------------------------------

  startRun(): void {
    this.resetRunState(true);
    this.state = "play";
    this.stateT = 0;
    this.loadSystem(0, true);
    this.events.push("start");
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    this.stick.cancel();
    this.keys.clear();
  }

  down(x: number, y: number): void {
    if (this.state === "title") {
      this.startRun();
      return;
    }
    if (this.state === "over") {
      if (this.stateT > 25) this.startRun();
      return;
    }
    if (this.state !== "play") return;

    if (this.showMap) {
      if (inRect(this.overlayCloseRect(), x, y, 4)) {
        this.showMap = false;
        this.events.push("select");
        return;
      }
      for (let i = 0; i < this.systems.length; i++) {
        if (inRect(this.mapNodeRect(i), x, y, 5)) {
          if (i !== this.curSystemIdx) {
            this.warpTarget = i;
            if (this.warpReady) {
              this.launchWarp(i);
              return;
            }
          }
          this.events.push("select");
          return;
        }
      }
      if (this.warpReady && inRect(this.mapWarpBtnRect(), x, y, 3)) {
        this.launchWarp(this.warpTarget);
        return;
      }
      if (!inRect(this.overlayPanelRect(), x, y)) {
        this.showMap = false;
        this.events.push("select");
      }
      return;
    }

    if (this.showShip) {
      if (inRect(this.overlayCloseRect(), x, y, 4)) {
        this.showShip = false;
        this.events.push("select");
        return;
      }
      const order: SubsystemKey[] = ["thrusters", "laser", "warp"];
      for (let i = 0; i < order.length; i++) {
        if (inRect(this.shipRepairRect(i), x, y, 4)) {
          this.repairSubsystem(order[i]!);
          return;
        }
      }
      if (!inRect(this.overlayPanelRect(), x, y)) {
        this.showShip = false;
        this.events.push("select");
      }
      return;
    }

    if (this.showStation) {
      if (inRect(this.overlayCloseRect(), x, y, 4)) {
        this.showStation = false;
        this.events.push("select");
        return;
      }
      if (inRect(this.stationTabRect("market"), x, y, 3)) {
        this.stationTab = "market";
        this.events.push("select");
        return;
      }
      if (inRect(this.stationTabRect("upgrades"), x, y, 3)) {
        this.stationTab = "upgrades";
        this.events.push("select");
        return;
      }
      if (this.stationTab === "market") {
        for (let i = 0; i < CRYSTAL_ORDER.length; i++) {
          const tier = CRYSTAL_ORDER[i]!;
          if (inRect(this.stationBuyRect(i), x, y, 2)) {
            this.buyCrystal(tier);
            return;
          }
          if (inRect(this.stationSellRect(i), x, y, 2)) {
            this.sellCrystal(tier);
            return;
          }
        }
        if (inRect(this.stationSellAllRect(), x, y, 3)) {
          this.sellAllAtStation();
          return;
        }
      } else {
        for (let i = 0; i < UPGRADE_ORDER.length; i++) {
          if (inRect(this.stationUpgradeBtnRect(i), x, y, 2)) {
            this.buyUpgrade(UPGRADE_ORDER[i]!);
            return;
          }
        }
        if (inRect(this.stationUpgradeBtnRect(3), x, y, 2)) {
          this.stationOverhaul();
          return;
        }
        if (inRect(this.stationUpgradeBtnRect(4), x, y, 2)) {
          this.buyWarpCell();
          return;
        }
      }
      if (!inRect(this.overlayPanelRect(), x, y)) {
        this.showStation = false;
        this.events.push("select");
      }
      return;
    }

    if (inRect(this.mapPillRect(), x, y, 4)) {
      this.showMap = !this.showMap;
      this.showShip = false;
      this.showStation = false;
      this.events.push("select");
      return;
    }
    if (inRect(this.shipPillRect(), x, y, 4)) {
      this.showShip = !this.showShip;
      this.showMap = false;
      this.showStation = false;
      this.events.push("select");
      return;
    }
    if (this.comms && inRect(this.commsBoxRect(), x, y, 3)) {
      this.advanceComms();
      return;
    }
    if (inRect(this.pulseBtnRect(), x, y, 4)) {
      this.triggerPulse();
      return;
    }
    const stBtn = this.stationBtnRect();
    if (stBtn && inRect(stBtn, x, y, 4)) {
      this.openStation();
      return;
    }
    const cta = this.ctaBtnRect();
    if (cta && this.ctaInfo() && inRect(cta, x, y, 4)) {
      this.runCta();
      return;
    }

    this.stick.down(x, y);
  }

  move(x: number, y: number): void {
    this.stick.move(x, y);
  }

  up(): void {
    this.stick.up();
  }

  cancel(): void {
    this.stick.cancel();
    this.keys.clear();
  }

  pressButton(x: number, y: number): boolean {
    if (this.state !== "play" || this.showMap || this.showShip || this.showStation) return false;
    if (this.comms && inRect(this.commsBoxRect(), x, y, 3)) {
      return this.advanceComms();
    }
    if (inRect(this.pulseBtnRect(), x, y, 4)) {
      this.triggerPulse();
      return true;
    }
    const stBtn = this.stationBtnRect();
    if (stBtn && inRect(stBtn, x, y, 4)) {
      return this.openStation();
    }
    const cta = this.ctaBtnRect();
    if (cta && this.ctaInfo() && inRect(cta, x, y, 4)) {
      this.runCta();
      return true;
    }
    return false;
  }

  releaseHop(): void {}

  setKey(code: string, down: boolean): boolean {
    if (this.keys.set(code, down)) return true;
    if (!down) return false;

    if (this.state === "title" && (code === "Space" || code === "Enter")) {
      this.startRun();
      return true;
    }
    if (this.state === "over" && (code === "Space" || code === "Enter") && this.stateT > 25) {
      this.startRun();
      return true;
    }
    if (this.state !== "play") return false;

    if (code === "KeyM") {
      this.showMap = !this.showMap;
      if (this.showMap) {
        this.showShip = false;
        this.showStation = false;
      }
      this.events.push("select");
      return true;
    }
    if (code === "KeyC" || code === "Tab") {
      this.showShip = !this.showShip;
      if (this.showShip) {
        this.showMap = false;
        this.showStation = false;
      }
      this.events.push("select");
      return true;
    }
    if (code === "KeyT" && this.beaconDocked) {
      if (this.showStation) {
        this.showStation = false;
        this.events.push("select");
      } else {
        this.openStation();
      }
      return true;
    }
    if (code === "Escape") {
      if (this.showMap || this.showShip || this.showStation) {
        this.showMap = false;
        this.showShip = false;
        this.showStation = false;
        this.events.push("select");
        return true;
      }
      return false;
    }
    if (code === "Space") {
      this.triggerPulse();
      return true;
    }
    if (code === "KeyE" || code === "Enter") {
      if (this.comms) {
        this.advanceComms();
        return true;
      }
      if (this.runCta()) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Simulation Step
  // -------------------------------------------------------------------------

  step(): void {
    this.t++;
    this.stateT++;

    if (this.state === "title") {
      this.stepBeltIdle();
      return;
    }
    if (this.state === "warp") {
      this.warpT++;
      const u = clamp(this.warpT / WARP_DURATION, 0, 1);
      const punchTick = Math.round(WARP_DURATION * 0.28);
      const dropTick = Math.round(WARP_DURATION * 0.78);

      if (u < 0.28) {
        // Phase 1: Spool-up — align heading toward +Y, pull nose up
        let diff = Math.PI / 2 - this.ship.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.ship.heading += diff * 0.24;
        this.ship.roll *= 0.82;
        this.ship.pitch += (0.16 - this.ship.pitch) * 0.16;
        this.ship.thrusting = u > 0.12;
        this.ship.y += 0.35 + u * 4.0;
        if (this.warpT === punchTick) {
          this.vfxCues.push({ kind: "pulse", x: this.ship.x, y: this.ship.y, z: 3, rgb: [92, 240, 255] });
        }
      } else if (u < 0.78) {
        // Phase 2: Hyperspace Tunnel — whip out of origin belt, swap mid-tunnel, streak toward destination
        this.ship.heading = Math.PI / 2;
        this.ship.thrusting = true;
        this.ship.roll = this.calm ? 0 : Math.sin(this.warpT * 0.35) * 0.12;
        this.ship.pitch = -0.06 + (this.calm ? 0 : Math.cos(this.warpT * 0.28) * 0.04);

        if (!this.warpSwapped) {
          if (u < 0.42) {
            this.ship.y += 18 + (u - 0.28) * 150;
          } else {
            this.ship.y += 28;
          }
          if (u >= 0.58) {
            this.warpSwapped = true;
            this.jumps++;
            if (this.warpTarget === 0 && this.systems.every((s) => s.clearedSystem)) {
              this.sectorLoop++;
              for (const sys of this.systems) {
                const eco = PLANET_ECONOMY[sys.planetKind];
                sys.marketStock = {
                  carbon: 8,
                  emerald: eco.surplus === "emerald" ? 5 : 3,
                  sapphire: eco.surplus === "sapphire" ? 5 : 3,
                  ruby: eco.surplus === "ruby" ? 5 : 2,
                  amethyst: 2,
                  gold: eco.surplus === "gold" ? 4 : 2,
                };
              }
            }
            this.loadSystem(this.warpTarget, false);
            this.ship.x = 0;
            this.ship.y = -240;
            this.ship.heading = Math.PI / 2;
            this.ship.thrusting = true;
          }
        } else {
          // Gliding along destination approach from y=-240 toward y=-160 before drop-out
          const k = clamp((u - 0.58) / 0.2, 0, 1);
          this.ship.x = 0;
          this.ship.y = -240 + 80 * k;
        }
        if (this.warpT === dropTick) {
          this.vfxCues.push({ kind: "pulse", x: this.ship.x, y: this.ship.y, z: 3, rgb: [255, 232, 128] });
        }
      } else {
        // Phase 3: Drop-out deceleration — ease smoothly into the starting belt berth (-52)
        const k = clamp((u - 0.78) / 0.22, 0, 1);
        const ease = 1 - Math.pow(1 - k, 3);
        this.ship.x = 0;
        this.ship.y = -160 + (-52 - -160) * ease;
        this.ship.heading = Math.PI / 2;
        this.ship.roll *= 0.78;
        this.ship.pitch *= 0.8;
        this.ship.thrusting = k < 0.6;
      }

      if (this.warpT >= WARP_DURATION) {
        this.state = "play";
        this.stateT = 0;
        this.ship.x = 0;
        this.ship.y = -52;
        this.ship.vx = 0;
        this.ship.vy = 0;
        this.ship.roll = 0;
        this.ship.pitch = 0;
        this.ship.thrusting = false;
        this.announceSystemArrival();
      }
      return;
    }
    if (this.state === "over") {
      this.stepFloaters();
      return;
    }

    // Active play step
    this.stepComms();
    this.stepFloaters();

    if (this.showMap || this.showShip || this.showStation) return;

    const s = this.ship;
    if (s.invuln > 0) s.invuln--;
    if (s.pulseCd > 0) s.pulseCd--;
    if (s.magnetBoostT > 0) s.magnetBoostT--;
    if (this.scanT > 0) this.scanT--;
    if (this.arrivalGrace > 0) this.arrivalGrace--;

    // Movement (combine keyboard axes and drag stick)
    const kv = this.keys.vector();
    const sv = this.stick.moved ? this.stick.vector(36) : { x: 0, y: 0 };
    let ix = kv.x + sv.x;
    let iy = -kv.y - sv.y; // screen -Y is world +Y
    const il = Math.hypot(ix, iy);
    if (il > 1) {
      ix /= il;
      iy /= il;
    }

    const thrustersBroken = this.systemsStatus.thrusters.damaged;
    const thrustMult = 1 + (this.upgrades.thrusters - 1) * 0.18;
    const accel = (thrustersBroken ? 0.14 : 0.24) * thrustMult;
    const maxSpeed = (thrustersBroken ? 1.65 : 2.8) * thrustMult;

    s.thrusting = il > 0.08;
    if (s.thrusting) {
      s.vx += ix * accel;
      s.vy += iy * accel;
      const spd = Math.hypot(s.vx, s.vy);
      if (spd > maxSpeed) {
        s.vx = (s.vx / spd) * maxSpeed;
        s.vy = (s.vy / spd) * maxSpeed;
      }
      const wantHeading = Math.atan2(iy, ix);
      let diff = wantHeading - s.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      s.heading += diff * 0.22;
      s.roll += (clamp(-diff * 0.7, -0.45, 0.45) - s.roll) * 0.2;
      s.pitch += (0.11 - s.pitch) * 0.18;
    } else {
      s.vx *= 0.91;
      s.vy *= 0.91;
      s.roll *= 0.85;
      s.pitch *= 0.85;
    }

    s.x += s.vx;
    s.y += s.vy;
    const shipDist = Math.hypot(s.x, s.y);
    if (shipDist > BELT_R - 14) {
      const k = (BELT_R - 14) / shipDist;
      s.x *= k;
      s.y *= k;
      s.vx *= 0.4;
      s.vy *= 0.4;
    }

    // Beacon dock check
    const wasDocked = this.beaconDocked;
    this.beaconDocked = shipDist <= BEACON_DOCK_R;
    if (this.beaconDocked && !wasDocked && !this.beaconGreetedInSector) {
      this.beaconGreetedInSector = true;
      const sys = this.currentSystem;
      const demand = CRYSTAL_TIERS[sys.demandTier].label;
      if (this.damagedSystems.length > 0) {
        this.queueComms("unit7", "BEACON DOCK LINKED. OPEN STATION FOR FREE OVERHAUL AND MARKET TRADING.");
      } else {
        this.queueComms(
          "vex",
          `WELCOME TO ${sys.name} OUTPOST! DEMAND IS HIGH FOR ${demand} AT +60 PERCENT. TAP STATION TO TRADE OR UPGRADE!`,
        );
      }
    }

    // Pulse wave expansion
    if (this.pulseWave) {
      this.pulseWave.age++;
      this.pulseWave.r = 10 + (this.pulseWave.maxR - 10) * (this.pulseWave.age / this.pulseWave.maxAge);
      if (this.pulseWave.age >= this.pulseWave.maxAge) this.pulseWave = null;
    }

    // Orbit asteroids gently
    for (const a of this.asteroids) {
      a.orbitAngle += a.orbitSpeed;
      a.x = Math.cos(a.orbitAngle) * a.orbitR;
      a.y = Math.sin(a.orbitAngle) * a.orbitR;
      a.yaw += a.spin;
      if (a.hitFlash > 0) a.hitFlash--;
      // Soft ship bounce off rock
      const dx = s.x - a.x;
      const dy = s.y - a.y;
      const d = Math.hypot(dx, dy);
      const minSep = a.radius + 7;
      if (d < minSep && d > 0.01) {
        const push = (minSep - d) * 0.5;
        s.x += (dx / d) * push;
        s.y += (dy / d) * push;
      }
    }

    // Auto-mining laser & close drone defense
    this.stepMiningAndCombat();

    // Magnetized shards
    this.stepShards();

    // Pirate Drones AI & bolts
    this.stepDrones();

    // Respawn spare carbon/gold rocks if belt becomes sparse
    this.respawnClock++;
    if (this.asteroids.length < 8 && this.respawnClock >= 90) {
      this.respawnClock = 0;
      const ang = this.rand() * Math.PI * 2;
      const orbR = 135 + this.rand() * 140;
      const tier: CrystalTier = this.rand() < 0.25 ? "gold" : "carbon";
      this.asteroids.push({
        id: this.nextEntityId++,
        x: Math.cos(ang) * orbR,
        y: Math.sin(ang) * orbR,
        z: (this.rand() - 0.5) * 6,
        orbitR: orbR,
        orbitAngle: ang,
        orbitSpeed: 0.0006 * (this.rand() < 0.5 ? 1 : -1),
        radius: 13.5,
        variant: Math.floor(this.rand() * 4),
        tier,
        hp: tier === "gold" ? 3.2 : 2.0,
        maxHp: tier === "gold" ? 3.2 : 2.0,
        yaw: this.rand() * Math.PI * 2,
        spin: 0.014,
        bobPhase: this.rand() * Math.PI * 2,
        hitFlash: 0,
      });
    }

    if (this.warpReady && !this.warpReadyHailedInSector) {
      this.warpReadyHailedInSector = true;
      const targetName = this.systems[this.warpTarget]?.name ?? "NEXT SECTOR";
      this.queueComms("nova", `WARP CORE CHARGED TO 100 PERCENT! TAP WARP JUMP TO LAUNCH FOR ${targetName}!`);
    }
  }

  private stepBeltIdle(): void {
    for (const a of this.asteroids) {
      a.orbitAngle += a.orbitSpeed * 0.7;
      a.x = Math.cos(a.orbitAngle) * a.orbitR;
      a.y = Math.sin(a.orbitAngle) * a.orbitR;
      a.yaw += a.spin;
    }
    this.ship.heading = Math.PI * 0.25 + Math.sin(this.t * 0.02) * 0.25;
    this.ship.roll = Math.sin(this.t * 0.03) * 0.14;
  }

  /** Smallest absolute angle between two headings. */
  private angDiff(a: number, b: number): number {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }

  /** True when a target of `rad` at (x, y) falls inside the ship's forward cone. */
  inCone(x: number, y: number, rad: number): boolean {
    const s = this.ship;
    const dx = x - s.x;
    const dy = y - s.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.01) return true;
    return this.angDiff(Math.atan2(dy, dx), s.heading) <= CONE_HALF + Math.atan2(rad, d);
  }

  get laserReach(): number {
    return MINE_RANGE + (this.upgrades.laser - 1) * 8;
  }

  private stepMiningAndCombat(): void {
    const s = this.ship;
    const reach = this.laserReach;

    const dropLock = (): void => {
      s.lockKind = null;
      s.lockId = null;
      s.lockT = 0;
      s.miningTargetKind = null;
      s.miningTargetId = null;
    };
    if (this.arrivalGrace > 0) {
      dropLock();
      return;
    }

    let bestRock: Asteroid | null = null;
    let bestRockD = reach;
    for (const a of this.asteroids) {
      const d = Math.hypot(a.x - s.x, a.y - s.y) - a.radius;
      if (d < bestRockD && this.inCone(a.x, a.y, a.radius)) {
        bestRockD = d;
        bestRock = a;
      }
    }

    let bestDrone: PirateDrone | null = null;
    let bestDroneD = reach - 4;
    for (const dr of this.drones) {
      const d = Math.hypot(dr.x - s.x, dr.y - s.y);
      if (d < bestDroneD && this.inCone(dr.x, dr.y, 10)) {
        bestDroneD = d;
        bestDrone = dr;
      }
    }

    const laserMult = 1 + (this.upgrades.laser - 1) * 0.25;
    const laserDmg = (this.systemsStatus.laser.damaged ? 0.034 : 0.072) * laserMult;

    // Prefer a threatening drone that is very close, otherwise the nearest crystal asteroid in the cone
    const pickDrone = bestDrone !== null && (bestRock === null || bestDroneD < bestRockD + 8);
    const kind: "asteroid" | "drone" | null = pickDrone ? "drone" : bestRock ? "asteroid" : null;
    const id = pickDrone ? bestDrone!.id : bestRock ? bestRock.id : null;
    if (kind === null || id === null) {
      dropLock();
      return;
    }

    if (s.lockKind === kind && s.lockId === id) s.lockT++;
    else {
      s.lockKind = kind;
      s.lockId = id;
      s.lockT = 0;
    }
    if (pickDrone) {
      s.miningX = bestDrone!.x;
      s.miningY = bestDrone!.y;
      s.miningZ = bestDrone!.z + 2;
    } else {
      s.miningX = bestRock!.x;
      s.miningY = bestRock!.y;
      s.miningZ = bestRock!.z + 3;
    }
    if (s.lockT < LOCK_FRAMES) {
      s.miningTargetKind = null;
      s.miningTargetId = null;
      return;
    }

    s.miningTargetKind = kind;
    s.miningTargetId = id;
    if (pickDrone) {
      this.damageDrone(bestDrone!, laserDmg * 0.6);
      if (this.t % 6 === 0) {
        this.vfxCues.push({ kind: "laser-spark", x: s.miningX, y: s.miningY, z: s.miningZ, rgb: [255, 110, 110] });
      }
    } else {
      const rock = bestRock!;
      const rgb = CRYSTAL_TIERS[rock.tier].rgb;
      this.damageAsteroid(rock, laserDmg);
      if (this.t % 5 === 0) {
        this.vfxCues.push({ kind: "laser-spark", x: rock.x, y: rock.y, z: rock.z + 4, rgb });
      }
    }
  }

  private damageAsteroid(a: Asteroid, dmg: number): void {
    a.hp -= dmg;
    if (dmg >= 0.4 || this.t % 12 === 0) a.hitFlash = 2;
    if (a.hp > 0) return;

    this.asteroids = this.asteroids.filter((x) => x.id !== a.id);
    const spec = CRYSTAL_TIERS[a.tier];
    this.vfxCues.push({ kind: "crack", x: a.x, y: a.y, z: a.z + 2, rgb: spec.rgb });
    this.events.push("brick");

    const count = a.tier === "gold" ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + this.rand() * 0.7;
      const spd = 0.9 + this.rand() * 0.9;
      this.shards.push({
        id: this.nextEntityId++,
        x: a.x + Math.cos(ang) * 4,
        y: a.y + Math.sin(ang) * 4,
        z: a.z + 2,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 0.4 + this.rand() * 0.6,
        tier: a.tier,
        value: Math.max(5, Math.round(spec.value / count)),
        warpBoost: Math.max(4, Math.round(spec.warpBoost / count)),
        yaw: this.rand() * Math.PI * 2,
        life: 600,
        taskTitle: i === 0 ? a.taskTitle : undefined,
      });
    }

    if (a.taskTitle) {
      if (!this.clearedSet.has(a.taskTitle)) {
        this.clearedSet.add(a.taskTitle);
        this.cleared.push(a.taskTitle);
      }
      this.currentSystem.clearedCount++;
      this.warpCharge = Math.min(100, this.warpCharge + 10);
      this.spawnFloater(a.x, a.y, a.z + 10, a.taskTitle, spec.color);
    }
  }

  private damageDrone(d: PirateDrone, dmg: number): void {
    d.hp -= dmg;
    d.hitFlash = 5;
    if (d.hp > 0) return;

    this.drones = this.drones.filter((x) => x.id !== d.id);
    this.vfxCues.push({ kind: "drone-kill", x: d.x, y: d.y, z: d.z + 2, rgb: [255, 118, 84] });
    this.events.push("kill");
    this.addScore(120);
    this.credits += 45;
    this.warpCharge = Math.min(100, this.warpCharge + 20);
    if (d.title && !this.clearedSet.has(d.title)) {
      this.clearedSet.add(d.title);
      this.cleared.push(d.title);
    }
    this.spawnFloater(d.x, d.y, d.z + 10, `${d.title} CLEARED`, "#ff9e44");
    this.shards.push({
      id: this.nextEntityId++,
      x: d.x,
      y: d.y,
      z: d.z + 2,
      vx: 0.4,
      vy: -0.3,
      vz: 0.8,
      tier: "gold",
      value: 60,
      warpBoost: 15,
      yaw: 0,
      life: 600,
    });
  }

  private stepShards(): void {
    const s = this.ship;
    const magBonus = (this.upgrades.magnet - 1) * 28;
    const magnetR = (s.magnetBoostT > 0 ? 150 : 68) + magBonus;
    const keep: CrystalShard[] = [];
    for (const sh of this.shards) {
      sh.life--;
      if (sh.life <= 0) continue;
      sh.yaw += 0.09;
      sh.x += sh.vx;
      sh.y += sh.vy;
      sh.z = Math.max(0, sh.z + sh.vz);
      sh.vz = sh.z > 0 ? sh.vz - 0.06 : 0;
      sh.vx *= 0.94;
      sh.vy *= 0.94;

      const dx = s.x - sh.x;
      const dy = s.y - sh.y;
      const dist = Math.hypot(dx, dy);
      if (dist < magnetR && dist > 0.01) {
        const pull = 1.65 + (magnetR - dist) * 0.035;
        sh.vx += (dx / dist) * pull * 0.35;
        sh.vy += (dy / dist) * pull * 0.35;
      }
      if (dist < 16) {
        this.cargo[sh.tier]++;
        this.addScore(sh.value);
        this.warpCharge = Math.min(100, this.warpCharge + sh.warpBoost);
        this.vfxCues.push({ kind: "shard", x: s.x, y: s.y, z: 3, rgb: CRYSTAL_TIERS[sh.tier].rgb });
        this.events.push("pickup");
        continue;
      }
      keep.push(sh);
    }
    this.shards = keep;
  }

  private stepDrones(): void {
    const s = this.ship;
    for (const d of this.drones) {
      if (d.hitFlash > 0) d.hitFlash--;
      if (d.lockDelay > 0) d.lockDelay--;

      const dx = s.x - d.x;
      const dy = s.y - d.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const tx = -uy * d.orbitDir;
      const ty = ux * d.orbitDir;
      const desiredDist = 92;
      const radial = clamp((dist - desiredDist) * 0.025, -0.8, 0.8);
      d.vx += (ux * radial + tx * 0.95 - d.vx) * 0.08;
      d.vy += (uy * radial + ty * 0.95 - d.vy) * 0.08;
      d.x += d.vx;
      d.y += d.vy;
      d.heading = Math.atan2(dy, dx);

      if (d.lockDelay <= 0 && dist < 175) {
        if (!this.raiderTauntedInSector) {
          this.raiderTauntedInSector = true;
          this.queueComms("kai", `LOCKING ON! OVERDUE CONTRACT ${d.title} BELONGS TO MY CREW!`);
        }
        if (d.fireCd > 0) {
          d.fireCd--;
        } else {
          d.telegraphT++;
          if (d.telegraphT >= 55) {
            d.telegraphT = 0;
            d.fireCd = Math.max(70, 115 - this.jumps * 8);
            this.bolts.push({
              x: d.x + ux * 8,
              y: d.y + uy * 8,
              z: d.z + 1,
              vx: ux * 3.15,
              vy: uy * 3.15,
              life: 85,
            });
            this.events.push("attack");
          }
        }
      } else {
        d.telegraphT = Math.max(0, d.telegraphT - 2);
      }
    }

    const nextBolts: LaserBolt[] = [];
    for (const b of this.bolts) {
      b.life--;
      if (b.life <= 0) continue;
      b.x += b.vx;
      b.y += b.vy;
      if (Math.hypot(b.x - s.x, b.y - s.y) < 13 && s.invuln <= 0) {
        this.applyShipDamage();
        continue;
      }
      nextBolts.push(b);
    }
    this.bolts = nextBolts;
  }

  /** Apply 1 hull hit and potentially disable an intact ship subsystem (test-accessible too). */
  applyShipDamage(): void {
    const s = this.ship;
    s.hull = Math.max(0, s.hull - 1);
    s.invuln = 65;
    this.vfxCues.push({ kind: "hit", x: s.x, y: s.y, z: 3, rgb: [255, 82, 92] });
    this.events.push("hurt");

    const order: SubsystemKey[] = ["laser", "thrusters", "warp"];
    for (let i = 0; i < order.length; i++) {
      const k = order[(this.hitDamageOrder + i) % order.length]!;
      if (!this.systemsStatus[k].damaged) {
        this.systemsStatus[k].damaged = true;
        this.systemsStatus[k].hp = 0;
        this.hitDamageOrder++;
        this.spawnFloater(s.x, s.y, 16, `${this.systemsStatus[k].label} OFFLINE`, "#ff5a67");
        this.queueComms(
          "unit7",
          `ALERT! ${this.systemsStatus[k].label} DAMAGED! TAP FIX WITH 2 CARBON OR DOCK AT BEACON FOR FREE REPAIR.`,
        );
        break;
      }
    }

    if (s.hull <= 0) {
      this.state = "over";
      this.stateT = 0;
      this.comms = null;
      this.commsQueue.length = 0;
      this.events.push("over");
    }
  }

  private stepFloaters(): void {
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i]!;
      f.age++;
      f.z += 0.16;
      if (f.age >= f.life) this.floaters.splice(i, 1);
    }
  }
}
