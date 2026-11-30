export function toScreen(px0: number, py0: number, ang: number, lx: number, ly: number): [number, number] {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [px0 + lx * c - ly * s, py0 + lx * s + ly * c];
}

export function angDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}
