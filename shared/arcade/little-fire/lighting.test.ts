import { expect, it } from "vitest";
import { foeTint } from "./passes/foes";
import { showcaseFoe } from "./foes/showcase";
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

it("keeps nearby foes readable without lifting distant or sleeping foes", () => {
  const e = showcaseFoe("stalker");
  const noon = foeTint(e, 1, 50, 0, false, 1, 0.6);
  const night = foeTint(e, 1, 50, 1, false, 1, 0.6);
  expect(night).toBeGreaterThan(noon);
  expect(foeTint(e, 1, 210, 1, false, 1, 0.6)).toBe(noon);
  const awake = foeTint(e, 1, 50, 1, true);
  e.dormant = 80;
  expect(foeTint(e, 1, 50, 1, true)).toBeLessThan(awake);
  e.hitFlash = 5;
  expect(foeTint(e, 1, 50, 1, true)).toBeGreaterThan(awake);
});

it("cools overcast horizons in daylight without washing out moonlight", () => {
  const clear = skyTarget("clearing", 1);
  const rain = skyTarget("clearing", 1, "storm");
  expect(rain.hor[0]).toBeLessThan(clear.hor[0]);
  expect(rain.hor[2]).toBeGreaterThan(rain.hor[0]);
  expect(skyTarget("clearing", 1, "blizzard").hor[2]).toBeGreaterThan(rain.hor[2]);
  expect(skyTarget("clearing", 0.16, "storm")).toEqual(skyTarget("clearing", 0.16));
});
