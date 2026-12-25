/**
 * Effects over the world: voxel flames, grounding shadows, boss slam rings,
 * ground fog and weather, then the CPU path's particle and water glints.
 */
import { fireLightAtten, rigSun } from "../../pixel/daycycle";
import { castGroundShadow } from "../../pixel/decals";
import type { AcousticSpace } from "../../pixel/acoustics";
import { arcadeFx } from "../../pixel/fx-settings";
import { clamp } from "../../pixel/kinds";
import type { Cam3D } from "../../pixel/raster3d";
import { hash2 } from "../../pixel/terrain";
import { drawVoxelFlame } from "../../pixel/voxels";
import { altitudeOf, FOES, type FoeTellPaint } from "../foes";
import { STRIKE_REACH } from "../foes";
import { CYCLE_FRAMES, FIRE_MAX, SPIT_SPLASH, type TerrainZone } from "../sim";
import { FROST_R } from "../skills";
import { isGusty } from "../weather";
import type { FrameCtx } from "./frame";
import { PROP_RADIUS } from "./shared";

export type FxFrame = Pick<FrameCtx,
  | "cam" | "circle" | "clearings" | "cozyBlend" | "cx" | "cy" | "decals" | "detailFocus" | "fb" | "fireflies"
  | "fog" | "heightFn" | "lastWakeSteps" | "line" | "pitBaseZ" | "px" | "rect" | "sim" | "splatTick"
  | "toScreen2D" | "viewScale" | "weather" | "wxLights">;

/**
 * 3D voxel-block flames (shared `drawVoxelFlame`) drawn inside `fb` with
 * `glowPaint` so they depth-test against rocks/logs and bloom organically.
 */
export function drawVoxelFlames(f: FxFrame): void {
  const { cam } = f;
  const s = f.sim, fb = f.fb;
  const nightK = clamp(fireLightAtten(s.daylight).bloom / 0.58, 0, 1);
  const windX = isGusty(s.weather) ? (s.windbreak ? -2.2 : -3.6) : s.weather === "squall" ? -2.8 : s.weather === "breeze" ? -1.5 : s.weather === "snow" ? -1.2 : -0.45;
  fb.flamePaint = true;
  forFires(f, (wx, wy, _wz, size, heat, baseZ) => {
    drawVoxelFlame(fb, cam, {
      x: wx,
      y: wy,
      baseZ,
      size,
      heat,
      glowK: nightK,
      daylight: s.daylight,
      windX,
      t: s.t,
      calm: s.calm,
    });
  });
  fb.flamePaint = false;
}

/** Every visible flame (campfire, NPC fires, torches, active rim beacon) with its size, heat, and base Z. */
export function forFires(f: FxFrame, fn: (wx: number, wy: number, wz: number, size: number, heat: number, baseZ: number) => void): void {
  const s = f.sim;
  const cozy = f.cozyBlend > 0.05;
  const df = f.detailFocus();
  const cx = df.x;
  const cy = df.y;
  const fireR = (cozy ? (f.fb.gpuOnly ? 820 : 540) : (f.fb.gpuOnly ? 500 : PROP_RADIUS)) * f.viewScale;
  const propR2 = fireR * fireR;
  if (s.village && s.villageStage === "burning") {
    const v = s.village, z = f.heightFn(v.x, v.y);
    if (s.cutaway?.kind === "village") {
      fn(v.x, v.y, z + 21, 2.25, 1, z + 8);
      fn(v.x - 5, v.y + 2, z + 14, 1.15, 0.9, z + 4);
      fn(v.x + 5, v.y - 2, z + 14, 1.15, 0.88, z + 5);
      for (const c of v.cottages) {
        const h = f.heightFn(c.embers.x, c.embers.y);
        fn(c.embers.x, c.embers.y, h + 4, 0.64, 0.82, h + 1);
      }
    } else if ((v.x - cx) ** 2 + (v.y - cy) ** 2 <= propR2) {
      // After the Act II cutaway, the pyre keeps a low smoldering flame in the square.
      fn(v.x, v.y, z + 8.5, 0.72, 0.68, z + 3.2);
    }
  }
  if (s.fire.lit && s.fire.fuel > 0 && (s.fire.x - cx) ** 2 + (s.fire.y - cy) ** 2 <= propR2) {
    const pz = f.pitBaseZ(s.fire.x, s.fire.y);
    const firstEmber = s.cutaway?.kind === "dawn" && s.guardian?.defeated;
    fn(s.fire.x, s.fire.y, pz + 7.5, firstEmber ? 1.55 : 1, firstEmber ? 1 : clamp(s.fire.fuel / FIRE_MAX, 0.25, 1), pz + 2.4);
  }
  for (const n of s.npcs) {
    if ((n.fireX - cx) ** 2 + (n.fireY - cy) ** 2 > propR2) continue;
    const pz = Math.max(n.fireZ, f.pitBaseZ(n.fireX, n.fireY));
    fn(n.fireX, n.fireY, pz + 6.8, n.level > 0 && n.stackFuel < 32 ? 0.62 : 0.75, 0.8, pz + 2.0);
  }
  if (s.rimNomad && (s.rimNomad.fireX - cx) ** 2 + (s.rimNomad.fireY - cy) ** 2 <= propR2) {
    const nm = s.rimNomad;
    const pz = Math.max(nm.fireZ, f.pitBaseZ(nm.fireX, nm.fireY));
    fn(nm.fireX, nm.fireY, pz + 6.6, 0.72, 0.85, pz + 2.0);
  }
  for (const tc of s.torches) {
    if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
    fn(tc.x + 0.3, tc.y + 0.2, tc.z + 11.2, 0.44, 0.75, tc.z + 10.0);
  }
  if (s.edgeEvent && !s.edgeEvent.claimed && (s.edgeEvent.x - cx) ** 2 + (s.edgeEvent.y - cy) ** 2 <= propR2) {
    const ev = s.edgeEvent;
    fn(ev.x, ev.y, ev.z + 20, 0.48, 0.9, ev.z + 16);
  }
}

