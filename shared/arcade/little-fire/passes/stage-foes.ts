/**
 * What fights on tile ground, as a cavern and a World Tree realm draw it: boss
 * tells and landed blows, foes on their rigs, and the fallen breaking apart.
 */
import type { Cam3D } from "../../pixel/raster3d";
import { drawMovingRig, type RigKit } from "../../pixel/rig";
import { caveTileKey } from "../cave";
import { buildCaveBossRig } from "../cave-boss-models";
import { drawCaveBoss, drawCaveImpact, drawCaveTelegraph } from "../cave-boss-visual";
import { FOES, titanBrain } from "../foes";
import type { Enemy } from "../sim";
import type { TileStage } from "../stage";
import { evaluateFoe, foeTint, shatterFoe } from "./foes";
import type { FrameCtx } from "./frame";
import { CAVE_IMPACT_TICKS, type LiveFoe } from "./shared";

/** `special` draws a foe its own way and returns true. Returns the fallen it drew, which have no rig here to shatter. */
export function drawStageFoes(
  f: Pick<FrameCtx, "caveBossRigs" | "caveImpacts" | "debris" | "debrisTick" | "fb" | "flashes" | "liveFoes" | "rigs" | "sim">,
  cam: Cam3D, stage: TileStage, special?: (e: Enemy) => boolean,
): FrameCtx["sim"]["deaths"] {
  const { fb, sim: s } = f, { hero } = s;
  const onFloor = (x: number, y: number) => stage.world.floor.has(caveTileKey(x, y));
  const ground = (x: number, y: number) => s.surfaceZ(x, y);
  for (const e of s.enemies) {
    if (e.caveAttack && e.hp > 0) drawCaveTelegraph(fb, cam, e.caveAttack, e.accent, onFloor, ground);
  }
  for (const impact of f.caveImpacts) {
    drawCaveImpact(fb, cam, impact.attack, impact.color, (s.animT - impact.start) / CAVE_IMPACT_TICKS, onFloor, ground);
  }
  const seen = new Map<number, LiveFoe>();
  for (const e of s.enemies) {
    if (e.hp <= 0 || special?.(e)) continue;
    const yaw = -e.yaw + Math.PI;
    if (e.caveBoss) {
      let rig: RigKit | undefined = f.caveBossRigs.get(e.accent);
      if (!rig) f.caveBossRigs.set(e.accent, rig = buildCaveBossRig(e.caveBoss));
      const brain = titanBrain(e)!;
      const xf = drawCaveBoss(fb, cam, rig, e.caveBoss, e.x, e.y, e.z, yaw, s.animT * 0.2 + e.id, e.caveAttack, brain.slamRecover, e.hitFlash,
        { ground, time: s.animT, enraged: brain.enraged, calm: s.calm, dazed: (e.caveDazed ?? 0) > 0 });
      seen.set(e.id, { kind: e.kind, cave: true, kit: rig, x: e.x, y: e.y, z: e.z, yaw, xf });
      continue;
    }
    const rig = f.rigs.foeRig(e.kind, !!e.cave, e.giant, e.breed);
    // Sleepers hold still and sit darker until they stir.
    const look = evaluateFoe(f, e, rig, { asleep: (e.dormant ?? 0) > 0 });
    const z = FOES[e.kind].climb ? Math.max(e.z, s.surfaceZ(e.x, e.y, e.z)) : e.z;
    const tint = foeTint(e, look.glow, Math.hypot(e.x - hero.x, e.y - hero.y), 1, true);
    const xf = drawMovingRig(e, fb, cam, rig.kit, look.pose, e.x, e.y, z, yaw, tint, 1, look.pitch, 0, look.squash);
    seen.set(e.id, { kind: e.kind, cave: !!e.cave, giant: e.giant, kit: e.breed && rig.kit, x: e.x, y: e.y, z, yaw, xf });
  }
  // The fallen shatter too, in their breed's colours.
  const unshattered: FrameCtx["sim"]["deaths"] = [];
  for (const d of s.deaths) {
    const was = f.liveFoes.get(d.id) ?? seen.get(d.id);
    if (!was?.xf) { unshattered.push(d); continue; }
    shatterFoe(f, was, d);
    const flash = FOES[d.kind].look.deathFlash ?? { dz: 10, rgb: [0.55, 0.8, 1.0] as const, power: 1.1, size: 20, radius: 105 };
    if (!s.calm) f.flashes.add(was.x, was.y, was.z + flash.dz, ...flash.rgb, flash.power, flash.size, flash.radius);
  }
  s.deaths.length = 0;
  f.liveFoes = seen;
  // On `fxT`, so pieces drift by fractions of a tick through slow motion instead of jumping.
  const { steps } = f.debrisTick.tick(s.fxT, s.worldVersion);
  for (let left = steps; left > 1e-6; left -= 1) f.debris.step(ground, Math.min(1, left));
  f.debris.draw(fb, cam);
  return unshattered;
}
