/**
 * Platform-neutral pixel painter & backend interface shared by all Cairn Arcade
 * renderers on both desktop (HTML5 Canvas2D) and mobile (Skia).
 */

import { ADVANCE, clip, fontAtlasPixels, glyphIndices, textWidth, wrap } from "./font";
import { clamp } from "./kinds";
import type { Model } from "./models";
import type { Framebuffer3D } from "./raster3d";
import { CHUNK, MARGIN, chunkTop, visibleChunks, type Terrain } from "./terrain";
import type { ActionPillOpts, CompassCam, CompassMarker, PillOpts, Rect, SpeechOpts } from "./ui";

export const INK = "#0a0f1e";
export const FIRE = ["#ffffff", "#fff2a0", "#ffb347", "#ef5a24", "#7a3a2a"];

export interface StackOptions {
  k?: number;
  lift?: number;
  flash?: boolean;
  /** Draw each layer's 1px ink ring (default). Large set pieces turn it off: on a big face it reads as speckle. */
  outline?: boolean;
}

export interface AtlasHandle<Img = unknown> {
  readonly model: Model;
  readonly image: Img;
  readonly shadow: Img;
}

export interface PixelSurface<Img = unknown, Frame = unknown> {
  readonly W: number;
  readonly H: number;
  resize(width: number, height: number): void;
  clear(color: string): void;
  snapshot(): Frame;
  toImage(): Img;
  drawRect(x: number, y: number, w: number, h: number, color: string, alpha?: number): void;
  drawStrokeRect(x: number, y: number, w: number, h: number, color: string, alpha?: number): void;
  drawCircle(cx: number, cy: number, r: number, color: string, alpha?: number, stroke?: boolean): void;
  drawLine(x1: number, y1: number, x2: number, y2: number, color: string, alpha?: number): void;
  drawImage(img: Img, x: number, y: number, alpha?: number): void;
  drawImageRect(img: Img, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, alpha?: number): void;
  drawRGBA?(w: number, h: number, rgba: Uint8Array, dx: number, dy: number, dw: number, dh: number, alpha?: number): void;
  drawTintedImage(img: Img, x: number, y: number, color: string, alpha?: number): void;
  drawSprite(img: Img, sx: number, sy: number, w: number, h: number, tx: number, ty: number, ang: number, alpha?: number): void;
  drawStack(atlas: AtlasHandle<Img>, tx: number, ty: number, ang: number, opts?: StackOptions): void;
  drawShadow(atlas: AtlasHandle<Img>, tx: number, ty: number, ang: number, alpha: number, k: number): void;
  drawGlyphs(font: Img, indices: number[], x: number, y: number, k: number, color: string, alpha?: number): void;
  clipRect(x: number, y: number, w: number, h: number, fn: () => void): void;
}

export interface PixelBackend<Img = unknown, Frame = unknown> {
  createSurface(width: number, height: number): PixelSurface<Img, Frame>;
  makeImage(w: number, h: number, rgba: Uint8Array): Img;
  makeAtlas(m: Model): AtlasHandle<Img>;
}

export abstract class PixelPainter<Img = unknown, Frame = unknown> {
  protected readonly backend: PixelBackend<Img, Frame>;
  protected readonly surface: PixelSurface<Img, Frame>;
  private readonly fontImg: Img;
  private chunkImages = new Map<number, [Img, Img]>();
  private chunkGen = -1;
  private chunkW = -1;

  W: number;
  H: number;
  protected SX = 0;
  protected SY = 0;

  constructor(backend: PixelBackend<Img, Frame>, width: number, height: number) {
    this.backend = backend;
    this.W = width;
    this.H = height;
    this.surface = backend.createSurface(width, height);
    const f = fontAtlasPixels();
    this.fontImg = backend.makeImage(f.w, f.h, f.pixels);
  }

  resize(width: number, height: number): void {
    if (this.W === width && this.H === height) return;
    this.W = width;
    this.H = height;
    this.surface.resize(width, height);
  }

  protected makeImage(w: number, h: number, rgba: Uint8Array): Img {
    return this.backend.makeImage(w, h, rgba);
  }
  protected makeAtlas(m: Model): AtlasHandle<Img> {
    return this.backend.makeAtlas(m);
  }
  protected clear(color: string): void {
    this.surface.clear(color);
  }
  protected snapshot(): Frame {
    return this.surface.snapshot();
  }

