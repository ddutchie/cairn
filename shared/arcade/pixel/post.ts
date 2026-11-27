/**
 * Post stage for the software rasterizer (realism slice 14).
 *
 * Split by cost. Grade and height mist run per triangle inside the
 * rasterizer (`fb.gradeLUT`, `fb.mist`): tris are flat-coloured, so that
 * equals a per-pixel pass at a fraction of the price. What needs pixels runs
 * here, once per frame, before the blit:
 * - bloom: the slice 13 glow buffer plus coloured sources from `addBloom`
 *   (2D-painted fire cores) on a half-res grid, blurred, added back only
 *   where it is lit;
 * - vignette over the edge spans only, and grain dots.
 *
 * Pure TypeScript, no DOM. `apply` writes `fb.buf32` in place.
 */
import type { Framebuffer3D } from "./raster3d";

export interface PostGrade {
  /** Per channel, 0..1 range: out = gain · (lift + (1 − lift) · in)^(1/gamma). */
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  /** 1 = unchanged, 0 = grey. */
  sat: number;
}

export interface PostSettings {
  bloom: number;
  /** Edge darkening 0..1+. */
  vignette: number;
  /** Grain dots per frame (0 = off); `seed` animates them. */
  grain: number;
  seed: number;
}

export const IDENTITY_GRADE: PostGrade = { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1 };

/** Cell sum under which a bloom quad is skipped. */
const EPS = 0.6;

/** Build the 768-byte R|G|B curve table `fb.gradeLUT` reads. */
export function gradeCurves(g: PostGrade, out = new Uint8Array(768)): Uint8Array {
  for (let ch = 0; ch < 3; ch++) {
    const lift = g.lift[ch], ig = 1 / Math.max(0.05, g.gamma[ch]), gain = g.gain[ch];
    for (let i = 0; i < 256; i++) out[ch * 256 + i] = clamp8(255 * gain * Math.pow(lift + (1 - lift) * (i / 255), ig));
  }
  return out;
}

export class PostFx {
  /** Bloom grid cell size in framebuffer pixels: 2 = half res, 4 = quarter. */
  constructor(private readonly S = 2) {}

  private w = 0;
  private h = 0;
  private cw = 0;
  private ch = 0;
  private br = new Float32Array(0);
  private bg = new Float32Array(0);
  private bb = new Float32Array(0);
  private tmp = new Float32Array(0);
  private vig = new Uint16Array(0);
  /** Per row: vignette touches x < span[y] and x >= w − span[y]. */
  private span = new Int32Array(0);
  private vigK = -1;
  private bloomAny = false;
  private readonly lut = new Uint8Array(768);
  private hasLut = false;
  private l0 = 0; private l1 = 0; private l2 = 0;
  private g0 = 0; private g1 = 0; private g2 = 0;
  private k0 = 0; private k1 = 0; private k2 = 0;

  /** Install `g` as the framebuffer's per-tri grade (cached by value). */
  setGrade(fb: Framebuffer3D, g: PostGrade | null): void {
    if (!g) {
      fb.gradeLUT = null;
      return;
    }
    const lf = g.lift, gm = g.gamma, gn = g.gain;
    if (
      !this.hasLut ||
      lf[0] !== this.l0 || lf[1] !== this.l1 || lf[2] !== this.l2 ||
      gm[0] !== this.g0 || gm[1] !== this.g1 || gm[2] !== this.g2 ||
      gn[0] !== this.k0 || gn[1] !== this.k1 || gn[2] !== this.k2
    ) {
      this.hasLut = true;
      this.l0 = lf[0]; this.l1 = lf[1]; this.l2 = lf[2];
      this.g0 = gm[0]; this.g1 = gm[1]; this.g2 = gm[2];
      this.k0 = gn[0]; this.k1 = gn[1]; this.k2 = gn[2];
      gradeCurves(g, this.lut);
    }
    fb.gradeLUT = this.lut;
    fb.gradeSat = g.sat;
  }

