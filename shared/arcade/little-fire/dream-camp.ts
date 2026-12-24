/**
 * The dream camp at the World Tree's roots: a clearing with a reflection of
 * the hearth (where the ember is taken) and the tent, a doorway back out to
 * the valley, an arch to each realm, and the first branch leading out over the
 * void to where the Bifröst starts.
 *
 * It lives far off the valley's map (`REALM_X`), so nothing on the surface
 * (the fire, the camps, the village) is ever "nearby" while the hero is here.
 * Layout and queries only: the rules are in `systems/realm.ts` and the drawing
 * in `passes/realm/dream-camp.ts`.
 */

/** Where the realm sits in world space: far past the valley's edge. */
export const REALM_X = 40000;
/** The clearing's middle, where the reflected hearth burns, and its radius. */
export const DREAM = { x: REALM_X, y: -230, r: 110 } as const;
/** The tent, to the right of the hearth, and the doorway back out, on the left. */
export const DREAM_TENT = { x: REALM_X + 62, y: -250 } as const;
export const DREAM_DOOR = { x: REALM_X - 96, y: -232 } as const;
/** The first branch: from the clearing's far edge to the bridge's start at y 0. */
export const BRANCH_FROM = DREAM.y + DREAM.r - 20;
export const BRANCH_HALF = 13;

/** Ratatoskr's perch on a mossy root stump beside the path to the first branch. */
export const RATATOSKR = { x: DREAM.x - 36, y: DREAM.y + 58 } as const;

export type RealmBranchId = "bifrost" | "niflheim" | "jotunheim" | "svartalfheim" | "muspelheim";

/** A realm branch leaving the dream camp clearing along the northern rim. */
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
 * All branches around the dream camp's northern arc, cleanly clear of the
 * doorway (180°) and the tent (~−10°). Helheim enters from the cavern below.
 */
export const REALM_BRANCHES: readonly RealmBranch[] = [
  { id: "muspelheim", name: "MUSPELHEIM", openDay: 10, actLabel: "ACT IV", deg: 150, accent: "#ff7248", built: true },
  { id: "niflheim", name: "NIFLHEIM", openDay: 5, actLabel: "ACT II", deg: 122, accent: "#9be0ff", built: true },
  { id: "bifrost", name: "BIFROST", openDay: 4, actLabel: "ACT II", deg: 90, accent: "#c8b4ff", built: true },
  { id: "jotunheim", name: "JOTUNHEIM", openDay: 7, actLabel: "ACT III", deg: 60, accent: "#d4b47c", built: true },
  { id: "svartalfheim", name: "SVARTALFHEIM", openDay: 7, actLabel: "ACT III", deg: 34, accent: "#ffa85c", built: true },
];

/** Where a branch meets the clearing's inner rim, facing inward toward the hearth. */
export function branchSpot(branch: RealmBranch): { x: number; y: number; rad: number } {
  const rad = branch.deg * Math.PI / 180;
  const r = DREAM.r - 12;
  return { x: DREAM.x + Math.cos(rad) * r, y: DREAM.y + Math.sin(rad) * r, rad };
}

/** Whether `(x, y)` is in the dream camp or on the branch out of it. */
export function inDreamCamp(x: number, y: number): boolean {
  if (Math.hypot(x - DREAM.x, y - DREAM.y) <= DREAM.r) return true;
  return y >= BRANCH_FROM && y < 0 && Math.abs(x - centerX(y)) <= BRANCH_HALF;
}

/** The branch's x at `y`: it sways, and the bridge begins the way it was going. */
export function centerX(y: number): number {
  return REALM_X + 70 * Math.sin(y / 260);
}

/** The branch's heading at `y` (radians from +y toward +x). */
export function heading(y: number): number {
  return Math.atan((70 / 260) * Math.cos(y / 260));
}
