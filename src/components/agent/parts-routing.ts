/**
 * Link routing for the codebase map views: right-angle paths with rounded
 * corners, ports spread along a card's side so links don't pile onto one
 * point, and lanes so parallel links in the same gap don't draw on top of
 * each other. Pure geometry, no DOM.
 */

export type Pt = [number, number];

/** An SVG path through orthogonal points, with each corner rounded by up to `r`. */
export function roundedPath(points: Pt[], r = 6): string {
  const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  if (pts.length === 0) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [cx, cy] = pts[i], [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py), outLen = Math.hypot(nx - cx, ny - cy);
    const k = Math.min(r, inLen / 2, outLen / 2);
    if (k <= 0) { d += ` L${cx},${cy}`; continue; }
    const ax = cx - ((cx - px) / inLen) * k, ay = cy - ((cy - py) / inLen) * k;
    const bx = cx + ((nx - cx) / outLen) * k, by = cy + ((ny - cy) / outLen) * k;
    d += ` L${ax},${ay} Q${cx},${cy} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0]},${last[1]}`;
}

/**
 * Positions for `n` ports along a side from `start` to `start + length`,
 * evenly spaced and kept off the corners. Too many ports for the side squeeze
 * together rather than spill past it.
 */
export function spreadPorts(n: number, start: number, length: number, inset = 10): number[] {
  if (n <= 0) return [];
  const a = start + Math.min(inset, length / 4), b = start + length - Math.min(inset, length / 4);
  if (n === 1) return [(start + start + length) / 2];
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}

/**
 * Assign each link end a port on a card side, ordered by where the other end
 * is (so links leaving a card don't cross each other right away).
 */
export function assignPorts<T>(ends: Array<{ key: T; other: number }>, start: number, length: number): Map<T, number> {
  const sorted = [...ends].sort((x, y) => x.other - y.other);
  const at = spreadPorts(sorted.length, start, length);
  return new Map(sorted.map((e, i) => [e.key, at[i]]));
}

/** Hands out lane offsets per channel: 0, then ±step, ±2·step… so the first link takes the middle. */
export class Lanes {
  private used = new Map<string, number>();
  constructor(private step = 6, private max = 6) {}
  next(channel: string): number {
    const i = this.used.get(channel) ?? 0;
    this.used.set(channel, i + 1);
    const k = i % (this.max * 2 + 1);
    const ring = Math.ceil(k / 2);
    return (k % 2 === 1 ? -1 : 1) * ring * this.step;
  }
}
