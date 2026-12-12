/**
 * Wanderer camps, the rim nomad and the edge event: the other people in the
 * forest and what they leave at its edge.
 */
import { bannerMesh } from "../../pixel/lowpoly";
import { drawMovingRig, HUMANOID_SLOTS, humanoidPose, idleLayer, posePart } from "../../pixel/rig";
import { rgb } from "../../pixel/terrain";
import { METEOR_APPROACH } from "../sim";
import type { FrameCtx } from "./frame";
import { treeWind } from "./shared";

export type NpcsFrame = Pick<FrameCtx,
  | "cam" | "cx" | "cy" | "fb" | "heightAt" | "logMesh" | "pitBaseZ" | "pitLit" | "propR2" | "rigs" | "sim">;

/** Scattered Wanderer NPCs & Their Own Little Fires */
export function drawNpcs(f: NpcsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  for (const n of s.npcs) {
    if ((n.fireX - cx) ** 2 + (n.fireY - cy) ** 2 > propR2) continue;
    // NPC's little fire pit (scaled down 0.78× so it reads as a cozy traveler's fire)
    const npz = Math.max(n.fireZ, f.pitBaseZ(n.fireX, n.fireY));
    fb.drawMesh(cam, f.pitLit, n.fireX, n.fireY, npz, 0.5, 0.78, 1);
    // Its flame is a screen-space billboard (drawn after the blit).

    // Log seat + stack of firewood beside the NPC's fire scaled by remaining stackFuel
    fb.drawMesh(cam, f.logMesh, n.fireX - (n.x - n.fireX) * 0.6, n.fireY + 12, n.fireZ + 1, 0.8, 1.35, 1);
    if (n.level > 0) {
      const logs = Math.max(1, Math.ceil((n.stackFuel / Math.max(1, n.stackMax)) * 4));
      const sx = n.fireX + (n.fireX - n.x) * 0.55, sy = n.fireY - 8, sz = f.heightAt(sx, sy);
      for (let k = 0; k < logs; k++) {
        const row = k >> 1, col = k & 1;
        const ox = sx + (col - 0.5) * 3.4, oy = sy + row * 0.4, oz = sz + row * 2.2;
        fb.drawBox(cam, ox - 2.4, oy - 1.3, oz, ox + 2.4, oy + 1.3, oz + 2.0, n.stackFuel < 32 ? 124 : 158, 96, 62, true);
      }
    }

    // The Wanderer NPC (facing their fire or the hero), jointed with greeting wave nearby.
    const npcKit = f.rigs.getNpcRig(n.id, n.accent);
    const nearHero = (n.x - s.hero.x) ** 2 + (n.y - s.hero.y) ** 2 < 95 * 95;
    const npcPose = humanoidPose(npcKit.parts.length, HUMANOID_SLOTS, s.t * 0.06 + n.x, 0, -1, 0);
    if (!s.calm) idleLayer(npcPose, npcKit.slot, s.t, 1, n.x);
    if (nearHero && !s.calm) {
      posePart(npcKit, npcPose, "armL")!.pitch = -1.15 + Math.sin(s.t * 0.16 + n.x) * 0.35;
      posePart(npcKit, npcPose, "armL")!.roll = -0.35;
      posePart(npcKit, npcPose, "head")!.yaw = Math.sin(s.t * 0.09 + n.x) * 0.22;
    }
    drawMovingRig(n, fb, cam, npcKit, npcPose, n.x, n.y, n.z, -n.yaw + Math.PI, 1.1);

    // Camp banner in the wanderer's colours (slice 20), snapping in the wind.
    const bx = n.fireX - 20, by = n.fireY + 10; // back-left of the fire, clear of the name label
    if (!s.calm) {
      const sw = treeWind(s.weather, s.gustWarn) * 1.4 * (0.7 + 0.3 * Math.sin(s.t * 0.27 + n.fireX * 0.07));
      fb.swayX = sw;
      fb.swayY = sw * 0.5 * Math.sin(s.t * 0.19 + n.fireY * 0.05);
    }
    fb.drawMesh(cam, bannerMesh(n.accent), bx, by, f.heightAt(bx, by), Math.atan2(-(cam.ex - bx), cam.ey - by) + 0.45, 1.15, 1);
    fb.swayX = fb.swayY = 0;
  }
}

