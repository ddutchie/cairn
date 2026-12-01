/**
 * What a Little Fire system may read and do on the sim. `LittleFireSim` builds
 * one `SimCtx` and hands it to every system it owns (see `penguins.ts`).
 *
 * Each system names the slice it uses with `Pick<SimCtx, ...>`, so its
 * dependencies are listed in one place and a test can pass a small fake.
 * Grow this interface when a system needs something new; don't hand a system
 * the whole sim.
 *
 * State members are live getters (the sim replaces arrays and objects on a
 * new run), and services are bound to the sim. Call `rand()` exactly where
 * the inline code did, or every seeded world changes.
 */
import type { LittleFireCue } from "../../pixel/sound";
import type {
  DayPhase, Enemy, LittleFireEvent, Particle3D, PopText, RimNomad, WandererCamp, WeatherKind,
} from "../sim";

export interface SimCtx {
  // ── Live state ──
  readonly hero: { x: number; y: number; z: number };
  readonly fire: { x: number; y: number; lit: boolean; fuel: number; maxFuel: number };
  readonly tent: { x: number; y: number };
  readonly enemies: readonly Enemy[];
  readonly npcs: readonly WandererCamp[];
  readonly rimNomad: RimNomad | null;
  readonly phase: DayPhase;
  readonly weather: WeatherKind;
  readonly snowCover: number;
  /** Reduce Motion: skip decorative particles and shake. */
  readonly calm: boolean;
  /** Fixed-step tick counter. */
  readonly t: number;

  // ── Outputs ──
  readonly events: LittleFireEvent[];
  readonly pops: PopText[];
  readonly particles: Particle3D[];

  // ── Services ──
  /** Gameplay RNG (seeded). */
  rand(): number;
  /** Sound-only RNG: never affects play, so it can be drawn freely. */
  soundRand(): number;
  nextId(): number;
  soundAt(event: LittleFireCue["event"], at: { x: number; y: number; z?: number }): void;
  burst(x: number, y: number, z: number, color: string, count: number): void;
  addScore(points: number): void;

  // ── World queries ──
  isWater(x: number, y: number): boolean;
  isEnemyBlocked(x: number, y: number): boolean;
  surfaceZ(x: number, y: number): number;
  riverCenterY(x: number): number;
}
