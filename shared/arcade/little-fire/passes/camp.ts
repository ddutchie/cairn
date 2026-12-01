/**
 * The camp: tent and mastery banners, the fire pit (assembling at run start,
 * with its orbiting ember wisps), the storm windbreak, and portable torches
 * with their crumble.
 */
import { assemblyTicks, drawAssembly, splitMesh } from "../../pixel/assemble";
import { rgb } from "../../pixel/terrain";
import { HERO_SPECS } from "../models";
import { WINDBREAK_OFFSET, WINDWARD_X } from "../systems/storm";
import type { FrameCtx } from "./frame";

export type CampFrame = Pick<FrameCtx,
  | "cam" | "crumbles" | "cx" | "cy" | "cz" | "fb" | "foregroundFade" | "heightAt" | "liveTorch" | "pitBaseZ"
  | "pitLit" | "pitPieces" | "pitUnlit" | "propR2" | "propRadius" | "runStartT" | "sim" | "tentMesh" | "torchAt"
  | "torchBorn" | "torchMesh" | "torchPieces">;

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
      fb.drawMesh(cam, f.tentMesh, s.tent.x, s.tent.y, tentZ, s.tent.yaw, 1, 1);

      // Class Mastery Trophy Pennants beside the tent
      let flagIdx = 0;
      for (const cls of ["range", "magic", "melee"] as const) {
        if (!s.masteredClasses.has(cls)) continue;
        const fx = s.tent.x + 20 + flagIdx * 8;
        const fy = s.tent.y + 4;
        const fz = f.heightAt(fx, fy);
        const [cr, cg, cb] = rgb(HERO_SPECS[cls].accent);
        fb.drawBox(cam, fx - 0.8, fy - 0.8, fz, fx + 0.8, fy + 0.8, fz + 22, 96, 62, 34, true);
        fb.drawBox(cam, fx + 0.8, fy - 0.5, fz + 15, fx + 8.5, fy + 0.5, fz + 21, cr, cg, cb, true);
        flagIdx++;
      }
      fb.stipple = false;
    }
  }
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
