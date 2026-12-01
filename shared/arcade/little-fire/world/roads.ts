/** Dirt roads and the fences beside them. */
import type { WorldDraft } from "./generate";
import type { QuadSlot } from "./camps";
import type { Terrain } from "./terrain";

/** Dirt roads linking clearing → bridges → far-bank camps, and clearing → near-bank camps. */
export function placeRoads(terrain: Terrain, quadSlots: QuadSlot[]): void {
    const westBridge = terrain.bridges[0];
    const eastBridge = terrain.bridges[terrain.bridges.length - 1];
    const farWSlot = quadSlots[0];
    const farESlot = quadSlots[1];
    const nearWSlot = quadSlots[2];
    const nearESlot = quadSlots[3];
    for (const br of terrain.bridges) {
      const nearY = br.y - terrain.riverSide * 62;
      const farY = br.y + terrain.riverSide * 62;
      terrain.roads.push([0, 0, br.x, nearY], [br.x, nearY, br.x, farY]);
    }
    terrain.roads.push(
      [westBridge.x, westBridge.y + terrain.riverSide * 62, farWSlot.x, farWSlot.y],
      [eastBridge.x, eastBridge.y + terrain.riverSide * 62, farESlot.x, farESlot.y],
      [0, 0, nearWSlot.x, nearWSlot.y],
      [0, 0, nearESlot.x, nearESlot.y],
    );
}

/** Split-rail fences lining the camp-to-bridge roads (outside clearing and river). */
export function placeFences(terrain: Terrain, draft: WorldDraft): void {
    const westBridge = terrain.bridges[0];
    const eastBridge = terrain.bridges[terrain.bridges.length - 1];
    for (const [bx, by] of [[westBridge.x, westBridge.y], [eastBridge.x, eastBridge.y]] as const) {
      const approachY = by - terrain.riverSide * 55;
      const len = Math.hypot(bx, approachY) || 1;
      const ux = bx / len, uy = approachY / len;
      const px = -uy * 24, py = ux * 24;
      for (const u of [0.42, 0.68]) {
        const ax = Math.round(bx * u + px), ay = Math.round(approachY * u + py);
        const fx = Math.round(ax + ux * 22), fy = Math.round(ay + uy * 22);
        if (!terrain.waterAt(ax, ay) && !terrain.waterAt(fx, fy)) {
          draft.fences.push({ ax, ay, bx: fx, by: fy });
        }
      }
    }
}
