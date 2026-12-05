/**
 * The camp: tent and mastery banners, the fire pit (assembling at run start,
 * with its orbiting ember wisps), the storm windbreak, and portable torches
 * with their crumble, and the village through its three stages.
 */
import { assemblyTicks, drawAssembly, splitMesh } from "../../pixel/assemble";
import { rgb } from "../../pixel/terrain";
import { HERO_SPECS } from "../models";
import { WINDBREAK_OFFSET, WINDWARD_X } from "../systems/storm";
import { chimneyOf, cottageSize, doorOf, ruinSign, type VillageStage } from "../systems/village";
import { charTint, drawMeshFlames, type MeshFlameOpts } from "./afterlife";
import { clamp } from "../../pixel/kinds";
import type { FrameCtx } from "./frame";

export type CampFrame = Pick<FrameCtx,
  | "afterlife" | "cam" | "crumbles" | "cx" | "cy" | "cz" | "fb" | "foregroundFade" | "heightAt" | "liveTorch" | "pitBaseZ"
  | "pitLit" | "pitPieces" | "pitUnlit" | "propR2" | "propRadius" | "runStartT" | "sim" | "tentCloth" | "tentMesh" | "torchAt"
  | "torchBorn" | "torchMesh" | "torchPieces">;

/** In the afterlife the tent's ridge burns. */
const TENT_FLAMES: MeshFlameOpts = { count: 4, size: 0.45, topFrac: 0.6 };

/** Cloth wind strength & ripple speed for the tent and mastery pennants. */
function clothWind(weather: string, gustWarn: number): { amp: number; speed: number } {
  if (gustWarn > 0) return { amp: 2.1, speed: 0.34 };
  switch (weather) {
    case "blizzard": return { amp: 1.75, speed: 0.28 };
    case "storm": return { amp: 1.55, speed: 0.26 };
    case "squall": return { amp: 1.1, speed: 0.2 };
    case "breeze": return { amp: 0.72, speed: 0.14 };
    case "snow": return { amp: 0.52, speed: 0.11 };
    default: return { amp: 0.28, speed: 0.07 };
  }
}

export function drawTent(f: CampFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, cx: focusX, cy: focusY, cz: focusZ } = f;
  const tentR2 = (f.propRadius() + 30) ** 2;
  if ((s.tent.x - cx) ** 2 + (s.tent.y - cy) ** 2 <= tentR2) {
    const tentZ = f.heightAt(s.tent.x, s.tent.y);
    const tentFade = f.foregroundFade(cam, focusX, focusY, focusZ, s.tent.x, s.tent.y, tentZ + 22, 22);
    if (tentFade !== "hide") {
      fb.stipple = tentFade === "stipple";
      drawClothTent(f, tentZ);
      if (!fb.stipple) drawMeshFlames(fb, cam, s, f.tentMesh, s.tent.x, s.tent.y, tentZ, s.tent.yaw, 1, f.afterlife, TENT_FLAMES);

      // Class Mastery Trophy Pennants beside the tent — waving cloth ribbons in the wind.
      const cw = s.calm ? { amp: 0, speed: 0 } : clothWind(s.weather, s.gustWarn);
      let flagIdx = 0;
      for (const cls of ["range", "magic", "melee", "keeper"] as const) {
        if (!s.masteredClasses.has(cls)) continue;
        const fx = s.tent.x + 20 + flagIdx * 8;
        const fy = s.tent.y + 4;
        const fz = f.heightAt(fx, fy);
        const [cr, cg, cb] = rgb(HERO_SPECS[cls].accent);
        const poleH = cls === "keeper" ? 26 : 22;
        fb.drawBox(cam, fx - 0.7, fy - 0.7, fz, fx + 0.7, fy + 0.7, fz + poleH, cls === "keeper" ? 212 : 96, cls === "keeper" ? 168 : 62, cls === "keeper" ? 54 : 34, true);
        // 3-segment waving pennant cloth anchored at the mast.
        const segs = 3, len = 8.4, h = 6;
        let px = fx + 0.7, py = fy, pzTop = fz + poleH - 1, pzBot = fz + poleH - 7;
        for (let i = 1; i <= segs; i++) {
          const u = i / segs;
          const wave = s.calm ? 0 : Math.sin(s.animT * (0.14 + cw.speed * 0.5) - u * 2.4 + flagIdx * 1.7) * (0.6 + cw.amp * 1.1) * u;
          const nx = fx + 0.7 + u * len;
          const ny = fy + wave;
          const taper = 1 - u * 0.42;
          const midZ = fz + 18 + wave * 0.15;
          const nzTop = midZ + (h * 0.5) * taper;
          const nzBot = midZ - (h * 0.5) * taper;
          const shade = 1 - u * 0.12 + (wave > 0 ? 0.05 : -0.04);
          const rr = clamp(Math.round(cr * shade), 0, 255);
          const gg = clamp(Math.round(cg * shade), 0, 255);
          const bb = clamp(Math.round(cb * shade), 0, 255);
          fb.drawTri(cam, px, py, pzBot, nx, ny, nzBot, nx, ny, nzTop, rr, gg, bb, true);
          fb.drawTri(cam, px, py, pzBot, nx, ny, nzTop, px, py, pzTop, rr, gg, bb, true);
          px = nx; py = ny; pzTop = nzTop; pzBot = nzBot;
        }
        flagIdx++;
      }
      fb.stipple = false;
    }
  }
}

/**
 * Subdivided cloth A-frame tent: billows with weather & storm gusts, shudders when
 * bumped by hero/foes/shockwaves, collects snow away from the fire (shedding puffs on
 * impact), and catches warm campfire light on the hearth-facing slope.
 */
