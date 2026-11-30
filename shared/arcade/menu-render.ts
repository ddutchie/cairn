/**
 * ArcadeMenu renderer — draws cartridge cards with live animated thumbnails
 * via PixelPainter. Shared across Canvas2D and Skia.
 */

import { HEARTH_MODEL, WARDEN_LIT_MODEL } from "./basecamp/models";
import { PLAYER_SHIP_MODEL } from "./astro-miner/models";
import { BOARDER_MODEL } from "./powder-run/models";
import { fishPixels } from "./angler/sprites";
import type { FishSpec } from "./angler/sim";
import { LIGHTHOUSE_MODEL, SHARD_MODEL } from "./tideglass/models";
import { BRICKS, PADDLE } from "./breakout/models";
import { CARD_MODELS, TOWER_MODELS } from "./inbox-zero/models";
import type { ArcadeMenu, Cartridge } from "./menu";
import type { PixelHud } from "./pixel/hud";
import { INK, PixelPainter, type AtlasHandle, type PixelBackend } from "./pixel/painter";
import { BIOMES, CHUNK, Terrain } from "./pixel/terrain";
import { SH, buildStonePixels } from "./stacker/sprites";
import { PLAYER_MODEL } from "./task-force/models";
import { BOAT_MODEL } from "./wayfinder/models";