/** Bram the Rim Peddler (outer woods, zero firewood-stack upkeep) */
export function drawRimNomad(f: NpcsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  if (s.rimNomad && (s.rimNomad.fireX - cx) ** 2 + (s.rimNomad.fireY - cy) ** 2 <= propR2) {
    const nm = s.rimNomad;
    const npz = Math.max(nm.fireZ, f.pitBaseZ(nm.fireX, nm.fireY));
    fb.drawMesh(cam, f.pitLit, nm.fireX, nm.fireY, npz, 0.3, 0.72, 1);
    fb.drawMesh(cam, f.logMesh, nm.fireX - (nm.x - nm.fireX) * 0.6, nm.fireY + 12, nm.fireZ + 1, 0.8, 1.3, 1);
    const rigKit = f.rigs.getNpcRig("peddler", nm.accent);
    const nearHero = (nm.x - s.hero.x) ** 2 + (nm.y - s.hero.y) ** 2 < 95 * 95;
    const pose = humanoidPose(rigKit.parts.length, HUMANOID_SLOTS, s.t * 0.06 + nm.x, 0, -1, 0);
    if (!s.calm) idleLayer(pose, rigKit.slot, s.t, 1, nm.x);
    if (nearHero && !s.calm) {
      posePart(rigKit, pose, "armL")!.pitch = -1.15 + Math.sin(s.t * 0.16 + nm.x) * 0.35;
      posePart(rigKit, pose, "armL")!.roll = -0.35;
      posePart(rigKit, pose, "head")!.yaw = Math.sin(s.t * 0.09 + nm.x) * 0.22;
    }
    drawMovingRig(nm, fb, cam, rigKit, pose, nm.x, nm.y, nm.z, -nm.yaw + Math.PI, 1.12);
    const bx = nm.fireX - 20, by = nm.fireY + 10;
    if (!s.calm) {
      const sw = treeWind(s.weather, s.gustWarn) * 1.4 * (0.7 + 0.3 * Math.sin(s.t * 0.27 + nm.fireX * 0.07));
      fb.swayX = sw;
      fb.swayY = sw * 0.5 * Math.sin(s.t * 0.19 + nm.fireY * 0.05);
    }
    fb.drawMesh(cam, bannerMesh(nm.accent), bx, by, f.heightAt(bx, by), Math.atan2(-(cam.ex - bx), cam.ey - by) + 0.45, 1.18, 1);
    fb.swayX = fb.swayY = 0;
  }
}

/** Daytime map-edge anomaly (Meteor / Waystone / Heartwood / Lantern) */
export function drawEdgeEvent(f: NpcsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const fall = s.meteorFall();
  if (fall && s.edgeEvent) {
    drawFallingMeteor(fb, cam, fall, rgb(s.edgeEvent.accent));
    return;
  }
  if (s.edgeEvent && !s.edgeEvent.claimed && (s.edgeEvent.x - cx) ** 2 + (s.edgeEvent.y - cy) ** 2 <= propR2) {
    const ev = s.edgeEvent;
    const [er, eg, eb] = rgb(ev.accent);
    const bob = s.calm ? 0 : Math.sin(s.t * 0.08) * 1.8;
    fb.drawBox(cam, ev.x - 8, ev.y - 8, ev.z, ev.x + 8, ev.y + 8, ev.z + 3, 74, 78, 92, true);
    fb.drawBox(cam, ev.x - 5, ev.y - 5, ev.z + 3, ev.x + 5, ev.y + 5, ev.z + 6, 94, 98, 114, true);
    const rig = fb.lights;
    fb.setLights(null);
    fb.glowPaint = 210;
    fb.drawBox(cam, ev.x - 3.6, ev.y - 3.6, ev.z + 9 + bob, ev.x + 3.6, ev.y + 3.6, ev.z + 18 + bob, er, eg, eb, true);
    fb.drawBox(cam, ev.x - 1.8, ev.y - 1.8, ev.z + 11 + bob, ev.x + 1.8, ev.y + 1.8, ev.z + 16 + bob, 255, 248, 220, true);
    fb.glowPaint = 0;
    fb.setLights(rig);
  }
}

/**
 * The run's first meteor coming down in its cutaway: a hot rock and a trail of
 * cooling sparks back up its path, unlit so it burns against the sky.
 */
function drawFallingMeteor(fb: NpcsFrame["fb"], cam: NpcsFrame["cam"], at: { x: number; y: number; z: number; u: number }, [er, eg, eb]: readonly number[]): void {
  const rig = fb.lights;
  fb.setLights(null);
  // The trail: back along the path it came, smaller and cooler with distance.
  const { x: dx, y: dy, z: dz } = METEOR_APPROACH;
  const len = Math.hypot(dx, dy, dz);
  for (let i = 1; i <= 9; i++) {
    const back = i * 9 * (0.6 + at.u);
    const x = at.x + (dx / len) * back, y = at.y + (dy / len) * back, z = at.z + (dz / len) * back;
    const r = Math.max(0.6, 3.4 - i * 0.32);
    const k = 1 - i / 10;
    fb.glowPaint = Math.round(200 * k);
    fb.drawBox(cam, x - r, y - r, z - r, x + r, y + r, z + r, Math.round(er * k + 255 * (1 - k) * 0.3), Math.round(eg * k * 0.8), Math.round(eb * k * 0.5), true);
  }
  fb.glowPaint = 255;
  fb.drawBox(cam, at.x - 5, at.y - 5, at.z - 5, at.x + 5, at.y + 5, at.z + 5, er, eg, eb, true);
  fb.drawBox(cam, at.x - 2.6, at.y - 2.6, at.z - 2.6, at.x + 2.6, at.y + 2.6, at.z + 2.6, 255, 248, 220, true);
  fb.glowPaint = 0;
  fb.setLights(rig);
}
