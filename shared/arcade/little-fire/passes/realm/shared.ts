/**
 * Shared rendering helpers for all World Tree realm passes:
 * - `buildNoLod`: strips LowPoly's area LOD so thin pillars, gates and posts never vanish at distance.
 * - `budgetRealmLights`: smoothly fades distant point lights using `light-budget.ts` (zero pop-in).
 * - `lanternFlicker`: subtle per-frame flame flicker for realm lantern lights.
 * - `drawRealmFoe`: a foe on its animated rig, posed as on the surface and in the caves.
 * - `drawRealmFx`: deaths, shots, particles, shockwaves and foe tells. Every realm pass calls it once.
 * - `drawRealmOverlay`: pop texts, foe health bars and knockdown stars.
 * - `drawWarmMotes`: rising ember/vapor motes when standing in a warm spot.
 * - `drawBoundEmberHud`: clear HUD indicator when the Valhalla `bound-ember` oath is burning the home hearth.
 */
import { textWidth } from "../../../pixel/font";
import { budgetLights } from "../../../pixel/light-budget";
import { INK } from "../../../pixel/painter";
import type { Cam3D, RigPointLight } from "../../../pixel/raster3d";
import { rgb } from "../../../pixel/terrain";
import { drawMovingRig } from "../../../pixel/rig";
import { FOES } from "../../foes";
import type { Enemy } from "../../sim";
import { evaluateFoe, foeTint } from "../foes";
import type { FrameCtx } from "../frame";
import { drawSlamRings } from "../fx";
import { drawFriendTags, drawKnockdownStars, eachFriend } from "../hero";
import { drawBubbles } from "../hud/felag";
import { drawEnemyHealthBars } from "../hud/overlays";
import { drawProjectiles } from "../projectiles";

export { buildNoLod } from "../stage";

/** Subtle organic lantern flicker (1.0 when calm mode is active). */
export function lanternFlicker(t: number, calm: boolean): number {
  if (calm) return 1;
  return 0.94 + Math.sin(t * 0.23) * 0.04 + Math.sin(t * 0.59) * 0.025;
}

/** Lights a realm may burn at once. Every lit pixel and every step of the fog pays for each one, so realms keep to the caves' number. */
export const REALM_LIGHTS = { gpu: 11, cpu: 8 } as const;

/** Smoothly budget & fade realm point lights around the hero so lights never hard-pop as you walk. */
export function budgetRealmLights(
  heroLight: RigPointLight,
  extras: readonly RigPointLight[],
  heroY: number,
  gpuOnly: boolean,
  friends: readonly RigPointLight[] = [],
): RigPointLight[] {
  const limit = gpuOnly ? REALM_LIGHTS.gpu : REALM_LIGHTS.cpu;
  const maxExtras = Math.max(0, limit - 1 - friends.length);
  const budgeted = budgetLights(
    extras,
    maxExtras,
    (l) => Math.abs(l.y - heroY),
    95,
    560,
  );
  return [heroLight, ...friends, ...budgeted];
}

/** A soft light on the hero while the sheet shows them close. */
export function gearLight(hero: { x: number; y: number; z: number }): RigPointLight {
  return { x: hero.x + 3, y: hero.y - 4, z: hero.z + 24, r: 0.48, g: 0.69, b: 1, intensity: 0.95, range: 48 };
}

const lastFoePos = new Map<number, { x: number; y: number; z: number }>();

/** Trigger crisp shatter particle bursts & death flashes for fallen realm foes before clearing `s.deaths`. */
function flushRealmDeaths(f: Pick<FrameCtx, "sim" | "flashes">, color: string, rgbFlash: [number, number, number]): void {
  const s = f.sim;
  for (const e of s.enemies) {
    if (e.hp > 0) lastFoePos.set(e.id, { x: e.x, y: e.y, z: e.z });
  }
  if (s.deaths.length === 0) return;
  for (const d of s.deaths) {
    const pos = lastFoePos.get(d.id) ?? { x: s.hero.x, y: s.hero.y, z: s.hero.z + 8 };
    lastFoePos.delete(d.id);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + (d.id % 5) * 0.3;
      const spd = 0.8 + (i % 3) * 0.55;
      s.particles.push({
        x: pos.x, y: pos.y, z: pos.z + 6,
        vx: Math.cos(a) * spd + d.kx * 0.6,
        vy: Math.sin(a) * spd + d.ky * 0.6,
        vz: 1.0 + (i % 4) * 0.35,
        size: 2.2, color, life: 22, maxLife: 22, kind: "spark",
      });
    }
    if (!s.calm) f.flashes.add(pos.x, pos.y, pos.z + 10, rgbFlash[0], rgbFlash[1], rgbFlash[2], 1.15, 20, 105);
  }
  s.deaths.length = 0;
  if (lastFoePos.size > 64) lastFoePos.clear();
}

