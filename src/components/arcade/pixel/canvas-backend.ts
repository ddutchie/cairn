import { createHdrCanvasContext, resizeHdrBuffer } from "./canvas-hdr";
/**
 * HTML5 Canvas2D PixelBackend for desktop Cairn Arcade.
 * Adapts @cairn/shared/arcade PixelBackend<HTMLCanvasElement, void> to an
 * offscreen or live 2D canvas with nearest-neighbour rendering.
 */

import { ACOUSTIC_GRID, MAX_ECHO_MS, strongestReflection, type AcousticPoint, type AcousticProbe } from "@cairn/shared/arcade/pixel/acoustics";
import { ADVANCE, GLYPH_H, GLYPH_W } from "@cairn/shared/arcade/pixel/font";
import { arcadeFx, DEBUG3D_VIEWS, QUALITY_TIERS, renderScale, res3dScale } from "@cairn/shared/arcade/pixel/fx-settings";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import type { AtlasHandle, PixelBackend, PixelSurface, StackOptions } from "@cairn/shared/arcade/pixel/painter";
import { createBrowserTerrainBackground } from "./browser-terrain";
import type { TerrainBackground } from "@cairn/shared/arcade/little-fire/passes/terrain-work";
import type { Framebuffer3D, Mesh3D, PortTerrainChunk } from "@cairn/shared/arcade/pixel/raster3d";
import { bakePortSoup, createPortSoupScratch, portRig } from "@cairn/shared/arcade/gpu/port";
import { makePortRenderer, type PortRenderer } from "@cairn/shared/arcade/gpu/shaders";

function mkCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Which raster path the last 3D frame took (for harness status + debugging). */
let lastGpuPath: "gpu" | "cpu" = "cpu";
/** Last frame's GPU render census (draw calls, tris, hardware GPU ms, GL submit+blit ms) for the profiler HUD. */
let lastGpuCalls = 0;
let lastGpuTris = 0;
let lastGpuMs: number | null = null;
let lastGlMs: number | null = null;
/** Triangle data sent to the GPU by the last frame: 90 floats a triangle. */
let lastUploadKb = 0;
const TRI_KB = (90 * 4) / 1024;
export const gpuRenderStats = (): { calls: number; tris: number; gpuMs: number | null; glMs: number | null; uploadKb: number } => ({
  calls: lastGpuCalls,
  tris: lastGpuTris,
  gpuMs: lastGpuMs,
  glMs: lastGlMs,
  uploadKb: lastUploadKb,
});
/** Pass audit (arcade-play harness): per-pass GPU timing plus mute bits, see `PortRenderer.setAudit`. */
let gpuAudit: { on: boolean; mute: number } = { on: false, mute: 0 };
let lastPassMs: Record<string, number> | null = null;
export const setGpuAudit = (on: boolean, mute = 0): void => {
  gpuAudit = { on, mute };
};
/** Averaged GPU ms per pass while the audit is on, else null. */
export const gpuPassMs = (): Record<string, number> | null => lastPassMs;
/** The audit as last set, so a caller that changes it can put it back. */
export const gpuAuditState = (): { on: boolean; mute: number } => ({ ...gpuAudit });
/** Whether the last 3D frame kept its history in half-float (else 8-bit); null before one. */
let lastHdr: boolean | null = null;
export const gpuHdrTargets = (): boolean | null => lastHdr;
/** The 3D context of the last backend that drew, for `gpuSync`. */
let lastGl: WebGL2RenderingContext | null = null;
const syncPixel = new Uint8Array(4);
/**
 * Block until the GPU has finished everything sent so far: a one-pixel read
 * has to wait for it. The benchmark times with this where there are no timer
 * queries (Safari, so every phone). False when there is no 3D context.
 */
export const gpuSync = (): boolean => {
  if (!lastGl || lastGl.isContextLost()) return false;
  lastGl.readPixels(0, 0, 1, 1, lastGl.RGBA, lastGl.UNSIGNED_BYTE, syncPixel);
  return true;
};
/** Why the CPU path is active (null-context, init exception, …). */
let lastGpuNote = "startup";
let gpuWarned = false;
export const gpuPath = (): "gpu" | "cpu" => lastGpuPath;
export const gpuNote = (): string => lastGpuNote;
function noteCpu(reason: string): void {
  lastGpuPath = "cpu";
  lastGpuNote = reason;
  if (!gpuWarned) {
    gpuWarned = true;
    console.warn(`[arcade] CPU fallback: ${reason}`);
  }
}