/**
 * Grounding shadows for everything that stands on the terrain, draped over
 * the ground itself so slopes and trunks occlude correctly. Dithered via
 * the stipple flag for softness. Offset down-sun by day, pushed radially
 * away from the nearest lit fire at night.
 */
export function drawBlobShadows(f: FxFrame): void {
  const { cam } = f;
  const s = f.sim;
  const day = s.daylight;
  const fires = [{ x: s.fire.x, y: s.fire.y, r: s.fireLightRadius, on: s.fire.lit && s.fire.fuel > 0 }];
  for (const n of s.npcs) fires.push({ x: n.fireX, y: n.fireY, r: n.fireRadius, on: true });
  if (s.rimNomad) fires.push({ x: s.rimNomad.fireX, y: s.rimNomad.fireY, r: s.rimNomad.fireRadius, on: true });
  const df = f.detailFocus();
  const cx = df.x;
  const cy = df.y;
  // Shadows stretch as the sun drops and swing around it: short at noon,
  // long toward dawn/dusk, following the orbital sun (or moon at night).
  const sun = rigSun(day, s.cycleTick / CYCLE_FRAMES);
  const stretch = 1 + (1 - clamp(sun.elev, 0, 1)) * 2.5;
  const hl = Math.hypot(sun.dirX, sun.dirY) || 1;
  const shX = (-sun.dirX / hl) * 4 * stretch, shY = (-sun.dirY / hl) * 4 * stretch;
  const splatRes = f.splatTick.tick(s.t, s.worldVersion);
  if (splatRes.reset) f.decals.clear();
  else if (splatRes.steps > 0) f.decals.step(splatRes.steps);
  f.decals.draw(f.fb, cam, f.heightFn, cx, cy, (f.fb.gpuOnly ? 460 : PROP_RADIUS) * f.viewScale);
  // Shadow fans are dark paint: bypass the rig so they never get lit.
  const rig = f.fb.lights;
  // Real shadow maps (sun by day, moon by night, campfire atlas) replace
  // the painted fans whenever the GPU ran them last frame; the CPU path
  // and pre-first-frame keep blobs as the only grounding.
  if (f.fb.gpuOnly && f.fb.shadowActive) return;
  f.fb.prof?.begin("blob-shadows");
  f.fb.setLights(null);
  const fireShadowK = fireLightAtten(day).shadow;
  const cast = (wx: number, wy: number, rad: number) => {
    castGroundShadow(f.fb, cam, wx, wy, rad, f.heightFn, shX, shY, { fires, fireShadowK });
  };
  const propR2 = (PROP_RADIUS * f.viewScale) ** 2;
  cast(s.fire.x, s.fire.y, 10);
  cast(s.tent.x, s.tent.y, 14);
  for (const n of s.npcs) {
    if ((n.x - cx) ** 2 + (n.y - cy) ** 2 > propR2) continue;
    cast(n.x, n.y, 6);
  }
  if (s.rimNomad && (s.rimNomad.x - cx) ** 2 + (s.rimNomad.y - cy) ** 2 <= propR2) {
    cast(s.rimNomad.x, s.rimNomad.y, 6);
  }
  if (!s.cozyMode) for (const e of s.enemies) {
    if (e.hp <= 0 || (e.x - cx) * (e.x - cx) + (e.y - cy) * (e.y - cy) > propR2) continue;
    const rad = FOES[e.kind].shadowRadius?.(e, e.brain as never) ?? 6;
    cast(e.x, e.y, rad);
  }
  for (const p of s.penguins) {
    if ((p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) > propR2 || s.isWater(p.x, p.y)) continue;
    cast(p.x, p.y, 4);
  }
  for (const { body } of s.players) cast(body.x, body.y, 7);
  for (const tc of s.torches) {
    if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
    cast(tc.x, tc.y, 3);
  }
  for (const tr of s.trees) {
    if (tr.respawnTimer > 0 || (tr.x - cx) * (tr.x - cx) + (tr.y - cy) * (tr.y - cy) > propR2) continue;
    cast(tr.x, tr.y, 5);
  }
  for (const r of s.rocks) {
    if ((r.x - cx) * (r.x - cx) + (r.y - cy) * (r.y - cy) > propR2) continue;
    cast(r.x, r.y, 3 + r.scale * 2);
  }
  f.fb.setLights(rig);
  f.fb.prof?.end("blob-shadows");
}

