import { clamp } from "../pixel/kinds";

/** The pond's shore: an ellipse with a seeded multi-harmonic wobble, shared by sim and renderer. */
export interface Lake {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  seed: number;
}

/** The shore's radius (as a share of the ellipse) at angle `th`. */
export function lakeShape(l: Lake, th: number): number {
  const seed = (l.seed >>> 0) || 7919;
  const s1 = (seed % 628) / 100;
  const s2 = ((seed >> 5) % 628) / 100;
  const s3 = ((seed >> 11) % 628) / 100;
  const a2 = 0.04 + ((seed >> 3) % 7) * 0.008;
  const a3 = 0.04 + ((seed >> 7) % 7) * 0.008;
  const a5 = 0.02 + ((seed >> 13) % 5) * 0.007;
  // Keep bottom shoreline near the dock gentle so dock placement stays clear
  const dockSmooth = Math.sin(th) > 0.35 && Math.abs(Math.cos(th)) < 0.45 ? 0.35 : 1;
  return clamp(
    0.88 + (a2 * Math.sin(2 * th + s1) + a3 * Math.sin(3 * th + s2) + a5 * Math.sin(5 * th + s3)) * dockSmooth,
    0.68,
    1.04,
  );
}

/** How far inside the shore a point is: 1 at the centre, 0 on the shore, negative on land. */
export function lakeInside(l: Lake, x: number, y: number): number {
  const nx = (x - l.cx) / l.rx, ny = (y - l.cy) / l.ry;
  const r = lakeShape(l, Math.atan2(ny, nx));
  return 1 - Math.hypot(nx, ny) / r;
}
