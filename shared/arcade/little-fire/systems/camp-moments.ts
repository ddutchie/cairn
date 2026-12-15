import type { WandererCamp } from "../sim";
import type { WandererCtx } from "./wanderers";

// Object identity ties a flourish to this visit, never to a serialized run.
const starts = new WeakMap<object, number>();
export function markBargain(owner: object, t: number) { starts.set(owner, t); }
export function bargainAge(owner: object, t: number) { return t - (starts.get(owner) ?? -Infinity); }

export class CampMoments {
  private facing = false;
  private nextCall = 0;
  private nextRoll = 0;
  private pending?: { npc: WandererCamp; at: number; reply: boolean };

  upgrade(npc: WandererCamp, t: number) {
    if (npc.id === "mystic") markBargain(npc, t);
    if (npc.id === "smith" && t >= this.nextRoll) {
      this.pending = { npc, at: t + 30, reply: false };
      this.nextRoll = t + 480;
    }
  }

  step(c: Pick<WandererCtx, "t" | "npcs" | "hero" | "calm" | "soundAt">, talking: boolean) {
    const { t, hero } = c;
    if (c.calm) {
      this.pending = undefined;
      this.facing = false;
      return;
    }
    const seat = c.npcs.find(n => n.id === "keeper");
    if (seat) {
      const dx = seat.x - hero.x, dy = seat.y - hero.y, d = Math.hypot(dx, dy);
      const dot = dx * Math.sin(hero.yaw) + dy * Math.cos(hero.yaw);
      if (d > 75) this.facing = false;
      else if (dot > d * .5) this.facing = true;
      else if (dot < -d * .45 && this.facing) {
        this.facing = false;
        if (t >= this.nextCall && !this.pending) {
          this.pending = { npc: seat, at: t + 5, reply: false };
          this.nextCall = t + 1200;
        }
      }
    }
    const p = this.pending;
    if (!p || t < p.at) return;
    const { npc, reply } = p;
    this.pending = undefined;
    if (t - p.at > 150 || Math.hypot(hero.x - npc.x, hero.y - npc.y) > 115) return;
    if (talking) { this.pending = p; return; }
    const smith = npc.id === "smith";
    c.soundAt(smith ? (reply ? "amb-thunder" : "amb-anvil") : (reply ? "amb-raven-reply" : "amb-raven"),
      { x: npc.x + (reply ? -10 : 10), y: npc.y + 8 }, reply ? .42 : .54);
    if (!reply) this.pending = { npc, at: t + (smith ? 24 : 31), reply: true };
  }
}
