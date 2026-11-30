import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { drawRig, HUMANOID_SLOTS, humanoidPose, QUAD_SLOTS, quadrupedPose, type RigKit } from "../pixel/rig";
import { rgb } from "../pixel/terrain";
import { caveAttackHits, type caveBossFor, type CaveBossAttack } from "./cave-boss";
export function drawCaveBoss(
  fb: Framebuffer3D, cam: Cam3D, rig: RigKit, boss: ReturnType<typeof caveBossFor>, x: number, y: number, z: number, yaw: number,
  phase: number, attack: CaveBossAttack | undefined, recovery: number, hitFlash: number,
): void {
  const progress = attack ? 1 - attack.remaining / attack.duration : 0;
  const quadruped = boss.move === "ring";
  const floating = boss.move === "cross" || boss.move === "mark";
  const moving = attack || recovery || floating ? 0 : 1;
  const pose = quadruped
    ? quadrupedPose(rig.parts.length, QUAD_SLOTS, phase, moving, hitFlash / 8)
    : humanoidPose(rig.parts.length, HUMANOID_SLOTS, phase, moving, -1, hitFlash / 8);
  if (floating) pose.lift += 2 + Math.sin(phase * 0.48) * 1.8;
  if (attack && quadruped) {
    pose.parts[0].pitch = -0.32 * progress;
    pose.parts[5].pitch = -0.75 * progress;
    pose.lift += Math.sin(progress * Math.PI) * 2;
  } else if (attack) {
    const magic = attack.shape === "mark" || attack.shape === "cross";
    pose.parts[4].pitch = -1.9 * progress;
    pose.parts[5].pitch = (magic ? -1.3 : -2.25) * progress;
    pose.parts[4].roll = magic ? -0.75 * progress : 0;
    pose.parts[5].roll = magic ? 0.75 * progress : 0;
    pose.parts[0].pitch = (attack.shape === "line" ? 0.52 : -0.2) * progress;
  } else if (recovery > 0) {
    pose.parts[0].pitch = Math.min(0.8, recovery * 0.025);
  }
  drawRig(fb, cam, rig, pose, x, y, z, yaw, hitFlash ? 2 : 1.2);
}

export function drawCaveTelegraph(
  fb: Framebuffer3D, cam: Cam3D, attack: CaveBossAttack, color: string,
  onFloor: (x: number, y: number) => boolean,
): void {
  const [r, g, b] = rgb(color);
  const progress = 1 - attack.remaining / attack.duration;
  const step = 6;
  fb.stipple = true;
  fb.glowPaint = Math.round(65 + 160 * progress);
  for (let y = Math.floor((attack.y - attack.reach) / step) * step; y < attack.y + attack.reach; y += step) {
    for (let x = Math.floor((attack.x - attack.reach) / step) * step; x < attack.x + attack.reach; x += step) {
      if (!onFloor(x + 3, y + 3) || !caveAttackHits(attack, x + 3, y + 3)) continue;
      fb.drawTri(cam, x, y, 0.4, x + step, y, 0.4, x + step, y + step, 0.4, r, g, b, false, null);
      fb.drawTri(cam, x, y, 0.4, x + step, y + step, 0.4, x, y + step, 0.4, r, g, b, false, null);
    }
  }
  fb.glowPaint = 0;
  fb.stipple = false;
}
