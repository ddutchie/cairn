/**
 * Landmark formations: flanking crags and a runestone by the clearing, the
 * cavern arch and crystals, the crag ring, the ruins and the hollow ring.
 */
import { WORLD_SCALE as WS } from "../ground";
import type { WorldDraft } from "./generate";
import type { Terrain } from "./terrain";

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
  const wayY = 76 * terrain.riverSide;
  if (!terrain.waterAt(4, wayY)) {
    draft.rocks.push({
      x: 4,
      y: wayY,
      z: terrain.groundHeight(4, wayY),
      kind: "runestone",
      variant: 0,
      scale: 1.0,
      yaw: 0.12,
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

/**
 * Turn the Amber Crags ring so its gap faces the road coming in, wherever its
 * quadrant put it (it always opened toward -y, so the road could arrive
 * through the cliffs). Runs after the trees and rocks are scattered, so the
 * world's random numbers, and every tree a save refers to by id, stay as they
 * were; the few trees and stones the moved cliffs land on are taken out.
 */
export function turnCragRing(terrain: Terrain, draft: WorldDraft): void {
  const zc = terrain.zoneCenters.crags;
  if (!zc) return;
  let road: readonly number[] | null = null, best = 40 * 40;
  for (const r of terrain.roads) {
    for (const [ex, ey, ox, oy] of [[r[2], r[3], r[0], r[1]], [r[0], r[1], r[2], r[3]]]) {
      const d = (ex - zc.x) ** 2 + (ey - zc.y) ** 2;
      if (d < best) { best = d; road = [ox, oy]; }
    }
  }
  if (!road) return;
  const turn = Math.atan2(road[1] - zc.y, road[0] - zc.x) - CRAG_GAP;
  const ring = draft.rocks.filter((r) => r.kind === "crag" && Math.hypot(r.x - zc.x, r.y - zc.y) < CRAG_RING_R * WS);
  for (const rk of ring) {
    const a = cragAngle(rk.variant, turn);
    rk.x = Math.round(zc.x + Math.cos(a) * 58 * WS);
    rk.y = Math.round(zc.y + Math.sin(a) * 52 * WS);
    rk.z = terrain.groundHeight(rk.x, rk.y);
    rk.yaw = a;
  }
  // The same clearance the scatter keeps from rocks.
  const hit = (x: number, y: number, r: number) => ring.some((rk) => Math.hypot(x - rk.x, y - rk.y) < r);
  draft.trees = draft.trees.filter((t) => !hit(t.x, t.y, 26));
  draft.rocks = draft.rocks.filter((r) => ring.includes(r) || !(r.kind === "rock" || r.kind === "flower") || !hit(r.x, r.y, 20));
}

