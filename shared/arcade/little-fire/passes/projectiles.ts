/**
 * Things in flight: spit, bolts, embers and the melee swing arc, then the 3D
 * particles (sparks, leaves, wisps).
 */
import { fireLightAtten } from "../../pixel/daycycle";
import { clamp } from "../../pixel/kinds";
import { rgb } from "../../pixel/terrain";
import type { Cam3D, RigPointLight } from "../../pixel/raster3d";
import type { FrameCtx } from "./frame";
import { eachFriend } from "./hero";

export type ProjectilesFrame = Pick<FrameCtx,
  | "cam" | "fb" | "sim">;

/** Projectiles (Arrows & Teal Magic Bolts + jagged arc trails) — emissive, bypass the rig */
export function drawProjectiles(f: ProjectilesFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  if (!s.cozyMode) {
    const rig = fb.lights;
    fb.setLights(null);
    for (const p of s.projectiles) {
      if (fb.sphereHidden(cam, p.x, p.y, p.z, p.cls === "magic" ? 22 : 10)) continue;
      if (p.axe) {
        // The Warden's axe, end over end: a haft and a head turning about its middle.
        const a = s.animT * 0.55 + p.id;
        const sp = Math.hypot(p.vx, p.vy) || 1;
        const fx = p.vx / sp, fy = p.vy / sp;
        const c = Math.cos(a), sn = Math.sin(a);
        const hx = fx * c * 5, hy = fy * c * 5, hz = sn * 5;
        fb.drawRibbon(cam, p.x - hx, p.y - hy, p.z - hz, p.x + hx, p.y + hy, p.z + hz, 1.3, 150, 104, 62, 90);
        fb.drawBox(cam, p.x + hx - 2.4, p.y + hy - 2.4, p.z + hz - 2.4, p.x + hx + 2.4, p.y + hy + 2.4, p.z + hz + 2.4, 226, 231, 240, false, 1);
        continue;
      }
      const cinderBolt = p.forged && p.cls === "magic";
      const [pr, pg, pb] = rgb(cinderBolt ? "#ffad58" : p.color);
      const sz = p.cls === "magic" ? 2.4 : 1.5;
      fb.glowPaint = p.cls === "magic" ? 220 : 0;
      fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, pr, pg, pb);
      if (p.cls === "range" && p.forged && !s.calm) {
        fb.drawRibbon(cam, p.x - p.vx * 2.5, p.y - p.vy * 2.5, p.z - p.vz * 2.5,
          p.x, p.y, p.z, 1.0, 206, 242, 131, 190);
      } else if (p.cls === "magic" && !s.calm) {
        const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
        const bx = -p.vx / sp, by = -p.vy / sp, bz = -p.vz / sp;
        let px = p.x, py = p.y, pz = p.z;
        for (let k = 1; k <= 3; k++) {
          const jx = Math.sin(s.t * 0.9 + k * 2.1 + p.id) * 2.4;
          const jy = Math.cos(s.t * 1.1 + k * 1.7 + p.id) * 2.4;
          const nx = p.x + bx * k * 5.5 + jx, ny = p.y + by * k * 5.5 + jy, nz = p.z + bz * k * 5.5;
          fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 1.5 * (1 - k * 0.2),
            cinderBolt ? pr : 46, cinderBolt ? pg : 230, cinderBolt ? pb : 200, 160);
          fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 0.7 * (1 - k * 0.2),
            cinderBolt ? 255 : 170, cinderBolt ? 234 : 255, cinderBolt ? 155 : 248, 230);
          px = nx; py = ny; pz = nz;
        }
      }
    }
    drawSwingArc(fb, cam, s);
    eachFriend(s, () => drawSwingArc(fb, cam, s));
    drawSkyBolts(fb, cam, s);
    fb.glowPaint = 0;
    fb.setLights(rig);
  }
}

