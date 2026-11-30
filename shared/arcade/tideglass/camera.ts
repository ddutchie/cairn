/**
 * The shoulder camera: looks down the path from behind the Wick and climbs or
 * closes in until nothing solid stands between them (backed by `pixel/camera3d.ts`).
 */

import { FollowCamera as BaseFollowCamera, sightHeight as baseSightHeight } from "../pixel/camera3d";
import type { Vec3 } from "../pixel/raster3d";
import { H_SCALE, SPUR_RISE, type Island } from "./terrain";

/** The top of whatever stands at a point: ground, or a rib on it. */
export function solidTop(island: Island, x: number, y: number): number {
  return island.heightAt(x, y) * H_SCALE + (island.inSpur(x, y) ? SPUR_RISE + 4 : 0);
}

/** The lowest an eye above `(ex, ey)` can be and still see `(x, y, z)`. */
export function sightHeight(island: Island, ex: number, ey: number, x: number, y: number, z: number): number {
  return baseSightHeight((px, py) => solidTop(island, px, py), ex, ey, x, y, z);
}

export class FollowCamera {
  private readonly cam: BaseFollowCamera;

  constructor(island: Island) {
    this.cam = new BaseFollowCamera((x, y) => solidTop(island, x, y));
  }

  /** Where the eye and its target are this frame, for a Wick standing at `(x, y)` with feet at `feet`. */
  update(x: number, y: number, feet: number, heading: number): { eye: Vec3; target: Vec3 } {
    return this.cam.update(x, y, feet, heading);
  }
}
