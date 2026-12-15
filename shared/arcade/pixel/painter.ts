/**
 * Platform-neutral pixel painter & backend interface shared by all Cairn Arcade
 * renderers on both desktop (HTML5 Canvas2D) and mobile (Skia).
 */

import { ADVANCE, clip, fontAtlasPixels, glyphIndices, textWidth, wrap } from "./font";
import { clamp } from "./kinds";
import type { Model } from "./models";
import type { Framebuffer3D } from "./raster3d";
import { CHUNK, MARGIN, chunkTop, visibleChunks, type Terrain } from "./terrain";
import { shadeHex, tickerOffset, type ActionPillOpts, type BannerTickerOpts, type BevelBtnOpts, type BevelPanelOpts, type CompassCam, type CompassMarker, type PillOpts, type Rect, type SpeechOpts } from "./ui";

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
  /** Draw a named HUD image asset (e.g. "steam-logo"), returning true when loaded and drawn. */
  drawHudImage?(name: string, dx: number, dy: number, dw: number, dh: number, alpha?: number): boolean;
  /** Optional GPU 3D framebuffer path: renders recorded tris on WebGL2 and blits directly. Return true when handled. */
  drawFB?(fb: Framebuffer3D, dx: number, dy: number, dw: number, dh: number, alpha?: number): boolean;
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
  /**
   * Optional GPU post stage (mobile Skia): the renderer blits the raw 3D
   * framebuffer first, then the backend applies bloom/vignette/grain on the
   * GPU. Return true when handled; false (or throw) falls back to the CPU
   * `PostFx` path. Backends without this (Canvas2D, bench) always use CPU.
   */
  postProcess?(surface: PixelSurface<Img, Frame>, opts: GpuPostOpts): boolean;
}