/** Draw ground-draped slam windup telegraph rings and impact shockwaves inside `fb`. */
export function drawSlamRings(f: FxFrame, cam: Cam3D): void {
  const s = f.sim;
  if (s.cozyMode) return;
  const fb = f.fb;
  const hasWindup = s.enemies.some((e) => e.hp > 0 && (!!FOES[e.kind].braced?.(e.brain as never) || !!e.windup || !!FOES[e.kind].telling?.(e.brain as never) ||
    !!e.warded || !!FOES[e.kind].flies));
  // Class skills that show on the ground: the frost ward, the hearth shield, rope pins.
  const frostWard = s.heroClass === "magic" && s.state === "play" && s.hasSkill("frost-ward") &&
    s.enemies.some(e => e.hp > 0 && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < FROST_R * 2);
  const hearthShield = s.hearthShieldUp && s.enemies.some(e => e.hp > 0);
  const pinned = s.enemies.some(e => e.hp > 0 && e.pinned);
  if (!hasWindup && !frostWard && !hearthShield && !pinned && s.shockwaves.length === 0 && s.foeShots.length === 0) return;

  const rig = fb.lights;
  fb.setLights(null);
  fb.glowPaint = 185;
  fb.stipple = true;

  const ringHeight = s.cave || s.realm ? (x: number, y: number) => s.surfaceZ(x, y) : f.heightFn;
  const drawGroundRing = (wx: number, wy: number, rIn: number, rOut: number, rCol: number, gCol: number, bCol: number, segs = 18) => {
    if (rOut <= rIn) return;
    let c0 = 1, s0 = 0;
    let x0i = wx + rIn, y0i = wy;
    let x0o = wx + rOut, y0o = wy;
    let z0i = ringHeight(x0i, y0i) + 0.85;
    let z0o = ringHeight(x0o, y0o) + 0.85;
    const step = (Math.PI * 2) / segs;
    for (let i = 1; i <= segs; i++) {
      const a1 = i * step;
      c0 = Math.cos(a1);
      s0 = Math.sin(a1);
      const x1i = wx + c0 * rIn, y1i = wy + s0 * rIn;
      const x1o = wx + c0 * rOut, y1o = wy + s0 * rOut;
      const z1i = ringHeight(x1i, y1i) + 0.85;
      const z1o = ringHeight(x1o, y1o) + 0.85;
      fb.drawTri(cam, x0i, y0i, z0i, x0o, y0o, z0o, x1o, y1o, z1o, rCol, gCol, bCol, false, null);
      fb.drawTri(cam, x0i, y0i, z0i, x1o, y1o, z1o, x1i, y1i, z1i, rCol, gCol, bCol, false, null);
      x0i = x1i; y0i = y1i; z0i = z1i;
      x0o = x1o; y0o = y1o; z0o = z1o;
    }
  };

  const tellPaint: FoeTellPaint = {
    lane: (ax, ay, bx, by, px, py, cr, cg, cb) => {
      fb.drawTri(cam, ax + px, ay + py, ringHeight(ax, ay) + 0.9, bx + px, by + py, ringHeight(bx, by) + 0.9, bx - px, by - py, ringHeight(bx, by) + 0.9, cr, cg, cb, false, null);
      fb.drawTri(cam, ax + px, ay + py, ringHeight(ax, ay) + 0.9, bx - px, by - py, ringHeight(bx, by) + 0.9, ax - px, ay - py, ringHeight(ax, ay) + 0.9, cr, cg, cb, false, null);
    },
    ring: drawGroundRing,
  };
  for (const e of s.enemies) {
    if (e.hp > 0) FOES[e.kind].drawWarning?.(e, e.brain as never, tellPaint);
  }

  if (frostWard) {
    const pulse = FROST_R - 1.5 + Math.sin(s.animT * 0.08) * 1.5;
    drawGroundRing(s.hero.x, s.hero.y, pulse - 2, pulse, 150, 226, 255, 24);
  }
  if (hearthShield) {
    const r = 21 + Math.sin(s.animT * 0.12) * 0.8;
    drawGroundRing(s.fire.x, s.fire.y, r - 2.2, r, 255, 213, 140, 20);
  }
  if (pinned) {
    for (const e of s.enemies) {
      if (e.hp <= 0 || !e.pinned) continue;
      const r = e.isBoss ? 16 : 9;
      drawGroundRing(e.x, e.y, r - 1.4, r, 232, 214, 168, 12);
    }
  }

  for (const sw of s.shockwaves) {
    const k = clamp(sw.life / Math.max(1, sw.maxLife), 0, 1);
    drawGroundRing(sw.x, sw.y, Math.max(2, sw.r - 7), sw.r, Math.round(255 * k), Math.round(150 * k), Math.round(58 * k));
  }

  // Foe tells: each kind marks where its blow will land before it lands.
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    if (e.windup && e.windupMax) {
      const u = clamp(1 - e.windup / e.windupMax, 0, 1);
      if (e.aim) {
        // A spitter's glob: the splash it will leave, filling as it swells.
        drawGroundRing(e.aim.x, e.aim.y, SPIT_SPLASH - 2.5, SPIT_SPLASH, 255, 120, 48, 14);
        drawGroundRing(e.aim.x, e.aim.y, Math.max(0.5, SPIT_SPLASH * u - 3), SPIT_SPLASH * u, 255, 196, 90, 14);
      } else {
        const reach = STRIKE_REACH[e.kind];
        drawGroundRing(e.x, e.y, reach - 2, reach, 255, 72, 68, 16);
        drawGroundRing(e.x, e.y, Math.max(0.5, reach * u - 3), reach * u, 255, 170, 56, 16);
      }
    }
    FOES[e.kind].drawTell?.(e, e.brain as never, s.hero, tellPaint);
    if (e.warded) {
      const pulse = 10 + Math.sin(s.animT * 0.2 + e.id) * 1.2;
      drawGroundRing(e.x, e.y, pulse - 1.6, pulse, 201, 166, 255, 14);
    }
  }
  for (const shot of s.foeShots) {
    const u = clamp(shot.age / shot.life, 0, 1);
    drawGroundRing(shot.tx, shot.ty, SPIT_SPLASH - 2.5, SPIT_SPLASH, 255, 120, 48, 14);
    drawGroundRing(shot.tx, shot.ty, Math.max(0.5, SPIT_SPLASH * u - 3), SPIT_SPLASH * u, 255, 210, 110, 14);
  }

  // The glob itself, and a dark spot under each flier so its height reads.
  fb.stipple = false;
  for (const shot of s.foeShots) {
    const [r, g, b] = shot.cave ? [159, 241, 255] : [255, 170, 70];
    fb.drawBox(cam, shot.x - 2.2, shot.y - 2.2, shot.z - 2.2, shot.x + 2.2, shot.y + 2.2, shot.z + 2.2, r, g, b, false, 1);
  }
  fb.glowPaint = 0;
  fb.stipple = true;
  for (const e of s.enemies) {
    if (e.hp <= 0 || !FOES[e.kind].flies) continue;
    // Nothing to fall on over the void beside the bridge.
    if (s.realm && !s.realmSystem.walkable(e.x, e.y)) continue;
    const r = 4 + 3 * clamp(1 - altitudeOf(e)! / 30, 0, 1);
    drawGroundRing(e.x, e.y, 0.4, r, 14, 10, 20, 10);
  }

  fb.stipple = false;
  fb.glowPaint = 0;
  fb.setLights(rig);
}

