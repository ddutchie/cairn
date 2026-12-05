import { clamp } from "../../pixel/kinds";
import { hash2 } from "../../pixel/terrain";
import type { LightRig, PortRiverCell, PortTri } from "../../pixel/raster3d";
import { BAKE_CELL, BAKE_N, BAKE_R, bakeIndex, dirtySnow, type BakedGround } from "../ground";

export const LAND_CELL = 20;
export const LAND_FINE = 10;
export const LAND_FINE_CELL = 16;
export const LAND_ROW_STRIDE = 4096;

export interface CachedLandCell {
  key: number;
  records: PortTri[];
  water: PortRiverCell[];
}

export interface LandMaterial {
  salt: number;
  snowCov: number;
  heatSources: readonly { x: number; y: number; r: number }[];
}
export function createLandMaterial(bakeData: Float32Array, { salt, snowCov, heatSources }: LandMaterial,
                                   isDirtPath: (x: number, y: number) => boolean) {
  const cellCol = { r: 75, g: 93, b: 59, ao: 1, snow: 0 };
  const sample = (mx: number, my: number, bi: number, z00: number, z10: number, z01: number, z11: number, step: number): void => {
    if (bi >= 0) {
      const o = bi * 4;
      cellCol.r = bakeData[o];
      cellCol.g = bakeData[o + 1];
      cellCol.b = bakeData[o + 2];
      cellCol.ao = bakeData[o + 3];
    } else {
      // Outside ±BAKE_R: clamp to the exact rim cell (eliminating the stark green seam) and
      // blend seamlessly into faceted alpine snow & mountain rock as the outer peaks rise.
      const cmx = clamp(mx, -BAKE_R + 1, BAKE_R - 1);
      const cmy = clamp(my, -BAKE_R + 1, BAKE_R - 1);
      const cbi = bakeIndex(cmx, cmy);
      let br = 204, bg = 213, bb = 204, ao = 1;
      if (cbi >= 0) {
        const o = cbi * 4;
        br = bakeData[o]; bg = bakeData[o + 1]; bb = bakeData[o + 2]; ao = bakeData[o + 3];
      }
      const zMean = (z00 + z10 + z01 + z11) * 0.25;
      const slope = (Math.abs(z10 - z00) + Math.abs(z01 - z00)) / (2 * step);
      const outU = clamp((Math.max(Math.abs(mx), Math.abs(my)) - BAKE_R) / 180, 0, 1);
      const snowK = clamp((zMean - 14) / 12, 0, 1);
      const rockK = clamp((slope - 0.28) / 0.35, 0, 0.85);
      // Target alpine palette: cool mountain snow on ridges, weathered slate on steep canyon walls
      let tr = 124 + (214 - 124) * snowK;
      let tg = 132 + (222 - 132) * snowK;
      let tb = 128 + (228 - 128) * snowK;
      tr = tr + (98 - tr) * rockK;
      tg = tg + (104 - tg) * rockK;
      tb = tb + (112 - tb) * rockK;
      const grain = 0.94 + hash2(Math.floor(mx / BAKE_CELL), Math.floor(my / BAKE_CELL), 17 + salt) * 0.12;
      cellCol.r = br + (tr * grain - br) * outU;
      cellCol.g = bg + (tg * grain - bg) * outU;
      cellCol.b = bb + (tb * grain - bb) * outU;
      cellCol.ao = ao + (1 - ao) * outU;
    }

    cellCol.snow = 0;
    if (snowCov > 0.01) {
      const hCell = hash2(Math.floor(mx / BAKE_CELL), Math.floor(my / BAKE_CELL), 53 + salt);
      let melt = 0;
      for (let hi = 0; hi < heatSources.length; hi++) {
        const h = heatSources[hi];
        const hx = mx - h.x, hy = my - h.y;
        const d2 = hx * hx + hy * hy;
        const rr = h.r + (hCell - 0.5) * 8;
        if (d2 < rr * rr) {
          const d = Math.sqrt(d2);
          const m = clamp((rr - d) / (rr * 0.45), 0, 1);
          if (m > melt) melt = m;
        }
      }
      const localSnow = clamp(snowCov * (1 - melt) * (0.86 + 0.24 * hCell), 0, 1);
      cellCol.snow = localSnow;
      // Warm damp earth halo right along the melt edge around fires & torches
      if (melt > 0.1 && melt < 0.92) {
        const damp = 1 - 0.16 * melt * (1 - melt) * 4 * snowCov;
        cellCol.r *= damp;
        cellCol.g *= damp;
        cellCol.b *= damp;
      }
      if (localSnow > 0.01) {
        const sg = 0.95 + hCell * 0.08;
        let wr = 220 * sg, wg = 229 * sg, wb = 238 * sg;
        // Roads stay trodden: dirty snow churned with the dirt under it.
        if (Math.hypot(mx, my) >= 34 && isDirtPath(mx, my)) [wr, wg, wb] = dirtySnow([wr, wg, wb], cellCol.r, cellCol.g, cellCol.b, hCell);
        cellCol.r += (wr - cellCol.r) * localSnow;
        cellCol.g += (wg - cellCol.g) * localSnow;
        cellCol.b += (wb - cellCol.b) * localSnow;
      }
    }
  };

  return { cellCol, sample };
}

