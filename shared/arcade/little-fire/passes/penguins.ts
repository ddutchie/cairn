/**
 * Campfire penguins: a waddle (or a swim, pitched forward in water), hops and
 * flipper flaps, and the ember carried in the beak of a thief. The visual half
 * of `systems/penguins.ts`.
 */
import { drawMovingRig, type RigPose } from "../../pixel/rig";
import type { FrameCtx } from "./frame";

export function drawPenguins(f: FrameCtx): void {
  const { sim: s, fb, cam } = f;
  if (s.penguins.length === 0) return;
  const pKit = f.rigs.getPenguinRig();
  for (const p of s.penguins) {
    if ((p.x - f.cx) ** 2 + (p.y - f.cy) ** 2 > f.propR2) continue;
    const moving = p.state !== "cozy";
    const inWater = s.isWater(p.x, p.y);
    const waddle = s.calm ? 0 : moving ? Math.sin(p.waddlePhase) : Math.sin(s.t * 0.08 + p.id) * 0.3;
    const hopLift = p.hopTimer > 0 && !s.calm ? Math.sin((p.hopTimer / 20) * Math.PI) * 4.5 : 0;
    const flap = p.hopTimer > 0 && !s.calm ? 0.55 + Math.abs(Math.sin(p.hopTimer * 0.7)) * 0.5 : moving ? 0.2 + Math.abs(waddle) * 0.25 : 0.08;
    const pPose: RigPose = {
      parts: [
        { pitch: 0, roll: moving && !inWater ? waddle * 0.16 : waddle * 0.06, yaw: 0 },
        { pitch: moving ? waddle * 0.45 : 0, roll: 0, yaw: 0 },
        { pitch: moving ? -waddle * 0.45 : 0, roll: 0, yaw: 0 },
        { pitch: 0, roll: -flap, yaw: 0 },
        { pitch: 0, roll: flap, yaw: 0 },
      ],
      lift: hopLift,
    };
    const pyaw = -p.yaw + Math.PI;
    const swimPitch = inWater ? 0.85 : 0;
    drawMovingRig(p, fb, cam, pKit, pPose, p.x, p.y, p.z, pyaw, 1.15, f.sunExposure(p.x, p.y, p.z + 8), swimPitch, 0);
    if (p.carryingEmber) {
      const ex = p.x + Math.sin(p.yaw) * 6.2;
      const ey = p.y + Math.cos(p.yaw) * 6.2;
      const ez = p.z + (inWater ? 5.5 : 10.5) + hopLift;
      const rig = fb.lights;
      fb.setLights(null);
      fb.glowPaint = 230;
      fb.drawBox(cam, ex - 1.5, ey - 1.5, ez - 1.5, ex + 1.5, ey + 1.5, ez + 1.5, 255, 185, 72);
      fb.glowPaint = 0;
      fb.setLights(rig);
    }
  }
}