function drawClothTent(f: CampFrame, tentZ: number): void {
  const { cam, fb } = f;
  const s = f.sim;
  const tx = s.tent.x, ty = s.tent.y, yaw = s.tent.yaw;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    tx + lx * cy - ly * sy,
    ty + lx * sy + ly * cy,
    tentZ + lz,
  ];

  // Step bump & gust shudder once per sim tick.
  const cloth = f.tentCloth;
  const localSnow = s.snowCover > 0.05 && f.afterlife < 0.2 ? s.snowDepthAt(tx, ty) : 0;
  if (cloth.lastT !== s.animT) {
    cloth.lastT = s.animT;
    if (cloth.shedCd > 0) cloth.shedCd--;
    cloth.jolt *= 0.88;
    if (cloth.jolt < 0.02) cloth.jolt = 0;

    if (!s.calm && s.state === "play") {
      let bumpX = 0, bumpY = 0, bumpStrength = 0;
      const checkBump = (bx: number, by: number, rad: number, force: number) => {
        const dx = tx - bx, dy = ty - by;
        const d = Math.hypot(dx, dy);
        if (d > 0.5 && d < rad) {
          bumpX += dx / d;
          bumpY += dy / d;
          bumpStrength = Math.max(bumpStrength, force * (1 - d / rad));
        }
      };
      checkBump(s.hero.x, s.hero.y, 26, 0.75);
      for (const e of s.enemies) {
        if (e.hp > 0) checkBump(e.x, e.y, e.isBoss ? 36 : 25, e.isBoss ? 1.4 : 0.9);
      }
      for (const w of s.shockwaves) {
        const d = Math.hypot(tx - w.x, ty - w.y);
        if (Math.abs(d - w.r) < 24) {
          bumpStrength = Math.max(bumpStrength, 1.5);
        }
      }
      if (bumpStrength > cloth.jolt) {
        cloth.jolt = Math.min(1.6, bumpStrength);
        const l = Math.hypot(bumpX, bumpY) || 1;
        cloth.dirX = bumpX / l;
        cloth.dirY = bumpY / l;
        // Shed snow puffs off the roof when bumped or shaken by a shockwave.
        if (localSnow > 0.25 && cloth.shedCd === 0 && bumpStrength > 0.45) {
          cloth.shedCd = 28;
          for (let k = 0; k < 5; k++) {
            const [px, py, pz] = toWorld((k - 2) * 5, (k % 2 === 0 ? -6 : 6), 12 + (k % 3) * 3);
            s.particles.push({
              x: px, y: py, z: pz,
              vx: (k - 2) * 0.22, vy: (k % 2 === 0 ? -0.35 : 0.35), vz: 0.45,
              size: 2.2, color: "#e8f2ff", life: 32, maxLife: 32, kind: "smoke",
            });
          }
        }
      }
    }
  }

  const w = 16, d = 19, h = 21;
  const cols = 4, rows = 3;
  const cw = s.calm ? { amp: 0, speed: 0 } : clothWind(s.weather, s.gustWarn);
  const t = s.animT;
  const charK = charTint(f.afterlife);
  const [br, bg, bb] = rgb("#d49b4b");
  const fireWarmth = s.fire.lit && s.fire.fuel > 0
    ? clamp((0.65 - s.daylight) / 0.5, 0.12, 1) * clamp(s.fire.fuel / 100, 0.35, 1) * (0.9 + 0.1 * Math.sin(t * 0.19))
    : 0;
  // Direction toward the campfire in tent-local X to warm the hearth-facing slope & melt its snow.
  const toFireX = (s.fire.x - tx) * cy + (s.fire.y - ty) * sy;

  // Shudder wave from bump/shockwave.
  const shudder = s.calm ? 0 : Math.sin(t * 0.55) * cloth.jolt * 1.4;

  // Draw left (side = -1) and right (side = +1) subdivided cloth slopes.
  for (const side of [-1, 1] as const) {
    // Normal pointing outward from this slope in local space.
    const nLen = Math.hypot(h, w);
    const nx = (side * h) / nLen;
    const nz = w / nLen;
    const facesFire = side * toFireX > 0;
    const slopeSnow = clamp(localSnow * (facesFire ? 0.55 : 1.05), 0, 1);

    const grid: [number, number, number][][] = [];
    for (let r = 0; r <= rows; r++) {
      const v = r / rows; // 0 = ground stake, 1 = ridge pole
      const rowPts: [number, number, number][] = [];
      for (let c = 0; c <= cols; c++) {
        const u = c / cols; // 0 = front, 1 = back
        const lx = side * w * (1 - v);
        const ly = -d + u * (2 * d) + (v * (u < 0.5 ? 1 : -1));
        const lz = h * v;
        // Interior cloth billows freely; ground stakes (v=0) and ridge pole (v=1) stay pinned.
        const pin = Math.sin(v * Math.PI) * (0.25 + 0.75 * Math.sin(u * Math.PI));
        const wave = s.calm ? 0 : (
          Math.sin(t * cw.speed + u * 3.8 + v * 2.1 + side * 1.1) * cw.amp
          + Math.sin(t * cw.speed * 1.9 - u * 5.2) * cw.amp * 0.35
        );
        const disp = (wave + shudder * (side === 1 ? 1 : -0.8)) * pin;
        rowPts.push(toWorld(lx + nx * disp, ly, lz + nz * disp));
      }
      grid.push(rowPts);
    }

    for (let r = 0; r < rows; r++) {
      const vMid = (r + 0.5) / rows;
      for (let c = 0; c < cols; c++) {
        const p00 = grid[r][c], p10 = grid[r][c + 1], p01 = grid[r + 1][c], p11 = grid[r + 1][c + 1];
        // Blend base canvas with warm top highlight, hearth glow on the fire-facing slope, and snow cap near the ridge.
        const topLift = 1 + vMid * 0.14;
        const warm = facesFire ? fireWarmth * (1 - vMid * 0.4) * 0.28 : 0;
        const snowK = slopeSnow > 0.08 ? clamp((slopeSnow - 0.15 + vMid * 0.55) * 1.15, 0, 0.92) : 0;
        let cr = Math.min(255, br * topLift * charK + warm * 95);
        let cg = Math.min(255, bg * topLift * charK + warm * 42);
        let cb = Math.min(255, bb * topLift * charK);
        if (snowK > 0) {
          cr = cr * (1 - snowK) + 236 * snowK;
          cg = cg * (1 - snowK) + 243 * snowK;
          cb = cb * (1 - snowK) + 252 * snowK;
        }
        const rr = Math.round(cr), gg = Math.round(cg), bbc = Math.round(cb);
        if (side === -1) {
          fb.drawTri(cam, p00[0], p00[1], p00[2], p10[0], p10[1], p10[2], p11[0], p11[1], p11[2], rr, gg, bbc, true);
          fb.drawTri(cam, p00[0], p00[1], p00[2], p11[0], p11[1], p11[2], p01[0], p01[1], p01[2], rr, gg, bbc, true);
        } else {
          fb.drawTri(cam, p00[0], p00[1], p00[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], rr, gg, bbc, true);
          fb.drawTri(cam, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], rr, gg, bbc, true);
        }
      }
    }
  }

  // Back gable & dark interior doorway.
  const fl = toWorld(-w, -d, 0), fr = toWorld(w, -d, 0);
  const bl = toWorld(-w, d, 0), brP = toWorld(w, d, 0);
  const tf = toWorld(0, -d + 1, h), tb = toWorld(0, d - 1, h);
  const trR = Math.round(122 * charK), trG = Math.round(78 * charK), trB = Math.round(40 * charK);
  fb.drawTri(cam, bl[0], bl[1], bl[2], brP[0], brP[1], brP[2], tb[0], tb[1], tb[2], trR, trG, trB, true);
  fb.drawTri(cam, fl[0], fl[1], fl[2], fr[0], fr[1], fr[2], tf[0], tf[1], tf[2], 38, 26, 18, true);

  // Two fluttering front door flaps that swing with the wind and puff when the hero walks past.
  const heroNearDoor = Math.hypot(s.hero.x - fl[0], s.hero.y - fl[1]) < 32 || Math.hypot(s.hero.x - fr[0], s.hero.y - fr[1]) < 32;
  for (const side of [-1, 1] as const) {
    const flapWave = s.calm ? 0 : Math.sin(t * (cw.speed * 1.4 + 0.08) + side * 1.4) * (0.9 + cw.amp * 1.4) + (heroNearDoor ? 1.8 : 0);
    const outer = toWorld(side * w, -d, 0);
    const inner = toWorld(side * (w * 0.42 + flapWave * 0.65), -d - 1.2 - Math.abs(flapWave) * 0.7, 0.5);
    const fR = Math.round(br * 0.86 * charK), fG = Math.round(bg * 0.86 * charK), fB = Math.round(bb * 0.86 * charK);
    fb.drawTri(cam, outer[0], outer[1], outer[2], inner[0], inner[1], inner[2], tf[0], tf[1], tf[2], fR, fG, fB, true);
  }

  // Wooden ridge pole sticking out front.
  const [px, py, pz] = toWorld(0, -d - 1.2, h - 1.2);
  fb.drawBox(cam, px - 1.1, py - 1.1, pz, px + 1.1, py + 1.1, pz + 2.6, trR, trG, trB, true);
}

