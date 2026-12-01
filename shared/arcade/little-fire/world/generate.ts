/** Laying a world out from a seed and the projects. */
import type { FencePost, RockProp, TreeNode, WandererCamp } from "../sim";

/** What the generation steps fill in as they go. */
export interface WorldDraft {
  trees: TreeNode[];
  rocks: RockProp[];
  npcs: WandererCamp[];
  fences: FencePost[];
}
