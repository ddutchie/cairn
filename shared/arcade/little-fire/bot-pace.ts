/**
 * Hands and eyes for a bot. Its mind picks afresh every tick, which no player can: this lets a
 * change of mind through only once it has lasted as long as a person takes to act on it, so a bot
 * torn between two foes stands or walks on instead of twitching, and it takes a breath between blows.
 */
import type { LittleFireSim } from "./sim";

type Spot = { x: number; y: number };
type Foe = LittleFireSim["enemies"][number];

/** Ticks (60 a second) to act on a new way to go, and to pull up. */
const REACT: Range = [7, 14], STOP: Range = [4, 6];
/** With a foe this close it acts sooner, and backs off for a good few steps. */
const CLOSE = 46, FLINCH: Range = [3, 7], BACK_OFF: Range = [12, 20];
/** Ticks between one blow and the next beyond the weapon's own, and to size up a foe just come in reach. */
const BREATH: Range = [3, 9], SIZE_UP: Range = [8, 16];
/** Ticks between deeds of the hands: feeding the fire, planting a torch. */
const DEED: Range = [18, 32];
/** Quiet for this long and the next foe is a new one. */
const LULL = 45;
/** A walk that ended this lately goes on without a pause to think. */
const FLOWS_ON = 6;

type Range = readonly [number, number];

/** How much nearer another foe has to be before a bot leaves the one it is on. */
const STICK = 14;

/** The nearest living foe, but the one already picked unless another is clearly nearer. */
export function nearestFoe(foes: readonly Foe[], to: Spot, picked: Foe | null): Foe | null {
  let best: Foe | null = null, least = Infinity;
  for (const foe of foes) {
    if (foe.hp <= 0) continue;
    const d = Math.hypot(foe.x - to.x, foe.y - to.y) - (foe === picked ? STICK : 0);
    if (d < least) { least = d; best = foe; }
  }
  return best;
}

/** Open ground a few steps off, away from `threat` and clear of the rest. `worse` marks a spot down. */
export function backOff(sim: LittleFireSim, threat: Spot, open: (x: number, y: number) => boolean, worse?: (at: Spot) => number): Spot {
  const h = sim.hero, away = Math.atan2(h.y - threat.y, h.x - threat.x);
  let best = -Infinity, target: Spot = { x: h.x, y: h.y };
  for (const turn of [0, -0.65, 0.65, -1.3, 1.3, -1.95, 1.95]) {
    const dx = Math.cos(away + turn), dy = Math.sin(away + turn), at = { x: h.x + dx * 24, y: h.y + dy * 24 };
    if (!open(at.x, at.y) || !open(h.x + dx * 8, h.y + dy * 8)) continue;
    let space = 90;
    for (const foe of sim.enemies) if (foe.hp > 0) space = Math.min(space, Math.hypot(foe.x - at.x, foe.y - at.y));
    const score = space - (worse?.(at) ?? 0);
    if (score > best) { best = score; target = at; }
  }
  return target;
}

export class BotPace {
  /** Where its mind wants to go, and where its feet are going. */
  private want: Spot | null = null;
  private held: Spot | null = null;
  private heading: Spot | null = null;
  private sinceWalk = 99;
  private doubt = 0;
  private patience = REACT[0];
  private cooldown = 0;
  private quiet = LULL;
  private nearest = Infinity;
  private hands = 0;
  private seed = 0;

  /** Before the mind chooses: hand it back what it wanted last, unless that walk is over. */
  begin(sim: LittleFireSim): void {
    this.seed ||= sim.players.findIndex(p => p.body === sim.hero) + 2;
    if (this.hands > 0) this.hands--;
    if (this.held && !sim.moveTarget) {
      if (this.want && Math.hypot(this.want.x - this.held.x, this.want.y - this.held.y) < 1) this.want = null;
      this.held = null;
      this.sinceWalk = 0;
    }
    sim.moveTarget = this.want;
    this.breathe(sim);
  }

  /** After it has: the feet follow once they would. */
  end(sim: LittleFireSim): void {
    const h = sim.hero, want = this.want = sim.moveTarget;
    this.sinceWalk++;
    const way = (to: Spot) => {
      const d = Math.hypot(to.x - h.x, to.y - h.y) || 1;
      return { x: (to.x - h.x) / d, y: (to.y - h.y) / d };
    };
    const to = want && way(want), from = this.held ? way(this.held) : this.sinceWalk <= FLOWS_ON ? this.heading : null;
    const turns = !!to && (!from || to.x * from.x + to.y * from.y < 0.2);
    if (turns || (!to && this.held)) {
      if (this.doubt === 0) this.patience = this.pick(this.nearest < CLOSE ? to ? FLINCH : BACK_OFF : to ? REACT : STOP);
      if (++this.doubt < this.patience) {
        sim.moveTarget = this.held;
        return;
      }
    } else if (this.doubt > 0) {
      // Not at once: a mind that goes back and forth does get somewhere.
      this.doubt = Math.max(0, this.doubt - 0.5);
    }
    if (turns || !to) this.doubt = 0;
    this.held = want;
    this.heading = to ?? this.heading;
    sim.moveTarget = want;
  }

  /** Whether the hands are free for a deed; they are then busy with it for a moment. */
  deed(): boolean {
    if (this.hands > 0) return false;
    this.hands = this.pick(DEED);
    return true;
  }

  private breathe(sim: LittleFireSim): void {
    const h = sim.hero, reach = sim.heroAttackRange + 8;
    if (h.attackCd > this.cooldown) h.attackCd += this.pick(BREATH);
    this.nearest = Infinity;
    for (const e of sim.enemies) if (e.hp > 0) this.nearest = Math.min(this.nearest, Math.hypot(e.x - h.x, e.y - h.y));
    if (this.nearest < reach) {
      if (this.quiet >= LULL) h.attackCd = Math.max(h.attackCd, this.pick(SIZE_UP));
      this.quiet = 0;
    } else this.quiet++;
    this.cooldown = h.attackCd;
  }

  /** Its own dice, so that a bot never moves the world's. */
  private pick([least, most]: Range): number {
    this.seed = (this.seed * 48271) % 2147483647;
    return least + (this.seed % (most - least + 1));
  }
}
