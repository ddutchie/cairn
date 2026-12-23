/** A pair of traversable ribbons. Each section is linear between mesh seams,
 * so taps, sliding, AI waypoints and the visible edge agree even on bends. */
export type Side = -1 | 1;
export interface TrailEdge { inner: number; outer: number; z: number }
export interface Trail {
  start: number;
  end: number;
  step: number;
  center: (y: number) => number;
  edge: (y: number, side: Side) => TrailEdge;
  mid: (y: number, side: Side) => number;
  contains: (x: number, y: number) => boolean;
  active: (y: number) => boolean;
  labels: readonly [string, string];
}

export function splitTrail(spec: {
  start: number; end: number; step?: number; width: number;
  center: (y: number) => number; floor?: (y: number) => number;
  // Maximum lateral travel, path width and the position of each bend.
  left: readonly [number, number, number]; right: readonly [number, number, number];
  labels: readonly [string, string];
}): Trail {
  const { start, end, center, width, step = 24 } = spec;
  const active = (y: number) => y >= start && y <= end;
  const section = (side: Side) => {
    const [reach, span, bend] = side === -1 ? spec.left : spec.right;
    return Array.from({ length: (end - start) / step + 1 }, (_, i) => {
      const y = start + i * step;
      const t = (y - start) / (end - start);
      const k = Math.sin(Math.PI / 2 * (t < bend ? t / bend : (1 - t) / (1 - bend)));
      const inner = center(y) + side * (reach - span / 2) * k;
      const outer = inner + side * (width + (span - width) * k);
      return { inner, outer, z: spec.floor?.(y) ?? 0 };
    });
  };
  const left = section(-1), right = section(1);
  function edge(y: number, side: Side): TrailEdge {
    const rows = side < 0 ? left : right;
    const position = Math.min(rows.length - 1, Math.max(0, (y - start) / step));
    const i = Math.min(rows.length - 2, Math.floor(position)), k = position - i;
    const a = rows[i], b = rows[i + 1];
    return { inner: a.inner + (b.inner - a.inner) * k, outer: a.outer + (b.outer - a.outer) * k, z: a.z + (b.z - a.z) * k };
  }
  return {
    start, end, step, center, active, edge, labels: spec.labels,
    mid(y, side) {
      const { inner, outer } = edge(y, side);
      return (inner + outer) / 2;
    },
    contains(x, y) {
      const side = x < center(y) ? -1 : 1;
      const { inner, outer } = edge(y, side);
      return (x - inner) * side >= 0 && (outer - x) * side >= 0;
    },
  };
}
