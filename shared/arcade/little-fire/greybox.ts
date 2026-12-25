/**
 * A plain room that proves a realm can stand on the cave's tiles: a ledge with
 * a ramp, supports to hide behind, a spike strip and one foe of each movement
 * class. Only tests and `realm-review.mjs` enter it.
 */
import type { FoeKind } from "./models";
import type { StagePlan } from "./stage-plan";

export const GREYBOX: StagePlan = {
  style: { floor: [74, 74, 78], wall: [96, 96, 102], trim: [168, 168, 176], prop: "relic" },
  rows: [
    "   .........   ",
    "  .....X.....  ",
    " ............. ",
    " .33333....... ",
    " .33s33...P... ",
    " .33333....... ",
    " .22222..i.... ",
    " .11111....... ",
    " ...........c. ",
    " ..P.......P.. ",
    " ......b...... ",
    " .o........... ",
    "      ...      ",
    "      ^^^      ",
    "      ...      ",
    " ............. ",
    " ......@...... ",
    "  ...........  ",
  ],
};

export const GREYBOX_FOES: Record<string, FoeKind> = { s: "spitter", i: "imp", c: "crawler", b: "brute" };
