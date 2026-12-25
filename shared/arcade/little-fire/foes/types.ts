/**
 * One definition per foe kind: its tuning, its rig and look, and the hooks
 * that give it behaviour. The shared foe loop in `systems/foes.ts` (steering, separation,
 * wound-up strikes, fire attacks) calls the hooks at fixed points each tick, and
 * the renderer calls the visual hooks. A kind with no hook for a point gets the
 * shared behaviour there.
 *
 * Per-kind state lives in the foe's `brain`, created by `brain()` at spawn and
 * passed back to every hook, so `Enemy` doesn't collect every kind's fields.
 *
 * Determinism: hooks run in the same tick order the inline code did. A hook
 * must not draw from the sim's RNG unless the code it replaces did, at the same
 * point, or every seeded world changes.
 */
import type { HumanoidSlots, PartSpec, RigKit, RigPose, ShatterStyle } from "../../pixel/rig";
import type { LittleFireCue } from "../../pixel/sound";
import type { FoeKind, HeroClass } from "../models";
import type { Enemy, LittleFireEvent, Particle3D, PopText, Shockwave } from "../sim";

export type FoeCue = LittleFireCue["event"];

/** The numbers a kind is balanced by. */
export interface FoeTuning {
  /** Max HP at a night's threat level: `hp[0] + threat × hp[1]`. */
  hp: readonly [base: number, perThreat: number];
  /** Base move speed (late nights add a little on top). */
  speed: number;
  /** Base damage per blow (scaled by night). */
  damage: number;
  /** Ticks of visible wind-up before a melee strike (0 strikes at once). */
  windup: number;
  /** Planted ticks including impact. Omit for foes with their own attack rhythm. */
  recovery?: number;
  /** How far a wound-up strike still reaches when it lands. */
  reach: number;
  /** Knockback ∝ 1/√mass. */
  mass: number;
  /** Score for a kill. */
  score: number;
  deathCue: FoeCue;
}

/** How the kind reads on screen. */
export interface FoeLook {
  /** Rig scale: small foes sit a little larger than their voxel size so they read at night. */
  rigScale: number;
  /** How far it flattens when struck (lighter kinds give more). */
  hitSquash: number;
  /** How its rig breaks apart on death. */
  deathStyle: ShatterStyle;
  /** The light its death throws: height above it, colour, strength, size and reach. */
  deathFlash?: { dz: number; rgb: readonly [number, number, number]; power: number; size: number; radius: number };
  /** The dark mark it leaves on the ground, if any. */
  decal?: { r: number; color: [number, number, number] };
  /** Health bar height above the foe and width (defaults 24 and 16). */
  bar?: { z?: number; w?: number };
}

/** How a kind's voxel model splits into rig parts. */
export interface FoeRigSpec {
  parts: PartSpec[];
  /** Unpadded voxel coordinates → part index, or −1 to drop the voxel. */
  classify(x: number, y: number, z: number): number;
  gait: "humanoid" | "quad" | "hover" | "winged";
}