export function drawFirePit(f: CampFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  if ((s.fire.x - cx) ** 2 + (s.fire.y - cy) ** 2 <= propR2) {
    const pit = s.fire.lit ? f.pitLit : f.pitUnlit;
    const pitZ = f.pitBaseZ(s.fire.x, s.fire.y);
    const sinceStart = s.t - f.runStartT;
    if (f.runStartT >= 0 && !s.calm && sinceStart < 60) {
      // The camp's stones drop into place as the run begins.
      f.pitPieces ??= { lit: splitMesh(f.pitLit, 4, 3), unlit: splitMesh(f.pitUnlit, 4, 3) };
      const pieces = s.fire.lit ? f.pitPieces.lit : f.pitPieces.unlit;
      if (sinceStart < assemblyTicks(pieces)) drawAssembly(fb, cam, pieces, sinceStart, s.fire.x, s.fire.y, pitZ, 0);
      else fb.drawMesh(cam, pit, s.fire.x, s.fire.y, pitZ, 0, 1, 1);
    } else {
      fb.drawMesh(cam, pit, s.fire.x, s.fire.y, pitZ, 0, 1, 1);
    }

    if (s.fire.lit && s.fire.fuel > 0) {
      // The flame itself is a screen-space billboard (drawn after the blit);
      // orbiting Ember Wisps stay in 3D.
      for (let w = 0; w < s.upgrades.wisp; w++) {
        const a = s.t * 0.06 + (w * Math.PI * 2) / s.upgrades.wisp;
        const wx = s.fire.x + Math.cos(a) * 26;
        const wy = s.fire.y + Math.sin(a) * 26;
        const wz = 12 + Math.sin(s.t * 0.15 + w) * 3;
        const rig = fb.lights;
        fb.setLights(null);
        fb.glowPaint = 140;
        fb.drawBox(cam, wx - 2.5, wy - 2.5, wz - 2.5, wx + 2.5, wy + 2.5, wz + 2.5, 46, 230, 200);
        fb.glowPaint = 230;
        fb.drawBox(cam, wx - 1.2, wy - 1.2, wz - 1.2, wx + 1.2, wy + 1.2, wz + 1.2, 200, 255, 245);
        fb.glowPaint = 0;
        fb.setLights(rig);
      }
    }
  }
}

