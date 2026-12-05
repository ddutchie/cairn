/**
 * The hero's rig in the viewer: walk, a swing, then death, with the weapon
 * held at the hand socket and breaking away on its own.
 */
import type { CharacterRigs } from "../little-fire/character-rigs";
import type { ArmorId, WeaponId } from "../little-fire/equipment";
import type { HeroClass } from "../little-fire/models";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { Debris, drawRig, humanoidPose, partTransforms } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import type { CatalogueEntry } from "./catalogue";

const WALK = 90, SWING = 40, DEATH = 70;
export const HERO_PREVIEW_TICKS = WALK + SWING + DEATH;

export function heroPreview(rigs: CharacterRigs, cls: HeroClass, armor: ArmorId, weapon: WeaponId): NonNullable<CatalogueEntry["preview"]> {
  let debris: Debris | null = null;
  let last = 0;
  const draw = (fb: Framebuffer3D, cam: Cam3D, elapsed: number): string => {
    const kit = rigs.heroRig(cls, armor, weapon);
    const tick = elapsed % HERO_PREVIEW_TICKS;
    const swinging = tick >= WALK && tick < WALK + SWING;
    const dying = tick >= WALK + SWING;
    const pose = humanoidPose(kit.parts.length, kit.slot, elapsed * 0.2, swinging ? 0 : 1, swinging ? (tick - WALK) / SWING : -1, 0);
    fb.drawBox(cam, -60, -60, -4, 60, 60, 0, 43, 49, 64);
    if (!dying) {
      debris = null;
      drawRig(fb, cam, kit, pose, 0, 0, 0, 0, 1.25);
    } else {
      if (!debris || elapsed < last) {
        debris = new Debris(48, mulberry32(9));
        const xf = drawRig(fb, cam, kit, pose, 0, 0, 0, 0, 1.25) ?? partTransforms(kit, pose);
        debris.shatter(kit, xf, 0, 0, 0, 0, 0, -1.2, 1);
      } else {
        for (let i = last; i < elapsed; i++) debris.step(() => 0);
      }
      debris.draw(fb, cam);
    }
    last = elapsed;
    return dying ? "DEATH" : swinging ? "SWING" : "WALK";
  };
  const focus = () => {
    const kit = rigs.heroRig(cls, armor, weapon);
    return { z: kit.cz, rad: kit.rad };
  };
  return { color: "#ffb347", draw, focus };
}
