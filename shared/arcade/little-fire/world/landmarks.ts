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

    // Amber Crags cliff ring
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 1.35 - 0.3;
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