/** Post settings for the GPU path; mirrors `PostSettings` (post.ts). */
export interface GpuPostOpts {
  bloom: number;
  vignette: number;
  /** 0 = off, otherwise the grain dot count (CPU parity). */
  grain: number;
  seed: number;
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
    if (this.surface.drawFB && this.surface.drawFB(fb, 0, 0, this.W, this.H, alpha)) {
      return;
    }
    if (this.surface.drawRGBA) {
      this.surface.drawRGBA(fb.w, fb.h, fb.rgba, 0, 0, this.W, this.H, alpha);
      return;
    }
    const img = this.makeImage(fb.w, fb.h, fb.rgba);
    this.imageRect(img, 0, 0, fb.w, fb.h, 0, 0, this.W, this.H, alpha);
  }
  /** Fill a rectangle with `cut`-px pixel-chamfered corners. */
  private chamferFill(x: number, y: number, w: number, h: number, cut: number, color: string, alpha = 1): void {
    const c = Math.max(0, Math.min(cut, Math.floor((w - 2) / 2), Math.floor((h - 2) / 2)));
    if (c <= 0) {
      this.rect(x, y, w, h, color, alpha);
      return;
    }
    for (let i = 0; i < c; i++) {
      const inset = c - i;
      this.rect(x + inset, y + i, w - inset * 2, 1, color, alpha);
      this.rect(x + inset, y + h - 1 - i, w - inset * 2, 1, color, alpha);
    }
    this.rect(x, y + c, w, h - c * 2, color, alpha);
  }
  /** Draw an embedded light 3D keycap badge inside a button face; returns edge coordinate just inside the chip. */
  private drawKeyBadge(bx: number, by: number, bw: number, bh: number, label: string, alpha: number): void {
    this.rect(bx, by, bw, bh, INK, alpha);
    if (bw > 2 && bh > 3) {
      this.rect(bx + 1, by + bh - 2, bw - 2, 1, "#8c9ab8", alpha);
      this.rect(bx + 1, by + 1, bw - 2, Math.max(1, bh - 3), "#eef3fc", alpha);
      this.rect(bx + 1, by + 1, bw - 2, 1, "#ffffff", alpha);
    }
    this.text(label, bx + 2, by + Math.max(1, Math.floor((bh - 5) / 2)), INK, 1, null);
  }
  /** Draw a pseudo-3D raised beveled card/panel with chamfered corners, drop shadow, inner highlight, and optional accent strip. */
  protected bevelPanel(r: Rect, opts: BevelPanelOpts = {}): void {
    const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h);
    if (w < 4 || h < 4) return;
    const alpha = opts.alpha ?? 0.96;
    const bg = opts.bg ?? "#12192b";
    const cut = opts.cut ?? 1;
    if (opts.shadow !== false) this.chamferFill(x + 2, y + 3, w, h, cut, INK, 0.45 * alpha);
    this.chamferFill(x, y, w, h, cut, INK, alpha);
    if (w > 2 && h > 2) {
      const inCut = Math.max(0, cut - 1);
      this.chamferFill(x + 1, y + 1, w - 2, h - 2, inCut, bg, alpha);
      this.rect(x + 1 + inCut, y + 1, Math.max(1, w - 2 - inCut * 2), 1, "#ffffff", 0.16 * alpha);
      this.rect(x + 1 + inCut, y + h - 2, Math.max(1, w - 2 - inCut * 2), 1, shadeHex(bg, 0.55), alpha);
    }
    if (opts.border) {
      const topW = Math.max(1, w - cut * 2);
      const sideH = Math.max(1, h - cut * 2);
      this.rect(x + cut, y, topW, 1, opts.border, alpha);
      this.rect(x + cut, y + h - 1, topW, 1, opts.border, alpha);
      this.rect(x, y + cut, 1, sideH, opts.border, alpha);
      this.rect(x + w - 1, y + cut, 1, sideH, opts.border, alpha);
      if (cut >= 1) {
        this.rect(x + 1, y + 1, 1, 1, opts.border, alpha);
        this.rect(x + w - 2, y + 1, 1, 1, opts.border, alpha);
        this.rect(x + 1, y + h - 2, 1, 1, opts.border, alpha);
        this.rect(x + w - 2, y + h - 2, 1, 1, opts.border, alpha);
      }
    }
    if (opts.accentBar && w > 2 && h > 3) {
      const barIn = Math.max(1, cut);
      this.rect(x + barIn, y + 1, Math.max(1, w - barIn * 2), 2, opts.accentBar, alpha);
    }
  }
  /** Draw a tactile pseudo-3D pixel button (`chamfer`, `pill`, or `dome`) with coloured skirt, catchlights, and optional keycap badge. */
  protected bevelButton(r: Rect, label: string, opts: BevelBtnOpts = {}): void {
    const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h);
    if (w < 4 || h < 5) return;
    const shape = opts.shape ?? "chamfer";
    const disabled = Boolean(opts.disabled);
    const active = Boolean(opts.active) && !disabled;
    const pulse = Boolean(opts.pulse) && !disabled;
    const alpha = opts.alpha ?? 0.97;
    const defaultDepth = shape === "pill" ? (h >= 15 ? 2 : 1) : shape === "dome" ? 3 : h <= 13 ? 2 : 3;
    const baseDepth = opts.depth ?? defaultDepth;
    const depth = disabled ? 1 : Math.min(Math.max(1, baseDepth), Math.max(1, h - 5));
    const pressY = active && h > 10 ? 1 : 0;
    const faceBg = disabled ? "#222a3d" : (opts.bg ?? (active ? "#3a5a84" : "#283f66"));
    const skirtBg = shadeHex(faceBg, 0.58);
    const accent = disabled ? "#4e5974" : (opts.accent ?? "#52d1f7");
    const rimCol = pulse ? "#fff2a0" : accent;
    const fg = disabled ? "#828da8" : (opts.fg ?? (active ? "#fff2a0" : "#ffffff"));
    const shadow = disabled || fg === INK ? null : INK;

    if (shape === "dome") {
      const cx = Math.round(x + w / 2), cy = Math.round(y + h / 2);
      const rr = Math.max(4, Math.floor(Math.min(w, h) / 2) - 1);
      const lift = disabled ? 1 : active ? 0 : Math.min(3, depth);
      const faceCy = cy + 1 - lift;
      if (!active) this.circle(cx + 1, cy + 2, rr, INK, 0.45 * alpha);
      this.circle(cx, cy + 1, rr, INK, alpha);
      if (lift > 0) {
        this.circle(cx, cy, rr - 1, skirtBg, alpha);
        if (lift > 1) this.circle(cx, cy - 1, rr - 1, skirtBg, alpha);
      }
      this.circle(cx, faceCy, rr, INK, alpha, true);
      this.circle(cx, faceCy, Math.max(2, rr - 1), faceBg, alpha);
      this.circle(cx, faceCy, Math.max(2, rr - 1), rimCol, (disabled ? 0.55 : 0.94) * alpha, true);
      if (rr >= 8 && !disabled) {
        this.circle(cx - Math.round(rr * 0.22), faceCy - Math.round(rr * 0.34), Math.max(2, Math.floor(rr * 0.3)), "#ffffff", (pulse ? 0.28 : 0.16) * alpha);
        this.rect(cx - Math.round(rr * 0.38), faceCy - Math.round(rr * 0.42), 2, 2, "#ffffff", (pulse ? 0.72 : 0.48) * alpha);
      }
      const maxCh = Math.max(1, Math.floor((rr * 2 - 4) / 4));
      const msg = clip(label, maxCh);
      if (opts.subLabel) {
        this.textC(msg, cx, faceCy - 6, fg, 1, shadow);
        this.textC(clip(opts.subLabel, maxCh), cx, faceCy + 2, disabled ? "#646e84" : (opts.subFg ?? "#d2ecff"), 1, null);
      } else {
        this.textC(msg, cx, faceCy - 2, fg, 1, shadow);
      }
      return;
    }

    const cut = shape === "pill" ? (h >= 13 ? 2 : 1) : (h >= 18 ? 2 : 1);
    const lipH = shape === "pill" && active ? 0 : Math.max(1, depth - pressY);
    const fy = y + 1 + pressY;
    const fw = Math.max(1, w - 2);
    const fh = Math.max(3, h - 2 - lipH - pressY);
    const inCut = Math.max(0, cut - 1);

    if (shape === "pill") {
      if (!active) this.rect(x + cut, y + h, Math.max(1, w - cut * 2), 1, INK, 0.42 * alpha);
      this.chamferFill(x, y, w, h, cut, INK, alpha);
    } else {
      if (!active) this.chamferFill(x + 1, y + 2, w, h, cut, INK, 0.45 * alpha);
      this.chamferFill(x, y + pressY, w, h - pressY, cut, INK, alpha);
    }

    if (lipH > 0) this.chamferFill(x + 1, fy, fw, Math.max(3, h - 2 - pressY), inCut, skirtBg, alpha);
    this.chamferFill(x + 1, fy, fw, fh, inCut, faceBg, alpha);

    // Accent top bevel & corner highlights so raised buttons read crisply off dark panels
    if (opts.accent || pulse) {
      const topRimW = Math.max(1, w - cut * 2);
      this.rect(x + cut, y + pressY, topRimW, 1, rimCol, alpha);
      if (shape === "chamfer") {
        if (cut >= 2 && fh > 2) {
          this.rect(x + 1, fy, 1, 1, rimCol, 0.9 * alpha);
          this.rect(x + w - 2, fy, 1, 1, rimCol, 0.9 * alpha);
        }
        const sideH = Math.max(1, h - cut * 2 - lipH - pressY);
        if (sideH > 0) {
          this.rect(x, y + cut + pressY, 1, sideH, rimCol, 0.85 * alpha);
          this.rect(x + w - 1, y + cut + pressY, 1, sideH, rimCol, 0.85 * alpha);
        }
      }
    }

    // Inner specular catchlight & lower edge bevel on top face
    const catchW = Math.max(1, fw - inCut * 2);
    this.rect(x + 1 + inCut, fy, catchW, 1, "#ffffff", (pulse ? 0.52 : active ? 0.25 : 0.34) * alpha);
    if (!active && !disabled) {
      this.rect(x + 1 + inCut, fy, Math.min(4, catchW), 1, "#ffffff", 0.58 * alpha);
      if (fh > 4) this.rect(x + 1 + inCut, fy + fh - 1, catchW, 1, shadeHex(faceBg, 0.78), alpha);
    }
    if (fh > 3 && shape === "chamfer") this.rect(x + 1, fy + Math.max(1, inCut), 1, Math.max(1, fh - inCut * 2), "#ffffff", 0.16 * alpha);

    // Optional embedded keycap badge (`1`/`2` on left, `E`/`SPC`/`ESC`/`R` on right)
    const kb = !disabled ? (opts.keyBadge ?? null) : null;
    const kbW = kb ? kb.length * 4 + 4 : 0;
    const canBadge = Boolean(kb && fw >= kbW + 20 && fh >= 8);
    let textL = x + 3 + inCut;
    let textR = x + w - 3 - inCut;
    if (canBadge && kb) {
      const badgeLeft = /^[1-9]$/.test(kb);
      const bh = Math.min(10, Math.max(8, fh - 2));
      const by = Math.round(fy + (fh - bh) / 2);
      const bx = badgeLeft ? x + 2 + inCut : x + w - 2 - inCut - kbW;
      this.drawKeyBadge(bx, by, kbW, bh, kb, alpha);
      if (badgeLeft) textL = bx + kbW + 2;
      else textR = bx - 2;
    }

    const textCx = (textL + textR) / 2;
    const maxCh = Math.max(1, Math.floor((textR - textL) / 4));
    const msg = clip(label, maxCh);
    if (opts.subLabel) {
      const ly = fh >= 16 ? Math.round(fy + Math.max(1, (fh - 13) / 2)) : fy + 1;
      this.textC(msg, textCx, ly, fg, 1, shadow);
      this.textC(clip(opts.subLabel, maxCh), textCx, ly + 8, disabled ? "#646e84" : (opts.subFg ?? "#d0ebff"), 1, null);
    } else {
      const ly = opts.textY ?? Math.round(fy + Math.max(1, (fh - 5) / 2));
      this.textC(msg, textCx, ly, fg, 1, shadow);
    }
  }
  protected pill(r: Rect, label: string, opts: PillOpts = {}): void {
    const active = !!opts.active;
    this.bevelButton(r, label, {
      shape: "pill",
      bg: active ? (opts.activeBg ?? "#f5df78") : (opts.bg ?? "#263d66"),
      fg: active ? (opts.activeFg ?? INK) : (opts.fg ?? "#ffffff"),
      accent: opts.border ?? (active ? "#fff2a0" : "#6ea6f0"),
      active,
      alpha: active ? 1 : (opts.alpha ?? 0.94),
      textY: opts.textY,
      depth: 2,
    });
  }
  protected actionPill(r: Rect, label: string, subLabel: string | null = null, opts: ActionPillOpts = {}): void {
    this.bevelButton(r, label, {
      shape: "chamfer",
      bg: opts.bg ?? "#1e5d6e",
      fg: opts.fg ?? (subLabel ? "#ffffff" : "#fff2a0"),
      subFg: opts.subFg ?? "#b8fff5",
      subLabel,
      accent: opts.border ?? "#42e3d0",
      keyBadge: opts.keyBadge,
      alpha: opts.alpha ?? 0.96,
      depth: 3,
    });
  }
  protected bar(x: number, y: number, w: number, h: number, frac: number, fg: string, bg = INK, border?: string): void {
    if (border) this.rect(x - 1, y - 1, w + 2, h + 2, border, 0.85);
    this.rect(x, y, w, h, bg);
    const fill = Math.round(w * clamp(frac, 0, 1));
    if (fill > 0) this.rect(x, y, fill, h, fg);
  }
  /** Draw text inside `availW`, scrolling news-ticker style when wider than its box. */
  protected tickerText(
    x: number,
    y: number,
    availW: number,
    text: string,
    color: string,
    elapsed: number,
    opts: { scale?: number; shadow?: string | null; calm?: boolean; loop?: boolean; center?: boolean } = {},
  ): void {
    const scale = opts.scale ?? 1;
    const shadow = opts.shadow === undefined ? INK : opts.shadow;
    const tw = textWidth(text, scale);
    if (tw <= availW) {
      if (opts.center) this.textC(text, x + availW / 2, y, color, scale, shadow);
      else this.text(text, x, y, color, scale, shadow);
      return;
    }
    const off = Math.round(tickerOffset(text, availW / scale, elapsed, !!opts.calm, !!opts.loop) * scale);
    this.clip(x, y - 1, availW, 6 * scale + 2, () => {
      this.text(text, x - off, y, color, scale, shadow);
    });
  }
  protected bannerBar(
    y: number,
    text: string,
    color = "#ffffff",
    alpha = 0.55,
    maxChars = 40,
    cx = this.W / 2,
    ticker?: BannerTickerOpts,
  ): void {
    this.band(y - 2, 13, alpha);
    const lx = ticker?.lx ?? 6;
    const rx = ticker?.rx ?? this.W - 6;
    const availW = Math.max(24, rx - lx);
    if (ticker || textWidth(text) > Math.max(maxChars * 4, availW)) {
      this.tickerText(lx, y + 2, availW, text, color, ticker?.elapsed ?? 0, {
        center: true,
        calm: ticker?.calm,
        loop: ticker?.loop,
      });
      return;
    }
    this.textC(clip(text, maxChars), cx, y + 2, color);
  }
  protected speechBubble(cx: number, y: number, text: string, opts: SpeechOpts = {}): void {
    const pad = opts.pad ?? 4;
    const h = opts.h ?? 11;
    const maxW = Math.max(24, Math.min(opts.maxWidth ?? (opts.maxChars ?? 30) * 4, this.W - 8 - pad * 2));
    const visW = Math.min(textWidth(text, 1), maxW);
    const bw = visW + pad * 2;
    const bx = clamp(Math.round(cx - bw / 2), 4, Math.max(4, this.W - bw - 4));
    this.rect(bx, y, bw, h, opts.bg ?? INK, opts.alpha ?? 0.85);
    if (opts.border) this.strokeRect(bx, y, bw, h, opts.border, opts.borderAlpha ?? 0.8);
    const ty = y + Math.max(2, Math.floor((h - 5) / 2));
    this.tickerText(bx + pad, ty, visW, text, opts.fg ?? "#ffffff", opts.elapsed ?? 0, {
      calm: opts.calm,
      loop: opts.loop,
    });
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
    const rank = (m: CompassMarker) => m.priority ? 2 : m.hot ? 1 : 0;
    const ordered = [...markers].sort((a, b) => rank(a) - rank(b));
    for (const m of ordered) {
      const dx = m.x - heroX, dy = m.y - heroY;
      const d = Math.hypot(dx, dy);
      if (d < minDist && !m.priority) continue;
      const a = d === 0 ? 0 : Math.atan2(dx * cam.rx + dy * cam.ry, dx * cam.fx + dy * cam.fy);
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
      if (m.priority || m.showLabel || m.hot || (!edge && Math.abs(k) < labelThresh)) {
        const lbx = clamp(px, lx + textWidth(m.label) / 2, rx - textWidth(m.label) / 2);
        if (m.priority) this.rect(Math.round(lbx - textWidth(m.label) / 2) - 1, y + 7, textWidth(m.label) + 2, 8, INK);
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

  protected text(s: string, x: number, y: number, color: string, k = 1, shadow: string | null = INK, alpha = 1): void {
    const idx = glyphIndices(s);
    if (!idx.length) return;
    if (shadow) this.surface.drawGlyphs(this.fontImg, idx, Math.round(x + k), Math.round(y + k), k, shadow, alpha);
    this.surface.drawGlyphs(this.fontImg, idx, Math.round(x), Math.round(y), k, color, alpha);
  }
  protected textC(s: string, cx: number, y: number, color: string, k = 1, shadow: string | null = INK): void {
    this.text(s, cx - textWidth(s, k) / 2, y, color, k, shadow);
  }
  protected hudImage(name: string, dx: number, dy: number, dw: number, dh: number, alpha = 1): boolean {
    return this.surface.drawHudImage?.(name, dx, dy, dw, dh, alpha) ?? false;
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