/**
 * The storm windbreak: a curved fence of stakes with branches woven between
 * them, wrapped round the windward side of the fire. It shudders when a gust
 * or a brute hits it, and loses stakes from its ends as it takes damage.
 */
export function drawWindbreak(f: CampFrame): void {
  const wb = f.sim.windbreak;
  if (!wb || (wb.x - f.cx) ** 2 + (wb.y - f.cy) ** 2 > f.propR2) return;
  const { cam, fb } = f;
  const sway = wb.hurt > 0 && !f.sim.calm ? Math.sin(f.sim.t * 1.7) * wb.hurt * 0.08 : 0;
  // The arc's centre is the fire; it spans 150° facing the wind.
  const ox = wb.x - WINDWARD_X * WINDBREAK_OFFSET, oy = wb.y;
  const r = WINDBREAK_OFFSET, arc = (150 * Math.PI) / 180;
  const stakes = 9;
  const standing = Math.max(3, Math.ceil(stakes * wb.hp / wb.maxHp));
  const lost = Math.floor((stakes - standing) / 2);
  const at = (u: number) => {
    const a = (u - 0.5) * arc;
    return { x: ox + WINDWARD_X * Math.cos(a) * r, y: oy + Math.sin(a) * r, lx: -WINDWARD_X * Math.cos(a), ly: -Math.sin(a) };
  };
  for (let i = lost; i < stakes - lost; i++) {
    const p = at(i / (stakes - 1));
    const z = f.heightAt(p.x, p.y);
    const h = 20 + ((i * 5) % 5);
    // Each stake leans in over the fire, more while it shudders.
    const lean = 3 + sway;
    fb.drawBox(cam, p.x - 1.5, p.y - 1.5, z, p.x + 1.5, p.y + 1.5, z + h * 0.55, 150, 104, 60);
    const tx = p.x + p.lx * lean, ty = p.y + p.ly * lean;
    fb.drawBox(cam, tx - 1.3, ty - 1.3, z + h * 0.55, tx + 1.3, ty + 1.3, z + h, 170, 120, 70);
  }
  // Branches woven between the stakes that stand, laid in short pieces along the arc.
  const u0 = lost / (stakes - 1), u1 = 1 - u0;
  const pieces = Math.ceil((u1 - u0) * 22);
  for (let k = 0; k <= pieces; k++) {
    const p = at(u0 + ((u1 - u0) * k) / pieces);
    const z = f.heightAt(p.x, p.y);
    for (const [dz, cr, cg, cb] of [[2, 112, 132, 64], [7, 96, 120, 56], [12, 124, 142, 70]] as const) {
      const lean = (dz / 22) * (3 + sway);
      const x = p.x + p.lx * lean, y = p.y + p.ly * lean;
      fb.drawBox(cam, x - 1.4, y - 1.4, z + dz, x + 1.4, y + 1.4, z + dz + 3.4, cr, cg, cb);
    }
  }
}

/** Portable Camp Torches planted along forest trails (flames are screen-space billboards) Slice 23: a new torch drops together piece by piece; a spent one crumbles. */
export function drawTorches(f: CampFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  f.torchPieces ??= splitMesh(f.torchMesh, 2, 3);
  const rise = assemblyTicks(f.torchPieces), fall = assemblyTicks(f.torchPieces, true);
  const liveTorch = f.liveTorch;
  liveTorch.clear();
  for (const tc of s.torches) {
    liveTorch.add(tc.id);
    if (!f.torchBorn.has(tc.id)) f.torchBorn.set(tc.id, s.state === "play" ? s.t : -1e9);
    if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
    const age = s.t - f.torchBorn.get(tc.id)!;
    if (age < rise && !s.calm) drawAssembly(fb, cam, f.torchPieces, age, tc.x, tc.y, tc.z, 0);
    else fb.drawMesh(cam, f.torchMesh, tc.x, tc.y, tc.z, 0, 1, 1);
  }
  for (const [id] of f.torchBorn) {
    if (liveTorch.has(id)) continue;
    const tc = f.torchAt.get(id);
    if (tc && !s.calm && s.state === "play") f.crumbles.push({ ...tc, t0: s.t });
    f.torchBorn.delete(id);
  }
  f.torchAt.clear();
  for (const tc of s.torches) f.torchAt.set(tc.id, { x: tc.x, y: tc.y, z: tc.z });
  f.crumbles = f.crumbles.filter((c) => s.t - c.t0 < fall);
  for (const c of f.crumbles) drawAssembly(fb, cam, f.torchPieces, s.t - c.t0, c.x, c.y, c.z, 0, 1, true);
}

/** Cottage colours by variant: plaster, timber, roof. Sizes live with the village (`COTTAGE_SIZES`). */
const COTTAGE_PAINT = [
  { wall: [214, 196, 158], timber: [96, 66, 42], roof: [150, 74, 52] },
  { wall: [196, 184, 164], timber: [84, 62, 46], roof: [104, 88, 76] },
  { wall: [222, 204, 170], timber: [110, 76, 46], roof: [132, 96, 58] },
] as const;

/**
 * The village through the run: half-timbered cottages on stone footings with
 * lit windows (Act I), charred walls, glowing beams and ember patches (Act II),
 * then low cold remnants with grass back between them (Act III on). The
 * square, lanes and road are dirt path in the ground bake. Cottages are drawn
 * square to the world; only the fallen beams turn with their yaw.
 */
