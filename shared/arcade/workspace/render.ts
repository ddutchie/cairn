/**
 * The Workspace renderer. The office floor is stacked voxel models (desks,
 * chairs, people, props) sorted back to front with ground shadows, lit by the
 * windows by day and by monitors after dark. An opened desk is drawn flat from
 * above: the project's board as cork trays of pinned cards, or its notes.
 */

import { clip, textWidth } from "../pixel/font";
import type { PixelHud } from "../pixel/hud";
import { lerpHex, PRIORITY_PAL } from "../pixel/kinds";
import { INK, PixelPainter, type AtlasHandle, type PixelBackend } from "../pixel/painter";
import type { Model } from "../pixel/models";
import { rgb } from "../pixel/terrain";
import { assigneeLabel, type OfficeCard } from "./data";
import { CAIRN_TRAY, COL_HEAD, WEEK_PIN_LINE, type Desk, type Rect, type WeekPin } from "./layout";
import { buildDesk, buildPerson, BIN, CAIRN_STONE_MODELS, CARRY_BROOM, CARRY_CAN, CARRY_MUG, CARRY_PAPER, CARRY_STONE, CAT, CAT_ASLEEP, CHAIR, COFFEE, COOLER, deskKey, PLANTER_BONSAI, PLANTER_BUSH, PLANTER_TALL, LAMP, PRINTER, buildRobot, ROBOT_LIGHTS, SOFA } from "./models";
import { POSE_LABEL } from "./agents";
import { AMBIENT_HINT, CAIRN_FALL, CAIRN_SWAY, cairnStone, planterKind, cleanerLook, CLOCK_ZOOM, lookKey, managerLook, PARTY_FRAMES, PRINT_FRAMES, type Janitor, type OfficeSim, type Robot, type Worker } from "./sim";

const BG = "#10131c";
const WALL = "#3a4258";
const WALL_D = "#2c3346";
const WAINSCOT = "#4a5370";
const FLOOR_GAP = "#6c5034";
const SUN = "#ffe9b0";
const NIGHT = "#0a0f2a";
const GLOW = "#8fe0ff";
const TEXT = "#e8ecf4";
const TEXT_DIM = "#8a93a8";
const HOVER = "#ffe066";
/** How sideways a walk must be for the side-on figure. */
const SIDE_ON = 0.7;
/** Left foot, passing, right foot, passing: up on the passing frames. */
function walkFrame(walking: boolean, t: number): { bob: number; stride: 0 | 1 | 2 } {
  const f = walking ? Math.floor(t / 7) % 4 : 1;
  return { bob: walking ? f % 2 : 0, stride: f === 0 ? 1 : f === 2 ? 2 : 0 };
}
/** Frames a change of view takes. */
const VIEW_FRAMES = 16;
/** Waiting on you: used for nothing else in the room. */
const ASK = "#ffb340";
const CORK = "#b98e5a";
const CORK_D = "#8f6a40";
const DESKTOP = "#7a5434";
const DESKTOP_L = "#9a6c44";
const PAGE = "#efe8d6";
const RULE = "#d6ccb2";
const BOOKS = ["#5b8dd6", "#d9483b", "#7cc46a", "#c45aa8", "#2ec4b6", "#e3a23b", "#8f6ad6"];

const hashId = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

type Drawable = { y: number; draw: () => void };
/** The flip clock's width on the wall. */
const WALL_FLIP = 30;
/** Footer ticker: frames held at each end, and pixels slid per frame. */
const TICKER_HOLD = 90;
const TICKER_SPEED = 0.5;

