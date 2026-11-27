import { describe, expect, it } from "vitest";
import { easeSky, fireLightAtten, mixHexRgb, phaseGrade, rigSun, skyBandTarget, sunVisibility } from "./daycycle";

describe("daycycle", () => {
  it("orbits sun high at noon, warm amber at dusk, dim blue moon at night", () => {
    const noon = rigSun(1, 0.3);
    const dusk = rigSun(0.65, 0.61);
    const night = rigSun(0.16, 0.8);
    expect(noon.dirZ).toBeGreaterThan(0.8);
    expect(dusk.r).toBeGreaterThan(dusk.b);
    expect(night.b).toBeGreaterThan(night.r);
  });

  it("scales fireLightAtten monotonically from noon to deep night", () => {
    const day = fireLightAtten(1);
    const dusk = fireLightAtten(0.6);
    const night = fireLightAtten(0.16);
    expect(day.fire).toBeLessThan(0.12);
    expect(day.glint).toBe(0);
    expect(dusk.fire).toBeGreaterThan(day.fire);
    expect(night.fire).toBeGreaterThan(dusk.fire);
    expect(night.glint).toBe(1);
  });

  it("interpolates phaseGrade, skyBandTarget, easeSky, mixHexRgb, and sunVisibility", () => {
    const g = phaseGrade(0.4, 0.8);
    expect(g.sat).toBeGreaterThan(1);
    expect(mixHexRgb("#000000", "#ffffff", 0.5)).toEqual([127.5, 127.5, 127.5]);
    const target = skyBandTarget(["#80a0ff", "#d0e0ff"], ["#404060", "#ff9040"], ["#081020", "#102030"], 0.8);
    const cur = { top: [0, 0, 0] as [number, number, number], hor: [0, 0, 0] as [number, number, number] };
    easeSky(cur, target, 0.5);
    expect(cur.top[0]).toBeCloseTo(target.top[0] * 0.5, 4);
    expect(sunVisibility(() => 0, 0, -0.5, 0.8, 0, 0, 5)).toBe(1);
    expect(sunVisibility(() => 50, 0, -0.5, 0.8, 0, 0, 5)).toBe(0.25);
  });
});
