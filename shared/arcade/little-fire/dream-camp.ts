/**
 * The dream camp at the World Tree's roots: the valley's own camp again, every
 * tree, stone and tent where the run's seed put it round the hearth (whose
 * reflection gives the ember), on a clearing walled by roots. A doorway leads
 * back out to the valley and an arch to each realm; the Bifröst's is a window
 * of rainbow light.
 *
 * It lives far off the valley's map (`REALM_X`), so nothing on the surface
 * (the fire, the camps, the village) is ever "nearby" while the hero is here.
 * A spot in the valley is reflected at itself plus `DREAM`, the hearth being
 * the valley's origin. Layout and queries only: the rules are in
 * `systems/realm.ts` and the drawing in `passes/realm/dream-camp.ts`.
 */
import { RUNESTONE } from "./world/landmarks";

/** Where the realm sits in world space: far past the valley's edge. */
export const REALM_X = 40000;
/** The clearing's middle, where the reflected hearth burns, and its radius: room for what stands round the valley's hearth, and the arches past it. */
export const DREAM = { x: REALM_X, y: -230, r: 150 } as const;
/** The doorway back out, on the left. */
export const DREAM_DOOR = { x: DREAM.x - 134, y: DREAM.y } as const;

/** Ratatoskr sits on the runestone, which stands towards the river. */
export function ratatoskrAt(riverSide: number): { x: number; y: number } {
  return { x: DREAM.x + RUNESTONE.x, y: DREAM.y + RUNESTONE.y * riverSide };
}

export type RealmBranchId = "bifrost" | "niflheim" | "jotunheim" | "svartalfheim" | "muspelheim";

/** A realm's arch on the dream camp's northern rim. */
export interface RealmBranch {
  id: RealmBranchId;
  name: string;
  /** The day this realm opens in the story (matches REALMS-PLAN.md). */
  openDay: number;
  actLabel: string;
  /** Angle around the clearing perimeter (degrees, 90° = +y north). */
  deg: number;
  accent: string;
  /** Whether the realm itself is playable yet. */
  built: boolean;
}

/**
 * All arches round the dream camp's northern arc, clear of the doorway (180°)
 * and with a straight way from the hearth between the crags (140° and 37°) and
 * past the runestone (87°). Helheim enters from the cavern below.
 */
export const REALM_BRANCHES: readonly RealmBranch[] = [
  { id: "muspelheim", name: "MUSPELHEIM", openDay: 10, actLabel: "ACT IV", deg: 157, accent: "#ff7248", built: true },
  { id: "niflheim", name: "NIFLHEIM", openDay: 5, actLabel: "ACT II", deg: 126, accent: "#9be0ff", built: true },
  { id: "bifrost", name: "BIFROST", openDay: 4, actLabel: "ACT II", deg: 100, accent: "#c8b4ff", built: true },
  { id: "jotunheim", name: "JOTUNHEIM", openDay: 7, actLabel: "ACT III", deg: 62, accent: "#d4b47c", built: true },
  { id: "svartalfheim", name: "SVARTALFHEIM", openDay: 7, actLabel: "ACT III", deg: 20, accent: "#ffa85c", built: true },
];

/** Where an arch stands on the clearing's inner rim, facing inward toward the hearth. */
export function branchSpot(branch: RealmBranch): { x: number; y: number; rad: number } {
  const rad = branch.deg * Math.PI / 180;
  const r = DREAM.r - 12;
  return { x: DREAM.x + Math.cos(rad) * r, y: DREAM.y + Math.sin(rad) * r, rad };
}

/** Whether `(x, y)` is in the dream camp. */
export function inDreamCamp(x: number, y: number): boolean {
  return Math.hypot(x - DREAM.x, y - DREAM.y) <= DREAM.r;
}

/** Whether `(x, y)` is in the mouth of an arch or the doorway, where nothing may stand. */
export function inDreamWay(x: number, y: number): boolean {
  return Math.hypot(x - DREAM_DOOR.x, y - DREAM_DOOR.y) < 34 ||
    REALM_BRANCHES.some(b => { const p = branchSpot(b); return Math.hypot(x - p.x, y - p.y) < 30; });
}
