/**
 * Full panels over the world: shared panel chrome, title and game over,
 * plus re-exports of the map and character sheet panels.
 */
import { ADVANCE, textWidth } from "../../../pixel/font";
import { hudFrame, type PixelHud } from "../../../pixel/hud";
import { INK, PixelPainter } from "../../../pixel/painter";
import { HERO_SPECS, type HeroClass } from "../../models";
import type { LittleFireSim } from "../../sim";
import type { FrameCtx } from "../frame";
import { drawMasteryCrown } from "./gear-icons";

export { drawMap } from "./map-panel";
export { drawCharacterSheet } from "./sheet-panel";

export type PanelsFrame = Pick<FrameCtx,
  | "H" | "W" | "band" | "bevelButton" | "bevelPanel" | "caveMapCache" | "circle" | "clip" | "fb" | "line" | "pill" | "px" | "rect" | "sim"
  | "strokeRect" | "text" | "textC" | "tickerText" | "hudImage">;

/** Compact bevelled readout chip shared by the Hero and Map panels. */
export function drawStatChip(
  f: PanelsFrame,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  color: string,
  border = "#2a3346",
): void {
  f.bevelPanel({ x, y, w, h }, { bg: "#182136", border, shadow: false });
  const ty = Math.round(y + (h - 5) / 2);
  const valW = textWidth(value);
  const maxLabel = Math.max(1, Math.floor((w - 12 - valW) / ADVANCE));
  f.text(PixelPainter.clip(label, maxLabel), x + 5, ty, "#8b98bc");
  f.text(value, x + w - 5 - valW, ty, color);
}


/** The shared frame stays in place with a live window for hero, gear, or a known surface camp. */
export function drawCharacterFrame(
  f: PanelsFrame,
  layout: ReturnType<LittleFireSim["sheetLayout"]>,
  accent: string,
  showPortrait?: boolean,
): void {
  const { x, y, w, h } = layout.panel;
  const s = f.sim;
  const win = s.showSheet && s.sheetTab === "camp" ? s.campLayout().opening : layout.opening;
  const bg = s.cave ? "#131a29" : "#11192c";
  const portrait = showPortrait ?? (
    win.h >= 12 && (
      s.sheetTab === "hero" || s.sheetTab === "equipment" ||
      (s.sheetTab === "camp" && !s.cave && s.selectedCamp.known)
    )
  );
  if (layout.full) {
    if (!portrait) { f.rect(0, 0, f.W, f.H, bg); return; }
    f.rect(0, 0, f.W, win.y, bg);
    f.rect(0, win.y + win.h, f.W, f.H - win.y - win.h, bg);
    f.rect(win.x + win.w, win.y, f.W - win.x - win.w, win.h, bg);
    // A line where the view meets the panel; the other sides are the screen's own.
    if (win.y > 0) f.rect(0, win.y - 1, win.w, 1, accent);
    if (win.y + win.h < f.H) f.rect(0, win.y + win.h, win.w, 1, accent);
    if (win.w < f.W) f.rect(win.x + win.w, win.y, 1, win.h, accent);
    return;
  }
  if (portrait) {
    f.rect(0, 0, f.W, win.y, "#000000");
    f.rect(0, win.y + win.h, f.W, f.H - win.y - win.h, "#000000");
    f.rect(0, win.y, win.x, win.h, "#000000");
    f.rect(win.x + win.w, win.y, f.W - win.x - win.w, win.h, "#000000");
  } else {
    f.rect(0, 0, f.W, f.H, "#000000");
  }

  f.rect(x + w, y + 3, 2, h, INK, 0.45);
  f.rect(x + 2, y + h, w - 2, 3, INK, 0.45);
  if (portrait) {
    f.rect(x, y, w, win.y - y, bg, 0.96);
    f.rect(x, win.y + win.h, w, y + h - win.y - win.h, bg, 0.96);
    f.rect(x, win.y, win.x - x, win.h, bg, 0.96);
    f.rect(win.x + win.w, win.y, x + w - win.x - win.w, win.h, bg, 0.96);
    // A soft shade along the window's inner edge sets the portrait into the panel.
    for (let i = 0; i < Math.min(6, Math.floor((win.h - 2) / 2)); i++) {
      const a = 0.5 * (1 - i / 6);
      f.rect(win.x + i, win.y + i, win.w - i * 2, 1, INK, a);
      f.rect(win.x + i, win.y + win.h - 1 - i, win.w - i * 2, 1, INK, a);
      f.rect(win.x + i, win.y + i + 1, 1, win.h - i * 2 - 2, INK, a);
      f.rect(win.x + win.w - 1 - i, win.y + i + 1, 1, win.h - i * 2 - 2, INK, a);
    }
    f.strokeRect(win.x - 1, win.y - 1, win.w + 2, win.h + 2, "#36445e");
  } else {
    f.rect(x, y, w, h, bg, 0.96);
  }
  f.strokeRect(x, y, w, h, accent);
  f.rect(x + 1, y + 1, w - 2, 2, accent);
}