export function drawVillage(f: CampFrame): void {
  const s = f.sim, v = s.village;
  if (!v) return;
  if ((v.x - f.cx) ** 2 + (v.y - f.cy) ** 2 > (Math.sqrt(f.propR2) + 80) ** 2) return;
  const { cam, fb } = f;
  const stage = s.villageStage;
  const t = s.t;
  drawVillageDressing(f, stage);
  if (stage === "burning") {
    drawVillagePyre(f, v.x, v.y, s.cutaway?.kind === "village" ? "blazing" : "smoldering");
  } else if (stage === "remnants") {
    drawVillagePyre(f, v.x, v.y, "remnants");
  }
  // Act III on: a charred sign on the square, an ember still glowing in it until it has been read.
  if (stage === "remnants") {
    const sg = ruinSign(v), gz = f.heightAt(sg.x, sg.y);
    fb.drawBox(cam, sg.x - 0.8, sg.y - 0.8, gz, sg.x + 0.8, sg.y + 0.8, gz + 12, 46, 38, 34);
    fb.drawBox(cam, sg.x - 5, sg.y - 0.6, gz + 7, sg.x + 5, sg.y + 0.6, gz + 12.5, 70, 58, 50);
    fb.drawBox(cam, sg.x + 2.6, sg.y - 0.7, gz + 11, sg.x + 5, sg.y + 0.7, gz + 12.6, 24, 20, 18);
    if (!v.noteRead) {
      const glow = 0.6 + 0.4 * Math.sin(t * 0.09);
      fb.drawBox(cam, sg.x - 1.2, sg.y - 0.8, gz + 9, sg.x + 0.2, sg.y + 0.8, gz + 10.2, 255, 140, 60, false, glow);
    }
  }
  for (const c of v.cottages) {
    if ((c.x - f.cx) ** 2 + (c.y - f.cy) ** 2 > f.propR2 + 900) continue;
    const sz = cottageSize(c), paint = COTTAGE_PAINT[c.variant % COTTAGE_PAINT.length];
    const door = doorOf(c, v);
    const z = c.z;
    const x0 = c.x - sz.hx, x1 = c.x + sz.hx, y0 = c.y - sz.hy, y1 = c.y + sz.hy;
    /** A box set into the wall with outward normal (nx, ny), `along` from its middle. */
    const onWall = (nx: number, ny: number, along: number, w: number, za: number, zb: number, rgb: readonly number[], emit = 0) => {
      const wx = nx ? c.x + nx * sz.hx : c.x + along, wy = ny ? c.y + ny * sz.hy : c.y + along;
      const hx = nx ? 0.7 : w / 2, hy = ny ? 0.7 : w / 2;
      fb.drawBox(cam, wx - hx, wy - hy, za, wx + hx, wy + hy, zb, rgb[0], rgb[1], rgb[2], false, emit);
    };
    // The stone footing outlasts everything.
    const stoneShade = stage === "standing" ? 128 : stage === "burning" ? 70 : 112;
    fb.drawBox(cam, x0 - 1, y0 - 1, z - 1, x1 + 1, y1 + 1, z + 2, stoneShade, stoneShade - 6, stoneShade - 14);
    if (stage === "standing") {
      const [wr, wg, wb] = paint.wall, [rr, rg, rb] = paint.roof, [tr, tg, tb] = paint.timber;
      fb.drawBox(cam, x0, y0, z + 2, x1, y1, z + sz.h, wr, wg, wb);
      // Timber frame: corner posts and a beam under the eaves.
      for (const [px, py] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as const) {
        fb.drawBox(cam, px - 1, py - 1, z + 2, px + 1, py + 1, z + sz.h, tr, tg, tb);
      }
      fb.drawBox(cam, x0 - 0.4, y0 - 0.4, z + sz.h - 1.6, x1 + 0.4, y1 + 0.4, z + sz.h, tr, tg, tb);
      // A pitched roof along the long side, overhanging the walls.
      const alongX = sz.hx >= sz.hy;
      const steps = 6, half = (alongX ? sz.hy : sz.hx) + 2;
      for (let k = 0; k < steps; k++) {
        const inset = (k / steps) * half;
        const kz = z + sz.h + k * 2.2;
        const shade = k * 5;
        if (alongX) fb.drawBox(cam, x0 - 2, c.y - half + inset, kz, x1 + 2, c.y + half - inset, kz + 2.2, rr - shade, rg - shade, rb - shade);
        else fb.drawBox(cam, c.x - half + inset, y0 - 2, kz, c.x + half - inset, y1 + 2, kz + 2.2, rr - shade, rg - shade, rb - shade);
      }
      // The door faces the square, with a warm window either side; more windows round the sides.
      onWall(door.nx, door.ny, 0, 4, z + 2, z + 11, [84, 56, 36]);
      const glow = 0.75 + 0.1 * Math.sin(t * 0.05 + c.id);
      const doorSpan = door.nx ? sz.hy : sz.hx;
      for (const side of [-1, 1]) onWall(door.nx, door.ny, side * doorSpan * 0.55, 3.5, z + 6, z + 10, [255, 206, 120], glow);
      onWall(-door.nx, -door.ny, 0, 3.5, z + 6, z + 10, [255, 206, 120], glow);
      onWall(door.ny, door.nx, 0, 3.5, z + 6, z + 10, [255, 196, 110], glow);
      // A lantern on a post beside the door, lit from dusk.
      {
        const nightK = clamp((0.6 - s.daylight) / 0.4, 0, 1);
        const span = door.nx ? sz.hy : sz.hx, out = (door.nx ? sz.hx : sz.hy) + 4, side = (c.id & 1) ? 1 : -1;
        const px = door.nx ? c.x + door.nx * out : c.x + side * span * 0.85;
        const py = door.ny ? c.y + door.ny * out : c.y + side * span * 0.85;
        const pz = f.heightAt(px, py);
        fb.drawBox(cam, px - 0.7, py - 0.7, pz, px + 0.7, py + 0.7, pz + 13, 74, 52, 34);
        const lx = px - door.nx * 2.2, ly = py - door.ny * 2.2;
        fb.drawBox(cam, px - 0.4 - Math.abs(door.nx) * 1.8, py - 0.4 - Math.abs(door.ny) * 1.8, pz + 12.4, px + 0.4 + Math.abs(door.nx) * 0.2, py + 0.4 + Math.abs(door.ny) * 0.2, pz + 13.2, 74, 52, 34);
        const flick = 0.85 + 0.15 * Math.sin(t * 0.21 + c.id * 3) * Math.sin(t * 0.07 + c.id);
        fb.drawBox(cam, lx - 1.2, ly - 1.2, pz + 9, lx + 1.2, ly + 1.2, pz + 12, 255, 200, 112, false, (0.15 + 0.85 * nightK) * flick);
        fb.drawBox(cam, lx - 1.5, ly - 1.5, pz + 12, lx + 1.5, ly + 1.5, pz + 12.6, 40, 36, 34);
      }
      // A chimney through the roof at one end (its smoke is the sim's).
      const ch = chimneyOf(c);
      fb.drawBox(cam, ch.x - 1.8, ch.y - 1.8, z + sz.h, ch.x + 1.8, ch.y + 1.8, ch.z, 132, 116, 104);
      continue;
    }
    const burning = stage === "burning";
    // The walls that are left: posts at the corners and broken runs of wall between, lower once cold.
    const stub = burning ? 1 : 0.5;
    const [wr, wg, wb] = burning ? [58, 46, 40] : [104, 98, 90];
    [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].forEach(([px, py], i) => {
      const h = (7 + ((i * 7 + c.variant * 3) % 7)) * stub;
      fb.drawBox(cam, px - 1.3, py - 1.3, z + 2, px + 1.3, py + 1.3, z + 2 + h, wr, wg, wb);
    });
    for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const span = nx ? sz.hy : sz.hx;
      for (let k = -2; k <= 2; k++) {
        // A gap where the door was, and here and there where the wall fell.
        if ((nx === door.nx && ny === door.ny && k === 0) || (k * 3 + c.id + nx * 5 + ny * 7) % 4 === 0) continue;
        const h = (2 + ((k + 7 + c.variant) * 5 % 5)) * stub;
        onWall(nx, ny, (k / 2.5) * span, (span / 2.5) * 0.9, z + 2, z + 2 + h, [wr + 8, wg + 6, wb + 4]);
      }
    }
    // Ember patches: flat, flickering glow on the ground beside the beams.
    if (burning) {
      const e = c.embers;
      for (let k = 0; k < 9; k++) {
        const a = k * 2.399 + c.id, r = e.r * (0.25 + ((k * 37) % 10) / 14);
        const ex = e.x + Math.cos(a) * r, ey = e.y + Math.sin(a) * r;
        const glow = 0.45 + 0.35 * Math.sin(t * 0.13 + k * 1.7);
        fb.drawBox(cam, ex - 1.4, ey - 1.4, f.heightAt(ex, ey), ex + 1.4, ey + 1.4, f.heightAt(ex, ey) + 0.7, 255, 120 + k * 6, 40, false, glow);
      }
    } else {
      // Grass back between the stones.
      for (let k = 0; k < 6; k++) {
        const a = k * 2.399 + c.id, r = 5 + ((k * 29) % 11);
        const gx = c.x + Math.cos(a) * r, gy = c.y + Math.sin(a) * r;
        const gz = f.heightAt(gx, gy);
        fb.drawBox(cam, gx - 0.8, gy - 0.8, gz, gx + 0.8, gy + 0.8, gz + 2.5 + (k % 3), 96, 150, 70);
      }
    }
    for (const b of c.beams) {
      if (b.hp <= 0) continue;
      const jig = b.shake > 0 ? Math.sin(b.shake * 2.4) * 0.6 : 0;
      const dx = Math.cos(b.yaw), dy = Math.sin(b.yaw);
      const glow = burning ? 0.35 + 0.25 * Math.sin(t * 0.09 + b.id) : 0;
      const [br, bg, bb] = burning ? [44, 32, 26] : [92, 74, 58];
      for (let k = -4; k <= 4; k++) {
        const px = b.x + dx * k * 2.4 + jig, py = b.y + dy * k * 2.4;
        const pz = b.z + 2 + (k + 4) * 0.35;
        fb.drawBox(cam, px - 1.6, py - 1.6, pz, px + 1.6, py + 1.6, pz + 2.8, br, bg, bb);
        // A glowing seam along the top while it smoulders.
        if (burning && (k + b.id) % 2 === 0) fb.drawBox(cam, px - 0.7, py - 0.7, pz + 2.8, px + 0.7, py + 0.7, pz + 3.3, 255, 130, 50, false, glow);
      }
    }
  }
}

