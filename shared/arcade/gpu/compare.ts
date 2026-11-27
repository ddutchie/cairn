/**
 * GPU spike diff metric: CPU `buf32` (ABGR-packed, top-left) vs GPU RGBA
 * (top-left, see `readSoupPixels`). Reports mean abs channel error, p95, and
 * the share of pixels off by more than 4 luma — the number that decides
 * whether the spike's projection/depth story holds.
 *
 * Deliberately tolerance-based, not buf32-exact: the plan already concedes
 * GPU float ≠ CPU float and different edge rules. Near-zero mean with errors
 * concentrated on triangle edges = expected. Blotches elsewhere = real bug.
 */

export interface SpikeDiff {
  pixels: number;
  meanAbs: number;
  p95: number;
  pctGt4: number;
  worst: { x: number; y: number; err: number };
}

export function diffCpuGpu(cpu: Uint32Array, gpu: Uint8Array, w: number, h: number): SpikeDiff {
  const errs: number[] = [];
  let sum = 0;
  let gt4 = 0;
  let worst = { x: 0, y: 0, err: 0 };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = cpu[i];
      const cr = p & 255, cg = (p >> 8) & 255, cb = (p >> 16) & 255;
      const o = i * 4;
      const err = (Math.abs(cr - gpu[o]) + Math.abs(cg - gpu[o + 1]) + Math.abs(cb - gpu[o + 2])) / 3;
      errs.push(err);
      sum += err;
      if (err > 4) gt4++;
      if (err > worst.err) worst = { x, y, err };
    }
  }
  errs.sort((a, b) => a - b);
  const pixels = w * h;
  return {
    pixels,
    meanAbs: sum / pixels,
    p95: errs[Math.floor(pixels * 0.95)],
    pctGt4: (gt4 / pixels) * 100,
    worst,
  };
}