export function createLandCellBuilder(
  { corner: bakeCorner }: Pick<BakedGround, "corner">,
  { cellCol, sample: sampleCell }: ReturnType<typeof createLandMaterial>,
  heightAt: (x: number, y: number) => number,
  riverCenterY: (x: number) => number, riverHalfWidth: (x: number) => number,
  lights: LightRig | null,
) {
  const CELL = LAND_CELL, FINE = LAND_FINE, FINE_CELL = LAND_FINE_CELL;
  let cell: CachedLandCell;

  const pushLandTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    tx: number, ty: number, tz: number,
    r: number, g: number, b: number,
    spec: number, shin: number,
  ): void => {
    cell.records.push({
      ax, ay, az, bx, by, bz, cx: tx, cy: ty, cz: tz,
      r, g, b, lights: lights, pre: null,
      emit: 0, spec, shin, sunMul: 1, maxPoints: 16,
      mist: 0, mistR: 0, mistG: 0, mistB: 0, stipple: false, mvx: 0, mvy: 0, mvz: 0,
    });
  };

  const buildStaticQuad = (
    qx: number, qy: number, step: number,
    z00: number, z10: number, z01: number, z11: number,
    ry: number, hw: number, stitchMask: number,
  ): void => {
    const mx = qx + step * 0.5, my = qy + step * 0.5;
    const rd = Math.abs(my - ry);
    // The land is one continuous surface, riverbed included (it dips well under
    // the water), and the water is a flat plane reaching a cell under each bank:
    // the depth test cuts the shoreline where the ground crosses water level, a
    // smooth line through the triangles instead of whole cells in steps.
    if (rd < hw + step) {
      // Water colour from the river side of the cell, so a bank cell's plane matches its neighbours.
      const wy = rd < hw ? my : ry + Math.sign(my - ry) * Math.max(0, hw - step * 0.5);
      const wi = bakeIndex(mx, wy);
      sampleCell(mx, wy, wi, z00, z10, z01, z11, step);
      cell.water.push({
        qx, qy, step, ry, hw,
        br: wi < 0 ? 74 : cellCol.r, bg: wi < 0 ? 138 : cellCol.g, bb: wi < 0 ? 158 : cellCol.b,
      });
    }
    if (rd < hw) {
      // Riverbed: wet earth, seen only where it rises out of the water at the edges.
      pushLandTri(qx, qy, z00, qx + step, qy, z10, qx + step, qy + step, z11, 70, 66, 52, 0.3, 10);
      pushLandTri(qx, qy, z00, qx + step, qy + step, z11, qx, qy + step, z01, 66, 62, 48, 0.3, 10);
      return;
    }
    const bi = bakeIndex(mx, my);
    sampleCell(mx, my, bi, z00, z10, z01, z11, step);
    const br = cellCol.r, bg = cellCol.g, bb = cellCol.b, ao = cellCol.ao;
    let aoA = ao, aoB = ao;
    if (bi >= 0) {
      const m = BAKE_N + 1;
      const cx0 = Math.round((qx + BAKE_R) / BAKE_CELL), cy0 = Math.round((qy + BAKE_R) / BAKE_CELL);
      const span = Math.max(1, Math.round(step / BAKE_CELL));
      if (cx0 >= 0 && cy0 >= 0 && cx0 + span <= BAKE_N && cy0 + span <= BAKE_N) {
        const c00 = bakeCorner[cy0 * m + cx0], c10 = bakeCorner[cy0 * m + cx0 + span];
        const c01 = bakeCorner[(cy0 + span) * m + cx0], c11 = bakeCorner[(cy0 + span) * m + cx0 + span];
        aoA = (c00 + c10 + c11) / 3;
        aoB = (c00 + c11 + c01) / 3;
      }
    }
    const vA = aoA, vB = aoB * 0.95;
    const rA = clamp(Math.round(br * vA), 0, 255), gA = clamp(Math.round(bg * vA), 0, 255), bA = clamp(Math.round(bb * vA), 0, 255);
    const rB = clamp(Math.round(br * vB), 0, 255), gB = clamp(Math.round(bg * vB), 0, 255), bB = clamp(Math.round(bb * vB), 0, 255);
    const landSpec = 0.28 * cellCol.snow;
    const landShin = 10;
    if (stitchMask === 0) {
      pushLandTri(qx, qy, z00, qx + step, qy, z10, qx + step, qy + step, z11, rA, gA, bA, landSpec, landShin);
      pushLandTri(qx, qy, z00, qx + step, qy + step, z11, qx, qy + step, z01, rB, gB, bB, landSpec, landShin);
    } else {
      const zc = heightAt(mx, my);
      const x2 = qx + step, y2 = qy + step;
      if (stitchMask & 1) {
        const zm = heightAt(mx, qy);
        pushLandTri(mx, my, zc, qx, qy, z00, mx, qy, zm, rA, gA, bA, landSpec, landShin);
        pushLandTri(mx, my, zc, mx, qy, zm, x2, qy, z10, rA, gA, bA, landSpec, landShin);
      } else pushLandTri(mx, my, zc, qx, qy, z00, x2, qy, z10, rA, gA, bA, landSpec, landShin);
      if (stitchMask & 2) {
        const zm = heightAt(x2, my);
        pushLandTri(mx, my, zc, x2, qy, z10, x2, my, zm, rA, gA, bA, landSpec, landShin);
        pushLandTri(mx, my, zc, x2, my, zm, x2, y2, z11, rB, gB, bB, landSpec, landShin);
      } else pushLandTri(mx, my, zc, x2, qy, z10, x2, y2, z11, rA, gA, bA, landSpec, landShin);
      if (stitchMask & 4) {
        const zm = heightAt(mx, y2);
        pushLandTri(mx, my, zc, x2, y2, z11, mx, y2, zm, rB, gB, bB, landSpec, landShin);
        pushLandTri(mx, my, zc, mx, y2, zm, qx, y2, z01, rB, gB, bB, landSpec, landShin);
      } else pushLandTri(mx, my, zc, x2, y2, z11, qx, y2, z01, rB, gB, bB, landSpec, landShin);
      if (stitchMask & 8) {
        const zm = heightAt(qx, my);
        pushLandTri(mx, my, zc, qx, y2, z01, qx, my, zm, rB, gB, bB, landSpec, landShin);
        pushLandTri(mx, my, zc, qx, my, zm, qx, qy, z00, rA, gA, bA, landSpec, landShin);
      } else pushLandTri(mx, my, zc, qx, y2, z01, qx, qy, z00, rB, gB, bB, landSpec, landShin);
    }
  };

  let riverColumn = NaN, ryM = 0, hwM = 0, ryL = 0, hwL = 0, ryR = 0, hwR = 0;
  const build = (x: number, y: number, shape: number, key: number): CachedLandCell => {
    const mx = x + CELL * 0.5, my = y + CELL * 0.5;
    if (riverColumn !== x) {
      riverColumn = x;
      ryM = riverCenterY(mx); hwM = riverHalfWidth(mx);
      ryL = riverCenterY(x + FINE * 0.5); hwL = riverHalfWidth(x + FINE * 0.5);
      ryR = riverCenterY(x + FINE * 1.5); hwR = riverHalfWidth(x + FINE * 1.5);
    }
    cell = { key, records: [], water: [] };
    if (shape === FINE_CELL) {
      const z00 = heightAt(x, y), z10 = heightAt(x + FINE, y), z20 = heightAt(x + CELL, y);
      const z01 = heightAt(x, y + FINE), z11 = heightAt(mx, my), z21 = heightAt(x + CELL, y + FINE);
      const z02 = heightAt(x, y + CELL), z12 = heightAt(x + FINE, y + CELL), z22 = heightAt(x + CELL, y + CELL);
      buildStaticQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0);
      buildStaticQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0);
      buildStaticQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0);
      buildStaticQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0);
    } else {
      const z00 = heightAt(x, y), z20 = heightAt(x + CELL, y);
      const z02 = heightAt(x, y + CELL), z22 = heightAt(x + CELL, y + CELL);
      buildStaticQuad(x, y, CELL, z00, z20, z02, z22, ryM, hwM, shape);
    }
    return cell;
  };

  return build;
}