  protected px(x: number, y: number, color: string, s = 1, alpha = 1): void {
    this.surface.drawRect(Math.round(x) + this.SX, Math.round(y) + this.SY, s, s, color, alpha);
  }
  protected rect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    this.surface.drawRect(x, y, w, h, color, alpha);
  }
  protected strokeRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    this.surface.drawStrokeRect(x, y, w, h, color, alpha);
  }
  protected circle(cx: number, cy: number, r: number, color: string, alpha = 1, stroke = false): void {
    this.surface.drawCircle(cx, cy, r, color, alpha, stroke);
  }
  protected line(x1: number, y1: number, x2: number, y2: number, color: string, alpha = 1): void {
    this.surface.drawLine(x1, y1, x2, y2, color, alpha);
  }
  protected band(y: number, h: number, alpha = 0.5): void {
    this.rect(0, y, this.W, h, INK, alpha);
  }
  protected image(img: Img, x: number, y: number, alpha = 1): void {
    this.surface.drawImage(img, x, y, alpha);
  }
  protected imageRect(img: Img, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, alpha = 1): void {
    this.surface.drawImageRect(img, sx, sy, sw, sh, dx, dy, dw, dh, alpha);
  }
  protected tintedImage(img: Img, x: number, y: number, color: string, alpha = 1): void {
    this.surface.drawTintedImage(img, x, y, color, alpha);
  }
  protected clip(x: number, y: number, w: number, h: number, fn: () => void): void {
    this.surface.clipRect(x, y, w, h, fn);
  }
  protected withShake(shake: number, calm: boolean, rand: () => number, fn: () => void): void {
    if (shake > 0 && !calm) {
      this.SX = Math.round((rand() * 2 - 1) * shake);
      this.SY = Math.round((rand() * 2 - 1) * shake);
    } else {
      this.SX = 0;
      this.SY = 0;
    }
    try {
      fn();
    } finally {
      this.SX = 0;
      this.SY = 0;
    }
  }
  protected blitFB(fb: Framebuffer3D, alpha = 1): void {
    if (this.surface.drawRGBA) {
      this.surface.drawRGBA(fb.w, fb.h, fb.rgba, 0, 0, this.W, this.H, alpha);
      return;
    }
    const img = this.makeImage(fb.w, fb.h, fb.rgba);
    this.imageRect(img, 0, 0, fb.w, fb.h, 0, 0, this.W, this.H, alpha);
  }
  protected pill(r: Rect, label: string, opts: PillOpts = {}): void {
    const active = !!opts.active;
    const bg = active ? (opts.activeBg ?? "#fff2a0") : (opts.bg ?? INK);
    const fg = active ? (opts.activeFg ?? INK) : (opts.fg ?? "#ffffff");
    this.rect(r.x, r.y, r.w, r.h, bg, active ? 1 : (opts.alpha ?? 0.85));
    if (opts.border) this.strokeRect(r.x, r.y, r.w, r.h, opts.border, opts.borderAlpha ?? 0.7);
    const msg = clip(label, Math.max(1, Math.floor((r.w - 4) / 4)));
    this.textC(msg, r.x + r.w / 2, opts.textY ?? (r.y + Math.max(2, Math.floor((r.h - 5) / 2))), fg, 1, null);
  }
  protected actionPill(r: Rect, label: string, subLabel: string | null = null, opts: ActionPillOpts = {}): void {
    this.rect(r.x, r.y, r.w, r.h, opts.bg ?? INK, opts.alpha ?? 0.88);
    this.strokeRect(r.x, r.y, r.w, r.h, opts.border ?? "#2ec4b6");
    const msg = clip(label, Math.max(1, Math.floor((r.w - 6) / 4)));
    if (subLabel) {
      this.textC(msg, r.x + r.w / 2, r.y + 4, opts.fg ?? "#ffffff");
      this.textC(clip(subLabel, Math.max(1, Math.floor((r.w - 6) / 4))), r.x + r.w / 2, r.y + 12, opts.subFg ?? "#a8f4e8", 1, null);
    } else {
      this.textC(msg, r.x + r.w / 2, r.y + Math.max(2, Math.floor((r.h - 5) / 2)), opts.fg ?? "#fff2a0");
    }
  }
  protected bar(x: number, y: number, w: number, h: number, frac: number, fg: string, bg = INK, border?: string): void {
    if (border) this.rect(x - 1, y - 1, w + 2, h + 2, border, 0.85);
    this.rect(x, y, w, h, bg);
    const fill = Math.round(w * clamp(frac, 0, 1));
    if (fill > 0) this.rect(x, y, fill, h, fg);
  }
  protected bannerBar(y: number, text: string, color = "#ffffff", alpha = 0.55, maxChars = 40, cx = this.W / 2): void {
    this.band(y - 2, 13, alpha);
    this.textC(clip(text, maxChars), cx, y + 2, color);
  }
  protected speechBubble(cx: number, y: number, text: string, opts: SpeechOpts = {}): void {
    const pad = opts.pad ?? 4;
    const h = opts.h ?? 11;
    const msg = clip(text, opts.maxChars ?? 30);
    const bw = textWidth(msg, 1) + pad * 2;
    const bx = clamp(Math.round(cx - bw / 2), 4, Math.max(4, this.W - bw - 4));
    this.rect(bx, y, bw, h, opts.bg ?? INK, opts.alpha ?? 0.85);
    if (opts.border) this.strokeRect(bx, y, bw, h, opts.border, opts.borderAlpha ?? 0.8);
    this.text(msg, bx + pad, y + Math.max(2, Math.floor((h - 5) / 2)), opts.fg ?? "#ffffff");
  }
  protected drawCompass(
    y: number,
    lx: number,
    rx: number,
    cam: CompassCam,
    markers: readonly CompassMarker[],
    heroX: number,
    heroY: number,
    calm: boolean,
    t: number,
    minDist = 0,
    labelThresh = 0.18,
  ): void {
    if (rx - lx < 24) return;
    const mid = (lx + rx) / 2;
    const half = (rx - lx) / 2 - 6;
    this.rect(lx, y + 3, rx - lx, 1, "#c7e4ff", 0.35);
    this.rect(Math.round(mid), y + 1, 1, 5, "#c7e4ff", 0.6);
    const ordered = [...markers].sort((a, b) => Number(!!a.hot) - Number(!!b.hot));
    for (const m of ordered) {
      const dx = m.x - heroX, dy = m.y - heroY;
      const d = Math.hypot(dx, dy);
      if (d < minDist) continue;
      const a = Math.atan2(dx * cam.rx + dy * cam.ry, dx * cam.fx + dy * cam.fy);
      const k = a / (Math.PI / 2);
      const edge = Math.abs(k) > 1;
      const px = Math.round(mid + clamp(k, -1, 1) * half);
      const col = m.col;
      const pulse = m.hot && !calm && ((t >> 4) & 1) ? 1 : 0;
      if (edge) {
        this.text(k < 0 ? "<" : ">", px - 1, y, col);
      } else {
        this.rect(px - 1 - pulse, y + 1 - pulse, 3 + pulse * 2, 5 + pulse * 2, col);
        this.px(px, y + 3, INK);
      }
      if (m.showLabel || m.hot || (!edge && Math.abs(k) < labelThresh)) {
        const lbx = clamp(px, lx + textWidth(m.label) / 2, rx - textWidth(m.label) / 2);
        this.textC(m.label, lbx, y + 8, col);
      }
    }
  }
  protected stack(atlas: AtlasHandle<Img>, x: number, y: number, ang: number, opts: StackOptions = {}): void {
    this.surface.drawStack(atlas, Math.round(x) + this.SX, Math.round(y) + this.SY, ang, opts);
  }
  protected shadow(atlas: AtlasHandle<Img>, x: number, y: number, ang: number, dx: number, dy: number, alpha = 0.3, k = 1): void {
    this.surface.drawShadow(atlas, Math.round(x + dx) + this.SX, Math.round(y + dy) + this.SY, ang, alpha, k);
  }
  protected sprite(img: Img, sx: number, sy: number, w: number, h: number, cx: number, cy: number, ang = 0, alpha = 1): void {
    this.surface.drawSprite(img, sx, sy, w, h, Math.round(cx) + this.SX, Math.round(cy) + this.SY, ang, alpha);
  }

  protected text(s: string, x: number, y: number, color: string, k = 1, shadow: string | null = INK): void {
    const idx = glyphIndices(s);
    if (!idx.length) return;
    if (shadow) this.surface.drawGlyphs(this.fontImg, idx, Math.round(x + k), Math.round(y + k), k, shadow);
    this.surface.drawGlyphs(this.fontImg, idx, Math.round(x), Math.round(y), k, color);
  }
  protected textC(s: string, cx: number, y: number, color: string, k = 1, shadow: string | null = INK): void {
    this.text(s, cx - textWidth(s, k) / 2, y, color, k, shadow);
  }
  protected textIn(s: string, cx: number, y: number, color: string, k = 1, pad = 2): void {
    const w = textWidth(s, k);
    this.text(s, Math.max(pad, Math.min(this.W - w - pad, cx - w / 2)), y, color, k);
  }

  protected drawTerrain(terrain: Terrain, gen: number, camR: number, ox: number, phase: 0 | 1): number[] {
    if (this.chunkGen !== gen || this.chunkW !== terrain.width) {
      this.chunkImages.clear();
      this.chunkGen = gen;
      this.chunkW = terrain.width;
    }
    const vis = visibleChunks(camR, this.H);
    for (const c of vis) {
      let imgs = this.chunkImages.get(c);
      if (!imgs) {
        const ch = terrain.chunk(c);
        imgs = [this.backend.makeImage(terrain.width, CHUNK, ch.pixels[0]), this.backend.makeImage(terrain.width, CHUNK, ch.pixels[1])];
        this.chunkImages.set(c, imgs);
      }
      this.surface.drawImage(imgs[phase], -MARGIN - ox, chunkTop(c, camR, this.H) + this.SY);
    }
    const lo = vis[0] ?? 0, hi = vis[vis.length - 1] ?? 0;
    for (const c of this.chunkImages.keys()) if (c < lo || c > hi) this.chunkImages.delete(c);
    terrain.evict(lo - 1, hi + 1);
    return vis;
  }

  static advance(k = 1): number {
    return ADVANCE * k;
  }
  static clip = clip;
  static wrap = wrap;
}
