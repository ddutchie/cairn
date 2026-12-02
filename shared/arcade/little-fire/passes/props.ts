/**
 * Standing scenery: rocks and landmarks, camp scatter, GPU grass, set dressing,
 * trees and dropped firewood.
 */
import { getFlora, speciesFor } from "../../pixel/flora";
import { propMesh } from "../../pixel/props";
import type { Mesh3D } from "../../pixel/raster3d";
import { hash2 } from "../../pixel/terrain";
import { drawCaveRuin, ruinMeshes } from "../cave-ruin-models";
import { bakeIndex } from "../ground";
import { getForestMeshes } from "../models";
import { CYCLE_FRAMES } from "../sim";
import type { FrameCtx } from "./frame";
import { DECOR_RADIUS, dropHop, treeWind } from "./shared";

export type PropsFrame = Pick<FrameCtx,
  | "bendOut" | "cam" | "cozyBlend" | "cx" | "cy" | "cz" | "dropBorn" | "fb" | "foregroundFade" | "gpuGrassBuf"
  | "gpuGrassCount" | "gpuGrassKey" | "gpuGrassVer" | "ground" | "heightAt" | "liveDrop" | "logMesh" | "propR2"
  | "afterlife" | "scatterCache" | "scatterWorld" | "sim" | "treeMesh" | "wake">;

export function drawRocks(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2, cx: focusX, cy: focusY, cz: focusZ } = f;
  const forest = getForestMeshes();
  for (const r of s.rocks) {
    if ((r.x - cx) ** 2 + (r.y - cy) ** 2 > propR2) continue;
    let mesh: Mesh3D;
    const tint = 1;
    let emit = 0, spec = 0, shin = 0;
    if (r.kind === "cavern-arch") {
      mesh = forest.cavernArch;
    } else if (r.kind === "crystal") {
      mesh = forest.crystalCluster;
      // Crystals are emissive (unlit teal glow) with a tight sun sparkle.
      emit = 0.55;
      spec = 1.0;
      shin = 42;
    } else if (r.kind === "crag") {
      mesh = forest.amberCrag;
    } else if (r.kind === "ruin") {
      if (r.variant === 1) {
        drawCaveRuin(fb, cam, { x: r.x, y: r.y, kind: "fountain" }, r.z, s.calm ? 0 : s.animT, false);
        continue;
      }
      mesh = r.variant === 4 ? ruinMeshes.arch : r.variant % 2 ? ruinMeshes.column : forest.ruinPillar;
    } else if (r.kind === "runestone") {
      mesh = forest.runestone;
    } else if (r.kind === "flower") {
      mesh = forest.flowers[r.variant % forest.flowers.length];
      if (!s.calm) {
        const w = treeWind(s.weather) * 0.45 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + r.x * 0.04));
        fb.swayX = w;
        fb.swayY = w * 0.35;
      }
      f.wake.bendAt(r.x, r.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx * 0.7;
      fb.swayY += f.bendOut.by * 0.7;
      fb.swayZ = f.bendOut.bz * 0.8;
      fb.swayH = (mesh.cz + mesh.rad) * r.scale;
    } else {
      mesh = forest.rocks[r.variant % forest.rocks.length];
    }
    const rockFade = r.kind === "flower"
      ? "none"
      : f.foregroundFade(cam, focusX, focusY, focusZ, r.x, r.y, r.z + (mesh.cz + mesh.rad) * r.scale, mesh.rad * r.scale);
    if (rockFade === "hide") { fb.swayX = fb.swayY = fb.swayZ = 0; continue; }
    fb.stipple = rockFade === "stipple";
    fb.drawMesh(cam, mesh, r.x, r.y, r.z, r.yaw, r.scale, tint, emit, spec, shin);
    fb.stipple = false;
    fb.swayX = fb.swayY = fb.swayZ = 0;
  }
}