export class OfficeRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: OfficeSim;
  private readonly atlases = new Map<string, AtlasHandle<Img>>();

  constructor(backend: PixelBackend<Img, Frame>, sim: OfficeSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.drawnAt = -1;
    this.sim.resize(width, height, hud);
    super.resize(width, height);
  }

  private atlas(key: string, make: () => Model): AtlasHandle<Img> {
    let a = this.atlases.get(key);
    if (!a) {
      a = this.makeAtlas(make());
      this.atlases.set(key, a);
      // Desk piles change with the workspace; keep the cache from growing without end.
      if (this.atlases.size > 400) this.atlases.delete(this.atlases.keys().next().value as string);
    }
    return a;
  }

  private night: { key: string; img: Img } | null = null;
  private floorImg: { key: string; img: Img } | null = null;
  private wallImg: { key: string; img: Img } | null = null;

  /**
   * The planks under the back wall, woven rug, raked Zen sand garden, and
   * window sunbeams baked into one cached image. Rebuilt only when the room,
   * windows, blinds, planters, cairn tray, or daylight change.
   */
  private floorMap(day: number): Img {
    const sim = this.sim;
    const F = sim.floor;
    const W = sim.area.w;
    const H = Math.max(1, sim.area.h - F.wall.h);
    const level = Math.round(day * 20) / 20;
    const key = `${W}x${H}|${level}|${sim.raining ? 1 : 0}|${F.windows.map((w, i) => `${w.x},${w.w},${sim.blinds.has(i) ? 1 : 0}`).join(";")}|${F.plants.map((p) => p.x).join(",")}|${F.rug ? `${F.rug.x},${F.rug.y},${F.rug.w},${F.rug.h}` : ""}|${F.cairn.x},${F.cairn.y}`;
    if (this.floorImg?.key === key) return this.floorImg.img;
    const px = new Uint8Array(W * H * 4);
    const fillRgb = (x: number, y: number, w: number, h: number, c: readonly [number, number, number], alpha = 1) => {
      const [r, g, b] = c;
      const y0 = Math.max(0, y), y1 = Math.min(H, y + h);
      const x0 = Math.max(0, x), x1 = Math.min(W, x + w);
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * W + xx) * 4;
          px[i] += (r - px[i]) * alpha;
          px[i + 1] += (g - px[i + 1]) * alpha;
          px[i + 2] += (b - px[i + 2]) * alpha;
          px[i + 3] = 255;
        }
      }
    };
    const fill = (x: number, y: number, w: number, h: number, color: string, alpha = 1) => fillRgb(x, y, w, h, rgb(color), alpha);

    // Multi-tone staggered oak planks with subtle wood grain and recessed joints.
    const oakTones = [rgb("#8e6e4d"), rgb("#836443"), rgb("#7d5e3e"), rgb("#947351")] as const;
    const grainLight = rgb("#a4825c");
    const grainDark = rgb("#705436");
    const seamRgb = rgb(FLOOR_GAP);
    for (let y = 0; y < H; y += 6) {
      const row = ((y + F.wall.h) / 6) | 0;
      const offset = (row * 23) % 40;
      let pxStart = 0;
      let col = 0;
      while (pxStart < W) {
        const nextJoint = col === 0 && offset > 0 ? offset : pxStart + 40;
        const pw = Math.min(W, nextJoint) - pxStart;
        const tone = oakTones[(row * 7 + col * 13) & 3];
        fillRgb(pxStart, y, pw, 6, tone);
        if (pw >= 12) {
          const gx = pxStart + 3 + ((row * 11 + col * 5) % Math.max(1, pw - 10));
          fillRgb(gx, y + 2, 7, 1, (row + col) % 2 === 0 ? grainLight : grainDark, 0.28);
          if (pw >= 24) fillRgb(gx + 10, y + 3, 5, 1, grainDark, 0.22);
        }
        if (nextJoint < W) fillRgb(nextJoint, y, 1, 5, seamRgb, 0.55);
        pxStart = nextJoint;
        col++;
      }
      fillRgb(0, y + 5, W, 1, seamRgb, 0.65);
    }

    // Soft baseboard & side-corner ambient occlusion.
    for (let i = 0; i < 5; i++) fill(0, i, W, 1, INK, 0.24 - i * 0.045);
    for (let i = 0; i < 4; i++) {
      fill(i, 0, 1, H, INK, 0.14 - i * 0.03);
      fill(W - 1 - i, 0, 1, H, INK, 0.14 - i * 0.03);
    }

    // A woven rug fills a roomy floor: terracotta/gold geometric border, teal field, fringes and cairn emblem.
    if (F.rug) {
      const { x, w, h } = F.rug;
      const y = F.rug.y - F.wall.h;
      fill(x + 1, y + 2, w, h, "#000000", 0.28);
      fill(x, y, w, h, "#7a3f45");
      fill(x + 3, y + 3, w - 6, h - 6, "#c99652");
      fill(x + 5, y + 5, w - 10, h - 10, "#2b555d");
      for (let yy = y + 7; yy < y + h - 7; yy += 2) {
        for (let xx = x + 7 + (yy % 4 === 0 ? 0 : 2); xx < x + w - 7; xx += 4) {
          fill(xx, yy, 1, 1, "#376770", 0.55);
        }
      }
      for (let xx = x + 9; xx < x + w - 9; xx += 6) {
        fill(xx, y + 8, 2, 2, "#c99652", 0.72);
        fill(xx, y + h - 10, 2, 2, "#c99652", 0.72);
      }
      for (let xx = x + 2; xx < x + w - 2; xx += 4) {
        fill(xx, y - 2, 1, 2, "#e8d8b0");
        fill(xx, y + h, 1, 2, "#e8d8b0");
      }
      // The cairn emblem, at the end the sofa and the cat leave free.
      const cx = x + w - 17, cy = y + (h >> 1);
      fill(cx - 7, cy + 3, 14, 4, "#d8ccb0");
      fill(cx - 5, cy - 1, 10, 4, "#efe4c8");
      fill(cx - 3, cy - 5, 6, 4, "#d8ccb0");
    }

    // Baked Japanese Zen sand garden under the office cairn (cuts ~130 painter calls/frame).
    {
      const cx = F.cairn.x;
      const cy = F.cairn.y - F.wall.h;
      const T = CAIRN_TRAY;
      const top = cy - 7, bottom = cy + 5;
      if (bottom > 0 && top < H) {
        fill(cx - T + 1, top + 1, T * 2, bottom - top, INK, 0.3);
        fill(cx - T, top, T * 2 + 1, bottom - top + 1, "#5c3f28");
        fill(cx - T, top, T * 2 + 1, 1, "#8a6644");
        const sandRgb = rgb("#d8cba6");
        const rakeRgb = rgb("#bfb08a");
        const speckRgb = rgb("#cebf97");
        fillRgb(cx - T + 1, top + 1, T * 2 - 1, bottom - top - 1, sandRgb);
        for (let yy = top + 2; yy < bottom; yy++) {
          for (let xx = cx - T + 1; xx < cx + T; xx++) {
            const d = Math.hypot((xx - cx) / 1.9, yy - (cy - 1));
            const line = d < 6.4 ? Math.abs(d - 4.2) < 0.55 || Math.abs(d - 6) < 0.45 : (yy - top) % 2 === 0;
            if (line) fillRgb(xx, yy, 1, 1, rakeRgb);
            else if ((xx * 7 + yy * 13) % 19 === 0) fillRgb(xx, yy, 1, 1, speckRgb);
          }
        }
        const rx = cx + T - 6, ry = top + 2;
        fill(rx, ry + 1, 4, 2, "#6f6c68");
        fill(rx + 1, ry, 2, 1, "#8b8780");
        fill(rx, ry, 2, 1, "#6f8a4a");
      }
    }

    // Sunlight from each window, falling forward and to the right (softened on rainy days).
    const beamLevel = sim.raining ? level * 0.45 : level;
    if (beamLevel > 0) {
      const sunRgb = rgb(SUN);
      for (const [wi, w] of F.windows.entries()) {
        if (sim.blinds.has(wi)) continue;
        for (let i = 0; i < 26; i++) fillRgb(w.x + 2 + i, i * 3, w.w - 4, 3, sunRgb, 0.16 * beamLevel * (1 - i / 26));
      }
      // A planter standing in a window's light throws its shadow into the beam, slanting the same way.
      const base = F.plants.length ? F.plants[0].y - F.wall.h : 0;
      const shadeRgb = rgb("#3a2a1a");
      F.plants.forEach((p, pi) => {
        if (!F.windows.some((w, wi) => !sim.blinds.has(wi) && p.x >= w.x && p.x < w.x + w.w)) return;
        const half = pi % 2 ? 4 : 3;
        for (let yy = 0; yy < 36; yy += 2) {
          fillRgb(Math.round(p.x - half + (base + yy) / 3 - base / 3), base + yy, half * 2, 2, shadeRgb, 0.2 * beamLevel * (1 - yy / 36));
        }
      });
    }

    // The manager's office seeps constant blind-slat window light onto the
    // boards by day (its window is around the corner, unseen): a soft wedge
    // slanting down off the top of the hidden door like the sunbeams, baked
    // in. The shut panel's edges get a faint sliver too.
    if (level > 0) {
      const M = sim.floor.manager;
      const top = M.y - F.wall.h + 3;
      const sunRgb = rgb(SUN);
      for (let i = 0; i < 16; i++) {
        const half = 2 + Math.round((i / 16) * 6);
        const cyy = top + Math.floor(i * 0.45);
        const a = 0.07 * level * (1 - i / 16);
        for (let yy = -half; yy < half; yy += 2) {
          fillRgb(M.x + M.w + i, cyy + yy, 1, 2, sunRgb, (yy >> 1) % 2 === 0 ? a : a * 0.6);
        }
      }
      fillRgb(M.x + 1, M.y - F.wall.h + 2, 1, M.h - 4, rgb("#ffe2ae"), 0.35 * level);
    }
    const img = this.makeImage(W, H, px);
    this.floorImg = { key, img };
    return img;
  }

  /**
   * Architectural back wall with soft wall gradient, chair rail, panelled wainscoting,
   * baseboard, and recessed windows showing skyline + trees + sky gradient.
   * Baked cleanly into a single image and rebuilt only when dimensions, daylight,
   * windows, blinds, or season change.
   */
  private wallMap(day: number): Img {
    const sim = this.sim;
    const F = sim.floor;
    const W = sim.area.w;
    const H = Math.max(1, F.wall.h);
    const level = Math.round(day * 20) / 20;
    const key = `${W}x${H}|${level}|${F.windows.map((w, i) => `${w.x},${w.w},${sim.blinds.has(i) ? 1 : 0}`).join(";")}|${sim.season ?? "none"}`;
    if (this.wallImg?.key === key) return this.wallImg.img;
    const px = new Uint8Array(W * H * 4);
    const fillRgb = (x: number, y: number, w: number, h: number, c: readonly [number, number, number], alpha = 1) => {
      const [r, g, b] = c;
      const y0 = Math.max(0, y), y1 = Math.min(H, y + h);
      const x0 = Math.max(0, x), x1 = Math.min(W, x + w);
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * W + xx) * 4;
          px[i] += (r - px[i]) * alpha;
          px[i + 1] += (g - px[i + 1]) * alpha;
          px[i + 2] += (b - px[i + 2]) * alpha;
          px[i + 3] = 255;
        }
      }
    };
    const fill = (x: number, y: number, w: number, h: number, color: string, alpha = 1) => fillRgb(x, y, w, h, rgb(color), alpha);

    // Subtle upper plaster gradient.
    for (let y = 0; y < H - 8; y++) {
      const f = y / Math.max(1, H - 8);
      fill(0, y, W, 1, lerpHex("#414a63", WALL, f));
    }
    fill(0, 0, W, 1, "#4e5875");

    // Moulded chair rail + panelled wainscoting + oak baseboard.
    fill(0, H - 9, W, 1, "#556080");
    fill(0, H - 8, W, 1, WALL_D);
    fill(0, H - 7, W, 5, WAINSCOT);
    for (let x = 2; x < W - 12; x += 20) {
      fill(x, H - 6, 16, 3, "#545f80");
      fill(x + 1, H - 5, 14, 1, "#3f4760");
    }
    fill(0, H - 2, W, 2, "#292f42");
    fill(0, H - 1, W, 1, "#1e2230");

    // Soft side-wall corner shadows.
    for (let i = 0; i < 7; i++) {
      fill(i, 0, 1, H, INK, 0.22 - i * 0.03);
      fill(W - 1 - i, 0, 1, H, INK, 0.22 - i * 0.03);
    }

    // Recessed windows with exterior sky, skyline silhouettes, trees, mullions & blinds.
    const zenith = lerpHex("#101634", "#7ac4fa", level);
    const horizon = level > 0.15 && level < 0.72 ? lerpHex("#262b4d", "#f0b48a", 1 - Math.abs(level - 0.42) * 3) : lerpHex("#1b2248", "#cfefff", level);
    const skylineCol = lerpHex("#161d36", "#667d99", level);
    const foliageCol = lerpHex("#182624", "#4d6e52", level);
    F.windows.forEach((win, wi) => {
      const { x, y, w, h } = win;
      // Outer dark frame & recessed inner shadow.
      fill(x - 1, y - 1, w + 2, h + 2, "#20273a");
      for (let yy = 0; yy < h; yy++) {
        const col = lerpHex(zenith, horizon, yy / Math.max(1, h - 1));
        fill(x, y + yy, w, 1, col);
      }
      if (level < 0.5) {
        for (let i = 0; i < 4; i++) {
          fill(x + ((i * 11 + x) % Math.max(1, w - 2)) + 1, y + ((i * 7) % Math.max(1, h - 8)) + 2, 1, 1, "#ffffff", 0.85 - level);
        }
      } else {
        fill(x + 4, y + 4, Math.min(8, w - 6), 2, "#ffffff", 0.5 * level);
        fill(x + 7, y + 3, Math.min(5, w - 9), 1, "#ffffff", 0.35 * level);
      }
      // Distant skyline blocks & tree silhouettes along bottom of glass.
      for (let bx = 0; bx < w; bx += 4) {
        const bh = 3 + ((bx * 7 + wi * 13) % 5);
        fill(x + bx, y + h - bh, Math.min(4, w - bx), bh, skylineCol);
        if (level < 0.55 && ((bx + wi) % 8 === 0) && bh >= 5) {
          fill(x + bx + 1, y + h - bh + 2, 1, 1, "#ffe099", 0.85);
        }
      }
      for (let tx = 1; tx < w - 2; tx += 7) {
        fill(x + tx, y + h - 3, 4, 3, foliageCol);
        fill(x + tx + 1, y + h - 4, 2, 1, foliageCol);
      }
      // Diagonal glass pane sheen & top inner reveal shadow.
      fill(x, y, w, 1, INK, 0.35);
      for (let k = 0; k < Math.min(w - 3, h - 3); k += 2) {
        fill(x + 2 + k, y + 2 + k, 2, 1, "#ffffff", 0.14);
      }
      // Mullion crossbars.
      fill(x + (w >> 1), y, 1, h, "#20273a");
      fill(x, y + (h >> 1), w, 1, "#20273a");
      if (sim.blinds.has(wi)) {
        const slatCol = lerpHex("#6e6450", "#d8c9a4", Math.max(0.35, level));
        for (let yy = 0; yy < h; yy += 3) {
          fill(x, y + yy, w, 2, slatCol);
          fill(x, y + yy + 2, w, 1, INK, 0.28);
        }
        fill(x + w - 3, y + 2, 1, h - 2, "#8a7a5a");
      }
      // Bevelled stone/wood sill + snow cap in winter.
      fill(x - 2, y + h + 1, w + 4, 2, "#5e6580");
      fill(x - 2, y + h + 2, w + 4, 1, "#394058");
      if (sim.season === "snow") fill(x - 2, y + h, w + 4, 1, "#f4f6fa");
    });

    const img = this.makeImage(W, H, px);
    this.wallImg = { key, img };
    return img;
  }

  /**
   * The darkness over the floor as one image: each active desk projects BOTH a
   * cool screen-blue pool spilling forward onto keyboard/chair AND a warm
   * desk-lamp amber pool over the right pedestal & books. Rebuilt only when the
   * room, active desks, open blinds, or hour change.
   */
  private nightMap(dark: number): Img {
    const sim = this.sim;
    const a = sim.area;
    const s = sim.floor.zoom / 2;
    const lights = sim.floor.desks
      .filter((d) => d.holder || sim.agentAt(d))
      .map((d) => ({ x: d.cx, y: d.cy - 6 * s, lx: d.cx + 14 * s, ly: d.cy - 7 * s }));
    const standing = sim.floor.lounge?.lamp ?? null;
    const level = Math.round(dark * 20) / 20;
    // Daylight through the open windows cuts through the gloom too (lights off by day, dusk).
    const sun = Math.round(sim.daylight * 20) / 20;
    const wins = sun > 0 ? sim.floor.windows.filter((_, i) => !sim.blinds.has(i)) : [];
    const key = `${a.w}x${a.h}|${s}|${level}|${sun}|${lights.map((l) => `${l.x},${l.y}`).join(";")}|${wins.map((w) => w.x).join(",")}|${standing ? `${standing.x},${standing.y}` : ""}`;
    if (this.night?.key === key) return this.night.img;
    const W = a.w;
    const H = a.h;
    const px = new Uint8Array(W * H * 4);
    const night = [10, 15, 42];
    const glow = [45, 145, 255];
    const lampRgb = [255, 198, 118];
    const warm = rgb(SUN);
    const R = 46 * s;
    const RL = 32 * s;
    const BANDS = 5;
    const bayer = [0, 2, 3, 1];
    const wallH = sim.floor.wall.h;
    const BEAM = 78;
    for (let cy = 0; cy < H; cy += 2) {
      for (let cx = 0; cx < W; cx += 2) {
        let screenLit = 0;
        let lampLit = 0;
        for (const l of lights) {
          const dx = (cx - l.x) / 1.35;
          const dy = cy < l.y ? (cy - l.y) * 1.6 : cy - l.y;
          const d = Math.hypot(dx, dy) / R;
          if (d < 1) screenLit = Math.max(screenLit, 1 - d);

          const ldx = (cx - l.lx) / 1.15;
          const ldy = cy - l.ly;
          const ld = Math.hypot(ldx, ldy) / RL;
          if (ld < 1) lampLit = Math.max(lampLit, (1 - ld) * 0.92);
        }
        if (standing) {
          const d = Math.hypot((cx - standing.x) / 1.2, cy - (standing.y - 12 * s)) / (44 * s);
          if (d < 1) lampLit = Math.max(lampLit, (1 - d) * 0.95);
        }
        // The window itself, and its beam falling forward and to the right (as on the floor).
        let sunLit = 0;
        for (const w of wins) {
          if (cy >= w.y - 2 && cy < w.y + w.h + 2 && cx >= w.x - 2 && cx < w.x + w.w + 2) sunLit = Math.max(sunLit, sun);
          const dy = cy - wallH;
          if (dy < 0 || dy >= BEAM) continue;
          const shift = dy / 3;
          if (cx >= w.x + 2 + shift && cx < w.x + w.w - 2 + shift) sunLit = Math.max(sunLit, sun * 0.85 * (1 - dy / BEAM));
        }
        // Quantize into bands, dithering the edge between two bands for a pixel-art falloff.
        const band = (v: number) => {
          const f = v * BANDS;
          let b = Math.floor(f);
          if (f - b > (bayer[((cy >> 1) & 1) * 2 + ((cx >> 1) & 1)] + 0.5) / 4) b++;
          return Math.min(1, b / BANDS);
        };
        const glowL = band(screenLit);
        const lampL = band(lampLit);
        const sunL = band(sunLit);
        const light = Math.max(glowL, lampL, sunL);
        let tr = night[0], tg = night[1], tb = night[2];
        if (light > 0) {
          const wSun = sunL * 1.2;
          const wLamp = lampL;
          const wScreen = glowL;
          const ws = wSun + wLamp + wScreen;
          tr = (warm[0] * wSun + lampRgb[0] * wLamp + glow[0] * wScreen) / ws;
          tg = (warm[1] * wSun + lampRgb[1] * wLamp + glow[1] * wScreen) / ws;
          tb = (warm[2] * wSun + lampRgb[2] * wLamp + glow[2] * wScreen) / ws;
        }
        const warmDominant = sunL >= glowL || lampL > glowL;
        const alpha = dark * (0.62 * (1 - light) + (warmDominant ? 0.1 : 0.28) * light);
        const r = night[0] + (tr - night[0]) * light;
        const g = night[1] + (tg - night[1]) * light;
        const b = night[2] + (tb - night[2]) * light;
        for (let yy = cy; yy < Math.min(H, cy + 2); yy++) {
          for (let xx = cx; xx < Math.min(W, cx + 2); xx++) {
            const i = (yy * W + xx) * 4;
            px[i] = r;
            px[i + 1] = g;
            px[i + 2] = b;
            px[i + 3] = Math.round(alpha * 255);
          }
        }
      }
    }
    const img = this.makeImage(W, H, px);
    this.night = { key, img };
    return img;
  }

  /** The view on screen, and the last frame of the one before while it leaves. */
  private view: { focus: number | null; week: boolean; page: number; size: string } | null = null;
  private leaving: { img: Img; from: NonNullable<OfficeRenderer["view"]>; t0: number } | null = null;

  /** Notice a change of view while the old one is still on the surface, and keep a copy of it. */
  private trackView(): void {
    const sim = this.sim;
    const a = sim.area;
    const now = { focus: sim.focus, week: sim.focus === null && sim.week, page: sim.page, size: `${this.W}x${this.H}:${a.w}x${a.h}` };
    const was = this.view;
    this.view = now;
    if (!was || was.size !== now.size || sim.calm) {
      this.leaving = null;
      return;
    }
    // Going to a desk or back can turn the page underneath: that alone is no change.
    if (was.focus === now.focus && was.week === now.week && (was.page === now.page || now.focus !== null || now.week)) return;
    this.leaving = { img: this.surface.toImage(), from: was, t0: sim.t };
  }

  /**
   * The old view leaving over the new one: closing in on a desk, drawing back from it, the week wall
   * coming down like a blind and going up again, or the next desk or page sliding across.
   */
  private drawLeaving(): void {
    const l = this.leaving, now = this.view;
    if (!l || !now) return;
    const sim = this.sim;
    const p = (sim.t - l.t0) / VIEW_FRAMES;
    if (p >= 1) {
      this.leaving = null;
      return;
    }
    const a = sim.area;
    const e = 1 - (1 - p) ** 3;
    const { img, from } = l;
    this.clip(a.x, a.y, a.w, a.h, () => {
      if (from.week !== now.week) {
        // Down over the floor, or up off it.
        const edge = Math.round(a.h * (now.week ? e : 1 - e));
        if (now.week) this.imageRect(img, a.x, a.y + edge, a.w, a.h - edge, a.x, a.y + edge, a.w, a.h - edge);
        else this.imageRect(img, a.x, a.y + a.h - edge, a.w, edge, a.x, a.y, a.w, edge);
        this.rect(a.x, a.y + edge, a.w, 2, "#5e432b");
        this.rect(a.x, a.y + edge + 2, a.w, 3, INK, 0.3);
      } else if (from.focus === null || now.focus === null) {
        // The part of the floor the desk fills, at the shape of the whole view.
        const d = sim.floor.desks.find((q) => q.index === (now.focus ?? from.focus));
        const w = a.w * 0.24, h = a.h * 0.24;
        const cx = a.x + (d ? d.cx : a.w / 2), cy = a.y + (d ? d.cy : a.h / 2);
        const at = (k: number): Rect => ({ x: a.x + (cx - w / 2 - a.x) * k, y: a.y + (cy - h / 2 - a.y) * k, w: a.w + (w - a.w) * k, h: a.h + (h - a.h) * k });
        const r = at(e);
        if (from.focus === null) {
          const x = Math.max(a.x, Math.min(a.x + a.w - r.w, r.x)), y = Math.max(a.y, Math.min(a.y + a.h - r.h, r.y));
          this.imageRect(img, x, y, r.w, r.h, a.x, a.y, a.w, a.h, 1 - p);
        } else this.imageRect(img, a.x, a.y, a.w, a.h, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h), 1 - p * p);
      } else {
        // The way the arrows go, the short way round from last to first.
        const [to, was, n] = now.focus !== null ? [now.focus, from.focus!, sim.projects.length] : [now.page, from.page, sim.floor.pageCount];
        const next = n > 2 ? (to - was + n) % n <= n / 2 : to > was;
        const dx = Math.round((next ? -1 : 1) * a.w * e);
        this.image(img, dx, 0);
        this.rect(next ? a.x + a.w + dx : a.x + dx - 3, a.y, 3, a.h, INK, 0.3);
      }
    });
  }

  /** The step the last frame showed (-1: draw again whatever the pace). */
  private drawnAt = -1;

  /** Whether the office has moved on enough to be worth another frame (`frameSteps`). */
  get due(): boolean {
    return this.drawnAt < 0 || this.sim.t - this.drawnAt >= (this.leaving ? 1 : this.sim.frameSteps);
  }

  draw(): Frame {
    const sim = this.sim;
    this.drawnAt = sim.t;
    this.trackView();
    this.clear(BG);
    if (sim.focus === null && sim.week) this.drawWeek();
    else if (sim.focus === null) this.drawFloor();
    else this.drawOpenDesk();
    this.drawLeaving();
    this.drawBubble();
    this.drawBoardPanel();
    if (sim.ambient) this.drawAmbientNote();
    else {
      this.drawHeader();
      this.drawFooter();
    }
    if (sim.clockShown) this.drawClockOverlay();
    return this.snapshot();
  }

  /** The minute the flip clock last showed, and when its cards started turning. */
  private flip: { from: string; to: string; t0: number } | null = null;
  /** The footer ticker: which text is scrolling and since when. */
  private ticker = { text: "", t0: 0 };

  /**
   * The big pixel clock: analogue or digital, the date under it, tap anywhere to close.
   * No panel behind it: it floats over the dimmed room, lit from the top left like the room: a bevelled wooden bezel, a face sunk into it,
   * hands and markers that cast shadows, a ticking second hand and glass over it all;
   * or flip cards. It zooms out of the wall clock when it opens.
   */
  private drawClockOverlay(): void {
    const sim = this.sim;
    const a = sim.area;
    const tap = sim.inputMode === "pointer" ? "CLICK" : "TAP";
    const p = sim.clockFrame();
    // Out of the wall clock as it opens, back onto the wall as it closes.
    const e = sim.clockOpen
      ? sim.calm ? 1 : Math.min(1, Math.max(0, sim.t - sim.clockOpenedAt) / CLOCK_ZOOM)
      : 1 - Math.min(1, (sim.t - sim.clockClosedAt) / CLOCK_ZOOM);
    if (e <= 0) return;
    const ease = 1 - (1 - e) ** 3;
    // No panel: the clock floats over the dimmed room on its own shadow.
    this.rect(a.x, a.y, a.w, a.h, INK, 0.8 * ease);
    // Everything above the toggle is the face, with the date under it.
    const R = Math.max(12, Math.min(Math.floor((p.w - 24) / 2), Math.floor((p.h - 38) / 2)));
    const fx = p.x + Math.floor(p.w / 2), fy = p.y + 6 + R;
    // Zoom out of the wall clock: from its spot and size to the middle of the panel.
    const wall = sim.wallClockAt();
    const wx = sim.sx(wall.x), wy = sim.sy(wall.y);
    const cx = Math.round(wx + (fx - wx) * ease), cy = Math.round(wy + (fy - wy) * ease);
    const r = Math.max(6, Math.round(7 + (R - 7) * ease));
    if (sim.clockDigital) {
      const W = Math.min(p.w - 24, 200);
      this.drawFlipClock(cx, cy, Math.round(WALL_FLIP + (W - WALL_FLIP) * ease), Math.round(9 + (R * 2 - 15) * ease));
    }
    else this.drawAnalogue(cx, cy, r);
    // The room's light falls on it too: a little monitor-blue at night.
    if (!sim.clockDigital && sim.gloom > 0) this.circle(cx, cy, r + 2, "#1e3a8a", 0.14 * sim.gloom);
    if (e < 1) return;
    const date = sim.dateLine;
    this.text(date, Math.round(fx - textWidth(date) / 2), fy + R + 6, TEXT, 1, INK);
    const t = sim.clockToggleRect();
    if (t) this.button(t, sim.clockDigital ? "ANALOGUE" : "DIGITAL", false);
    const hint = `${tap} OUTSIDE TO CLOSE`;
    this.text(clip(hint, 36), Math.round(p.x + (p.w - textWidth(clip(hint, 36))) / 2), p.y + p.h + 6, TEXT, 1, null);
  }

  private drawAnalogue(cx: number, cy: number, r: number): void {
    const sim = this.sim;
    const now = sim.now;
    const hh = now.getHours(), mm = now.getMinutes(), ss = now.getSeconds();
    // Hung off the panel: a soft shadow down and to the right.
    this.circle(cx + 3, cy + 4, r + 2, INK, 0.22);
    this.circle(cx + 2, cy + 2, r + 2, INK, 0.18);
    // A wooden bezel, bevelled: lit edge top-left, dark edge bottom-right.
    this.circle(cx, cy, r + 2, "#20273a");
    this.circle(cx + 1, cy + 1, r + 1, "#4e3420");
    this.circle(cx - 1, cy - 1, r + 1, "#d4a874");
    this.circle(cx, cy, r, "#9a6c44");
    // The face sits below the bezel, which shades its top-left inside edge.
    const f = Math.max(4, r - Math.max(3, Math.round(r / 9)));
    this.circle(cx, cy, f, "#2c2418");
    this.circle(cx, cy, f, "#f4f1e8");
    this.circle(cx, cy, f, INK, 0.2);
    this.circle(cx + 2, cy + 2, f - 1, "#f4f1e8");
    // Markers: raised blocks at 12, 3, 6 and 9, dots between, each with a shadow.
    const big = Math.max(2, Math.round(f / 10));
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * Math.PI * 2;
      const size = i % 3 === 0 ? big + 1 : Math.max(1, big - 1);
      const mx = Math.round(cx + Math.cos(t) * (f - 4 - big) - size / 2), my = Math.round(cy + Math.sin(t) * (f - 4 - big) - size / 2);
      this.rect(mx + 1, my + 1, size, size, INK, 0.25);
      this.rect(mx, my, size, size, i % 3 === 0 ? "#20273a" : "#5a6079");
    }
    // The hands, each lifted above the face: shadow first, then the hand.
    const hand = (ang: number, len: number, width: number, color: string, tail = 0) => {
      const dx = Math.cos(ang), dy = Math.sin(ang);
      const draw = (ox: number, oy: number, c: string, alpha: number) => {
        for (let o = 0; o < width; o++) {
          // Thicken across the hand, not along it.
          const px = Math.round(-dy * (o - (width - 1) / 2)), py = Math.round(dx * (o - (width - 1) / 2));
          this.line(Math.round(cx - dx * tail) + px + ox, Math.round(cy - dy * tail) + py + oy, Math.round(cx + dx * len) + px + ox, Math.round(cy + dy * len) + py + oy, c, alpha);
        }
      };
      draw(2, 2, INK, 0.22);
      draw(0, 0, color, 1);
    };
    const ha = (((hh % 12) + mm / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    const ma = ((mm + ss / 60) / 60) * Math.PI * 2 - Math.PI / 2;
    // The second hand ticks, overshooting a touch and settling back.
    const frac = now.getMilliseconds() / 1000;
    const kick = sim.calm || frac > 0.18 ? 0 : 0.35 * Math.sin((frac / 0.18) * Math.PI);
    const sa = ((ss + kick) / 60) * Math.PI * 2 - Math.PI / 2;
    const thick = Math.max(2, Math.round(f / 14));
    hand(ha, Math.round(f * 0.5), thick + 1, "#20273a");
    hand(ma, Math.round(f * 0.78), thick, "#20273a");
    hand(sa, Math.round(f * 0.86), 1, "#d9483b", Math.round(f * 0.18));
    // A domed cap over the hands' pivot.
    this.circle(cx, cy, thick + 1, "#20273a");
    this.circle(cx, cy, Math.max(1, thick), "#d9483b");
    this.rect(cx - 1, cy - 1, 1, 1, "#ffb3a8");
    // Glass: a soft sheen and a bright glint across the top left.
    this.circle(Math.round(cx - f * 0.35), Math.round(cy - f * 0.38), Math.round(f * 0.42), "#ffffff", 0.1);
    for (let i = 0; i < 9; i++) {
      const t = Math.PI * (1.08 + i * 0.045);
      this.rect(Math.round(cx + Math.cos(t) * (f - 3)), Math.round(cy + Math.sin(t) * (f - 3)), 2, 1, "#ffffff", 0.55 - i * 0.04);
    }
  }

  /** Flip cards for HH:MM: lighter top halves, a split line and hinges, each card on its own shadow. */
  /**
   * The office cairn at its base (x, y): 2x voxel river stones from broad base to tiny pebble,
   * placement toss arc, dynamic leaning shadow, sand puff, bouncing toppled stones, and new-best shimmer.
   * Note: the sand garden tray itself is baked into `floorMap()`.
   */
  private drawCairn(x: number, y: number): void {
    const sim = this.sim;
    const c = sim.cairn;
    const swayAge = sim.t - c.swayAt;
    const fallAge = sim.t - c.fallAt;
    // Sway: grows when it is going to fall, dies away when it settles. Reduce Motion keeps it still.
    let amp = 0;
    if (!sim.calm && swayAge < CAIRN_SWAY) amp = c.falls ? 0.6 + 2.4 * (swayAge / CAIRN_SWAY) : 1.6 * (1 - swayAge / CAIRN_SWAY);
    const lean = amp * Math.sin(swayAge / 4);
    const tossAge = sim.t - c.placedAt;
    // Dynamic ground shadow expanding with stack height and wobble lean.
    this.rect(Math.round(x - 6 + Math.max(-2, Math.min(4, lean))), y - 1, 11 + Math.min(7, c.stones), 2, INK, 0.22);

    let top = 0;
    for (let i = 0; i < c.stones; i++) {
      const s = cairnStone(i);
      const up = c.stones > 1 ? i / (c.stones - 1) : 0;
      let sx = Math.round(x + s.dx + lean * up * up);
      let sy = Math.round(y - top);
      const ang = (((i * 29 + 7) % 11) - 5) * 0.035 + (i === c.stones - 1 ? lean * 0.04 : 0);
      if (i === c.stones - 1 && !sim.calm && tossAge >= 0 && tossAge < 12) {
        if (c.tossFrom) {
          const f = tossAge / 12;
          const fx = sim.sx(c.tossFrom.x);
          const fy = sim.sy(c.tossFrom.y) - 8;
          sx = Math.round(fx + (sx - fx) * f);
          sy = Math.round(fy + (sy - fy) * f - Math.sin(f * Math.PI) * 9);
        } else {
          sy -= Math.round((12 - tossAge) / 4);
        }
      }
      const sm = this.atlas(`cairn:${i}`, () => CAIRN_STONE_MODELS[Math.min(i, CAIRN_STONE_MODELS.length - 1)]);
      this.stack(sm, sx, sy, ang, { k: 1 });
      top += s.h;
    }

    // Little sand/dust puffs ride the shared batch now (spawned on seat/topple).
    // Quiet golden shimmer on a new cairn height record.
    const bestAge = sim.t - c.newBestAt;
    if (!sim.calm && bestAge >= 0 && bestAge < 70) {
      this.circle(x, y - top - 2, 2 + Math.sin(bestAge / 6), "#ffe066", 0.55 * (1 - bestAge / 70));
      if (bestAge < 50) this.textC(`BEST ${c.best}!`, x, y - top - 11 - Math.floor(bestAge * 0.12), "#ffe066", 1, INK);
    }

    // Scattered toppled stones bouncing across the sand tray/floor until tidied.
    if (c.fallenStones.length > 0 && fallAge < CAIRN_FALL) {
      const fade = fallAge > CAIRN_FALL - 24 ? (CAIRN_FALL - fallAge) / 24 : 1;
      for (const fs of c.fallenStones) {
        const f = sim.calm ? 1 : Math.min(1, fs.t / Math.max(1, fs.dur));
        const arc = sim.calm || f >= 1 ? 0 : Math.abs(Math.sin(f * Math.PI * 1.5)) * (1 - f * 0.45) * 6;
        const px = Math.round(sim.sx(fs.sx) + (sim.sx(fs.tx) - sim.sx(fs.sx)) * f);
        const py = Math.round(sim.sy(fs.sy) + (sim.sy(fs.ty) - sim.sy(fs.sy)) * f - arc);
        const sm = this.atlas(`cairn:${fs.idx}`, () => CAIRN_STONE_MODELS[Math.min(fs.idx, CAIRN_STONE_MODELS.length - 1)]);
        if (fade > 0.4) {
          this.shadow(sm, px, py, fs.ang, 1, 1, 0.22 * fade, 1);
          this.stack(sm, px, py, fs.ang, { k: 1 });
        }
      }
    }
  }

  private drawFlipClock(cx: number, cy: number, W: number, maxH: number): void {
    const sim = this.sim;
    const time = sim.clockText;
    // A changed minute turns the cards that changed.
    if (!this.flip || this.flip.to !== time) this.flip = { from: this.flip?.to ?? time, to: time, t0: sim.t };
    const turn = sim.calm ? 1 : Math.min(1, (sim.t - this.flip.t0) / 14);
    const digits = time.replace(":", "").split("");
    const old = this.flip.from.replace(":", "").split("");
    // Everything scales with the width, from the wall's 22px up to the overlay's 200.
    const s = Math.min(1, W / 200);
    const colon = Math.max(2, Math.round(8 * s));
    const gap = Math.max(1, Math.round(3 * s));
    const inner = Math.max(1, Math.round(3 * s));
    const cw = Math.max(4, Math.floor((W - colon - gap * 2 - inner * 2) / 4));
    const ch = Math.max(6, Math.min(Math.round(cw * 1.45), maxH));
    // The digit fills about two thirds of its card.
    const k = Math.max(1, Math.min(Math.floor((cw * 0.66) / textWidth("8")), Math.floor((ch * 0.66) / 5)));
    const sh = W < 60 ? 1 : 2;
    const total = cw * 4 + inner * 2 + gap * 2 + colon;
    let x = Math.round(cx - total / 2);
    const y = Math.round(cy - ch / 2);
    const card = (cx0: number, d: string, prev: string) => {
      const mid = y + Math.floor(ch / 2);
      this.rect(cx0 + sh, y + sh + 1, cw, ch, INK, 0.35);
      const face = (dd: string, top: boolean, y0: number, h: number) =>
        this.clip(cx0, y0, cw, h, () => {
          this.rect(cx0, y, cw, ch, top ? "#323b52" : "#262d40");
          this.text(dd, Math.round(cx0 + (cw - textWidth(dd, k)) / 2), Math.round(y + (ch - 5 * k) / 2), "#f4f6fa", k, null);
        });
      const flipping = turn < 1 && d !== prev;
      // Settled halves: the new top, and the bottom still old until the flap lands.
      face(d, true, y, mid - y);
      face(flipping && turn < 0.5 ? prev : d, false, mid, y + ch - mid);
      if (flipping) {
        if (turn < 0.5) {
          // The old top folds down toward the hinge.
          const h = Math.max(1, Math.round((mid - y) * (1 - turn * 2)));
          face(prev, true, mid - h, h);
          this.rect(cx0, mid - h, cw, 1, "#ffffff", 0.25);
        } else {
          // The new bottom falls open below it.
          const h = Math.max(1, Math.round((y + ch - mid) * (turn - 0.5) * 2));
          face(d, false, mid, h);
          this.rect(cx0, mid + h - 1, cw, 1, INK, 0.4);
        }
      }
      this.rect(cx0, y, cw, 1, "#4a5370");
      // At 1× the hinge line would land on the digit's middle row and turn an 8 into a 0.
      if (k > 1) this.rect(cx0, mid, cw, 1, "#10131c");
      if (cw >= 10) {
        this.rect(cx0 - 1, mid - 1, 2, 3, "#8a93a8");
        this.rect(cx0 + cw - 1, mid - 1, 2, 3, "#8a93a8");
      }
    };
    for (let i = 0; i < 4; i++) {
      card(x, digits[i] ?? "0", old[i] ?? digits[i] ?? "0");
      x += cw + (i === 1 ? gap + colon + gap : inner);
      if (i === 1) {
        // The colon blinks with the seconds.
        const on = sim.calm || sim.now.getSeconds() % 2 === 0;
        const dot = Math.max(1, Math.round(k * 0.8));
        const colonX = x - gap - colon + Math.floor((colon - dot) / 2);
        for (const dy of [-1, 1]) {
          const dyy = Math.round(y + ch / 2 + dy * ch * 0.18 - dot / 2);
          this.rect(colonX + 1, dyy + 1, dot, dot, INK, 0.3);
          this.rect(colonX, dyy, dot, dot, on ? "#e8ecf4" : "#5a6079");
        }
      }
    }
  }

  // ── The week wall (calendar mode) ──────────────────────────────────

  private drawWeek(): void {
    const sim = this.sim;
    const v = sim.weekView;
    if (!v) return;
    // A big cork wall: pinstripe backing, then the day boards and the red tray.
    this.rect(v.area.x, v.area.y, v.area.w, v.area.h, "#6c543a");
    for (let y = 0; y < v.area.h; y += 4) this.rect(v.area.x, v.area.y + y, v.area.w, 1, "#5e4832", 0.5);
    for (const c of v.cols) {
      if (c.isWeekend) this.rect(c.rect.x, c.rect.y, c.rect.w, c.rect.h, NIGHT, 0.35);
      this.rect(c.rect.x, c.rect.y, c.rect.w, c.rect.h, CORK, c.isWeekend ? 0.75 : 1);
      this.rect(c.head.x, c.head.y, c.head.w, c.head.h, c.isToday ? "#ffe066" : "#8f6a40");
      const label = clip(c.label, Math.floor(c.head.w / 4) - 1);
      this.text(label, c.head.x + 3, c.head.y + 2, c.isToday ? "#1d2232" : TEXT, 1, null);
      for (const p of c.pins) this.drawPin(p);
      if (c.more > 0) this.text(`+${c.more}`, c.rect.x + 3, c.rect.y + c.rect.h - 9, TEXT_DIM, 1, null);
    }
    const t = v.tray;
    this.rect(t.rect.x, t.rect.y, t.rect.w, t.rect.h, "#7a2e2e");
    this.rect(t.rect.x, t.rect.y, t.rect.w, 11, "#d9483b");
    const over = `OVERDUE ${t.pins.length + t.more}`;
    this.text(clip(over, Math.floor(t.rect.w / 4) - 1), t.rect.x + 3, t.rect.y + 2, "#ffffff", 1, null);
    for (const p of t.pins) this.drawPin(p);
    if (t.more > 0) this.text(`+${t.more}`, t.rect.x + t.rect.w - 20, t.rect.y + t.rect.h - 9, TEXT, 1, null);
  }

  private drawPin({ x, y, w, h, lines, accent, priority }: WeekPin): void {
    const pal = PRIORITY_PAL[priority];
    this.rect(x, y, w, h, "#efe8d6");
    this.rect(x, y, 3, h, pal.h);
    this.rect(x, y, w, 1, "#ffffff", 0.5);
    lines.forEach((line, i) => this.text(line, x + 5, y + 2 + i * WEEK_PIN_LINE, INK, 1, null));
    this.rect(x + w - 4, y + 1, 3, 3, accent);
  }

  // ── The office floor ──────────────────────────────────────────────────

  /** Ground two-layer shadows: a tight dark contact shadow plus a softer directional sun shadow. */
  private drawTwoShadow(m: AtlasHandle<Img>, x: number, y: number, ang: number, dx: number, dy: number, k: number): void {
    this.shadow(m, x, y, ang, 0, 1, 0.22, k);
    this.shadow(m, x, y, ang, dx, dy, 0.14 + 0.16 * this.sim.daylight, k);
  }

  private drawFloor(): void {
    const sim = this.sim;
    const a = sim.area;
    const F = sim.floor;
    const ox = a.x;
    const oy = a.y;
    const day = sim.daylight;
    this.clip(a.x, a.y, a.w, a.h, () => {
      this.image(this.floorMap(day), ox, oy + F.wall.h);
      this.image(this.wallMap(day), ox, oy);
      if (sim.season || sim.raining) {
        F.windows.forEach((w, i) => {
          if (!sim.blinds.has(i)) this.drawWeather(ox + w.x, oy + w.y, w.w, w.h);
        });
      }
      this.drawDoneBoard(ox + F.doneBoard.x, oy + F.doneBoard.y, F.doneBoard.w, F.doneBoard.h);
      // Off the wall while the big clock is out (it is the same clock).
      if (!sim.clockShown) this.drawClock(ox + F.clock.x, oy + F.clock.y);
      this.drawLightSwitch(ox + F.lightSwitch.x, oy + F.lightSwitch.y, F.lightSwitch.w, F.lightSwitch.h);
      this.drawOfficeDoors(ox, oy);
      this.drawEntryDoor(ox, oy);
      this.drawDockPad(ox, oy);

      this.drawTraces(ox, oy);

      // Sunlit dust motes ride the shared batch now (spawned in step());
      // the slow cloud shadow below still dims the sunbeams window to window.
      if (day > 0.3 && !sim.calm && !sim.raining) {
        const cycle = sim.t % 1200;
        if (cycle < 220) {
          // Same slant as the baked beams (x + 1 per 3px down): only darken where
          // sunlight actually falls, fading per-slice by distance from the cloud core.
          const cloudLX = -50 + (cycle / 220) * (a.w + 90) + 23;
          const edge = Math.sin((cycle / 220) * Math.PI);
          for (const [wi, w] of F.windows.entries()) {
            if (sim.blinds.has(wi)) continue;
            for (let i = 0; i < 26; i++) {
              const sliceCX = w.x + 2 + i + (w.w - 4) / 2;
              const overlap = Math.max(0, 1 - Math.abs(sliceCX - cloudLX) / 38);
              if (overlap <= 0) continue;
              this.rect(ox + w.x + 2 + i, oy + F.wall.h + i * 3, w.w - 4, 3, INK, 0.28 * day * overlap * edge);
            }
          }
        }
      }

      // Everything that stands on the floor, back to front.
      const items: Drawable[] = [];
      for (const d of F.desks) this.queueDesk(items, d, ox, oy);
      // After dark only whoever is working late is still here.
      for (const w of sim.workers.values()) {
        if (!sim.deskFor(w)) continue;
        items.push({ y: w.y + (w.mode === "sit" ? 0 : 0.5), draw: () => this.drawWorker(w, ox, oy) });
      }
      const j = sim.janitor;
      if (j) items.push({ y: j.y + 0.5, draw: () => this.drawJanitor(j, ox, oy) });
      if (sim.cat) {
        const c = sim.catAt();
        // On a desk it draws after the desk; on the floor it sorts like anyone else.
        items.push({ y: c.lift ? c.y + 3.5 * F.zoom + 0.1 : c.y + 0.4, draw: () => this.drawCat(ox, oy) });
      }
      for (const r of sim.robots) items.push({ y: r.y + 0.5, draw: () => this.drawRobot(r, ox, oy) });
      const prop = (m: AtlasHandle<Img>, x: number, y: number) =>
        items.push({
          y,
          draw: () => {
            this.drawTwoShadow(m, ox + x, oy + y, 0, 3, 2, 1);
            this.stack(m, ox + x, oy + y, 0, { k: 1 });
          },
        });
      // Printer (shakes gently when being bonked for a jam).
      const prShake = sim.t - sim.printerBonkAt >= 0 && sim.t - sim.printerBonkAt < 28 && !sim.calm ? (sim.t % 4 < 2 ? 1 : -1) : 0;
      prop(this.atlas("coffee", () => COFFEE), F.coffee.x, F.coffee.y);
      prop(this.atlas("cooler", () => COOLER), F.cooler.x, F.cooler.y);
      prop(this.atlas("bin", () => BIN), F.bin.x, F.bin.y);
      prop(this.atlas("printer", () => PRINTER), F.printer.x + prShake, F.printer.y);
      if (F.lounge) {
        const { sofa, lamp } = F.lounge;
        const k = F.zoom / 2;
        for (const [key, model, p] of [["sofa", SOFA, sofa], ["lamp", LAMP, lamp]] as const) {
          items.push({
            y: p.y,
            draw: () => {
              const m = this.atlas(key, () => model);
              this.shadow(m, ox + p.x, oy + p.y, 0, 2, 2, 0.3, k);
              this.stack(m, ox + p.x, oy + p.y, 0, { k });
            },
          });
        }
      }
      items.push({ y: F.cairn.y, draw: () => this.drawCairn(ox + F.cairn.x, oy + F.cairn.y) });
      // Transient floor messes: knocked mugs, loose desk sheets, coffee spills.
      for (const m of sim.messes) {
        const f = m.state === "fly" && m.dur > 0 ? Math.min(1, m.t / m.dur) : 1;
        const arc = m.state === "fly" ? Math.sin(f * Math.PI) * m.arcH : 0;
        const mx = Math.round(ox + m.x);
        const my = Math.round(oy + m.y - arc);
        items.push({
          y: m.kind === "spill" ? m.y - 0.8 : m.y + 0.55,
          draw: () => {
            if (m.kind === "spill") {
              this.rect(mx - 4, my - 2, 8, 4, "#4a2713", 0.72);
              this.rect(mx - 2, my - 1, 5, 2, "#6b3e22", 0.78);
              return;
            }
            if (m.kind === "paper") {
              this.rect(mx - 2, my - 1, 4, 3, "#ddd5bf");
              this.rect(mx - 2, my - 2, 4, 2, "#f3eedf");
              return;
            }
            const mug = this.atlas("carry-mug", () => CARRY_MUG);
            this.shadow(mug, mx, oy + m.y, 0.9, 1, 1, 0.25, 1);
            this.stack(mug, mx, my, m.state === "fly" ? m.t * 0.25 : 0.9, { k: 1 });
          },
        });
      }
      // Planters alternate tall snake-plants and bushy pothos down the row, every third a bonsai; a touch makes one sway.
      F.plants.forEach((p, i) => {
        const age = sim.t - (sim.plantTouched.get(i) ?? -999);
        const sway = age < 40 ? Math.round(Math.sin(age / 2.5) * 2 * (1 - age / 40)) : 0;
        const kind = planterKind(i);
        prop(this.atlas(`planter-${kind}`, () => (kind === "bonsai" ? PLANTER_BONSAI : kind === "bush" ? PLANTER_BUSH : PLANTER_TALL)), p.x + sway, p.y);
      });
      // Crumpled paper: high arcs in flight (tumbling as they go), flat ones the robot hasn't fetched.
      for (const p of sim.papers) {
        const f = p.state === "fly" ? Math.min(1, p.t / p.dur) : 1;
        const arc = p.state === "fly" ? Math.sin(f * Math.PI) * p.arcH : 0;
        const tumble = p.state === "fly" && (p.t >> 2) % 2 === 1;
        items.push({
          y: p.y + 0.6,
          draw: () => {
            // Tumbling: wide one frame, tall the next.
            const w = tumble ? 2 : 3, h = tumble ? 3 : 2;
            const sh = tumble ? "#c9c2b2" : "#efe8d6";
            this.rect(ox + p.x - 1, oy + p.y - h - arc, w, h, sh);
            if (!tumble) this.rect(ox + p.x - 1, oy + p.y - 1 - arc, 3, 1, "#c9c2b2");
          },
        });
      }
      items.sort((p, q) => p.y - q.y);
      for (const it of items) it.draw();
      this.drawPropFx(ox, oy);


      // After dark the room dims, and each lit monitor is a light: a pool of screen-blue light on its
      // desk, its piles and whoever sits there, the rest of the room left dark.
      const dark = sim.gloom;
      // The lights on after dark: a warm wash instead of the night.
      if (sim.lights === "on" && day < 1) this.rect(a.x, a.y, a.w, a.h, "#ffe9b0", 0.05 * (1 - day));
      if (dark > 0.02) {
        this.image(this.nightMap(dark), a.x, a.y);
        for (const d of F.desks) {
          if (!d.holder && !sim.agentAt(d)) continue;
          const s = sim.floor.zoom / 2;
          const flicker = 0.5 + 0.5 * Math.sin((sim.t + d.cx * 7) / 9);
          this.circle(ox + d.cx, oy + d.cy - 13 * s, 4 * s, GLOW, 0.08 * dark * flicker);
          this.circle(ox + d.cx + 14 * s, oy + d.cy - 12 * s, 4 * s, "#ffcf87", 0.07 * dark);
        }
      }
      // Name tags float above the scene (and the dark) so people never hide them.
      for (const d of F.desks) this.drawNameTag(d, ox, oy);
      this.drawRobotTags(ox, oy);
      this.drawFloorFx(ox, oy);
      this.drawSays(ox, oy);
      if (sim.showPaths) this.drawPathDebug(ox, oy);
      // A soft vignette for depth.
      for (let i = 0; i < 6; i++) {
        this.rect(a.x, a.y + a.h - 1 - i, a.w, 1, INK, 0.05 * (6 - i));
        this.rect(a.x + i, a.y, 1, a.h, INK, 0.04 * (6 - i));
        this.rect(a.x + a.w - 1 - i, a.y, 1, a.h, INK, 0.04 * (6 - i));
      }
    });
  }

  /** Temporary pathfinding debug: live routes, walkway aisles/lanes and BFS desk blocks. */
  private drawPathDebug(ox: number, oy: number): void {
    const sim = this.sim;
    const F = sim.floor;
    // Inflated desk footprints the robot/janitor/cat BFS steers around.
    for (const d of F.desks) {
      const r = d.hit;
      this.rect(ox + r.x, oy + r.y, r.w, 1, "#d9483b", 0.85);
      this.rect(ox + r.x, oy + r.y + r.h - 1, r.w, 1, "#d9483b", 0.85);
      this.rect(ox + r.x, oy + r.y, 1, r.h, "#d9483b", 0.85);
      this.rect(ox + r.x + r.w - 1, oy + r.y, 1, r.h, "#d9483b", 0.85);
    }
    // Machine + planter footprints the BFS walkers steer around.
    for (const r of sim.propBlocks()) {
      this.rect(ox + r.x, oy + r.y, r.w, 1, "#ff9e44", 0.85);
      this.rect(ox + r.x, oy + r.y + r.h - 1, r.w, 1, "#ff9e44", 0.85);
      this.rect(ox + r.x, oy + r.y, 1, r.h, "#ff9e44", 0.85);
      this.rect(ox + r.x + r.w - 1, oy + r.y, 1, r.h, "#ff9e44", 0.85);
    }
    const poly = (x0: number, y0: number, pts: { x: number; y: number }[], color: string) => {
      let px = x0, py = y0;
      this.rect(Math.round(ox + px) - 1, Math.round(oy + py) - 1, 3, 3, color, 0.95);
      for (const p of pts) {
        this.line(Math.round(ox + px), Math.round(oy + py), Math.round(ox + p.x), Math.round(oy + p.y), color, 0.9);
        this.rect(Math.round(ox + p.x) - 1, Math.round(oy + p.y) - 1, 2, 2, color, 0.9);
        px = p.x;
        py = p.y;
      }
      // Destination cross.
      this.line(Math.round(ox + px) - 3, Math.round(oy + py) - 3, Math.round(ox + px) + 3, Math.round(oy + py) + 3, color, 0.95);
      this.line(Math.round(ox + px) - 3, Math.round(oy + py) + 3, Math.round(ox + px) + 3, Math.round(oy + py) - 3, color, 0.95);
    };
    for (const w of sim.workers.values()) if (w.mode === "walk" && w.path.length) poly(w.x, w.y, w.path, "#ffe066");
    const r = sim.robot;
    if (r && r.mode === "walk" && r.path.length) poly(r.x, r.y, r.path, "#8fe0ff");
    const j = sim.janitor;
    if (j && j.mode === "walk" && j.path.length) poly(j.x, j.y, j.path, "#7cc46a");
    const c = sim.cat;
    if (c && c.mode === "walk" && c.path.length) poly(c.x, c.y, c.path, "#ff8ad4");
    // Legend, bottom-left above the front strip.
    const lx = ox + 3, ly = oy + F.h - 24;
    this.rect(lx - 1, ly - 2, 100, 20, INK, 0.8);
    this.text("P PATHS", lx + 1, ly, "#ffe066");
    this.text("W", lx + 1, ly + 8, "#ffe066");
    this.text("R", lx + 9, ly + 8, "#8fe0ff");
    this.text("J", lx + 17, ly + 8, "#7cc46a");
    this.text("C", lx + 25, ly + 8, "#ff8ad4");
    this.rect(lx + 33, ly + 8, 5, 1, "#d9483b", 0.9);
    this.text("BLOCK", lx + 40, ly + 8, TEXT_DIM);
    this.rect(lx + 66, ly + 8, 5, 1, "#ff9e44", 0.9);
    this.text("PROP", lx + 73, ly + 8, TEXT_DIM);
  }

  /** What's outside: snowflakes drifting down, rain streaks, or leaves blowing past. */
  private drawWeather(x: number, y: number, w: number, h: number): void {
    const season = this.sim.season;
    const rain = this.sim.raining;
    if (!season && !rain) return;
    const t = this.sim.t;
    if (rain) {
      for (let i = 0; i < 6; i++) {
        const ry = Math.floor((i * 23 + t * 1.1) % h);
        const rx = x + Math.max(1, Math.min(w - 2, (i * 9 + x * 5 - ry) % (w - 2)));
        this.rect(rx, y + ry, 1, 2, "#b4dcff", 0.55);
      }
      return;
    }
    const n = season === "snow" ? 7 : 3;
    for (let i = 0; i < n; i++) {
      const speed = season === "snow" ? 0.18 + (i % 3) * 0.07 : 0.35 + (i % 2) * 0.15;
      const fy = Math.floor((i * 37 + x + t * speed) % h);
      const drift = season === "snow" ? Math.round(Math.sin((t + i * 40) / 30) * 2) : Math.floor((t * speed * 0.8 + i * 23) % w);
      const fx = season === "snow" ? (i * 11 + x * 3) % (w - 2) + drift : drift;
      const px = x + Math.max(0, Math.min(w - 2, fx));
      if (season === "snow") this.rect(px, y + fy, 1, 1, "#ffffff", 0.9);
      else this.rect(px, y + fy, 2, 1, i % 2 ? "#e07a2f" : "#c2452a");
    }
  }

  private drawLightSwitch(x: number, y: number, w: number, h: number): void {
    const on = this.sim.lightsOn;
    this.rect(x, y, w, h, "#d8dce6");
    this.rect(x, y + h - 1, w, 1, "#8a93a8");
    this.rect(x + 1, y + (on ? 1 : h - 4), w - 2, 3, "#5a6079");
  }

  /**
   * The hidden offices in the left wall: the manager's (mid-wall) and the
   * janitor's closet (bottom-left). Shut, each is only a seam in the wall
   * with a woven mat on the floorboards marking the spot — the wall shows no
   * window, but the office window around the corner seeps constant blind-slat
   * light onto the boards (baked into the floor). Stirring, the blinds part:
   * the wedge brightens and his shadow shows behind the slats. Peeking, the
   * doorway spills a full wedge with his shadow in it and he stands in it
   * facing the room. The closet sits dark and open at night, when he's out.
   */
  private drawOfficeDoors(ox: number, oy: number): void {
    const sim = this.sim;
    const F = sim.floor;
    const M = F.manager;
    const mx = ox + M.x, my = oy + M.y;
    const stirring = sim.manager.mode === "stir" && !sim.night;
    const peeking = sim.manager.mode === "peek" && !sim.night;
    const night = sim.night;
    const cy = my + Math.floor(M.h / 2);
    // Woven floormats, flat on the boards: coir field, darker border, name.
    const mat = (r: Rect, label: string) => {
      const px = ox + r.x, py = oy + r.y;
      this.rect(px, py + r.h - 1, r.w, 1, INK, 0.3);
      this.rect(px, py, r.w, r.h - 1, "#8a6a42");
      this.rect(px, py, r.w, 1, "#a38052");
      this.rect(px, py, 1, r.h - 1, "#5e432b");
      this.rect(px + r.w - 1, py, 1, r.h - 1, "#5e432b");
      this.text(label, Math.round(px + (r.w - textWidth(label)) / 2), py + 1, "#3a2a1a", 1, null);
    };
    mat(F.managerMat, "MGR");
    mat(F.janitorMat, "JAN");
    // Stirring: the blinds part — the wedge brightens along the same slant,
    // with slat shadows banding across it.
    if (stirring) {
      const reach = 24;
      const stop = my + 2;
      for (let i = 0; i < reach; i++) {
        const half = 2 + Math.round((i / reach) * 6);
        const cyy = stop + Math.floor(i * 0.45);
        this.rect(mx + M.w + i, cyy - half, 1, half * 2, "#ffd9a0", 0.1 * (1 - i / reach));
      }
      for (const dy of [-6, -2, 2, 6]) {
        const i0 = Math.max(0, ((Math.abs(dy) - 2) / 6) * reach);
        if (i0 >= reach) continue;
        this.line(
          Math.round(mx + M.w + i0),
          Math.round(stop + i0 * 0.45 + dy),
          Math.round(mx + M.w + reach),
          Math.round(stop + reach * 0.45 + dy),
          INK,
          0.22,
        );
      }
    }
    // Warm spill first (under everyone), fanning out from the doorway.
    if (peeking) {
      const warm = sim.lightsOn ? 0.5 : 0.34;
      const reach = 44;
      for (let i = 0; i < reach; i++) {
        const half = 4 + Math.round((i / reach) * 12);
        const a = warm * (1 - i / reach);
        this.rect(mx + M.w + i, cy - half, 1, half * 2, "#ffd9a0", a * 0.5);
      }
      // His silhouette shadow stretching into the spill, slanting down.
      for (let i = 0; i < 26; i++) {
        this.rect(mx + M.w + 6 + i, cy + 2 + Math.floor(i / 6), 1, 5, INK, 0.22 * (1 - i / 26));
      }
      // Dust motes drifting in the doorway light.
      if (!sim.calm) {
        for (let i = 0; i < 2; i++) {
          const age = (sim.t * 0.4 + i * 23) % 36;
          this.px(Math.round(mx + M.w + 4 + age), Math.round(cy - 8 + ((i * 11 + age * 0.5) % 16)), "#fff6d6", 1, 0.5);
        }
      }
    }
    // The doorway: a lit recess while he's out, otherwise only a
    // sliding-panel seam in the side wall.
    if (peeking) {
      this.rect(mx - 1, my - 3, M.w + 3, M.h + 5, "#20273a");
      this.rect(mx, my - 2, M.w + 1, 1, "#4e5875");
      this.rect(mx, my + M.h + 1, M.w + 1, 1, "#1e2230");
      // Open doorway: lit interior, panel slid flat against the left jamb.
      this.rect(mx + 1, my, M.w - 1, M.h, "#ffdf9e");
      this.rect(mx + 1, my, M.w - 1, 2, "#fff3d0");
      this.rect(mx, my + 1, 2, M.h - 1, "#7c5534");
      this.rect(mx + 1, my + 1, 1, M.h - 2, "#4e3420");
    } else {
      this.rect(mx + 2, my, 1, M.h, night ? "#1a2130" : "#2e3548");
      this.rect(mx + 2, my + Math.floor(M.h / 2), 1, 2, "#4a5370");
    }
    // Stirring: his soft shadow behind the parted blinds, swaying closer —
    // slats drawn over him, so he reads as behind them.
    if (stirring) {
      const sway = sim.calm ? 0 : Math.round(Math.sin(sim.t / 9) * 1);
      const sx = mx + 3 + sway, sy = my + 5;
      this.rect(mx + 1, my + 1, M.w - 2, M.h - 2, "#ffdf9e");
      this.circle(sx + 2, sy + 2, 2, INK, 0.4);
      this.rect(sx, sy + 4, 4, 8, INK, 0.4);
      for (let b = 0; b < 7; b++) this.rect(mx + 1, my + 2 + b * 4, M.w - 2, 1, INK, 0.3);
    }
    // He stands in the doorway facing the room (+x), hopping for PARKOUR.
    if (peeking) {
      const m = this.atlas("manager", () => buildPerson(managerLook(), { side: true }));
      const hopAge = sim.t - sim.manager.hop;
      const hop = !sim.calm && hopAge >= 0 && hopAge < PARTY_FRAMES ? Math.round(Math.abs(Math.sin(hopAge / 5)) * 3) : 0;
      const fx = mx + 6, fy = my + M.h - 4 - hop;
      const z = sim.floor.zoom / 2;
      this.drawTwoShadow(m, fx, my + M.h - 4, Math.PI / 2, z, z, z);
      this.stack(m, fx, fy, Math.PI / 2, { k: z });
    }
    // The janitor's closet seam below; dark and open at night, when he's out.
    const J = F.janitorMat;
    const jx = ox, jy = oy + J.y - 6;
    if (night && sim.janitor) {
      this.rect(jx - 1, jy - 2, 9, 22, "#20273a");
      this.rect(jx + 1, jy, 6, 20, "#10131c");
    } else {
      this.rect(jx + 2, jy, 1, 20, "#2e3548");
    }
  }

  /**
   * The robot's charging pad on the front strip: floor paint, drawn with the
   * architecture so it always sits under the robot (and any paper or feet
   * crossing it) instead of sorting over them. Lit while it is docked.
   */
  private drawDockPad(ox: number, oy: number): void {
    const sim = this.sim;
    if (!sim.robot) return;
    const r = sim.robot;
    const home = sim.dockHome();
    const docked = r.mode === "idle" && r.desk === null && Math.abs(r.x - home.x) < 1 && Math.abs(r.y - home.y) < 1;
    this.rect(ox + home.x - 9, oy + home.y - 5, 18, 11, "#20273a");
    this.rect(ox + home.x - 8, oy + home.y - 4, 16, 9, "#2e3a52");
    this.rect(ox + home.x - 8, oy + home.y - 4, 16, 1, docked ? "#8fe0ff" : "#4a5068");
    this.rect(ox + home.x - 8, oy + home.y + 4, 16, 1, docked ? "#8fe0ff" : "#4a5068", docked ? 0.9 : 0.5);
    if (docked) this.circle(ox + home.x, oy + home.y + 1, 8, "#8fe0ff", 0.12 + 0.05 * Math.sin(sim.t / 9));
  }

  /**
   * The main entrance in the right wall: glass double doors with a green lamp
   * above and an EXIT mat on the boards. It stands open with a cool spill
   * while anyone streams through at dusk or dawn.
   */
  /** Scraps, crumbs and leaves the day left on the boards. */
  private drawTraces(ox: number, oy: number): void {
    for (const t of this.sim.traces) {
      const x = ox + t.x, y = oy + t.y;
      if (t.k === "scrap") {
        this.rect(x, y, 3, 2, "#e4dcc8");
        this.rect(x + 1, y + 1, 2, 1, "#b8ae96");
      } else if (t.k === "leaf") {
        this.rect(x, y, 2, 1, "#6f8a4a");
        this.rect(x + 1, y + 1, 2, 1, "#4f6a34");
      } else {
        this.rect(x, y, 1, 1, "#e0b04a");
        this.rect(x + 2, y + 1, 1, 1, "#d8a860");
      }
    }
  }

  private drawEntryDoor(ox: number, oy: number): void {
    const sim = this.sim;
    const F = sim.floor;
    const E = F.entry;
    const x = ox + E.x, y = oy + E.y;
    const open = sim.doorOpen;
    const night = sim.night;
    // EXIT mat on the floorboards to the left of the door.
    const M = F.entryMat;
    const px = ox + M.x, py = oy + M.y;
    this.rect(px, py + M.h - 1, M.w, 1, INK, 0.3);
    this.rect(px, py, M.w, M.h - 1, "#8a6a42");
    this.rect(px, py, M.w, 1, "#a38052");
    this.rect(px, py, 1, M.h - 1, "#5e432b");
    this.rect(px + M.w - 1, py, 1, M.h - 1, "#5e432b");
    this.text("EXIT", Math.round(px + (M.w - textWidth("EXIT")) / 2), py + 1, "#3a2a1a", 1, null);
    // Cool spill while anyone passes through.
    if (open) {
      const cy = y + Math.floor(E.h / 2);
      for (let i = 0; i < 26; i++) {
        const half = 3 + Math.round((i / 26) * 8);
        this.rect(x - i, cy - half, 1, half * 2, "#cfe6ff", 0.16 * (1 - i / 26));
      }
    }
    // Glass double doors in a dark recess, meeting stile down the middle.
    this.rect(x - 1, y - 2, E.w + 2, 2, "#20273a");
    this.rect(x - 1, y + E.h, E.w + 2, 2, "#1e2230");
    if (open) {
      this.rect(x + 1, y, E.w - 1, E.h, night ? "#2b3a55" : "#cfe0ee");
      this.rect(x + 1, y, 2, E.h, "#7c5534");
    } else {
      this.rect(x + 1, y, E.w - 1, E.h, night ? "#1a2130" : "#5a6a80");
      this.rect(x + 4, y + 1, 1, E.h - 2, "#2c3346");
      this.rect(x + 1, y + 1, E.w - 2, 1, "#ffffff", 0.12);
    }
    // Green lamp above: lit while anyone passes, dim otherwise.
    this.rect(x + 2, y - 6, 6, 4, open ? "#1d7a3a" : "#173d24");
    this.rect(x + 3, y - 5, 4, 1, open ? "#7dff9a" : "#2e6b42");
    if (open && !sim.calm) this.circle(x + 5, y - 4, 5, "#7dff9a", 0.15);
  }

  private drawDoneBoard(x: number, y: number, w: number, h: number): void {
    const sim = this.sim;
    const { overdue } = sim.boardStats;
    const done = sim.boardShown;
    const pop = this.sim.t - this.sim.boardPulse;
    const popping = pop >= 0 && pop < 40;
    this.rect(x - 1, y - 1, w + 2, h + 2, "#7d8496");
    this.rect(x, y, w, h, "#f4f6fa");
    this.text("DONE", x + 3, y + 3, "#3f7a36", 1, null);
    this.text(sim.donePeriod, x + 3, y + 11, TEXT_DIM, 1, null);
    const n = `${done}`;
    this.text(n, x + w - textWidth(n, 2) - 3, y + 3 - (popping ? Math.round(3 * Math.sin((pop / 40) * Math.PI)) : 0), popping && pop % 8 < 4 ? "#ffb347" : "#3f7a36", 2, null);
    this.text(clip(`OVERDUE ${overdue}`, Math.floor((w - 6) / 4)), x + 3, y + h - 8, overdue > 0 ? "#d9483b" : TEXT_DIM, 1, null);
    // The latest finished cards, pinned under the count in their projects' colours.
    sim.pinned.forEach((color, i) => {
      const px = x + w - 5 - (i % 4) * 4, py = y + 16 + (i >> 2) * 5;
      if (overdue > 9 && i % 4 > 1) return;
      this.rect(px, py, 3, 4, color);
    });
  }

  /** The wall clock: a small round one, or a small flip clock once you've picked the digital face. */
  private drawClock(cx: number, cy: number): void {
    if (this.sim.clockDigital) {
      const x = cx - 6;
      this.rect(x - 16, cy - 7, 34, 16, INK, 0.35);
      this.rect(x - 17, cy - 8, 34, 15, "#20273a");
      this.rect(x - 17, cy - 8, 34, 1, "#4a5370");
      this.drawFlipClock(x, cy, WALL_FLIP, 9);
      return;
    }
    const [hh, mm] = this.sim.clockText.split(":").map(Number);
    this.circle(cx, cy, 7, "#20273a");
    this.circle(cx, cy, 6, "#f4f6fa");
    const ma = (mm / 60) * Math.PI * 2 - Math.PI / 2;
    const ha = (((hh % 12) + mm / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    this.line(cx, cy, Math.round(cx + Math.cos(ma) * 5), Math.round(cy + Math.sin(ma) * 5), INK);
    this.line(cx, cy, Math.round(cx + Math.cos(ha) * 3), Math.round(cy + Math.sin(ha) * 3), "#d9483b");
  }

  private queueDesk(items: Drawable[], d: Desk, ox: number, oy: number): void {
    const sim = this.sim;
    const look = {
      paper: d.paper,
      books: d.books,
      lit: !!d.holder || sim.agentAt(d),
      overdue: d.project.cards.some((c) => c.overdue),
      accent: d.project.accent,
      seed: hashId(d.project.id),
    };
    const desk = this.atlas(`desk:${deskKey(look)}`, () => buildDesk(look));
    const chair = this.atlas("chair", () => CHAIR);
    const hovered = sim.hover?.desk === d.index;
    const z = sim.floor.zoom;
    const s = z / 2;
    items.push({
      y: d.cy,
      draw: () => {
        if (hovered) {
          const hw = 25 * s;
          this.rect(ox + d.cx - hw, oy + d.cy - 12 * s, hw * 2, 26 * s, d.project.accent, 0.22);
          this.strokeRect(ox + d.cx - hw, oy + d.cy - 12 * s, hw * 2, 26 * s, HOVER, 0.8);
        }
        this.drawTwoShadow(desk, ox + d.cx, oy + d.cy, 0, 4 * s, 3 * s, s);
        this.stack(desk, ox + d.cx, oy + d.cy, 0, { k: s });
        if (look.lit) this.drawScreen(d, ox + d.cx, oy + d.cy, s);
      },
    });
    // The chair is drawn just in front of whoever sits in it, so its back hides theirs.
    const spinAge = sim.t - ([...sim.workers.values()].find((w) => w.desk === d.index && w.spot === "seat")?.spinAt ?? -999);
    const chairAng = !sim.calm && spinAge >= 0 && spinAge < 36 ? (spinAge / 36) * Math.PI * 2 : 0;
    items.push({
      y: d.seat.y + 0.25,
      draw: () => {
        this.drawTwoShadow(chair, ox + d.seat.x, oy + d.seat.y + 1, chairAng, 2 * s, 2 * s, s);
        this.stack(chair, ox + d.seat.x, oy + d.seat.y + 1, chairAng, { k: s });
      },
    });
  }

  /**
   * What the monitor shows: lines of work scrolling as fast as the desk is busy, held still while
   * whoever sits there pauses, or a dot drifting over a dark screen when the project has gone quiet
   * or its person is away.
   */
  private drawScreen(d: Desk, x: number, y: number, s: number): void {
    const sim = this.sim;
    const e = sim.energy(d.project);
    const agent = sim.agentAt(d);
    const seated = [...sim.workers.values()].some((w) => w.desk === d.index && w.spot === "seat" && w.mode === "sit");
    const X = (v: number) => Math.round(x + v * s), Y = (v: number) => Math.round(y + v * s);
    const lx = X(-6), top = Y(-25), w = X(6) - lx, h = Y(-18) - top;
    if (!agent && (e <= 0 || !seated)) {
      this.rect(lx, top, w, h, "#1c2740");
      const p = sim.calm ? 0 : sim.t / 40 + d.index * 3;
      const bounce = (v: number, n: number) => Math.round(n - Math.abs((v % (2 * n)) - n));
      this.rect(lx + bounce(p, w - 2), top + bounce(p * 0.7, h - 2), 2, 2, d.project.accent);
      return;
    }
    this.rect(lx, top, w, h, "#2a5f86");
    const row = sim.calm ? 0 : Math.floor(sim.t / (agent ? 14 : 70 - 45 * e));
    const seed = hashId(d.project.id);
    for (let i = 0; i < 3; i++) {
      const k = (seed + (row + i) * 7919) % 97;
      const indent = (k % 3) * 2;
      this.rect(lx + 1 + indent, top + 1 + Math.round((i * (h - 1)) / 3), Math.max(2, Math.min(w - 2 - indent, 3 + (k % Math.max(1, w - 4)))), 1, k % 4 ? "#a8e6ff" : d.project.accent);
    }
  }

  private drawWorker(w: Worker, ox: number, oy: number): void {
    const sim = this.sim;
    const sitting = w.mode === "sit";
    const walking = w.mode === "walk";
    const { bob, stride } = walkFrame(walking, sim.t + (hashId(w.holder) % 28));
    const sideOn = walking && Math.abs(w.dx) > SIDE_ON;
    const resting = sim.resting(w);
    // Celebrations hop; stretch breaks gently lift shoulders; chair spins rotate 360°.
    const hopAge = sim.t - w.hop;
    const hop = !sim.calm && hopAge >= 0 && hopAge < PARTY_FRAMES ? Math.round(Math.abs(Math.sin(hopAge / 5)) * 3) : 0;
    const spinAge = sim.t - w.spinAt;
    const spinning = sitting && !sim.calm && spinAge >= 0 && spinAge < 36;
    const stretch = sitting && !sim.calm && sim.t < w.stretchUntil ? 1 + Math.round(Math.sin(((w.stretchUntil - sim.t) / 14) * Math.PI) * 0.8) : 0;
    // Beside their colleague's desk they watch the screen; anywhere else they face the room.
    const side = w.spot === "side" && !w.errand && !w.say ? sim.deskFor(w)?.side : undefined;
    const watching = side !== undefined && Math.abs(w.x - side.x) < 1 && Math.abs(w.y - side.y) < 1;
    const ang = spinning ? (spinAge / 36) * Math.PI * 2 : walking ? Math.atan2(w.dx, -w.dy) : w.mode === "stay" && w.errand?.k !== "pin" ? (watching ? -0.55 : Math.PI) : 0;
    const x = ox + w.x;
    const y = oy + w.y - bob - hop - stretch;
    const z = sim.floor.zoom;
    const s = z / 2;

    const e = w.errand;
    let propModel: { key: string; model: Model; lift: number; tilt?: number; steam?: boolean; twoHanded?: boolean } | null = null;
    if (e && !sitting) {
      // The can dangles at the knee; the mug is cupped in the hand. Lifts are
      // hand heights in floor px: the carrying pose grips at z 11-12 (the mug
      // sits on it) while the can hangs 6 tall below the grip.
      if (e.k === "water") propModel = { key: "carry-can", model: CARRY_CAN, lift: Math.round(4 * z), tilt: w.mode === "stay" ? 0.35 : 0 };
      else if (e.k === "deliver") propModel = { key: "carry-paper", model: CARRY_PAPER, lift: Math.round(6 * z), twoHanded: true };
      else if (e.k === "pin" && walking && !w.homeward) propModel = { key: "carry-paper", model: CARRY_PAPER, lift: Math.round(6 * z), twoHanded: true };
      else if (e.k === "stack" && !w.homeward && w.mode === "walk") propModel = { key: "carry-stone", model: CARRY_STONE, lift: Math.round(6 * z), twoHanded: true };
      else if (e.k === "coffee" && w.homeward) propModel = { key: "carry-mug", model: CARRY_MUG, lift: Math.round(6.5 * z), steam: true };
    }
    const typing = sim.typing(w);
    const m = this.atlas(`p:${lookKey(w.look)}:${sitting ? 1 : 0}:${propModel ? 1 : 0}:${typing}:${stride}:${sideOn ? 1 : 0}:${resting ? 1 : 0}`, () =>
      buildPerson(w.look, { sit: sitting, carry: !!propModel, typing, stride, side: sideOn, rest: resting }),
    );

    const fx = Math.sin(ang);
    const fy = -Math.cos(ang);
    const rx = Math.cos(ang);
    const ry = Math.sin(ang);
    const drawCarried = () => {
      if (!propModel) return;
      const pm = this.atlas(propModel.key, () => propModel.model);
      const stride = walking && Math.floor(sim.t / 7) % 2 ? 0.8 : 0;
      // One-handed props centre on the carrying hand (5.5 voxels out from the
      // torso middle); two-handed loads stay centred on the chest.
      const px = Math.round(x + (propModel.twoHanded ? fx * 3.8 * s : rx * 5.2 * s + fx * (2.6 + stride) * s));
      const py = Math.round(y + (propModel.twoHanded ? fy * 2.6 * s : ry * 2.6 * s + fy * (2.0 + stride) * s) - propModel.lift);
      this.stack(pm, px, py, ang + (propModel.tilt ?? 0), { k: s });
      if (propModel.steam && !sim.calm && (sim.t >> 3) % 2) {
        this.px(px, py - Math.round(6 * s), "#e8ecf4", 1, 0.65);
      }
    };

    if (propModel && fy < -0.35) drawCarried();
    if (!resting) this.drawTwoShadow(m, x, oy + w.y, ang, z, z, s);
    this.stack(m, x, sitting ? y - Math.round(1.5 * z) : y, ang, { k: s });
    if (propModel && fy >= -0.35) drawCarried();

    // Working late / overdue pressure: a mug steaming beside the keyboard + subtle typing sparks.
    if (w.late && sitting) {
      const d = sim.deskFor(w);
      if (d) {
        const mx = Math.round(ox + d.cx + 3.5 * z), my = Math.round(oy + d.cy - 5.5 * z);
        for (let i = 0; i < 2; i++) this.rect(mx + ((sim.t >> 4) + i) % 2, my - 2 - ((sim.t / 6 + i * 4) % 6), 1, 1, "#e8ecf4", 0.6);
        if (!sim.calm && (sim.t + d.index * 5) % 18 < 3) {
          this.px(Math.round(ox + d.cx - 1 + ((sim.t >> 2) % 3)), Math.round(oy + d.cy - 5 * z), "#ffe066", 1, 0.75);
        }
      }
    }
  }

  private drawJanitor(j: Janitor, ox: number, oy: number): void {
    const sim = this.sim;
    const walking = j.mode !== "sweep";
    const { bob, stride } = walkFrame(walking, sim.t);
    const side = walking && Math.abs(j.dx) > SIDE_ON;
    const m = this.atlas(`cleaner:${stride}:${side ? 1 : 0}`, () => buildPerson(cleanerLook(), { carry: true, stride, side }));
    const ang = walking ? Math.atan2(j.dx, -j.dy) : Math.PI;
    const z = sim.floor.zoom;
    const s = z / 2;
    const x = ox + j.x;
    const y = oy + j.y - bob;
    const sweep = j.mode === "sweep" && !sim.calm ? Math.sin(sim.t / 6) * 0.45 : 0;
    const fy = -Math.cos(ang);
    const fx = Math.sin(ang);
    const rx = Math.cos(ang);
    const ry = Math.sin(ang);
    const drawBroom = () => {
      const bm = this.atlas("carry-broom", () => CARRY_BROOM);
      const bx = Math.round(x + rx * 3.8 * s + fx * 3.2 * s);
      const by = Math.round(y + ry * 2.5 * s + fy * 2.4 * s);
      this.stack(bm, bx, by, ang + sweep, { k: s });
    };
    if (fy < -0.35) drawBroom();
    this.drawTwoShadow(m, x, oy + j.y, ang, z, z, s);
    this.stack(m, x, y, ang, { k: s });
    if (fy >= -0.35) drawBroom();
  }

  private drawCat(ox: number, oy: number): void {
    const sim = this.sim;
    const c = sim.cat;
    const at = sim.catAt();
    const asleep = c.mode === "sleep";
    const m = this.atlas(asleep ? "cat-asleep" : "cat", () => (asleep ? CAT_ASLEEP : CAT));
    const walking = c.mode === "walk" || c.mode === "prowl";
    const ang = walking ? Math.atan2(c.dx, -c.dy) : asleep ? 0 : Math.PI;
    const z = sim.floor.zoom;
    const s = z / 2;
    const x = ox + at.x;
    const ground = oy + at.y - at.lift;
    const bob = walking ? Math.floor(sim.t / 6) % 2 : 0;
    this.drawTwoShadow(m, x, ground, ang, z * 0.7, z * 0.6, s);
    this.stack(m, x, ground - bob, ang, { k: s });
    if (asleep && !sim.calm) {
      const age = sim.t % 60;
      this.text("Z", Math.round(x + 3 * z), Math.round(ground - 5 * z - age / 6), "#e8ecf4", 1, null);
    }
    // Petted: hearts float up.
    const pet = sim.t - c.petAt;
    if (pet >= 0 && pet < 60) {
      for (let i = 0; i < 2; i++) {
        const hx = Math.round(x - 3 + i * 6), hy = Math.round(ground - 8 * z - pet / 4 - i * 4);
        this.rect(hx, hy, 1, 1, "#ff6b8a");
        this.rect(hx + 2, hy, 1, 1, "#ff6b8a");
        this.rect(hx, hy + 1, 3, 1, "#ff6b8a");
        this.rect(hx + 1, hy + 2, 1, 1, "#ff6b8a");
      }
    }
  }

  /** The props at work: coffee steam, cooler bubbles, a printout coming out, water on a planter, confetti. */
  private drawPropFx(ox: number, oy: number): void {
    const sim = this.sim;
    const F = sim.floor;
    const t = sim.t;
    const steam = t - sim.steamAt;
    if (steam >= 0 && steam < 90) {
      for (let i = 0; i < 3; i++) {
        const rise = (steam + i * 12) % 30;
        this.circle(Math.round(ox + F.coffee.x - 2 + i * 2 + Math.sin((t + i * 9) / 6)), Math.round(oy + F.coffee.y - 25 - rise * 0.6), 1.5, "#e8ecf4", 0.5 * (1 - steam / 90));
      }
    }
    const gulp = t - sim.coolerAt;
    if (gulp >= 0 && gulp < 40) {
      for (let i = 0; i < 3; i++) this.rect(Math.round(ox + F.cooler.x - 1 + i), Math.round(oy + F.cooler.y - 14 - ((gulp * 0.6 + i * 5) % 14)), 1, 1, "#ffffff", 0.8);
    }
    if (sim.printerJammed) {
      this.rect(ox + F.printer.x - 4, oy + F.printer.y - 15, 7, 4, "#f3eedf");
      this.rect(ox + F.printer.x - 3, oy + F.printer.y - 14, 5, 2, "#d9483b", 0.45);
      if ((t >> 3) % 2) this.rect(ox + F.printer.x + 5, oy + F.printer.y - 9, 2, 2, "#ff3b30");
    } else if (sim.printing) {
      const p = Math.min(1, (t - sim.printing.t0) / PRINT_FRAMES);
      const out = Math.round(p * 5);
      this.rect(ox + F.printer.x - 3, oy + F.printer.y - 13 - out, 6, out + 1, "#f3eedf");
      for (let k = 0; k < out - 1; k += 2) this.rect(ox + F.printer.x - 2, oy + F.printer.y - 12 - out + k, 4, 1, "#9aa3b8");
      if ((t >> 3) % 2) this.rect(ox + F.printer.x + 5, oy + F.printer.y - 9, 1, 1, "#7cc46a");
    }
    F.plants.forEach((pl, i) => {
      const age = t - (sim.plantWatered.get(i) ?? -999);
      if (age < 0 || age >= 50) return;
      for (let k = 0; k < 3; k++) this.rect(Math.round(ox + pl.x - 3 + k * 3), Math.round(oy + pl.y - 22 + ((age + k * 7) % 14)), 1, 2, "#8fd0ff", 0.85);
    });
    // Party confetti + rings ride the shared batch now (spawned in celebrate()).
  }

  /** Speech bubbles over whoever is talking (workers at the cooler, the cleaner), nudged apart and scrolled news-ticker style when long. */
  private drawSays(ox: number, oy: number): void {
    const sim = this.sim;
    const z = sim.floor.zoom;
    const talk: { text: string; t0: number; x: number; y: number }[] = [];
    for (const w of sim.workers.values()) if (w.say && sim.deskFor(w)) talk.push({ text: w.say.text, t0: w.say.t0, x: w.x, y: w.y - (w.mode === "sit" ? 11 : 13) * z });
    const j = sim.janitor;
    if (j?.say) talk.push({ text: j.say.text, t0: j.say.t0, x: j.x, y: j.y - 13 * z });
    if (sim.manager.say && sim.manager.mode !== "hidden") {
      const M = sim.floor.manager;
      talk.push({ text: sim.manager.say.text, t0: sim.manager.say.t0, x: M.x + 18, y: M.y - 4 });
    }
    // A robot at work already wears a tag saying what it does.
    for (const r of sim.robots) if (r.say && !sim.poseOf(r)) talk.push({ text: r.say.text, t0: r.say.t0, x: r.x, y: r.y - 8 * z });
    if (sim.cat?.say) {
      const ca = sim.catAt();
      talk.push({ text: sim.cat.say.text, t0: sim.cat.say.t0, x: ca.x, y: ca.y - ca.lift - 7 * z });
    }
    const maxW = Math.min(104, Math.max(48, sim.area.w - 14));
    const placed: Rect[] = [];
    for (const s of talk) {
      if (s.t0 > sim.t) continue;
      const visW = Math.min(textWidth(s.text), maxW);
      const w = visW + 6;
      const r = { x: Math.round(ox + s.x - w / 2), y: Math.round(oy + s.y - 12), w, h: 9 };
      r.x = Math.max(sim.area.x + 1, Math.min(sim.area.x + sim.area.w - w - 1, r.x));
      while (placed.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h + 1 && r.y + r.h + 1 > p.y)) r.y -= 10;
      placed.push(r);
      this.rect(r.x + 1, r.y + 1, r.w, r.h, INK, 0.4);
      this.rect(r.x, r.y, r.w, r.h, "#f4f1e8");
      this.strokeRect(r.x, r.y, r.w, r.h, INK);
      this.rect(Math.round(ox + s.x) - 1, r.y + r.h, 2, 2, "#f4f1e8");
      this.tickerText(r.x + 3, r.y + 2, visW, s.text, INK, Math.max(0, sim.t - s.t0), {
        shadow: null,
        calm: sim.calm,
        loop: false,
      });
    }
  }

  private drawRobot(r: Robot, ox: number, oy: number): void {
    const sim = this.sim;
    const pose = sim.poseOf(r);
    const [light, glow] = ROBOT_LIGHTS[r.n % ROBOT_LIGHTS.length];
    // Asking, the hand goes up and down like someone trying to be seen.
    const raised = pose === "ask" && (sim.calm || sim.t % 80 < 56);
    const walking = r.mode === "walk";
    const side = walking && Math.abs(r.dx) > SIDE_ON;
    const m = this.atlas(`robot:${r.n}:${raised ? 1 : 0}:${side ? 1 : 0}`, () => buildRobot(light, glow, raised, side));
    const bob = walking ? Math.floor(sim.t / 7) % 2 : 0;
    // Walking, it faces where it goes; working, its desk; waiting (or needing you), the room.
    const ang = walking ? Math.atan2(r.dx, -r.dy) : r.mode === "idle" || pose === "ask" || pose === "done" || pose === "stopped" ? Math.PI : 0;
    const x = ox + r.x;
    const y = oy + r.y - bob;
    const z = sim.floor.zoom;
    const s = z / 2;
    if (pose === "ask") {
      // Its light on the floor, breathing.
      const k = sim.calm ? 0.5 : 0.5 + 0.5 * Math.sin(sim.t / 12);
      this.circle(x, oy + r.y - 2, (11 + 3 * k) * s, ASK, 0.16 + 0.16 * k);
    }
    this.drawTwoShadow(m, x, oy + r.y, ang, z, z, s);
    this.stack(m, x, y, ang, { k: s });
    if (!pose) {
      const blink = 0.45 + 0.2 * Math.sin(sim.t / 14);
      this.circle(Math.round(x), Math.round(y - 7 * z - 6), 1, "#5a6079", blink);
      return;
    }
    const color = pose === "ask" ? ASK : pose === "done" ? "#7cc46a" : pose === "stopped" ? TEXT_DIM : glow;
    if (pose !== "ask" && !walking && !sim.calm) this.drawRobotWork(pose, x, y, s, color);
  }

  /** A robot's hands-on work: a scan line, sparks off a pen, a blinking prompt or a turning thought. */
  private drawRobotWork(pose: string, x: number, y: number, s: number, color: string): void {
    const t = this.sim.t;
    const px = Math.round(x), top = Math.round(y - 22 * s);
    if (pose === "read") {
      const f = Math.abs(((t / 30) % 2) - 1);
      this.rect(px - 6, top + 2 + Math.round(f * 6 * s), 12, 1, color, 0.85);
    } else if (pose === "edit") {
      for (let i = 0; i < 2; i++) {
        const k = (t + i * 9) % 18;
        this.rect(px - 7 - i * 3 + (k >> 2), top + 9 * s - (k >> 1), 1, 1, i ? HOVER : color);
      }
    } else if (pose === "run") {
      const a = t / 9;
      for (let i = 0; i < 2; i++) this.rect(Math.round(px + Math.cos(a + i * Math.PI) * 9 * s), Math.round(y - 12 * s + Math.sin(a + i * Math.PI) * 3 * s), 2, 1, color);
    }
  }

  /** What each robot is doing, in a tag over its head: above the furniture and the dark. */
  private drawRobotTags(ox: number, oy: number): void {
    const sim = this.sim;
    for (const r of sim.robots) {
      const pose = sim.poseOf(r);
      if (!pose) continue;
      const ask = pose === "ask";
      const color = ask ? INK : pose === "done" ? "#7cc46a" : pose === "stopped" ? TEXT_DIM : ROBOT_LIGHTS[r.n % ROBOT_LIGHTS.length][1];
      const label = POSE_LABEL[pose];
      const dots = pose === "think" && !sim.calm ? ".".repeat(1 + (Math.floor(sim.t / 16) % 3)) : "";
      const w = textWidth(pose === "think" ? `${label}...` : label) + 6;
      const x = Math.max(ox + 1, Math.min(ox + sim.area.w - w - 1, Math.round(ox + r.x - w / 2)));
      const y = Math.round(oy + r.y - 11 * sim.floor.zoom - 11);
      if (ask) this.rect(x + 1, y + 1, w, 9, INK, 0.4);
      this.rect(x, y, w, 9, ask ? ASK : "#1d2232", ask ? 1 : 0.92);
      this.text(label + dots, x + 3, y + 2, color, 1, null);
    }
  }

  private drawNameTag(d: Desk, ox: number, oy: number): void {
    const name = clip(d.project.name, 12);
    const w = textWidth(name) + 10;
    const x = Math.round(ox + d.cx - w / 2);
    const y = oy + d.cy + Math.round(22 * (this.sim.floor.zoom / 2));
    this.rect(x + 1, y + 1, w, 8, INK, 0.35);
    this.rect(x, y, w, 8, "#1d2232", 0.92);
    this.rect(x + 2, y + 2, 4, 4, d.project.accent);
    this.text(name, x + 8, y + 2, TEXT, 1, null);
  }

  // ── An opened desk: the board or the notes ───────────────────────────

  private drawOpenDesk(): void {
    const sim = this.sim;
    const a = sim.area;
    const p = sim.focused!;
    // The desk top, with a bevelled edge and lamp light from the top left.
    this.rect(a.x, a.y, a.w, a.h, DESKTOP);
    for (let y = 0; y < a.h; y += 5) this.rect(a.x, a.y + y, a.w, 1, DESKTOP_L, 0.25);
    this.rect(a.x, a.y, a.w, 2, DESKTOP_L);
    this.rect(a.x, a.y + a.h - 2, a.w, 2, "#4e3420");
    for (let i = 0; i < 8; i++) this.circle(a.x + 20, a.y + 10, 30 + i * 18, SUN, 0.025);
    this.rect(a.x, a.y, 3, a.h, p.accent);
    if (sim.tab === "board") this.drawBoard();
    else this.drawNotes();
    if (sim.gloom > 0) this.rect(a.x, a.y, a.w, a.h, NIGHT, 0.25 * sim.gloom);
    // What just changed here floats up the right edge.
    let row = 0;
    for (const f of sim.fx) {
      if (f.k !== "label" || f.project !== p.id) continue;
      const age = sim.t - f.t0;
      if (age < 0 || age > f.life) continue;
      const fade = Math.min(1, (f.life - age) / 30);
      const w = textWidth(f.text) + 8;
      const x = a.x + a.w - w - 6;
      const y = a.y + a.h - 18 - row * 12;
      this.rect(x, y, w, 9, INK, 0.7 * fade);
      this.text(f.text, x + 4, y + 2, lerpHex(BG, f.color, fade), 1, null);
      row++;
    }
  }

  /** Effects over the office floor: labels rising from desks, sheets flying, writing bubbles. */
  private drawFloorFx(ox: number, oy: number): void {
    const sim = this.sim;
    const F = sim.floor;
    const desk = (id: string) => F.desks.find((d) => d.project.id === id);
    const s = F.zoom / 2;
    const rows = new Map<string, number>();
    for (const f of sim.fx) {
      const d = desk(f.project);
      const age = sim.t - f.t0 - f.delay;
      if (!d || age < 0 || age > f.life) continue;
      const p = age / f.life;
      if (f.k === "paper") {
        let x: number, y: number;
        if (f.to === "desk") {
          // Drops from above onto the pile, bouncing once.
          x = ox + d.cx - 12 * s;
          y = oy + d.cy - 14 * s - (1 - p * p) * 38 * s;
        } else {
          // Lifts off the desk and arcs to the done board.
          const bx = ox + F.doneBoard.x + F.doneBoard.w / 2;
          const by = oy + F.doneBoard.y + F.doneBoard.h / 2;
          x = ox + d.cx + (bx - (ox + d.cx)) * p;
          y = oy + d.cy - 14 * s + (by - (oy + d.cy - 14 * s)) * p - Math.sin(p * Math.PI) * 26;
        }
        this.rect(Math.round(x) + 1, Math.round(y) + 2, 4, 5, INK, 0.3);
        this.rect(Math.round(x), Math.round(y), 4, 5, "#f3eedf");
        this.rect(Math.round(x), Math.round(y), 4, 1, f.color);
        if (f.to === "board" && p > 0.9) this.circle(Math.round(x) + 2, Math.round(y) + 2, 5 * (p - 0.9) * 10, f.color, 0.5 * (1 - p) * 10, true);
        continue;
      }
      const fade = Math.min(1, (f.life - age) / 30);
      const rise = 8 + 18 * Math.min(1, age / 40);
      // Several labels over one desk stack upward instead of overlapping.
      const row = rows.get(f.project) ?? 0;
      rows.set(f.project, row + 1);
      const y = oy + d.cy - 36 * s - rise - row * 11;
      const w = textWidth(f.text) + 8;
      const x = Math.round(ox + d.cx - w / 2);
      this.rect(x, y - 1, w, 9, INK, 0.75 * fade);
      this.text(f.text, x + 4, y + 1, lerpHex(BG, f.color, fade), 1, null);
    }
    // Swishes & tidy/steady pops: a ring and a label.
    for (const pop of sim.pops) {
      const age = sim.t - pop.t0;
      if (age < 0 || age > 40) continue;
      const f = age / 40;
      const mouth = pop.label ? 6 : BIN.h - 1;
      const cy = oy + pop.y - mouth - f * 6;
      const tag = pop.label ?? "SWISH!";
      this.circle(ox + pop.x, cy, 2 + f * 7, "#ffe066", 0.7 * (1 - f));
      const w = textWidth(tag) + 6;
      this.rect(ox + pop.x - w / 2 + 1, cy - 16 + 1, w, 9, INK, 0.5 * (1 - f));
      this.rect(ox + pop.x - w / 2, cy - 16, w, 9, "#f4f1e8");
      this.text(tag, ox + pop.x - w / 2 + 3, cy - 14, INK, 1, null);
    }
    // Swish sparks, dust puffs, party confetti and ground rings, one call each.
    sim.batch.draw(
      {
        circle: (x, y, r, color, alpha, stroke) => this.circle(x, y, r, color, alpha, stroke),
        rect: (x, y, w, h, color, alpha) => this.rect(x, y, w, h, color, alpha),
      },
      ox,
      oy,
    );
    // Notes being written: a bubble with moving dots, and a pulse on the desk.
    for (const id of sim.writing) {
      const p = sim.projectOfNote(id);
      const d = p && desk(p.id);
      if (!d || !p) continue;
      const dots = ".".repeat(1 + (Math.floor(sim.t / 14) % 3));
      const label = `WRITING${dots}`;
      const w = textWidth("WRITING...") + 8;
      const x = Math.round(ox + d.cx - w / 2);
      const y = oy + d.cy - 36 * s - 4;
      const pulse = 0.12 + 0.1 * Math.sin(sim.t / 8);
      this.rect(ox + d.cx - 25 * s, oy + d.cy - 12 * s, 50 * s, 26 * s, p.accent, pulse);
      this.rect(x + 1, y + 1, w, 9, INK, 0.4);
      this.rect(x, y, w, 9, "#f4f1e8");
      this.strokeRect(x, y, w, 9, p.accent);
      this.text(label, x + 4, y + 2, INK, 1, null);
    }
  }

  private drawBoard(): void {
    const sim = this.sim;
    const v = sim.view!;
    for (const c of v.columns) {
      // A cork tray, sunk into the desk.
      this.rect(c.x + 1, c.y + 2, c.w, c.h, INK, 0.3);
      this.rect(c.x, c.y, c.w, c.h, c.done ? "#7d8496" : CORK);
      this.rect(c.x, c.y, c.w, 1, INK, 0.25);
      this.rect(c.x, c.y, 1, c.h, INK, 0.15);
      this.rect(c.x, c.y + COL_HEAD - 1, c.w, 1, c.done ? "#5e6478" : CORK_D);
      const count = `${c.count}`;
      this.text(clip(c.name, Math.max(1, Math.floor((c.w - textWidth(count) - 8) / 4))), c.x + 3, c.y + 4, INK, 1, null);
      this.text(count, c.x + c.w - textWidth(count) - 3, c.y + 4, c.done ? "#e8ecf4" : "#4e3420", 1, null);
      if (c.done) {
        const n = `${c.count}`;
        this.text(n, Math.round(c.x + c.w / 2 - textWidth(n, 3) / 2), c.y + 30, "#f4f6fa", 3, null);
        this.textC(sim.donePeriod, c.x + c.w / 2, c.y + 50, "#e8ecf4", 1, null);
        continue;
      }
      for (const s of c.stickies) this.drawSticky(s.x, s.y, s.w, s.h, s.card);
      if (c.more > 0) this.text(`+${c.more} MORE`, c.x + 4, c.y + c.h - 8, "#4e3420", 1, null);
    }
    if (v.hiddenColumns > 0) this.text(`+${v.hiddenColumns} COLUMNS`, v.area.x + v.area.w - textWidth(`+${v.hiddenColumns} COLUMNS`), v.area.y + v.area.h + 2, TEXT_DIM, 1, null);
  }

  private drawSticky(x: number, y: number, w: number, h: number, c: OfficeCard): void {
    const pal = PRIORITY_PAL[c.priority];
    const opened = this.sim.opened?.ref.id === c.id;
    const hovered = this.sim.hover?.rect && this.sim.hover.rect.x === x && this.sim.hover.rect.y === y;
    const lift = hovered ? 1 : 0;
    this.rect(x + 1, y + 2, w, h, INK, hovered ? 0.4 : 0.28);
    this.rect(x, y - lift, w, h, lerpHex("#fffdf4", pal.a, 0.35));
    this.rect(x, y - lift, 2, h, pal.h);
    this.rect(x, y + h - 1 - lift, w, 1, INK, 0.12);
    const pin = c.overdue ? "#ff3b30" : c.dueToday ? "#ffb347" : pal.h;
    this.rect(x + Math.floor(w / 2), y - 1 - lift, 2, 2, pin);
    const initials = c.assignee ? assigneeLabel(c.assignee).split(" ").map((s) => s[0]).join("").slice(0, 2) : "";
    const room = Math.floor((w - 6 - (initials ? textWidth(initials) + 5 : 0)) / 4);
    this.text(clip(c.title, Math.max(1, room)), x + 4, y + 4 - lift, INK, 1, null);
    if (initials) {
      const ix = x + w - textWidth(initials) - 3;
      this.rect(ix - 2, y + 2 - lift, textWidth(initials) + 4, 8, this.sim.lookOf(c.assignee!).shirt);
      this.text(initials, ix, y + 4 - lift, INK, 1, null);
    }
    const born = this.sim.fresh.get(c.id);
    if (born !== undefined && (this.sim.t - born) % 30 < 20) this.strokeRect(x - 2, y - 2 - lift, w + 4, h + 4, "#7cc46a");
    if (opened || hovered) this.strokeRect(x - 1, y - 1 - lift, w + 2, h + 2, opened ? "#ffffff" : HOVER);
  }

  private drawNotes(): void {
    const sim = this.sim;
    const v = sim.view!;
    const ar = v.area;
    // An open notebook: a page with ruled lines.
    this.rect(ar.x + 2, ar.y + 3, ar.w, ar.h, INK, 0.3);
    this.rect(ar.x, ar.y, ar.w, ar.h, PAGE);
    for (let y = ar.y + 3; y < ar.y + ar.h - 2; y += 11) this.rect(ar.x + 2, y + 10, ar.w - 4, 1, RULE);
    if (!v.notes.length) {
      this.textC("NO NOTES IN THIS PROJECT YET", ar.x + ar.w / 2, ar.y + ar.h / 2 - 3, "#8a7a5a", 1, null);
      return;
    }
    for (const n of v.notes) {
      const hovered = sim.hover?.rect === n || (sim.hover?.rect && sim.hover.rect.x === n.x && sim.hover.rect.y === n.y);
      const opened = sim.opened?.ref.id === n.ref.id;
      if (hovered || opened) this.rect(n.x, n.y, n.w, n.h, opened ? "#ffffff" : HOVER, 0.45);
      const born = sim.fresh.get(n.ref.id);
      if (born !== undefined && (sim.t - born) % 30 < 20) this.rect(n.x, n.y, n.w, n.h, "#7cc46a", 0.35);
      if (sim.writing.has(n.ref.id)) this.text(`WRITING${".".repeat(1 + (Math.floor(sim.t / 14) % 3))}`, n.x + n.w - textWidth("WRITING...") - 2, n.y + 2, "#c45a2a", 1, null);
      const c = n.pinned ? "#e3c04a" : BOOKS[hashId(n.ref.id) % BOOKS.length];
      this.rect(n.x + 2, n.y + 1, 4, 8, c);
      this.rect(n.x + 2, n.y + 1, 1, 8, "#ffffff", 0.35);
      this.rect(n.x + 5, n.y + 1, 1, 8, INK, 0.3);
      this.text(clip(n.title, Math.floor((n.w - 12) / 4)), n.x + 9, n.y + 2, "#2a2418", 1, null);
    }
    if (v.notesPages > 1) {
      const p = sim.notesPrevBtn;
      const q = sim.notesNextBtn;
      this.button(p, "<");
      this.button(q, ">");
      const label = `${v.notesPage + 1}/${v.notesPages}`;
      this.text(label, Math.round((p.x + p.w + q.x) / 2 - textWidth(label) / 2), p.y + 2, "#5a4a30", 1, null);
    }
  }

  // ── Overlays ──────────────────────────────────────────────────────────

  private drawBubble(): void {
    const b = this.sim.bubble;
    if (!b) return;
    const r = b.rect;
    this.bevelPanel(r, { bg: "#f4f1e8", border: INK });
    const shirt = b.worker.look.shirt;
    this.rect(r.x + 3, r.y + 3, 4, 4, shirt);
    this.text(assigneeLabel(b.worker.holder), r.x + 9, r.y + 3, INK, 1, null);
    for (const l of b.lines) {
      this.rect(l.rect.x + 2, l.rect.y + 3, 2, 2, "#5b8dd6");
      this.text(l.title, l.rect.x + 7, l.rect.y + 1, INK, 1, null);
    }
    const tap = this.sim.inputMode === "pointer" ? "CLICK" : "TAP";
    this.text(b.lines.length ? `${tap} ONE TO OPEN` : "NOTHING IN PROGRESS", r.x + 4, r.y + r.h - 7, "#7a7a86", 1, null);
  }

  /** The done board's list: each project's done count this week, tap a row for its desk. */
  private drawBoardPanel(): void {
    const sim = this.sim;
    const b = sim.recapOpen ? sim.recapPanel : sim.boardPanel;
    if (!b) return;
    const r = b.rect;
    this.bevelPanel(r, { bg: "#f4f6fa", border: "#7d8496" });
    this.text(b.title, r.x + 4, r.y + 3, "#3f7a36", 1, null);
    if (!b.rows.length) this.text("NOTHING YET", r.x + 4, r.y + 13, TEXT_DIM, 1, null);
    for (const row of b.rows) {
      const hovered = sim.hover?.rect === row.rect;
      if (hovered) this.rect(row.rect.x, row.rect.y, row.rect.w, row.rect.h, HOVER, 0.45);
      this.rect(row.rect.x + 2, row.rect.y + 2, 4, 4, row.accent);
      this.text(row.name, row.rect.x + 8, row.rect.y + 2, INK, 1, null);
      const n = row.n;
      this.text(n, row.rect.x + row.rect.w - textWidth(n) - 2, row.rect.y + 2, "#3f7a36", 1, null);
    }
    if (b.done?.length) this.rect(r.x + 4, b.done[0].y - 3, r.w - 8, 1, "#c9cfdb");
    for (const d of b.done ?? []) {
      // A tick.
      this.rect(d.x, d.y + 2, 1, 2, "#7cc46a");
      this.rect(d.x + 1, d.y + 3, 1, 2, "#7cc46a");
      this.rect(d.x + 2, d.y + 2, 1, 2, "#7cc46a");
      this.rect(d.x + 3, d.y + 1, 1, 2, "#7cc46a");
      this.text(d.text, d.x + 7, d.y, INK, 1, null);
    }
  }

  private button(r: Rect, label: string, on = false): void {
    this.bevelButton(r, label, {
      shape: "pill",
      bg: on ? HOVER : "#36466b",
      fg: on ? INK : TEXT,
      accent: on ? "#fff2a0" : "#7088b8",
      active: on,
      depth: r.h <= 11 ? 1 : 2,
    });
  }

  private drawHeader(): void {
    const sim = this.sim;
    const f = sim.frame;
    const y = f.top.y + 4;
    const focused = sim.focus !== null;
    let x = f.top.lx + 3;
    if (focused) {
      this.button(sim.backBtn, "< OFFICE");
      x = sim.backBtn.x + sim.backBtn.w + 5;
      for (const t of sim.tabBtns) this.button(t.rect, sim.tabLabel(t.tab), sim.tab === t.tab);
    }
    const arrows = focused ? sim.projects.length > 1 : sim.week || sim.floor.pageCount > 1;
    let right = arrows ? sim.prevBtn.x - 4 : f.top.rx - 3;
    if (focused && sim.tabBtns.length) right = sim.tabBtns[0].rect.x - 4;
    if (!focused) {
      // With page arrows showing, the toggle button reaches the clock's corner: sit left of it.
      if (arrows) right = (sim.week ? sim.calBtn : sim.ambientBtn).x - 4;
      const clock = sim.clockText;
      right -= textWidth(clock);
      this.text(clock, right, y, TEXT_DIM, 1, null);
      // The toggle keeps its place by the arrows even when there are none: the title stops before it.
      right = Math.min(right - 6, (sim.week ? sim.calBtn : sim.ambientBtn).x - 4);
    }
    const title = focused ? sim.focused!.name : "THE WORKSPACE";
    const sub = focused ? "" : ` · ${sim.data.workspace}`;
    const room = Math.floor((right - x) / 4);
    if (focused) this.rect(x, y, 4, 5, sim.focused!.accent);
    const tx = focused ? x + 6 : x;
    this.text(clip(title, room - (focused ? 2 : 0)), tx, y, HOVER, 1, null);
    if (sub && room > title.length + 3) this.text(clip(sub, room - title.length), tx + textWidth(title) + 1, y, TEXT_DIM, 1, null);
    if (arrows) {
      this.button(sim.prevBtn, "<");
      this.button(sim.nextBtn, ">");
      const label = focused ? `${sim.focus! + 1}/${sim.projects.length}` : sim.week ? sim.weekLabel : `${sim.page + 1}/${sim.floor.pageCount}`;
      const mid = (sim.prevBtn.x + sim.prevBtn.w + sim.nextBtn.x) / 2;
      this.text(label, Math.round(mid - textWidth(label) / 2), sim.prevBtn.y + 2, TEXT_DIM, 1, null);
    }
    if (!focused) this.button(sim.calBtn, sim.week ? "OFFICE" : "WEEK", sim.week);
    if (!focused && !sim.week) {
      // Two corners of a frame, opening out.
      const b = sim.ambientBtn;
      this.button(b, "");
      this.rect(b.x + 5, b.y + 2, 2, 1, TEXT);
      this.rect(b.x + 6, b.y + 3, 1, 1, TEXT);
      this.rect(b.x + 2, b.y + 6, 2, 1, TEXT);
      this.rect(b.x + 2, b.y + 5, 1, 1, TEXT);
    }
  }

  /** Over the bare room: who needs you, or for a moment how to get back. */
  private drawAmbientNote(): void {
    const sim = this.sim;
    const age = sim.t - sim.ambientAt;
    const n = sim.asking.length;
    const back = sim.inputMode === "pointer" ? "CLICK OR ESC TO COME BACK" : "TAP TO COME BACK";
    const text = n ? (n > 1 ? `${n} AGENTS NEED YOU` : "AN AGENT NEEDS YOU") : !sim.recapOpen && age < AMBIENT_HINT ? back : null;
    if (!text) return;
    const a = sim.area;
    const w = textWidth(text) + 8;
    const x = Math.round(a.x + (a.w - w) / 2), y = a.y + a.h - 15;
    this.rect(x, y, w, 11, INK, 0.75);
    this.text(text, x + 4, y + 3, n ? ASK : TEXT, 1, null);
  }

  private drawFooter(): void {
    const sim = this.sim;
    const f = sim.frame;
    const y = f.bottom.y - 8;
    const lx = f.bottom.lx + 3;
    const avail = f.bottom.rx - f.bottom.lx - 6;
    // Whoever is waiting on you keeps the line, in every view, unless you're pointing at something.
    const ask = sim.hover ? null : sim.askLine;
    const text = sim.hover?.text ?? ask ?? sim.hint;
    const color = sim.hover ? TEXT : ask ? ASK : TEXT_DIM;
    const over = textWidth(text) - avail;
    if (over <= 0) {
      this.text(text, lx, y, color, 1, null);
      return;
    }
    // Too long for the strip: a ticker that holds, slides to the end, holds, and starts over.
    // It restarts when the text changes; Reduce Motion jumps between the two ends instead.
    if (this.ticker.text !== text) this.ticker = { text, t0: sim.t };
    const slide = over / TICKER_SPEED;
    const t = (sim.t - this.ticker.t0) % (TICKER_HOLD * 2 + slide);
    const offset = sim.calm
      ? (t < TICKER_HOLD + slide / 2 ? 0 : over)
      : Math.min(over, Math.max(0, (t - TICKER_HOLD) * TICKER_SPEED));
    this.clip(lx, y - 1, avail, 7, () => this.text(text, lx - Math.round(offset), y, color, 1, null));
  }
}