/** The slice of the sim a behaviour may use. Kept narrow on purpose. */
export interface FoeCtx {
  readonly hero: { x: number; y: number; z: number; hp: number; hurtTimer: number };
  readonly fire: { x: number; y: number; fuel: number; hitNotice: number; hurtTimer: number };
  /** Reduce Motion: skip decorative particles and shake. */
  readonly calm: boolean;
  /** Animation clock. */
  readonly animT: number;
  readonly inCave: boolean;
  /** Fixed-step tick counter, and the day number. */
  readonly t: number;
  readonly day: number;
  readonly heroClass: HeroClass;
  /** Gameplay RNG (seeded): draw only where the inline code did. */
  rand(): number;
  particle(p: Particle3D): void;
  shockwave(w: Shockwave): void;
  /** Screen shake of at least this much (none in calm mode). */
  shake(amount: number): void;
  damageToHero(damage: number, classMultiplier: number): number;
  damageToFire(damage: number): number;
  knockHeroDown(fromX: number, fromY: number): void;
  emit(event: LittleFireEvent): void;
  endRun(reason: string, focus: "hero" | "fire"): void;
  banner(text: string, color: string): void;
  unlockForgedWeapon(): boolean;
  /** Scatter a log that later rots away. */
  dropWood(drop: { x: number; y: number; z: number; vx: number; vy: number; bob: number }): void;
  /** Keep an overworld coordinate inside the world (unchanged underground). */
  bound(v: number): number;
  /** Whether a flyer can cross this segment. Rock and closed gates stop it underground. */
  open(fromX: number, fromY: number, x: number, y: number): boolean;
  /** Whether a foe on foot can stand here. */
  standable(x: number, y: number): boolean;
  surfaceZ(x: number, y: number, z?: number): number;
  /** The hero has fallen and waits for a friend: the run goes on. */
  readonly heroDown: boolean;
  /** Do `work` with `hero` as each hero still standing, for a blow that covers ground. */
  eachStanding(work: () => void): void;
  /** A blow on the hero or the fire, with its screen shake. True when it ends the run. */
  strikeHero(damage: number, shake?: number): boolean;
  strikeFire(damage: number, shake?: number): boolean;
  soundAt(event: FoeCue, at: { x: number; y: number; z?: number }): void;
  burst(x: number, y: number, z: number, color: string, count: number): void;
  addScorch(x: number, y: number, r?: number, ttl?: number): void;
  readonly enemies: readonly Enemy[];
  pop(pop: PopText): void;
  /** Nothing solid between two points (always true above ground). */
  sighted(x0: number, y0: number, x1: number, y1: number): boolean;
  /** Look up a wanderer camp by id (for outer-camp raids). */
  campAt?(id: string): { name: string; fireX: number; fireY: number; stackFuel: number } | undefined;
}

/** Ground marks the renderer offers a tell. */
export interface FoeTellPaint {
  /** A flat quad from a to b, `p` the half-width offset (perpendicular). */
  lane(ax: number, ay: number, bx: number, by: number, px: number, py: number, r: number, g: number, b: number): void;
  ring(x: number, y: number, rIn: number, rOut: number, r: number, g: number, b: number, segs?: number): void;
}

export interface FoeRigShape {
  parts: number;
  slots: Partial<HumanoidSlots>;
}

/** This frame's gait inputs. */
export interface FoeMotion {
  ph: number;
  mv: number;
  flinch: number;
  calm: boolean;
  animT: number;
}

/** Where a foe goes instead of its target. One that `travels` crosses bridges to get there; one backing off stays on its bank. */
export interface HeldPoint { x: number; y: number; travels?: boolean }

export interface FoeArchetype<B = undefined> {
  kind: FoeKind;
  tuning: FoeTuning;
  look: FoeLook;
  /** How its voxel model splits into rig parts. */
  rig: FoeRigSpec;

  // ── Traits (the default applies where one is left out) ──
  /** A flyer: crosses water and rock, and cruises at this height. */
  flies?: number;
  /** Whether a task's title can ride on it (default true). */
  carriesTask?: boolean;
  /** Its label colour, over the task's. */
  accent?: string;
  /** Ticks after arriving before its first act. */
  firstAttackDelay?: number;
  /** Share of its damage a melee blow on the fire deals (default 0.78). */
  fireBite?: number;
  /** Weight in the sim's sense of nearby danger (default 1). */
  menace?: number;
  /** Its voice between attacks. */
  ambientCall: Extract<FoeCue, `foe-ambient-${string}`>;
  /** Chance it drops wood; "always" draws nothing from the RNG (default 0.28). */
  woodChance?: number | "always";
  /** Frames of hit-stop and the screen shake its death causes (default 2 and none). */
  /** `slowmo`: a kill shot's length in ticks (0 for none); bosses and champions have one by default. */
  killImpact?: { hitstop: number; shake?: number; slowmo?: number };

