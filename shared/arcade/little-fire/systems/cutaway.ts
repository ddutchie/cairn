/**
 * Event cutaways: camera fly-out to a boss, falling meteor, burning village,
 * cavern reveal, or dawn horizon while the world holds still.
 */
import type { SeededRandom } from "../../pixel/terrain";
import type { StoryCard } from "../sim";

export interface Cutaway {
  kind: "boss" | "meteor" | "village" | "cavern" | "dawn" | "tree";
  card?: StoryCard;
  foeId?: number;
  x: number;
  y: number;
  z: number;
  t: number;
  len: number;
  /** The card has been shown over the held shot: once it closes, the camera flies straight back. */
  shown?: boolean;
}

/**
 * When a village or cavern cutaway opens its card, in ticks: once the camera has arrived (and, at the
 * cavern, the dust of its stirring has settled), so the card reads over the place it is about.
 */
const CARD_AT = { village: 72, cavern: 56 } as const;
/** Cutaway lengths in ticks, and where in a meteor's the rock lands (a share of its length). */
export const CUTAWAY_TICKS = { boss: 120, meteor: 196, village: 194, cavern: 134, dawn: 134, tree: 210 } as const;
export const METEOR_IMPACT_AT = 0.5;
/** When the World Tree's root starts to break the ground in its cutaway, and how long it takes to stand. */
export const TREE_RISE = { at: 44, len: 84 } as const;
export const METEOR_APPROACH = { x: 94, y: 32, z: 120 } as const;

export interface CutawayCtx {
  readonly calm: boolean;
  readonly state: string;
  readonly storyCard: StoryCard | null;
  readonly oathChoices: unknown;
  readonly npcUnlock: unknown;
  readonly rand: SeededRandom;
  readonly events: string[];
  shake: number;
  flash: number;
  addScorch(x: number, y: number, r: number, life: number): void;
  burst(x: number, y: number, z: number, color: string, count: number): void;
  dust(x: number, y: number, z: number, color: string, count: number, scale?: number): void;
  openStoryCard(card: StoryCard): void;
  stepStoryScroll(): void;
}

export class CutawaySystem {
  active: Cutaway | null = null;

  constructor(private readonly ctx: CutawayCtx) {}

  reset(): void {
    this.active = null;
  }

  /**
   * Fly the camera to (x, y, z) and back, holding the world. None under Reduce
   * Motion, or over a card or choice already up.
   */
  start(kind: Cutaway["kind"], x: number, y: number, z: number, details?: Pick<Cutaway, "card" | "foeId">): boolean {
    if (this.ctx.calm || this.ctx.state !== "play" || this.active || this.ctx.storyCard || this.ctx.oathChoices || this.ctx.npcUnlock) return false;
    this.active = { kind, x, y, z, t: 0, len: CUTAWAY_TICKS[kind], ...details };
    return true;
  }

  /**
   * How far the camera is out at the cutaway (0 at the hero, 1 there): it flies
   * out over the first fifth, holds, and flies back over the last fifth.
   */
  get blend(): number {
    const c = this.active;
    if (!c) return 0;
    const u = c.t / c.len;
    const k = u < 0.2 ? u / 0.2 : u > 0.8 ? (1 - u) / 0.2 : 1;
    return k * k * (3 - 2 * k);
  }

  /**
   * Where the run's first meteor is in its fall, while the cutaway shows it: it
   * comes in steep from up-sky and speeds up. `u` runs 0..1 to the impact; null
   * once it has landed (or with no meteor falling).
   */
  meteorFall(): { x: number; y: number; z: number; u: number } | null {
    const c = this.active;
    if (!c || c.kind !== "meteor") return null;
    const impact = Math.round(c.len * METEOR_IMPACT_AT);
    if (c.t >= impact) return null;
    const u = c.t / impact, k = u * u;
    return {
      x: c.x + METEOR_APPROACH.x * (1 - k),
      y: c.y + METEOR_APPROACH.y * (1 - k),
      z: c.z + 6 + METEOR_APPROACH.z * (1 - k),
      u,
    };
  }

  /** How far the World Tree's root has risen, 0..1: all the way but in its own cutaway. */
  get treeRisen(): number {
    const c = this.active;
    if (c?.kind !== "tree") return 1;
    const u = Math.min(1, Math.max(0, (c.t - TREE_RISE.at) / TREE_RISE.len));
    return 1 - (1 - u) ** 3;
  }

  /** Cut the trip short: the camera comes straight back. */
  skip(): void {
    const c = this.active;
    if (!c) return;
    // A meteor cut short still lands, so its crater and scorch are there to find.
    if (c.kind === "meteor" && c.t < Math.round(c.len * METEOR_IMPACT_AT)) this.meteorLands(c);
    this.finish(c);
  }

  step(): void {
    const c = this.active;
    if (!c) return;
    if (this.ctx.calm) {
      this.skip();
      return;
    }
    if (this.ctx.storyCard) {
      this.ctx.stepStoryScroll();
      return;
    }
    // The card was read over the shot: head back now rather than hold on it again.
    if (c.shown) {
      c.t = Math.max(c.t, Math.round(c.len * 0.8));
      c.shown = false;
    }
    c.t++;
    if ((c.kind === "village" || c.kind === "cavern") && c.card && c.t >= CARD_AT[c.kind]) {
      this.ctx.openStoryCard(c.card);
      c.card = undefined;
      c.shown = true;
    }
    if (c.kind === "meteor" && c.t === Math.round(c.len * METEOR_IMPACT_AT)) this.meteorLands(c);
    if ((c.kind === "cavern" || c.foeId !== undefined) && c.t === 28) {
      const randomState = this.ctx.rand.state;
      this.ctx.dust(c.x, c.y, c.z - 6, "#a0907c", 20, 1.5);
      this.ctx.rand.state = randomState;
      this.ctx.shake = Math.max(this.ctx.shake, 3);
    }
    if (c.kind === "tree") this.treeBreaksGround(c);
    if (c.t >= c.len) this.finish(c);
  }

  private finish(c: Cutaway): void {
    this.active = null;
    if (c.card && !this.ctx.storyCard) this.ctx.openStoryCard(c.card);
  }

  private treeBreaksGround(c: Cutaway): void {
    const since = c.t - TREE_RISE.at;
    if (since === 0) this.ctx.events.push("tree-rise", "sting-cave");
    if (since < 0 || since > TREE_RISE.len * 0.7 || since % 12) return;
    const randomState = this.ctx.rand.state;
    this.ctx.dust(c.x + (since % 24 ? 18 : -18), c.y + 6, c.z, "#a0907c", 14, 1.6);
    this.ctx.rand.state = randomState;
    this.ctx.shake = Math.max(this.ctx.shake, 3);
  }

  private meteorLands(c: Cutaway): void {
    this.ctx.addScorch(c.x, c.y, 30, 2400);
    if (this.ctx.calm) return;
    this.ctx.shake = Math.max(this.ctx.shake, 5);
    this.ctx.flash = Math.max(this.ctx.flash, 6);
    const randomState = this.ctx.rand.state;
    this.ctx.burst(c.x, c.y, c.z + 6, "#ff9e44", 26);
    this.ctx.rand.state = randomState;
    this.ctx.events.push("sting-boss");
  }
}