function rgbaToCanvas(w: number, h: number, rgba: Uint8Array): HTMLCanvasElement {
  const c = mkCanvas(w, h);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const img = ctx.createImageData(w, h);
  img.data.set(rgba);
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeStackAtlas(m: Model): AtlasHandle<HTMLCanvasElement> {
  const rowH = m.d;
  const totalH = rowH * m.h * 3;
  const packed = new Uint8Array(m.w * totalH * 4);
  const sliceBytes = m.w * rowH * 4;
  for (let z = 0; z < m.h; z++) {
    packed.set(m.outline[z], z * sliceBytes);
    packed.set(m.layers[z], (m.h + z) * sliceBytes);
    packed.set(m.flash[z], (2 * m.h + z) * sliceBytes);
  }
  return {
    model: m,
    image: rgbaToCanvas(m.w, totalH, packed),
    shadow: rgbaToCanvas(m.w, m.d, m.shadow),
  };
}

export interface NativeHdrFrameSink {
  enabled(): boolean;
  ready(): boolean;
  receive(pixels: Uint8Array, w: number, h: number, rect: DOMRectReadOnly, readMS: number): void;
}

class CanvasPixelSurface implements PixelSurface<HTMLCanvasElement, void> {
  W: number;
  H: number;
  private readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private readonly tintedFonts = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
  private readonly tintScratch = mkCanvas(1, 1);
  private rgbaScratch: HTMLCanvasElement | null = null;
  private rgbaCtx: CanvasRenderingContext2D | null = null;
  private rgbaImg: ImageData | null = null;
  private readonly gpu3DEnabled: boolean;
  private glCanvas: HTMLCanvasElement | null = null;
  private glRen: PortRenderer | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private glFailed = false;
  private acousticDebug: { probe: AcousticProbe; samples: Uint8Array; result: ReturnType<typeof strongestReflection> } | null = null;
  private readonly bakeScratch = createPortSoupScratch();
  private readonly staticBakeScratch = createPortSoupScratch();
  private lastStaticKey = "";
  private lastStaticVersion = -1;
  private lastStaticTris = 0;
  private terrainBackground: TerrainBackground | null | undefined;
  private terrainChunks = new Map<string, PortTerrainChunk>();
  private lastCalls = 0;
  private lastTris = 0;
  private residentMeshMap = new WeakMap<Mesh3D, { id: number; triCount: number; data: Float32Array; count: number }>();
  private residentMeshNextId = 1;
  private activeResidentBatches: Array<{ id: number; triCount: number; data: Float32Array; count: number }> = [];
  private activeFb: Framebuffer3D | null = null;

  private readonly captureResidentMesh = (
    mesh: Mesh3D,
    transform: ArrayLike<number>,
    tint: number,
    emit: number | undefined,
    sunMul: number,
    lit: boolean,
    swayX = 0,
    swayY = 0,
    swayZ = 0,
    swayWeightScale = 0,
    spec = 0,
    shin = 0,
  ): boolean => {
    const ren = this.glRen;
    if (!ren?.uploadResidentMesh) return false;
    const tris = mesh.tris;
    const triCount = tris.length;
    if (triCount === 0) return true;
    let entry = this.residentMeshMap.get(mesh);
    if (!entry) {
      const verts = new Float32Array(triCount * 36);
      const swayW = mesh.sway;
      for (let i = 0; i < triCount; i++) {
        const t = tris[i];
        const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
        const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-6) { nx /= nLen; ny /= nLen; nz /= nLen; }
        else { nx = 0; ny = 0; nz = 1; }
        const em = t.emit ?? 0, finish = t.finish ?? 0;
        const wa = swayW ? swayW[i * 3] : -1;
        const wb = swayW ? swayW[i * 3 + 1] : -1;
        const wc = swayW ? swayW[i * 3 + 2] : -1;
        const o = i * 36;
        verts[o] = t.ax; verts[o + 1] = t.ay; verts[o + 2] = t.az;
        verts[o + 3] = nx; verts[o + 4] = ny; verts[o + 5] = nz;
        verts[o + 6] = t.r; verts[o + 7] = t.g; verts[o + 8] = t.b;
        verts[o + 9] = em; verts[o + 10] = wa; verts[o + 11] = finish;
        verts[o + 12] = t.bx; verts[o + 13] = t.by; verts[o + 14] = t.bz;
        verts[o + 15] = nx; verts[o + 16] = ny; verts[o + 17] = nz;
        verts[o + 18] = t.r; verts[o + 19] = t.g; verts[o + 20] = t.b;
        verts[o + 21] = em; verts[o + 22] = wb; verts[o + 23] = finish;
        verts[o + 24] = t.cx; verts[o + 25] = t.cy; verts[o + 26] = t.cz;
        verts[o + 27] = nx; verts[o + 28] = ny; verts[o + 29] = nz;
        verts[o + 30] = t.r; verts[o + 31] = t.g; verts[o + 32] = t.b;
        verts[o + 33] = em; verts[o + 34] = wc; verts[o + 35] = finish;
      }
      const id = this.residentMeshNextId++;
      ren.uploadResidentMesh(id, verts, triCount);
      entry = { id, triCount, data: new Float32Array(28 * 8), count: 0 };
      this.residentMeshMap.set(mesh, entry);
    }
    if (entry.count === 0) this.activeResidentBatches.push(entry);
    const off = entry.count * 28;
    if (off + 28 > entry.data.length) {
      const next = new Float32Array(entry.data.length * 2);
      next.set(entry.data);
      entry.data = next;
    }
    const d = entry.data;
    const fb = this.activeFb;
    for (let k = 0; k < 12; k++) d[off + k] = transform[k];
    d[off + 12] = tint;
    d[off + 13] = emit ?? -1;
    d[off + 14] = sunMul;
    d[off + 15] = lit ? 1 : 0;
    d[off + 16] = swayX;
    d[off + 17] = swayY;
    d[off + 18] = swayZ;
    d[off + 19] = swayWeightScale;
    d[off + 20] = spec;
    d[off + 21] = shin;
    d[off + 22] = 0;
    d[off + 23] = 0;
    d[off + 24] = fb ? fb.motionX : 0;
    d[off + 25] = fb ? fb.motionY : 0;
    d[off + 26] = fb ? fb.motionZ : 0;
    d[off + 27] = 0;
    entry.count++;
    return true;
  };

  private readonly hdrDisplay: MediaQueryList | null;
  private hdrBuffer = false;
  private hdrPixels: Uint8Array | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    width: number,
    height: number,
    gpu3D = true,
    hdr = false,
    private readonly nativeHdr?: NativeHdrFrameSink,
    private readonly screenScale?: () => number,
    private readonly shaderTimeSeconds?: number,
  ) {
    this.canvas = canvas;
    this.gpu3DEnabled = gpu3D;
    this.W = width;
    this.H = height;
    const hdrContext = hdr && gpu3D ? createHdrCanvasContext(canvas) : null;
    const ctx = hdrContext ?? canvas.getContext("2d");
    this.hdrDisplay = hdrContext ? matchMedia("(dynamic-range: high)") : null;
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.applySize(1);
  }

  /**
   * Canvas pixels per game pixel: 1, or what the 3D pixels setting asks for
   * in a 3D game. The 2D drawing is scaled up by the same factor, with no
   * smoothing, so it stays chunky; only the 3D gains the detail.
   */
  private outK = 1;

  private wantOutK(): number {
    const fx = arcadeFx();
    const res = this.glCanvas ? res3dScale(fx.res3d, fx.crisp) : 1;
    const screen = this.screenK();
    if (!screen || !this.glCanvas) return res;
    // The host shows each game pixel as `screen` device pixels. Full 3D pixels
    // draw at that density, so the page shows the canvas 1:1. Coarser 3D
    // pixels stay coarse when they divide the screen evenly (the page then
    // enlarges them by a whole number, nearest neighbour); otherwise they
    // draw at the screen's density too, rather than at uneven sizes.
    if (fx.res3d === "full" && fx.crisp) return screen;
    return screen % res === 0 ? res : screen;
  }

  /** Device pixels per game pixel when the host fits the canvas to whole screen pixels, else 0. */
  private screenK(): number {
    const k = this.screenScale?.() ?? 0;
    return Number.isInteger(k) && k >= 1 ? k : 0;
  }

  /** Size the canvas for `k` and reset the drawing state a resize clears. */
  private applySize(k: number): void {
    this.outK = k;
    this.canvas.width = this.W * k;
    this.canvas.height = this.H * k;
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.setTransform(k, 0, 0, k, 0, 0);
    // Keep pixels square-edged when each covers a whole number of screen
    // pixels (Double on the Duo's outer screen: 3); otherwise let the page smooth them.
    const perPx = (this.canvas.clientWidth * (window.devicePixelRatio || 1)) / this.canvas.width;
    const whole = k === 1 || !(perPx > 0) || Math.abs(perPx - Math.round(perPx)) < 0.02;
    this.canvas.style.imageRendering = whole ? "pixelated" : "auto";
  }

  /** Follow a 3D pixels or Crisp change. Resizing clears the canvas, so mid-frame it costs that one frame. */
  private syncOutK(): void {
    const k = this.wantOutK();
    if (k !== this.outK || this.canvas.width !== this.W * k || this.canvas.height !== this.H * k) this.applySize(k);
  }

  /** `setTransform` in game pixels, on top of the output scale. */
  private xf(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const k = this.outK;
    this.ctx.setTransform(a * k, b * k, c * k, d * k, e * k, f * k);
  }

  resize(width: number, height: number): void {
    const k = this.wantOutK();
    if (this.W === width && this.H === height && this.outK === k && this.canvas.width === width * k && this.canvas.height === height * k) return;
    this.W = width;
    this.H = height;
    this.applySize(k);
  }

  clear(color: string): void {
    this.syncOutK();
    this.ctx.globalAlpha = 1;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, this.W, this.H);
  }

  snapshot(): void {
    // Draws straight into the bound target canvas.
  }

  toImage(): HTMLCanvasElement {
    return this.canvas;
  }

  drawRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, w, h);
    this.ctx.globalAlpha = 1;
  }

  drawStrokeRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = 1;
    this.ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.max(0, Math.round(w) - 1), Math.max(0, Math.round(h) - 1));
    this.ctx.globalAlpha = 1;
  }

  drawCircle(cx: number, cy: number, r: number, color: string, alpha = 1, stroke = false): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.beginPath();
    this.ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
    if (stroke) {
      this.ctx.strokeStyle = color;
      this.ctx.lineWidth = 1;
      this.ctx.stroke();
    } else {
      this.ctx.fillStyle = color;
      this.ctx.fill();
    }
    this.ctx.globalAlpha = 1;
  }

  drawLine(x1: number, y1: number, x2: number, y2: number, color: string, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = 1;
    this.ctx.beginPath();
    this.ctx.moveTo(x1 + 0.5, y1 + 0.5);
    this.ctx.lineTo(x2 + 0.5, y2 + 0.5);
    this.ctx.stroke();
    this.ctx.globalAlpha = 1;
  }

  drawImage(img: HTMLCanvasElement, x: number, y: number, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, Math.round(x), Math.round(y));
    this.ctx.globalAlpha = 1;
  }

  drawImageRect(
    img: HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    alpha = 1,
  ): void {
    if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    this.ctx.globalAlpha = 1;
  }

  drawRGBA(w: number, h: number, rgba: Uint8Array, dx: number, dy: number, dw: number, dh: number, alpha = 1): void {
    if (w <= 0 || h <= 0 || dw <= 0 || dh <= 0) return;
    if (!this.rgbaScratch || this.rgbaScratch.width !== w || this.rgbaScratch.height !== h) {
      this.rgbaScratch = mkCanvas(w, h);
      this.rgbaCtx = this.rgbaScratch.getContext("2d")!;
      this.rgbaImg = this.rgbaCtx.createImageData(w, h);
    }
    this.rgbaImg!.data.set(rgba);
    this.rgbaCtx!.putImageData(this.rgbaImg!, 0, 0);
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(this.rgbaScratch, 0, 0, w, h, dx, dy, dw, dh);
    this.ctx.globalAlpha = 1;
  }

  private static hudImages = new Map<string, HTMLImageElement | "loading" | "error">();

  drawHudImage(name: string, dx: number, dy: number, dw: number, dh: number, alpha = 1): boolean {
    if (dw <= 0 || dh <= 0 || typeof Image === "undefined") return false;
    const cached = CanvasPixelSurface.hudImages.get(name);
    if (cached === "loading" || cached === "error") return false;
    if (cached) {
      if (!cached.complete || cached.naturalWidth <= 0) return false;
      this.ctx.globalAlpha = alpha;
      this.ctx.drawImage(cached, dx, dy, dw, dh);
      this.ctx.globalAlpha = 1;
      return true;
    }
    const assets = (globalThis as { __arcadeHudAssets?: Record<string, string> }).__arcadeHudAssets;
    const src = assets?.[name] ?? `./${name}.png`;
    CanvasPixelSurface.hudImages.set(name, "loading");
    const img = new Image();
    img.onload = () => CanvasPixelSurface.hudImages.set(name, img);
    img.onerror = () => CanvasPixelSurface.hudImages.set(name, "error");
    img.src = src;
    return false;
  }

  private ensureGpu(w: number, h: number): PortRenderer | null {
    if (!this.gpu3DEnabled || this.glFailed) {
      if (!this.gpu3DEnabled) noteCpu("gpu3D disabled (?cpu=1)");
      return null;
    }
    if (!this.glCanvas) {
      try {
        const c = mkCanvas(w, h);
        const gl = c.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: false }) as WebGL2RenderingContext | null;
        if (!gl) {
          this.glFailed = true;
          let hint = "browser gave no WebGL2 context (GPU blocklisted or software GL disabled)";
          try {
            const probe = mkCanvas(1, 1).getContext("webgl");
            hint = probe ? "WebGL2 unavailable (only WebGL1 offered)" : `${hint}; WebGL1 also unavailable — WebGL is fully off`;
          } catch {
            hint = `${hint}; WebGL1 probe threw — WebGL is fully off`;
          }
          noteCpu(hint);
          return null;
        }
        this.glCanvas = c;
        this.gl = gl;
        c.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          this.glRen = null;
          this.acousticDebug = null;
        });
        c.addEventListener("webglcontextrestored", () => {
          this.glRen = null;
          this.glFailed = false;
        });
      } catch (e) {
        this.glFailed = true;
        noteCpu(`context setup threw: ${e instanceof Error ? e.message : String(e).slice(0, 120)}`);
        return null;
      }
    }
    const gl = this.gl!;
    lastGl = gl;
    if (gl.isContextLost()) {
      this.glRen = null;
      return null;
    }
    const canvas = this.glCanvas!;
    const resized = canvas.width !== w || canvas.height !== h;
    if (resized) {
      canvas.width = w;
      canvas.height = h;
    }
    try {
      if (this.hdrDisplay && (resized || !this.glRen)) this.hdrBuffer = resizeHdrBuffer(gl, w, h);
      if (!this.glRen) {
        this.glRen = makePortRenderer(gl, [0, 0, 0], { enhanced: true, hdrOutput: !!this.hdrDisplay || !!this.nativeHdr });
        this.lastStaticKey = "";
        this.lastStaticVersion = -1;
        this.lastStaticTris = 0;
        this.terrainChunks.clear();
        this.residentMeshMap = new WeakMap();
        this.residentMeshNextId = 1;
        this.activeResidentBatches.length = 0;
        this.glRen.setSize(w, h);
      } else if (resized) {
        this.glRen.setSize(w, h);
      }
    } catch (e) {
      this.glRen = null;
      this.glFailed = !gl.isContextLost();
      noteCpu(`renderer setup failed: ${e instanceof Error ? e.message : String(e).slice(0, 120)}`);
    }
    return this.glRen;
  }

  private drawAcousticDebug(probe: AcousticProbe, x: number, y: number, w: number, h: number, px: number, py: number, source?: [number, number]): void {
    const ctx = this.ctx;
    const debug = this.acousticDebug?.probe.space === probe.space ? this.acousticDebug : null;
    const result = debug?.result;
    ctx.save();
    ctx.fillStyle = "#ffcf67";
    ctx.fillRect(px - 2, py - 2, 5, 5);
    if (source) {
      ctx.fillStyle = "#e890ff";
      ctx.fillRect(source[0] - 2, source[1] - 2, 5, 5);
    }
    if (debug) {
      for (let i = 0; i < debug.samples.length / 4; i++) {
        const confidence = debug.samples[i * 4 + 3];
        if (!confidence) continue;
        const gx = x + ((i % ACOUSTIC_GRID) + 0.5) * w / ACOUSTIC_GRID;
        const gy = y + (1 - (Math.floor(i / ACOUSTIC_GRID) + 0.5) / ACOUSTIC_GRID) * h;
        ctx.fillStyle = confidence > 1 ? "#65deb0" : "#b0b5bf";
        ctx.fillRect(gx - 1, gy - 1, 2, 2);
        if (i === result?.index) {
          ctx.strokeStyle = "#65deb0";
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(gx, gy);
          if (source) ctx.lineTo(source[0], source[1]);
          ctx.stroke();
          ctx.fillRect(gx - 2, gy - 2, 5, 5);
        }
      }
    }
    const left = x + 8;
    const top = y + h * 0.2;
    const width = Math.min(w - 16, 170);
    ctx.fillStyle = "#121826";
    ctx.fillRect(left, top, width, 41);
    ctx.font = "8px monospace";
    ctx.fillStyle = "#eef3fc";
    ctx.fillText(result ? `Echo ${result.delayMs.toFixed(0)} ms · ${result.pathMeters.toFixed(1)} m` : "No stable reflection", left + 4, top + 10);
    if (result) ctx.fillText(`Gain ${result.gain.toFixed(2)} · Pan ${result.pan.toFixed(2)} · Conf. ${result.confidence.toFixed(2)}`, left + 4, top + 20, width - 8);
    const baseline = top + 36;
    ctx.fillStyle = "#b0b5bf";
    ctx.fillRect(left + 5, baseline, width - 10, 1);
    ctx.fillStyle = "#ffcf67";
    ctx.fillRect(left + 5, baseline - 12, 1, 12);
    if (result) {
      ctx.fillStyle = "#65deb0";
      const echoHeight = Math.max(2, Math.round(result.gain * 16));
      ctx.fillRect(left + 5 + result.delayMs / MAX_ECHO_MS * (width - 12), baseline - echoHeight, 2, echoHeight);
    }
    ctx.restore();
  }

  drawFB(fb: Framebuffer3D, dx: number, dy: number, dw: number, dh: number, alpha = 1): boolean {
    if (!this.gpu3DEnabled || this.glFailed) {
      fb.gpuOnly = false;
      if (!this.gpu3DEnabled) noteCpu("gpu3D disabled (?cpu=1)");
      else lastGpuPath = "cpu";
      lastGpuCalls = 0;
      lastGpuTris = 0;
      lastGpuMs = null;
      lastGlMs = null;
      return false;
    }
    const fx = arcadeFx();
    const crispK = fx.crisp;
    const resK = crispK || 1;
    // Isolated pass for the tri programs (shadow-on-world reads it here;
    // the composite pass reads the same index in present()).
    const debugAcoustics = fx.debug3d === "acoustics";
    const debugView = fx.debug3d;
    const debugIdx = debugAcoustics ? 1 : Math.max(0, DEBUG3D_VIEWS.indexOf(debugView));
    // Temporal upscaling draws the scene smaller and lets TAA rebuild the
    // Crisp size; debug views show the raw passes, so they skip it. On a
    // canvas fitted to whole screen pixels, TAA rebuilds no more than the
    // screen shows (Crisp 3 on a Steam Deck: 853x533 rebuilt to 1280x800),
    // since anything past that would only be averaged away again.
    const upscaling = debugIdx === 0 && fx.upscale && fx.taa && resK >= 2;
    const screen = this.screenK();
    const outRes = upscaling && screen && fx.res3d === "full" ? Math.min(resK, screen) : resK;
    // Full-res Crisp modes size 3D targets from the display's game grid (`dw × dh`) rather than
    // the 48k CPU-era framebuffer (`fb.w × fb.h`) so Native truly renders 1:1 with the screen.
    const fullGrid = crispK >= 2 && fx.res3d === "full" && dw > 0 && dh > 0;
    const baseW = fullGrid ? dw : fb.w;
    const baseH = fullGrid ? dh : fb.h;
    const glW = Math.max(1, Math.round(baseW * outRes));
    const glH = Math.max(1, Math.round(baseH * outRes));
    const ren = this.ensureGpu(glW, glH);
    if (!ren) {
      fb.gpuOnly = false;
      lastGpuPath = "cpu";
      return false;
    }
    const renK = debugIdx === 0 && ren.setOutputSize ? Math.min(renderScale(fx, outRes), outRes) : outRes;
    const renW = Math.max(1, Math.round(baseW * renK));
    const renH = Math.max(1, Math.round(baseH * renK));
    ren.setSize(renW, renH);
    ren.setOutputSize?.(glW, glH);
    lastHdr = ren.hdrTargets?.() ?? null;
    ren.setDebugView(debugIdx);
    const camScale = renH / Math.max(1, fb.h);
    ren.setDetailScale?.(camScale);
    this.activeFb = fb;
    if (!fb.gpuOnly) {
      // Frame 0 was already rendered on CPU before gpuOnly was armed; arm for
      // all subsequent frames and let blitFB present the CPU buffer once.
      fb.gpuOnly = true;
      if (ren.uploadResidentMesh) fb.drawResidentMesh = this.captureResidentMesh;
      return false;
    }
    if (ren.uploadResidentMesh && fb.drawResidentMesh !== this.captureResidentMesh) {
      fb.drawResidentMesh = this.captureResidentMesh;
    }
    lastGpuPath = "gpu";
    this.syncOutK();
    const cam = fb.recordCam;
    const records = fb.record;
    if (!records) {
      fb.shadowActive = false;
      return false;
    }

    if (fb.customBackdrop) {
      // Pre-3D CPU backdrop (stars, mountain ridges, planets): blit first, then
      // draw transparent WebGL 3D geometry on top.
      this.drawRGBA(fb.w, fb.h, fb.rgba, dx, dy, dw, dh, alpha);
    }

    const glStart = performance.now();
    ren.setTime?.(this.shaderTimeSeconds ?? glStart * 0.001);
    ren.setAudit?.(gpuAudit.on, gpuAudit.mute);
    ren.clear(fb.customBackdrop ? 0 : 1);
    ren.setGrade(fb.gradeLUT, fb.gradeSat);
    if (cam) {
      ren.setCam({
        eye: [cam.ex, cam.ey, cam.ez],
        right: [cam.rx, cam.ry, cam.rz],
        up: [cam.ux, cam.uy, cam.uz],
        fwd: [cam.fx, cam.fy, cam.fz],
        focal: cam.focal * camScale, hw: renW * 0.5, hh: renH * 0.5, near: cam.near, far: cam.far,
      });
      ren.setFog(fb.fogStart, fb.fogEnd, [fb.fogR, fb.fogG, fb.fogB]);
      ren.setMist?.(
        fb.mist
          ? {
              amount: fb.mist.volAmount ?? fb.mist.amount,
              top: fb.mist.volTop ?? fb.mist.top,
              depth: fb.mist.depth,
              col: [fb.mist.r, fb.mist.g, fb.mist.b],
              haze: fb.mist.haze,
              density: fb.mist.density,
              shafts: fb.mist.shafts,
              glow: fb.mist.glow,
              clearings: fb.mist.clearings,
              waterScale: fb.waterScale,
            }
          : null,
      );
      ren.setSpot?.(
        fb.gpuSpot
          ? {
              pos: [fb.gpuSpot.x, fb.gpuSpot.y, fb.gpuSpot.z],
              dir: [fb.gpuSpot.dx, fb.gpuSpot.dy, fb.gpuSpot.dz],
              cosHalf: fb.gpuSpot.cosHalf,
              range: fb.gpuSpot.range,
              col: [fb.gpuSpot.r, fb.gpuSpot.g, fb.gpuSpot.b],
            }
          : null,
      );
    }
    if (!fb.customBackdrop && fb.recordSky) {
      const s = fb.recordSky;
      ren.drawSky({ top: [s.topR, s.topG, s.topB], hor: [s.horR, s.horG, s.horB], horFrac: s.horFrac, dither: s.dither, clouds: fb.skyClouds, rainbow: fb.skyRainbow });
    }
    const qualIdx = Math.max(0, QUALITY_TIERS.indexOf(arcadeFx().quality));
    const st = fb.gpuStatic;
    if (st?.key === "lf-land") {
      if (this.terrainBackground === undefined) this.terrainBackground = createBrowserTerrainBackground(this) ?? null;
      fb.terrainBackground = this.terrainBackground ?? undefined;
    }
    ren.setLandScorches?.(fb.gpuScorches, st?.key === "lf-land" ? fb.gpuScorchCount : 0);
    ren.setLandWetness?.(fb.gpuLandWetness);
    ren.setHeatHaze?.(fb.heatHaze);
    let uploadedTris = 0;
    // A frame that returns early below uploaded nothing.
    lastUploadKb = 0;
    const frameRig = portRig(fb.lights);
    if (st?.chunks) {
      if (st.key !== this.lastStaticKey || st.version !== this.lastStaticVersion) {
        if (this.lastStaticKey && !this.terrainChunks.size) ren.resetStatic?.();
        const next = new Map<string, PortTerrainChunk>();
        this.lastStaticTris = 0;
        for (const chunk of st.chunks) {
          const key = `terrain:${chunk.key}`;
          const previous = this.terrainChunks.get(key);
          next.set(key, chunk);
          this.lastStaticTris += chunk.triCount;
          if (previous === chunk) continue;
          const soup = bakePortSoup(chunk.records, this.staticBakeScratch);
          // All land triangles use one scene rig.
          ren.upload(key, frameRig, soup.groups[0], false, chunk.bounds, true);
          uploadedTris += soup.triCount;
        }
        for (const key of this.terrainChunks.keys()) if (!next.has(key)) ren.removeStatic(key);
        this.terrainChunks = next;
        this.lastStaticKey = st.key;
        this.lastStaticVersion = st.version;
      }
      ren.setTerrainRig(frameRig);
    } else {
      for (const key of this.terrainChunks.keys()) ren.removeStatic(key);
      this.terrainChunks.clear();
    }
    if (st && !st.chunks && st.records.length > 0) {
      if (st.key !== this.lastStaticKey || st.version !== this.lastStaticVersion) {
        ren.resetStatic?.();
        const stSoup = bakePortSoup(st.records, this.staticBakeScratch);
        for (let i = 0; i < stSoup.groups.length; i++) {
          const g = stSoup.groups[i];
          ren.upload(`st${i}`, portRig(g.rig), g, false);
        }
        this.lastStaticKey = st.key;
        this.lastStaticVersion = st.version;
        this.lastStaticTris = stSoup.triCount;
        uploadedTris += stSoup.triCount;
      } else if (fb.lights) {
        // Keep static group lighting rig current even when VBO geometry stays resident.
        const curRig = portRig(fb.lights);
        ren.upload("st0", curRig, { triCount: this.lastStaticTris } as never, false);
      }
    } else if (!st?.chunks && this.lastStaticTris > 0) {
      ren.resetStatic?.();
      this.lastStaticKey = "";
      this.lastStaticVersion = -1;
      this.lastStaticTris = 0;
    }
    let residentInstKb = 0;
    if (cam && (records.length > 0 || this.lastStaticTris > 0 || this.activeResidentBatches.length > 0)) {
      ren.resetStream();
      ren.setShadowLights?.(Math.min(2, qualIdx + 1));
      ren.uploadCasters?.(fb.casterPos, fb.casterCount);
      let streamTris = 0;
      if (records.length > 0) {
        const soup = bakePortSoup(records, this.bakeScratch);
        for (let i = 0; i < soup.groups.length; i++) {
          const g = soup.groups[i];
          ren.upload(`g${i}`, g.rig === fb.lights ? frameRig : portRig(g.rig), g, true);
        }
        streamTris = soup.triCount;
        uploadedTris += soup.triCount;
      }
      let residentTris = 0;
      if (this.activeResidentBatches.length > 0) {
        ren.setResidentInstances?.(this.activeResidentBatches, frameRig);
        for (let bi = 0; bi < this.activeResidentBatches.length; bi++) {
          const b = this.activeResidentBatches[bi];
          residentTris += b.triCount * b.count;
          residentInstKb += (b.count * 112) / 1024;
        }
      }
      ren.drawStream();
      for (let bi = 0; bi < this.activeResidentBatches.length; bi++) this.activeResidentBatches[bi].count = 0;
      this.activeResidentBatches.length = 0;
      let grassTris = 0;
      if (fb.gpuGrass && fb.gpuGrassCount > 0 && qualIdx >= 1) {
        const gCount = qualIdx >= 2 ? fb.gpuGrassCount : fb.gpuGrassBalancedCount;
        ren.drawGrass?.(fb.gpuGrass, gCount, fb.gpuGrassVersion, fb.gpuGrassWind, fb.gpuGrassFocus, fb.gpuGrassLod);
        grassTris = gCount * 4;
      }
      if (fb.gpuBillboards.length > 0) ren.drawBillboards?.(fb.gpuBillboards);
      this.lastTris = this.lastStaticTris + streamTris + residentTris + grassTris;
    } else {
      for (let bi = 0; bi < this.activeResidentBatches.length; bi++) this.activeResidentBatches[bi].count = 0;
      this.activeResidentBatches.length = 0;
      this.lastTris = 0;
    }
    lastUploadKb = uploadedTris * TRI_KB + residentInstKb;
    const post = fb.gpuPost;
    const acoustics = fb.gpuAcoustics;
    const nativeOutput = debugIdx === 0 && !fb.customBackdrop && alpha === 1 && !!this.nativeHdr?.enabled();
    const packHdrOutput = nativeOutput && !!this.nativeHdr?.ready();
    ren.present?.({
      bloom: post?.bloom ?? 0,
      vignette: !post || fb.customBackdrop ? 0 : post.vignette,
      grain: !post || fb.customBackdrop ? 0 : post.grain,
      grainCell: Math.max(1, Math.round(outRes / this.outK)),
      seed: post?.seed ?? 0,
      debug: debugIdx,
      quality: qualIdx,
      gi: fb.giGain,
      bloomWide: fb.bloomWide,
      dofDist: fb.focus?.dist ?? 0,
      dofAmt: fb.customBackdrop ? 0 : fb.focus?.amount ?? 0,
      taa: arcadeFx().taa,
      hdrOutput: nativeOutput || (this.hdrBuffer && this.hdrDisplay?.matches),
      packHdrOutput,
      foam: fb.customBackdrop ? 0 : fb.waterFoam,
    }, acoustics?.probe, acoustics ? (probe, samples) => {
      const [x, y, z] = probe.source;
      const direct = Math.hypot(x - probe.listener[0], y - probe.listener[1], z - probe.listener[2]) / probe.unitsPerMeter;
      const result = strongestReflection(samples, direct);
      acoustics.accept(probe, result);
      if (debugAcoustics) this.acousticDebug = { probe, samples: samples.slice(), result };
    } : undefined);

    this.ctx.globalAlpha = alpha;
    // Crisp frames bigger than the canvas are averaged down on the GPU: the
    // browser's bilinear downscale reads only 4 of every 16 samples at 4×.
    // Only whole ratios can be box-averaged; Crisp 3 on Double (1.5) is resampled by the canvas.
    // A frame smaller than the canvas (Crisp 4 on a 4K screen at 6x) is enlarged smoothly,
    // so the 3D stays soft-edged while the 2D art on top keeps its exact pixels.
    const ratio = outRes / this.outK;
    const down = Number.isInteger(ratio) ? ratio : 1;
    if (nativeOutput) {
      if (packHdrOutput && this.nativeHdr && this.gl) {
        const start = performance.now();
        const reduced = down > 1 && ren.shrink?.(down);
        const w = reduced ? Math.floor(glW / down) : glW, h = reduced ? Math.floor(glH / down) : glH;
        if (this.hdrPixels?.length !== w * h * 4) this.hdrPixels = new Uint8Array(w * h * 4);
        this.gl.readPixels(0, 0, w, h, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.hdrPixels);
        const bounds = this.canvas.getBoundingClientRect();
        this.nativeHdr.receive(this.hdrPixels, w, h, new DOMRectReadOnly(
          bounds.x + dx / this.W * bounds.width,
          bounds.y + dy / this.H * bounds.height,
          dw / this.W * bounds.width, dh / this.H * bounds.height
        ), performance.now() - start);
      }
      // The native layer supplies this rectangle. Subsequent 2D overlays
      // draw normally above it, with their original SDR colors and input.
      this.ctx.clearRect(dx, dy, dw, dh);
    } else if (down > 1 && !this.hdrBuffer && ren.shrink?.(down)) {
      const sw = Math.floor(glW / down), sh = Math.floor(glH / down);
      this.ctx.drawImage(this.glCanvas!, 0, glH - sh, sw, sh, dx, dy, dw, dh);
    } else {
      if (ratio > 1 || (ratio < 1 && this.screenK())) this.ctx.imageSmoothingEnabled = true;
      this.ctx.drawImage(this.glCanvas!, 0, 0, glW, glH, dx, dy, dw, dh);
      this.ctx.imageSmoothingEnabled = false;
    }
    this.ctx.globalAlpha = 1;
    if (debugAcoustics && acoustics && cam) {
      const project = ([x, y, z]: AcousticPoint): [number, number] | undefined => {
        const vx = x - cam.ex, vy = y - cam.ey, vz = z - cam.ez;
        const depth = vx * cam.fx + vy * cam.fy + vz * cam.fz;
        if (depth <= cam.near) return;
        return [
          dx + (0.5 + (vx * cam.rx + vy * cam.ry + vz * cam.rz) * cam.focal / (2 * cam.hw * depth)) * dw,
          dy + (0.5 - (vx * cam.ux + vy * cam.uy + vz * cam.uz) * cam.focal / (2 * cam.hh * depth)) * dh,
        ];
      };
      const activeProbe = this.acousticDebug?.probe.space === acoustics.probe.space ? this.acousticDebug.probe : acoustics.probe;
      const listener = project(activeProbe.listener);
      if (listener) {
        this.drawAcousticDebug(activeProbe, dx, dy, dw, dh, ...listener, activeProbe.impact ? project(activeProbe.source) : undefined);
      }
    } else {
      this.acousticDebug = null;
    }
    const glElapsed = performance.now() - glStart;
    this.lastCalls = ren.drawCalls();
    lastGpuMs = ren.gpuMs();
    lastPassMs = ren.passMs?.() ?? null;
    lastGlMs = lastGlMs === null ? glElapsed : lastGlMs + (glElapsed - lastGlMs) * 0.15;

    const sx = dw / Math.max(1, fb.w);
    const sy = dh / Math.max(1, fb.h);

    // 2D-in-fb overlays (ground fog wisps, rain/dust streaks, snow, ash, fireflies).
    // Skip when isolating a GPU G-Buffer / render pass so the buffer reads cleanly.
    if (debugIdx === 0 && fb.gpuOverlays.length > 0) {
      for (let i = 0; i < fb.gpuOverlays.length; i++) {
        const o = fb.gpuOverlays[i];
        if (o.kind === "ellipse") {
          const cx = dx + o.x * sx, cy = dy + o.y * sy;
          const rx = o.rx * sx, ry = o.ry * sy;
          const rad = Math.max(rx, ry);
          if (rad <= 0.5) continue;
          this.ctx.save();
          this.ctx.translate(cx, cy);
          this.ctx.scale(rx / rad, ry / rad);
          const g = this.ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
          g.addColorStop(0, `rgba(${o.r},${o.g},${o.b},${o.a.toFixed(3)})`);
          g.addColorStop(1, `rgba(${o.r},${o.g},${o.b},0)`);
          this.ctx.fillStyle = g;
          this.ctx.beginPath();
          this.ctx.arc(0, 0, rad, 0, Math.PI * 2);
          this.ctx.fill();
          this.ctx.restore();
        } else if (o.kind === "line") {
          this.ctx.strokeStyle = `rgba(${o.r},${o.g},${o.b},${o.a.toFixed(3)})`;
          this.ctx.lineWidth = Math.max(1, sx * 0.8);
          this.ctx.beginPath();
          this.ctx.moveTo(dx + o.x0 * sx, dy + o.y0 * sy);
          this.ctx.lineTo(dx + o.x1 * sx, dy + o.y1 * sy);
          this.ctx.stroke();
        } else {
          this.ctx.fillStyle = `rgba(${o.r},${o.g},${o.b},${o.a.toFixed(3)})`;
          this.ctx.fillRect(Math.round(dx + o.x * sx), Math.round(dy + o.y * sy), Math.max(1, Math.round(o.w * sx)), Math.max(1, Math.round(sy)));
        }
      }
    }

    if (debugIdx === 0 && post) {
      if (post.bloom > 0 && fb.gpuBlooms.length > 0) {
        this.ctx.save();
        this.ctx.globalCompositeOperation = "lighter";
        const k = Math.min(1.2, post.bloom);
        for (let i = 0; i < fb.gpuBlooms.length; i++) {
          const b = fb.gpuBlooms[i];
          const cx = dx + b.x * sx, cy = dy + b.y * sy;
          const rad = b.rad * Math.max(sx, sy) * 1.45;
          if (rad <= 0.5) continue;
          const peak = Math.min(0.85, b.v * k * 0.72);
          if (peak <= 0.01) continue;
          const g = this.ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
          g.addColorStop(0, `rgba(${b.r | 0},${b.g | 0},${b.b | 0},${peak.toFixed(3)})`);
          g.addColorStop(0.45, `rgba(${b.r | 0},${b.g | 0},${b.b | 0},${(peak * 0.35).toFixed(3)})`);
          g.addColorStop(1, `rgba(${b.r | 0},${b.g | 0},${b.b | 0},0)`);
          this.ctx.fillStyle = g;
          this.ctx.beginPath();
          this.ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          this.ctx.fill();
        }
        this.ctx.restore();
      }
      if (fb.customBackdrop && post.vignette > 0) {
        const cx = dx + dw * 0.5, cy = dy + dh * 0.5;
        const r0 = Math.min(dw, dh) * 0.34, r1 = Math.hypot(dw, dh) * 0.56;
        const grad = this.ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.65, post.vignette * 0.38).toFixed(3)})`);
        this.ctx.fillStyle = grad;
        this.ctx.fillRect(dx, dy, dw, dh);
      }
    }
    // Publish the render census for the host-drawn profiler overlay; the
    // overlay itself lives in the host (above all game UI, at display
    // resolution) — see run-game.ts / PixelScreen / gpu-arcade-standalone.
    lastGpuCalls = this.lastCalls;
    lastGpuTris = this.lastTris;
    // Previous-frame shadow state for games deciding on fake blob shadows.
    fb.shadowActive = ren.shadowsActive();
    // How many point shadows the next frame can use (low quality 1, high 3).
    fb.shadowSlots = qualIdx + 1;
    return true;
  }

  drawTintedImage(img: HTMLCanvasElement, x: number, y: number, color: string, alpha = 1): void {
    const s = this.tintScratch;
    if (s.width !== img.width || s.height !== img.height) {
      s.width = img.width;
      s.height = img.height;
    }
    const g = s.getContext("2d")!;
    g.globalCompositeOperation = "copy";
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = color;
    g.fillRect(0, 0, s.width, s.height);
    g.globalCompositeOperation = "source-over";
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(s, Math.round(x), Math.round(y));
    this.ctx.globalAlpha = 1;
  }

  drawSprite(img: HTMLCanvasElement, sx: number, sy: number, w: number, h: number, tx: number, ty: number, ang: number, alpha = 1): void {
    if (w <= 0 || h <= 0) return;
    const c = Math.cos(ang), s = Math.sin(ang);
    this.ctx.globalAlpha = alpha;
    this.xf(c, s, -s, c, Math.round(tx), Math.round(ty));
    this.ctx.drawImage(img, sx, sy, w, h, -Math.round(w / 2), -Math.round(h / 2), w, h);
    this.xf(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
  }

  drawStack(atlas: AtlasHandle<HTMLCanvasElement>, tx: number, ty: number, ang: number, opts: StackOptions = {}): void {
    const m = atlas.model;
    const k = opts.k ?? 1;
    const lift = k * (opts.lift ?? 1);
    const steps = Math.max(1, Math.round(lift));
    const c = Math.cos(ang) * k;
    const s = Math.sin(ang) * k;
    const hw = -(m.w >> 1);
    const hd = -(m.d >> 1);

    for (let z = 0; opts.outline !== false && z < m.h; z++) {
      const sy = z * m.d;
      for (let j = 0; j < steps; j++) {
        this.xf(c, s, -s, c, tx, ty - z * lift - j);
        this.ctx.drawImage(atlas.image, 0, sy, m.w, m.d, hw, hd, m.w, m.d);
      }
    }
    const baseRow = opts.flash ? 2 * m.h : m.h;
    for (let z = 0; z < m.h; z++) {
      const sy = (baseRow + z) * m.d;
      for (let j = 0; j < steps; j++) {
        this.xf(c, s, -s, c, tx, ty - z * lift - j);
        this.ctx.drawImage(atlas.image, 0, sy, m.w, m.d, hw, hd, m.w, m.d);
      }
    }
    this.xf(1, 0, 0, 1, 0, 0);
  }

  drawShadow(atlas: AtlasHandle<HTMLCanvasElement>, tx: number, ty: number, ang: number, alpha: number, k: number): void {
    const m = atlas.model;
    const c = Math.cos(ang) * k;
    const s = Math.sin(ang) * k;
    this.ctx.globalAlpha = alpha;
    this.xf(c, s, -s, c, tx, ty);
    this.ctx.drawImage(atlas.shadow, -(m.w >> 1), -(m.d >> 1));
    this.xf(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
  }

  private getTintedFont(font: HTMLCanvasElement, color: string): HTMLCanvasElement {
    let byColor = this.tintedFonts.get(font);
    if (!byColor) {
      byColor = new Map();
      this.tintedFonts.set(font, byColor);
    }
    let sheet = byColor.get(color);
    if (!sheet) {
      sheet = mkCanvas(font.width, font.height);
      const g = sheet.getContext("2d")!;
      g.drawImage(font, 0, 0);
      g.globalCompositeOperation = "source-in";
      g.fillStyle = color;
      g.fillRect(0, 0, sheet.width, sheet.height);
      byColor.set(color, sheet);
    }
    return sheet;
  }

  drawGlyphs(font: HTMLCanvasElement, indices: number[], x: number, y: number, k: number, color: string, alpha = 1): void {
    if (!indices.length) return;
    const sheet = this.getTintedFont(font, color);
    this.ctx.globalAlpha = alpha;
    for (let i = 0; i < indices.length; i++) {
      this.ctx.drawImage(sheet, indices[i] * ADVANCE, 0, GLYPH_W, GLYPH_H, x + i * ADVANCE * k, y, GLYPH_W * k, GLYPH_H * k);
    }
    this.ctx.globalAlpha = 1;
  }

  clipRect(x: number, y: number, w: number, h: number, fn: () => void): void {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
    try {
      fn();
    } finally {
      this.ctx.restore();
    }
  }
}

/** Create a Canvas2D PixelBackend bound to an existing screen `<canvas>`. */
export function createCanvasBackend(
  canvas: HTMLCanvasElement,
  opts?: {
    gpu3D?: boolean;
    hdr?: boolean;
    nativeHdr?: NativeHdrFrameSink;
    /**
     * Device pixels per game pixel, when the host sizes the canvas to a whole
     * number of them (see `fitScreen`); 0 or absent keeps the old sizing. The
     * canvas then draws at the screen's own pixels and the page never rescales it.
     */
    screenScale?: () => number;
    /** Freeze animated shader inputs for a capture without affecting GPU timing. */
    shaderTimeSeconds?: number;
  },
): PixelBackend<HTMLCanvasElement, void> {
  const gpu3D = opts?.gpu3D ?? true;
  // A new game starts with an empty census, so a 2D one never shows the last 3D game's.
  lastGpuCalls = lastGpuTris = 0;
  lastGpuMs = lastGlMs = null;
  lastUploadKb = 0;
  return {
    createSurface: (w, h) => new CanvasPixelSurface(canvas, w, h, gpu3D, opts?.hdr, opts?.nativeHdr, opts?.screenScale, opts?.shaderTimeSeconds),
    makeImage: rgbaToCanvas,
    makeAtlas: makeStackAtlas,
  };
}