/** A class's emblem in a disc of its cloak colour: the bow, the staff, the axe, or the keeper's sun. */
export function drawClassEmblem(f: PanelsFrame, cls: HeroClass, ix: number, iy: number): void {
  const spec = HERO_SPECS[cls];
  f.circle(ix, iy, 9, spec.cloak, 0.7);
  if (cls === "range") {
    f.line(ix - 3, iy - 6, ix + 3, iy, spec.accent);
    f.line(ix + 3, iy, ix - 3, iy + 6, spec.accent);
    f.line(ix - 5, iy, ix + 5, iy, "#fff2a0");
  } else if (cls === "magic") {
    f.line(ix - 4, iy + 5, ix + 3, iy - 4, "#d9b078");
    f.rect(ix + 1, iy - 6, 4, 4, "#2ee6c8");
    f.px(ix - 4, iy - 3, "#2ee6c8", 2);
    f.px(ix + 5, iy + 2, "#a8fff0", 2);
  } else if (cls === "keeper") {
    // Radiant golden sunburst & lightning bolt emblem.
    f.circle(ix, iy, 5, "#ffe066", 0.9);
    f.line(ix + 1, iy - 6, ix - 2, iy, "#ffffff");
    f.line(ix - 2, iy, ix + 2, iy, "#ffffff");
    f.line(ix + 2, iy, ix - 1, iy + 6, "#ffffff");
  } else {
    f.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
    f.rect(ix, iy - 5, 5, 4, spec.accent);
  }
}


/** Rows over which an edge's shade thins out. */
const SHADE_FADE = 28;

/** Darkens the scene from the screen's top or bottom edge for `solid` rows, then thins out in steps, so text on it needs no box. */
export function edgeShade(f: Pick<PanelsFrame, "W" | "H" | "rect">, side: "top" | "bottom", solid: number, alpha = 0.7): void {
  const strip = (from: number, h: number, a: number) => f.rect(0, side === "top" ? from : f.H - from - h, f.W, h, INK, a);
  strip(0, solid, alpha);
  for (let i = 0; i < SHADE_FADE; i += 2) strip(solid + i, 2, alpha * (1 - (i + 1) / SHADE_FADE) ** 1.5);
}

/** The game's logo at the top of the title and the demo, in the same place on both, with centred lines under it. */
export function drawLogoHeader(f: PanelsFrame, hud: PixelHud, lines: [text: string, color: string][], scale = 1): void {
  const { content, top: row } = hudFrame(hud, f.W, f.H), cx = content.cx;
  const top = Math.max(row.y + 8, 12);
  const logoH = Math.min(42, Math.round(Math.max(80, content.rx - content.lx - 24) / LOGO_ASPECT));
  const logoW = Math.round(logoH * LOGO_ASPECT);
  const textY = top + logoH + 6;
  edgeShade(f, "top", textY + lines.length * 9 * scale);
  if (!f.hudImage("steam-logo", Math.round(cx - logoW / 2), top, logoW, logoH)) {
    f.textC("A LITTLE FIRE", cx, top + Math.round((logoH - 10) / 2), "#ffb347", 2);
  }
  lines.forEach(([text, color], i) => f.textC(text, cx, textY + i * 9 * scale, color, scale));
}
const LOGO_ASPECT = 1012 / 320;

