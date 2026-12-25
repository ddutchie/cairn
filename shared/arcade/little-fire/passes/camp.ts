/**
 * The camp: tent and mastery banners, the fire pit (assembling at run start,
 * with its orbiting ember wisps), the storm windbreak, and portable torches
 * with their crumble.
 */
import { assemblyTicks, drawAssembly, splitMesh } from "../../pixel/assemble";
import { clamp } from "../../pixel/kinds";
import { FINISH, type Mesh3D, type Tri3D } from "../../pixel/raster3d";
import { rgb } from "../../pixel/terrain";
import { buildTentFrame, HERO_SPECS, TENT_SIZE } from "../models";
import { WINDBREAK_OFFSET, WINDWARD_X } from "../systems/storm";
import { charTint, drawMeshFlames, type MeshFlameOpts } from "./afterlife";
import { getCoalKeepsakeMesh, getFrostKeepsakeMesh, getGrateKeepsakeMesh, getStoneKeepsakeMesh } from "./realm/keepsakes";
import type { FrameCtx } from "./frame";

export type CampFrame = Pick<FrameCtx,
  | "afterlife" | "bendOut" | "cam" | "crumbles" | "cx" | "cy" | "cz" | "fb" | "foregroundFade" | "heightAt" | "liveTorch" | "pitBaseZ"
  | "pitLit" | "pitPieces" | "pitUnlit" | "propR2" | "propRadius" | "runStartT" | "sim" | "tentCloth" | "tentMesh" | "torchAt"
  | "torchBorn" | "torchMesh" | "torchPieces" | "wake">;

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

/** A waving pennant beside the tent for each class mastered. */
export function drawPennants(f: CampFrame, tentX: number, tentY: number, heightAt: (x: number, y: number) => number): void {
  const { cam, fb } = f, s = f.sim;
  // Class Mastery Trophy Pennants beside the tent — waving cloth ribbons in the wind.
  const cw = s.calm ? { amp: 0, speed: 0 } : clothWind(s.weather, s.gustWarn);
  let flagIdx = 0;
  for (const cls of ["range", "magic", "melee", "keeper"] as const) {
    if (!s.masteredClasses.has(cls)) continue;
    const fx = tentX + 20 + flagIdx * 8;
    const fy = tentY + 4;
    const fz = heightAt(fx, fy);
    const [cr, cg, cb] = rgb(HERO_SPECS[cls].accent);
    const poleH = cls === "keeper" ? 26 : 22;
    fb.drawBox(cam, fx - 0.7, fy - 0.7, fz, fx + 0.7, fy + 0.7, fz + poleH, cls === "keeper" ? 212 : 96, cls === "keeper" ? 168 : 62, cls === "keeper" ? 54 : 34, true);
    // 3-segment waving pennant cloth anchored at the mast.
    fb.finishPaint = FINISH.thin;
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
    fb.finishPaint = 0;
    flagIdx++;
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

      drawPennants(f, s.tent.x, s.tent.y, f.heightAt);
      fb.stipple = false;
    }
  }
}