/** Camp scatter: pebbles and dry tufts seeded around the clearing to break the ground grid where it is barest. Render-only, deterministic, no sim state. */
export function drawScatter(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  if (f.scatterWorld !== s.worldVersion) {
    f.scatterWorld = s.worldVersion;
    f.scatterCache = [];
    const ss = (s.seed >>> 0) % 9973;
    for (let k = 0; k < 24; k++) {
      const px = (hash2(k, 17, 5 + ss) - 0.5) * 150;
      const py = (hash2(k, 41, 6 + ss) - 0.5) * 150;
      if ((px - s.fire.x) ** 2 + (py - s.fire.y) ** 2 < 144) continue;
      if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 169) continue;
      if (s.isWater(px, py)) continue;
      const gz = f.heightAt(px, py);
      if (hash2(k, 77, 8 + ss) < 0.55) {
        f.scatterCache.push({ x: px, y: py, z: gz, pebble: true, w: 0.8 + hash2(k, 91, 9 + ss) * 1.2, h: 1 + hash2(k, 93, 10 + ss) * 1.2 });
      } else {
        f.scatterCache.push({ x: px, y: py, z: gz, pebble: false, w: 0.7, h: 2.5 + hash2(k, 95, 11 + ss) * 2 });
      }
    }
  }
  const wind = s.calm ? 0 : treeWind(s.weather);
  const bakedGrass = f.ground().grass;
  for (let si = 0; si < f.scatterCache.length; si++) {
    const sc = f.scatterCache[si];
    if ((sc.x - cx) ** 2 + (sc.y - cy) ** 2 > propR2) continue;
    if (sc.pebble) {
      fb.drawBox(cam, sc.x - sc.w, sc.y - sc.w * 0.7, sc.z, sc.x + sc.w, sc.y + sc.w * 0.7, sc.z + sc.h, 120, 108, 96, true);
    } else if (fb.gpuOnly) {
      const bi = bakeIndex(sc.x, sc.y);
      if (bi < 0 || bakedGrass[bi] === 0) continue;
      const mesh = propMesh("tuft", si & 3);
      const gScale = 1.45;
      if (wind) {
        const sw = wind * 2.1 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + sc.x * 0.05 + sc.y * 0.03));
        fb.swayX = sw;
        fb.swayY = sw * 0.4;
      }
      f.wake.bendAt(sc.x, sc.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx * 1.9;
      fb.swayY += f.bendOut.by * 1.9;
      fb.swayZ = f.bendOut.bz * 1.6;
      fb.swayH = (mesh.cz + mesh.rad) * gScale;
      fb.drawMesh(cam, mesh, sc.x, sc.y, sc.z, (si * 1.7) % 6.28, gScale, 1);
      fb.swayX = fb.swayY = fb.swayZ = 0;
    } else {
      fb.drawBox(cam, sc.x - 0.7, sc.y - 0.7, sc.z, sc.x + 0.7, sc.y + 0.7, sc.z + sc.h, 74, 96, 52, true);
      fb.drawBox(cam, sc.x - 1.4, sc.y - 0.4, sc.z, sc.x + 1.4, sc.y + 0.4, sc.z + sc.h * 0.55, 86, 110, 60, true);
    }
  }
}

