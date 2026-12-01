/**
 * The camp: tent and mastery banners, the fire pit (assembling at run start,
 * with its orbiting ember wisps) and portable torches with their crumble.
 */
import { assemblyTicks, drawAssembly, splitMesh } from "../../pixel/assemble";
import { rgb } from "../../pixel/terrain";
import { getForestMeshes, HERO_SPECS } from "../models";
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

/** Portable Camp Torches planted along forest trails (flames are screen-space billboards) Slice 23: a new torch drops together piece by piece; a spent one crumbles. */
export function drawTorches(f: CampFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const forest = getForestMeshes();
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
