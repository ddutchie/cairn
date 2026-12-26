/**
 * The tile ground a cavern and a World Tree realm share: 12-unit cells with
 * heights, and what stands on them. Walking, sight, foe routes, traps
 * (`systems/stage.ts`) and the baked terrain (`cave-chunks.ts`) read only this,
 * so whatever supplies a stage gets all of them.
 */
import { CAVE_TILE, caveTileKey, type buildCave } from "./cave";
import { CAVE_STEP } from "./cave-relief";

export type CaveLayout = ReturnType<typeof buildCave>;

/** A stage whose gates never shut. */
export const NO_TILES: ReadonlySet<number> = new Set();

export type TileStage =
  & Pick<CaveLayout, "blocked" | "built" | "collapses" | "gates" | "potTiles" | "scenery" | "trapAvoid" | "traps">
  & {
    /** Tiles feet can't cross but shots can: a pool, a gap whose bridge is up, a low prop. The owner may change it, with a new `gateStamp`. */
    pits?: ReadonlySet<number>;
    /** Floor that is not baked: whoever owns it draws something else there, or nothing. A change needs `collapses` raised. */
    bare?: ReadonlySet<number>;
    world: Pick<CaveLayout["world"], "decks" | "floor" | "halfLength" | "pots">;
    /** The flooded crossing. A stage without a lake has a drained one, out of reach. */
    sluice: Pick<CaveLayout["sluice"], "crossingTiles" | "drained" | "lakeCells" | "x" | "y">;
    /** Colours of the baked rock, and which growth hangs from it (`cave-habitats.ts`). */
    style: { floor: readonly [number, number, number]; wall: readonly [number, number, number]; trim: readonly [number, number, number]; prop: string; /** It ends in the open: no walls round it, only an edge. */ open?: boolean };
  };

/** Whether a bridge hides whoever stands there: right overhead, or just past them, where the steep camera still looks through it. */
export function isUnderDeck(stage: TileStage, at: { x: number; y: number; z: number }): boolean {
  for (let dy = -2; dy <= 0; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const deck = stage.world.decks.get(caveTileKey(at.x + dx * CAVE_TILE, at.y + dy * CAVE_TILE));
      if (deck && deck.z > at.z + CAVE_STEP) return true;
    }
  }
  return false;
}