  // ── Sim hooks, in tick order ──
  /** New per-foe state, made at spawn. */
  brain?: (id: number) => B;
  /** Count the brain's timers down. Runs first every tick. */
  tick?: (b: B, t: number) => void;
  /** After a pending wound-up strike, before flying/boss logic: true holds the foe still this tick. */
  react?: (e: Enemy, b: B, ctx: FoeCtx) => boolean;
  /**
   * A kind that moves and fights its own way, in place of the shared walk below:
   * "done" ends its tick and "end" means the run is over. Cavern bosses skip it.
   */
  act?: (e: Enemy, b: B, ctx: FoeCtx, dHero: number, dFire: number) => "done" | "end" | undefined;
  /** Chase the hero (true) or the fire (false). "hold" ends the tick (a tell just began). */
  target?: (e: Enemy, b: B, ctx: FoeCtx, dHero: number, dFire: number) => boolean | "hold";
  /**
   * After choosing a target, for kinds that fight from a distance: "plant" holds
   * still (having acted if it was ready), a point moves it there, and
   * undefined closes in as usual.
   */
  holdRange?: (e: Enemy, b: B, ctx: FoeCtx, tx: number, ty: number, targetHero: boolean) => "plant" | HeldPoint | undefined;
  /** Move speed this tick, from `speed` (apply factors one at a time: order matters to the bit). */
  speed?: (e: Enemy, b: B, speed: number) => number;
  /** End movement abilities when the shared melee wind-up takes over. */
  beginMelee?: (b: B) => void;
  /** Mid-tell: ambient calls skip it and the renderer marks it. */
  telling?: (b: B) => boolean;

  /** Bend the chase heading (radians). `waypoint` is set while crossing a bridge or rounding rock. */
  heading?: (e: Enemy, b: B, angle: number, waypoint: boolean, dist: number) => number;
  /**
   * Scales walls: underground it may path over cliffs, and this eases its height
   * toward the ground under it instead of snapping there.
   */
  climb?: (e: Enemy, b: B, ground: number) => void;
  // ── Taking blows ──
  /** The Warden's shield bash breaks its own wind-up (beyond the shared `windup`); true when it did. */
  interrupt?: (e: Enemy, b: B) => boolean;
  /** Reduce (or not) a blow before it lands. */
  armor?: (e: Enemy, b: B, damage: number) => number;
  /** The hero's own blow landed. */
  struck?: (e: Enemy, b: B, ctx: FoeCtx) => void;
  /** It won't be knocked back right now. */
  unstoppable?: (e: Enemy, b: B) => boolean;
  /** After a blow's damage and sparks, dead or not. */
  wounded?: (e: Enemy, b: B, ctx: FoeCtx) => void;
  /** Its own kill announcement; true replaces the usual task or score pop. */
  slain?: (e: Enemy, ctx: FoeCtx) => boolean;
  /** Its own wood scatter, in place of the usual chance of one log. */
  loot?: (e: Enemy, ctx: FoeCtx) => void;
  /** The hero's aim passes it by right now (auto-target, aim assist, the axe, the blade's cleave). */
  ignored?: (b: B) => boolean;
  /** Foes don't jostle it right now. */
  braced?: (b: B) => boolean;
  /** What its death throws off. Without this it scorches the ground. */
  onDeath?: (e: Enemy, ctx: FoeCtx) => void;

  // ── Render hooks ──
  /** How it moves and holds itself: layered poses (`FoeAnim`). */
  anim?: FoeAnim<B>;
  /** Its own moves, for the model browser (the shared walk, wind-up, strike, flinch and death are added for every kind). */
  showcase?: FoeMove<B>[];
  /** How the browser holds its brain for the shared moves, when its spawn state is one of its own (a buried lurker). */
  /**
   * The viewer's STRIKE, for a kind whose strike is its own (`anim.ownStrike`) and so
   * ignores the shared `struck` follow-through the default clip sets.
   */
  showcaseStrike?: FoeMove<B>;
  showcaseRest?: (b: B) => void;
  /** Ground warnings drawn before the shockwaves and strike rings. */
  drawWarning?: (e: Enemy, b: B, paint: FoeTellPaint) => void;
  /** Radius of its soft ground shadow (default 6). */
  shadowRadius?: (e: Enemy, b: B) => number;
  /** Mid-act in a way that silences its ambient call (beyond `telling`). */
  busy?: (b: B) => boolean;
  /** Mark the ground for a tell (drawn with the other strike rings). */
  drawTell?: (e: Enemy, b: B, hero: { x: number; y: number }, paint: FoeTellPaint) => void;
}

