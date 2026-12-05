/**
 * Lightweight 2D RGBA pixel surface for games with 2D sprite/voxel-stack modes
 * (such as Wayfinder's ocean sailing map) running inside NativeArcade's JSC context.
 * Only used on frames that call `clear()` without calling `drawFB()`; 3D frames
 * keep zero overhead on the Metal vector HUD path.
 */

export class Surface2D {
  w = 0;
  h = 0;
  pixels = new Uint8Array(0);
  buf32 = new Uint32Array(0);
  cx0 = 0;
  cy0 = 0;
  cx1 = 0;
  cy1 = 0;

  resize(w, h) {
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    this.pixels = new Uint8Array(w * h * 4);
    this.buf32 = new Uint32Array(this.pixels.buffer);
    this.cx0 = 0;
    this.cy0 = 0;
    this.cx1 = w;
    this.cy1 = h;
  }

  clear(r, g, b) {
    this.cx0 = 0;
    this.cy0 = 0;
    this.cx1 = this.w;
    this.cy1 = this.h;
    const packed = ((255 << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
    this.buf32.fill(packed);
  }

  clipRect(x, y, w, h, fn) {
    const ox0 = this.cx0, oy0 = this.cy0, ox1 = this.cx1, oy1 = this.cy1;
    this.cx0 = Math.max(ox0, Math.floor(x));
    this.cy0 = Math.max(oy0, Math.floor(y));
    this.cx1 = Math.min(ox1, Math.ceil(x + w));
    this.cy1 = Math.min(oy1, Math.ceil(y + h));
    try {
      fn();
    } finally {
      this.cx0 = ox0;
      this.cy0 = oy0;
      this.cx1 = ox1;
      this.cy1 = oy1;
    }
  }

  drawRect(x, y, w, h, r, g, b, a = 1) {
    if (w <= 0 || h <= 0 || a <= 0) return;
    const x0 = Math.max(this.cx0, Math.floor(x));
    const y0 = Math.max(this.cy0, Math.floor(y));
    const x1 = Math.min(this.cx1, Math.ceil(x + w));
    const y1 = Math.min(this.cy1, Math.ceil(y + h));
    if (x0 >= x1 || y0 >= y1) return;
    const W = this.w;
    if (a >= 0.996) {
      const packed = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
      const buf = this.buf32;
      for (let py = y0; py < y1; py++) {
        buf.fill(packed, py * W + x0, py * W + x1);
      }
      return;
    }
    const sa = Math.min(255, Math.round(a * 255));
    const ia = 255 - sa;
    const p = this.pixels;
    for (let py = y0; py < y1; py++) {
      let off = (py * W + x0) * 4;
      for (let px = x0; px < x1; px++) {
        p[off] = (r * sa + p[off] * ia) >> 8;
        p[off + 1] = (g * sa + p[off + 1] * ia) >> 8;
        p[off + 2] = (b * sa + p[off + 2] * ia) >> 8;
        p[off + 3] = 255;
        off += 4;
      }
    }
  }

  drawStrokeRect(x, y, w, h, r, g, b, a = 1) {
    this.drawRect(x, y, w, 1, r, g, b, a);
    this.drawRect(x, y + h - 1, w, 1, r, g, b, a);
    this.drawRect(x, y, 1, h, r, g, b, a);
    this.drawRect(x + w - 1, y, 1, h, r, g, b, a);
  }

  drawLine(x1, y1, x2, y2, r, g, b, a = 1) {
    const len = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)));
    const denom = Math.max(1, len);
    for (let i = 0; i <= len; i++) {
      const t = i / denom;
      this.drawRect(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), 1, 1, r, g, b, a);
    }
  }

  drawCircle(cx, cy, radius, r, g, b, a = 1, stroke = false) {
    const rad = Math.ceil(radius);
    const r2 = radius * radius;
    const innerR = Math.max(0, radius - 1);
    const innerR2 = innerR * innerR;
    for (let dy = -rad; dy <= rad; dy++) {
      const d2 = r2 - dy * dy;
      if (d2 < 0) continue;
      const half = Math.floor(Math.sqrt(d2));
      if (stroke) {
        const i2 = innerR2 - dy * dy;
        if (i2 <= 0) {
          this.drawRect(cx - half, cy + dy, half * 2 + 1, 1, r, g, b, a);
        } else {
          const inner = Math.floor(Math.sqrt(i2));
          const w = Math.max(1, half - inner);
          this.drawRect(cx - half, cy + dy, w, 1, r, g, b, a);
          this.drawRect(cx + inner + 1, cy + dy, w, 1, r, g, b, a);
        }
      } else {
        this.drawRect(cx - half, cy + dy, half * 2 + 1, 1, r, g, b, a);
      }
    }
  }

  drawImageRect(img, sx, sy, sw, sh, dx, dy, dw, dh, alpha = 1) {
    if (!img?.pixels || sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0 || alpha <= 0) return;
    const src = img.pixels, iw = img.w, ih = img.h;
    const x0 = Math.max(this.cx0, Math.floor(dx));
    const y0 = Math.max(this.cy0, Math.floor(dy));
    const x1 = Math.min(this.cx1, Math.ceil(dx + dw));
    const y1 = Math.min(this.cy1, Math.ceil(dy + dh));
    if (x0 >= x1 || y0 >= y1) return;
    const dst = this.pixels, W = this.w;
    const opaqueAlpha = alpha >= 0.996;
    const alpha255 = Math.round(alpha * 255);
    const scaleX = sw / dw, scaleY = sh / dh;
    const oneToOne = sw === dw && sh === dh;
    const sOffX = Math.floor(sx - dx), sOffY = Math.floor(sy - dy);

    for (let py = y0; py < y1; py++) {
      const srcY = oneToOne ? py + sOffY : Math.floor(sy + (py - dy) * scaleY);
      if (srcY < 0 || srcY >= ih) continue;
      const srcRow = srcY * iw;
      let dOff = (py * W + x0) * 4;
      for (let px = x0; px < x1; px++) {
        const srcX = oneToOne ? px + sOffX : Math.floor(sx + (px - dx) * scaleX);
        if (srcX >= 0 && srcX < iw) {
          const sOff = (srcRow + srcX) * 4;
          const pa = src[sOff + 3];
          if (pa > 0) {
            const sa = opaqueAlpha ? pa : (pa * alpha255) >> 8;
            if (sa >= 254) {
              dst[dOff] = src[sOff];
              dst[dOff + 1] = src[sOff + 1];
              dst[dOff + 2] = src[sOff + 2];
              dst[dOff + 3] = 255;
            } else if (sa > 0) {
              const ia = 255 - sa;
              dst[dOff] = (src[sOff] * sa + dst[dOff] * ia) >> 8;
              dst[dOff + 1] = (src[sOff + 1] * sa + dst[dOff + 1] * ia) >> 8;
              dst[dOff + 2] = (src[sOff + 2] * sa + dst[dOff + 2] * ia) >> 8;
              dst[dOff + 3] = 255;
            }
          }
        }
        dOff += 4;
      }
    }
  }

  drawTintedImage(img, x, y, r, g, b, alpha = 1) {
    if (!img?.pixels || alpha <= 0) return;
    const src = img.pixels, iw = img.w, ih = img.h;
    const dx = Math.floor(x), dy = Math.floor(y);
    const x0 = Math.max(this.cx0, dx);
    const y0 = Math.max(this.cy0, dy);
    const x1 = Math.min(this.cx1, dx + iw);
    const y1 = Math.min(this.cy1, dy + ih);
    if (x0 >= x1 || y0 >= y1) return;
    const dst = this.pixels, W = this.w;
    const alpha255 = Math.round(alpha * 255);
    for (let py = y0; py < y1; py++) {
      const sRow = (py - dy) * iw;
      let dOff = (py * W + x0) * 4;
      for (let px = x0; px < x1; px++) {
        const pa = src[(sRow + (px - dx)) * 4 + 3];
        if (pa > 0) {
          const sa = (pa * alpha255) >> 8;
          const ia = 255 - sa;
          dst[dOff] = (r * sa + dst[dOff] * ia) >> 8;
          dst[dOff + 1] = (g * sa + dst[dOff + 1] * ia) >> 8;
          dst[dOff + 2] = (b * sa + dst[dOff + 2] * ia) >> 8;
          dst[dOff + 3] = 255;
        }
        dOff += 4;
      }
    }
  }

  drawRotatedPixels(src, sw, sh, tx, ty, cos, sin, scale, alpha = 1) {
    if (!src || sw <= 0 || sh <= 0 || alpha <= 0 || scale <= 0) return;
    const hw = sw * 0.5, hh = sh * 0.5;
    const inv = 1 / scale;
    const ic = cos * inv, is = sin * inv;
    const radX = (Math.abs(cos) * hw + Math.abs(sin) * hh) * scale + 1;
    const radY = (Math.abs(sin) * hw + Math.abs(cos) * hh) * scale + 1;
    const x0 = Math.max(this.cx0, Math.floor(tx - radX));
    const y0 = Math.max(this.cy0, Math.floor(ty - radY));
    const x1 = Math.min(this.cx1, Math.ceil(tx + radX));
    const y1 = Math.min(this.cy1, Math.ceil(ty + radY));
    if (x0 >= x1 || y0 >= y1) return;
    const dst = this.pixels, W = this.w;
    const opaqueAlpha = alpha >= 0.996;
    const alpha255 = Math.round(alpha * 255);
    for (let py = y0; py < y1; py++) {
      const dy = py + 0.5 - ty;
      let dOff = (py * W + x0) * 4;
      for (let px = x0; px < x1; px++) {
        const dx = px + 0.5 - tx;
        const u = Math.floor(dx * ic + dy * is + hw);
        const v = Math.floor(-dx * is + dy * ic + hh);
        if (u >= 0 && u < sw && v >= 0 && v < sh) {
          const sOff = (v * sw + u) * 4;
          const pa = src[sOff + 3];
          if (pa > 0) {
            const sa = opaqueAlpha ? pa : (pa * alpha255) >> 8;
            if (sa >= 254) {
              dst[dOff] = src[sOff];
              dst[dOff + 1] = src[sOff + 1];
              dst[dOff + 2] = src[sOff + 2];
              dst[dOff + 3] = 255;
            } else if (sa > 0) {
              const ia = 255 - sa;
              dst[dOff] = (src[sOff] * sa + dst[dOff] * ia) >> 8;
              dst[dOff + 1] = (src[sOff + 1] * sa + dst[dOff + 1] * ia) >> 8;
              dst[dOff + 2] = (src[sOff + 2] * sa + dst[dOff + 2] * ia) >> 8;
              dst[dOff + 3] = 255;
            }
          }
        }
        dOff += 4;
      }
    }
  }

  drawSprite(img, sx, sy, w, h, tx, ty, ang, alpha = 1) {
    if (!img?.pixels || w <= 0 || h <= 0 || alpha <= 0) return;
    if (sx === 0 && sy === 0 && w === img.w && h === img.h) {
      this.drawRotatedPixels(img.pixels, w, h, tx, ty, Math.cos(ang), Math.sin(ang), 1, alpha);
      return;
    }
    const sub = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      const srcOff = ((sy + row) * img.w + sx) * 4;
      sub.set(img.pixels.subarray(srcOff, srcOff + w * 4), row * w * 4);
    }
    this.drawRotatedPixels(sub, w, h, tx, ty, Math.cos(ang), Math.sin(ang), 1, alpha);
  }

  drawStack(atlas, tx, ty, ang, opts = {}) {
    const m = atlas?.model;
    if (!m) return;
    const k = opts.k ?? 1;
    const lift = k * (opts.lift ?? 1);
    const steps = Math.max(1, Math.round(lift));
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const outline = opts.outline !== false;
    const slices = opts.flash ? m.flash : m.layers;
    if (outline) {
      for (let z = 0; z < m.h; z++) {
        for (let j = 0; j < steps; j++) {
          this.drawRotatedPixels(m.outline[z], m.w, m.d, tx, ty - z * lift - j, cos, sin, k, 1);
        }
      }
    }
    for (let z = 0; z < m.h; z++) {
      for (let j = 0; j < steps; j++) {
        this.drawRotatedPixels(slices[z], m.w, m.d, tx, ty - z * lift - j, cos, sin, k, 1);
      }
    }
  }

  drawShadow(atlas, tx, ty, ang, alpha, k) {
    const m = atlas?.model;
    if (!m) return;
    this.drawRotatedPixels(m.shadow, m.w, m.d, tx, ty, Math.cos(ang), Math.sin(ang), k, alpha);
  }
}
