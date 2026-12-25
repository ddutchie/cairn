/**
 * Shared day/night cycle, orbital sun/moon light rig, phase colour grading,
 * firelight daylight attenuation, sky gradient blending, and raymarched sun
 * visibility for software-rasterized 3D games. Pure TypeScript.
 */

import { clamp } from "./kinds";
import type { PostGrade } from "./post";

export interface RigSun {
  dirX: number;
  dirY: number;
  dirZ: number;
  r: number;
  g: number;
  b: number;
  /** Elevation weight driving shadow stretch (high noon → long dusk). */
  elev: number;
}

export interface SkyState {
  top: [number, number, number];
  hor: [number, number, number];
}

/**
 * Colour grade per phase (slice 14): neutral noon, warm gain and a touch more
 * saturation at dusk/dawn (`warm` 0..1 from the rig sun), cool lifted blacks,
 * crushed mids and less saturation at night. Pure for unit tests.
 */
export function phaseGrade(day: number, warm: number): PostGrade {
  const n = 1 - day;
  return {
    lift: [0.01 * n, 0.015 * n, 0.04 * n],
    gamma: [1 - 0.12 * n + 0.04 * warm, 1 - 0.1 * n, 1 - 0.04 * n - 0.05 * warm],
    gain: [1 + 0.06 * warm, 1 + 0.01 * warm - 0.03 * n, 1 - 0.07 * warm + 0.03 * n],
    sat: 1.06 + 0.1 * warm - 0.22 * n,
    filmic: 0.78,
  };
}

/**
 * The sun and moon's daily paths for the forward rig: the sun rises east,
 * culminates high and near-white at noon, and sinks amber into the west;
 * the moon takes the night span on the same road, dim and blue. One
 * directional slot is handed from sun to moon across the dawn blend (and
 * back at nightfall, where both sit near-horizon and dim, so the swap is
 * invisible). Azimuth stays on the camera side all day, so visible faces
 * keep their modelling. Pure (of sim/render state) for unit tests.
 */
export function rigSun(day: number, f: number): RigSun {
  let st: number;
  if (f > 0.94) st = Math.PI * (((f - 0.94) / 0.06) * 0.05);
  else if (f < 0.66) st = Math.PI * Math.min((f + 0.03) / 0.64, 1);
  else st = Math.PI * (1 + (f - 0.66) / 0.28);
  const mt = f >= 0.66 && f <= 1 ? Math.PI * Math.min((f - 0.66) / 0.32, 1) : Math.PI;
  const sunDir = (t: number): [number, number, number] => {
    const l = Math.hypot(Math.cos(t) * 0.8, -0.45, Math.sin(t) + 0.05);
    return [(Math.cos(t) * 0.8) / l, -0.45 / l, (Math.sin(t) + 0.05) / l];
  };
  const [sx, sy, sz] = sunDir(st);
  const [mx, my, mz] = sunDir(mt);
  const intensity = 0.06 + day * 0.52;
  const w = clamp((1 - day) / 0.65, 0, 1);
  const sunR = intensity, sunG = intensity * (1 - 0.35 * w), sunB = intensity * (1 - 0.55 * w);
  const nightK = clamp((0.3 - day) / 0.15, 0, 1);
  const k = 1 - nightK;
  const dx = mx + (sx - mx) * k, dy = my + (sy - my) * k, dz = mz + (sz - mz) * k;
  const dl = Math.hypot(dx, dy, dz);
  return {
    dirX: dx / dl,
    dirY: dy / dl,
    dirZ: dz / dl,
    r: sunR + nightK * (0.07 - sunR),
    g: sunG + nightK * (0.08 - sunG),
    b: sunB + nightK * (0.12 - sunB),
    elev: dz / dl,
  };
}

/**
 * Scales fire & point-light contribution against ambient daylight so direct sun
 * dominates during the day while dusk smoothly hands control to firelight and
 * deep night (`day = 0.16`) retains full hearth intensity and radius.
 */
export function fireLightAtten(day: number): {
  fire: number;
  range: number;
  aura: number;
  crystal: number;
  bloom: number;
  bloomRange: number;
  glint: number;
  shadow: number;
} {
  const nightT = clamp((1 - day) / 0.84, 0, 1);
  return {
    fire: 0.08 + 0.84 * nightT * (0.35 + 0.65 * nightT),
    range: 0.38 + 0.62 * nightT,
    aura: 0.91 * nightT * nightT,
    crystal: 0.22 + 0.78 * nightT,
    bloom: 0.05 + 0.53 * nightT * nightT,
    bloomRange: 0.55 + 0.55 * nightT,
    glint: nightT,
    shadow: clamp((0.65 - day) / 0.4, 0, 1),
  };
}

/**
 * Sun-visibility march for dynamic entities: step a short ray toward the sun;
 * terrain rising above the ray means the point sits in canyon shadow.
 * Returns 0.25 (shadowed) or 1 (open).
 */
export function sunVisibility(
  heightAt: (x: number, y: number) => number,
  dirX: number, dirY: number, dirZ: number,
  wx: number, wy: number, wz: number,
  /** A cheap height the ground near a spot stays under: `heightAt` is only asked where the ray dips below it. */
  ceiling?: (x: number, y: number) => number,
): number {
  if (dirZ <= 0.05) return 1;
  for (let t = 12; t <= 140; t += 16) {
    const x = wx + dirX * t, y = wy + dirY * t, z = wz + dirZ * t + 1.5;
    if (ceiling && ceiling(x, y) <= z) continue;
    if (heightAt(x, y) > z) return 0.25;
  }
  return 1;
}

/** Linearly blend two `#rrggbb` hex strings into numeric `[r, g, b]`. */
export function mixHexRgb(a: string, b: string, u: number): [number, number, number] {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ar = (pa >> 16) & 255, ag = (pa >> 8) & 255, ab = pa & 255;
  const br = (pb >> 16) & 255, bg = (pb >> 8) & 255, bb = pb & 255;
  return [ar + (br - ar) * u, ag + (bg - ag) * u, ab + (bb - ab) * u];
}

/** Interpolate `[top, horizon]` hex sky stops across night (0) → dusk (0.6) → noon (1). */
export function skyBandTarget(
  noon: readonly [string, string],
  dusk: readonly [string, string],
  night: readonly [string, string],
  day: number,
): SkyState {
  if (day > 0.6) {
    const u = (day - 0.6) / 0.4;
    return { top: mixHexRgb(dusk[0], noon[0], u), hor: mixHexRgb(dusk[1], noon[1], u) };
  }
  const u = clamp(day / 0.6, 0, 1);
  return { top: mixHexRgb(night[0], dusk[0], u), hor: mixHexRgb(night[1], dusk[1], u) };
}

/** Ease the current sky toward the target. */
export function easeSky(cur: SkyState, target: SkyState, k = 0.12): void {
  for (let i = 0; i < 3; i++) {
    cur.top[i] += (target.top[i] - cur.top[i]) * k;
    cur.hor[i] += (target.hor[i] - cur.hor[i]) * k;
  }
}
