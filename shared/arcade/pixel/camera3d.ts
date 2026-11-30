/**
 * Shared 3D camera utilities for Framebuffer3D games:
 * - `FollowCamera` & `sightHeight`: over-the-shoulder follow camera that
 *   climbs or closes in whenever terrain blocks the sightline
 * - `projectToScreen`: world → 2D game-canvas screen projection
 * - `sightlineOccluded`: ray-to-target screen-line test for stipple-fading props
 *
 * Pure TypeScript, no DOM/Node APIs.
 */

import { worldToScreen, type Cam3D, type Vec3 } from "./raster3d";

export interface FollowCameraOpts {
  backs?: readonly number[];
  rise?: number;
  climbFirst?: number;
  climbMost?: number;
  chest?: number;
  sideOffset?: number;
  backLerp?: number;
  climbLerp?: number;
  descendLerp?: number;
  baseLerp?: number;
  reach?: number;
  inward?: number;
  targetLift?: number;
}

const DEFAULT_BACKS = [118, 92, 66, 48] as const;

/** The lowest an eye above `(ex, ey)` can be and still see `(x, y, z)`. */
export function sightHeight(
  solidTop: (x: number, y: number) => number,
  ex: number,
  ey: number,
  x: number,
  y: number,
  z: number,
): number {
  let need = z;
  for (let i = 2; i <= 24; i++) {
    const t = i / 24;
    const top = solidTop(x + (ex - x) * t, y + (ey - y) * t) + 3;
    if (top > z) need = Math.max(need, z + (top - z) / t);
  }
  return need;
}

/**
 * Third-person follow camera that avoids terrain occlusion by climbing first
 * and stepping closer when ridges get too steep.
 */
export class FollowCamera {
  private readonly backs: readonly number[];
  private readonly rise: number;
  private readonly climbFirst: number;
  private readonly climbMost: number;
  private readonly chest: number;
  private readonly sideOffset: number;
  private readonly backLerp: number;
  private readonly climbLerp: number;
  private readonly descendLerp: number;
  private readonly baseLerp: number;
  private readonly reach: number;
  private readonly inward: number;
  private readonly targetLift: number;

  private back: number;
  private riseCur: number;
  private base = 0;
  private settled = false;

  constructor(
    private readonly solidTop: (x: number, y: number) => number,
    opts: FollowCameraOpts = {},
  ) {
    this.backs = opts.backs ?? DEFAULT_BACKS;
    this.rise = opts.rise ?? 96;
    this.climbFirst = opts.climbFirst ?? 220;
    this.climbMost = opts.climbMost ?? 330;
    this.chest = opts.chest ?? 12;
    this.sideOffset = opts.sideOffset ?? 14;
    this.backLerp = opts.backLerp ?? 0.14;
    this.climbLerp = opts.climbLerp ?? 0.35;
    this.descendLerp = opts.descendLerp ?? 0.06;
    this.baseLerp = opts.baseLerp ?? 0.2;
    this.reach = opts.reach ?? 42;
    this.inward = opts.inward ?? 24;
    this.targetLift = opts.targetLift ?? 14;
    this.back = this.backs[0];
    this.riseCur = this.rise;
  }

  reset(): void {
    this.back = this.backs[0];
    this.riseCur = this.rise;
    this.base = 0;
    this.settled = false;
  }

  /** Where the eye and its target sit this frame for `(x, y)` with feet at `feet`. */
  update(x: number, y: number, feet: number, heading: number): { eye: Vec3; target: Vec3 } {
    const fx = Math.cos(heading), fy = Math.sin(heading);
    const maxBack = this.backs[0];
    const at = (b: number): [number, number] => [
      x - fx * b + fy * this.sideOffset * (b / maxBack),
      y - fy * b - fx * this.sideOffset * (b / maxBack),
    ];

    let wantBack = this.backs[this.backs.length - 1], wantRise = this.climbMost;
    for (const b of this.backs) {
      const [ex, ey] = at(b);
      const need = sightHeight(this.solidTop, ex, ey, x, y, feet + this.chest) - feet;
      if (need <= this.climbFirst || b === this.backs[this.backs.length - 1]) {
        wantBack = b;
        wantRise = Math.min(this.climbMost, Math.max(this.rise * (0.55 + 0.45 * (b / maxBack)), need));
        break;
      }
    }
    if (!this.settled) {
      this.back = wantBack;
      this.riseCur = wantRise;
      this.base = feet;
      this.settled = true;
    } else {
      this.back += (wantBack - this.back) * this.backLerp;
      this.riseCur += (wantRise - this.riseCur) * (wantRise > this.riseCur ? this.climbLerp : this.descendLerp);
      this.base += (feet - this.base) * this.baseLerp;
    }
    const [ex, ey] = at(this.back);
    const k = this.back / maxBack;
    const reach = this.reach * k;
    const inward = this.inward * k;
    return {
      eye: { x: ex, y: ey, z: this.base + this.riseCur },
      target: { x: x + fx * reach - fy * inward, y: y + fy * reach + fx * inward, z: this.base + this.targetLift },
    };
  }
}

/** Project a world point `(wx, wy, wz)` to full-canvas 2D game pixels. */
export function projectToScreen(
  cam: Cam3D,
  fbW: number,
  fbH: number,
  W: number,
  H: number,
  wx: number,
  wy: number,
  wz: number,
): { x: number; y: number; z: number } | null {
  return worldToScreen(cam, wx, wy, wz, W, H, fbW, fbH);
}

/**
 * True when an obstacle of height `ozTop` and horizontal radius `oRad` at
 * `(ox, oy)` stands in front of the player at `(tx, ty, cam.ez + tzEye)` near
 * the camera sightline (used to enable stipple fade on foreground blockers).
 */
export function sightlineOccluded(
  cam: Cam3D,
  tx: number,
  ty: number,
  tzEye: number,
  ox: number,
  oy: number,
  ozTop: number,
  oRad: number,
  pad = 7,
): boolean {
  const sx = tx - cam.ex, sy = ty - cam.ey;
  const len2 = sx * sx + sy * sy || 1;
  const dx = ox - cam.ex, dy = oy - cam.ey;
  const t = (dx * sx + dy * sy) / len2;
  if (t <= 0 || t >= 0.97) return false;
  const perp = Math.abs(dx * sy - dy * sx) / Math.sqrt(len2);
  return perp < oRad * 0.6 + pad && ozTop > cam.ez + tzEye * t - 6;
}