export function drawAtmosphere(f: FxFrame, cam: Cam3D, zHero: TerrainZone, hr: number, hg: number, hb: number): void {
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy } = f;
  const fogDark = 1 - s.daylight;
  const fogZoneK = zHero === "hollow" ? 0.32 : zHero === "woods" ? 0.22 * (0.35 + 0.65 * fogDark) : 0;
  const fogDensity = Math.min(0.62, fogDark * 0.35 + fogZoneK);
  if (fogDensity > 0.02) {
    const wMul = isGusty(s.weather) ? 1.1 : s.weather === "squall" ? 0.85 : s.weather === "breeze" ? 0.42 : 0.16;
    for (let i = 0; i < f.lastWakeSteps; i++) {
      f.fog.step(cx, cy, 240, -wMul, wMul * 0.25, f.clearings, s.calm, 1);
    }
    f.fog.draw(
      fb,
      cam,
      f.heightFn,
      Math.round(hr * 0.85),
      Math.round(hg * 0.9),
      Math.min(255, Math.round(hb * 1.04)),
      fogDensity,
      fb.lights?.points,
    );
  }
  const wxLights = f.wxLights;
  wxLights.length = 0;
  const lk = fb.w / s.W;
  forFires(f, (wx, wy, wz, size, heat) => {
    const sp = f.toScreen2D(cam, wx, wy, wz);
    if (!sp) return;
    wxLights.push({ x: sp.x * lk, y: sp.y * lk, rad: (26 + heat * 26) * size * lk, r: 1.2, g: 0.65, b: 0.25, strength: 1.1 * heat });
  });
  f.weather.draw(fb, 0.28 + 0.72 * s.daylight, wxLights);
  f.fireflies.draw(fb, cam, f.heightFn, zHero === "hollow" ? 96 : 190, 255, zHero === "hollow" ? 215 : 115);
}

