/**
 * Basecamp simulation — cozy settlement-builder & clockwork valley mystery.
 * Pure TypeScript.
 *
 * Your workspace seeds a living meadow valley: up to 8 active projects become
 * lodges arranged around the Hearthfire Plaza, with resident settlers on
 * clockwork daily routines, and open/overdue tasks become Twilight Brambles to
 * clear for timber and sparks. Upgrade tents into Workshops (Lvl 2) and Archive
 * Monuments (Lvl 3), use the Sundial to step through Dawn → Noon → Dusk →
 * Night at your own pace, and uncover all 5 interlocking valley secrets.
 */

import { DEMO_DATA, type ArcadeProject } from "../pixel/arcade-data";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { fnv1a } from "../pixel/sim-kit";
import { mulberry32 } from "../pixel/terrain";
import { textWidth } from "../pixel/font";
import { tickerDuration, type Rect } from "../pixel/ui";

export const WORLD_W = 420;
export const WORLD_H = 420;

export const CYCLE_FRAMES = 7200; // two minutes at 60 Hz; night is the last 35%
export const UPGRADE_TIMBER = 2;
export const MONUMENT_TIMBER = 3;
export const MONUMENT_SPARKS = 1;

export type BasecampState = "title" | "play" | "over";
export type ClockPhase = "dawn" | "noon" | "dusk" | "night";
export type SecretId = "workshops" | "monument" | "causeway" | "dusk-bell" | "cairn";
export type BasecampEvent =
  | "start"
  | "step"
  | "chop"
  | "spark"
  | "bell"
  | "sluice"
  | "build"
  | "secret"
  | "log"
  | "phase";

export interface Point2 {
  x: number;
  y: number;
}

export interface BasecampLodge {
  id: string;
  project: ArcadeProject;
  x: number;
  y: number;
  level: 1 | 2 | 3;
  notesCount: number;
  topNoteTitle: string;
}

export interface BasecampSettler {
  lodgeId: string;
  name: string;
  accent: string;
  x: number;
  y: number;
  a: number;
  homeX: number;
  homeY: number;
  say: string;
  sayTimer: number;
  sayDuration: number;
}

export interface BasecampBramble {
  id: string;
  title: string;
  x: number;
  y: number;
  cleared: boolean;
  overdue: boolean;
}

export interface BasecampPickup {
  id: number;
  kind: "timber" | "spark";
  x: number;
  y: number;
  bob: number;
}

export interface BasecampPop {
  text: string;
  color: string;
  x: number;
  y: number;
  life: number;
}

export interface BasecampParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface SoundRing {
  x: number;
  y: number;
  r: number;
  color: string;
  life: number;
}

export interface InteractTarget {
  kind: "sundial" | "sluice" | "bell" | "radio" | "chest" | "lodge" | "bramble" | "cairn" | "settler";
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
  { id: "workshops", title: "THRIVING VALLEY", clue: "UPGRADE PROJECT LODGES INTO WORKSHOPS (LVL 2)" },
  { id: "monument", title: "VALLEY ARCHIVE", clue: "RAISE A WORKSHOP TO AN ARCHIVE MONUMENT (LVL 3)" },
  { id: "causeway", title: "SUNKEN RELIC", clue: "OPEN MILL SLUICE, THEN CROSS SE POND AT NIGHT" },
  { id: "dusk-bell", title: "DUSK BROADCAST", clue: "RING EAST BELL AT DUSK, THEN TUNE SW RADIO TOWER" },
  { id: "cairn", title: "THE FIFTH CAIRN", clue: "BRING 3 SPARKS + 2 SECRETS TO THE NORTH CAIRN" },
];

export interface BasecampSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  projects?: ArcadeProject[];
}

export const NIGHT_F = 0.65;

export function phaseAt(cycleTick: number): ClockPhase {
  const f = (cycleTick % CYCLE_FRAMES) / CYCLE_FRAMES;
  if (f < 0.15) return "dawn";
  if (f < 0.45) return "noon";
  if (f < NIGHT_F) return "dusk";
  return "night";
}