/** A realm foe on its full rig. `glow` (0 to 255) lights a foe that burns. */
export function drawRealmFoe(f: FrameCtx, e: Enemy, glow = 0): void {
  const { fb, cam, sim: s } = f;
  const rig = f.rigs.foeRig(e.kind, !!e.cave, e.giant);
  const look = evaluateFoe(f, e, rig, { asleep: (e.dormant ?? 0) > 0 });
  const tint = foeTint(e, look.glow, Math.hypot(e.x - s.hero.x, e.y - s.hero.y), 1, true);
  // A crawler half up a cliff stands on whichever level is higher.
  const z = s.stage && FOES[e.kind].climb ? Math.max(e.z, s.surfaceZ(e.x, e.y, e.z)) : e.z;
  const prev = fb.glowPaint;
  fb.glowPaint = glow;
  drawMovingRig(e, fb, cam, rig.kit, look.pose, e.x, e.y, z, -e.yaw + Math.PI, tint, 1, look.pitch, 0, look.squash);
  fb.glowPaint = prev;
}

/** Everything in flight over a realm. `color` and `flash` tint the burst of a fallen foe. */
export function drawRealmFx(f: FrameCtx, color: string, flash: [number, number, number]): void {
  const { fb, cam, sim: s } = f;
  flushRealmDeaths(f, color, flash);
  drawProjectiles(f);
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const sz = Math.max(0.6, p.size * 0.45);
    if (p.kind === "smoke") fb.stipple = true;
    fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, r, g, b);
    fb.stipple = false;
  }
  drawSlamRings(f, cam);
}

/** Text and bars pinned over the realm, drawn after post. */
export function drawRealmOverlay(f: FrameCtx): void {
  const { cam, sim: s } = f;
  for (const p of s.pops) {
    const pt = f.toScreen2D(cam, p.x, p.y, p.z);
    if (pt) f.textC(p.text, pt.x, pt.y, p.color);
  }
  drawEnemyHealthBars(f, cam);
  drawKnockdownStars(f, cam);
  eachFriend(s, () => drawKnockdownStars(f, cam));
  drawFriendTags(f, cam);
  drawBubbles(f, cam);
}

/** Subtle rising ember/vapor motes when the hero is warmed by a post, forge, or hot spring. */
export function drawWarmMotes(
  fb: FrameCtx["fb"],
  cam: Cam3D,
  x: number,
  y: number,
  z: number,
  t: number,
  calm: boolean,
  r: number,
  g: number,
  b: number,
): void {
  if (calm) return;
  const prevGlow = fb.glowPaint;
  fb.glowPaint = 210;
  for (let i = 0; i < 3; i++) {
    const phase = ((t * 0.45 + i * 11.7) % 24);
    const ang = t * 0.05 + i * 2.1;
    const mx = x + Math.cos(ang) * (7 + i * 2.2);
    const my = y + Math.sin(ang) * (7 + i * 2.2);
    const mz = z + 2 + phase;
    const sz = 0.75 * (1 - phase / 28);
    fb.drawBox(cam, mx - sz, my - sz, mz - sz, mx + sz, my + sz, mz + sz, r, g, b, false, 1);
  }
  fb.glowPaint = prevGlow;
}

/** Clear HUD badge when the Valhalla `bound-ember` oath is actively burning the home hearth. */
export function drawBoundEmberHud(f: Pick<FrameCtx, "sim" | "rect" | "text">, rx: number, y: number): void {
  const s = f.sim;
  if (!s.hasOath("bound-ember") || s.realmSystem.inCamp || !s.fire.lit) return;
  const txt = `HEARTH ${Math.ceil(s.fire.fuel)}`;
  const w = textWidth(txt) + 8;
  const x = rx - w;
  f.rect(x, y - 1, w, 9, INK, 0.72);
  f.text(txt, x + 4, y, s.fire.fuel < 25 ? "#ff4d6d" : "#ff9e44");
}
