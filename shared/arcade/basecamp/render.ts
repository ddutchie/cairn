/**
 * Basecamp renderer — extends PixelPainter for Canvas2D and Skia parity.
 * Draws baked meadow/creek valley ground, Y-sorted stacked voxel props,
 * cozy dawn-to-night lighting with warm lantern & bonfire pools, Field Log
 * overlay, and responsive Duo/desktop HUD.
 */

import { textWidth } from "../pixel/font";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp, lerpHex } from "../pixel/kinds";
import { INK, PixelPainter, type AtlasHandle, type PixelBackend } from "../pixel/painter";
import { fbmSampler, hash2, rgb } from "../pixel/terrain";
import {
  BELL_MODEL,
  BRAMBLE_MODEL,
  CAIRN_MODEL,
  CHEST_MODEL,
  HEARTH_MODEL,
  PINE_MODEL,
  RADIO_MODEL,
  SLUICE_MODEL,
  SPARK_MODEL,
  SUNDIAL_MODEL,
  TIMBER_MODEL,
  WARDEN_LIT_MODEL,
  lodgeModel,
  settlerModel,
} from "./models";
import {
  CYCLE_FRAMES,
  NIGHT_F,
  type BasecampSim,
  type ClockPhase,
} from "./sim";

function dist2ToSegment(px: number, py: number, ax: number, ay: number, vx: number, vy: number, invLen2: number): number {
  const dx = px - ax, dy = py - ay;
  if (invLen2 === 0) return dx * dx + dy * dy;
  let t = (dx * vx + dy * vy) * invLen2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const rx = dx - t * vx, ry = dy - t * vy;
  return rx * rx + ry * ry;
}

function setPx(buf: Uint8Array, i: number, c: [number, number, number]): void {
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
  buf[i + 3] = 255;
}

/** Warm wash over the valley at dawn and dusk. */
function phaseTint(cycleTick: number): { color: string; alpha: number } {
  const f = (cycleTick % CYCLE_FRAMES) / CYCLE_FRAMES;
  if (f < 0.1) return { color: "#e88a68", alpha: 0.16 * (1 - f / 0.1) };
  if (f < 0.45) return { color: "#ffffff", alpha: 0 };
  if (f < NIGHT_F) return { color: "#d96b27", alpha: 0.22 * ((f - 0.45) / (NIGHT_F - 0.45)) };
  return { color: "#ffffff", alpha: 0 };
}

/** How dark the night is (0…1): falls in at nightfall, lifts before dawn. */
function nightDepth(cycleTick: number): number {
  const f = (cycleTick % CYCLE_FRAMES) / CYCLE_FRAMES;
  if (f < NIGHT_F - 0.04) return 0;
  if (f < NIGHT_F + 0.04) return (f - (NIGHT_F - 0.04)) / 0.08;
  if (f > 0.97) return (1 - f) / 0.03;
  return 1;
}

const DARK_STEPS = 8;
const DARK_CELL = 5;

const PHASE_LABEL: Record<ClockPhase, { label: string; col: string }> = {
  dawn: { label: "DAWN", col: "#ffd2a0" },
  noon: { label: "NOON", col: "#fff2a0" },
  dusk: { label: "DUSK", col: "#ff9e44" },
  night: { label: "NIGHT", col: "#8fb8ff" },
};

