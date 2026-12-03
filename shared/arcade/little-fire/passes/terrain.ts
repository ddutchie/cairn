/**
 * The land: terrain and river (CPU cells or the cached GPU static buffer),
 * bridges, fences and the horizon mountains.
 */
import { clamp } from "../../pixel/kinds";
import type { Cam3D, PortRiverCell, PortStaticGeometry, PortTerrainChunk, PortTri } from "../../pixel/raster3d";
import { hash2, mulberry32 } from "../../pixel/terrain";
import { drawVoxelFlame } from "../../pixel/voxels";
import { BAKE_CELL, BAKE_N, BAKE_R, bakeIndex, dirtySnow } from "../ground";
import { getForestMeshes, getMountainRanges } from "../models";
import type { BridgeSpec } from "../sim";
import { charTint, drawMeshFlames, type MeshFlameOpts } from "./afterlife";
import type { FrameCtx } from "./frame";
import { PROP_RADIUS } from "./shared";

/** Ground grid cell size in world units, inner 2× fine patch, and draw radius around the hero. */
const CELL = 20;
const FINE = 10;
const FINE_RX = 120;
const GROUND_RADIUS = 300;
const SCORCH_FADE_TICKS = 300;
const FINE_CELL = 16; // Disjoint from the four stitch bits.
const CHUNK_SIZE = CELL * 12;
const LAND_ROW_STRIDE = 4096; // More cells than the map and its off-map scenery span on either axis.
const LAND_CACHE_LIMIT = 12_288;

interface CachedLandCell {
  key: number;
  records: PortTri[];
  water: PortRiverCell[];
}

interface LandChunkCells {
  x: number;
  y: number;
  cells: CachedLandCell[];
}

export interface LandCellCache {
  materialKey: string;
  snow: number;
  heats: { x: number; y: number; r: number; r2: number }[];
  cells: Map<number, CachedLandCell>;
  chunks: Map<string, { cells: CachedLandCell[]; geometry: PortTerrainChunk }>;
  land?: PortStaticGeometry;
}

export type TerrainFrame = Pick<FrameCtx,
  | "afterlife" | "bridgeMesh" | "cam" | "cellLit" | "cozyBlend" | "detailFocus" | "fb" | "foregroundFade" | "ground"
  | "heightAt" | "horizonMeshes" | "horizonPeaks" | "horizonWorld" | "sharedCellLit" | "sim" | "sky"
  | "landCellCache" | "staticLandKey" | "staticLandVer" | "staticWaterCells" | "wet">;