export function drawParticleFx(f: FxFrame): void {
  const { cam } = f;
  const s = f.sim;
  for (const p of s.particles) {
    const kind = p.kind ?? "box";
    if (kind === "box" || kind === "ember" || kind === "smoke") continue;
    const sp = f.toScreen2D(cam, p.x, p.y, p.z);
    if (!sp) continue;
    if (kind === "spark") {
      const tail = f.toScreen2D(cam, p.x - p.vx * 3, p.y - p.vy * 3, p.z - p.vz * 3);
      if (tail) f.line(tail.x, tail.y, sp.x, sp.y, p.color, 0.9);
      else f.px(sp.x, sp.y, p.color, 2);
    } else if (kind === "firefly") {
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(s.t * 0.25 + p.x * 0.11 + p.y * 0.07));
      f.circle(sp.x, sp.y, Math.max(1, p.size * tw), p.color, 0.35 + 0.6 * tw);
    } else if (kind === "leaf") {
      const sway = s.calm ? 0 : Math.round(Math.sin(s.t * 0.3 + p.x * 0.1 + p.y * 0.13) * 2);
      f.rect(sp.x + sway - 1, sp.y - 1, 2, 2, p.color);
    }
  }
}

export function drawWaterGlints(f: FxFrame): void {
  const { cam } = f;
  const s = f.sim;
  if (!s.fire.lit) return;
  const glintK = fireLightAtten(s.daylight).glint;
  if (glintK <= 0.08) return;
  const spots = [
    { x: s.fire.x, y: s.fire.y, a: 0.16 },
    ...s.npcs.map((n) => ({ x: n.fireX, y: n.fireY, a: 0.12 })),
    ...(s.rimNomad ? [{ x: s.rimNomad.fireX, y: s.rimNomad.fireY, a: 0.12 }] : []),
    ...s.torches.map((tc) => ({ x: tc.x, y: tc.y, a: 0.1 })),
  ];
  const fl = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.t * 0.5);
  for (const g of spots) {
    const ry = s.riverCenterY(g.x);
    const hw = s.riverHalfWidth(g.x);
    // Only fires near the water throw a reflection.
    if (Math.abs(g.y - ry) > hw + 130) continue;
    const sp = f.toScreen2D(cam, g.x, ry, -1);
    if (!sp) continue;
    const w = 2.5 + hw * 0.03;
    f.rect(sp.x - w / 2, sp.y, w, 26 * fl, "#ffb347", g.a * fl * glintK);
    f.rect(sp.x - w / 4, sp.y, w / 2, 40 * fl, "#ffd9a0", g.a * 1.2 * fl * glintK);
  }
}

