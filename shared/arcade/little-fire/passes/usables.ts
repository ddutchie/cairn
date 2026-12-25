/**
 * What can be used in the valley and the caves, for `usable.ts` to mark. The
 * one in reach is always the one the button acts on, so the order here is the
 * button's own.
 */
import type { Mesh3D, Tri3D } from "../../pixel/raster3d";
import type { CaveGate } from "../cave";
import { getForestMeshes } from "../models";
import type { LittleFireSim } from "../sim";
import type { FrameCtx } from "./frame";
import type { Usable } from "./usable";
import { boxTris, meshFromTris } from "./village";
import { getPortalMesh } from "./world-tree";

type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
const meshes = new Map<string, Mesh3D>();

/** The shape of a thing the passes draw as plain boxes. */
function boxed(key: string, color: readonly [number, number, number], boxes: () => Box[]): Mesh3D {
  let mesh = meshes.get(key);
  if (!mesh) {
    const tris: Tri3D[] = [], [r, g, b] = color;
    for (const [x0, y0, z0, x1, y1, z1] of boxes()) boxTris({ x0, y0, z0, x1, y1, z1, r, g, b }, tris);
    meshes.set(key, mesh = meshFromTris(tris)!);
  }
  return mesh;
}

const STONE = [96, 98, 106] as const, WOOD = [58, 44, 36] as const;

function beamMesh(yaw: number): Mesh3D {
  return boxed(`beam${yaw}`, WOOD, () => Array.from({ length: 9 }, (_, i): Box => {
    const x = Math.cos(yaw) * (i - 4) * 2.4, y = Math.sin(yaw) * (i - 4) * 2.4, z = 2 + i * 0.35;
    return [x - 1.6, y - 1.6, z, x + 1.6, y + 1.6, z + 2.8];
  }));
}

export type ValleyFrame = Pick<FrameCtx, "cx" | "cy" | "pitBaseZ" | "pitUnlit" | "propR2" | "sim">;

export function valleyUsables(f: ValleyFrame): Usable[] {
  const s = f.sim, out: Usable[] = [];
  if (s.state !== "play" || s.cozyMode || s.cutaway || s.cave || s.realm) return out;
  let taken = false;
  /** Only the first in reach is the button's. */
  const add = (inReach: boolean, u: Omit<Usable, "near">) => {
    const near = inReach && !taken;
    taken ||= inReach;
    if (near || (u.spot.x - f.cx) ** 2 + (u.spot.y - f.cy) ** 2 <= f.propR2) out.push({ ...u, near });
  };
  const door = s.caveEntrance, root = s.realmSystem.root, event = s.edgeEvent, fire = s.fire;
  if (door && s.phase === "day" && !s.hasAttemptedCave) {
    add(s.canEnterCave, { spot: { mesh: getForestMeshes().cavernArch, x: door.x, y: door.y, z: door.z, yaw: 0, scale: 1.4 }, can: true, named: true });
  }
  if (root && s.nearRoot) {
    add(true, { spot: { mesh: getPortalMesh(), x: root.x, y: root.y, z: root.z, yaw: 0, scale: 1 }, can: !s.realmSystem.climbBlocked, bare: true });
  }
  if (event && s.nearbyEdgeEvent) {
    const mesh = boxed("event", STONE, () => [[-8, -8, 0, 8, 8, 3], [-5, -5, 3, 5, 5, 6], [-3.6, -3.6, 9, 3.6, 3.6, 18]]);
    add(true, { spot: { mesh, x: event.x, y: event.y, z: event.z, yaw: 0, scale: 1 }, can: true, bare: true });
  }
  // People carry their names and speak up when the hero is near, and a windbreak goes where nothing stands yet.
  taken ||= !!s.nearbyRimNomad || !!s.nearbyNpc || s.promptWindbreak;
  // A burning fire needs no telling, and a rim round every stone of the pit is only noise.
  add(s.canFeedFire, {
    spot: { mesh: f.pitUnlit, x: fire.x, y: fire.y, z: f.pitBaseZ(fire.x, fire.y), yaw: 0, scale: 1 }, can: true, bare: true, named: fire.lit,
  });
  const stone = s.rocks.find(r => r.kind === "runestone");
  if (stone) {
    add(!!s.nearbyRunestone, {
      spot: { mesh: getForestMeshes().runestone, x: stone.x, y: stone.y, z: stone.z, yaw: stone.yaw, scale: stone.scale }, can: true, quiet: !s.runestoneUnread,
    });
  }
  if (s.village?.burned) {
    const near = s.nearbyBeam;
    for (const c of s.village.cottages) for (const b of c.beams) {
      if (b.hp > 0) add(b === near, { spot: { mesh: beamMesh(b.yaw), x: b.x, y: b.y, z: b.z, yaw: 0, scale: 1 }, can: true });
    }
  }
  const penguin = !s.canPlaceTorch && s.nearbyCozyPenguin;
  if (penguin) {
    const mesh = boxed("penguin", STONE, () => [[-4, -4, 0, 4, 4, 16]]);
    add(true, { spot: { mesh, x: penguin.x, y: penguin.y, z: penguin.z, yaw: 0, scale: 1 }, can: true, bare: true });
  }
  return out;
}

