/**
 * The overlay map (Tab, or the MAP button): a see-through line map drawn over
 * the world while play goes on, centred on the hero and turned and tilted like
 * the camera, so a road that leads up the map leads up the screen. Two zooms
 * (`OVERLAY_ZOOMS`); every line has a dark outline so it reads over snow and
 * day. The hero is an arrow pointing where they face, and what matters but
 * lies off the map (the fire, the village, an open cave, Bram, found camps)
 * sits as an arrow on the map's edge with its distance. Only explored ground
 * is drawn (`fog.ts`), and foes only within sight or the fire's light.
 */
import { WORLD_R } from "../../sim";
import { HERO_SPECS } from "../../models";
import { FOG_SIGHT } from "../../fog";
import type { FrameCtx } from "../frame";

export type MapOverlayFrame = Pick<FrameCtx, "H" | "W" | "cam" | "circle" | "line" | "px" | "rect" | "sim" | "textC" | "toScreen2D">;

/** How much the overlay shrinks the world against the 3D view, near then far. */
export const OVERLAY_ZOOMS = [0.22, 0.11] as const;
/** The overlay's first zoom (kept for callers that only know one). */
export const OVERLAY_SCALE = OVERLAY_ZOOMS[0];
/** Edge pointers and clipping keep this far in from the screen's edge (pixels). */
const EDGE_INSET = 14;
/** World units to a metre, for the pointers' distances. */
const UNITS_PER_M = 10;
const INK = "#05070d";