export function drawTitle(f: PanelsFrame): void {
  const s = f.sim;
  const cx = hudFrame(s.hud, f.W, f.H).content.cx;
  drawLogoHeader(f, s.hud, [
    ["CHOP BY DAY · DEFEND THE FLAME BY NIGHT", "#fff2a0"],
    ["KEEP CAMP STACKS LIT · SEEK RIM EVENTS BY DAY", "#a8e05f"],
  ]);

  const cards = s.classCardRects();
  const saved = s.savedRun;
  const vt = s.valhallaToggleRect();
  for (const c of cards) {
    const spec = HERO_SPECS[c.id];
    const sel = s.heroClass === c.id;
    const mastered = s.masteredClasses.has(c.id);
    f.bevelPanel(c, {
      bg: sel ? "#1b2838" : "#111829",
      border: sel ? spec.accent : mastered ? "#c99a3b" : "#3a465e",
      accentBar: sel ? spec.accent : undefined,
    });

    // The class's name, its emblem and what it is good at: the card says each once.
    const classCenter = c.x + c.w / 2;
    f.textC(spec.name, classCenter, c.y + 6, sel ? spec.accent : "#ffffff");
    drawClassEmblem(f, c.id, classCenter, c.y + 22);
    if (mastered) drawMasteryCrown(f, classCenter, c.y + 1);

    const stat = c.id === "range" ? "LONG RANGE" : c.id === "magic" ? "AOE MAGIC" : c.id === "keeper" ? "SKY BOLTS" : "FAST CHOP";
    f.textC(stat, classCenter, c.y + 35, sel ? spec.accent : "#8b98bc");
  }

  const sb = s.startButtonRect();
  const pointer = s.inputMode === "pointer";
  const pad = s.controllerConnected;
  const remote = s.controllerMode === "remote";
  const newRunFocused = s.titleFocus === "new-run";
  const startLabel = s.confirmNewRun ? "SURE?"
    : saved ? "NEW RUN" : (pointer || pad) ? "SPARK THE FIRE" : "TAP TO SPARK THE FIRE";
  if (newRunFocused) f.strokeRect(sb.x - 2, sb.y - 2, sb.w + 4, sb.h + 4, "#fff2a0");
  f.bevelButton(sb, startLabel, {
    shape: "chamfer",
    bg: s.confirmNewRun ? "#84263e" : saved ? "#3a2a22" : "#8c4418",
    accent: s.confirmNewRun ? "#ff5e8a" : newRunFocused ? "#fff2a0" : "#ffb347",
    fg: "#fff2a0",
    keyBadge: newRunFocused
      ? (remote ? "OK" : pad ? "A" : pointer ? "ENT" : null)
      : remote ? (saved ? null : "OK") : pad ? (saved ? "X" : "A") : pointer && !saved ? "SPC" : null,
    // With a saved run waiting, CONTINUE is the button that pulses.
    pulse: (!saved || newRunFocused) && ((s.t >> 4) & 1) === 1,
    depth: 3,
  });

  const cb = s.continueButtonRect();
  if (saved && cb) {
    // The class too, when it fits beside the key badge.
    // Pressed once, the run stands behind the title: the button now plays it.
    const verb = s.previewingSave ? "PLAY" : "CONTINUE";
    const full = `${verb} · DAY ${saved.day} · ${HERO_SPECS[saved.heroClass].name}`;
    const label = textWidth(full) + (pointer || pad ? 22 : 0) <= cb.w - 10 ? full : `${verb} · DAY ${saved.day}`;
    f.bevelButton(cb, label, {
      shape: "chamfer",
      bg: "#8c4418",
      accent: "#ffb347",
      fg: "#fff2a0",
      keyBadge: s.titleFocus === "class" ? (remote ? "OK" : pad ? "A" : pointer ? "ENT" : null) : null,
      pulse: s.titleFocus === "class" && ((s.t >> 4) & 1) === 1,
      depth: 3,
    });
  }

  const felag = s.felagButtonRect();
  if (felag) {
    const focused = s.titleFocus === "felag";
    if (focused) f.strokeRect(felag.x - 2, felag.y - 2, felag.w + 4, felag.h + 4, "#fff2a0");
    const full = "FELAG · PLAY TOGETHER";
    f.bevelButton(felag, textWidth(full) + (focused ? 22 : 0) <= felag.w - 4 ? full : "FELAG", {
      shape: "chamfer", bg: "#24425e", accent: focused ? "#fff2a0" : "#8fd0ff", fg: "#e8f4ff",
      keyBadge: focused ? (remote ? "OK" : pad ? "A" : pointer ? "ENT" : null) : null, depth: 3,
    });
  }

  // Top-right Graphics Settings pill (hidden on embedded iOS Expo builds which expose JS-side settings).
  if (!s.hideGraphicsMenu) {
    const gfxRect = s.settingsButtonRect();
    const gfxFocused = s.titleFocus === "gfx";
    const gfxLabel = remote ? "PLAY · GFX" : pad ? "MENU · GFX" : pointer ? "G · GFX" : "GFX";
    if (gfxFocused) f.strokeRect(gfxRect.x - 2, gfxRect.y - 2, gfxRect.w + 4, gfxRect.h + 4, "#fff2a0");
    f.pill(gfxRect, gfxLabel, {
      active: gfxFocused,
      border: gfxFocused ? "#fff2a0" : "#7d8fb3",
      fg: gfxFocused ? "#fff2a0" : "#c7e4ff",
    });
  }

  // One line above the cards: the start-over warning, an old save's notice, or Best + Valhalla.
  const noteY = cards[0].y - 19;
  if (saved && s.confirmNewRun) {
    const msg = `YOUR DAY ${saved.day} RUN WILL BE LOST`;
    const mw = textWidth(msg) + 12;
    f.pill({ x: Math.round(cx - mw / 2), y: noteY, w: mw, h: 14 }, msg, {
      bg: "#2a121b", border: "#ff5e8a", fg: "#ff5e8a",
    });
  } else if (s.saveNotice) {
    const mw = textWidth(s.saveNotice) + 12;
    f.pill({ x: Math.round(cx - mw / 2), y: noteY, w: mw, h: 14 }, s.saveNotice, {
      bg: "#1b1824", border: "#7a5248", fg: "#ffab82",
    });
  } else {
    if (vt) {
      // Valhalla reached once: the toggle sits right, the best score left.
      if (s.best > 0) {
        const bestLabel = `BEST ${s.best}`;
        const bw = textWidth(bestLabel) + 12;
        f.pill({ x: cards[0].x, y: vt.y, w: bw, h: vt.h }, bestLabel, {
          bg: "#111829", border: "#3a465e", fg: "#c7d4e6",
        });
      }
      const valFocused = s.titleFocus === "valhalla";
      if (valFocused) f.strokeRect(vt.x - 2, vt.y - 2, vt.w + 4, vt.h + 4, "#fff2a0");
      // Red: Valhalla is the harder game.
      f.pill(vt, s.valhallaMode ? "VALHALLA · ON" : "VALHALLA · OFF", {
        active: s.valhallaMode, activeBg: "#a3243c", activeFg: "#ffe0e6", bg: "#3a1a22",
        border: valFocused ? "#fff2a0" : s.valhallaMode ? "#ff5e8a" : "#7a3a48",
      });
    } else if (s.best > 0) {
      const bestLabel = `BEST ${s.best}`;
      const bw = textWidth(bestLabel) + 12;
      f.pill({ x: Math.round(cx - bw / 2), y: noteY, w: bw, h: 14 }, bestLabel, {
        bg: "#111829", border: "#3a465e", fg: "#c7d4e6",
      });
    }
  }
}