/** How far round the camera raindrops are seen to land, and how long one splash takes. */
const SPLASH_REACH = 150, SPLASH_TICKS = 72;

/** Where each splash last landed, by its number: it stays put while it plays, so its ground is looked up once. */
interface Landing { sim: unknown; world: number; x: number; y: number; z: number; pool: boolean }
const landings: Landing[] = [];

/** Drops hopping up where the rain lands: on open ground, higher from puddles and the river. GPU renderers only. */
export function drawRainSplashes(f: FxFrame): void {
  const { fb, sim: s, cx, cy } = f, wet = fb.gpuLandWetness;
  if (!fb.gpuOnly || s.stage || s.calm || !wet || wet.rain < 0.05) return;
  const span = SPLASH_REACH * 2, light = 0.3 + 0.7 * s.daylight;
  for (let i = 0; i < 64 * wet.rain; i++) {
    const clock = s.t + hash2(i, 3, 7) * SPLASH_TICKS, turn = Math.floor(clock / SPLASH_TICKS);
    const u = (clock / SPLASH_TICKS - turn) * 2;
    if (u >= 1) continue;
    // Each lands on its own spot of a world-wide grid of tiles, whichever tile the camera is over.
    const px = hash2(i, turn, 11) * span, py = hash2(i, turn, 23) * span;
    const x = px + Math.round((cx - px) / span) * span, y = py + Math.round((cy - py) / span) * span;
    let at = landings[i];
    if (at?.x !== x || at.y !== y || at.world !== s.worldVersion || at.sim !== s) at = landings[i] = { sim: s, world: s.worldVersion, x, y, z: NaN, pool: false };
    const ix = Math.floor(((x + wet.extent) / (2 * wet.extent)) * wet.side), iy = Math.floor(((y + wet.extent) / (2 * wet.extent)) * wet.side);
    if (ix < 0 || iy < 0 || ix >= wet.side || iy >= wet.side) continue;
    const mark = wet.puddles[iy * wet.side + ix];
    if (mark > 40 && mark < 140) continue;
    if (at.z !== at.z) { at.z = Math.max(s.surfaceZ(x, y), -1.5); at.pool = s.isWater(x, y); }
    const pool = mark >= 140 && wet.level > 0.5 || at.pool;
    const z = at.z, hop = (pool ? 6.5 : 4) * 4 * u * (1 - u), size = (pool ? 1 : 0.75) * (1 - 0.4 * u);
    for (let k = 0; k < 3; k++) {
      const a = (k + hash2(i, turn, 5)) * 2.094, r = 0.4 + (pool ? 2.6 : 1.8) * u;
      fb.gpuBillboards.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, z: z + 0.4 + hop * (0.7 + 0.15 * k), rx: size, ry: size,
        r: 190 * light, g: 214 * light, b: 240 * light, a: 0.75 * (1 - u * u), glow: 0 });
    }
  }
}

/** Floor tint per measured space in the hearing view. */
const HEARING_SPACE: Record<AcousticSpace, readonly [number, number, number]> = {
  open: [90, 200, 110], ruins: [200, 170, 110], cave: [70, 190, 200], crypt: [220, 150, 70], chamber: [170, 110, 230],
};

/**
 * Hearing map (Debug menu) on a ray-tracing renderer (Metal): the traced hearing map
 * laid on the ground round the hero. Spots the hero can hear are tinted by the
 * space the rays measured (green open, tan ruins, teal cave, amber crypt, violet
 * chamber); spots cut off by rock are red. WebGL traces no hearing map, so this
 * draws nothing there.
 */
export function drawHearingDebug(f: Pick<FxFrame, "fb" | "sim">, cam: Cam3D): void {
  if (!arcadeFx().hearingMap) return;
  const s = f.sim, h = s.tracedHearing;
  if (!h) return;
  const space: AcousticSpace = h.space ?? s.acousticSpace;
  const [sr, sg, sb] = HEARING_SPACE[space];
  const half = h.spacing * 0.4;
  for (let j = 0; j < h.n; j++) {
    for (let i = 0; i < h.n; i++) {
      const x = h.originX + (i + 0.5) * h.spacing, y = h.originY + (j + 0.5) * h.spacing;
      const z = s.surfaceZ(x, y) + 0.5;
      const blocked = h.blocked[j * h.n + i] === 1;
      f.fb.drawBox(cam, x - half, y - half, z, x + half, y + half, z + 0.2,
        blocked ? 220 : sr, blocked ? 60 : sg, blocked ? 70 : sb, true);
    }
  }
}
