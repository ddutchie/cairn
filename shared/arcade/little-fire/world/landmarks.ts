/**
 * Landmark formations: flanking crags and a runestone by the clearing, the
 * cavern arch and crystals, the crag ring, the ruins and the hollow ring.
 */
import { WORLD_SCALE as WS } from "../ground";
import type { WorldDraft } from "./generate";
import type { Terrain } from "./terrain";

/** The runestone by the clearing: `y` is towards the river (times the river's side). */
export const RUNESTONE = { x: 4, y: 76, yaw: 0.12 } as const;

export function placeLandmarks(terrain: Terrain, draft: WorldDraft, rand: () => number): void {
  for (const [cx, baseY, sc, yaw] of [
    [-78, 66, 0.85, 0.2],
    [82, 62, 0.9, 1.1],
    [74, -56, 0.8, 2.4],
  ] as const) {
    const cy = baseY * terrain.riverSide;
    if (!terrain.waterAt(cx, cy) && !terrain.isDirtPath(cx, cy)) {
      draft.rocks.push({
        x: cx,
        y: cy,
        z: terrain.groundHeight(cx, cy),
        kind: "crag",
        variant: 0,
        scale: sc,
        yaw,
      });
    }
  }
  const wayY = RUNESTONE.y * terrain.riverSide;
  if (!terrain.waterAt(RUNESTONE.x, wayY)) {
    draft.rocks.push({
      x: RUNESTONE.x,
      y: wayY,
      z: terrain.groundHeight(RUNESTONE.x, wayY),
      kind: "runestone",
      variant: 0,
      scale: 1.0,
      yaw: RUNESTONE.yaw,
    });
  }

  // Gloomstone Cavern arch & crystals
  const zc = terrain.zoneCenters;
  const archDy = Math.sign(zc.cavern.y || 1) * 32 * WS;
  const archY = terrain.waterAt(zc.cavern.x, zc.cavern.y + archDy) ? zc.cavern.y - archDy : zc.cavern.y + archDy;
  draft.rocks.push({
    x: zc.cavern.x,
    y: archY,
    z: terrain.groundHeight(zc.cavern.x, archY),
    kind: "cavern-arch",
    variant: 0,
    scale: 1.35,
    yaw: 0,
  });
  for (const [ox, oy, sc] of [
    [-34, 18, 1.0],
    [32, 22, 1.1],
    [-42, -16, 0.85],
    [38, -12, 0.9],
  ] as const) {
    const rx = zc.cavern.x + ox * WS, ry = zc.cavern.y + oy * WS;
    draft.rocks.push({
      x: rx,
      y: ry,
      z: terrain.groundHeight(rx, ry),
      kind: "crystal",
      variant: 0,
      scale: sc,
      yaw: rand() * 6.28,
    });
  }

  // Amber Crags cliff ring (turned toward its road later, by `turnCragRing`)
  for (let i = 0; i < 7; i++) {
    const a = cragAngle(i);
    const rx = Math.round(zc.crags.x + Math.cos(a) * 58 * WS);
    const ry = Math.round(zc.crags.y + Math.sin(a) * 52 * WS);
    draft.rocks.push({
      x: rx,
      y: ry,
      z: terrain.groundHeight(rx, ry),
      kind: "crag",
      variant: i,
      scale: 0.95 + (i % 3) * 0.25,
      yaw: a,
    });
  }

  // Ancient Stone Ruins courtyard remnants
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const rx = Math.round(zc.ruins.x + Math.cos(a) * 44 * WS);
    const ry = Math.round(zc.ruins.y + Math.sin(a) * 44 * WS);
    draft.rocks.push({
      x: rx,
      y: ry,
      z: terrain.groundHeight(rx, ry),
      kind: "ruin",
      variant: i,
      scale: 0.9 + (i % 2) * 0.25,
      yaw: a,
    });
  }

  // Peat Hollow crystal & mushroom ring
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const rx = Math.round(zc.hollow.x + Math.cos(a) * 42 * WS);
    const ry = Math.round(zc.hollow.y + Math.sin(a) * 42 * WS);
    draft.rocks.push({
      x: rx,
      y: ry,
      z: terrain.groundHeight(rx, ry),
      kind: i % 2 === 0 ? "crystal" : "flower",
      variant: i,
      scale: 1.1,
      yaw: a,
    });
  }
}

/** The crag ring's seven cliffs sit on an arc that leaves a gap on one side. */
const CRAG_ARC = Math.PI * 1.35;
const cragAngle = (i: number, turn = 0) => (i / 7) * CRAG_ARC - 0.3 + turn;
/** Where the ring's gap faces before it is turned: opposite the middle cliff. */
const CRAG_GAP = cragAngle(3) + Math.PI;
const CRAG_RING_R = 80;

/** The far end of the road that ends at a camp, or null if no road reaches it. */
function roadFrom(terrain: Terrain, c: { x: number; y: number }): readonly [number, number] | null {
  let road: readonly [number, number] | null = null, best = 40 * 40;
  for (const r of terrain.roads) {
    for (const [ex, ey, ox, oy] of [[r[2], r[3], r[0], r[1]], [r[0], r[1], r[2], r[3]]]) {
      const d = (ex - c.x) ** 2 + (ey - c.y) ** 2;
      if (d < best) { best = d; road = [ox, oy]; }
    }
  }
  return road;
}

/** Distance from (x, y) to the segment a–b. */
function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const sx = bx - ax, sy = by - ay, l2 = sx * sx + sy * sy || 1;
  const u = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / l2));
  return Math.hypot(x - ax - sx * u, y - ay - sy * u);
}

