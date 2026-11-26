/**
 * The shoulder camera: it looks down the path from behind the Wick, and climbs
 * or closes in until nothing solid stands between them.
 */

import type { Vec3 } from "../pixel/raster3d";
import { H_SCALE, SPUR_RISE, type Island } from "./terrain";

/** How far behind the Wick it likes to sit, then the closer fallbacks. */
const BACKS = [118, 92, 66, 48];
/** Height above the Wick on open ground, and the most it will climb. */
const RISE = 96;
const CLIMB_FIRST = 220;
const CLIMB_MOST = 330;
/** Where on the Wick it looks to keep in view, above the feet. */
const CHEST = 12;

/** The top of whatever stands at a point: ground, or a rib on it. */
export function solidTop(island: Island, x: number, y: number): number {
  return island.heightAt(x, y) * H_SCALE + (island.inSpur(x, y) ? SPUR_RISE + 4 : 0);
}

/** The lowest an eye above (ex, ey) can be and still see the point (x, y, z). */
export function sightHeight(island: Island, ex: number, ey: number, x: number, y: number, z: number): number {
  let need = z;
  // Close to the point itself a margin would demand a vertical view, so start a little way out.
  for (let i = 2; i <= 24; i++) {
    const t = i / 24;
    const top = solidTop(island, x + (ex - x) * t, y + (ey - y) * t) + 3;
    if (top > z) need = Math.max(need, z + (top - z) / t);
  }
  return need;
}

export class FollowCamera {
  constructor(private readonly island: Island) {}

  private back = BACKS[0];
  private rise = RISE;
  private base = 0;
  private settled = false;

  /** Where the eye and its target are this frame, for a Wick standing at (x, y) with feet at `feet`. */
  update(x: number, y: number, feet: number, heading: number): { eye: Vec3; target: Vec3 } {
    const fx = Math.cos(heading), fy = Math.sin(heading);
    // A little over the right shoulder, which is also the open side of the mountain.
    const at = (back: number): [number, number] => [x - fx * back + fy * 14 * (back / BACKS[0]), y - fy * back - fx * 14 * (back / BACKS[0])];

    let wantBack = BACKS[BACKS.length - 1], wantRise = CLIMB_MOST;
    for (const back of BACKS) {
      const [ex, ey] = at(back);
      const need = sightHeight(this.island, ex, ey, x, y, feet + CHEST) - feet;
      if (need <= CLIMB_FIRST || back === BACKS[BACKS.length - 1]) {
        wantBack = back;
        wantRise = Math.min(CLIMB_MOST, Math.max(RISE * (0.55 + 0.45 * (back / BACKS[0])), need));
        break;
      }
    }
    if (!this.settled) {
      this.back = wantBack;
      this.rise = wantRise;
      this.base = feet;
      this.settled = true;
    } else {
      this.back += (wantBack - this.back) * 0.14;
      // Up quickly so the Wick is never lost, down gently.
      this.rise += (wantRise - this.rise) * (wantRise > this.rise ? 0.35 : 0.06);
      // Following the height a little behind keeps hops from bobbing the view.
      this.base += (feet - this.base) * 0.2;
    }
    const [ex, ey] = at(this.back);
    const reach = 42 * (this.back / BACKS[0]);
    // Turned a little into the mountain, so the wall of the turn above stays in view.
    const inward = 24 * (this.back / BACKS[0]);
    return {
      eye: { x: ex, y: ey, z: this.base + this.rise },
      target: { x: x + fx * reach - fy * inward, y: y + fy * reach + fx * inward, z: this.base + 14 },
    };
  }
}
