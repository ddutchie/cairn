/**
 * The overlay map (Tab, or the MAP button's first press): a see-through
 * line map drawn over the world while play goes on, centred on the hero and
 * turned and tilted like the camera, so north on it is north on screen.
 * In development and hidden behind `MAP_OVERLAY_ENABLED` in sim.ts.
 */
import { WORLD_R } from "../../sim";
import { HERO_SPECS } from "../../models";
import type { FrameCtx } from "../frame";

export type MapOverlayFrame = Pick<FrameCtx, "H" | "W" | "cam" | "circle" | "line" | "px" | "rect" | "sim" | "textC" | "toScreen2D">;

/** How much the overlay shrinks the world against the 3D view. */
export const OVERLAY_SCALE = 0.22;
/** How far out from the hero it draws, in world units. */
const OVERLAY_R = 620;

export function drawMapOverlay(f: MapOverlayFrame): void {
  const s = f.sim;
  const h = s.hero;
  // The camera's ground axes at the hero: one world unit east and north, on screen.
  const step = 24;
  const o = f.toScreen2D(f.cam, h.x, h.y, h.z);
  const ex = f.toScreen2D(f.cam, h.x + step, h.y, h.z);
  const ny = f.toScreen2D(f.cam, h.x, h.y + step, h.z);
  if (!o || !ex || !ny) return;
  const k = OVERLAY_SCALE / step;
  const ax = (ex.x - o.x) * k, ay = (ex.y - o.y) * k;
  const bx = (ny.x - o.x) * k, by = (ny.y - o.y) * k;
  const cx = o.x, cy = o.y;
  const at = (wx: number, wy: number): [number, number] => {
    const dx = wx - h.x, dy = wy - h.y;
    return [Math.round(cx + dx * ax + dy * bx), Math.round(cy + dx * ay + dy * by)];
  };
  const near = (wx: number, wy: number, r = OVERLAY_R) => (wx - h.x) ** 2 + (wy - h.y) ** 2 <= r * r;
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, alpha: number) => {
    const [p0x, p0y] = at(x0, y0), [p1x, p1y] = at(x1, y1);
    f.line(p0x, p0y, p1x, p1y, color, alpha);
  };

  // A light veil so the lines read over a bright day.
  f.rect(0, 0, f.W, f.H, "#05070d", 0.18);

  // The world's edge.
  for (let i = 0; i < 4; i++) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]][i], d = [[-1, -1], [1, -1], [1, 1], [-1, 1]][(i + 1) % 4];
    line(c[0] * WORLD_R, c[1] * WORLD_R, d[0] * WORLD_R, d[1] * WORLD_R, "#8a7a5c", 0.45);
  }

  // Trees: a faint stipple of the forest.
  for (const tr of s.trees) {
    if (tr.respawnTimer > 0 || !near(tr.x, tr.y)) continue;
    const [tx, ty] = at(tr.x, tr.y);
    f.px(tx, ty, "#5f9a5a", 1, 0.4);
  }

  // Roads and the river.
  for (const [rx0, ry0, rx1, ry1] of s.roads) line(rx0, ry0, rx1, ry1, "#d9b27a", 0.55);
  for (let wx = Math.max(-WORLD_R, h.x - OVERLAY_R); wx < Math.min(WORLD_R, h.x + OVERLAY_R); wx += 20) {
    const nx = wx + 20;
    line(wx, s.riverCenterY(wx), nx, s.riverCenterY(nx), "#6fc3e0", 0.7);
  }
  for (const b of s.bridges) {
    if (!near(b.x, b.y)) continue;
    const [px, py] = at(b.x, b.y);
    f.rect(px - 2, py - 2, 4, 4, "#e0a865", 0.85);
  }

  // The village: a square per cottage, dark once burned.
  const v = s.village;
  if (v && near(v.x, v.y)) {
    for (const c of v.cottages) {
      const [px, py] = at(c.x, c.y);
      f.rect(px - 2, py - 2, 4, 4, v.burned ? "#7a5a4a" : "#e8d2a0", 0.8);
    }
  }

  // Camps, cave mouths, torches.
  for (const n of s.npcs) {
    if (!near(n.fireX, n.fireY)) continue;
    const [px, py] = at(n.fireX, n.fireY);
    f.circle(px, py, 2.5, n.accent, 0.9);
  }
  for (const c of s.caveEntrances) {
    if (!near(c.x, c.y)) continue;
    const [px, py] = at(c.x, c.y);
    const open = c === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
    f.rect(px - 2, py - 2, 5, 5, open ? "#a8eaff" : "#8890a8", 0.85);
  }
  for (const tc of s.torches) {
    if (!near(tc.x, tc.y)) continue;
    const [px, py] = at(tc.x, tc.y);
    f.px(px, py, "#ffb347", 2, 0.9);
  }

  // The fire and its light.
  const [fx, fy] = at(s.fire.x, s.fire.y);
  if (s.fire.lit) {
    const lr = s.fireLightRadius;
    const [rx, ry] = at(s.fire.x + lr, s.fire.y);
    f.circle(fx, fy, Math.max(3, Math.hypot(rx - fx, ry - fy)), "#ffb347", 0.4, true);
  }
  f.circle(fx, fy, 3, s.fire.lit ? "#ffcf6a" : "#8b98bc", 0.95);

  // Foes.
  for (const e of s.enemies) {
    if (e.hp <= 0 || !near(e.x, e.y)) continue;
    const [px, py] = at(e.x, e.y);
    if (e.isBoss) f.rect(px - 2, py - 2, 5, 5, "#ff5a2a", 0.95);
    else f.px(px, py, "#ff4d6d", 2, 0.95);
  }

  // The hero, at the centre.
  f.circle(cx, cy, 2.5, "#ffffff", 0.95);
  f.px(cx, cy, HERO_SPECS[s.heroClass].accent, 1);
}