/**
 * The six ring pieces of `kinds` standing `r` from the centre, one per variant.
 * The ring was laid before the scatter, so the first of each variant is the
 * ring's, not a scattered stone that happens to stand at the same distance.
 */
function ringAt(draft: WorldDraft, c: { x: number; y: number }, r: number, kinds: readonly string[]) {
  const seen = new Set<number>();
  return draft.rocks.filter((rk) => {
    if (!kinds.includes(rk.kind) || rk.variant > 5 || seen.has(rk.variant)) return false;
    if (Math.abs(Math.hypot(rk.x - c.x, rk.y - c.y) - r) >= 2.5) return false;
    seen.add(rk.variant);
    return true;
  });
}

/**
 * Turn each camp's landmark ring so its way in faces the road coming in,
 * wherever the camp's quadrant put it (they were laid out facing one way, so a
 * road could arrive through the stones):
 *
 * - the Amber Crags cliffs turn their gap to the road;
 * - the Stone Ruins blocks turn so the road runs between two of them;
 * - the Peat Hollow ring turns a flower, not a crystal, onto the road;
 * - a Gloomstone crystal on the road steps off it.
 *
 * Runs after the trees and rocks are scattered, so the world's random numbers,
 * and every tree a save refers to by id, stay as they were; the few trees and
 * stones the moved pieces land on are taken out.
 */
export function turnCampRings(terrain: Terrain, draft: WorldDraft): void {
  const zc = terrain.zoneCenters;
  const moved: WorldDraft["rocks"] = [];
  const place = (rk: WorldDraft["rocks"][number], c: { x: number; y: number }, a: number, rx: number, ry: number) => {
    rk.x = Math.round(c.x + Math.cos(a) * rx);
    rk.y = Math.round(c.y + Math.sin(a) * ry);
    rk.z = terrain.groundHeight(rk.x, rk.y);
    rk.yaw = a;
    moved.push(rk);
  };

  const crags = zc.crags, cragRoad = crags && roadFrom(terrain, crags);
  if (cragRoad) {
    const turn = Math.atan2(cragRoad[1] - crags.y, cragRoad[0] - crags.x) - CRAG_GAP;
    for (const rk of draft.rocks.filter((r) => r.kind === "crag" && Math.hypot(r.x - crags.x, r.y - crags.y) < CRAG_RING_R * WS)) {
      place(rk, crags, cragAngle(rk.variant, turn), 58 * WS, 52 * WS);
    }
  }

  const ruins = zc.ruins, ruinRoad = ruins && roadFrom(terrain, ruins);
  if (ruinRoad) {
    const road = Math.atan2(ruinRoad[1] - ruins.y, ruinRoad[0] - ruins.x);
    for (const rk of ringAt(draft, ruins, 44 * WS, ["ruin"])) place(rk, ruins, road + Math.PI / 6 + (rk.variant / 6) * Math.PI * 2, 44 * WS, 44 * WS);
  }

  const hollow = zc.hollow, hollowRoad = hollow && roadFrom(terrain, hollow);
  if (hollowRoad) {
    // Crystals are the even pieces: put them a sixth of a turn off the road, so a flower lies on it.
    const road = Math.atan2(hollowRoad[1] - hollow.y, hollowRoad[0] - hollow.x);
    for (const rk of ringAt(draft, hollow, 42 * WS, ["crystal", "flower"])) place(rk, hollow, road + Math.PI / 3 + (rk.variant / 6) * Math.PI * 2, 42 * WS, 42 * WS);
  }

  const cavern = zc.cavern, caveRoad = cavern && roadFrom(terrain, cavern);
  if (caveRoad) {
    const npc = draft.npcs.find((n) => n.zone === "cavern");
    const ex = npc?.fireX ?? cavern.x, ey = npc?.fireY ?? cavern.y;
    const len = Math.hypot(caveRoad[0] - ex, caveRoad[1] - ey) || 1;
    const ux = (caveRoad[0] - ex) / len, uy = (caveRoad[1] - ey) / len;
    for (const rk of draft.rocks) {
      if (rk.kind !== "crystal" || rk.variant !== 0 || Math.hypot(rk.x - cavern.x, rk.y - cavern.y) > 60 * WS) continue;
      if (segDist(rk.x, rk.y, ex, ey, caveRoad[0], caveRoad[1]) >= CLEAR_OF_ROAD) continue;
      // Step it sideways, out past the road's edge.
      const along = (rk.x - ex) * ux + (rk.y - ey) * uy;
      const side = (rk.x - ex) * -uy + (rk.y - ey) * ux >= 0 ? 1 : -1;
      rk.x = Math.round(ex + ux * along - uy * side * CLEAR_OF_ROAD);
      rk.y = Math.round(ey + uy * along + ux * side * CLEAR_OF_ROAD);
      rk.z = terrain.groundHeight(rk.x, rk.y);
      moved.push(rk);
    }
  }

  // The same clearance the scatter keeps from rocks.
  const hit = (x: number, y: number, r: number) => moved.some((rk) => Math.hypot(x - rk.x, y - rk.y) < r);
  draft.trees = draft.trees.filter((t) => !hit(t.x, t.y, 26));
  draft.rocks = draft.rocks.filter((r) => moved.includes(r) || !(r.kind === "rock" || r.kind === "flower") || !hit(r.x, r.y, 20));
}

/** How far a landmark stone keeps from a camp road's centre line (the road is 20 either side). */
const CLEAR_OF_ROAD = 30;