export class BasecampRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: BasecampSim;
  private readonly wardenLit: AtlasHandle<Img>;
  private readonly hearth: AtlasHandle<Img>;
  private readonly sundial: AtlasHandle<Img>;
  private readonly sluice: AtlasHandle<Img>;
  private readonly bell: AtlasHandle<Img>;
  private readonly radio: AtlasHandle<Img>;
  private readonly cairn: AtlasHandle<Img>;
  private readonly chest: AtlasHandle<Img>;
  private readonly bramble: AtlasHandle<Img>;
  private readonly pine: AtlasHandle<Img>;
  private readonly timber: AtlasHandle<Img>;
  private readonly spark: AtlasHandle<Img>;
  private readonly lodges = new Map<string, [AtlasHandle<Img>, AtlasHandle<Img>, AtlasHandle<Img>]>();
  private readonly settlers = new Map<string, AtlasHandle<Img>>();
  private groundImg: Img | null = null;
  private groundKey = "";
  private darkBuf = new Uint8Array(0);
  private darkBuf32 = new Uint32Array(0);

  constructor(backend: PixelBackend<Img, Frame>, sim: BasecampSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    this.wardenLit = this.makeAtlas(WARDEN_LIT_MODEL);
    this.hearth = this.makeAtlas(HEARTH_MODEL);
    this.sundial = this.makeAtlas(SUNDIAL_MODEL);
    this.sluice = this.makeAtlas(SLUICE_MODEL);
    this.bell = this.makeAtlas(BELL_MODEL);
    this.radio = this.makeAtlas(RADIO_MODEL);
    this.cairn = this.makeAtlas(CAIRN_MODEL);
    this.chest = this.makeAtlas(CHEST_MODEL);
    this.bramble = this.makeAtlas(BRAMBLE_MODEL);
    this.pine = this.makeAtlas(PINE_MODEL);
    this.timber = this.makeAtlas(TIMBER_MODEL);
    this.spark = this.makeAtlas(SPARK_MODEL);

    for (const l of sim.lodges) {
      this.lodges.set(l.id, [
        this.makeAtlas(lodgeModel(l.project.accent, 1)),
        this.makeAtlas(lodgeModel(l.project.accent, 2)),
        this.makeAtlas(lodgeModel(l.project.accent, 3)),
      ]);
      this.settlers.set(l.id, this.makeAtlas(settlerModel(l.project.accent)));
    }

    this.ensureGround();
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
  }

  private ensureGround(): Img {
    const s = this.sim;
    const key = `${s.seed}:${s.worldW}x${s.worldH}`;
    if (this.groundImg && key === this.groundKey) return this.groundImg;
    this.groundKey = key;

    const W = s.worldW;
    const H = s.worldH;
    const buf = new Uint8Array(W * H * 4);
    const grassA = rgb("#3a7a33");
    const grassB = rgb("#488d3a");
    const grassC = rgb("#2e612a");
    const pathA = rgb("#b88e58");
    const pathB = rgb("#9e7544");
    const stoneA = rgb("#5d667a");
    const creekA = rgb("#2a74d2");
    const creekB = rgb("#47a3e6");
    const creekBank = rgb("#1b3a58");
    const cobbleA = rgb("#8d98ad");
    const flagDark = rgb("#485061");
    const stair = rgb("#6c768a");
    const riser = rgb("#3a4256");
    const plateauShadow = rgb("#232a3c");
    const autumn = rgb("#c98a3b");
    const flowerA = rgb("#fff2a0");
    const flowerB = rgb("#ff9e44");
    const noise = fbmSampler(31 + (s.seed % 97));
    const earthTop = rgb("#6b4a2c");
    const earthWall = rgb("#4a3220");
    const lipLight = rgb("#5fa34a");

    const sluiceEntryX = 24;
    const sluiceEntryY = Math.max(38, s.sluicePos.y - 44);
    const sluiceOutX = s.sluicePos.x + 50;
    const sluiceOutY = s.sluicePos.y + 34;
    const pondFeedX = s.pondPos.x - 56;
    const pondFeedY = s.pondPos.y - 44;
    const mkSeg = (ax: number, ay: number, bx: number, by: number) => {
      const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
      return {
        ax, ay, vx, vy, invLen2: l2 === 0 ? 0 : 1 / l2,
        minX: (ax < bx ? ax : bx) - 10, maxX: (ax > bx ? ax : bx) + 10,
        minY: (ay < by ? ay : by) - 10, maxY: (ay > by ? ay : by) + 10,
      };
    };
    const c0 = mkSeg(sluiceEntryX, sluiceEntryY, s.sluicePos.x, s.sluicePos.y);
    const c1 = mkSeg(s.sluicePos.x, s.sluicePos.y, sluiceOutX, sluiceOutY);
    const c2 = mkSeg(pondFeedX, pondFeedY, s.pondPos.x - 16, s.pondPos.y - 12);
    const creekAt2 = (x: number, y: number): number => {
      const d0 = dist2ToSegment(x, y, c0.ax, c0.ay, c0.vx, c0.vy, c0.invLen2);
      const d1 = dist2ToSegment(x, y, c1.ax, c1.ay, c1.vx, c1.vy, c1.invLen2);
      const d2 = dist2ToSegment(x, y, c2.ax, c2.ay, c2.vx, c2.vy, c2.invLen2);
      return d0 < d1 ? (d0 < d2 ? d0 : d2) : (d1 < d2 ? d1 : d2);
    };

    const paths = [
      mkSeg(s.plazaPos.x, s.plazaPos.y, s.cairnPos.x, s.cairnPos.y + 10),
      mkSeg(s.plazaPos.x, s.plazaPos.y, s.sluicePos.x + 8, s.sluicePos.y + 8),
      mkSeg(s.plazaPos.x, s.plazaPos.y, s.bellPos.x - 10, s.bellPos.y + 4),
      mkSeg(s.plazaPos.x, s.plazaPos.y, s.radioPos.x + 12, s.radioPos.y - 8),
      mkSeg(s.plazaPos.x, s.plazaPos.y, s.pondPos.x - 24, s.pondPos.y - 18),
      ...s.lodges.map((l) => mkSeg(s.plazaPos.x, s.plazaPos.y, l.x, l.y)),
    ];

    const px = s.plazaPos.x, py = s.plazaPos.y;
    const rx = s.radioPos.x, ry = s.radioPos.y;
    const cx = s.cairnPos.x, cy = s.cairnPos.y;
    const bx = s.bellPos.x, by = s.bellPos.y;

    for (let y = 0; y < H; y++) {
      const inUpperCreekY = y > sluiceEntryY - 14 && y < sluiceOutY + 14;
      const inLowerCreekY = y > pondFeedY - 14 && y < s.pondPos.y + 4;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const n = noise.at(x * 0.045, y * 0.045);
        const grain = hash2(x, y, 17);

        const inUpperCreekBox = inUpperCreekY && x < sluiceOutX + 18;
        const inLowerCreekBox = inLowerCreekY && x > pondFeedX - 14 && x < s.pondPos.x + 4;
        const creekD2 = inUpperCreekBox || inLowerCreekBox ? creekAt2(x, y) : 9801;
        if (creekD2 < 72.25) {
          let down = 0;
          while (down < 7 && creekAt2(x, y - down - 1) < 72.25) down++;
          if (down < 3) setPx(buf, i, down === 0 ? earthTop : earthWall);
          else if (down < 6) setPx(buf, i, creekBank);
          else setPx(buf, i, grain < 0.35 ? creekB : creekA);
          continue;
        }
        if (creekD2 < 110.25) {
          const southLip = creekAt2(x, y - 3) < 72.25;
          setPx(buf, i, southLip ? (grain < 0.5 ? lipLight : grassB) : grain < 0.45 ? stoneA : grassC);
          continue;
        }

        const pdx = x - px, pdy = y - py, hd2 = pdx * pdx + pdy * pdy;
        if (hd2 < 784) {
          const ring = hd2 > 361 && hd2 < 625;
          setPx(buf, i, ring ? ((x + y) % 3 === 0 ? cobbleA : stoneA) : grain < 0.28 ? pathB : pathA);
          continue;
        }

        const rdx = x - rx, rdy = y - ry;
        if (rdx * rdx + rdy * rdy < 324) {
          setPx(buf, i, (x + y) % 5 === 0 ? flagDark : stoneA);
          continue;
        }

        const cdx = x - cx, cdy = y - cy, cd2 = cdx * cdx + cdy * cdy;
        const plateauR = 26 + (n - 0.5) * 8;
        if (cd2 < plateauR * plateauR) {
          const onStairs = Math.abs(cdx) <= 5 && y > cy + 14;
          const onRiser = y > cy + 16 && !onStairs;
          setPx(buf, i, onStairs ? (y % 3 === 0 ? cobbleA : stair) : onRiser ? riser : stoneA);
          continue;
        }
        if (y > cy + 18) {
          const sdy = y - (cy + 4);
          if (cdx * cdx + sdy * sdy < plateauR * plateauR) {
            setPx(buf, i, plateauShadow);
            continue;
          }
        }

        const pathR = 6.5 + (n - 0.5) * 3.5, pathR2 = pathR * pathR;
        let onPath = false;
        for (let p = 0; p < paths.length; p++) {
          const sg = paths[p];
          if (x >= sg.minX && x <= sg.maxX && y >= sg.minY && y <= sg.maxY &&
            dist2ToSegment(x, y, sg.ax, sg.ay, sg.vx, sg.vy, sg.invLen2) < pathR2) {
            onPath = true;
            break;
          }
        }
        if (onPath) {
          setPx(buf, i, grain < 0.28 ? pathB : pathA);
          continue;
        }

        const forestEdge = x < 48 || x > W - 48 || y < 44 || y > H - 44;
        const bdx = x - bx, bdy = y - by;
        const nearBell = bdx * bdx + bdy * bdy < 1156;
        if (forestEdge || n < 0.38) {
          setPx(buf, i, grain < 0.14 ? grassA : grassC);
        } else if (nearBell && grain > 0.88) {
          setPx(buf, i, autumn);
        } else if (grain > 0.994 && n > 0.45) {
          setPx(buf, i, grain > 0.997 ? flowerA : flowerB);
        } else if (n > 0.62 || grain < 0.16) {
          setPx(buf, i, grassB);
        } else {
          setPx(buf, i, grassA);
        }
      }
    }

    this.groundImg = this.makeImage(W, H, buf);
    return this.groundImg;
  }

  private drawFlame(cx: number, cy: number, phase: number, scale = 1): void {
    const flick = Math.sin(phase) * 1.4;
    this.circle(cx, cy - 2 * scale, 4.5 * scale, "#ef5a24", 0.9);
    this.circle(cx + flick * 0.4, cy - 4 * scale, 3 * scale, "#ffb347", 0.95);
    this.circle(cx - flick * 0.3, cy - 5 * scale, 1.6 * scale, "#fff2a0", 1);
  }

  draw(): Frame {
    const s = this.sim;
    const W = this.W, H = this.H;
    const jx = s.shake > 0 ? Math.round((hash2(s.t, 1, 3) - 0.5) * s.shake * 2) : 0;
    const jy = s.shake > 0 ? Math.round((hash2(s.t, 2, 3) - 0.5) * s.shake * 2) : 0;
    const rawX = Math.round(s.camX) + jx;
    const rawY = Math.round(s.camY) + jy;

    this.clear("#132318");
    const ground = this.ensureGround();
    const srcX = clamp(rawX, 0, s.worldW);
    const srcY = clamp(rawY, 0, s.worldH);
    const dstX = srcX - rawX;
    const dstY = srcY - rawY;
    const copyW = Math.min(s.worldW - srcX, W - dstX);
    const copyH = Math.min(s.worldH - srcY, H - dstY);
    if (copyW > 0 && copyH > 0) {
      this.imageRect(ground, srcX, srcY, copyW, copyH, dstX, dstY, copyW, copyH);
    }

    const cx0 = rawX;
    const cy0 = rawY;

    // Animated creek glints upstream of the NW mill sluice
    const flowSpd = s.sluiceOpen ? 0.55 : 0.2;
    const creekX0 = 26, creekY0 = Math.max(40, s.sluicePos.y - 42);
    const creekDx = s.sluicePos.x - creekX0, creekDy = s.sluicePos.y - creekY0;
    for (let i = 0; i < 6; i++) {
      const u = ((s.t * flowSpd + i * 18) % 96) / 96;
      const fx = creekX0 + u * creekDx - cx0;
      const fy = creekY0 + u * creekDy - cy0;
      this.px(fx, fy, "#cfeeff", 1, 0.75);
    }

    // South-East Pond & Moonlit Causeway stepping stones
    const px = Math.round(s.pondPos.x - cx0);
    const py = Math.round(s.pondPos.y - cy0);
    const drop = s.sluiceOpen ? 10 : 5;
    this.circle(px, py + 1, 37, "#2e612a", 1);
    this.circle(px, py, 35, "#4a3220", 1);
    this.circle(px, py - 1, 35, "#6b4a2c", 0.5, true);
    if (s.sluiceOpen) this.circle(px, py + drop - 2, 34 - drop + 3, "#3a2a1c", 1);
    this.circle(px, py + drop, 35 - drop, s.sluiceOpen ? "#1b3a58" : "#1d5a9e", 1);
    this.circle(px, py + drop + 4, 31 - drop, s.sluiceOpen ? "#2a567a" : "#2a74d2", 1);
    this.circle(px, py + 2, 36, "#5fa34a", 0.35, true);
    const rip = (Math.sin(s.t * 0.08) * 3) | 0;
    this.rect(px - 14 + rip, py - 8, 8, 1, "#cfeeff", 0.45);
    this.rect(px - 4 - rip, py + 10, 10, 1, "#cfeeff", 0.45);
    if (s.causewayOpen) {
      for (let i = 0; i < 4; i++) {
        const sx = px - 22 + i * 11;
        const sy = py - 14 + i * 8;
        this.circle(sx, sy, 6, "#8d98ad", 1);
        this.circle(sx, sy - 1, 4.5, "#b8c4d8", 1);
      }
      this.circle(Math.round(s.chestPos.x - cx0), Math.round(s.chestPos.y - cy0), 12, "#8d98ad", 1);
    }

    // Hearthfire Plaza ring floor
    this.circle(s.plazaPos.x - cx0, s.plazaPos.y - cy0, 16, "#8a6842", 0.45);

    // Highlight ring under nearby interactive target
    if (s.nearby && s.state === "play") {
      const pulse = 13 + Math.sin(s.t * 0.14) * 2;
      this.circle(s.nearby.x - cx0, s.nearby.y - cy0, pulse, s.nearby.urgent ? "#fff2a0" : "#a8f4e8", 0.55, true);
    }

    // Y-sorted renderables
    const items: { y: number; draw: () => void }[] = [];
    const addProp = (y: number, draw: () => void) => items.push({ y, draw });
    const onScreen = (sx: number, sy: number, pad = 32) => sx >= -pad && sx <= W + pad && sy >= -pad && sy <= H + pad;

    for (const tr of s.trees) {
      const sx = tr.x - cx0, sy = tr.y - cy0;
      if (sx < -24 || sx > W + 24 || sy < -24 || sy > H + 30) continue;
      const sway = Math.sin(s.t * 0.03 + tr.x * 0.05) * 0.03;
      addProp(tr.y, () => {
        this.shadow(this.pine, sx, sy, sway, 2, 2, 0.3);
        this.stack(this.pine, sx, sy, sway, { outline: true });
      });
    }

    for (const b of s.brambles) {
      if (b.cleared) continue;
      const sx = b.x - cx0, sy = b.y - cy0;
      if (!onScreen(sx, sy, 20)) continue;
      addProp(b.y, () => {
        this.shadow(this.bramble, sx, sy, 0, 2, 2, 0.35);
        this.stack(this.bramble, sx, sy, Math.sin(s.t * 0.04 + b.x) * 0.05);
      });
    }

    for (const l of s.lodges) {
      const triple = this.lodges.get(l.id);
      if (!triple) continue;
      const sx = l.x - cx0, sy = l.y - cy0;
      if (!onScreen(sx, sy, 36)) continue;
      const atlas = triple[l.level - 1];
      addProp(l.y, () => {
        this.shadow(atlas, sx, sy, 0, 2, 3, 0.36);
        this.stack(atlas, sx, sy, 0, { outline: true });
        if (l.level >= 2) {
          const puff = (s.t * 0.25 + l.x) % 16;
          this.circle(sx + 4, sy - 16 - puff * 0.6, 2, "#dce5f7", clamp(1 - puff / 16, 0, 0.55));
        }
        if (l.level === 3) {
          this.circle(sx, sy - 20, 4 + Math.sin(s.t * 0.14 + l.x) * 1.2, "#fff2a0", 0.45);
        }
      });
    }

    for (const st of s.settlers) {
      const atlas = this.settlers.get(st.lodgeId);
      if (!atlas) continue;
      const sx = st.x - cx0, sy = st.y - cy0;
      if (!onScreen(sx, sy, 18)) continue;
      addProp(st.y, () => {
        this.shadow(atlas, sx, sy, st.a, 1, 2, 0.3);
        this.stack(atlas, sx, sy + Math.sin(s.t * 0.16 + st.homeX) * 0.7, st.a);
      });
    }

    if (onScreen(s.sundialPos.x - cx0, s.sundialPos.y - cy0, 24)) addProp(s.sundialPos.y, () => {
      const sx = s.sundialPos.x - cx0, sy = s.sundialPos.y - cy0;
      this.shadow(this.sundial, sx, sy, 0, 1, 2, 0.32);
      this.stack(this.sundial, sx, sy, 0);
    });

    if (onScreen(s.sluicePos.x - cx0, s.sluicePos.y - cy0, 28)) addProp(s.sluicePos.y, () => {
      const sx = s.sluicePos.x - cx0, sy = s.sluicePos.y - cy0;
      this.shadow(this.sluice, sx, sy, 0, 2, 2, 0.35);
      this.stack(this.sluice, sx, sy, s.sluiceOpen ? 0.12 : 0);
      if (s.sluiceOpen) this.circle(sx, sy - 12, 2.5, "#47a3e6", 0.9);
    });

    if (onScreen(s.bellPos.x - cx0, s.bellPos.y - cy0, 28)) addProp(s.bellPos.y, () => {
      const sx = s.bellPos.x - cx0, sy = s.bellPos.y - cy0;
      const swing = s.bellCooldown > 0 ? Math.sin(s.bellCooldown * 0.7) * 0.22 : 0;
      this.shadow(this.bell, sx, sy, swing, 2, 3, 0.35);
      this.stack(this.bell, sx, sy, swing);
    });

    if (onScreen(s.radioPos.x - cx0, s.radioPos.y - cy0, 28)) addProp(s.radioPos.y, () => {
      const sx = s.radioPos.x - cx0, sy = s.radioPos.y - cy0;
      this.shadow(this.radio, sx, sy, 0, 2, 3, 0.35);
      this.stack(this.radio, sx, sy, 0);
      if (s.duskBellRung || s.secrets.has("dusk-bell") || (s.t >> 4) % 2 === 0) {
        this.circle(sx, sy - 18, s.secrets.has("dusk-bell") ? 3.5 : 2, s.secrets.has("dusk-bell") ? "#2ec4b6" : "#ff5c44", 0.9);
      }
    });

    if (onScreen(s.cairnPos.x - cx0, s.cairnPos.y - cy0, 32)) addProp(s.cairnPos.y, () => {
      const sx = s.cairnPos.x - cx0, sy = s.cairnPos.y - cy0;
      this.shadow(this.cairn, sx, sy, 0, 2, 3, 0.38);
      this.stack(this.cairn, sx, sy, 0);
      if (s.cairnAwakened) {
        this.circle(sx, sy - 16, 4 + Math.sin(s.t * 0.14), "#a8f4e8", 0.85);
      }
    });

    if (s.causewayOpen && !s.chestOpened && onScreen(s.chestPos.x - cx0, s.chestPos.y - cy0, 20)) {
      addProp(s.chestPos.y, () => {
        const sx = s.chestPos.x - cx0, sy = s.chestPos.y - cy0;
        this.shadow(this.chest, sx, sy, 0, 2, 2, 0.35);
        this.stack(this.chest, sx, sy, 0);
      });
    }

    for (const p of s.pickups) {
      const sx = p.x - cx0;
      if (sx < -16 || sx > W + 16 || p.y - cy0 < -16 || p.y - cy0 > H + 16) continue;
      const sy = p.y - cy0 + Math.sin(p.bob) * 1.6;
      const atlas = p.kind === "spark" ? this.spark : this.timber;
      addProp(p.y, () => {
        this.shadow(atlas, sx, p.y - cy0 + 2, s.t * 0.03, 1, 2, 0.3);
        this.stack(atlas, sx, sy, p.kind === "spark" ? s.t * 0.05 : 0.2);
      });
    }

    if (onScreen(s.plazaPos.x - cx0, s.plazaPos.y - cy0, 28)) addProp(s.plazaPos.y, () => {
      const sx = s.plazaPos.x - cx0, sy = s.plazaPos.y - cy0;
      this.shadow(this.hearth, sx, sy, 0, 2, 2, 0.35);
      this.stack(this.hearth, sx, sy, 0);
      this.drawFlame(sx, sy - 5, s.t * 0.22, 1.15);
    });

    addProp(s.warden.y, () => {
      const sx = s.warden.x - cx0;
      const strideBob = Math.abs(Math.sin(s.warden.walkPhase)) * 1.4;
      const sy = s.warden.y - cy0 - strideBob;
      this.shadow(this.wardenLit, sx, s.warden.y - cy0 + 2, s.warden.a, 2, 2, 0.36);
      this.stack(this.wardenLit, sx, sy, s.warden.a);
      const flick = Math.sin(s.t * 0.3) * 0.25 + 0.75;
      this.circle(sx + Math.cos(s.warden.a) * 4, sy - 9, 2, "#fff2a0", flick);
    });

    items.sort((a, b) => a.y - b.y);
    for (const item of items) item.draw();

    const tint = phaseTint(s.cycleTick);
    if (tint.alpha > 0.01) {
      this.rect(0, 0, W, H, tint.color, tint.alpha);
    }

    const depth = nightDepth(s.cycleTick);
    const lights: [number, number, number][] = [
      [s.plazaPos.x, s.plazaPos.y, 76],
      [s.warden.x, s.warden.y, 34],
    ];
    for (const l of s.lodges) {
      if (l.level === 2) lights.push([l.x, l.y, 44]);
      else if (l.level === 3) lights.push([l.x, l.y, 64]);
    }
    if (s.cairnAwakened) lights.push([s.cairnPos.x, s.cairnPos.y, 66]);
    if (depth > 0.01) this.drawDarkness(cx0, cy0, lights, depth * 0.56);

    // Warm glow pools
    const warm = 0.08 + depth * 0.3;
    const drawGlow = (wx: number, wy: number, r: number, col = "#ffb347") => {
      const gx = wx - cx0, gy = wy - cy0;
      if (gx < -r || gx > W + r || gy < -r || gy > H + r) return;
      this.circle(gx, gy, r, col, warm * 0.45);
      this.circle(gx, gy, r * 0.55, "#fff2a0", warm * 0.35);
    };
    drawGlow(s.plazaPos.x, s.plazaPos.y, 36);
    drawGlow(s.warden.x, s.warden.y - 4, 16);
    for (const l of s.lodges) {
      if (l.level >= 2) drawGlow(l.x, l.y, l.level === 3 ? 26 : 18, l.project.accent);
    }
    if (s.cairnAwakened) drawGlow(s.cairnPos.x, s.cairnPos.y, 32, "#a8f4e8");
    if (depth > 0.01) {
      for (const l of s.lodges) {
        const lx = l.x - cx0, ly = l.y - cy0 + 3;
        if (lx < -12 || lx > W + 12 || ly < -12 || ly > H + 12) continue;
        this.circle(lx, ly, 9, "#ffb347", depth * 0.16);
        this.circle(lx, ly, 4, "#ffd98a", depth * 0.3);
        this.rect(lx - 1, ly - 1, 2, 3, "#fff2a0", depth);
      }
    }

    // Rising Hearthfire ember sparks & daytime butterflies
    for (let i = 0; i < 4; i++) {
      const age = (s.t + i * 11) % 36;
      const ex = s.plazaPos.x - cx0 + Math.sin(s.t * 0.1 + i * 2) * 4;
      const ey = s.plazaPos.y - cy0 - 7 - age * 0.45;
      this.px(ex, ey, age < 14 ? "#fff2a0" : "#ff9e44", 1, clamp(1 - age / 36, 0, 0.85));
    }
    if (s.phase === "dawn" || s.phase === "noon") {
      for (let i = 0; i < 5; i++) {
        const bx = 130 + i * 45 + Math.sin(s.t * 0.04 + i * 2.1) * 14 - cx0;
        const by = 140 + ((i * 57) % 160) + Math.cos(s.t * 0.06 + i) * 8 - cy0;
        if ((s.t + i) % 6 < 3) this.px(bx, by, i % 2 ? "#fff2a0" : "#a8f4e8", 2, 0.85);
      }
    }

    // Fireflies & aurora sparks
    if (s.phase === "dusk" || s.phase === "night" || s.auroraTimer > 0) {
      for (let i = 0; i < 14; i++) {
        const fx = hash2(i, 1, 9) * s.worldW + Math.sin(s.t * 0.02 + i * 1.7) * 18 - cx0;
        const fy = hash2(i, 2, 9) * s.worldH + Math.cos(s.t * 0.024 + i * 2.1) * 14 - cy0;
        const pulse = 0.35 + 0.55 * Math.sin(s.t * 0.1 + i * 2.3);
        if (pulse > 0.25) {
          this.px(fx, fy, s.auroraTimer > 0 ? "#a8f4e8" : "#fff2a0", 2, pulse);
        }
      }
    }

    for (const r of s.rings) {
      this.circle(r.x - cx0, r.y - cy0, r.r, r.color, clamp(r.life / 45, 0, 0.85), true);
    }
    for (const p of s.particles) {
      this.px(p.x - cx0, p.y - cy0, p.color, 2, clamp(p.life / p.maxLife, 0, 1));
    }

    if (s.dragOrigin && s.dragCurrent && s.state === "play") {
      this.circle(s.dragOrigin.x, s.dragOrigin.y, 12, "#ffffff", 0.22, true);
      this.circle(s.dragCurrent.x, s.dragCurrent.y, 5, "#fff2a0", 0.55);
    } else if (s.walkTarget && s.state === "play") {
      this.circle(s.walkTarget.x - cx0, s.walkTarget.y - cy0, 5 + Math.sin(s.t * 0.2), "#a8f4e8", 0.6, true);
    }

    if (s.state === "play") {
      for (const l of s.lodges) {
        const lx = l.x - cx0, ly = l.y - cy0;
        const name = PixelPainter.clip(l.project.name, 11);
        const tagColor = l.level === 3 ? "#fff2a0" : l.level === 2 ? "#a8f4e8" : lerpHex(l.project.accent, "#ffffff", 0.35);
        this.textC(name, lx, ly - (l.level === 3 ? 26 : l.level === 2 ? 22 : 18), tagColor);
      }

      for (const st of s.settlers) {
        if (st.sayTimer <= 0 || !st.say) continue;
        const sx = Math.round(st.x - cx0), sy = Math.round(st.y - cy0 - 20);
        this.speechBubble(sx, sy - 2, st.say, { border: st.accent, borderAlpha: 1, maxChars: 26, pad: 3, h: 9 });
      }

      if (s.nearby?.kind === "bramble") {
        const b = s.brambles.find((item) => item.id === s.nearby?.id);
        if (b) {
          const msg = PixelPainter.clip(b.title, 20);
          const bx = Math.round(b.x - cx0);
          const by = Math.round(b.y - cy0 - 24);
          this.textC(msg, clamp(bx, 48, W - 48), clamp(by, 24, H - 30), "#ffd2c2");
        }
      }
    }

    for (const pop of s.pops) {
      this.textC(pop.text, Math.round(pop.x - cx0), Math.round(pop.y - cy0), pop.color);
    }

    for (let i = 0; i < 5; i++) {
      const cx = ((i * 110 + s.t * (0.12 + (i % 2) * 0.05)) % (s.worldW + 120)) - 60 - cx0;
      const cy = 46 + ((i * 73) % (s.worldH - 92)) - cy0;
      const cw = 24 + (i % 3) * 8;
      if (cx + cw < -20 || cx > W + 20 || cy + 20 < -20 || cy > H + 20) continue;
      this.rect(cx + 7, cy + 14, cw, 5, INK, 0.14);
      this.rect(cx, cy, cw, 5, "#ffffff", 0.2);
      this.rect(cx + 4, cy - 2, cw - 8, 7, "#e6f6ff", 0.22);
    }

    this.drawHud();
    if (s.showLog) this.drawFieldLog();
    if (s.state === "title") this.drawTitle();

    return this.snapshot();
  }

  private drawHud(): void {
    const s = this.sim;
    if (s.state !== "play") return;
    const f = hudFrame(s.hud, this.W, this.H);
    const pInfo = PHASE_LABEL[s.phase];
    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;

    this.band(0, ty + 22, 0.62);
    this.text(`DAY ${s.day}`, lx, ty, "#ffffff");
    this.text(pInfo.label, lx + 26, ty, pInfo.col);

    const wb = s.waitButtonRect();
    this.pill(wb, "NEXT", { active: false, fg: "#a8f4e8", border: "#4a6494", borderAlpha: 1 });
    const lb = s.logButtonRect();
    this.pill(lb, `LOG ${s.secrets.size}/5`, { active: s.showLog, fg: "#fff2a0", border: s.showLog ? "#fff2a0" : "#5b8dd6", borderAlpha: 1 });

    // Row 2: resources, settlement progress, score
    const res = `WOOD ${s.timber} SP ${s.sparks}`;
    this.text(res, lx, ty + 9, "#ffd99a");
    const sc = String(s.score).padStart(5, "0");
    this.text(sc, rx - textWidth(sc), ty + 9, "#fff2a0");
    const campStr = `CAMP ${s.workshopsCount}/${s.lodges.length}${s.monumentsCount ? ` ARCH ${s.monumentsCount}` : ""}`;
    const cxMid = Math.round((lx + textWidth(res) + rx - textWidth(sc)) / 2);
    if (rx - textWidth(sc) - (lx + textWidth(res)) > textWidth(campStr) + 8) {
      this.textC(campStr, cxMid, ty + 9, "#a8f4e8");
    }

    // Row 3: sundial day progress bar
    const cycleFrac = (s.cycleTick % CYCLE_FRAMES) / CYCLE_FRAMES;
    this.rect(lx, ty + 17, rx - lx, 2, INK);
    this.rect(lx, ty + 17, Math.round((rx - lx) * cycleFrac), 2, pInfo.col);

    if (s.bannerTimer > 0 && s.bannerText) {
      const alpha = clamp(s.bannerTimer / 25, 0, 1);
      const by = ty + 26;
      this.band(by - 2, 13, 0.55 * alpha);
      this.textC(s.bannerText, f.content.cx, by + 2, s.bannerColor);
    }

    if (s.nearby && !s.showLog) {
      const r = s.actButtonRect();
      const label = PixelPainter.clip(s.nearby.prompt, Math.floor((r.w - 10) / 4));
      const msg = s.inputMode === "pointer" ? `${label} (E)` : label;
      this.actionPill(r, msg, s.inputMode === "pointer" ? "PRESS SPACE OR E" : "TAP HERE", {
        border: s.nearby.urgent ? "#fff2a0" : "#2ec4b6",
        subFg: s.nearby.urgent ? "#fff2a0" : "#a8f4e8",
      });
    } else if (s.t < 300 && ((s.t >> 5) & 1)) {
      const hint = s.inputMode === "pointer" ? "WASD WALK · T SUNDIAL · L LOG" : "DRAG OR TAP TO WALK · NEXT SUNDIAL";
      this.textC(hint, f.content.cx, f.bottom.y - 10, "#c7e4ff");
    }
  }

  private drawDarkness(cx0: number, cy0: number, lights: [number, number, number][], max: number): void {
    const W = this.W, H = this.H;
    const cols = Math.ceil(W / DARK_CELL), rows = Math.ceil(H / DARK_CELL);
    const need = cols * rows;
    if (this.darkBuf32.length !== need) {
      this.darkBuf = new Uint8Array(need * 4);
      this.darkBuf32 = new Uint32Array(this.darkBuf.buffer);
    }
    const buf32 = this.darkBuf32;
    const nLights = lights.length;
    const maxA = (255 * max) / DARK_STEPS;
    for (let r = 0; r < rows; r++) {
      const wy = cy0 + r * DARK_CELL + DARK_CELL * 0.5;
      const row = r * cols;
      for (let c = 0; c < cols; c++) {
        const wx = cx0 + c * DARK_CELL + DARK_CELL * 0.5;
        let lit = 0;
        for (let i = 0; i < nLights; i++) {
          const l = lights[i], lr = l[2];
          const dx = wx - l[0], dy = wy - l[1], d2 = dx * dx + dy * dy;
          if (d2 < lr * lr) {
            const v = 1 - d2 / (lr * lr);
            if (v > lit) lit = v;
          }
        }
        const level = Math.round((1 - lit) * DARK_STEPS);
        buf32[row + c] = level > 0 ? (((Math.round(level * maxA) & 255) << 24) | 0x551a10) >>> 0 : 0;
      }
    }
    if (this.surface.drawRGBA) {
      this.surface.drawRGBA(cols, rows, this.darkBuf, 0, 0, cols * DARK_CELL, rows * DARK_CELL);
    } else {
      const img = this.makeImage(cols, rows, this.darkBuf);
      this.imageRect(img, 0, 0, cols, rows, 0, 0, cols * DARK_CELL, rows * DARK_CELL);
    }
  }

  private drawFieldLog(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const mw = Math.min(220, Math.max(150, f.content.rx - f.content.lx - 6));
    const mh = Math.min(230, this.H - s.hud.top - s.hud.bottom - 28);
    const mx = Math.round(f.content.cx - mw / 2);
    const my = Math.round((this.H - mh) / 2);

    this.rect(0, 0, this.W, this.H, INK, 0.65);
    this.rect(mx, my, mw, mh, "#12182b");
    this.strokeRect(mx, my, mw, mh, "#5b8dd6");

    this.textC("WARDEN FIELD LOG", f.content.cx, my + 7, "#fff2a0");
    this.textC(`DAY ${s.day} · ARCHIVES ${s.monumentsCount} · ${s.secrets.size}/5 SECRETS`, f.content.cx, my + 16, "#a8f4e8");
    this.line(mx + 6, my + 24, mx + mw - 6, my + 24, "#2c3658");

    const list = s.getSecretList();
    const maxChars = Math.floor((mw - 18) / 4);
    const rowH = Math.max(22, Math.min(26, Math.floor((mh - 66) / list.length)));
    let y = my + 30;
    for (const sec of list) {
      const mark = sec.unlocked ? "[X]" : "[ ]";
      this.text(`${mark} ${PixelPainter.clip(sec.title, maxChars - 4)}`, mx + 8, y, sec.unlocked ? "#7cc46a" : "#ffffff");
      const lines = rowH >= 24 ? PixelPainter.wrap(sec.clue, maxChars).slice(0, 2) : [PixelPainter.clip(sec.clue, maxChars)];
      lines.forEach((ln, i) => this.text(ln, mx + 8, y + 8 + i * 7, sec.unlocked ? "#5e8f58" : "#8b98bc"));
      y += rowH;
    }

    const doneBram = s.brambles.filter((b) => b.cleared).length;
    this.line(mx + 6, my + mh - 36, mx + mw - 6, my + mh - 36, "#2c3658");
    this.text(`WORKSHOPS: ${s.workshopsCount}/${s.lodges.length} · ARCHIVES: ${s.monumentsCount}`, mx + 8, my + mh - 30, "#c7e4ff");
    this.text(`BRAMBLES CLEARED: ${doneBram}/${s.brambles.length}`, mx + 8, my + mh - 21, "#c45aa8");
    this.textC(s.inputMode === "pointer" ? "CLICK OR PRESS L TO CLOSE" : "TAP TO CLOSE", f.content.cx, my + mh - 10, "#fff2a0");
  }

  private drawTitle(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const top = Math.max(44, s.hud.top + 28);
    this.band(top, 70, 0.58);
    this.textC("COZY VALLEY SETTLEMENT & MYSTERY", cx, top + 6, "#c7e4ff");
    this.textC("BASECAMP", cx, top + 18, "#ff9e44", 3);
    this.textC("BUILD AT YOUR OWN PACE", cx, top + 44, "#a8f4e8");
    this.textC("CLEAR BRAMBLES · BUILD WORKSHOPS & ARCHIVES", cx, top + 54, "#e6eefc");

    const bot = this.H - s.hud.bottom - 70;
    this.band(bot, 46, 0.58);
    this.textC("SOLVE 5 CLOCKWORK SECRETS · USE THE SUNDIAL", cx, bot + 6, "#fff2a0");
    this.textC("WATCH SETTLER ROUTINES · AWAKEN THE CAIRN", cx, bot + 16, "#ffb347");
    if ((s.t >> 5) & 1) {
      const prompt = s.inputMode === "pointer" ? "CLICK OR SPACE TO EXPLORE CAMP" : "TAP TO EXPLORE CAMP";
      this.textC(prompt, cx, bot + 30, "#ffffff");
    }
    this.textC(`BEST ${s.best}`, cx, this.H - s.hud.bottom - 16, "#c7d0e6");
  }
}