/** Draw Hearth Keeper sky-lightning bolts and chain arcs (used on both surface and cave paths). */
export function drawSkyBolts(fb: ProjectilesFrame["fb"], cam: ProjectilesFrame["cam"], s: ProjectilesFrame["sim"]): void {
  if (s.skyBolts.length === 0) return;
  const prevLights = fb.lights;
  fb.setLights(null);
  for (const b of s.skyBolts) {
    const k = b.life / Math.max(1, b.maxLife);
    const [br, bg, bb] = rgb(b.color);
    const segs = 5;
    fb.glowPaint = Math.round(240 * k);
    let px = b.x0, py = b.y0, pz = b.z0;
    for (let i = 1; i <= segs; i++) {
      const u = i / segs;
      const jit = i < segs && !s.calm ? Math.sin(b.seed * 3.1 + i * 5.7 + s.animT * 0.9) * 4.2 : 0;
      const jitY = i < segs && !s.calm ? Math.cos(b.seed * 2.3 + i * 4.3) * 4.2 : 0;
      const nx = b.x0 + (b.x1 - b.x0) * u + jit;
      const ny = b.y0 + (b.y1 - b.y0) * u + jitY;
      const nz = b.z0 + (b.z1 - b.z0) * u;
      fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 2.2 * k, br, bg, bb, Math.round(190 * k));
      fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 0.9 * k, 255, 255, 240, Math.round(245 * k));
      px = nx; py = ny; pz = nz;
    }
  }
  fb.glowPaint = 0;
  fb.setLights(prevLights);
}

/** Peak 0..1 world-flash strength from active Hearth Keeper sky bolts (0 under Reduce Motion). */
export function skyBoltFlash(s: ProjectilesFrame["sim"]): number {
  if (s.calm || s.skyBolts.length === 0) return 0;
  let peak = 0;
  for (const b of s.skyBolts) {
    const k = b.life / Math.max(1, b.maxLife);
    if (k * k > peak) peak = k * k;
  }
  return peak;
}

/** Add transient point lights at active sky-bolt strike points so bolts illuminate nearby terrain, foes, and water. */
export function appendSkyBoltLights(s: ProjectilesFrame["sim"], pts: RigPointLight[], limit: number): void {
  if (s.skyBolts.length === 0) return;
  for (const b of s.skyBolts) {
    if (pts.length >= limit) break;
    const k = b.life / Math.max(1, b.maxLife);
    const [r, g, bCol] = rgb(b.color);
    pts.push({
      x: b.x1, y: b.y1, z: b.z1 + 10,
      r: r / 255, g: g / 255, b: bCol / 255,
      intensity: 1.6 * k * k,
      range: 135,
    });
  }
}

