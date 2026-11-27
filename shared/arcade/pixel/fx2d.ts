/**
 * Shared 2D atmosphere helpers complementing `particles.ts` for stacked-voxel /
 * top-down 2D arcade games (`Basecamp`): pooled darkness cutout overlay and a
 * flickering 2D hearth flame sprite. Pure TypeScript, no DOM/Node APIs.
 */

export interface Flame2DCanvas {
  circle(cx: number, cy: number, r: number, color: string, alpha?: number): void;
}

/** Light source in world space `(x, y, radius)`. */
export type LightPool2D = readonly [number, number, number];

/**
 * Draw a compact flickering 2D flame (amber base, warm tongue, cream core).
 */
export function drawFlame2D(canvas: Flame2DCanvas, cx: number, cy: number, phase: number, scale = 1): void {
  const flick = Math.sin(phase) * 1.4;
  canvas.circle(cx, cy - 2 * scale, 4.5 * scale, "#ef5a24", 0.9);
  canvas.circle(cx + flick * 0.4, cy - 4 * scale, 3 * scale, "#ffb347", 0.95);
  canvas.circle(cx - flick * 0.3, cy - 5 * scale, 1.6 * scale, "#fff2a0", 1);
}

/**
 * Pooled quantized-cell darkness overlay with circular cutout light pools
 * (warm amber/indigo tint `#101a55` ABGR `0x551a10` by default). Reuses its
 * RGBA backing buffer across frames for zero GC pressure.
 */
export class DarknessMask<Img = unknown> {
  buf = new Uint8Array(0);
  private buf32 = new Uint32Array(0);

  render(
    W: number,
    H: number,
    cx0: number,
    cy0: number,
    lights: readonly LightPool2D[],
    maxAlpha: number,
    drawRGBA: ((w: number, h: number, rgba: Uint8Array, dw: number, dh: number) => void) | undefined,
    fallbackDraw: (w: number, h: number, rgba: Uint8Array, dw: number, dh: number) => Img | void,
    cell = 4,
    steps = 5,
    tintBgr = 0x551a10,
  ): void {
    const cols = Math.ceil(W / cell);
    const rows = Math.ceil(H / cell);
    const need = cols * rows;
    if (this.buf32.length !== need) {
      this.buf = new Uint8Array(need * 4);
      this.buf32 = new Uint32Array(this.buf.buffer);
    }
    const buf32 = this.buf32;
    const nLights = lights.length;
    const maxA = (255 * maxAlpha) / steps;
    const rgbMask = tintBgr & 0xffffff;
    for (let r = 0; r < rows; r++) {
      const wy = cy0 + r * cell + cell * 0.5;
      const row = r * cols;
      for (let c = 0; c < cols; c++) {
        const wx = cx0 + c * cell + cell * 0.5;
        let lit = 0;
        for (let i = 0; i < nLights; i++) {
          const l = lights[i], lr = l[2];
          const dx = wx - l[0], dy = wy - l[1], d2 = dx * dx + dy * dy;
          if (d2 < lr * lr) {
            const v = 1 - d2 / (lr * lr);
            if (v > lit) lit = v;
          }
        }
        const level = Math.round((1 - lit) * steps);
        buf32[row + c] = level > 0 ? (((Math.round(level * maxA) & 255) << 24) | rgbMask) >>> 0 : 0;
      }
    }
    const dw = cols * cell, dh = rows * cell;
    if (drawRGBA) drawRGBA(cols, rows, this.buf, dw, dh);
    else fallbackDraw(cols, rows, this.buf, dw, dh);
  }
}
