/** Port baker tests: rig grouping, tri accounting, attribute shapes. */
import { describe, expect, it } from "vitest";
import type { PortTri } from "../pixel/raster3d";
import { bakePortSoup, createPortSoupScratch } from "./port";

const tri = (over: Partial<PortTri> = {}): PortTri => ({
  ax: 0, ay: 0, az: 0, bx: 1, by: 0, bz: 0, cx: 0, cy: 1, cz: 0,
  r: 100, g: 110, b: 120, lights: null, pre: null,
  emit: 0, spec: 0, shin: 0, sunMul: 1, maxPoints: 8,
  mist: 0, mistR: 0, mistG: 0, mistB: 0, stipple: false, mvx: 0, mvy: 0, mvz: 0,
  ...over,
});

describe("gpu port baker", () => {
  it("groups by rig and keeps every tri", () => {
    const rigA = { ambientR: 1, ambientG: 1, ambientB: 1, sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0, points: [] };
    const records = [tri(), tri({ lights: rigA as never }), tri({ lights: rigA as never })];
    const soup = bakePortSoup(records);
    expect(soup.triCount).toBe(3);
    expect(soup.groups.length).toBe(2);
    const unlit = soup.groups.find((g) => g.rig === null)!;
    const lit = soup.groups.find((g) => g.rig === rigA)!;
    expect(unlit.triCount).toBe(1);
    expect(lit.triCount).toBe(2);
  });

  it("emits flat per-tri attributes with centroid and face normal", () => {
    const soup = bakePortSoup([tri({ ax: 0, ay: 0, az: 0, bx: 3, by: 0, bz: 0, cx: 0, cy: 3, cz: 0, r: 10, g: 20, b: 30 })]);
    const g = soup.groups[0];
    expect(g.pos.length).toBe(9);
    expect(g.ctr[0]).toBeCloseTo(1, 10); // centroid x
    expect(g.nrm[2]).toBeCloseTo(1, 10); // +Z face normal
    expect(g.nrm[5]).toBeCloseTo(1, 10);
    expect(g.base[0]).toBe(10);
    expect(g.flags[0]).toBe(0); // unlit
    expect(g.flags[2]).toBe(8); // maxPoints
    expect(g.emit[0]).toBe(0);
  });

  it("carries precomputed lighting and mist through untouched", () => {
    const soup = bakePortSoup([tri({
      pre: { lr: 0.5, lg: 0.4, lb: 0.3, sr: 0.1, sg: 0.2, sb: 0.3 },
      mist: 0.5, mistR: 11, mistG: 22, mistB: 33,
    })]);
    const g = soup.groups[0];
    expect(g.preA[0]).toBeCloseTo(0.5, 5);
    expect(g.preB[2]).toBeCloseTo(0.3, 5);
    expect(g.flags[1]).toBe(1); // hasPre
    expect(g.mist[0]).toBeCloseTo(0.5, 10);
    expect(g.mist[1]).toBe(11);
  });

  it("reuses scratch backing arrays across frames without stale pre data", () => {
    const scratch = createPortSoupScratch();
    const first = bakePortSoup([tri({ pre: { lr: 0.7, lg: 0.6, lb: 0.5, sr: 0.1, sg: 0.2, sb: 0.3 } })], scratch);
    const buf = first.groups[0].pos.buffer;
    const second = bakePortSoup([tri({ pre: null })], scratch);
    expect(second.groups[0].pos.buffer).toBe(buf);
    expect(second.groups[0].pos.length).toBe(9);
    expect(second.groups[0].preA[0]).toBe(0);
    expect(second.groups[0].preB[2]).toBe(0);
  });

  it("carries each tri's motion to all three vertices", () => {
    const soup = bakePortSoup([tri({ mvx: 1.5, mvy: -2, mvz: 0.25 }), tri()]);
    const v = soup.groups[0].vel;
    expect(Array.from(v.subarray(0, 9))).toEqual([1.5, -2, 0.25, 1.5, -2, 0.25, 1.5, -2, 0.25]);
    expect(Array.from(v.subarray(9, 18))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
