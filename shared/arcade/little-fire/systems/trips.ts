/**
 * Going somewhere together. A cave, a realm and the way home all take the whole
 * group or nobody: one hero asks at the door, the others answer yes or no while
 * their game runs on, and once all agree everyone goes. A solo run never asks.
 */
import { ASK_AGAIN_TICKS, ASK_TICKS, GATHER_TICKS, MIND_TICKS } from "../group";
import type { Player } from "../player";
import type { SimCtx } from "./ctx";

/** What is asked: `what` finishes "YRSA WANTS TO ..."; `cost` is what it takes. */
export interface TripPlan { what: string; cost: string }

export interface TripAsk extends TripPlan {
  /** Who asked. */
  by: Player;
  /** Everyone who has said yes. */
  yes: Set<Player>;
  /** Ticks since it was asked. */
  t: number;
  /** Ticks until they go, once all have agreed. */
  going: number | null;
}

export type TripCtx = Pick<SimCtx, "asPlayer" | "banner" | "events" | "me" | "players" | "shared">;

export class TripSystem {
  constructor(private readonly ctx: TripCtx) {}

  ask: TripAsk | null = null;
  /** Whether the caller is still at the door, and what happens when all agree; both run as the caller. */
  private holds: () => boolean = () => false;
  private go: () => boolean = () => false;
  /** Ticks until each player may ask again after a no. */
  private readonly waits = new WeakMap<Player, number>();

  /** Do `go` at once in a solo run; in a group, ask everyone first. True when it went ahead or was asked. */
  together(plan: TripPlan, holds: () => boolean, go: () => boolean): boolean {
    if (!this.ctx.shared) return go();
    const { me, players } = this.ctx;
    if (this.ask) {
      // The caller pressing again thinks better of it; anyone else has a question to answer first.
      if (this.ask.by === me) return this.answer(false);
      this.ctx.banner(`${this.ask.by.name} ASKED FIRST`, "#ffab82");
      return true;
    }
    const down = players.find(p => p.fallen), wait = this.waits.get(me) ?? 0;
    if (down || wait > 0) {
      this.ctx.banner(down ? `LIFT ${down.name} FIRST` : `ASK AGAIN IN ${Math.ceil(wait / 60)}`, "#ffab82");
      return false;
    }
    this.ask = { ...plan, by: me, yes: new Set([me]), t: 0, going: null };
    this.holds = holds;
    this.go = go;
    this.ctx.events.push("sting-wave");
    return true;
  }

  /** Whether the player being worked on still has a yes or no to give. */
  get waiting(): boolean {
    return !!this.ask && !this.ask.yes.has(this.ctx.me);
  }

  /** The answer of the player being worked on. A yes can still be taken back until they go. */
  answer(yes: boolean): boolean {
    const { ask } = this, { me, players } = this.ctx;
    if (!ask || (yes && ask.yes.has(me))) return false;
    if (!yes) {
      if (ask.by === me) this.callOff(`${me.name} CALLED IT OFF`);
      else this.refuse(`${me.name} SAID NO`);
      return true;
    }
    ask.yes.add(me);
    this.ctx.events.push("select");
    if (players.every(p => ask.yes.has(p))) ask.going = GATHER_TICKS;
    return true;
  }

  /** One tick. True when everyone has just gone, and the ground under them is another's. */
  step(): boolean {
    const { players } = this.ctx;
    for (const player of players) {
      const wait = this.waits.get(player);
      if (wait) this.waits.set(player, wait - 1);
    }
    const { ask } = this;
    if (!ask) return false;
    const down = players.find(p => p.fallen);
    if (down) this.callOff(`${down.name} HAS FALLEN`);
    else if (!this.ctx.asPlayer(ask.by, this.holds)) this.callOff(`${ask.by.name} LEFT THE DOOR`);
    else if (ask.going !== null) {
      if (--ask.going > 0) return false;
      this.drop();
      return this.ctx.asPlayer(ask.by, this.go);
    } else if (++ask.t >= ASK_TICKS) {
      this.refuse(`NO ANSWER FROM ${players.filter(p => !ask.yes.has(p)).map(p => p.name).join(" OR ")}`);
    } else if (ask.t >= MIND_TICKS) {
      for (const player of players) if (player.mind && !ask.yes.has(player)) this.ctx.asPlayer(player, () => this.answer(true));
    }
    return false;
  }

  /** Forget the question: the trip it was about has begun or ended. */
  drop(): void { this.ask = null; }

  private callOff(why: string): void {
    this.drop();
    this.ctx.banner(why, "#ffab82");
  }

  private refuse(why: string): void {
    this.waits.set(this.ask!.by, ASK_AGAIN_TICKS);
    this.callOff(why);
  }
}