export function drawTerrainAndRiver(f: TerrainFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  fb.waterFoam = 1;
  const cozy = f.cozyBlend > 0.05;
  const df = f.detailFocus();
  const cx = df.x;
  const cy = df.y;
  const groundR = cozy ? (fb.gpuOnly ? 860 : 700) : (fb.gpuOnly ? 560 : GROUND_RADIUS);
  const fineRx = fb.gpuOnly ? 260 : FINE_RX;
  const fineYBack = cozy ? (fb.gpuOnly ? 260 : 140) : (fb.gpuOnly ? 160 : 80);
  const fineYFwd = cozy ? (fb.gpuOnly ? 260 : 160) : (fb.gpuOnly ? 320 : 160);
  const fineWaterR2 = fb.gpuOnly ? 220 * 220 : 95 * 95;

  const x0 = Math.floor((cx - groundR) / CELL) * CELL;
  const x1 = Math.ceil((cx + groundR) / CELL) * CELL;
  const y0 = Math.floor((cy - groundR + 20) / CELL) * CELL;
  const y1 = Math.ceil((cy + groundR + 40) / CELL) * CELL;
  const fx0 = Math.floor((cx - fineRx) / CELL) * CELL;
  const fx1 = Math.ceil((cx + fineRx) / CELL) * CELL;
  const fy0 = Math.floor((cy - fineYBack) / CELL) * CELL;
  const fy1 = Math.ceil((cy + fineYFwd) / CELL) * CELL;
  const baked = f.ground();
  const maxR2 = (groundR + CELL) * (groundR + CELL);
  const L = f.cellLit;
  const SL = f.sharedCellLit;
  const hasLights = fb.lights !== null;
  const scorches = s.scorches;
  const wt = s.calm ? 0 : s.t * 0.08;
  const bakeData = baked.data, bakeCorner = baked.corner, bakePuddles = baked.puddles;
  const salt = (s.seed >>> 0) % 9973;
  const wet = f.wet;
  let snowCov = s.snowCover;
  const horSky = f.sky?.hor ?? [149, 171, 122];
  const heats: { x: number; y: number; r: number; r2: number }[] = [];
  if (snowCov > 0.01) {
    const mainR = s.fireMeltRadius;
    if (mainR > 0) heats.push({ x: s.fire.x, y: s.fire.y, r: mainR, r2: mainR * mainR });
    for (const n of s.npcs) {
      const nr = n.level > 0 && n.stackFuel < 32 ? 34 : 46;
      heats.push({ x: n.fireX, y: n.fireY, r: nr, r2: nr * nr });
    }
    if (s.rimNomad) heats.push({ x: s.rimNomad.fireX, y: s.rimNomad.fireY, r: 42, r2: 42 * 42 });
    for (const tc of s.torches) heats.push({ x: tc.x, y: tc.y, r: 28, r2: 28 * 28 });
  }
  const cache = f.landCellCache;
  let landMaterialChanged = false;
  if (fb.gpuOnly) {
    const melt = heats.map(({ x, y, r }) => `${x},${y},${Math.round(r / 6)}`).join("/");
    const key = `${s.worldVersion}:${Math.round(snowCov * 12)}:${melt}`;
    landMaterialChanged = key !== cache.materialKey;
    if (landMaterialChanged) {
      cache.materialKey = key;
      cache.cells.clear();
      cache.snow = snowCov;
      cache.heats = heats;
    }
    // Newly exposed cells use the same inputs as retained cells until the
    // next material update, so moving the window cannot leave color seams.
    snowCov = cache.snow;
    fb.gpuLandWetness = { amount: wet, puddles: bakePuddles, side: BAKE_N, extent: BAKE_R };
  }
  const wetK = 1 - 0.22 * wet;
  const heatSources = fb.gpuOnly ? cache.heats : heats;
  const hSkyR = horSky[0], hSkyG = horSky[1], hSkyB = horSky[2];
  const cellCol = { r: 75, g: 93, b: 59, ao: 1, snow: 0 };
  const sampleCell = (mx: number, my: number, bi: number, z00: number, z10: number, z01: number, z11: number, step: number): void => {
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
        if (Math.hypot(mx, my) >= 34 && s.isDirtPath(mx, my)) [wr, wg, wb] = dirtySnow([wr, wg, wb], cellCol.r, cellCol.g, cellCol.b, hCell);
        cellCol.r += (wr - cellCol.r) * localSnow;
        cellCol.g += (wg - cellCol.g) * localSnow;
        cellCol.b += (wb - cellCol.b) * localSnow;
      }
    }
  };

  const drawWaterCell = (
    qx: number, qy: number, step: number, ry: number, hw: number,
    br: number, bg: number, bb: number,
  ): void => {
    const wz = -1.5;
    const cmx = qx + step * 0.5, cmy = qy + step * 0.5;
    if (!fb.gpuOnly && hasLights) {
      const rnx = Math.sin(wt + cmx * 0.055 + cmy * 0.03) * 0.13 + Math.cos(wt * 1.4 - cmx * 0.09 + cmy * 0.07) * 0.07;
      const rny = Math.cos(wt * 0.9 + cmy * 0.06 - cmx * 0.035) * 0.13 + Math.sin(wt * 1.3 + cmx * 0.08 + cmy * 0.05) * 0.06;
      const rnz = 1 - 0.5 * (rnx * rnx + rny * rny);
      fb.litAt(cam, rnx, rny, rnz, cmx, cmy, wz, L, 8, 1.15, 10);
    } else { L.lr = 1; L.lg = 1; L.lb = 1; L.sr = L.sg = L.sb = 0; }
    const vdx = cam.ex - cmx, vdy = cam.ey - cmy, vdz = cam.ez - wz;
    const vz = clamp(vdz / (Math.sqrt(vdx * vdx + vdy * vdy + vdz * vdz) || 1), 0, 1);
    const fres = 1 - vz;
    const fkBase = 0.08 + 0.34 * fres * fres;
    const fkFoam = fkBase * 0.2;
    const fR0 = br + (255 - br) * 0.78, fG0 = bg + (255 - bg) * 0.78, fB0 = bb + (255 - bb) * 0.78;
    const foamR = Math.round(fR0 + (hSkyR - fR0) * fkFoam);
    const foamG = Math.round(fG0 + (hSkyG - fG0) * fkFoam);
    const foamB = Math.round(fB0 + (hSkyB - fB0) * fkFoam);
    const watR = Math.round(br + (hSkyR - br) * fkBase);
    const watG = Math.round(bg + (hSkyG - bg) * fkBase);
    const watB = Math.round(bb + (hSkyB - bb) * fkBase);
    const fineWater = step === FINE && (cmx - cx) ** 2 + (cmy - cy) ** 2 < fineWaterR2;
    // On the GPU the composite draws the foam (fb.waterFoam), aware of what meets the water.
    const tileFoam = !fb.gpuOnly;
    if (!fineWater) {
      const wave = Math.sin(s.t * 0.08 + cmx * 0.05 + cmy * 0.08);
      const foam = tileFoam && (Math.abs(Math.abs(cmy - ry) - hw * 0.45) < 4.5 || wave > 0.72);
      const r = foam ? foamR : watR, g = foam ? foamG : watG, b = foam ? foamB : watB;
      fb.drawTri(cam, qx, qy, wz, qx + step, qy, wz, qx + step, qy + step, wz, r, g, b, false, L, 0, 1.15, 14);
      fb.drawTri(cam, qx, qy, wz, qx + step, qy + step, wz, qx, qy + step, wz, (r * 0.94) | 0, (g * 0.96) | 0, b, false, L, 0, 1.15, 14);
      return;
    }
    const sub = step * 0.5;
    for (let sy = 0; sy < 2; sy++) {
      const y = qy + sy * sub, smy = y + sub * 0.5;
      const edgeFoam = tileFoam && Math.abs(Math.abs(smy - ry) - hw * 0.8) < 2.6;
      for (let sx = 0; sx < 2; sx++) {
        const x = qx + sx * sub, smx = x + sub * 0.5;
        const wave = Math.sin(wt * 1.15 + smx * 0.11 + smy * 0.14);
        let r: number, g: number, b: number;
        if (edgeFoam || (tileFoam && wave > 0.72)) {
          r = foamR; g = foamG; b = foamB;
        } else {
          const sh = (wave * 7) | 0;
          r = clamp(watR + (sh >> 1), 0, 255);
          g = clamp(watG + sh, 0, 255);
          b = clamp(watB + sh, 0, 255);
        }
        fb.drawTri(cam, x, y, wz, x + sub, y, wz, x + sub, y + sub, wz, r, g, b, false, L, 0, 1.15, 14);
        fb.drawTri(cam, x, y, wz, x + sub, y + sub, wz, x, y + sub, wz, (r * 0.94) | 0, (g * 0.96) | 0, b, false, L, 0, 1.15, 14);
      }
    }
  };

  // On GPU, keep all land & riverbank skirt triangles resident in a static VBO (`fb.gpuStatic`)
  // Rebuild when coverage or the baked colors change.
  if (fb.gpuOnly) {
    const cellX = Math.floor(cx / CELL);
    const cellY = Math.floor(cy / CELL);
    const margin = groundR + CELL + FINE;
    const packed = fb.gpuScorches;
    let offset = 0;
    for (const mark of scorches) {
      // Use the cache cell's bounds so camera motion within it cannot change
      // the key. Include fine quad centers beyond the coarse-cell cutoff.
      const reach = margin + mark.r;
      if (mark.x < cellX * CELL - reach || mark.x > (cellX + 1) * CELL + reach ||
          mark.y < cellY * CELL - reach || mark.y > (cellY + 1) * CELL + reach) continue;
      if (offset === packed.length) break;
      if (mark.r <= 0) continue;
      packed[offset++] = mark.x;
      packed[offset++] = mark.y;
      packed[offset++] = mark.r;
      packed[offset++] = 0.62 * Math.min(1, mark.ttl / SCORCH_FADE_TICKS);
    }
    fb.gpuScorchCount = offset / 4;
    const lKey = `${cache.materialKey}:${cellX}:${cellY}:${groundR}`;
    fb.prof?.begin("land-cache");
    if (lKey !== f.staticLandKey) {
      const reason = landMaterialChanged ? "land-material" : "land-coverage";
      fb.prof?.begin(reason);
      f.staticLandKey = lKey;
      f.staticLandVer++;
      const waterCells = f.staticWaterCells;
      const visible: CachedLandCell[] = [];
      const chunkCells: LandChunkCells[] = [];
      const firstChunkY = Math.floor(y0 / CHUNK_SIZE) * CHUNK_SIZE;
      let chunkColumn: (LandChunkCells | undefined)[] = [];
      let lastChunkX = -Infinity;
      let cell: CachedLandCell;
      waterCells.length = 0;

      const pushLandTri = (
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        tx: number, ty: number, tz: number,
        r: number, g: number, b: number,
        spec: number, shin: number,
      ): void => {
        cell.records.push({
          ax, ay, az, bx, by, bz, cx: tx, cy: ty, cz: tz,
          r, g, b, lights: fb.lights, pre: null,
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
          const zc = f.heightAt(mx, my);
          const x2 = qx + step, y2 = qy + step;
          if (stitchMask & 1) {
            const zm = f.heightAt(mx, qy);
            pushLandTri(mx, my, zc, qx, qy, z00, mx, qy, zm, rA, gA, bA, landSpec, landShin);
            pushLandTri(mx, my, zc, mx, qy, zm, x2, qy, z10, rA, gA, bA, landSpec, landShin);
          } else pushLandTri(mx, my, zc, qx, qy, z00, x2, qy, z10, rA, gA, bA, landSpec, landShin);
          if (stitchMask & 2) {
            const zm = f.heightAt(x2, my);
            pushLandTri(mx, my, zc, x2, qy, z10, x2, my, zm, rA, gA, bA, landSpec, landShin);
            pushLandTri(mx, my, zc, x2, my, zm, x2, y2, z11, rB, gB, bB, landSpec, landShin);
          } else pushLandTri(mx, my, zc, x2, qy, z10, x2, y2, z11, rA, gA, bA, landSpec, landShin);
          if (stitchMask & 4) {
            const zm = f.heightAt(mx, y2);
            pushLandTri(mx, my, zc, x2, y2, z11, mx, y2, zm, rB, gB, bB, landSpec, landShin);
            pushLandTri(mx, my, zc, mx, y2, zm, qx, y2, z01, rB, gB, bB, landSpec, landShin);
          } else pushLandTri(mx, my, zc, x2, y2, z11, qx, y2, z01, rB, gB, bB, landSpec, landShin);
          if (stitchMask & 8) {
            const zm = f.heightAt(qx, my);
            pushLandTri(mx, my, zc, qx, y2, z01, qx, my, zm, rB, gB, bB, landSpec, landShin);
            pushLandTri(mx, my, zc, qx, my, zm, qx, qy, z00, rA, gA, bA, landSpec, landShin);
          } else pushLandTri(mx, my, zc, qx, y2, z01, qx, qy, z00, rB, gB, bB, landSpec, landShin);
        }
      };

      for (let x = x0; x < x1; x += CELL) {
        const chunkX = Math.floor(x / CHUNK_SIZE) * CHUNK_SIZE;
        if (chunkX !== lastChunkX) {
          chunkColumn = [];
          lastChunkX = chunkX;
        }
        const cellColumn = x / CELL * LAND_ROW_STRIDE;
        const mx = x + CELL * 0.5;
        const dx = mx - cx, dx2 = dx * dx;
        const inFineX = x >= fx0 && x < fx1;
        const ryM = s.riverCenterY(mx), hwM = s.riverHalfWidth(mx);
        const ryL = inFineX ? s.riverCenterY(x + FINE * 0.5) : ryM;
        const hwL = inFineX ? s.riverHalfWidth(x + FINE * 0.5) : hwM;
        const ryR = inFineX ? s.riverCenterY(x + FINE * 1.5) : ryM;
        const hwR = inFineX ? s.riverHalfWidth(x + FINE * 1.5) : hwM;
        for (let y = y0; y < y1; y += CELL) {
          const my = y + CELL * 0.5;
          const dy = my - cy;
          if (dx2 + dy * dy > maxR2) continue;
          const inFineY = y >= fy0 && y < fy1;
          let shape = inFineX && inFineY ? FINE_CELL : 0;
          if (shape !== FINE_CELL) {
            if (inFineX) {
              if (y + CELL === fy0) shape |= 4;
              else if (y === fy1) shape |= 1;
            }
            if (inFineY) {
              if (x + CELL === fx0) shape |= 2;
              else if (x === fx1) shape |= 8;
            }
          }
          const key = (cellColumn + y / CELL) * (FINE_CELL + 1) + shape;
          const cached = cache.cells.get(key);
          if (cached) {
            cell = cached;
          } else {
            cell = { key, records: [], water: [] };
            if (shape === FINE_CELL) {
              const z00 = f.heightAt(x, y), z10 = f.heightAt(x + FINE, y), z20 = f.heightAt(x + CELL, y);
              const z01 = f.heightAt(x, y + FINE), z11 = f.heightAt(mx, my), z21 = f.heightAt(x + CELL, y + FINE);
              const z02 = f.heightAt(x, y + CELL), z12 = f.heightAt(x + FINE, y + CELL), z22 = f.heightAt(x + CELL, y + CELL);
              buildStaticQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0);
              buildStaticQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0);
              buildStaticQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0);
              buildStaticQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0);
            } else {
              const z00 = f.heightAt(x, y), z20 = f.heightAt(x + CELL, y);
              const z02 = f.heightAt(x, y + CELL), z22 = f.heightAt(x + CELL, y + CELL);
              buildStaticQuad(x, y, CELL, z00, z20, z02, z22, ryM, hwM, shape);
            }
            cache.cells.set(key, cell);
          }
          visible.push(cell);
          const row = Math.floor((y - firstChunkY) / CHUNK_SIZE);
          let chunk = chunkColumn[row];
          if (!chunk) {
            chunk = { x: chunkX, y: firstChunkY + row * CHUNK_SIZE, cells: [] };
            chunkColumn[row] = chunk;
            chunkCells.push(chunk);
          }
          chunk.cells.push(cell);
          for (const water of cell.water) waterCells.push(water);
        }
      }
      const chunks: PortTerrainChunk[] = [];
      const next = new Map<string, { cells: CachedLandCell[]; geometry: PortTerrainChunk }>();
      const lights = fb.lights;
      for (const { x, y, cells } of chunkCells) {
        const key = `${x}:${y}`;
        let chunk = cache.chunks.get(key);
        if (!chunk || chunk.cells.length !== cells.length || cells.some((c, i) => c !== chunk!.cells[i])) {
          const blocks = cells.map(c => c.records);
          const triCount = blocks.reduce((n, block) => n + block.length, 0);
          let records: PortTri[] | undefined;
          chunk = { cells, geometry: {
            key, bounds: [x, y, x + CHUNK_SIZE, y + CHUNK_SIZE], blocks, triCount,
            get records() {
              if (records) return records;
              records = [];
              for (const block of blocks) for (const tri of block) {
                tri.lights = lights;
                records.push(tri);
              }
              return records;
            },
          } };
        }
        next.set(key, chunk);
        if (chunk.geometry.triCount) chunks.push(chunk.geometry);
      }
      cache.chunks = next;
      // Keep recently visited cells and both LODs for reversals and the moving
      // fine-detail boundary. Drop off-screen variants if the cache fills.
      if (cache.cells.size > LAND_CACHE_LIMIT) {
        cache.cells.clear();
        for (const cell of visible) cache.cells.set(cell.key, cell);
      }
      let combined: PortTri[] | undefined;
      cache.land = {
        key: "lf-land", version: f.staticLandVer, chunks,
        // Keep the original ordering for the software comparison harness.
        get records() {
          if (combined) return combined;
          combined = [];
          for (const cell of visible) for (const tri of cell.records) {
            tri.lights = lights;
            combined.push(tri);
          }
          return combined;
        },
      };
      fb.prof?.end(reason);
    }
    fb.prof?.end("land-cache");
    fb.gpuStatic = cache.land ?? null;
    const waterCells = f.staticWaterCells;
    fb.prof?.begin("river");
    if (fb.drawResidentRiver) {
      fb.drawResidentRiver(f.staticLandVer, waterCells);
    } else {
      for (let i = 0; i < waterCells.length; i++) {
        const w = waterCells[i];
        drawWaterCell(w.qx, w.qy, w.step, w.ry, w.hw, w.br, w.bg, w.bb);
      }
    }
    fb.prof?.end("river");
    return;
  }

  const drawQuad = (
    qx: number, qy: number, step: number,
    z00: number, z10: number, z01: number, z11: number,
    ry: number, hw: number, stitchMask: number, sharedLit: typeof L | null,
    i00 = -1, i10 = 0, i01 = 0, i11 = 0,
  ): void => {
    const mx = qx + step * 0.5, my = qy + step * 0.5;
    const rd = Math.abs(my - ry);
    const bi = bakeIndex(mx, my);
    sampleCell(mx, my, bi, z00, z10, z01, z11, step);
    const br = cellCol.r, bg = cellCol.g, bb = cellCol.b, ao = cellCol.ao;

    if (rd < hw) {
      drawWaterCell(qx, qy, step, ry, hw, bi < 0 ? 74 : br, bi < 0 ? 138 : bg, bi < 0 ? 158 : bb);
      // Seal riverbank vertical seams on GPU: where a water cell meets a higher
      // north/east/west bank quad, drop a wet earthen bank skirt down to water level.
      if (fb.gpuOnly) {
        const wz = -1.5;
        const x2 = qx + step, y2 = qy + step;
        if (z01 > wz + 0.25 || z11 > wz + 0.25) {
          const za = Math.max(wz, z01), zb = Math.max(wz, z11);
          fb.drawTri(cam, qx, y2, wz, x2, y2, wz, x2, y2, zb, 70, 66, 52, true, L);
          fb.drawTri(cam, qx, y2, wz, x2, y2, zb, qx, y2, za, 70, 66, 52, true, L);
        }
        if (z10 > wz + 0.25 || z11 > wz + 0.25) {
          const za = Math.max(wz, z10), zb = Math.max(wz, z11);
          fb.drawTri(cam, x2, qy, wz, x2, y2, wz, x2, y2, zb, 66, 62, 48, true, L);
          fb.drawTri(cam, x2, qy, wz, x2, y2, zb, x2, qy, za, 66, 62, 48, true, L);
        }
        if (z00 > wz + 0.25 || z01 > wz + 0.25) {
          const za = Math.max(wz, z00), zb = Math.max(wz, z01);
          fb.drawTri(cam, qx, qy, wz, qx, y2, wz, qx, y2, zb, 66, 62, 48, true, L);
          fb.drawTri(cam, qx, qy, wz, qx, y2, zb, qx, qy, za, 66, 62, 48, true, L);
        }
        if (z00 > wz + 0.25 || z10 > wz + 0.25) {
          const za = Math.max(wz, z00), zb = Math.max(wz, z10);
          fb.drawTri(cam, qx, qy, wz, x2, qy, wz, x2, qy, zb, 64, 60, 46, true, L);
          fb.drawTri(cam, qx, qy, wz, x2, qy, zb, qx, qy, za, 64, 60, 46, true, L);
        }
      }
      return;
    }

    let sc = 1;
    for (let i = 0; i < scorches.length; i++) {
      const dz = scorches[i];
      const sx = mx - dz.x, sy = my - dz.y, ds2 = sx * sx + sy * sy;
      if (ds2 < dz.r * dz.r) {
        const u = 1 - Math.sqrt(ds2) / dz.r;
        sc *= 1 - 0.62 * u * Math.min(1, dz.ttl / SCORCH_FADE_TICKS);
      }
    }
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
    const puddle = bi >= 0 && f.wet > 0.12 ? (bakePuddles[bi] / 255) * f.wet : 0;
    const wk = sc * wetK * (1 - 0.16 * puddle);
    const vA = aoA * wk, vB = aoB * wk * 0.95;
    let rA = clamp(Math.round(br * vA), 0, 255), gA = clamp(Math.round(bg * vA), 0, 255), bA = clamp(Math.round(bb * vA), 0, 255);
    let rB = clamp(Math.round(br * vB), 0, 255), gB = clamp(Math.round(bg * vB), 0, 255), bB = clamp(Math.round(bb * vB), 0, 255);
    if (puddle > 0) {
      const pk = 0.22 * puddle;
      rA = Math.round(rA + (hSkyR - rA) * pk); gA = Math.round(gA + (hSkyG - gA) * pk); bA = Math.round(bA + (hSkyB - bA) * pk);
      rB = Math.round(rB + (hSkyR - rB) * pk); gB = Math.round(gB + (hSkyG - gB) * pk); bB = Math.round(bB + (hSkyB - bB) * pk);
    }

    let useLit = L;
    if (hasLights) {
      if (sharedLit && puddle === 0) {
        useLit = sharedLit;
      } else {
        const dzdx = ((z10 + z11) - (z00 + z01)) / (2 * step);
        const dzdy = ((z01 + z11) - (z00 + z10)) / (2 * step);
        const nl = Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
        const landSpec = 0.35 * f.wet + 0.65 * puddle + 0.28 * cellCol.snow;
        const landShin = puddle > 0 ? 14 : 10;
        fb.litAt(cam, -dzdx / nl, -dzdy / nl, 1 / nl, mx, my, (z00 + z10 + z01 + z11) * 0.25, L, 8, landSpec, landShin);
      }
    } else { L.lr = 1; L.lg = 1; L.lb = 1; L.sr = L.sg = L.sb = 0; }

    if (i00 >= 0) {
      const zAvg = (z00 + z10 + z01 + z11) * 0.25;
      fb.drawGridTri(i00, i10, i11, rA, gA, bA, useLit, mx, my, zAvg);
      fb.drawGridTri(i00, i11, i01, rB, gB, bB, useLit, mx, my, zAvg);
    } else if (stitchMask === 0) {
      fb.drawTri(cam, qx, qy, z00, qx + step, qy, z10, qx + step, qy + step, z11, rA, gA, bA, false, useLit);
      fb.drawTri(cam, qx, qy, z00, qx + step, qy + step, z11, qx, qy + step, z01, rB, gB, bB, false, useLit);
    } else {
      const zc = f.heightAt(mx, my);
      const x2 = qx + step, y2 = qy + step;
      if (stitchMask & 1) {
        const zm = f.heightAt(mx, qy);
        fb.drawTri(cam, mx, my, zc, qx, qy, z00, mx, qy, zm, rA, gA, bA, false, useLit);
        fb.drawTri(cam, mx, my, zc, mx, qy, zm, x2, qy, z10, rA, gA, bA, false, useLit);
      } else fb.drawTri(cam, mx, my, zc, qx, qy, z00, x2, qy, z10, rA, gA, bA, false, useLit);
      if (stitchMask & 2) {
        const zm = f.heightAt(x2, my);
        fb.drawTri(cam, mx, my, zc, x2, qy, z10, x2, my, zm, rA, gA, bA, false, useLit);
        fb.drawTri(cam, mx, my, zc, x2, my, zm, x2, y2, z11, rB, gB, bB, false, useLit);
      } else fb.drawTri(cam, mx, my, zc, x2, qy, z10, x2, y2, z11, rA, gA, bA, false, useLit);
      if (stitchMask & 4) {
        const zm = f.heightAt(mx, y2);
        fb.drawTri(cam, mx, my, zc, x2, y2, z11, mx, y2, zm, rB, gB, bB, false, useLit);
        fb.drawTri(cam, mx, my, zc, mx, y2, zm, qx, y2, z01, rB, gB, bB, false, useLit);
      } else fb.drawTri(cam, mx, my, zc, x2, y2, z11, qx, y2, z01, rB, gB, bB, false, useLit);
      if (stitchMask & 8) {
        const zm = f.heightAt(qx, my);
        fb.drawTri(cam, mx, my, zc, qx, y2, z01, qx, my, zm, rB, gB, bB, false, useLit);
        fb.drawTri(cam, mx, my, zc, qx, my, zm, qx, qy, z00, rA, gA, bA, false, useLit);
      } else fb.drawTri(cam, mx, my, zc, qx, y2, z01, qx, qy, z00, rB, gB, bB, false, useLit);
    }
  };

  for (let x = x0; x < x1; x += CELL) {
    const mx = x + CELL * 0.5;
    const dx = mx - cx, dx2 = dx * dx;
    const inFineX = x >= fx0 && x < fx1;
    const ryM = s.riverCenterY(mx), hwM = s.riverHalfWidth(mx);
    const ryL = inFineX ? s.riverCenterY(x + FINE * 0.5) : ryM;
    const hwL = inFineX ? s.riverHalfWidth(x + FINE * 0.5) : hwM;
    const ryR = inFineX ? s.riverCenterY(x + FINE * 1.5) : ryM;
    const hwR = inFineX ? s.riverHalfWidth(x + FINE * 1.5) : hwM;
    for (let y = y0; y < y1; y += CELL) {
      const my = y + CELL * 0.5;
      const dy = my - cy;
      if (dx2 + dy * dy > maxR2) continue;
      const z11 = f.heightAt(mx, my);
      if (fb.sphereHidden(cam, mx, my, z11, CELL * 1.45)) continue;
      const inFineY = y >= fy0 && y < fy1;
      if (inFineX && inFineY) {
        // Reuse 9 shared grid heights & 1 block land `litAt` across the 4 fine 10×10 sub-cells.
        const z00 = f.heightAt(x, y), z10 = f.heightAt(x + FINE, y), z20 = f.heightAt(x + CELL, y);
        const z01 = f.heightAt(x, y + FINE), z21 = f.heightAt(x + CELL, y + FINE);
        const z02 = f.heightAt(x, y + CELL), z12 = f.heightAt(x + FINE, y + CELL), z22 = f.heightAt(x + CELL, y + CELL);
        if (hasLights) {
          const dzdx = ((z20 + z22) - (z00 + z02)) / (2 * CELL);
          const dzdy = ((z02 + z22) - (z00 + z20)) / (2 * CELL);
          const nl = Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
          fb.litAt(cam, -dzdx / nl, -dzdy / nl, 1 / nl, mx, my, z11, SL, 8, 0.35 * f.wet, 10);
        }
        const subLit = hasLights ? SL : null;
        const gState = fb.projectGrid3x3(cam, x, y, FINE, z00, z10, z20, z01, z11, z21, z02, z12, z22);
        if (gState === -1) continue;
        if (gState === 1) {
          drawQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0, subLit, 0, 1, 3, 4);
          drawQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0, subLit, 1, 2, 4, 5);
          drawQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0, subLit, 3, 4, 6, 7);
          drawQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0, subLit, 4, 5, 7, 8);
        } else {
          drawQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0, subLit);
          drawQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0, subLit);
          drawQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0, subLit);
          drawQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0, subLit);
        }
      } else {
        let mask = 0;
        if (inFineX) {
          if (y + CELL === fy0) mask |= 4;
          else if (y === fy1) mask |= 1;
        }
        if (inFineY) {
          if (x + CELL === fx0) mask |= 2;
          else if (x === fx1) mask |= 8;
        }
        const z00 = f.heightAt(x, y), z20 = f.heightAt(x + CELL, y);
        const z02 = f.heightAt(x, y + CELL), z22 = f.heightAt(x + CELL, y + CELL);
        drawQuad(x, y, CELL, z00, z20, z02, z22, ryM, hwM, mask, null);
      }
    }
  }
}

