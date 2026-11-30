import { describe, expect, it } from "vitest";
import { BIOMES, easeSky, lookOf, propFor, skyTarget, ZONE_PROPS, ZONE_SOIL } from "@cairn/shared/arcade/little-fire/biomes";
import type { TerrainZone } from "@cairn/shared/arcade/little-fire/sim";

const ZONES: TerrainZone[] = ["clearing", "woods", "cavern", "crags", "ruins", "hollow"];

const hex = /^#[0-9a-f]{6}$/;

describe("BIOMES", () => {
  it("covers every zone with valid colours and sane tints", () => {
    for (const z of ZONES) {
      const b = BIOMES[z];
      expect(b, z).toBeDefined();
      for (const k of ["skyTopNoon", "skyHorNoon", "skyTopDusk", "skyHorDusk", "skyTopNight", "skyHorNight", "water"] as const) {
        const v = b[k];
        if (typeof v === "string") expect(v, `${z}.${k}`).toMatch(hex);
      }
      for (const t of [b.sunTint, b.ambTint]) {
        expect(t.length).toBe(3);
        for (const c of t) expect(c).toBeGreaterThan(0.5);
      }
      expect(b.foeFloor).toBeGreaterThanOrEqual(1);
      expect(ZONE_SOIL[z].length).toBe(3);
      for (const s of ZONE_SOIL[z]) expect(s).toMatch(hex);
    }
  });

  it("falls back to woods for unknown zones", () => {
    expect(lookOf("bog" as TerrainZone)).toBe(BIOMES.woods);
  });

  it("hits the table endpoints at noon, dusk and night", () => {
    const noon = skyTarget("cavern", 1);
    expect(noon.top.map(Math.round)).toEqual([0x3a, 0x43, 0x50]);
    const night = skyTarget("cavern", 0);
    expect(night.top.map(Math.round)).toEqual([0x0a, 0x0f, 0x18]);
    // Mid-dusk blends the dusk endpoints.
    const dusk = skyTarget("cavern", 0.675);
    expect(dusk.top[0]).toBeGreaterThan(night.top[0]);
    expect(dusk.top[0]).toBeLessThan(noon.top[0]);
  });

  it("eases toward the target and converges without overshoot", () => {
    const cur = { top: [0, 0, 0] as [number, number, number], hor: [0, 0, 0] as [number, number, number] };
    const target = skyTarget("crags", 1);
    let prev = Infinity;
    for (let i = 0; i < 200; i++) {
      easeSky(cur, target);
      const d = Math.hypot(cur.top[0] - target.top[0], cur.top[1] - target.top[1], cur.top[2] - target.top[2]);
      expect(d).toBeLessThanOrEqual(prev + 1e-9);
      prev = d;
    }
    expect(prev).toBeLessThan(0.5);
  });
});

describe("set dressing (slice 24)", () => {
  it("respects density and picks only the zone's kinds", () => {
    for (const zone of Object.keys(BIOMES) as (keyof typeof BIOMES)[]) {
      const t = ZONE_PROPS[zone];
      expect(propFor(zone, t.density + 0.01, 0.5)).toBeNull();
      const kinds = new Set(t.kinds.map(([k]) => k));
      for (let h = 0; h < 1; h += 0.05) expect(kinds.has(propFor(zone, 0, h)!)).toBe(true);
    }
    expect(propFor("hollow", 0, 0)).toBe("grave");
    expect(ZONE_PROPS.hollow.kinds.some(([k]) => k === "grave")).toBe(true);
  });
});
