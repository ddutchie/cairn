/**
 * Animated previews of every foe kind, built from its definition in `FOES` and
 * posed by the game's own foe pass: idle, walk, wind-up, then death.
 */
import { FOES, STALKER_CROUCH, type StalkerBrain, type TitanBrain } from "../little-fire/foes";
import { CharacterRigs, type FoeRig } from "../little-fire/character-rigs";
import type { FoeKind } from "../little-fire/models";
import { foePose, foeSquash } from "../little-fire/passes/foes";
import { DEATH_STYLE } from "../little-fire/passes/shared";
import { TITAN_SLAM_WINDUP } from "../little-fire/night-waves";
import type { Enemy } from "../little-fire/sim";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { Debris, drawRig } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import type { CatalogueEntry } from "./catalogue";

const IDLE = 60, WALK = 90, WINDUP = 40, DEATH = 70;
export const FOE_PREVIEW_TICKS = IDLE + WALK + WINDUP + DEATH;

export function foePreview(rigs: CharacterRigs, kind: FoeKind, cave: boolean): NonNullable<CatalogueEntry["preview"]> {
  const def = FOES[kind];
  let debris: Debris | null = null;
  let last = 0;
  const draw = (fb: Framebuffer3D, cam: Cam3D, elapsed: number): string => {
    const rig: FoeRig = rigs.foeRig(kind, cave);
    const tick = elapsed % FOE_PREVIEW_TICKS;
    const walking = tick >= IDLE && tick < IDLE + WALK;
    const winding = tick >= IDLE + WALK && tick < IDLE + WALK + WINDUP;
    const dying = tick >= IDLE + WALK + WINDUP;
    const windupMax = WINDUP;
    const foe = {
      id: 1, kind, brain: def.brain?.(1), x: 0, y: 0, z: 0, yaw: 0, hitFlash: 0, attackCd: 0,
      windup: winding ? Math.max(1, IDLE + WALK + WINDUP - tick) : 0,
      windupMax: winding ? windupMax : 0,
      aim: winding ? { x: 0, y: 60 } : undefined,
    } as unknown as Enemy;
    // Foes with their own tell read it from the brain: the stalker's crouch, the titan's slam.
    const left = winding ? (IDLE + WALK + WINDUP - tick) / WINDUP : 0;
    if (kind === "stalker") (foe.brain as StalkerBrain).crouch = winding ? Math.max(1, Math.round(STALKER_CROUCH * left)) : 0;
    if (kind === "titan") (foe.brain as TitanBrain).slamWindup = winding ? Math.max(1, Math.round(TITAN_SLAM_WINDUP * left)) : 0;
    const frame = { sim: { calm: false, animT: elapsed } };
    const stride = def.strideRate?.(foe.brain as never) ?? 0.2;
    const { pose, pitch } = foePose(frame, foe, rig, elapsed * stride, walking ? 1 : 0, 0);
    def.lastPose?.(foe, foe.brain as never, pose, rig.kit);
    fb.drawBox(cam, -60, -60, -4, 60, 60, 0, 43, 49, 64);
    if (!dying) {
      debris = null;
      drawRig(fb, cam, rig.kit, pose, 0, 0, 0, 0, 1.25, 1, pitch, 0, foeSquash(frame, foe));
    } else {
      if (!debris || elapsed < last) {
        // The rig breaks from where it stood; a zero-tint draw only to get its part transforms.
        const xf = drawRig(fb, cam, rig.kit, pose, 0, 0, 0, 0, 1.25, 1, pitch);
        debris = new Debris(48, mulberry32(21));
        if (xf) debris.shatter(rig.kit, xf, 0, 0, 0, 0, 0, -1.4 / Math.sqrt(def.tuning.mass), 1, DEATH_STYLE[kind]);
      } else {
        for (let i = last; i < elapsed; i++) debris.step(() => 0);
        debris.draw(fb, cam);
      }
    }
    last = elapsed;
    return dying ? "DEATH" : winding ? "WIND-UP" : walking ? "WALK" : "IDLE";
  };
  return { color: "#ff9e7a", draw };
}
