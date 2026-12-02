/** Saves the arcade's visual effect switches (vignette, bloom, grain, weather) in the meta table. */
import { capCrisp, parseArcadeFx, PHONE_MAX_CRISP, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { getMeta, setMeta } from "@/db";

const FX_KEY = "arcade_fx";

/** Load the saved effects into the shared setting the renderers read (Crisp capped for a phone). */
export const loadArcadeFx = (): ArcadeFx => setArcadeFx(capCrisp(parseArcadeFx(getMeta(FX_KEY)), PHONE_MAX_CRISP));

export const saveArcadeFx = (patch: Partial<ArcadeFx>): ArcadeFx => {
  const next = setArcadeFx(capCrisp(patch, PHONE_MAX_CRISP));
  setMeta(FX_KEY, JSON.stringify(next));
  return next;
};