export class ArcadeRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly menu: ArcadeMenu;
  private readonly plane: AtlasHandle<Img>;
  private readonly boat: AtlasHandle<Img>;
  private readonly tower: AtlasHandle<Img>;
  private readonly cardModel: AtlasHandle<Img>;
  private readonly paddle: AtlasHandle<Img>;
  private readonly brickProject: AtlasHandle<Img>;
  private readonly brickNote: AtlasHandle<Img>;
  private readonly brickCard: AtlasHandle<Img>;
  private readonly hearth: AtlasHandle<Img>;
  private readonly warden: AtlasHandle<Img>;
  private readonly light: AtlasHandle<Img>;
  private readonly shard: AtlasHandle<Img>;
  private readonly boarder: AtlasHandle<Img>;
  private readonly stone: Img;
  private readonly fish: [Img, Img];
  private readonly fishW: number;
  private readonly minerShip: AtlasHandle<Img>;
  private readonly terrain: Terrain;

  constructor(backend: PixelBackend<Img, Frame>, menu: ArcadeMenu) {
    super(backend, menu.W, menu.H);
    this.menu = menu;
    this.plane = this.makeAtlas(PLAYER_MODEL);
    this.boat = this.makeAtlas(BOAT_MODEL);
    this.tower = this.makeAtlas(TOWER_MODELS.quick[0]);
    this.cardModel = this.makeAtlas(CARD_MODELS.medium);
    this.paddle = this.makeAtlas(PADDLE);
    this.brickProject = this.makeAtlas(BRICKS.project);
    this.brickNote = this.makeAtlas(BRICKS.note);
    this.brickCard = this.makeAtlas(BRICKS.card);
    this.hearth = this.makeAtlas(HEARTH_MODEL);
    this.warden = this.makeAtlas(WARDEN_LIT_MODEL);
    this.light = this.makeAtlas(LIGHTHOUSE_MODEL);
    this.shard = this.makeAtlas(SHARD_MODEL);
    this.boarder = this.makeAtlas(BOARDER_MODEL);
    const sp = buildStonePixels(34, "project", "WORK", 3);
    this.stone = this.makeImage(sp.w, sp.h, sp.pixels);
    const koi: FishSpec = { id: "menu", kind: "note", title: "", project: "", accent: "#3fb8d8", species: "koi", overdue: false, kg: 1, size: 14, pts: 0, seed: 7 };
    const fr = fishPixels(koi), fl = fishPixels(koi, true);
    this.fish = [this.makeImage(fr.w, fr.h, fr.pixels), this.makeImage(fl.w, fl.h, fl.pixels)];
    this.fishW = fr.w;
    this.minerShip = this.makeAtlas(PLAYER_SHIP_MODEL);
    this.terrain = new Terrain(menu.W, "tropic", 19);
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.menu.resize(width, height, hud);
    this.terrain.resize(width);
    super.resize(width, height);
  }

  private drawThumb(c: Cartridge, rx: number, ry: number): void {
    const rw = 42;
    const rh = c.h - 10;
    const cx = rx + rw / 2;
    const cy = ry + rh / 2;
    const t = this.menu.t;

    this.rect(rx, ry, rw, rh, "#0c1428");
    this.clip(rx, ry, rw, rh, () => {
      switch (c.id) {
        case "office": {
          // A desk with its monitor on, a paper pile, and somebody's chair.
          this.rect(rx, ry, rw, rh, "#80613f");
          for (let y = ry + 6; y < ry + rh; y += 7) this.rect(rx, y, rw, 1, "#6c5034");
          this.rect(rx, ry, rw, 9, "#3a4258");
          this.rect(rx + 5, ry + 2, 9, 5, "#8fd0ff");
          this.rect(cx - 15, cy, 30, 8, "#a87a4c");
          this.rect(cx - 15, cy + 8, 30, 2, "#2ec4b6");
          this.rect(cx - 12, cy - 4, 6, 8, "#f3eedf");
          this.rect(cx - 5, cy - 8, 10, 8, "#252a38");
          this.rect(cx - 4, cy - 7, 8, 6, (t >> 4) % 5 === 0 ? "#6cc8f0" : "#8fe0ff");
          this.rect(cx - 4, cy + 7 + ((t >> 5) & 1), 8, 4, "#c45aa8");
          this.rect(cx - 3, cy + 4 + ((t >> 5) & 1), 6, 4, "#f2d06b");
          this.rect(cx - 5, cy + 11, 10, 5, "#3a3f55");
          break;
        }
        case "task-force": {
          this.rect(rx, ry, rw, rh, BIOMES.tropic.water[0]);
          const iy = ry + ((t * 0.4) % (rh + 12)) - 8;
          this.rect(rx + 9, iy, 14, 9, "#3f8f2e");
          this.rect(rx + 12, iy + 2, 8, 5, "#5cb83a");
          this.shadow(this.plane, cx, cy + 4, 0, 2, 3, 0.35, 0.75);
          this.stack(this.plane, cx, cy + 2, Math.sin(t * 0.05) * 0.2, { k: 0.75 });
          this.px(cx, ry + ((t * 1.4) % rh), "#fff2a0");
          break;
        }
        case "wayfinder": {
          this.rect(rx, ry, rw, rh, BIOMES.tropic.water[1]);
          this.rect(rx + rw - 13, ry + 6, 8, 8, "#c9a56a");
          this.rect(rx + rw - 11, ry + 8, 4, 4, "#5cb83a");
          this.shadow(this.boat, cx - 5, cy + 5, -0.5, 2, 3, 0.35, 0.9);
          this.stack(this.boat, cx - 5, cy + 3, -0.5 + Math.sin(t * 0.06) * 0.15, { k: 0.9 });
          break;
        }
        case "inbox-zero": {
          this.rect(rx, ry, rw, rh, "#151b2e");
          this.rect(rx + 4, cy - 3, rw - 8, 6, "#2a3350");
          const cardX = rx + 4 + ((t * 0.5) % (rw - 10));
          this.stack(this.cardModel, cardX, cy, Math.PI / 2, { k: 0.7 });
          this.stack(this.tower, cx + 4, cy - 9, Math.sin(t * 0.06) * 0.5, { k: 0.8 });
          break;
        }
        case "stacker": {
          this.rect(rx, ry, rw, rh, "#264778");
          const sy = ry + rh - 8;
          this.rect(rx, sy + 4, rw, 5, "#4d8a42");
          this.imageRect(this.stone, 0, 0, 34, SH, Math.round(cx - 17), sy - 7, 34, SH);
          const swing = Math.round(Math.sin(t * 0.08) * 5);
          this.imageRect(this.stone, 0, 0, 26, SH, Math.round(cx - 13 + swing), sy - 18, 26, SH);
          break;
        }
        case "breakout": {
          this.rect(rx, ry, rw, rh, "#101628");
          this.stack(this.brickProject, rx + 10, ry + 6, 0, { k: 0.55 });
          this.stack(this.brickNote, rx + 21, ry + 6, 0, { k: 0.55 });
          this.stack(this.brickCard, rx + 32, ry + 6, 0, { k: 0.55 });
          this.stack(this.paddle, cx + Math.sin(t * 0.06) * 6, ry + rh - 5, 0, { k: 0.65 });
          this.px(cx + Math.sin(t * 0.11) * 9, cy + 2 + Math.cos(t * 0.13) * 4, "#fff2a0", 2);
          break;
        }
        case "basecamp": {
          this.rect(rx, ry, rw, rh, "#1b3326");
          this.circle(cx - 5, cy + 2, 12, "#ffb347", 0.22);
          this.stack(this.hearth, cx - 5, cy + 4, 0, { k: 0.85 });
          this.stack(this.warden, cx + 10, cy + 4, -0.4 + Math.sin(t * 0.05) * 0.18, { k: 0.72 });
          this.px(rx + 8, ry + 7 + Math.sin(t * 0.12) * 3, "#fff2a0", 2, 0.85);
          this.px(rx + rw - 7, ry + 9 + Math.cos(t * 0.1) * 3, "#a8f4e8", 2, 0.8);
          break;
        }
        case "tideglass": {
          this.rect(rx, ry, rw, rh, "#1d2b4d");
          this.circle(cx - 4, cy + 3, 11, "#ffe9a8", 0.2 + 0.08 * Math.sin(t * 0.1));
          this.stack(this.light, cx - 4, cy + 5, 0, { k: 0.62 });
          this.stack(this.shard, cx + 11, cy + 3 + Math.sin(t * 0.12) * 2, 0, { k: 0.8 });
          this.px(rx + 7, ry + 6 + Math.sin(t * 0.14) * 2, "#8fb8ff", 2, 0.9);
          break;
        }
        case "powder-run": {
          this.rect(rx, ry, rw, rh, "#2e6fb8");
          this.rect(rx, cy, rw, rh / 2 + 2, "#dce8f8");
          this.rect(rx + 4, cy + 2, rw - 8, rh / 2, "#b8d0ec");
          this.stack(this.boarder, cx + Math.sin(t * 0.08) * 7, cy + 3, Math.sin(t * 0.08) * 0.4, { k: 0.9 });
          this.px(rx + 8, ry + 6, "#fff2a0", 2);
          break;
        }
        case "angler": {
          this.rect(rx, ry, rw, rh, "#2479a8");
          this.rect(rx, ry + rh - 5, rw, 5, "#d8c08a");
          for (let i = 0; i < 5; i++) this.rect(rx + 6 + Math.round(Math.sin(t * 0.04 + i * 0.5) * i * 0.4), ry + rh - 6 - i * 3, 2, 3, "#3f9a4a");
          const sw = Math.sin(t * 0.03);
          this.image(this.fish[Math.cos(t * 0.03) > 0 ? 0 : 1], Math.round(cx + sw * 8 - this.fishW / 2), Math.round(cy - 4), 1);
          this.circle(rx + rw - 8, ry + rh - 10 - ((t * 0.4) % (rh - 10)), 1, "#d8f4ff", 0.8, true);
          break;
        }
        case "little-fire": {
          // Dark forest night sky, pine silhouettes, tent, warm campfire & teal magic sparks.
          this.rect(rx, ry, rw, rh, "#121b24");
          this.rect(rx, cy + 4, rw, rh / 2, "#1c3322");
          for (const px of [rx + 6, rx + 14, rx + rw - 10]) {
            this.rect(px, cy - 8, 2, 12, "#284d2a");
            this.rect(px - 2, cy - 5, 6, 4, "#284d2a");
            this.rect(px - 3, cy - 1, 8, 5, "#1f3d21");
          }
          this.circle(cx + 3, cy + 5, 11, "#ffb347", 0.25 + 0.08 * Math.sin(t * 0.14));
          this.rect(rx + 6, cy + 1, 9, 8, "#d49b4b");
          this.rect(rx + 9, cy + 4, 3, 5, "#4a3018");
          this.stack(this.hearth, cx + 3, cy + 7, 0, { k: 0.75 });
          this.px(cx + 9 + Math.sin(t * 0.15) * 4, cy + 2, "#2ee6c8", 2, 0.9);
          this.px(cx - 2, cy - 2 + Math.cos(t * 0.12) * 3, "#a8fff0", 2, 0.85);
          break;
        }
        case "astro-miner": {
          // Deep starry belt, distant ringed planet, crystal asteroid, and laser-mining skiff.
          this.rect(rx, ry, rw, rh, "#090f22");
          this.px(rx + 6, ry + 5, "#9ec4ff");
          this.px(rx + 18, ry + 9, "#ffffff");
          this.px(rx + 35, ry + 6, "#ffe08a");
          this.circle(rx + rw - 10, ry + 8, 6, "#3a7bd5", 0.9);
          this.line(rx + rw - 17, ry + 10, rx + rw - 3, ry + 6, "#9ed8ff", 0.85);
          this.circle(rx + rw - 11, cy + 6, 5, "#596580", 0.95);
          this.px(rx + rw - 12, cy + 2, "#c66bff", 3);
          this.px(rx + rw - 8, cy + 4, "#42f0ff", 2);
          const sy = cy + 2 + Math.sin(t * 0.08) * 2;
          this.line(rx + 17, sy + 1, rx + rw - 12, cy + 4, "#42f0ff", 0.9);
          this.stack(this.minerShip, rx + 13, sy, Math.PI / 2, { k: 0.72 });
          break;
        }
      }
    });
    this.strokeRect(rx, ry, rw, rh, "#2c3658");
  }

  draw(): Frame {
    const m = this.menu;
    const t = m.t;
    const cx = Math.round((m.hud.left + m.W - m.hud.right) / 2);

    this.clear(BIOMES.tropic.water[0]);
    const camR = t * 0.18;
    this.terrain.pump(Math.floor(camR) + m.H + CHUNK, 3);
    this.drawTerrain(this.terrain, 1, camR, 0, ((t >> 5) & 1) as 0 | 1);
    this.rect(0, 0, m.W, m.H, INK, 0.66);

    this.band(m.titleY - 4, 32, 0.55);
    this.textC("CAIRN ARCADE", cx, m.titleY, "#fff2a0", 2);
    this.textC("YOUR WORKSPACE, PLAYABLE", cx, m.titleY + 18, "#8b98bc");

    m.cards.forEach((c, i) => {
      const sel = i === m.selected || i === m.chosen;
      const blinkHide = i === m.chosen && (m.blink & 2) !== 0;
      this.bevelPanel(c, {
        bg: blinkHide ? "#1d2848" : sel ? "#17223a" : "#12182b",
        border: sel ? c.accent : "#273356",
        accentBar: sel ? c.accent : undefined,
        cut: 2,
      });
      this.drawThumb(c, c.x + 5, c.y + 5);

      const tx = c.x + 52;
      const maxChars = Math.max(8, Math.floor((c.w - 56) / 4));
      this.text(PixelPainter.clip(c.title, maxChars), tx, c.y + 7, sel ? c.accent : "#ffffff");
      this.text(PixelPainter.clip(c.blurb, maxChars), tx, c.y + 17, "#99a6c4");
      if (c.best > 0 && c.h >= 34) {
        this.text(`BEST ${c.best}`, tx, c.y + Math.min(c.h - 10, 29), "#fff2a0", 1, null);
      }
    });

    if (m.pageCount > 1) {
      const pr = m.prevRect();
      const nr = m.nextRect();
      this.bevelButton(pr, "<", { shape: "pill", bg: "#294778", accent: "#72aef8", fg: "#fff2a0", depth: 2 });
      this.bevelButton(nr, ">", { shape: "pill", bg: "#294778", accent: "#72aef8", fg: "#fff2a0", depth: 2 });
      this.textC(`PAGE ${m.page + 1}/${m.pageCount}`, cx, m.pageY + 4, "#c7e4ff");
    }

    const footerY = m.H - Math.max(10, m.hud.bottom + 6);
    const hint = m.inputMode === "pointer" ? "ARROWS + ENTER   OR CLICK A GAME" : "TAP A CARTRIDGE TO PLAY";
    this.textC(hint, cx, footerY, "#8b98bc");
    return this.snapshot();
  }
}