/** GPU-instanced interactive grass: dense taller blades strictly contained to baked grass & riverbank reed surfaces (never on dirt paths, camp dirt, ruins, or snow). Rebuilt only when hero crosses a cell boundary; wind sway + WakeField movement-map bending run 100% in GRASS_VS in 1 single draw call. */
export function drawGrass(f: PropsFrame): void {
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy } = f;
  const wind = s.calm ? 0 : treeWind(s.weather);
  const bakedGrass = f.ground().grass;
  if (fb.gpuOnly) {
    const grassCell = 14;
    const grassR = f.cozyBlend > 0.05 ? 360 : 250;
    const cellX = Math.floor(cx / grassCell);
    const cellY = Math.floor(cy / grassCell);
    const gSnowStep = Math.round(s.snowCover * 8);
    const gMeltStep = s.snowCover > 0.05 ? `${Math.round(s.fireMeltRadius / 10)}:${s.torches.length}` : "0";
    const gKey = `${s.worldVersion}:${cellX}:${cellY}:${grassR}:${gSnowStep}:${gMeltStep}`;
    if (gKey !== f.gpuGrassKey) {
      f.gpuGrassKey = gKey;
      const gx0 = Math.floor((cx - grassR) / grassCell) * grassCell;
      const gx1 = Math.ceil((cx + grassR) / grassCell) * grassCell;
      const gy0 = Math.floor((cy - grassR) / grassCell) * grassCell;
      const gy1 = Math.ceil((cy + grassR) / grassCell) * grassCell;
      const ss = (s.seed >>> 0) % 7919;
      const r2Max = grassR * grassR;
      const out = f.gpuGrassBuf;
      const maxCap = (out.length / 6) | 0;
      let count = 0;
      for (let gx = gx0; gx <= gx1 && count < maxCap; gx += grassCell) {
        for (let gy = gy0; gy <= gy1 && count < maxCap; gy += grassCell) {
          const ci = gx / grassCell, cj = gy / grassCell;
          const h0 = hash2(ci, cj, 31 + ss);
          if (h0 < 0.24) continue;
          const px = gx + (hash2(ci, cj, 47 + ss) - 0.5) * grassCell * 0.9;
          const py = gy + (hash2(ci, cj, 61 + ss) - 0.5) * grassCell * 0.9;
          if ((px - cx) ** 2 + (py - cy) ** 2 > r2Max) continue;
          if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 450) continue;
          const bi = bakeIndex(px, py);
          if (bi < 0) continue;
          const gKind = bakedGrass[bi];
          if (gKind === 0) continue;
          const pz = f.heightAt(px, py);
          const isReed = gKind === 2 && h0 > 0.56 ? 1 : 0;
          const localSnow = s.snowCover > 0.05 ? s.snowDepthAt(px, py) : 0;
          const sc = (isReed ? 1.15 + (h0 - 0.56) * 0.8 : 1.05 + (h0 - 0.24) * 0.85) * (1 - localSnow * 0.55);
          const yaw = hash2(ci, cj, 73 + ss) * 6.283;
          const o = count * 6;
          out[o] = px;
          out[o + 1] = py;
          out[o + 2] = pz;
          out[o + 3] = sc;
          out[o + 4] = yaw;
          out[o + 5] = isReed;
          count++;
        }
      }
      f.gpuGrassCount = count;
      f.gpuGrassVer++;
    }
    fb.gpuGrass = f.gpuGrassBuf;
    fb.gpuGrassCount = f.gpuGrassCount;
    fb.gpuGrassVersion = f.gpuGrassVer;
    fb.gpuGrassWind = wind * 2.4;
  } else {
    fb.gpuGrassCount = 0;
  }
}

/** Set dressing (slice 24): graves, bones, webs, fences, carts, wells, signposts, cairns, statues and grass, by zone. Grass and webs sway. */
export function drawDecor(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, cx: focusX, cy: focusY, cz: focusZ } = f;
  const wind = s.calm ? 0 : treeWind(s.weather);
  const decorR = f.cozyBlend > 0.05 ? (fb.gpuOnly ? 500 : 320) : (fb.gpuOnly ? 360 : DECOR_RADIUS);
  for (const d of s.decor) {
    if (Math.abs(d.x - cx) > decorR || Math.abs(d.y - cy) > decorR) continue;
    const mesh = propMesh(d.kind, d.v);
    if (fb.sphereHidden(cam, d.x, d.y, d.z + mesh.cz * d.s, mesh.rad * d.s + (mesh.sway ? 6 : 0))) continue;
    const dFade = f.foregroundFade(cam, focusX, focusY, focusZ, d.x, d.y, d.z + (mesh.cz + mesh.rad) * d.s, mesh.rad * d.s);
    if (dFade === "hide") continue;
    fb.stipple = dFade === "stipple";
    if (mesh.sway) {
      if (wind) {
        const sw = wind * 1.6 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + d.x * 0.05 + d.y * 0.03));
        fb.swayX = sw;
        fb.swayY = sw * 0.4;
      }
      f.wake.bendAt(d.x, d.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx;
      fb.swayY += f.bendOut.by;
      fb.swayZ = f.bendOut.bz;
      fb.swayH = (mesh.cz + mesh.rad) * d.s;
    }
    fb.drawMesh(cam, mesh, d.x, d.y, d.z, d.yaw, d.s, 1, d.kind === "shroom" ? 0.55 : 0);
    fb.stipple = false;
    fb.swayX = fb.swayY = fb.swayZ = 0;
  }
}

