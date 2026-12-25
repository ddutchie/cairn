/**
 * Ember Thief: a raider born of the burned village (Act II on). It ignores the
 * hero and runs for the fire, scoops a mouthful of its fuel into the sack on
 * its back, and flees for the dark. Catch it and the sack spills as logs to
 * carry back; let it get away and the fuel is gone.
 */
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

/** Fuel it scoops from the fire (a log is 18). */
export const THIEF_STEAL = 22;
/** How close to the fire it must get to scoop. */
const SCOOP_R = 24;
/** Gone for good once it carries its sack this far from the fire. */
export const THIEF_ESCAPE = 380;
/** Logs a caught thief spills. */
const SPILL_LOGS = 2;

export interface ThiefBrain {
  /** Fuel in the sack (0 until it has scooped). */
  carry: number;
  /** Optional wanderer camp id when raiding an outer camp's wood stack instead of the main fire. */
  campId?: string;
  /** The way it runs with its sack, picked once: a point that moved with it could swing it between two bridges. */
  away?: number;
}

export const thief = defineFoe<ThiefBrain>({
  kind: "thief",
  ambientCall: "foe-ambient-thief",
  tuning: { hp: [18, 2], speed: 1.3, damage: 4, windup: 10, recovery: 3, reach: 20, mass: 0.5, score: 55, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.35, hitSquash: 0.3, deathStyle: { spin: 1.38, bounce: 0.42, spread: 1.6, up: 1.0, life: 0.6 },
    deathFlash: { dz: 8, rgb: [1, 0.6, 0.2], power: 1.2, size: 20, radius: 100 },
  },
  rig: bipedRig(4, 3, 9, 3, [4, 7]),
  carriesTask: false,
  accent: "#ffb347",
  fireBite: 0,

  brain: () => ({ carry: 0 }),
  react: (e, b, ctx) => {
    e.attackCd = Math.max(e.attackCd, 2);
    const camp = b.campId ? ctx.campAt?.(b.campId) : undefined;
    const tx = camp ? camp.fireX : ctx.fire.x;
    const ty = camp ? camp.fireY : ctx.fire.y;
    const dTarget = Math.hypot(tx - e.x, ty - e.y);
    if (!b.carry && !ctx.inCave && dTarget <= SCOOP_R) {
      if (camp && camp.stackFuel > 0) {
        b.carry = Math.min(30, camp.stackFuel);
        camp.stackFuel = Math.max(0, camp.stackFuel - b.carry);
        ctx.burst(tx, ty, 10, "#ffb347", 12);
        ctx.soundAt("fire-sputter", e);
        ctx.pop({ text: `${camp.name} STACK RAIDED`, color: "#ff9a3d", x: e.x, y: e.y, z: e.z + 22, life: 60 });
        return true;
      }
      if (!camp && ctx.fire.fuel > 1) {
        b.carry = Math.min(THIEF_STEAL, ctx.fire.fuel - 1);
        ctx.fire.fuel -= b.carry;
        ctx.fire.hurtTimer = 18;
        ctx.fire.hitNotice = 60;
        ctx.emit("hearth-hit");
        ctx.burst(ctx.fire.x, ctx.fire.y, 10, "#ffb347", 12);
        ctx.soundAt("fire-sputter", e);
        ctx.pop({ text: "THIEF! FUEL STOLEN", color: "#ff9a3d", x: e.x, y: e.y, z: e.z + 22, life: 60 });
        return true;
      }
    }
    if (b.carry && dTarget > THIEF_ESCAPE) {
      // Away into the dark with it: gone, unscored.
      e.hp = 0;
      ctx.banner(camp ? `THIEF RAIDED ${camp.name}'S STACK` : "THE EMBER THIEF GOT AWAY", "#ff9a3d");
      return true;
    }
    return false;
  },
  target: () => false,
  // Runs toward an outer camp when raiding one; once its sack is full, flees straight out from its target.
  holdRange: (e, b, ctx) => {
    const camp = b.campId ? ctx.campAt?.(b.campId) : undefined;
    const tx = camp ? camp.fireX : ctx.fire.x;
    const ty = camp ? camp.fireY : ctx.fire.y;
    if (!b.carry) return camp ? { x: tx, y: ty, travels: true } : undefined;
    const out = THIEF_ESCAPE + 40;
    const end = (a: number) => ({ x: ctx.bound(tx + Math.cos(a) * out), y: ctx.bound(ty + Math.sin(a) * out) });
    if (b.away === undefined) {
      // Straight out, or the nearest way whose end is on open ground and still far enough off.
      const start = b.away = Math.atan2(e.y - ty, e.x - tx);
      for (let k = 0; k < 24; k++) {
        const a = start + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12), to = end(a);
        if (Math.hypot(to.x - tx, to.y - ty) <= THIEF_ESCAPE || !ctx.standable(to.x, to.y)) continue;
        b.away = a;
        break;
      }
    }
    return { ...end(b.away), travels: true };
  },
  speed: (_e, b, speed) => (b.carry ? speed * 1.3 : speed),
  loot: (e, ctx) => {
    const logs = e.brain && (e.brain as ThiefBrain).carry ? SPILL_LOGS : 0;
    for (let k = 0; k < logs; k++) {
      const da = (k / logs) * Math.PI * 2 + 0.4;
      ctx.dropWood({
        x: e.x + Math.cos(da) * 6, y: e.y + Math.sin(da) * 6, z: ctx.surfaceZ(e.x, e.y) + 4,
        vx: Math.cos(da) * 1.2, vy: Math.sin(da) * 1.2, bob: k * 7,
      });
    }
  },
  slain: (e, ctx) => {
    if (!(e.brain as ThiefBrain).carry) return false;
    ctx.pop({ text: "THE SACK SPILLS", color: "#ffd27a", x: e.x, y: e.y, z: e.z + 22, life: 55 });
    return true;
  },
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 6, "#ff9a3d", 12),

  showcase: [
    { name: "STEAL", ticks: 60, moving: true, at: (_e, b) => { b.carry = 1; } },
  ],

  anim: {
    glow: (_e, b) => (b.carry ? 1.5 : 1),
  },
});