export class BasecampSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  private readonly projects: ArcadeProject[];
  readonly seed: number;
  private rand: () => number;
  private nextPickupId = 1;

  readonly worldW: number;
  readonly worldH: number;
  plazaPos!: Point2;
  sundialPos!: Point2;
  cairnPos!: Point2;
  sluicePos!: Point2;
  bellPos!: Point2;
  radioPos!: Point2;
  pondPos!: Point2;
  chestPos!: Point2;

  state: BasecampState = "title";
  calm = false;
  t = 0;
  day = 1;
  cycleTick = 420; // start gently into Dawn morning light
  phase: ClockPhase = "dawn";
  score = 0;
  best: number;
  events: BasecampEvent[] = [];

  warden = {
    x: 210,
    y: 234,
    vx: 0,
    vy: 0,
    a: 0,
    walkPhase: 0,
  };

  camX = 0;
  camY = 0;
  timber = 0;
  sparks = 0;
  shake = 0;

  lodges: BasecampLodge[] = [];
  settlers: BasecampSettler[] = [];
  brambles: BasecampBramble[] = [];
  pickups: BasecampPickup[] = [];
  trees: Point2[] = [];
  pops: BasecampPop[] = [];
  particles: BasecampParticle[] = [];
  rings: SoundRing[] = [];

  // Clockwork mysteries & loop flags
  sluiceOpen = false;
  duskBellRung = false;
  bellCooldown = 0;
  radioTuned = false;
  chestOpened = false;
  cairnAwakened = false;
  auroraTimer = 0;
  secrets = new Set<SecretId>();

  showLog = false;
  bannerText = "";
  bannerColor = "#fff2a0";
  bannerTimer = 0;
  bannerDuration = 170;

  // Input state
  private keys = new Set<string>();
  dragOrigin: Point2 | null = null;
  dragCurrent: Point2 | null = null;
  private dragMoved = false;
  walkTarget: Point2 | null = null;
  nearby: InteractTarget | null = null;

  constructor(spec: BasecampSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.best = spec.best ?? 0;
    const raw = spec.projects?.length ? spec.projects.slice(0, 8) : DEMO_DATA.projects.slice(0, 8);
    this.projects = raw;
    this.seed = fnv1a(this.projects.map((p) => p.id).join("|")) || 4179;
    this.rand = mulberry32(this.seed);
    this.worldW = this.projects.length > 5 ? 480 : 420;
    this.worldH = this.projects.length > 5 ? 480 : 420;
    this.buildWorld();
    this.centerCamera();
  }

  private jitter(mag: number): number {
    return Math.round((this.rand() * 2 - 1) * mag);
  }

  private landmarks(): Point2[] {
    return [
      this.plazaPos,
      this.sundialPos,
      this.cairnPos,
      this.sluicePos,
      this.bellPos,
      this.radioPos,
      this.pondPos,
    ];
  }

  private buildWorld(): void {
    this.rand = mulberry32(this.seed);
    const W = this.worldW;
    const H = this.worldH;

    this.plazaPos = { x: Math.round(W / 2), y: Math.round(H / 2) };
    this.sundialPos = { x: this.plazaPos.x + 28, y: this.plazaPos.y + 4 };
    this.cairnPos = { x: this.plazaPos.x + this.jitter(12), y: Math.round(H * 0.17) + this.jitter(10) };
    this.sluicePos = { x: Math.round(W * 0.24) + this.jitter(12), y: Math.round(H * 0.28) + this.jitter(10) };
    this.bellPos = { x: Math.round(W * 0.83) + this.jitter(10), y: Math.round(H * 0.45) + this.jitter(12) };
    this.radioPos = { x: Math.round(W * 0.22) + this.jitter(12), y: Math.round(H * 0.78) + this.jitter(10) };
    this.pondPos = { x: Math.round(W * 0.76) + this.jitter(10), y: Math.round(H * 0.77) + this.jitter(10) };
    this.chestPos = { x: this.pondPos.x + 12, y: this.pondPos.y + 10 };

    // Spawn Warden cleanly just south of the hearth pit, clear of sundial
    this.warden.x = this.plazaPos.x;
    this.warden.y = this.plazaPos.y + 24;
    this.warden.a = 0;
    this.warden.walkPhase = 0;

    // Distribute up to 8 project lodges around an organic ring clear of all landmarks
    const count = this.projects.length;
    const baseRing = count <= 2 ? 72 : count <= 5 ? 86 : 104;
    const baseAngle = (this.rand() - 0.5) * 0.6 - Math.PI / 2;
    const landmarks = this.landmarks();

    const lodgePositions: Point2[] = [];
    this.lodges = this.projects.map((p, i) => {
      let ang = baseAngle + (Math.PI * 2 * i) / count + (this.rand() - 0.5) * 0.18;
      let r = baseRing + this.jitter(8);
      let x = this.plazaPos.x + Math.round(Math.cos(ang) * r);
      let y = this.plazaPos.y + Math.round(Math.sin(ang) * r);

      for (let attempt = 0; attempt < 24; attempt++) {
        const hitLandmark = landmarks.some((lm) => Math.hypot(x - lm.x, y - lm.y) < (lm === this.pondPos ? 54 : 44));
        const hitSibling = lodgePositions.some((pos) => Math.hypot(x - pos.x, y - pos.y) < 38);
        const outOfBounds = x < 44 || x > W - 44 || y < 52 || y > H - 44;
        if (!hitLandmark && !hitSibling && !outOfBounds) break;
        ang += 0.26;
        r = baseRing + (attempt % 3) * 10;
        x = clamp(this.plazaPos.x + Math.round(Math.cos(ang) * r), 46, W - 46);
        y = clamp(this.plazaPos.y + Math.round(Math.sin(ang) * r), 54, H - 46);
      }

      lodgePositions.push({ x, y });
      return {
        id: p.id,
        project: p,
        x,
        y,
        level: 1,
        notesCount: p.notes.length,
        topNoteTitle: p.notes[0]?.title ?? "",
      };
    });

    this.settlers = this.lodges.map((l, i) => {
      const hx = l.x + (i % 2 === 0 ? 15 : -15);
      const hy = l.y + 13;
      return {
        lodgeId: l.id,
        name: l.project.name.slice(0, 12),
        accent: l.project.accent,
        x: hx,
        y: hy,
        a: 0,
        homeX: hx,
        homeY: hy,
        say: "",
        sayTimer: 0,
        sayDuration: 180,
      };
    });

    // Seed Twilight Brambles from real open/overdue tasks on outer footpaths
    const tasks = this.projects.flatMap((p) =>
      p.tasks.map((t) => ({ title: t.title, overdue: t.overdue })),
    );
    tasks.sort((a, b) => Number(b.overdue) - Number(a.overdue));
    const desiredBrambles = clamp(Math.max(tasks.length, 6), 6, 10);
    this.brambles = [];
    for (let i = 0; i < desiredBrambles; i++) {
      let ang = (Math.PI * 2 * i) / desiredBrambles + (this.rand() - 0.5) * 0.28;
      let dist = (this.worldW * 0.34) + (this.rand() - 0.5) * 32;
      let bx = clamp(this.plazaPos.x + Math.round(Math.cos(ang) * dist), 40, W - 40);
      let by = clamp(this.plazaPos.y + Math.round(Math.sin(ang) * dist), 46, H - 40);
      for (let tries = 0; tries < 18; tries++) {
        const badLodge = this.lodges.some((l) => Math.hypot(bx - l.x, by - l.y) < 30);
        const badLandmark =
          landmarks.some((lm) => Math.hypot(bx - lm.x, by - lm.y) < (lm === this.pondPos ? 46 : 32)) ||
          Math.hypot(bx - this.warden.x, by - this.warden.y) < 28;
        const badSibling = this.brambles.some((b) => Math.hypot(bx - b.x, by - b.y) < 28);
        if (!badLodge && !badLandmark && !badSibling) break;
        ang += 0.31;
        dist = clamp(dist + 8, 95, this.worldW * 0.42);
        bx = clamp(this.plazaPos.x + Math.round(Math.cos(ang) * dist), 40, W - 40);
        by = clamp(this.plazaPos.y + Math.round(Math.sin(ang) * dist), 46, H - 40);
      }
      const task = tasks[i];
      this.brambles.push({
        id: `br-${i}`,
        title: task ? task.title : `TANGLE ${i + 1}`,
        x: bx,
        y: by,
        cleared: false,
        overdue: Boolean(task?.overdue),
      });
    }

    // Starter bundles around the plaza so players can explore right away
    this.pickups = [];
    this.spawnPickup("timber", this.plazaPos.x - 40, this.plazaPos.y + 18);
    this.spawnPickup("timber", this.plazaPos.x + 42, this.plazaPos.y - 16);
    this.spawnPickup("spark", this.plazaPos.x, this.plazaPos.y - 44);

    // Forest perimeter pines + sparse glade pines (clear of landmarks, lodges, brambles, plaza)
    this.trees = [];
    for (let gy = 26; gy <= H - 24; gy += 30) {
      for (let gx = 24; gx <= W - 24; gx += 30) {
        const edge = gx < 56 || gx > W - 56 || gy < 54 || gy > H - 52;
        if (!edge && this.rand() > 0.14) continue;
        const px = gx + Math.round((this.rand() - 0.5) * 14);
        const py = gy + Math.round((this.rand() - 0.5) * 14);
        if (Math.hypot(px - this.cairnPos.x, py - this.cairnPos.y) < 40) continue;
        if (Math.hypot(px - this.sluicePos.x, py - this.sluicePos.y) < 38) continue;
        if (Math.hypot(px - this.radioPos.x, py - this.radioPos.y) < 40) continue;
        if (Math.hypot(px - this.bellPos.x, py - this.bellPos.y) < 40) continue;
        if (Math.hypot(px - this.pondPos.x, py - this.pondPos.y) < 54) continue;
        if (Math.hypot(px - this.plazaPos.x, py - this.plazaPos.y) < 54) continue;
        if (this.lodges.some((l) => Math.hypot(px - l.x, py - l.y) < 30)) continue;
        if (this.brambles.some((b) => Math.hypot(px - b.x, py - b.y) < 24)) continue;
        this.trees.push({ x: px, y: py });
      }
    }

    this.nearby = this.findNearbyTarget();
  }

  private spawnPickup(kind: "timber" | "spark", x: number, y: number): void {
    this.pickups.push({ id: this.nextPickupId++, kind, x, y, bob: this.rand() * Math.PI * 2 });
  }

  private addScore(pts: number): void {
    this.score += pts;
    if (this.score > this.best) this.best = this.score;
  }

  private pop(text: string, color: string, x: number, y: number): void {
    this.pops.push({ text, color, x, y, life: 68 });
  }

  private banner(text: string, color = "#fff2a0"): void {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerDuration = tickerDuration(text, Math.max(120, this.W - 16), 170);
    this.bannerTimer = this.bannerDuration;
  }

  private burst(x: number, y: number, color: string, count = 10): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + this.rand() * 0.4;
      const spd = 0.5 + this.rand() * 1.4;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.5,
        color,
        life: 26 + Math.floor(this.rand() * 16),
        maxLife: 42,
      });
    }
  }

  private unlockSecret(id: SecretId, pts: number, label: string, x: number, y: number): void {
    if (this.secrets.has(id)) return;
    this.secrets.add(id);
    this.addScore(pts);
    this.events.push("secret");
    this.banner(`SECRET: ${label} +${pts}`, "#fff2a0");
    this.pop(`SECRET +${pts}`, "#fff2a0", x, y - 16);
    this.burst(x, y, "#fff2a0", 16);
  }

  get causewayOpen(): boolean {
    return (this.phase === "night" && this.sluiceOpen) || this.secrets.has("causeway");
  }

  get workshopsCount(): number {
    return this.lodges.filter((l) => l.level >= 2).length;
  }

  get monumentsCount(): number {
    return this.lodges.filter((l) => l.level === 3).length;
  }

  get upgradedLodgesCount(): number {
    return this.workshopsCount;
  }

  getSecretList(): SecretInfo[] {
    return SECRET_DEFS.map((d) => ({ ...d, unlocked: this.secrets.has(d.id) }));
  }

  /** Button rect for top-right Field Log pill in screen pixels. */
  logButtonRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.rx - 44, y: f.top.y - 1, w: 44, h: 11 };
  }

  /** Button rect for top-right Sundial NEXT phase pill beside Field Log. */
  waitButtonRect(): Rect {
    const lb = this.logButtonRect();
    return { x: lb.x - 34, y: lb.y, w: 32, h: lb.h };
  }

  /** Button rect for bottom centered contextual ACT pill in screen pixels. */
  actButtonRect(): Rect {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(168, Math.max(96, f.content.rx - f.content.lx - 16));
    return { x: Math.round(f.content.cx - w / 2), y: f.bottom.y - 22, w, h: 20 };
  }

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    this.centerCamera();
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  private centerCamera(): void {
    const f = hudFrame(this.hud, this.W, this.H);
    this.camX = this.W >= this.worldW
      ? Math.round((this.worldW - this.W) / 2)
      : clamp(Math.round(this.warden.x - f.content.cx), 0, this.worldW - this.W);
    this.camY = this.H >= this.worldH
      ? Math.round((this.worldH - this.H) / 2)
      : clamp(Math.round(this.warden.y - this.H / 2), 0, this.worldH - this.H);
  }

  /** Fast-forward cleanly to the start of the next clockwork phase (Dawn -> Noon -> Dusk -> Night). */
  waitToNextPhase(): boolean {
    if (this.state !== "play" || this.showLog) return false;
    const mod = this.cycleTick % CYCLE_FRAMES;
    const f = mod / CYCLE_FRAMES;
    const nextFrac = f < 0.15 ? 0.15 : f < 0.45 ? 0.45 : f < NIGHT_F ? NIGHT_F : 1;
    const delta = Math.max(1, Math.ceil(nextFrac * CYCLE_FRAMES) - mod + 2);
    this.advanceClock(delta);
    this.events.push("bell");
    this.rings.push({ x: this.sundialPos.x, y: this.sundialPos.y, r: 5, color: "#fff2a0", life: 36 });
    return true;
  }

  down(x: number, y: number): void {
    if (this.state === "title") {
      this.state = "play";
      this.events.push("start");
      this.banner("DAWN BREAKS OVER BASECAMP", "#a8f4e8");
      return;
    }
    if (this.state !== "play") return;

    const lb = this.logButtonRect();
    if (x >= lb.x - 4 && x <= lb.x + lb.w + 4 && y >= lb.y - 4 && y <= lb.y + lb.h + 4) {
      this.showLog = !this.showLog;
      this.events.push("log");
      return;
    }

    if (this.showLog) {
      this.showLog = false;
      this.events.push("log");
      return;
    }

    const wb = this.waitButtonRect();
    if (x >= wb.x - 3 && x <= wb.x + wb.w + 3 && y >= wb.y - 4 && y <= wb.y + wb.h + 4) {
      this.waitToNextPhase();
      return;
    }

    const ab = this.actButtonRect();
    if (this.nearby && x >= ab.x - 6 && x <= ab.x + ab.w + 6 && y >= ab.y - 6 && y <= ab.y + ab.h + 6) {
      this.interact();
      return;
    }

    // Direct tap on the nearby highlighted object in world space
    const wx = x + this.camX;
    const wy = y + this.camY;
    if (this.nearby && Math.hypot(wx - this.nearby.x, wy - this.nearby.y) <= 22) {
      this.interact();
      return;
    }

    this.dragOrigin = { x, y };
    this.dragCurrent = { x, y };
    this.dragMoved = false;
  }

  move(x: number, y: number): void {
    if (this.state !== "play" || this.showLog || !this.dragOrigin) return;
    this.dragCurrent = { x, y };
    if (Math.hypot(x - this.dragOrigin.x, y - this.dragOrigin.y) >= 6) {
      this.dragMoved = true;
      this.walkTarget = null;
    }
  }

  up(): void {
    if (this.state === "play" && !this.showLog && this.dragOrigin && !this.dragMoved) {
      this.walkTarget = {
        x: clamp(this.dragOrigin.x + this.camX, 24, this.worldW - 24),
        y: clamp(this.dragOrigin.y + this.camY, 30, this.worldH - 24),
      };
    }
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  cancel(): void {
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
    this.walkTarget = null;
  }

  setKey(code: string, isDown: boolean): boolean {
    if (isDown && this.state === "title") {
      if (code === "Space" || code === "Enter") {
        this.state = "play";
        this.events.push("start");
        this.banner("DAWN BREAKS OVER BASECAMP", "#a8f4e8");
        return true;
      }
      return false;
    }
    if (this.state !== "play") return false;

    if (isDown && (code === "KeyL" || code === "Tab")) {
      this.showLog = !this.showLog;
      this.events.push("log");
      return true;
    }

    if (isDown && code === "KeyT") {
      return this.waitToNextPhase();
    }

    if (isDown && code === "Escape") {
      if (this.showLog) {
        this.showLog = false;
        this.events.push("log");
        return true;
      }
      return false;
    }

    if (isDown && (code === "Space" || code === "Enter" || code === "KeyE")) {
      if (this.showLog) {
        this.showLog = false;
        this.events.push("log");
        return true;
      }
      return this.interact();
    }

    if (
      code === "ArrowUp" ||
      code === "ArrowDown" ||
      code === "ArrowLeft" ||
      code === "ArrowRight" ||
      code === "KeyW" ||
      code === "KeyA" ||
      code === "KeyS" ||
      code === "KeyD"
    ) {
      if (isDown) {
        this.keys.add(code);
        this.walkTarget = null;
      } else {
        this.keys.delete(code);
      }
      return true;
    }

    return false;
  }

  /** Advance clockwork time directly (also useful for deterministic testing). */
  advanceClock(frames: number): void {
    const prevPhase = this.phase;
    const prevCycle = Math.floor(this.cycleTick / CYCLE_FRAMES);
    this.cycleTick += frames;
    const nextCycle = Math.floor(this.cycleTick / CYCLE_FRAMES);
    if (nextCycle > prevCycle) {
      for (let c = prevCycle; c < nextCycle; c++) {
        this.onDawnReset();
      }
    }
    const nextPhase = phaseAt(this.cycleTick);
    if (nextPhase !== prevPhase) {
      this.phase = nextPhase;
      this.onPhaseEnter(nextPhase);
    }
  }

  private onPhaseEnter(p: ClockPhase): void {
    this.events.push("phase");
    if (p === "noon") this.banner("HIGH NOON · BUILD WORKSHOPS & ARCHIVES", "#fff2a0");
    if (p === "dusk") this.banner("DUSK · THE EAST BRONZE BELL RESONATES", "#ff9e44");
    if (p === "night") {
      this.banner(
        this.sluiceOpen ? "NIGHT · FIREFLIES RISE · POND STONES BARE" : "NIGHT · LANTERNS LIT ACROSS THE VALLEY",
        "#8fb8ff",
      );
    }
  }

  private onDawnReset(): void {
    this.day++;
    this.duskBellRung = false;
    this.radioTuned = false;

    // Workshops turn out timber; Archive Monuments turn out both timber and sparks.
    for (const l of this.lodges) {
      if (l.level >= 2 && this.pickups.length < 22) {
        this.spawnPickup("timber", l.x + (this.rand() - 0.5) * 18, l.y + 20);
      }
      if (l.level === 3 && this.pickups.length < 22) {
        this.spawnPickup("spark", l.x + (this.rand() - 0.5) * 16, l.y + 18);
      }
    }
    // Gentle deadfall around the outer meadow so timber never runs dry.
    for (let i = 0; i < 2 && this.pickups.length < 22; i++) {
      const a = this.rand() * Math.PI * 2;
      this.spawnPickup(
        "timber",
        clamp(this.plazaPos.x + Math.cos(a) * 145, 38, this.worldW - 38),
        clamp(this.plazaPos.y + Math.sin(a) * 135, 48, this.worldH - 38),
      );
    }
    // Regrow 1-2 cleared brambles at dawn so tasks can keep supplying sparks & timber.
    const cleared = this.brambles.filter((b) => b.cleared);
    const regrow = Math.min(2, cleared.length);
    for (let i = 0; i < regrow; i++) {
      cleared.splice(Math.floor(this.rand() * cleared.length), 1)[0].cleared = false;
    }
    if (!this.secrets.has("causeway")) {
      this.sluiceOpen = false;
    }
    this.banner(`DAY ${this.day} · DAWN · NEW RESOURCES AT LODGES`, "#a8f4e8");
  }

  private findNearbyTarget(): InteractTarget | null {
    const wx = this.warden.x;
    const wy = this.warden.y;
    const candidates: { dist: number; t: InteractTarget }[] = [];
    const push = (dist: number, maxR: number, t: InteractTarget) => {
      if (dist <= maxR) candidates.push({ dist, t });
    };

    for (const b of this.brambles) {
      if (b.cleared) continue;
      push(Math.hypot(wx - b.x, wy - b.y), 26, {
        kind: "bramble",
        id: b.id,
        x: b.x,
        y: b.y,
        prompt: "CLEAR BRAMBLE",
        urgent: true,
      });
    }

    for (const l of this.lodges) {
      if (l.level === 1 && this.timber >= UPGRADE_TIMBER) {
        push(Math.hypot(wx - l.x, wy - l.y), 30, {
          kind: "lodge",
          id: l.id,
          x: l.x,
          y: l.y,
          prompt: `BUILD WORKSHOP (${UPGRADE_TIMBER} WOOD)`,
          urgent: true,
        });
      } else if (l.level === 2 && this.timber >= MONUMENT_TIMBER && this.sparks >= MONUMENT_SPARKS) {
        push(Math.hypot(wx - l.x, wy - l.y), 30, {
          kind: "lodge",
          id: l.id,
          x: l.x,
          y: l.y,
          prompt: `RAISE ARCHIVE (${MONUMENT_TIMBER}W ${MONUMENT_SPARKS}SP)`,
          urgent: true,
        });
      }
    }

    if (this.causewayOpen && !this.chestOpened) {
      push(Math.hypot(wx - this.chestPos.x, wy - this.chestPos.y), 26, {
        kind: "chest",
        id: "chest",
        x: this.chestPos.x,
        y: this.chestPos.y,
        prompt: "OPEN SUNKEN CHEST",
        urgent: true,
      });
    }

    push(Math.hypot(wx - this.sundialPos.x, wy - this.sundialPos.y), 24, {
      kind: "sundial",
      id: "sundial",
      x: this.sundialPos.x,
      y: this.sundialPos.y,
      prompt: "ADVANCE SUNDIAL",
    });

    push(Math.hypot(wx - this.sluicePos.x, wy - this.sluicePos.y), 28, {
      kind: "sluice",
      id: "sluice",
      x: this.sluicePos.x,
      y: this.sluicePos.y,
      prompt: this.sluiceOpen ? "CLOSE SLUICE" : "OPEN MILL SLUICE",
    });

    push(Math.hypot(wx - this.bellPos.x, wy - this.bellPos.y), 28, {
      kind: "bell",
      id: "bell",
      x: this.bellPos.x,
      y: this.bellPos.y,
      prompt: this.phase === "dusk" ? "RING DUSK BELL" : "RING BRONZE BELL",
      urgent: this.phase === "dusk" && !this.duskBellRung,
    });

    push(Math.hypot(wx - this.radioPos.x, wy - this.radioPos.y), 28, {
      kind: "radio",
      id: "radio",
      x: this.radioPos.x,
      y: this.radioPos.y,
      prompt: this.duskBellRung && !this.radioTuned ? "TUNE DUSK SIGNAL" : "INSPECT TOWER",
      urgent: this.duskBellRung && !this.radioTuned,
    });

    push(Math.hypot(wx - this.cairnPos.x, wy - this.cairnPos.y), 28, {
      kind: "cairn",
      id: "cairn",
      x: this.cairnPos.x,
      y: this.cairnPos.y,
      prompt: this.cairnAwakened ? "VALLEY BEACON" : "AWAKEN CAIRN",
      urgent: !this.cairnAwakened && this.sparks >= 3 && this.secrets.size >= 2,
    });

    for (const s of this.settlers) {
      push(Math.hypot(wx - s.x, wy - s.y), 22, {
        kind: "settler",
        id: s.lodgeId,
        x: s.x,
        y: s.y,
        prompt: `TALK: ${s.name}`,
      });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => Number(Boolean(b.t.urgent)) - Number(Boolean(a.t.urgent)) || a.dist - b.dist);
    return candidates[0].t;
  }

  /** Perform the contextual action for `this.nearby`. Returns true if an action fired. */
  interact(): boolean {
    if (this.state !== "play") return false;
    const t = this.nearby ?? this.findNearbyTarget();
    if (!t) return false;

    switch (t.kind) {
      case "bramble": {
        const b = this.brambles.find((item) => item.id === t.id && !item.cleared);
        if (!b) return false;
        b.cleared = true;
        const pts = b.overdue ? 80 : 50;
        this.addScore(pts);
        this.events.push("chop");
        this.pop(`CLEARED +${pts}`, "#7cc46a", b.x, b.y - 10);
        this.burst(b.x, b.y, "#c45aa8", 10);
        this.spawnPickup("timber", b.x - 4, b.y + 4);
        if (b.overdue || this.rand() < 0.5) this.spawnPickup("spark", b.x + 6, b.y - 2);
        return true;
      }

      case "lodge": {
        const l = this.lodges.find((item) => item.id === t.id && item.level < 3);
        if (!l) return false;
        if (l.level === 1 && this.timber >= UPGRADE_TIMBER) {
          this.timber -= UPGRADE_TIMBER;
          l.level = 2;
          this.addScore(150);
          this.events.push("build");
          this.pop(`${l.project.name.slice(0, 10)} LVL 2!`, l.project.accent, l.x, l.y - 14);
          this.burst(l.x, l.y, l.project.accent, 14);
          this.spawnPickup("spark", l.x, l.y + 18);
          const goal = Math.min(this.lodges.length, 3);
          if (this.workshopsCount >= goal) {
            this.unlockSecret("workshops", 250, "THRIVING VALLEY", l.x, l.y);
          }
          return true;
        }
        if (l.level === 2 && this.timber >= MONUMENT_TIMBER && this.sparks >= MONUMENT_SPARKS) {
          this.timber -= MONUMENT_TIMBER;
          this.sparks -= MONUMENT_SPARKS;
          l.level = 3;
          this.addScore(250);
          this.events.push("build");
          const lore = l.topNoteTitle ? `ARCHIVE: ${l.topNoteTitle.slice(0, 14)}` : `${l.project.name.slice(0, 10)} ARCHIVE!`;
          this.pop(lore, "#fff2a0", l.x, l.y - 16);
          this.burst(l.x, l.y, "#fff2a0", 18);
          this.unlockSecret("monument", 250, "VALLEY ARCHIVE", l.x, l.y);
          return true;
        }
        return false;
      }

      case "sundial": {
        return this.waitToNextPhase();
      }

      case "sluice": {
        this.sluiceOpen = !this.sluiceOpen;
        this.events.push("sluice");
        this.burst(this.sluicePos.x, this.sluicePos.y, "#47a3e6", 8);
        this.pop(this.sluiceOpen ? "CREEK DIVERTED" : "SLUICE CLOSED", "#47a3e6", this.sluicePos.x, this.sluicePos.y - 12);
        if (this.sluiceOpen) {
          this.banner("MILL SLUICE OPEN · CHECK SE POND AT NIGHT", "#47a3e6");
        }
        return true;
      }

      case "bell": {
        if (this.bellCooldown > 0) return false;
        this.bellCooldown = 40;
        this.events.push("bell");
        this.rings.push({ x: this.bellPos.x, y: this.bellPos.y, r: 6, color: "#fff2a0", life: 45 });
        if (this.phase === "dusk") {
          this.duskBellRung = true;
          this.addScore(80);
          this.pop("DUSK CHIME +80", "#fff2a0", this.bellPos.x, this.bellPos.y - 14);
          this.banner("BELL RESONATES TO SW RADIO TOWER!", "#ff9e44");
        } else {
          this.pop("CLANG! TRY AT DUSK", "#e3a23b", this.bellPos.x, this.bellPos.y - 12);
        }
        return true;
      }

      case "radio": {
        if (this.duskBellRung && !this.radioTuned) {
          this.radioTuned = true;
          this.sparks += 2;
          this.events.push("spark");
          this.rings.push({ x: this.radioPos.x, y: this.radioPos.y, r: 5, color: "#2ec4b6", life: 45 });
          this.unlockSecret("dusk-bell", 350, "DUSK BROADCAST", this.radioPos.x, this.radioPos.y);
        } else if (this.secrets.has("dusk-bell")) {
          this.pop("SIGNAL LOCKED", "#2ec4b6", this.radioPos.x, this.radioPos.y - 12);
        } else {
          this.pop("NEEDS DUSK BELL ECHO", "#8fb8ff", this.radioPos.x, this.radioPos.y - 12);
        }
        return true;
      }

      case "chest": {
        if (!this.causewayOpen || this.chestOpened) return false;
        this.chestOpened = true;
        this.sparks += 2;
        this.timber += 1;
        this.unlockSecret("causeway", 300, "SUNKEN RELIC", this.chestPos.x, this.chestPos.y);
        return true;
      }

      case "cairn": {
        if (this.cairnAwakened) {
          this.pop("VALLEY BEACON SHINES", "#a8f4e8", this.cairnPos.x, this.cairnPos.y - 14);
          return true;
        }
        if (this.sparks >= 3 && this.secrets.size >= 2) {
          this.sparks -= 3;
          this.cairnAwakened = true;
          this.auroraTimer = 480;
          this.unlockSecret("cairn", 600, "THE FIFTH CAIRN!", this.cairnPos.x, this.cairnPos.y);
          this.banner("VALLEY AWAKENED! AURORA OVER BASECAMP", "#a8f4e8");
        } else {
          this.pop(`NEED 3 SPARKS (${this.sparks}/3) & 2 SECRETS`, "#c7e4ff", this.cairnPos.x, this.cairnPos.y - 14);
        }
        return true;
      }

      case "settler": {
        const s = this.settlers.find((item) => item.lodgeId === t.id);
        if (!s) return false;
        if (s.sayTimer > 0 && textWidth(s.say) > 104) return false;
        s.say = this.settlerHint(s);
        s.sayDuration = tickerDuration(s.say, 104, 180);
        s.sayTimer = s.sayDuration;
        this.events.push("log");
        return true;
      }

      default:
        return false;
    }
  }

  private settlerHint(s: BasecampSettler): string {
    const lodge = this.lodges.find((l) => l.id === s.lodgeId);
    if (lodge && lodge.level === 1 && this.timber >= UPGRADE_TIMBER) {
      return `UPGRADE ${s.name} TO WORKSHOP!`;
    }
    if (lodge && lodge.level === 2 && this.timber >= MONUMENT_TIMBER && this.sparks >= MONUMENT_SPARKS) {
      return `RAISE ${s.name} INTO AN ARCHIVE!`;
    }
    if (lodge && lodge.level === 3 && lodge.topNoteTitle) {
      return `ARCHIVE READS: ${lodge.topNoteTitle.slice(0, 18)}`;
    }
    switch (this.phase) {
      case "dawn":
        return !this.sluiceOpen ? "OPEN THE NW SLUICE FOR TONIGHT" : "TIMBER GROWS BY EVERY LODGE";
      case "noon":
        return "CHECK THE SUNDIAL TO STEP FORWARD";
      case "dusk":
        return !this.duskBellRung ? "RING EAST BELL FOR SW RADIO ECHO!" : "TUNE THE SW RADIO TOWER NOW!";
      case "night":
        return this.sluiceOpen ? "THE SE POND STONES ARE BARE" : "FIREFLIES DANCE IN THE GLADE";
    }
  }

  private blockedAt(x: number, y: number): boolean {
    if (x < 18 || x > this.worldW - 18 || y < 22 || y > this.worldH - 18) return true;
    // South-east pond blocks walking unless causeway stepping stones are raised
    if (!this.causewayOpen && Math.hypot(x - this.pondPos.x, y - this.pondPos.y) < 34) {
      const w = this.warden;
      if (Math.hypot(w.x - this.pondPos.x, w.y - this.pondPos.y) >= 34 || Math.hypot(x - this.pondPos.x, y - this.pondPos.y) < Math.hypot(w.x - this.pondPos.x, w.y - this.pondPos.y)) {
        return true;
      }
    }
    if (Math.hypot(x - this.plazaPos.x, y - this.plazaPos.y) < 11) return true;
    if (Math.hypot(x - this.sundialPos.x, y - this.sundialPos.y) < 8) return true;
    if (Math.hypot(x - this.cairnPos.x, y - this.cairnPos.y) < 10) return true;
    if (Math.hypot(x - this.sluicePos.x, y - this.sluicePos.y) < 9) return true;
    if (Math.hypot(x - this.bellPos.x, y - this.bellPos.y) < 9) return true;
    if (Math.hypot(x - this.radioPos.x, y - this.radioPos.y) < 9) return true;
    for (const l of this.lodges) {
      if (Math.hypot(x - l.x, y - l.y) < 11) return true;
    }
    for (const tr of this.trees) {
      if (Math.hypot(x - tr.x, y - tr.y) < 6) return true;
    }
    return false;
  }

  private stepWarden(): void {
    let dx = 0;
    let dy = 0;
    if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) dx -= 1;
    if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) dx += 1;
    if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) dy -= 1;
    if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) dy += 1;

    if (dx === 0 && dy === 0 && this.dragOrigin && this.dragCurrent && this.dragMoved) {
      const vx = this.dragCurrent.x - this.dragOrigin.x;
      const vy = this.dragCurrent.y - this.dragOrigin.y;
      const len = Math.hypot(vx, vy);
      if (len > 4) {
        dx = vx / len;
        dy = vy / len;
      }
    } else if (dx === 0 && dy === 0 && this.walkTarget) {
      const vx = this.walkTarget.x - this.warden.x;
      const vy = this.walkTarget.y - this.warden.y;
      const len = Math.hypot(vx, vy);
      if (len > 3) {
        dx = vx / len;
        dy = vy / len;
      } else {
        this.walkTarget = null;
      }
    }

    const len = Math.hypot(dx, dy);
    const spd = 1.65;
    if (len > 0.01) {
      const nx = (dx / len) * spd;
      const ny = (dy / len) * spd;
      const candX = this.warden.x + nx;
      const candY = this.warden.y + ny;
      let moved = false;
      if (!this.blockedAt(candX, this.warden.y)) {
        this.warden.x = candX;
        moved = true;
      }
      if (!this.blockedAt(this.warden.x, candY)) {
        this.warden.y = candY;
        moved = true;
      }
      if (!moved) this.walkTarget = null;
      this.warden.a = Math.atan2(ny, nx) + Math.PI / 2;
      this.warden.walkPhase += 0.22;
      if (this.t % 18 === 0) this.events.push("step");
    } else {
      this.warden.walkPhase *= 0.8;
    }

    // Auto-collect timber & sparks
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.bob += 0.08;
      if (Math.hypot(this.warden.x - p.x, this.warden.y - p.y) <= 16) {
        this.pickups.splice(i, 1);
        if (p.kind === "timber") {
          this.timber++;
          this.addScore(25);
          this.events.push("chop");
          this.pop("+1 WOOD", "#d9b078", p.x, p.y - 10);
        } else {
          this.sparks++;
          this.addScore(40);
          this.events.push("spark");
          this.pop("+1 SPARK", "#fff2a0", p.x, p.y - 10);
        }
        this.burst(p.x, p.y, p.kind === "spark" ? "#fff2a0" : "#d9b078", 6);
      }
    }
  }

  private stepSettlers(): void {
    for (let i = 0; i < this.settlers.length; i++) {
      const s = this.settlers[i];
      if (s.sayTimer > 0) s.sayTimer--;
      let tx = s.homeX;
      let ty = s.homeY;
      if (this.phase === "dawn") {
        if (i === 0) {
          tx = this.sluicePos.x + 14;
          ty = this.sluicePos.y + 18;
        } else {
          tx = s.homeX + Math.sin(this.t * 0.015 + i) * 14;
          ty = s.homeY + 10;
        }
      } else if (this.phase === "noon") {
        const ang = (Math.PI * 2 * i) / Math.max(1, this.settlers.length) + this.t * 0.004;
        tx = this.plazaPos.x + Math.cos(ang) * 30;
        ty = this.plazaPos.y + Math.sin(ang) * 26;
      } else if (this.phase === "dusk") {
        if (i === 1 % this.settlers.length) {
          tx = this.bellPos.x - 16;
          ty = this.bellPos.y + 12;
        } else if (i === 2 % this.settlers.length) {
          tx = this.radioPos.x + 18;
          ty = this.radioPos.y - 8;
        }
      } else {
        const lodge = this.lodges.find((l) => l.id === s.lodgeId);
        const ang = (Math.PI * 2 * i) / Math.max(1, this.settlers.length);
        if (lodge && lodge.level >= 2) {
          tx = lodge.x + Math.cos(this.t * 0.02 + i) * 14;
          ty = lodge.y + 12 + Math.sin(this.t * 0.02 + i) * 6;
        } else {
          tx = this.plazaPos.x + Math.cos(ang) * 22;
          ty = this.plazaPos.y + Math.sin(ang) * 20;
        }
      }

      const vx = tx - s.x;
      const vy = ty - s.y;
      const d = Math.hypot(vx, vy);
      if (d > 2) {
        const spd = 0.55;
        s.x += (vx / d) * spd;
        s.y += (vy / d) * spd;
        s.a = Math.atan2(vy, vx) + Math.PI / 2;
      }
    }
  }

  step(): void {
    this.t++;
    this.shake = this.calm ? 0 : Math.max(0, this.shake - 0.2);
    if (this.bellCooldown > 0) this.bellCooldown--;
    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.auroraTimer > 0) this.auroraTimer--;

    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.y -= 0.18;
      if (--p.life <= 0) this.pops.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.04;
      if (--p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += 1.6;
      if (--r.life <= 0) this.rings.splice(i, 1);
    }

    if (this.state === "title") {
      this.stepSettlers();
      this.centerCamera();
      return;
    }

    if (this.state !== "play") {
      this.stepSettlers();
      this.centerCamera();
      return;
    }

    if (!this.showLog) {
      this.advanceClock(1);
      this.stepWarden();
      this.stepSettlers();
    }
    this.nearby = this.findNearbyTarget();
    this.centerCamera();
  }
}
