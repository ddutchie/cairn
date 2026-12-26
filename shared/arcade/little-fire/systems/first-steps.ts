/**
 * What a player is told to do in their first game on a device, one thing at a time: move, chop, feed the
 * fire. It only watches the run, so it asks for nothing already done, and it
 * is quiet from the first night on.
 */
import type { LittleFireSim } from "../sim";

export interface Goal {
  kind: "move" | "tree" | "wood" | "fire" | "aim";
  text: string;
  /** Where to go for it: pointed at in the world and on the compass. */
  spot?: { x: number; y: number; z: number; label: string };
}

/** Walked this far from where the run began, the player knows how. */
const MOVED = 16;
/** Dropped wood this near is worth pointing out. */
const DROP_NEAR = 90;
/** How long the run's aim stays up once the steps are done. */
const AIM_TICKS = 480;

type Run = Pick<LittleFireSim,
  | "state" | "cave" | "realm" | "day" | "phase" | "hero" | "fire" | "trees" | "drops" | "t"
  | "controllerMode" | "inputMode" | "canFeedFire" | "findActionTarget">;

const nearest = <T extends { x: number; y: number }>(from: { x: number; y: number }, of: readonly T[], within = Infinity): T | undefined => {
  let best: T | undefined, reach = within;
  for (const it of of) {
    const d = Math.hypot(it.x - from.x, it.y - from.y);
    if (d < reach) { reach = d; best = it; }
  }
  return best;
};

export class FirstSteps {
  goal: Goal | null = null;
  /** `on`: this is the first game on this device. */
  constructor(private readonly on: boolean) {}

  private start?: { x: number; y: number };
  private moved = false;
  private gathered = false;
  private fed = false;
  private wood = 0;
  private stoked = 0;
  private doneAt = -1;

  step(s: Run): void {
    if (!this.on || s.state !== "play") { this.goal = null; return; }
    const { hero, fire } = s;
    if (!this.start) {
      this.start = { x: hero.x, y: hero.y };
      this.wood = hero.wood;
      this.stoked = fire.stoked;
    }
    this.moved ||= Math.hypot(hero.x - this.start.x, hero.y - this.start.y) > MOVED;
    this.gathered ||= hero.wood > this.wood || hero.wood >= hero.maxWood;
    this.fed ||= fire.stoked > this.stoked;
    this.wood = hero.wood;
    this.stoked = fire.stoked;
    if (this.fed && this.gathered && this.doneAt < 0) this.doneAt = s.t;
    this.goal = s.cave || s.realm ? null : this.next(s);
  }

  private next(s: Run): Goal | null {
    const { hero, fire } = s;
    const pick = <T>(touch: T, keys: T, pad: T, remote: T): T =>
      s.controllerMode === "remote" ? remote : s.controllerMode === "gamepad" ? pad : s.inputMode === "pointer" ? keys : touch;
    if (!this.moved) {
      return { kind: "move", text: pick("DRAG ANYWHERE TO MOVE", "MOVE WITH ARROWS OR WASD", "MOVE WITH THE LEFT STICK", "SLIDE YOUR THUMB TO MOVE") };
    }
    if (s.day > 1 || s.phase === "night") return null;
    if (!this.gathered || (!this.fed && hero.wood === 0)) {
      const drop = nearest(hero, s.drops, DROP_NEAR);
      if (drop) return { kind: "wood", text: "WALK OVER THE WOOD", spot: { x: drop.x, y: drop.y, z: drop.z + 8, label: "WOOD" } };
      const target = s.findActionTarget();
      const tree = target?.kind === "tree" ? target.tree : nearest(hero, s.trees.filter(it => it.respawnTimer <= 0));
      if (!tree) return null;
      const text = target?.kind === "tree"
        ? pick("TAP THE CHOP BUTTON", "PRESS SPACE TO CHOP", "PRESS A TO CHOP", "PRESS OK TO CHOP")
        : "WALK TO A TREE";
      return { kind: "tree", text, spot: { x: tree.x, y: tree.y, z: tree.z + 40, label: "TREE" } };
    }
    if (!this.fed) {
      const text = s.canFeedFire
        ? pick("TAP FEED FIRE", "PRESS E TO FEED THE FIRE", "PRESS X TO FEED THE FIRE", "PRESS OK TO FEED THE FIRE")
        : "TAKE WOOD TO THE FIRE";
      return { kind: "fire", text, spot: { x: fire.x, y: fire.y, z: 30, label: "FIRE" } };
    }
    return s.t - this.doneAt < AIM_TICKS ? { kind: "aim", text: "KEEP IT LIT UNTIL DAWN" } : null;
  }
}