const tentFrame = buildTentFrame();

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
  const localWake = (lx: number, ly: number): [number, number] => {
    if (s.calm || s.state !== "play") return [0, 0];
    const [x, y] = toWorld(lx, ly, 0);
    // The standing-hero stamp parts grass and fog, but shouldn't hold the cloth open.
    f.wake.bendAt(x, y, false, f.bendOut, true);
    const { bx, by } = f.bendOut;
    return [bx * cy + by * sy, -bx * sy + by * cy];
  };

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

  const { w, d, h } = TENT_SIZE;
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

  // The canvas lets the hearth behind it show.
  fb.finishPaint = FINISH.thin;
  // Draw left (side = -1) and right (side = +1) subdivided cloth slopes.
  for (const side of [-1, 1] as const) {
    // Normal pointing outward from this slope in local space.
    const nLen = Math.hypot(h, w);
    const nx = (side * h) / nLen;
    const nz = w / nLen;
    const facesFire = side * toFireX > 0;
    const slopeSnow = clamp(localSnow * (facesFire ? 0.55 : 1.05), 0, 1);
    // Sample near the eave, then let the pull fade along the length of the canvas.
    const [frontWake] = localWake(side * w * 0.75, -d * 0.55);
    const [backWake] = localWake(side * w * 0.75, d * 0.55);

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
        const pin = r === 0 || r === rows ? 0 : Math.sin(v * Math.PI) * (0.25 + 0.75 * Math.sin(u * Math.PI));
        const wave = s.calm ? 0 : (
          Math.sin(t * cw.speed + u * 3.8 + v * 2.1 + side * 1.1) * cw.amp
          + Math.sin(t * cw.speed * 1.9 - u * 5.2) * cw.amp * 0.35
        );
        const wakeRipple = clamp((frontWake * (1 - u) + backWake * u) * nx * 0.8, -2, 2);
        const disp = (wave + shudder * (side === 1 ? 1 : -0.8) + wakeRipple) * pin;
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
  fb.finishPaint = 0;
  fb.drawTri(cam, fl[0], fl[1], fl[2], fr[0], fr[1], fr[2], tf[0], tf[1], tf[2], 38, 26, 18, true);

  fb.finishPaint = FINISH.thin;
  // The free corners follow the local wake while each flap's outer seam stays anchored.
  for (const side of [-1, 1] as const) {
    const flapWave = s.calm ? 0 : Math.sin(t * (cw.speed * 1.4 + 0.08) + side * 1.4) * (0.9 + cw.amp * 1.4);
    const [wakeX, wakeY] = localWake(side * w * 0.48, -d - 5);
    const outer = toWorld(side * w, -d, 0);
    const inner = toWorld(
      side * (w * 0.42 + flapWave * 0.65) + clamp(wakeX * 0.9, -3, 3),
      -d - 1.2 - Math.abs(flapWave) * 0.7 + clamp(wakeY * 0.85, -2.5, 2.5),
      0.5,
    );
    const fR = Math.round(br * 0.86 * charK), fG = Math.round(bg * 0.86 * charK), fB = Math.round(bb * 0.86 * charK);
    fb.drawTri(cam, outer[0], outer[1], outer[2], inner[0], inner[1], inner[2], tf[0], tf[1], tf[2], fR, fG, fB, true);
  }

  fb.finishPaint = 0;
  fb.drawMesh(cam, tentFrame, tx, ty, tentZ, yaw, 1, charK);
}

/** The realms' lasting gifts, built into the hearth at (x, y). */
export function drawHearthGifts(f: CampFrame, x: number, y: number, pitZ: number): void {
  const { cam, fb } = f, rs = f.sim.realmSystem;
  if (rs.hearthstoneLevel) {
    for (const side of [-1, 1]) fb.drawMesh(cam, getStoneKeepsakeMesh(), x + side * 13, y, pitZ, 0, 1.12, 1);
  }
  if (rs.grateLevel) fb.drawMesh(cam, getGrateKeepsakeMesh(), x, y - 9, pitZ + 2, 0, 1.45, 1.1);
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
      // The same objects kept at the reflected hearth, now installed around the logs.
      const rs = s.realmSystem;
      const { x, y } = s.fire;
      drawHearthGifts(f, x, y, pitZ);
      if (rs.grateLevel) {
        if (s.fire.hitNotice > 44 && !s.calm) {
          for (let i = 0; i < 5; i++) {
            const u = (60 - s.fire.hitNotice + i * 3) % 16;
            const px = x + (i - 2) * (1 + u / 5), z = pitZ + 6 + u;
            fb.drawBox(cam, px, y - 10, z, px + 1, y - 9, z + 1, 255, 198, 92);
          }
        }
      }
      if (rs.rimeResinTonight) fb.drawMesh(cam, getFrostKeepsakeMesh(), x - 9, y - 7, pitZ + 2, 0.35, 0.9, 1.2, 0.35);
      if (rs.lastTrip?.day === s.day) {
        if (rs.lastTrip.gift === "coal") {
          const fall = s.calm ? 0 : Math.pow(clamp(1 - (s.t - rs.coalAt) / 30, 0, 1), 2) * 14;
          fb.drawMesh(cam, getCoalKeepsakeMesh(), x + 7, y - 6, pitZ + 3 + fall, 0, 1, 1.3, 0.5);
        }
        if (rs.lastTrip.gift === "wood" && s.hero.wood > 0) {
          for (let i = 0; i < Math.min(3, s.hero.wood); i++) {
            const wy = y - 8 + i * 3;
            fb.drawBox(cam, x + 16, wy, pitZ, x + 26, wy + 2.8, pitZ + 4, 158, 108, 74);
          }
        }
      }
      // The flame itself is a screen-space billboard (drawn after the blit);
      // orbiting Ember Wisps stay in 3D.
      for (let w = 0; w < s.upgrades.wisp; w++) {
        const a = s.t * 0.06 + (w * Math.PI * 2) / s.upgrades.wisp;
        const wx = s.fire.x + Math.cos(a) * 26;
        const wy = s.fire.y + Math.sin(a) * 26;
        const wz = 12 + Math.sin(s.t * 0.15 + w) * 3;
        const rig = fb.lights;
        if (!fb.gpuOnly) fb.setLights(null);
        fb.glowPaint = 140;
        fb.drawBox(cam, wx - 2.5, wy - 2.5, wz - 2.5, wx + 2.5, wy + 2.5, wz + 2.5, 46, 230, 200);
        fb.glowPaint = 230;
        fb.drawBox(cam, wx - 1.2, wy - 1.2, wz - 1.2, wx + 1.2, wy + 1.2, wz + 1.2, 200, 255, 245);
        fb.glowPaint = 0;
        if (!fb.gpuOnly) fb.setLights(rig);
      }
    }
  }
}