/** The village square's timber pyre: blazing in the Act II cutaway, smoldering through Act II, and charred remnants after. */
function drawVillagePyre(f: CampFrame, x: number, y: number, mode: "blazing" | "smoldering" | "remnants"): void {
  const { cam, fb } = f;
  const z = f.heightAt(x, y);
  const t = f.sim.t;
  if (mode === "blazing") {
    fb.drawBox(cam, x - 1, y - 1, z, x + 1, y + 1, z + 49, 65, 43, 30);
    fb.drawBox(cam, x - 1.7, y - 1.3, z + 46, x + 1.7, y + 1.3, z + 51, 45, 33, 27);
    for (let i = 0; i < 6; i++) {
      const length = 13 - i * 1.6, spread = 8 - i * 1.1, h = z + i * 2.85;
      const width = 1.65 - i * 0.09;
      for (const side of [-1, 1]) {
        const offset = side * spread;
        if (i % 2 === 0) {
          fb.drawBox(cam, x - length, y + offset - width, h, x + length, y + offset + width, h + 2.8, 82 + i * 4, 48 + i * 3, 28);
          fb.drawBox(cam, x + length - 0.3, y + offset - width + 0.2, h + 0.2, x + length + 0.1, y + offset + width - 0.2, h + 2.6, 142, 85, 44);
        } else {
          fb.drawBox(cam, x + offset - width, y - length, h, x + offset + width, y + length, h + 2.8, 93 + i * 4, 54 + i * 3, 29);
          fb.drawBox(cam, x + offset - width + 0.2, y - length - 0.1, h + 0.2, x + offset + width - 0.2, y - length + 0.3, h + 2.6, 147, 87, 44);
        }
      }
    }
    return;
  }

  // Charred ash bed under the pyre.
  const ashR = mode === "smoldering" ? 11 : 9.5;
  fb.drawBox(cam, x - ashR, y - ashR, z - 0.2, x + ashR, y + ashR, z + 0.7, 34, 30, 28);
  // Blackened, broken center stake — taller while smoldering, stump once cold.
  const stakeH = mode === "smoldering" ? 31 : 18;
  fb.drawBox(cam, x - 1, y - 1, z, x + 1, y + 1, z + stakeH, 42, 32, 26);
  fb.drawBox(cam, x - 0.7, y - 0.9, z + stakeH - 2, x + 1.1, y + 0.6, z + stakeH + 2.5, 30, 24, 21);

  // Collapsed charred timber tiers: 4 while smoldering in Act II, 2 as cold bandit remnants from Act III on.
  const layers = mode === "smoldering" ? 4 : 2;
  const [cr, cg, cb] = mode === "smoldering" ? [46, 34, 28] : [64, 56, 50];
  for (let i = 0; i < layers; i++) {
    const length = (mode === "smoldering" ? 11.5 : 9.5) - i * 1.7;
    const spread = (mode === "smoldering" ? 7.2 : 6.0) - i * 1.1;
    const h = z + 0.4 + i * 2.4;
    const width = 1.5 - i * 0.1;
    for (const side of [-1, 1]) {
      const offset = side * spread;
      if (i % 2 === 0) {
        fb.drawBox(cam, x - length, y + offset - width, h, x + length, y + offset + width, h + 2.3, cr + i * 2, cg + i * 2, cb + i * 2);
      } else {
        fb.drawBox(cam, x + offset - width, y - length, h, x + offset + width, y + length, h + 2.3, cr + 4 + i * 2, cg + 3 + i * 2, cb + 2 + i * 2);
      }
    }
  }

  // Flickering ember core while smoldering in Act II.
  if (mode === "smoldering") {
    for (let k = 0; k < 7; k++) {
      const a = k * 2.399, r = 1.8 + (k % 4) * 1.7;
      const ex = x + Math.cos(a) * r, ey = y + Math.sin(a) * r;
      const glow = 0.5 + 0.35 * Math.sin(t * 0.14 + k * 1.9);
      fb.drawBox(cam, ex - 1.3, ey - 1.3, z + 0.6, ex + 1.3, ey + 1.3, z + 1.8 + (k % 2) * 0.8, 255, 115 + k * 8, 38, false, glow);
    }
  }
}