/** Draw the arched wooden plank bridges. */
export function drawBridge(f: TerrainFrame, cam: Cam3D, b: BridgeSpec): void {
  const fb = f.fb;
  fb.drawMesh(cam, f.bridgeMesh, b.x, b.y, 0.5, b.yaw, 1, charTint(f.afterlife));
  drawMeshFlames(fb, cam, f.sim, f.bridgeMesh, b.x, b.y, 0.5, b.yaw, 1, f.afterlife, BRIDGE_FLAMES);
}

/** In the afterlife the bridges' rails burn, and the fence posts and cave arches carry a flame. */
const BRIDGE_FLAMES: MeshFlameOpts = { count: 6, size: 0.45, topFrac: 0.55 };
const ARCH_FLAMES: MeshFlameOpts = { count: 3, size: 0.5, topFrac: 0.6 };

export function drawFences(f: TerrainFrame, cam: Cam3D, fx: number, fy: number, fz: number): void {
  const s = f.sim;
  const fb = f.fb;
  const cozy = f.cozyBlend > 0.05;
  const df = f.detailFocus();
  const cx = df.x;
  const cy = df.y;
  const propR = cozy ? (fb.gpuOnly ? 820 : 540) : (fb.gpuOnly ? 500 : PROP_RADIUS);
  const propR2 = propR * propR;

  for (const fence of s.fences) {
    const fdx = fence.ax - cx, fdy = fence.ay - cy;
    if (fdx * fdx + fdy * fdy > propR2) continue;
    const za = f.heightAt(fence.ax, fence.ay);
    const zb = f.heightAt(fence.bx, fence.by);
    const mx = (fence.ax + fence.bx) * 0.5, my = (fence.ay + fence.by) * 0.5, mz = (za + zb) * 0.5;
    const rad = Math.hypot(fence.bx - fence.ax, fence.by - fence.ay, zb - za) * 0.5 + 10;
    if (fb.sphereHidden(cam, mx, my, mz + 5, rad)) continue;
    const fade = f.foregroundFade(cam, fx, fy, fz, mx, my, mz + 9, rad * 0.7);
    if (fade === "hide") continue;
    fb.stipple = fade === "stipple";
    const ch = charTint(f.afterlife);
    const r = Math.round(132 * ch), g = Math.round(92 * ch), b = Math.round(52 * ch);
    // Posts
    fb.drawBox(cam, fence.ax - 1.3, fence.ay - 1.3, za, fence.ax + 1.3, fence.ay + 1.3, za + 8.5, r, g, b, true);
    fb.drawBox(cam, fence.bx - 1.3, fence.by - 1.3, zb, fence.bx + 1.3, fence.by + 1.3, zb + 8.5, r, g, b, true);
    // Two solid horizontal rail beams (drawn as series of thick boxes so they never break into dotted lines)
    for (const h of [3.4, 6.6]) {
      for (let k = 0; k < 4; k++) {
        const u = (k + 0.5) / 4;
        const rx = fence.ax + (fence.bx - fence.ax) * u;
        const ry = fence.ay + (fence.by - fence.ay) * u;
        const rz = za + (zb - za) * u + h;
        fb.drawBox(cam, rx - 1.6, ry - 2.6, rz - 0.8, rx + 1.6, ry + 2.6, rz + 0.8, r, g, b, true);
      }
    }
    // A flame on every other post.
    if (f.afterlife > 0.05 && fade === "none" && (Math.round(fence.ax * 7 + fence.ay * 3) & 1) === 0) {
      drawVoxelFlame(fb, cam, { x: fence.ax, y: fence.ay, baseZ: za + 8, size: 0.36 * f.afterlife, heat: 0.7, glowK: 0.75 * f.afterlife, daylight: s.daylight, windX: -0.6, t: s.t, calm: s.calm, emberBed: false, smoke: false, lite: true });
    }
    fb.stipple = false;
  }
}