/** 3D Particles (cubes, embers, and smoke draw in 3D inside fb; sparks/fireflies/leaves draw after blit) */
export function drawParticles(f: ProjectilesFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  {
    const nightK = s.realm ? 1 : clamp(fireLightAtten(s.daylight).bloom / 0.58, 0, 1);
    let prevLights = fb.lights;
    let lightsOff = false;
    for (const p of s.particles) {
      const kind = p.kind ?? "box";
      if (kind === "box") {
        const hs = p.size * 0.75;
        if (fb.sphereHidden(cam, p.x, p.y, p.z, hs * 1.8)) continue;
        if (lightsOff) { fb.glowPaint = 0; fb.setLights(prevLights); lightsOff = false; }
        const [pr, pg, pb] = rgb(p.color);
        fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, pr, pg, pb, true);
      } else if (kind === "ember") {
        const age = 1 - p.life / Math.max(1, p.maxLife);
        const hs = Math.max(0.5, p.size * 0.42 * (1 - age * 0.45));
        if (fb.sphereHidden(cam, p.x, p.y, p.z, hs * 1.8)) continue;
        if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
        const [pr, pg, pb] = rgb(p.color);
        fb.glowPaint = Math.round((24 + 160 * nightK) * (1 - age * 0.5));
        fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, pr, pg, pb);
      } else if (kind === "smoke") {
        const age = 1 - p.life / Math.max(1, p.maxLife);
        const hs = 0.9 + age * 1.15;
        if (fb.sphereHidden(cam, p.x, p.y, p.z, hs * 1.8)) continue;
        if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
        let sr = 138, sg = 143, sb = 160;
        if (p.z < 50) {
          const d2Main = s.fire.lit && s.fire.fuel > 0 ? (p.x - s.fire.x) ** 2 + (p.y - s.fire.y) ** 2 : 1e9;
          let nearFire = d2Main < 130 * 130;
          if (!nearFire) {
            for (const n of s.npcs) {
              if ((p.x - n.fireX) ** 2 + (p.y - n.fireY) ** 2 < 110 * 110) { nearFire = true; break; }
            }
          }
          if (nearFire) { sr = 198; sg = 136; sb = 92; }
        }
        fb.glowPaint = 0;
        fb.stipple = true;
        fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, sr, sg, sb);
        fb.stipple = false;
      } else if (fb.gpuOnly && kind === "spark") {
        const reach = (Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vz)) * 3.2 + 2;
        if (fb.sphereHidden(cam, p.x, p.y, p.z, reach)) continue;
        if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
        const [pr, pg, pb] = rgb(p.color);
        const tx = p.x - p.vx * 3, ty = p.y - p.vy * 3, tz = p.z - p.vz * 3;
        if (Math.hypot(p.vx, p.vy, p.vz) > 0.15) {
          fb.drawRibbon(cam, tx, ty, tz, p.x, p.y, p.z, 0.75, pr, pg, pb, 220);
        } else {
          fb.glowPaint = 220;
          fb.drawBox(cam, p.x - 0.8, p.y - 0.8, p.z - 0.8, p.x + 0.8, p.y + 0.8, p.z + 0.8, pr, pg, pb);
        }
      } else if (fb.gpuOnly && kind === "firefly") {
        if (fb.sphereHidden(cam, p.x, p.y, p.z, Math.max(2, p.size * 1.5))) continue;
        const [pr, pg, pb] = rgb(p.color);
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(s.t * 0.25 + p.x * 0.11 + p.y * 0.07));
        const rad = Math.max(1.3, p.size * 0.95 * tw);
        fb.gpuBillboards.push({ x: p.x, y: p.y, z: p.z, rx: rad, ry: rad, r: pr, g: pg, b: pb, a: 0.4 + 0.6 * tw, glow: 1.0 * tw });
      } else if (fb.gpuOnly && kind === "leaf") {
        // The wildlife's leaves fall from the trees on the GPU path (see `wildlife.ts`).
        continue;
      }
    }
    if (lightsOff) {
      fb.glowPaint = 0;
      fb.setLights(prevLights);
    }
  }
}

/** The light a Warden's blade leaves along its swing. */
function drawSwingArc(fb: ProjectilesFrame["fb"], cam: Cam3D, s: ProjectilesFrame["sim"]): void {
  if (s.heroClass !== "melee" || s.hero.swingTimer <= 0 || s.calm) return;
  const k = s.hero.swingTimer / 12;
  const forged = s.hero.forgedSwing;
  const rad = forged ? 26 : 15;
  const segments = forged ? 7 : 4;
  const baseA = forged ? s.hero.yaw - 1.95 + (1 - k) * 0.8 : s.hero.yaw - 1;
  for (let i = 0; i < segments; i++) {
    const a0 = baseA + i * 0.5, a1 = a0 + 0.5;
    fb.drawRibbon(
      cam,
      s.hero.x + Math.sin(a0) * rad, s.hero.y + Math.cos(a0) * rad, s.hero.z + 10,
      s.hero.x + Math.sin(a1) * rad, s.hero.y + Math.cos(a1) * rad, s.hero.z + 10,
      (forged ? 2.4 : 1.4) * k, 255, forged ? 177 : 224, forged ? 83 : 155, Math.round(150 * k),
    );
  }
}