export function drawGameOver(f: PanelsFrame): void {
  const s = f.sim;
  const frameRect = hudFrame(s.hud, f.W, f.H);
  const w = Math.min(168, frameRect.content.rx - frameRect.content.lx - 12);
  const h = 80;
  const x = Math.round(frameRect.content.cx - w / 2);
  // Bottom-docked so the death spot stays visible: panel hugs the bottom HUD.
  const y = Math.round(frameRect.bottom.y - h - 14);

  f.bevelPanel({ x, y, w, h }, { bg: "#121829", border: "#ff4d6d", accentBar: "#ff4d6d", cut: 2 });

  f.textC("THE FIRE FADED", frameRect.content.cx, y + 6, "#ff4d6d");
  f.tickerText(x + 8, y + 15, w - 16, s.bannerText, "#ffb347", s.t, { center: true, calm: s.calm, loop: true });
  f.textC(`NIGHTS: ${s.nightsSurvived} · TREES: ${s.treesChopped} · TRADES: ${s.tradesMade}`, frameRect.content.cx, y + 24, "#c7e4ff");
  f.textC(`FOES: ${s.foesSlain} · TASKS: ${s.cleared.length} · RIM: ${s.edgeEventsClaimed}`, frameRect.content.cx, y + 33, "#8dff9a");
  f.textC(`SCORE ${s.score} · BEST ${s.best}`, frameRect.content.cx, y + 42, "#fff2a0");

  f.bevelButton(
    s.retryButtonRect(),
    (s.inputMode === "pointer" || s.controllerConnected) ? "RETRY" : "TAP TO RETRY",
    { shape: "chamfer", bg: "#84263e", accent: "#ff5e8a", fg: "#ffffff", keyBadge: s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "A" : s.inputMode === "pointer" ? "SPC" : null, pulse: ((s.t >> 4) & 1) === 1, depth: 3 },
  );
}
