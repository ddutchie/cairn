/**
 * The tile ground a cavern and a World Tree realm share: 12-unit cells with
 * heights, and what stands on them. Walking, sight, foe routes, traps
 * (`systems/stage.ts`) and the baked terrain (`cave-chunks.ts`) read only this,
 * so whatever supplies a stage gets all of them.
 */
import type { buildCave } from "./cave";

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
