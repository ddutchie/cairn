/**
 * Laying a world out from a seed and the projects. The steps run in this order
 * and draw from `rand` in this order; each reads only terrain that the steps
 * before it filled in, so neither can be rearranged.
 */
import type { ArcadeProject } from "../../pixel/arcade-data";
import { outsideBeds } from "../systems/refuge";
import { decorRadius, placeDecor, type DecorProp, type DecorSource } from "../decor";
import type { FencePost, RockProp, TorchWard, TreeNode, WandererCamp } from "../sim";
import { WORLD_R } from "../tuning";
import { placeCamps } from "./camps";
import { placeLandmarks, turnCampRings } from "./landmarks";
import { placeBridges, placeRiver } from "./river";
import { placeFences, placeRoads } from "./roads";
import { scatterRocks, scatterTrees } from "./scatter";
import type { Terrain } from "./terrain";

/** What the generation steps fill in as they go. */
export interface WorldDraft {
  trees: TreeNode[];
  rocks: RockProp[];
  npcs: WandererCamp[];
  fences: FencePost[];
}

/** A finished world, in the sim's own field names. */
export interface WorldLayout extends WorldDraft {
  torches: TorchWard[];
  decor: DecorProp[];
  decorBlockers: DecorProp[];
}

/** Fills `terrain` and returns what stands on it. `camp` is what set dressing keeps clear of. */
export function generateWorld(
  terrain: Terrain,
  projects: ArcadeProject[],
  rand: () => number,
  camp: Pick<DecorSource, "seed" | "fire" | "tent">,
): WorldLayout {
  const draft: WorldDraft = { trees: [], rocks: [], npcs: [], fences: [] };
  placeRiver(terrain, rand);
  placeBridges(terrain, projects, rand);
  const { quadSlots, biomeOrder } = placeCamps(terrain, draft, projects, rand);
  placeRoads(terrain, quadSlots);
  placeFences(terrain, draft);
  placeLandmarks(terrain, draft, rand);
  scatterTrees(terrain, draft, rand);
  scatterRocks(terrain, draft, biomeOrder, rand);
  turnCampRings(terrain, draft);
  // Set dressing last: it keeps clear of everything above and uses position
  // hashes seeded by this workspace's `seed`, not the world RNG.
  const decor = placeDecor({
    ...draft,
    seed: camp.seed,
    fire: camp.fire,
    tent: camp.tent,
    zoneAt: (x, y) => terrain.zoneAt(x, y),
    isWater: (x, y) => terrain.waterAt(x, y),
    isDirtPath: (x, y) => terrain.isDirtPath(x, y),
    groundHeight: (x, y) => terrain.groundHeight(x, y),
  }, WORLD_R).filter(outsideBeds);
  draft.rocks = draft.rocks.filter(outsideBeds);
  return { ...draft, torches: [], decor, decorBlockers: decor.filter((d) => decorRadius(d) > 0) };
}