/** 3D faceted alpine ranges ringing the outer valley horizon (visible from Cozy Mode & outer woods). */
export function drawHorizonMountains(f: TerrainFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  if (f.cozyBlend <= 0.05 && !fb.gpuOnly && Math.hypot(s.hero.x, s.hero.y) < 480) return;

  if (!f.horizonMeshes) {
    f.horizonMeshes = getMountainRanges();
  }

  if (f.horizonWorld !== s.worldVersion) {
    f.horizonWorld = s.worldVersion;
    f.horizonPeaks = [];
    const rand = mulberry32((s.seed ^ 0x2c1b3c6d) >>> 0);
    const count = 12;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.12;
      // Square-ring placement: the playspace is a ±WORLD_R square, so a circular
      // ring still lands inside the corners. Tangential yaw runs each ridgeline
      // along the rim so neighbouring ranges overlap into a near-continuous wall.
      const R = 1170 + rand() * 110;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const k = R / Math.max(Math.abs(ca), Math.abs(sa));
      const px = ca * k;
      const py = sa * k;
      // Part the mountain range around the river canyon exits
      if (Math.abs(py - s.riverCenterY(px)) < 95) continue;
      f.horizonPeaks.push({
        x: px,
        y: py,
        z: -4,
        yaw: ang + Math.PI / 2 + (rand() - 0.5) * 0.15,
        scale: 0.95 + rand() * 0.25,
        variant: Math.floor(rand() * 3),
      });
    }
  }

  const prevFogStart = fb.fogStart;
  const prevFogEnd = fb.fogEnd;
  // Soft aerial perspective so distant snow-capped peaks stay readable above the treetops
  fb.fogStart = 700;
  fb.fogEnd = 2600;
  for (const pk of f.horizonPeaks) {
    const mesh = f.horizonMeshes[pk.variant];
    if (fb.sphereHidden(cam, pk.x, pk.y, pk.z + mesh.cz * pk.scale, mesh.rad * pk.scale)) continue;
    fb.drawMesh(cam, mesh, pk.x, pk.y, pk.z, pk.yaw, pk.scale, 1);
  }
  fb.fogStart = prevFogStart;
  fb.fogEnd = prevFogEnd;
}