/**
 * A registry entry with its brain type erased. Hooks take `never`, so callers
 * pass `e.brain as never`; each kind's own file stays fully typed.
 */
export type AnyFoeArchetype = Omit<FoeArchetype<never>, "brain"> & { brain?: (id: number) => unknown };

/**
 * A held full-body pose, such as a bone pile, a buried lurker or a titan's
 * slam. While one is active it overrides the base and action layers; a change
 * of `key` (in, out, or to another state) cross-fades over `blend` ticks.
 */
export interface FoeState {
  /** Names the state; a new key starts a cross-fade. */
  key: string;
  /** Ticks to cross-fade into this state (default `STATE_BLEND`); 0 snaps, for tells that must start on the beat. */
  blend?: number;
  /** Write the state's pose over the layers below it. */
  apply(pose: RigPose, kit: RigKit): void;
}

/**
 * A kind's animation, as layers built in this order by `evaluateFoe`:
 *
 * 1. **Base**: the gait (walk, trot, or `gait` for hovering and flapping kinds), legs held when `planted`,
 *    then `base` adjusts it (a crouch, a pounce lean).
 * 2. **Action**: the shared strike wind-up (arms up, or a whole-body `rearUp`), the shared follow-through
 *    once it lands (`struck`, unless `ownStrike`), then `action` (a cast).
 *    Skipped in calm mode.
 * 3. **State**: `state` returns a held full-body pose, cross-faded in and out.
 * 4. **Root**: `pitch` tilts the whole body, `squash` flattens it, `glow` brightens it.
 */
export interface FoeAnim<B> {
  /** Replace the default walk (or four-legged trot) with its own gait, and pitch the whole body. */
  gait?: (e: Enemy, b: B, rig: FoeRigShape, motion: FoeMotion) => { pose: RigPose; pitch: number };
  /** Stride rate when it differs from the default. */
  stride?: (b: B) => number | undefined;
  /** Legs still: no walk cycle this frame. */
  planted?: (b: B) => boolean;
  /** Adjust the base gait, before the wind-up is layered on. */
  base?: (e: Enemy, b: B, pose: RigPose, calm: boolean) => void;
  /** Its strike's follow-through is its own (in `action`), so the shared one is skipped. */
  ownStrike?: boolean;
  /** Its wind-up ends in a shot, not a blow (the browser aims it). */
  shoots?: boolean;
  /** For a kind with no arms to raise: how far its whole body lifts as it winds up. */
  rearUp?: number;
  /** Its own action over the strike wind-up (skipped in calm mode). */
  action?: (e: Enemy, b: B, pose: RigPose, kit: RigKit) => void;
  /** A held full-body state, or null. */
  state?: (e: Enemy, b: B) => FoeState | null;
  /** Pitch the whole body (skipped in calm mode). */
  pitch?: (e: Enemy, b: B, pitch: number) => number;
  /** Change the hit squash (1 is none). */
  squash?: (e: Enemy, b: B, squash: number) => number;
  /** Brighten its tint. */
  glow?: (e: Enemy, b: B) => number;
}

/** Ticks of the follow-through after a wound-up blow lands (visual only). */
export const STRIKE_TICKS = 10;

/** Use the same follow-through clock for pursuit and foot planting. */
export function recovering(e: Enemy, tuning: FoeTuning): boolean {
  return (e.struck ?? 0) > STRIKE_TICKS - (tuning.recovery ?? 0);
}

/**
 * A move the model browser can show: it sets the foe and its brain as if the
 * move were `u` of the way through (0 to 1). Only the browser calls it.
 */
export interface FoeMove<B> {
  name: string;
  ticks: number;
  /** Walk while it plays (default false). */
  moving?: boolean;
  at(e: Enemy, b: B, u: number): void;
}

/** Type a kind's definition, keeping its brain type for its own hooks. */
export function defineFoe<B = undefined>(def: FoeArchetype<B>): FoeArchetype<B> {
  return def;
}