export function drawMapOverlay(f: MapOverlayFrame): void {
  const s = f.sim;
  const h = s.hero;
  const zoom = OVERLAY_ZOOMS[Math.min(OVERLAY_ZOOMS.length - 1, s.mapZoom ?? 0)];
  // The camera's ground axes at the hero: one world unit east and north, on screen.
  const step = 24;
  const o = f.toScreen2D(f.cam, h.x, h.y, h.z);
  const ex = f.toScreen2D(f.cam, h.x + step, h.y, h.z);
  const ny = f.toScreen2D(f.cam, h.x, h.y + step, h.z);
  if (!o || !ex || !ny) return;
  const k = zoom / step;
  const ax = (ex.x - o.x) * k, ay = (ex.y - o.y) * k;
  const bx = (ny.x - o.x) * k, by = (ny.y - o.y) * k;
  const cx = Math.round(o.x), cy = Math.round(o.y);
  const toScreen = (wx: number, wy: number): [number, number] => {
    const dx = wx - h.x, dy = wy - h.y;
    return [cx + dx * ax + dy * bx, cy + dx * ay + dy * by];
  };
  const at = (wx: number, wy: number): [number, number] => {
    const [x, y] = toScreen(wx, wy);
    return [Math.round(x), Math.round(y)];
  };
  // The box the map draws in; anything outside it is off the map.
  const L = EDGE_INSET, T = EDGE_INSET + 30, R = f.W - EDGE_INSET, B = f.H - EDGE_INSET - 30;
  const inBox = (x: number, y: number) => x >= L && x <= R && y >= T && y <= B;
  // World reach: the box's far corner, in world units.
  const unit = Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)) || zoom;
  const reach = Math.hypot(Math.max(cx - L, R - cx), Math.max(cy - T, B - cy)) / unit;
  const fog = s.fog;
  const near = (wx: number, wy: number) => (wx - h.x) ** 2 + (wy - h.y) ** 2 <= reach * reach && fog.known(wx, wy);

  /** A line with a dark outline under it; `thick` draws the colour two pixels wide. */
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, alpha: number, thick = false) => {
    const [p0x, p0y] = at(x0, y0), [p1x, p1y] = at(x1, y1);
    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) f.line(p0x + ox, p0y + oy, p1x + ox, p1y + oy, INK, 0.55 * alpha);
    if (thick) for (const [ox, oy] of [[1, 0], [0, 1]]) f.line(p0x + ox, p0y + oy, p1x + ox, p1y + oy, INK, 0.55 * alpha);
    f.line(p0x, p0y, p1x, p1y, color, alpha);
    if (thick) f.line(p0x + 1, p0y, p1x + 1, p1y, color, alpha);
  };
  /** A long line cut into pieces, each drawn only where its middle has been explored. */
  const fogLine = (x0: number, y0: number, x1: number, y1: number, color: string, alpha: number, thick = false) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 20));
    for (let i = 0; i < n; i++) {
      const ax0 = x0 + (x1 - x0) * i / n, ay0 = y0 + (y1 - y0) * i / n;
      const ax1 = x0 + (x1 - x0) * (i + 1) / n, ay1 = y0 + (y1 - y0) * (i + 1) / n;
      if (near((ax0 + ax1) / 2, (ay0 + ay1) / 2)) line(ax0, ay0, ax1, ay1, color, alpha, thick);
    }
  };
  /** A square marker with a dark rim. */
  const mark = (px: number, py: number, size: number, color: string, alpha = 0.9) => {
    const hlf = Math.floor(size / 2);
    f.rect(px - hlf - 1, py - hlf - 1, size + 2, size + 2, INK, 0.7 * alpha);
    f.rect(px - hlf, py - hlf, size, size, color, alpha);
  };
  const dot = (px: number, py: number, r: number, color: string, alpha = 0.95) => {
    f.circle(px, py, r + 1, INK, 0.7 * alpha);
    f.circle(px, py, r, color, alpha);
  };
  /** A filled arrowhead at (px, py) pointing along (ux, uy), a unit vector on screen. */
  const arrow = (px: number, py: number, ux: number, uy: number, len: number, wide: number, color: string, alpha = 0.95) => {
    const tipX = px + ux * len, tipY = py + uy * len;
    const backX = px - ux * len * 0.6, backY = py - uy * len * 0.6;
    const nx = -uy * wide, ny2 = ux * wide;
    const fill = (c: string, a: number, grow: number) => {
      const n = Math.ceil(wide * 2 + grow * 2) + 2;
      for (let i = 0; i <= n; i++) {
        const t = i / n * 2 - 1;
        f.line(Math.round(tipX + ux * grow), Math.round(tipY + uy * grow),
          Math.round(backX + nx * t * (1 + grow / wide) - ux * grow), Math.round(backY + ny2 * t * (1 + grow / wide) - uy * grow), c, a);
      }
    };
    fill(INK, 0.75 * alpha, 1);
    fill(color, alpha, 0);
  };

  // A veil so the lines read over a bright day.
  f.rect(0, 0, f.W, f.H, INK, 0.22);

  // The shroud: unexplored ground inside the box, in 3px blocks, each row's
  // unbroken runs drawn as one rect. Found by turning screen points back into
  // the world through the inverse of the camera's ground axes.
  const det = ax * by - bx * ay;
  if (Math.abs(det) > 1e-9) {
    const BLK = 3;
    for (let y = T; y < B; y += BLK) {
      let run = -1;
      for (let x = L; x <= R; x += BLK) {
        let hidden = false;
        if (x < R) {
          const sx = x + BLK / 2 - cx, sy = y + BLK / 2 - cy;
          const wx = h.x + (sx * by - sy * bx) / det, wy = h.y + (ax * sy - ay * sx) / det;
          hidden = Math.abs(wx) <= WORLD_R && Math.abs(wy) <= WORLD_R && !fog.known(wx, wy);
        }
        if (hidden && run < 0) run = x;
        if (!hidden && run >= 0) { f.rect(run, y, x - run, BLK, INK, 0.62); run = -1; }
      }
      // (R - L) need not be a multiple of BLK: close a run that reaches the edge.
      if (run >= 0) f.rect(run, y, R - run, BLK, INK, 0.62);
    }
  }

  // The world's edge.
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < 4; i++) {
    const c = corners[i], d = corners[(i + 1) % 4];
    fogLine(c[0] * WORLD_R, c[1] * WORLD_R, d[0] * WORLD_R, d[1] * WORLD_R, "#b49a6a", 0.6);
  }

  // The forest: a soft green wash, not dots to count.
  const blob = Math.max(2, Math.round(30 * zoom));
  for (const tr of s.trees) {
    if (tr.respawnTimer > 0 || !near(tr.x, tr.y)) continue;
    const [tx, ty] = at(tr.x, tr.y);
    f.rect(tx - (blob >> 1), ty - (blob >> 1), blob, blob, "#3f8a4a", 0.14);
  }

  // Roads and the river.
  for (const [rx0, ry0, rx1, ry1] of s.roads) fogLine(rx0, ry0, rx1, ry1, "#e8c48a", 0.75, true);
  for (let wx = Math.max(-WORLD_R, h.x - reach); wx < Math.min(WORLD_R, h.x + reach); wx += 20) {
    const nx = wx + 20;
    if (!near(wx + 10, s.riverCenterY(wx + 10))) continue;
    line(wx, s.riverCenterY(wx), nx, s.riverCenterY(nx), "#6fc3e0", 0.85, true);
  }
  for (const b of s.bridges) {
    if (!near(b.x, b.y)) continue;
    const [px, py] = at(b.x, b.y);
    mark(px, py, 4, "#e0a865");
  }

  // The village: a square per cottage, dark once burned.
  const v = s.village;
  if (v && near(v.x, v.y)) {
    for (const c of v.cottages) {
      const [px, py] = at(c.x, c.y);
      mark(px, py, 4, v.burned ? "#8a6a5a" : "#f0dcaa", 0.85);
    }
  }

  // Camps, cave mouths, torches.
  for (const n of s.npcs) {
    if (!near(n.fireX, n.fireY)) continue;
    const [px, py] = at(n.fireX, n.fireY);
    dot(px, py, 2.5, n.accent);
  }
  const openCave = s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave ? s.caveEntrance : null;
  for (const c of s.caveEntrances) {
    if (!near(c.x, c.y)) continue;
    const [px, py] = at(c.x, c.y);
    const isOpen = !!openCave && (c === openCave || Math.hypot(c.x - openCave.x, c.y - openCave.y) < 1);
    mark(px, py, 5, isOpen ? "#a8eaff" : "#8890a8");
  }
  const { root, rootOpen, rootCalls, revealing } = s.realmSystem;
  if (root && rootOpen && !revealing && (root.x - h.x) ** 2 + (root.y - h.y) ** 2 <= reach * reach) {
    const [px, py] = at(root.x, root.y);
    mark(px, py, 6, rootCalls ? "#c8b4ff" : "#7d7396");
  }
  for (const tc of s.torches) {
    if (!near(tc.x, tc.y)) continue;
    const [px, py] = at(tc.x, tc.y);
    f.px(px, py, "#ffb347", 2, 0.9);
  }

  // The fire and its light.
  const [fx, fy] = at(s.fire.x, s.fire.y);
  if (s.fire.lit) {
    const [rx, ry] = at(s.fire.x + s.fireLightRadius, s.fire.y);
    f.circle(fx, fy, Math.max(3, Math.hypot(rx - fx, ry - fy)), "#ffb347", 0.45, true);
  }
  dot(fx, fy, 3, s.fire.lit ? "#ffcf6a" : "#8b98bc");

  // Foes: bosses always, the rest only within sight or the fire's light.
  const lightR = s.fire.lit ? s.fireLightRadius : 0;
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const seen = e.isBoss || (e.x - h.x) ** 2 + (e.y - h.y) ** 2 <= FOG_SIGHT * FOG_SIGHT ||
      (e.x - s.fire.x) ** 2 + (e.y - s.fire.y) ** 2 <= lightR * lightR;
    if (!seen || (e.x - h.x) ** 2 + (e.y - h.y) ** 2 > reach * reach) continue;
    const [px, py] = at(e.x, e.y);
    if (e.isBoss) mark(px, py, 5, "#ff5a2a", 0.95);
    else mark(px, py, 2, "#ff4d6d", 0.95);
  }

  // What lies off the map: an arrow on its edge, and how far.
  const dusk = s.phase === "dusk" || s.phase === "night";
  const pulse = !s.calm && dusk ? 0.6 + 0.4 * Math.sin(s.t * 0.15) : 1;
  const targets: { x: number; y: number; color: string; alpha?: number; label?: string }[] = [
    { x: s.fire.x, y: s.fire.y, color: s.fire.lit ? "#ffcf6a" : "#8b98bc", alpha: pulse, label: "FIRE" },
  ];
  if (v) targets.push({ x: v.x, y: v.y, color: v.burned ? "#c08a6a" : "#f0dcaa" });
  if (openCave && fog.known(openCave.x, openCave.y)) targets.push({ x: openCave.x, y: openCave.y, color: "#a8eaff" });
  if (root && rootCalls) targets.push({ x: root.x, y: root.y, color: "#c8b4ff", label: "TREE" });
  if (s.rimNomad && fog.known(s.rimNomad.x, s.rimNomad.y)) targets.push({ x: s.rimNomad.x, y: s.rimNomad.y, color: "#ffd27a" });
  for (const n of s.npcs) if (n.discovered) targets.push({ x: n.fireX, y: n.fireY, color: n.accent });
  for (const tg of targets) {
    const [sx, sy] = toScreen(tg.x, tg.y);
    if (inBox(sx, sy)) continue;
    const dx = sx - cx, dy = sy - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    const ux = dx / len, uy = dy / len;
    // Where the ray from the hero leaves the box.
    let tMax = Infinity;
    if (ux > 0) tMax = Math.min(tMax, (R - cx) / ux); else if (ux < 0) tMax = Math.min(tMax, (L - cx) / ux);
    if (uy > 0) tMax = Math.min(tMax, (B - cy) / uy); else if (uy < 0) tMax = Math.min(tMax, (T - cy) / uy);
    if (!Number.isFinite(tMax) || tMax <= 0) continue;
    const px = cx + ux * tMax, py = cy + uy * tMax;
    arrow(px, py, ux, uy, 4, 3, tg.color, tg.alpha ?? 0.95);
    const m = Math.round(Math.hypot(tg.x - h.x, tg.y - h.y) / UNITS_PER_M);
    const text = tg.label ? `${tg.label} ${m}M` : `${m}M`;
    // The distance sits inward of the arrow, clamped to the screen.
    const tx = Math.max(10 + text.length * 2, Math.min(f.W - 10 - text.length * 2, Math.round(px - ux * 12)));
    const ty = Math.max(4, Math.min(f.H - 9, Math.round(py - uy * 10) - 2));
    f.textC(text, tx, ty, tg.color, 1);
  }

  for (const p of s.players) {
    if (p === s.local) continue;
    const [px, py] = at(p.body.x, p.body.y);
    if (!inBox(px, py)) continue;
    f.px(px, py, "#ffffff", 3);
    f.px(px, py, p.fallen ? "#ff4d6d" : p.color, 1);
  }

  // The hero: an arrow the way they face.
  const fxw = Math.sin(h.yaw), fyw = Math.cos(h.yaw);
  let hx = fxw * ax + fyw * bx, hy = fxw * ay + fyw * by;
  const hl = Math.hypot(hx, hy) || 1;
  hx /= hl; hy /= hl;
  arrow(cx, cy, hx, hy, 5, 3, "#ffffff");
  f.px(cx, cy, HERO_SPECS[s.heroClass].accent, 1);
}