/** Low-Poly Faceted Trees (or Stumps / Regrowing Saplings) */
export function drawTrees(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2, cx: focusX, cy: focusY, cz: focusZ } = f;
  const forest = getForestMeshes();
  const wind = s.calm ? 0 : treeWind(s.weather);
  for (const tr of s.trees) {
    if ((tr.x - cx) ** 2 + (tr.y - cy) ** 2 > propR2) continue;
    if (tr.respawnTimer > 0) {
      const isSap = tr.respawnTimer < CYCLE_FRAMES;
      const mesh = isSap ? forest.sapling : forest.stump;
      const sFade = isSap
        ? f.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, tr.z + (mesh.cz + mesh.rad) * tr.scale, mesh.rad * tr.scale)
        : "none";
      if (sFade === "hide") continue;
      fb.stipple = sFade === "stipple";
      if (isSap) {
        if (wind) {
          fb.swayX = wind * 0.5 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + tr.x * 0.04));
          fb.swayY = fb.swayX * 0.35;
        }
        f.wake.bendAt(tr.x, tr.y, s.calm, f.bendOut);
        fb.swayX += f.bendOut.bx * 0.7;
        fb.swayY += f.bendOut.by * 0.7;
        fb.swayZ = f.bendOut.bz * 0.6;
        fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
      }
      fb.drawMesh(cam, mesh, tr.x, tr.y, tr.z, tr.yaw, tr.scale, 1);
      fb.stipple = false;
      fb.swayX = fb.swayY = fb.swayZ = 0;
      continue;
    }

    const mesh = treeMeshFor(f, tr, forest.birchTrees);
    const shakeX = tr.shake > 0 ? Math.sin(tr.shake * 1.7) * 1.8 : 0;
    const trRad = mesh.rad * tr.scale;
    const trTop = tr.z + (mesh.cz + mesh.rad) * tr.scale;
    // On GPU, let drawMesh run the shadow-zone check so off-screen trees keep casting shadows.
    if (!fb.gpuOnly && fb.sphereHidden(cam, tr.x + shakeX, tr.y, tr.z + mesh.cz * tr.scale, trRad)) continue;

    const tFade = f.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, trTop, trRad);
    if (tFade === "hide") continue;
    fb.stipple = tFade === "stipple";
    if (!s.calm) {
      const gust = 0.6 + 0.4 * Math.sin(s.t * 0.035 + tr.x * 0.012 + tr.y * 0.008);
      const sw = treeWind(s.weather) * (gust + 0.15 * Math.sin(s.t * 0.21 + tr.x));
      fb.swayX = sw;
      fb.swayY = sw * 0.35;
      fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
    }
    // In the afterlife the trees are charred dark under their flames.
    fb.drawMesh(cam, mesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, 1 - 0.5 * f.afterlife);
    if (f.afterlife > 0.05 && tFade === "none") drawTreeFlames(f, mesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, f.afterlife);
    fb.swayX = fb.swayY = 0;
    fb.stipple = false;
  }
}

/** Where flames sit on a tree in the afterlife: a handful of its crown's vertices, spread round the top. */
const flamePointCache = new WeakMap<Mesh3D, readonly (readonly [number, number, number])[]>();
function flamePoints(mesh: Mesh3D): readonly (readonly [number, number, number])[] {
  let pts = flamePointCache.get(mesh);
  if (!pts) {
    const verts = new Map<string, [number, number, number]>();
    for (const t of mesh.tris) {
      for (const v of [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]] as [number, number, number][]) {
        verts.set(v.map(n => Math.round(n * 2)).join(","), v);
      }
    }
    const all = [...verts.values()];
    const top = Math.max(...all.map(v => v[2]));
    // The upper part of the crown, one vertex per eighth of a turn, the highest in each.
    const best: ([number, number, number] | undefined)[] = [];
    for (const v of all) {
      if (v[2] < top * 0.4) continue;
      const sector = Math.floor(((Math.atan2(v[1], v[0]) + Math.PI) / (Math.PI * 2)) * 8) % 8;
      if (!best[sector] || v[2] > best[sector]![2]) best[sector] = v;
    }
    pts = best.filter((v): v is [number, number, number] => !!v);
    flamePointCache.set(mesh, pts);
  }
  return pts;
}

