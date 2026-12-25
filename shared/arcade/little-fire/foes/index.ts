/**
 * Every foe kind's definition, keyed by kind. Add a kind by adding its file
 * and an entry here; `FoeKind` (models.ts) and its voxel model come first.
 */
import type { FoeKind } from "../models";
import { bat } from "./bat";
import { brute } from "./brute";
import { crawler } from "./crawler";
import { husk } from "./husk";
import { imp } from "./imp";
import { shaman } from "./shaman";
import { skeleton } from "./skeleton";
import { thief } from "./thief";
import { lurker } from "./lurker";
import { spitter } from "./spitter";
import { stalker } from "./stalker";
import { titan } from "./titan";
import type { AnyFoeArchetype, FoeLook, FoeTuning } from "./types";

export const FOES: Readonly<Record<FoeKind, AnyFoeArchetype>> = {
  imp, stalker, brute, titan, bat, spitter, crawler, shaman, skeleton, thief, lurker, husk,
};

/** A per-kind table read from the definitions (kept for callers that index by kind). */
export function foeTable<T>(pick: (tuning: FoeTuning, look: FoeLook) => T): Record<FoeKind, T> {
  const out = {} as Record<FoeKind, T>;
  for (const kind of Object.keys(FOES) as FoeKind[]) out[kind] = pick(FOES[kind].tuning, FOES[kind].look);
  return out;
}

/** Whether the hero's aim passes this foe by right now (a guarded bone pile). */
export function foeIgnored(e: { kind: FoeKind; brain?: unknown }): boolean {
  return !!FOES[e.kind].ignored?.(e.brain as never);
}

/** Ticks of the visible wind-up before each kind's melee strike (0 = strikes at once). */
export const STRIKE_WINDUP = foeTable(t => t.windup);
/** How far each kind's wound-up strike still reaches when it lands. */
export const STRIKE_REACH = foeTable(t => t.reach);
/** Heavier foes are pushed less (knockback ∝ 1/√mass, after cinderwatch's `hitMonster`). */
export const FOE_MASS = foeTable(t => t.mass);

export type { AnyFoeArchetype, FoeArchetype, FoeCtx, FoeLook, FoeRigSpec, FoeTellPaint, FoeTuning } from "./types";
export { altitudeOf, outOfBladeReach, type BatBrain } from "./bat";
export type { HuskBrain } from "./husk";
export { imp, type ImpBrain } from "./imp";
export { titanBrain, type TitanBrain } from "./titan";
export type { CrawlerBrain } from "./crawler";
export { LURKER_BURST_R, type LurkerBrain } from "./lurker";
export { THIEF_ESCAPE, THIEF_STEAL, type ThiefBrain } from "./thief";
export { danceBeat, DANCE_BEAT, BONE_PILE_TICKS, type SkeletonBrain } from "./skeleton";
export { stalker, STALKER_CROUCH, type StalkerBrain } from "./stalker";