const SIGHT = 200;

export function caveUsables(s: LittleFireSim, altarMesh: Mesh3D): Usable[] {
  const cave = s.cave, out: Usable[] = [];
  if (!cave || s.state !== "play") return out;
  const { hero } = s, { sluice } = cave;
  let taken = false;
  const add = (inReach: boolean, mesh: Mesh3D, at: { x: number; y: number; z: number }, more: Partial<Usable> = {}) => {
    const near = inReach && !taken;
    taken ||= inReach;
    // A floor above or below is another room.
    if (near || (Math.hypot(at.x - hero.x, at.y - hero.y) < SIGHT && Math.abs(at.z - hero.z) < 40)) {
      out.push({ spot: { mesh, ...at, yaw: 0, scale: 1 }, near, can: true, ...more });
    }
  };
  const altar = s.helheimAltarSpot;
  if (altar) add(s.canEnterHelheimFromCave, altarMesh, altar);
  if (!sluice.drained) {
    const mesh = boxed("sluice", STONE, () => [[-8, -6, 0, 8, 6, 4], [-4, -7.5, 13, 4, -4.5, 16]]);
    add(s.canDrainCaveLake, mesh, { x: sluice.x, y: sluice.y, z: s.surfaceZ(sluice.x, sluice.y) });
  }
  const slab = (g: CaveGate) => {
    const h = g.halfSpan;
    return g.axis === "ew" ? boxed(`ew${h}`, STONE, () => [[-h, 0, 0, h, 4, 24]]) : boxed(`ns${h}`, STONE, () => [[0, -h, 0, 4, h, 24]]);
  };
  const foot = (g: CaveGate) => ({ x: g.x, y: g.y, z: g.axis === "ew" ? s.surfaceZ(g.x, g.y - 3) : s.surfaceZ(g.x - 3, g.y) });
  const unbar = s.nearbyGateLever;
  for (const g of cave.gates) {
    if (!g.openFromFar || g.unbarred || !g.lever) continue;
    // It can be unbarred at the gate too: mark whichever the hero stands at.
    const atGate = g === unbar && Math.hypot(g.lever.x - hero.x, g.lever.y - hero.y) > Math.hypot(g.x - hero.x, g.y - hero.y);
    if (atGate) add(true, slab(g), foot(g));
    else add(g === unbar, boxed("lever", STONE, () => [[-6, -5, 0, 6, 5, 3.5], [-3.5, -6.5, 12, 3.5, -3.5, 15]]), g.lever);
  }
  const drop = s.nearbyCaveDrop;
  if (drop) {
    const along = drop.dir === "N" || drop.dir === "S", d = drop.dir === "N" || drop.dir === "E" ? 5 : -5;
    const mesh = boxed(`drop${drop.dir}`, STONE, () => [[-18, -12, 7], [12, 18, 7], [-8, 8, 1.4]].map(([a, b, tall]): Box => (
      along ? [a, d - 2, 0, b, d + 2, tall] : [d - 2, a, 0, d + 2, b, tall]
    )));
    add(true, mesh, { x: drop.lipX, y: drop.lipY, z: drop.lipZ });
  }
  // Cracks are for finding: a wall is marked only once the hero is at it.
  const wall = s.nearbyCrackedWall;
  if (wall) add(true, boxed("wall", STONE, () => [[-4, -12, 0, 4, 12, 25]]), { x: wall.x, y: wall.y, z: s.surfaceZ(wall.x, wall.y) });
  const shut = s.nearbyBarredGate ?? s.nearbyKeyLockedGate;
  if (shut) add(true, slab(shut), foot(shut), { can: false });
  return out;
}
