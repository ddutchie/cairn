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
}

export const thief = defineFoe<ThiefBrain>({
  kind: "thief",
  tuning: { hp: [18, 2], speed: 1.3, damage: 4, windup: 10, reach: 20, mass: 0.5, score: 55, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.35, hitSquash: 0.3, deathStyle: { spread: 1.6, up: 1.0, life: 0.6 },
    deathFlash: { dz: 8, rgb: [1, 0.6, 0.2], power: 1.2, size: 20, radius: 100 },
  },
  rig: bipedRig(4, 3, 9, 3, [4, 7]),
  carriesTask: false,
  accent: "#ffb347",
  fireBite: 0,

  brain: () => ({ carry: 0 }),
  react: (e, b, ctx) => {
    e.attackCd = Math.max(e.attackCd, 2);
    const dFire = Math.hypot(ctx.fire.x - e.x, ctx.fire.y - e.y);
    if (!b.carry && !ctx.inCave && dFire <= SCOOP_R && ctx.fire.fuel > 1) {
      b.carry = Math.min(THIEF_STEAL, ctx.fire.fuel - 1);
      ctx.fire.fuel -= b.carry;
      ctx.fire.hurtTimer = 18;
      ctx.burst(ctx.fire.x, ctx.fire.y, 10, "#ffb347", 12);
      ctx.soundAt("fire-sputter", e);
      ctx.pop({ text: "THIEF! FUEL STOLEN", color: "#ff9a3d", x: e.x, y: e.y, z: e.z + 22, life: 60 });
      return true;
    }
    if (b.carry && dFire > THIEF_ESCAPE) {
      // Away into the dark with it: gone, unscored.
      e.hp = 0;
      ctx.banner("THE EMBER THIEF GOT AWAY", "#ff9a3d");
      return true;
    }
    return false;
  },
  target: () => false,
  // With a full sack it runs straight out from the fire.
  holdRange: (e, b, ctx) => {
    if (!b.carry) return undefined;
    const dx = e.x - ctx.fire.x, dy = e.y - ctx.fire.y, d = Math.hypot(dx, dy) || 1;
    return { x: ctx.bound(e.x + (dx / d) * 120), y: ctx.bound(e.y + (dy / d) * 120) };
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
