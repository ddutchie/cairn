import { expect, it } from "vitest";
import { hearthLight, skyTarget } from "./biomes";

it("reaches moonlit blue after the amber horizon fades", () => {
  const dusk = skyTarget("clearing", 0.6);
  const night = skyTarget("clearing", 0.16);
  expect(dusk.hor[0]).toBeGreaterThan(dusk.hor[2]);
  expect(night.hor).toEqual([21, 36, 50]);
  expect(skyTarget("clearing", 0.35).hor[0]).toBeGreaterThan(night.hor[0]);
});

it("warms dying coals and suppresses the feed flare in calm mode", () => {
  const low = hearthLight(5, 0, false);
  const full = hearthLight(85, 0, false);
  expect(low.g).toBeLessThan(full.g);
  expect(low.intensity).toBeLessThan(full.intensity);
  expect(hearthLight(85, 25, false).intensity).toBeGreaterThan(full.intensity);
  expect(hearthLight(85, 25, true)).toEqual(full);
});