/**
 * The storm windbreak: a curved fence of stakes with branches woven between
 * them, wrapped round the windward side of the fire. It shudders when a gust
 * or a brute hits it, and loses stakes from its ends as it takes damage.
 */
const WINDBREAK_IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
const windbreakBakes = new WeakMap<object, { key: string; mesh: Mesh3D | null }>();

function pushWindbreakBox(
  out: Tri3D[],
  x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
  r: number, g: number, b: number,
): void {
  const fr = Math.round(r * 0.84), fg = Math.round(g * 0.84), fb = Math.round(b * 0.84);
  const sr = Math.round(r * 0.72), sg = Math.round(g * 0.72), sb = Math.round(b * 0.72);
  out.push(
    { ax: x0, ay: y0, az: z1, bx: x1, by: y0, bz: z1, cx: x1, cy: y1, cz: z1, r, g, b },
    { ax: x0, ay: y0, az: z1, bx: x1, by: y1, bz: z1, cx: x0, cy: y1, cz: z1, r, g, b },
    { ax: x0, ay: y0, az: z0, bx: x1, by: y0, bz: z0, cx: x1, cy: y0, cz: z1, r: fr, g: fg, b: fb },
    { ax: x0, ay: y0, az: z0, bx: x1, by: y0, bz: z1, cx: x0, cy: y0, cz: z1, r: fr, g: fg, b: fb },
    { ax: x1, ay: y1, az: z0, bx: x0, by: y1, bz: z0, cx: x0, cy: y1, cz: z1, r: fr, g: fg, b: fb },
    { ax: x1, ay: y1, az: z0, bx: x0, by: y1, bz: z1, cx: x1, cy: y1, cz: z1, r: fr, g: fg, b: fb },
    { ax: x0, ay: y1, az: z0, bx: x0, by: y0, bz: z0, cx: x0, cy: y0, cz: z1, r: sr, g: sg, b: sb },
    { ax: x0, ay: y1, az: z0, bx: x0, by: y0, bz: z1, cx: x0, cy: y1, cz: z1, r: sr, g: sg, b: sb },
    { ax: x1, ay: y0, az: z0, bx: x1, by: y1, bz: z0, cx: x1, cy: y1, cz: z1, r: sr, g: sg, b: sb },
    { ax: x1, ay: y0, az: z0, bx: x1, by: y1, bz: z1, cx: x1, cy: y0, cz: z1, r: sr, g: sg, b: sb },
  );
}