  private size(fb: Framebuffer3D): void {
    if (fb.w === this.w && fb.h === this.h) return;
    this.w = fb.w;
    this.h = fb.h;
    this.cw = Math.ceil(fb.w / this.S);
    this.ch = Math.ceil(fb.h / this.S);
    const n = this.cw * this.ch;
    this.br = new Float32Array(n);
    this.bg = new Float32Array(n);
    this.bb = new Float32Array(n);
    this.tmp = new Float32Array(n);
    this.vig = new Uint16Array(fb.w * fb.h);
    this.span = new Int32Array(fb.h);
    this.vigK = -1;
    this.bloomAny = false;
  }

  /**
   * Add a coloured bloom source at framebuffer pixel (x, y), radius `rad`
   * pixels, strength `v` 0..1. Call before `apply` each frame.
   */
  addBloom(fb: Framebuffer3D, x: number, y: number, rad: number, r: number, g: number, b: number, v: number): void {
    this.size(fb);
    const S = this.S;
    const cx = x / S - 0.5, cy = y / S - 0.5, cr = Math.max(0.6, rad / S);
    const x0 = Math.max(0, Math.floor(cx - cr)), x1 = Math.min(this.cw - 1, Math.ceil(cx + cr));
    const y0 = Math.max(0, Math.floor(cy - cr)), y1 = Math.min(this.ch - 1, Math.ceil(cy + cr));
    const ir2 = 1 / (cr * cr);
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const f = 1 - ((i - cx) * (i - cx) + (j - cy) * (j - cy)) * ir2;
        if (f <= 0) continue;
        const k = j * this.cw + i, a = v * f * f;
        this.br[k] += r * a;
        this.bg[k] += g * a;
        this.bb[k] += b * a;
        this.bloomAny = true;
      }
    }
  }

  apply(fb: Framebuffer3D, s: PostSettings): void {
    this.size(fb);
    if (s.bloom > 0) this.bloomPass(fb, s.bloom);
    if (this.bloomAny) {
      this.br.fill(0); this.bg.fill(0); this.bb.fill(0);
      this.bloomAny = false;
    }
    if (s.vignette > 0) this.vignette(fb, s.vignette);
    if (s.grain > 0) this.grain(fb, s);
  }

  private vignette(fb: Framebuffer3D, k: number): void {
    const w = this.w, h = this.h, vig = this.vig, span = this.span, buf32 = fb.buf32;
    if (k !== this.vigK) {
      this.vigK = k;
      for (let y = 0; y < h; y++) {
        const ny = ((y + 0.5) / h) * 2 - 1;
        let sp = 0;
        for (let x = 0; x < w; x++) {
          const nx = ((x + 0.5) / w) * 2 - 1;
          const d = Math.max(0, (nx * nx * 0.8 + ny * ny * 0.6 - 0.5) * 1.6);
          const v = Math.round(256 * (1 - Math.min(0.55, d * k * 0.6)));
          vig[y * w + x] = v;
          if (v < 256 && x < w / 2) sp = x + 1;
        }
        span[y] = sp;
      }
    }
    for (let y = 0; y < h; y++) {
      const sp = span[y];
      if (sp === 0) continue;
      const row = y * w;
      // Left span, then right span (or the whole row when they meet). Inlined:
      // a helper call per pixel costs more than the maths on an interpreter.
      const full = sp * 2 >= w;
      for (let pass = 0; pass < (full ? 1 : 2); pass++) {
        const s0 = full ? row : pass === 0 ? row : row + w - sp;
        const s1 = full ? row + w : pass === 0 ? row + sp : row + w;
        for (let idx = s0; idx < s1; idx++) {
          const v = vig[idx];
          if (v >= 256) continue;
          const c = buf32[idx];
          const rb = (((c & 0x00ff00ff) * v) >>> 8) & 0x00ff00ff;
          const g = (((c & 0x0000ff00) * v) >>> 8) & 0x0000ff00;
          buf32[idx] = (0xff000000 | rb | g) >>> 0;
        }
      }
    }
  }

  private grain(fb: Framebuffer3D, s: PostSettings): void {
    const n = fb.w * fb.h, buf32 = fb.buf32;
    let h = ((s.seed + 1) * 2654435761) >>> 0;
    for (let i = 0; i < s.grain; i++) {
      h = (h ^ (h << 13)) >>> 0; h = (h ^ (h >>> 17)) >>> 0; h = (h ^ (h << 5)) >>> 0;
      const idx = h % n;
      const c = buf32[idx];
      const d = h & 0x100000 ? 12 : -12;
      const r = clamp8((c & 255) + d), g = clamp8(((c >>> 8) & 255) + d), b = clamp8(((c >>> 16) & 255) + d);
      buf32[idx] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    }
  }

  private bloomPass(fb: Framebuffer3D, strength: number): void {
    const w = fb.w, h = fb.h, cw = this.cw, ch = this.ch, S = this.S;
    const br = this.br, bg = this.bg, bb = this.bb, buf32 = fb.buf32;
    const glow = fb.glow;
    if (glow && fb.glowDirty) {
      // One sample per cell: weight it as the whole cell.
      const k = 1 / 255;
      for (let j = 0; j < ch; j++) {
        const row = Math.min(h - 1, j * S) * w, crow = j * cw;
        for (let i = 0; i < cw; i++) {
          const x = i * S, gv = glow[row + x];
          if (gv === 0) continue;
          const c = buf32[row + x], a = gv * k, ci = crow + i;
          br[ci] += (c & 255) * a; bg[ci] += ((c >>> 8) & 255) * a; bb[ci] += ((c >>> 16) & 255) * a;
          this.bloomAny = true;
        }
      }
    }
    if (!this.bloomAny) return;
    // Blur only the lit cells' bounding box (grown by the blur reach).
    let i0 = cw, i1 = -1, j0 = ch, j1 = -1;
    for (let j = 0; j < ch; j++) {
      const r = j * cw;
      for (let i = 0; i < cw; i++) {
        if (br[r + i] + bg[r + i] + bb[r + i] === 0) continue;
        if (i < i0) i0 = i;
        if (i > i1) i1 = i;
        if (j < j0) j0 = j;
        if (j > j1) j1 = j;
      }
    }
    const passes = S >= 4 ? 1 : 2;
    i0 = Math.max(0, i0 - passes); i1 = Math.min(cw - 1, i1 + passes);
    j0 = Math.max(0, j0 - passes); j1 = Math.min(ch - 1, j1 + passes);
    for (let p = 0; p < passes; p++) {
      this.blur(br, i0, i1, j0, j1); this.blur(bg, i0, i1, j0, j1); this.blur(bb, i0, i1, j0, j1);
    }

    // Upsample quad by quad between cell centres, skipping dark quads, so the
    // cost follows the lit area. Quad (i, j) spans centre i to centre i + 1.
    const invS = 1 / S;
    for (let j = Math.max(-1, j0 - 1); j <= j1; j++) {
      const ja = j < 0 ? 0 : j, jb = j + 1 > ch - 1 ? ch - 1 : j + 1;
      const py0 = Math.max(0, Math.ceil((j + 0.5) * S - 0.5)), py1 = Math.min(h - 1, Math.ceil((j + 1.5) * S - 0.5) - 1);
      const jaRow = ja * cw, jbRow = jb * cw, cyOff = (j + 0.5) * S;
      for (let i = Math.max(-1, i0 - 1); i <= i1; i++) {
        const ia = i < 0 ? 0 : i, ib = i + 1 > cw - 1 ? cw - 1 : i + 1;
        const a = jaRow + ia, b = jaRow + ib, c = jbRow + ia, d = jbRow + ib;
        const bra = br[a], brb = br[b], brc = br[c], brd = br[d];
        const bga = bg[a], bgb = bg[b], bgc = bg[c], bgd = bg[d];
        const bba = bb[a], bbb = bb[b], bbc = bb[c], bbd = bb[d];
        if (bra + bga + bba + brb + bgb + bbb + brc + bgc + bbc + brd + bgd + bbd < EPS) continue;
        const px0 = Math.max(0, Math.ceil((i + 0.5) * S - 0.5)), px1 = Math.min(w - 1, Math.ceil((i + 1.5) * S - 0.5) - 1);
        const cxOff = (i + 0.5) * S;
        for (let y = py0; y <= py1; y++) {
          const ty = (y + 0.5 - cyOff) * invS;
          const t = ty < 0 ? 0 : ty > 1 ? 1 : ty;
          const lr = (bra + (brc - bra) * t) * strength, rr = (brb + (brd - brb) * t) * strength;
          const lg = (bga + (bgc - bga) * t) * strength, rg = (bgb + (bgd - bgb) * t) * strength;
          const lb = (bba + (bbc - bba) * t) * strength, rb = (bbb + (bbd - bbb) * t) * strength;
          const row = y * w;
          // Fast path when quad interior is unclipped in x (always true for i >= 0 && i < cw - 1).
          const txStart = (px0 + 0.5 - cxOff) * invS;
          const txEnd = (px1 + 0.5 - cxOff) * invS;
          if (txStart >= 0 && txEnd <= 1) {
            let ar = lr + (rr - lr) * txStart;
            let ag = lg + (rg - lg) * txStart;
            let ab = lb + (rb - lb) * txStart;
            const dar = (rr - lr) * invS, dag = (rg - lg) * invS, dab = (rb - lb) * invS;
            for (let x = px0; x <= px1; x++, ar += dar, ag += dag, ab += dab) {
              if (ar + ag + ab < 1) continue;
              const idx = row + x, cc = buf32[idx];
              const rSum = (cc & 255) + ar, gSum = ((cc >>> 8) & 255) + ag, bSum = ((cc >>> 16) & 255) + ab;
              const r = rSum >= 255 ? 255 : rSum | 0;
              const g = gSum >= 255 ? 255 : gSum | 0;
              const bl = bSum >= 255 ? 255 : bSum | 0;
              buf32[idx] = ((255 << 24) | (bl << 16) | (g << 8) | r) >>> 0;
            }
          } else {
            for (let x = px0; x <= px1; x++) {
              const tx0 = (x + 0.5 - cxOff) * invS;
              const tx = tx0 < 0 ? 0 : tx0 > 1 ? 1 : tx0;
              const ar = lr + (rr - lr) * tx, ag = lg + (rg - lg) * tx, ab = lb + (rb - lb) * tx;
              if (ar + ag + ab < 1) continue;
              const idx = row + x, cc = buf32[idx];
              const rSum = (cc & 255) + ar, gSum = ((cc >>> 8) & 255) + ag, bSum = ((cc >>> 16) & 255) + ab;
              const r = rSum >= 255 ? 255 : rSum | 0;
              const g = gSum >= 255 ? 255 : gSum | 0;
              const bl = bSum >= 255 ? 255 : bSum | 0;
              buf32[idx] = ((255 << 24) | (bl << 16) | (g << 8) | r) >>> 0;
            }
          }
        }
      }
    }
  }

  /** Separable [1 2 1]/4 blur over cells [i0..i1]×[j0..j1], clamped edges. */
  private blur(a: Float32Array, i0: number, i1: number, j0: number, j1: number): void {
    const cw = this.cw, ch = this.ch, t = this.tmp;
    for (let j = Math.max(0, j0 - 1); j <= Math.min(ch - 1, j1 + 1); j++) {
      const r = j * cw;
      for (let i = i0; i <= i1; i++) {
        const l = i > 0 ? a[r + i - 1] : a[r + i], rr = i < cw - 1 ? a[r + i + 1] : a[r + i];
        t[r + i] = (l + 2 * a[r + i] + rr) * 0.25;
      }
    }
    for (let j = j0; j <= j1; j++) {
      const u = (j > 0 ? j - 1 : j) * cw, m = j * cw, d = (j < ch - 1 ? j + 1 : j) * cw;
      for (let i = i0; i <= i1; i++) a[m + i] = (t[u + i] + 2 * t[m + i] + t[d + i]) * 0.25;
    }
  }
}

function clamp8(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}
