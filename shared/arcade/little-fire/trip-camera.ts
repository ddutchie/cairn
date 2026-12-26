/**
 * The camera of a cavern or a realm: how it stands to what it follows, and how
 * far it pulls back to keep two players at one screen (`net/couch.ts`) in it.
 */
import { middleOf } from "./net/couch";
import type { LittleFireSim } from "./sim";

interface Shot { eyeY: number; eyeZ: number; lookY: number; lookZ: number }
/** Eye and target from the spot followed: a cavern's and a realm's, and the wider one of the camp at the World Tree's roots. */
export const STAGE_SHOT: Shot = { eyeY: -105, eyeZ: 155, lookY: 22, lookZ: 0 };
export const CAMP_SHOT: Shot = { eyeY: -104, eyeZ: 112, lookY: 30, lookZ: 4 };

/** The furthest two players pull it back: rock closes in sooner than the valley's open ground does. */
export const PULL_MOST = 1.45;
/** A friend in the picture draws every camera back a little, to this share of its closeness, so there is room for both. */
export const TOGETHER = 0.87;
/** Whether one is close enough for that; `was` keeps it from going back and forth at the edge. */
export function friendNear({ local, players }: LittleFireSim, was: boolean): boolean {
  return players.some(p => p !== local && Math.hypot(p.body.x - local.body.x, p.body.y - local.body.y) < (was ? 230 : 185));
}

/** For two, it follows a little nearer the viewer than their middle, which lifts them clear of the buttons. */
export const PULL_LOWER = 12;

/** The share of half the screen, from its middle, the two are kept in: clear of the edges, the rows at the top and the buttons. */
const ACROSS = 0.86, ABOVE = 0.62, BELOW = 0.52;
/** Feet to the top of a name. */
const TALL = 30;
const HALF_VIEW = Math.tan((50 * Math.PI) / 360);

/** How far back (1 is the usual distance) the camera must be for both players. `aspect` is the whole screen's. */
export function tripPull(sim: LittleFireSim, aspect: number): number {
  const shot = sim.stage ? STAGE_SHOT : CAMP_SHOT, mid = middleOf(sim);
  // Along the ground and up, the way the camera looks and the screen's own up.
  const dy = shot.lookY - shot.eyeY, dz = shot.lookZ - shot.eyeZ, length = Math.hypot(dy, dz);
  const ahead = { y: dy / length, z: dz / length }, up = { y: -dz / length, z: dy / length };
  const eye = { y: shot.eyeY - PULL_LOWER, z: shot.eyeZ };
  const depth = -(eye.y * ahead.y + eye.z * ahead.z), high = eye.y * up.y + eye.z * up.z;
  let pull = 1;
  for (const { mind, body } of sim.players) {
    if (mind) continue;
    for (const tall of [0, TALL]) {
      const x = Math.abs(body.x - mid.x), y = body.y - mid.y, z = body.z - mid.z + tall;
      const far = y * ahead.y + z * ahead.z, rise = y * up.y + z * up.z;
      const [across, above, below] = [ACROSS * HALF_VIEW * aspect, ABOVE * HALF_VIEW, BELOW * HALF_VIEW];
      pull = Math.max(pull, (x / across - far) / depth, (rise - above * far) / (above * depth + high), (-rise - below * far) / (below * depth - high));
    }
  }
  return pull;
}