/** Valhalla's afterlife: small flames lick the crown of each tree, flickering, swaying with it. */
function drawTreeFlames(f: PropsFrame, mesh: Mesh3D, x: number, y: number, z: number, yaw: number, scale: number, k: number): void {
  const { fb, cam } = f;
  const s = f.sim;
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const swayH = fb.swayH || 1;
  const rig = fb.lights, glow = fb.glowPaint;
  fb.setLights(null);
  const pts = flamePoints(mesh);
  for (let i = 0; i < pts.length; i++) {
    const [px, py, pz] = pts[i];
    const h = (pz * scale) / swayH;
    const wx = (px * c - py * sn) * scale + x + fb.swayX * h * h;
    const wy = (px * sn + py * c) * scale + y + fb.swayY * h * h;
    const wz = pz * scale + z;
    const flick = s.calm ? 0.6 : 0.5 + 0.5 * Math.sin(s.animT * 0.42 + i * 2.3 + x * 0.11);
    const tall = (3 + 4 * flick) * k;
    // A tapering tongue: a red base, an orange body leaning with the wind, a yellow core.
    const lean = fb.swayX * 0.4;
    fb.glowPaint = Math.round(170 * k);
    fb.drawBox(cam, wx - 1.5, wy - 1.5, wz - 0.5, wx + 1.5, wy + 1.5, wz + tall * 0.4, 220, 50, 24, false, 1);
    fb.glowPaint = Math.round(210 * k);
    fb.drawBox(cam, wx - 1 + lean, wy - 1, wz + tall * 0.3, wx + 1 + lean, wy + 1, wz + tall * 0.8, 255, 110 + 40 * flick, 36, false, 1);
    fb.drawBox(cam, wx - 0.5 + lean * 1.6, wy - 0.5, wz + tall * 0.75, wx + 0.5 + lean * 1.6, wy + 0.5, wz + tall, 255, 170, 60, false, 1);
    fb.glowPaint = Math.round(245 * k);
    fb.drawBox(cam, wx - 0.6, wy - 0.6, wz, wx + 0.6, wy + 0.6, wz + tall * 0.45, 255, 228, 130, false, 1);
  }
  fb.glowPaint = glow;
  fb.setLights(rig);
}

/** Dropped Firewood Logs Fresh drops pop out and bounce before they settle into the hover bob (slice 23). */
export function drawDrops(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const liveDrop = f.liveDrop;
  liveDrop.clear();
  for (const d of s.drops) {
    liveDrop.add(d.id);
    if (!f.dropBorn.has(d.id)) f.dropBorn.set(d.id, s.t);
    if ((d.x - cx) ** 2 + (d.y - cy) ** 2 > propR2) continue;
    const age = s.t - f.dropBorn.get(d.id)!;
    const hop = s.calm ? 0 : dropHop(age);
    const bob = Math.sin(d.bob) * 1.8 + 2;
    fb.drawMeshPose(cam, f.logMesh, d.x, d.y, d.z + bob + hop, d.bob * 0.4, hop * 0.08, 0, 1);
  }
  for (const id of f.dropBorn.keys()) if (!liveDrop.has(id)) f.dropBorn.delete(id);
}

export function treeMeshFor(f: PropsFrame, tr: { id: number; x: number; y: number; kind: "oak" | "birch"; variant: number }, birch: Mesh3D[]): Mesh3D {
  let m = f.treeMesh.get(tr.id);
  if (m) return m;
  const s = f.sim;
  const species = speciesFor(tr.kind, s.zoneAt(tr.x, tr.y), Math.abs(tr.y - s.riverCenterY(tr.x)));
  const conifer = species === "broadleaf" && hash2(tr.id, 13, s.seed) < 0.36;
  const sp = conifer ? "pine" : species;
  const list = sp === "birch" ? birch : getFlora()[sp];
  m = list[tr.variant % list.length];
  f.treeMesh.set(tr.id, m);
  return m;
}
