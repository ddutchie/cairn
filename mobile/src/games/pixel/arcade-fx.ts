/** Saves the arcade's visual effect switches (vignette, bloom, grain, weather) in the meta table. */
import { parseArcadeFx, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { getMeta, setMeta } from "@/db";

const FX_KEY = "arcade_fx";

/** Load the saved effects into the shared setting the renderers read. */
export const loadArcadeFx = (): ArcadeFx => setArcadeFx(parseArcadeFx(getMeta(FX_KEY)));

export const saveArcadeFx = (patch: Partial<ArcadeFx>): ArcadeFx => {
  const next = setArcadeFx(patch);
  setMeta(FX_KEY, JSON.stringify(next));
  return next;
};
