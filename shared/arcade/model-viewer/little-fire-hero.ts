/**
 * The hero's rig in the viewer: idle, walk, a swing, then death, with the weapon
 * held at the hand socket and breaking away on its own.
 */
import type { CharacterRigs } from "../little-fire/character-rigs";
import type { ArmorId, WeaponId } from "../little-fire/equipment";
import type { HeroClass } from "../little-fire/models";
import { forgedSwingLayer } from "../little-fire/passes/hero";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { Debris, drawRig, humanoidPose, IDLE_GLANCE_EVERY, idleLayer, rigTransforms } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import type { CatalogueEntry } from "./catalogue";

const IDLE = IDLE_GLANCE_EVERY, WALK = 90, SWING = 40, DEATH = 70;
export const HERO_PREVIEW_TICKS = IDLE + WALK + SWING + DEATH;

export function heroPreview(rigs: CharacterRigs, cls: HeroClass, armor: ArmorId, weapon: WeaponId): NonNullable<CatalogueEntry["preview"]> {
  let debris: Debris | null = null;
  let last = 0;
  const draw = (fb: Framebuffer3D, cam: Cam3D, elapsed: number): string => {
    const kit = rigs.heroRig(cls, armor, weapon);
    const tick = elapsed % HERO_PREVIEW_TICKS;
    const idle = tick < IDLE;
    const swinging = tick >= IDLE + WALK && tick < IDLE + WALK + SWING;
    const dying = tick >= IDLE + WALK + SWING;
    // The forged weapon swings its own way, as in the game (`evaluateHero`).
    const forged = weapon === "forge";
    const swingU = (tick - IDLE - WALK) / SWING;
    const pose = humanoidPose(kit.parts.length, kit.slot, elapsed * 0.2, swinging || idle ? 0 : 1, swinging && !forged ? swingU : -1, 0);
    if (swinging && forged) forgedSwingLayer(kit, pose, cls, 1 - swingU);
    if (idle) idleLayer(pose, kit.slot, tick, 1);
    fb.drawBox(cam, -60, -60, -4, 60, 60, 0, 43, 49, 64);
    if (!dying) {
      debris = null;
      drawRig(fb, cam, kit, pose, 0, 0, 0, 0, 1.25);
    } else {
      if (!debris || (elapsed !== last && elapsed !== last + 1)) {
        // Rebuilt from the death's first tick whenever time jumps (a capture, a held move let go), so
        // every frame shows the same pieces; the intact rig is never drawn under them.
        const deathStart = elapsed - (tick - (IDLE + WALK + SWING));
        const deathPose = humanoidPose(kit.parts.length, kit.slot, deathStart * 0.2, 1, -1, 0);
        debris = new Debris(48, mulberry32(9));
        debris.shatter(kit, rigTransforms(kit, deathPose), 0, 0, 0, 0, 0, -1.2, 1);
        for (let i = IDLE + WALK + SWING; i < tick; i++) debris.step(() => 0);
      } else if (elapsed !== last) {
        debris.step(() => 0);
      }
      debris.draw(fb, cam);
    }
    last = elapsed;
    return dying ? "DEATH" : swinging ? "SWING" : idle ? "IDLE" : "WALK";
  };
  const focus = () => {
    const kit = rigs.heroRig(cls, armor, weapon);
    return { z: kit.cz, rad: kit.rad };
  };
  const moves = [{ name: "IDLE", ticks: IDLE }, { name: "WALK", ticks: WALK }, { name: "SWING", ticks: SWING }, { name: "DEATH", ticks: DEATH }];
  return { color: "#ffb347", draw, focus, moves: () => moves };
}
