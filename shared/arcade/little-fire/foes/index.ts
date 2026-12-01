/**
 * Every foe kind's definition, keyed by kind. Add a kind by adding its file
 * and an entry here; `FoeKind` (models.ts) and its voxel model come first.
 */
import type { FoeKind } from "../models";
import { bat } from "./bat";
import { brute } from "./brute";
import { crawler } from "./crawler";
import { imp } from "./imp";
import { shaman } from "./shaman";
import { spitter } from "./spitter";
import { stalker } from "./stalker";
import { titan } from "./titan";
import type { AnyFoeArchetype, FoeLook, FoeTuning } from "./types";

export const FOES: Readonly<Record<FoeKind, AnyFoeArchetype>> = {
  imp, stalker, brute, titan, bat, spitter, crawler, shaman,
};

/** A per-kind table read from the definitions (kept for callers that index by kind). */
export function foeTable<T>(pick: (tuning: FoeTuning, look: FoeLook) => T): Record<FoeKind, T> {
  const out = {} as Record<FoeKind, T>;
  for (const kind of Object.keys(FOES) as FoeKind[]) out[kind] = pick(FOES[kind].tuning, FOES[kind].look);
  return out;
}

export type { AnyFoeArchetype, FoeArchetype, FoeCtx, FoeLook, FoeRigSpec, FoeTellPaint, FoeTuning } from "./types";
export { altitudeOf, outOfBladeReach, type BatBrain } from "./bat";
export { imp, type ImpBrain } from "./imp";
export { titanBrain, type TitanBrain } from "./titan";
export type { CrawlerBrain } from "./crawler";
export { stalker, STALKER_CROUCH, type StalkerBrain } from "./stalker";
