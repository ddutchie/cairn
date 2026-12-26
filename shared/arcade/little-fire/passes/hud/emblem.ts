import { HERO_SPECS, type HeroClass } from "../../models";
import type { PanelsFrame } from "./panels";

/** A class's emblem in a disc of its cloak colour: the bow, the staff, the axe, or the keeper's sun. */
export function drawClassEmblem(f: Pick<PanelsFrame, "circle" | "line" | "rect" | "px">, cls: HeroClass, ix: number, iy: number): void {
  const spec = HERO_SPECS[cls];
  f.circle(ix, iy, 9, spec.cloak, 0.7);
  if (cls === "range") {
    f.line(ix - 3, iy - 6, ix + 3, iy, spec.accent);
    f.line(ix + 3, iy, ix - 3, iy + 6, spec.accent);
    f.line(ix - 5, iy, ix + 5, iy, "#fff2a0");
  } else if (cls === "magic") {
    f.line(ix - 4, iy + 5, ix + 3, iy - 4, "#d9b078");
    f.rect(ix + 1, iy - 6, 4, 4, "#2ee6c8");
    f.px(ix - 4, iy - 3, "#2ee6c8", 2);
    f.px(ix + 5, iy + 2, "#a8fff0", 2);
  } else if (cls === "keeper") {
    // Radiant golden sunburst & lightning bolt emblem.
    f.circle(ix, iy, 5, "#ffe066", 0.9);
    f.line(ix + 1, iy - 6, ix - 2, iy, "#ffffff");
    f.line(ix - 2, iy, ix + 2, iy, "#ffffff");
    f.line(ix + 2, iy, ix - 1, iy + 6, "#ffffff");
  } else {
    f.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
    f.rect(ix, iy - 5, 5, 4, spec.accent);
  }
}