/** The cave arches on the surface, lit while this day's expedition is open. */
export function drawCaveEntrances(f: TerrainFrame): void {
  const { sim: s, fb, cam } = f;
  const arch = getForestMeshes().cavernArch;
  for (const entrance of s.caveEntrances) {
    if (Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) >= 280) continue;
    const open = entrance === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
    const { x, y, z } = entrance;
    fb.drawMesh(cam, arch, x, y, z, 0, 1.4, open ? 1.2 : 0.8);
    drawMeshFlames(fb, cam, s, arch, x, y, z, 0, 1.4, f.afterlife, ARCH_FLAMES);
    if (!open) fb.drawBox(cam, x - 9, y + 2, z, x + 9, y + 10, z + 20, 66, 63, 68);
    else {
      const lights = fb.lights;
      const glow = fb.glowPaint;
      fb.setLights(null);
      fb.glowPaint = 230;
      for (const side of [-1, 1]) {
        const bx = x + side * 12;
        fb.drawBox(cam, bx - 2, y - 9, z + 7, bx + 2, y - 5, z + 19, 83, 216, 248);
        fb.drawBox(cam, bx - 1, y - 10, z + 12, bx + 1, y - 9, z + 17, 205, 252, 255);
      }
      fb.glowPaint = glow;
      fb.setLights(lights);
    }
  }
}
