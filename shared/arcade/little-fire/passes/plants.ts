/**
 * Plants and small dressing that stand still but for the wind: decor, undergrowth
 * and flowers. What never changes about each is worked out once, and whether it is
 * in view, may hide the hero or is being brushed past is asked of a patch of ground
 * at a time, so a frame only adds the sway.
 */
import { placeMesh, type Mesh3D, type PlacedMesh } from "../../pixel/raster3d";
import type { FrameCtx } from "./frame";
import { treeWind } from "./shared";

export type PlantsFrame = Pick<FrameCtx, "bendOut" | "cam" | "cx" | "cy" | "cz" | "fb" | "foregroundFade" | "mayFade" | "sim" | "wake">;

/** How a kind of planting moves: wind strength, beat and lean, and how far a passer-by pushes it. */
interface Sway { wind: number; beat: number; phaseX: number; phaseY: number; lean: number; push: number; press: number }
export const DECOR_SWAY: Sway = { wind: 1.6, beat: 0.09, phaseX: 0.05, phaseY: 0.03, lean: 0.4, push: 1, press: 1 };
export const FLOWER_SWAY: Sway = { wind: 0.45, beat: 0.08, phaseX: 0.04, phaseY: 0, lean: 0.35, push: 0.7, press: 0.8 };

export interface Plant { mesh: Mesh3D; x: number; y: number; z: number; yaw: number; scale: number; emit: number; sways: boolean }

interface Planted {
  at: PlacedMesh;
  emit: number;
  sways: boolean;
  /** Reach of its mesh with room for the sway. */
  rad: number;
  top: number;
  sinPhase: number;
  cosPhase: number;
}
interface Patch { x: number; y: number; z: number; r: number; plants: Planted[] }
export interface Planting {
  sway: Sway;
  patches: Patch[];
  /** The patches in reach of a spot, kept until the camera's focus has moved `WINDOW` units from it. */
  near: { x: number; y: number; reach: number; patches: Patch[] };
}

const WINDOW = 40;
/** Units a side. Plants are sparse: on much smaller ground than this, testing the patches costs what testing each plant would. */
const PATCH = 140;
/** Room kept round a plant for its sway, and round a patch for the camera's sight line (`foregroundFade`). */
const SWAY_ROOM = 6, FADE_ROOM = 26;

export function plantOut(plants: readonly Plant[], sway: Sway): Planting {
  const cells = new Map<string, Planted[]>();
  for (const p of plants) {
    const key = `${Math.floor(p.x / PATCH)}:${Math.floor(p.y / PATCH)}`;
    const phase = p.x * sway.phaseX + p.y * sway.phaseY;
    const planted: Planted = {
      at: placeMesh(p.mesh, p.x, p.y, p.z, p.yaw, p.scale), emit: p.emit, sways: p.sways,
      rad: p.mesh.rad * p.scale + (p.sways ? SWAY_ROOM : 0),
      top: p.z + (p.mesh.cz + p.mesh.rad) * p.scale,
      sinPhase: Math.sin(phase), cosPhase: Math.cos(phase),
    };
    const cell = cells.get(key);
    if (cell) cell.push(planted);
    else cells.set(key, [planted]);
  }
  const patches: Patch[] = [];
  for (const list of cells.values()) {
    let x = 0, y = 0, z = 0, r = 0;
    for (const { at } of list) { x += at.x; y += at.y; z += at.cz; }
    x /= list.length; y /= list.length; z /= list.length;
    for (const { at, rad } of list) r = Math.max(r, Math.hypot(at.x - x, at.y - y, at.cz - z) + rad);
    patches.push({ x, y, z, r, plants: list });
  }
  return { sway, patches, near: { x: 0, y: 0, reach: -1, patches: [] } };
}

function patchesNear(planting: Planting, x: number, y: number, reach: number): readonly Patch[] {
  const { near } = planting;
  if (Math.abs(x - near.x) > WINDOW || Math.abs(y - near.y) > WINDOW || reach > near.reach || reach < near.reach - 2 * WINDOW) {
    near.x = x;
    near.y = y;
    near.reach = reach + WINDOW;
    near.patches = planting.patches.filter((p) => {
      const far = near.reach + WINDOW + p.r;
      return Math.abs(p.x - x) <= far && Math.abs(p.y - y) <= far;
    });
  }
  return near.patches;
}

/** Draw what stands within `reach` of the camera's focus, measured round it or (`square`) along each axis. */
export function drawPlanting(f: PlantsFrame, planting: Planting, reach: number, square: boolean): void {
  const { cam, fb, cx, cy, cz, wake, bendOut } = f, s = f.sim, { sway } = planting;
  const wind = s.calm ? 0 : treeWind(s.weather, s.gustWarn) * sway.wind;
  const sinBeat = Math.sin(s.t * sway.beat), cosBeat = Math.cos(s.t * sway.beat);
  const reach2 = reach * reach;
  for (const patch of patchesNear(planting, cx, cy, reach)) {
    const px = Math.abs(patch.x - cx), py = Math.abs(patch.y - cy), far = reach + patch.r;
    if (px > far || py > far) continue;
    const view = fb.sphereView(cam, patch.x, patch.y, patch.z, patch.r);
    if (view === "out") continue;
    const nearEdge = square ? px + patch.r > reach || py + patch.r > reach : Math.hypot(px, py) + patch.r > reach;
    const mayFade = f.mayFade(cam, cx, cy, patch.x, patch.y, patch.r + FADE_ROOM);
    const brushed = wake.reaches(patch.x, patch.y, patch.r);
    for (const p of patch.plants) {
      const at = p.at;
      if (nearEdge) {
        const dx = at.x - cx, dy = at.y - cy;
        if (square ? dx > reach || dx < -reach || dy > reach || dy < -reach : dx * dx + dy * dy > reach2) continue;
      }
      if (view === "part" && fb.sphereHidden(cam, at.x, at.y, at.cz, p.rad)) continue;
      if (mayFade) {
        const fade = f.foregroundFade(cam, cx, cy, cz, at.x, at.y, p.top, at.mesh.rad * at.scale);
        if (fade === "hide") continue;
        fb.stipple = fade === "stipple";
      }
      if (p.sways) {
        const sw = wind * (0.6 + 0.4 * (sinBeat * p.cosPhase + cosBeat * p.sinPhase));
        fb.swayX = sw;
        fb.swayY = sw * sway.lean;
        if (brushed) {
          wake.bendAt(at.x, at.y, s.calm, bendOut);
          fb.swayX += bendOut.bx * sway.push;
          fb.swayY += bendOut.by * sway.push;
          fb.swayZ = bendOut.bz * sway.press;
        }
        fb.swayH = p.top - at.z;
      }
      fb.drawPlaced(cam, at, p.emit);
      fb.stipple = false;
      fb.swayX = fb.swayY = fb.swayZ = 0;
    }
  }
}