/** `dream` draws it that far from where it stands, on the dream camp's level ground. */
export function drawWindbreak(f: CampFrame, dream?: { x: number; y: number }): void {
  const wb = f.sim.windbreak;
  if (!wb || !dream && (wb.x - f.cx) ** 2 + (wb.y - f.cy) ** 2 > f.propR2) return;
  const { cam, fb } = f;
  const sway = wb.hurt > 0 && !f.sim.calm ? Math.sin(f.sim.t * 1.7) * wb.hurt * 0.08 : 0;
  // The arc's centre is the fire; it spans 150° facing the wind.
  const ox = wb.x - WINDWARD_X * WINDBREAK_OFFSET + (dream?.x ?? 0), oy = wb.y + (dream?.y ?? 0);
  const r = WINDBREAK_OFFSET, arc = (150 * Math.PI) / 180;
  const stakes = 9;
  const standing = Math.max(3, Math.ceil(stakes * wb.hp / wb.maxHp));
  const lost = Math.floor((stakes - standing) / 2);
  const at = (u: number) => {
    const a = (u - 0.5) * arc;
    return { x: ox + WINDWARD_X * Math.cos(a) * r, y: oy + Math.sin(a) * r, lx: -WINDWARD_X * Math.cos(a), ly: -Math.sin(a) };
  };
  if (fb.gpuOnly && fb.drawResidentMesh && sway === 0 && !dream) {
    const key = `${f.sim.worldVersion}:${wb.x}:${wb.y}:${standing}`;
    let hit = windbreakBakes.get(wb);
    if (!hit || hit.key !== key) {
      const tris: Tri3D[] = [];
      for (let i = lost; i < stakes - lost; i++) {
        const p = at(i / (stakes - 1));
        const z = f.heightAt(p.x, p.y);
        const h = 20 + ((i * 5) % 5);
        pushWindbreakBox(tris, p.x - 1.5, p.y - 1.5, z, p.x + 1.5, p.y + 1.5, z + h * 0.55, 150, 104, 60);
        const tx = p.x + p.lx * 3, ty = p.y + p.ly * 3;
        pushWindbreakBox(tris, tx - 1.3, ty - 1.3, z + h * 0.55, tx + 1.3, ty + 1.3, z + h, 170, 120, 70);
      }
      const u0 = lost / (stakes - 1), u1 = 1 - u0;
      const pieces = Math.ceil((u1 - u0) * 22);
      for (let k = 0; k <= pieces; k++) {
        const p = at(u0 + ((u1 - u0) * k) / pieces);
        const z = f.heightAt(p.x, p.y);
        for (const [dz, cr, cg, cb] of [[2, 112, 132, 64], [7, 96, 120, 56], [12, 124, 142, 70]] as const) {
          const lean = (dz / 22) * 3;
          const x = p.x + p.lx * lean, y = p.y + p.ly * lean;
          pushWindbreakBox(tris, x - 1.4, y - 1.4, z + dz, x + 1.4, y + 1.4, z + dz + 3.4, cr, cg, cb);
        }
      }
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        if (t.ax < x0) x0 = t.ax; if (t.bx < x0) x0 = t.bx; if (t.cx < x0) x0 = t.cx;
        if (t.ay < y0) y0 = t.ay; if (t.by < y0) y0 = t.by; if (t.cy < y0) y0 = t.cy;
        if (t.az < z0) z0 = t.az; if (t.bz < z0) z0 = t.bz; if (t.cz < z0) z0 = t.cz;
        if (t.ax > x1) x1 = t.ax; if (t.bx > x1) x1 = t.bx; if (t.cx > x1) x1 = t.cx;
        if (t.ay > y1) y1 = t.ay; if (t.by > y1) y1 = t.by; if (t.cy > y1) y1 = t.cy;
        if (t.az > z1) z1 = t.az; if (t.bz > z1) z1 = t.bz; if (t.cz > z1) z1 = t.cz;
      }
      const mesh: Mesh3D | null = tris.length ? {
        tris,
        cz: (z0 + z1) / 2,
        rad: Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2) * 0.5,
      } : null;
      hit = { key, mesh };
      windbreakBakes.set(wb, hit);
    }
    if (hit.mesh) {
      fb.recordCam = cam;
      if (fb.drawResidentMesh(hit.mesh, WINDBREAK_IDENT, 1, 0, 1, fb.lights !== null, 0, 0, 0, 0, 0, 0)) {
        return;
      }
    }
  }
  for (let i = lost; i < stakes - lost; i++) {
    const p = at(i / (stakes - 1));
    const z = dream ? 0 : f.heightAt(p.x, p.y);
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
    const z = dream ? 0 : f.heightAt(p.x, p.y);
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


export { drawVillage } from "./village";