/**
 * The village's fences, gardens, well, woodpiles, barrels and hay. Fire takes
 * the gardens, the stacked wood and most of the fence in Act II; by Act III
 * only posts, the well's stones and weeds are left.
 */
function drawVillageDressing(f: CampFrame, stage: VillageStage): void {
  const s = f.sim, d = s.villageDressing, v = s.village;
  if (!d || !v) return;
  const { cam, fb } = f;
  const near = (x: number, y: number) => (x - f.cx) ** 2 + (y - f.cy) ** 2 <= f.propR2;
  const standing = stage === "standing", burning = stage === "burning";
  // Fences: posts and two rails; charred and broken in the ruins, bare posts after.
  const [fr, fg, fbl] = standing ? [140, 98, 56] : burning ? [56, 44, 36] : [104, 96, 84];
  d.fences.forEach((fe, i) => {
    if (!near(fe.ax, fe.ay)) return;
    const byHouse = v.cottages.some(c => Math.hypot(fe.ax - c.x, fe.ay - c.y) < 34);
    if (burning && (byHouse || i % 3 === 0)) return;
    if (stage === "remnants" && (byHouse ? i % 2 === 0 : i % 4 === 0)) return;
    const za = f.heightAt(fe.ax, fe.ay), zb = f.heightAt(fe.bx, fe.by);
    const postH = standing ? 9 : burning ? 6 : 5;
    fb.drawBox(cam, fe.ax - 1.2, fe.ay - 1.2, za, fe.ax + 1.2, fe.ay + 1.2, za + postH, fr, fg, fbl);
    if (stage === "remnants") return;
    for (const h of burning ? [3.2] : [3.4, 6.8]) {
      for (let k = 0; k < 5; k++) {
        const u = (k + 0.5) / 5;
        const rx = fe.ax + (fe.bx - fe.ax) * u, ry = fe.ay + (fe.by - fe.ay) * u, rz = za + (zb - za) * u + h;
        fb.drawBox(cam, rx - 1.2, ry - 1.2, rz - 0.7, rx + 1.2, ry + 1.2, rz + 0.7, fr + 12, fg + 8, fbl + 6);
      }
    }
  });
  // Gardens: tilled rows with crops, ash, then weeds.
  for (const g of d.gardens) {
    if (!near((g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2)) continue;
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const u = (r + 0.5) / rows;
      for (let k = 0; k < 6; k++) {
        const w = (k + 0.5) / 6;
        const x = g.alongX ? g.x0 + 2 + (g.x1 - g.x0 - 4) * w : g.x0 + 2 + (g.x1 - g.x0 - 4) * u;
        const y = g.alongX ? g.y0 + 2 + (g.y1 - g.y0 - 4) * u : g.y0 + 2 + (g.y1 - g.y0 - 4) * w;
        const z = f.heightAt(x, y);
        if (standing) {
          fb.drawBox(cam, x - 1.8, y - 1.8, z, x + 1.8, y + 1.8, z + 0.8, 112, 78, 50);
          const tall = 2 + ((r * 3 + k) % 3);
          fb.drawBox(cam, x - 1, y - 1, z + 0.8, x + 1, y + 1, z + 0.8 + tall, 86 + r * 10, 152, 64);
        } else if (burning) {
          fb.drawBox(cam, x - 1.8, y - 1.8, z, x + 1.8, y + 1.8, z + 0.6, 40, 34, 30);
        } else if ((r + k) % 2 === 0) {
          fb.drawBox(cam, x - 0.9, y - 0.9, z, x + 0.9, y + 0.9, z + 2.5 + (k % 3), 100, 148, 72);
        }
      }
    }
  }
  for (const p of d.props) {
    if (!near(p.x, p.y)) continue;
    const z = f.heightAt(p.x, p.y);
    if (p.kind === "well") {
      // A ring of stones, posts and a little roof while the village stands.
      const sh = burning ? 74 : 132;
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        const x = p.x + Math.cos(a) * 4.6, y = p.y + Math.sin(a) * 4.6;
        fb.drawBox(cam, x - 1.6, y - 1.6, z, x + 1.6, y + 1.6, z + 4.5 - (k % 2) * 0.6, sh, sh - 4, sh - 10);
      }
      fb.drawBox(cam, p.x - 3.4, p.y - 3.4, z, p.x + 3.4, p.y + 3.4, z + 1, 30, 46, 64);
      if (stage === "remnants") {
        fb.drawBox(cam, p.x + 3.6, p.y - 1, z + 4, p.x + 5.4, p.y + 1, z + 4.8, 96, 140, 70);
        continue;
      }
      const [pr, pg, pb] = standing ? [120, 84, 50] : [48, 38, 32];
      fb.drawBox(cam, p.x - 5, p.y - 0.9, z, p.x - 3.4, p.y + 0.9, z + (standing ? 13 : 7), pr, pg, pb);
      fb.drawBox(cam, p.x + 3.4, p.y - 0.9, z, p.x + 5, p.y + 0.9, z + (standing ? 13 : 5), pr, pg, pb);
      if (standing) {
        fb.drawBox(cam, p.x - 5, p.y - 0.6, z + 11, p.x + 5, p.y + 0.6, z + 12.2, pr, pg, pb);
        fb.drawBox(cam, p.x - 6.5, p.y - 4, z + 13, p.x + 6.5, p.y + 4, z + 14.5, 150, 74, 52);
        fb.drawBox(cam, p.x - 5, p.y - 2.5, z + 14.5, p.x + 5, p.y + 2.5, z + 16, 136, 66, 46);
        fb.drawBox(cam, p.x - 1.1, p.y - 1.1, z + 7, p.x + 1.1, p.y + 1.1, z + 9.5, 104, 80, 56);
      }
      continue;
    }
    if (p.kind === "woodpile") {
      if (!standing) continue;
      const ax = Math.cos(p.yaw), ay = Math.sin(p.yaw);
      for (let row = 0; row < 3; row++) {
        for (let k = -2 + (row ? 0 : 0); k <= 2 - row; k++) {
          const off = (k + row * 0.5) * 2.6;
          const x = p.x + ax * off, y = p.y + ay * off;
          fb.drawBox(cam, x - 1.2, y - 1.2, z + row * 2.2, x + 1.2, y + 1.2, z + row * 2.2 + 2.2, 150 - row * 8, 104 - row * 6, 60);
        }
      }
      continue;
    }
    if (p.kind === "barrel") {
      if (stage === "remnants") continue;
      for (const [ox, oy] of [[0, 0], [3, 1.5]]) {
        const x = p.x + ox, y = p.y + oy;
        const h = burning ? 2.4 : 6;
        const [br, bg, bb] = burning ? [44, 36, 30] : [128, 88, 52];
        fb.drawBox(cam, x - 1.5, y - 1.5, z, x + 1.5, y + 1.5, z + h, br, bg, bb);
        if (!burning) fb.drawBox(cam, x - 1.7, y - 1.7, z + h * 0.55, x + 1.7, y + 1.7, z + h * 0.55 + 0.8, 70, 64, 60);
      }
      continue;
    }
    if (p.kind === "hay" && standing) {
      fb.drawBox(cam, p.x - 5, p.y - 4, z, p.x + 5, p.y + 4, z + 4, 214, 182, 92);
      fb.drawBox(cam, p.x - 3.6, p.y - 2.8, z + 4, p.x + 3.6, p.y + 2.8, z + 6.5, 226, 196, 104);
    }
  }
}
