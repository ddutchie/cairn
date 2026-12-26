/** The WORLD page above ground: the fogged valley, and a row for each place in it. */
import { ADVANCE, textWidth } from "../../../pixel/font";
import { clamp } from "../../../pixel/kinds";
import { PixelPainter } from "../../../pixel/painter";
import { FOG_CELL, FOG_SIGHT } from "../../fog";
import { HERO_SPECS } from "../../models";
import { WORLD_R } from "../../sim";
import { dirWord } from "../../systems/places";
import type { PanelsFrame } from "./panels";

/** The map in its square, the chosen place ringed. */
export function drawWorld(f: PanelsFrame): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { map: mapWin, rows, columns, detail } = s.worldLayout();
  f.rect(mapWin.x, mapWin.y, mapWin.w, mapWin.h, "#0d1610");
  f.strokeRect(mapWin.x - 1, mapWin.y - 1, mapWin.w + 2, mapWin.h + 2, "#36445e");

  const R = Math.floor((mapWin.w - 4) / 2);
  const cx = Math.round(mapWin.x + mapWin.w / 2);
  const cy = Math.round(mapWin.y + mapWin.h / 2);
  const scale = R / WORLD_R;
  const at = (wx: number, wy: number): [number, number] => [
    Math.round(cx + wx * scale),
    Math.round(cy - wy * scale),
  ];

  // 0. Translucent biome discs showing permuted quadrant layout per workspace
  const zoneTint: Record<string, string> = {
    cavern: "#4d7098",
    crags: "#a87644",
    ruins: "#6d8a55",
    hollow: "#2b786a",
  };
  for (const n of s.npcs) {
    const [zx, zy] = at(n.fireX, n.fireY);
    const zr = clamp(Math.round(135 * scale), 6, R - 4);
    f.circle(zx, zy, zr, zoneTint[n.zone] ?? n.accent, 0.14);
  }

  // 1. Dirt roads connecting camp, bridges and wanderer fires
  for (const [ax, ay, bx, by] of s.roads) {
    const [x0, y0] = at(ax, ay), [x1, y1] = at(bx, by);
    f.line(x0, y0, x1, y1, "#593e28");
  }

  // 2. Winding river across the map
  for (let wx = -WORLD_R; wx < WORLD_R; wx += 25) {
    const nextX = Math.min(WORLD_R, wx + 25);
    const [x0, y0] = at(wx, s.riverCenterY(wx));
    const [x1, y1] = at(nextX, s.riverCenterY(nextX));
    f.line(x0, y0, x1, y1, "#4a8a9e");
    f.line(x0, y0 + 1, x1, y1 + 1, "#4a8a9e");
  }

  // 3. Arched bridges & portable camp torches
  for (const b of s.bridges) {
    const [bx, by] = at(b.x, b.y);
    f.rect(bx - 2, by - 3, 5, 6, "#a67140");
  }
  for (const tc of s.torches) {
    const [tx, ty] = at(tc.x, tc.y);
    f.circle(tx, ty, Math.max(3, Math.round(78 * scale)), "#ffb347", 0.32, true);
    f.circle(tx, ty, 2, "#ffb347");
  }

  // 4. Trees: green for standing, brown for chopped stumps regrowing
  for (const tr of s.trees) {
    if (Math.abs(tr.x) > WORLD_R || Math.abs(tr.y) > WORLD_R) continue;
    const [tx, ty] = at(tr.x, tr.y);
    if (tr.respawnTimer > 0) {
      f.px(tx, ty, "#7a5230", 1);
    } else {
      f.px(tx, ty, tr.kind === "birch" ? "#7cc46a" : "#3d6e3a", 2);
    }
  }

  // 4b. The fog of war: ground not yet explored lies under a near-black shroud,
  // drawn a row of grid cells at a time, each unbroken run as one rect.
  const fog = s.fog;
  for (let gy = 0; gy < fog.side; gy++) {
    let run = -1;
    for (let gx = 0; gx <= fog.side; gx++) {
      const hidden = gx < fog.side && !fog.knownCell(gx, gy);
      if (hidden && run < 0) run = gx;
      if (!hidden && run >= 0) {
        const [x0, y1] = at(run * FOG_CELL - WORLD_R, gy * FOG_CELL - WORLD_R);
        const [x1, y0] = at(gx * FOG_CELL - WORLD_R, (gy + 1) * FOG_CELL - WORLD_R);
        f.rect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0), "#070b08", 0.9);
        run = -1;
      }
    }
  }

  // 5. Campfire & light radius ring
  const [fx, fy] = at(s.fire.x, s.fire.y);
  if (s.fire.lit) {
    f.circle(fx, fy, Math.max(4, Math.round(s.fireLightRadius * scale)), "#ffb347", 0.5, true);
  }
  f.circle(fx, fy, 3, s.fire.lit ? "#ffb347" : "#8b98bc");

  // 6. Four Wanderer NPC Fires, named
  for (const n of s.npcs) {
    const known = n.discovered || fog.known(n.fireX, n.fireY);
    if (!known) continue;
    const [nx, ny] = at(n.fireX, n.fireY);
    f.circle(nx, ny, Math.max(4, Math.round(72 * scale)), n.accent, 0.28, true);
    f.circle(nx, ny, 2.5, n.accent);
    f.textC(n.name, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);
  }

  // 6b. Cave entrances, daytime edge event beacon & Bram the Rim Peddler
  for (const entrance of s.caveEntrances) {
    if (!fog.known(entrance.x, entrance.y)) continue;
    const [x, y] = at(entrance.x, entrance.y);
    const isTarget = !!s.caveEntrance && (entrance === s.caveEntrance || Math.hypot(entrance.x - s.caveEntrance.x, entrance.y - s.caveEntrance.y) < 1);
    const open = isTarget && s.phase === "day" && !s.hasAttemptedCave;
    f.rect(x - 2, y - 2, 5, 5, open ? "#a8d7ff" : "#666981");
    if (open) {
      f.strokeRect(x - 4, y - 4, 9, 9, "#a8eaff");
      f.textC("CAVE", clamp(x, cx - R + 14, cx + R - 14), y - 10, "#a8eaff");
    }
  }
  // The World Tree is tall enough to be known from anywhere once it stands.
  const { root, rootOpen, rootCalls, rootNew, revealing } = s.realmSystem;
  if (root && rootOpen && !revealing) {
    const [tx, ty] = at(root.x, root.y);
    const col = rootCalls ? "#c8b4ff" : "#7d7396";
    f.rect(tx - 1, ty - 1, 3, 5, col);
    f.circle(tx, ty - 3, 3, col);
    if (rootCalls) {
      const pulse = rootNew && !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
      f.strokeRect(tx - 5 - pulse, ty - 8 - pulse, 11 + pulse * 2, 14 + pulse * 2, col);
      f.textC("WORLD TREE", clamp(tx, cx - R + 26, cx + R - 26), ty - 16 < cy - R + 2 ? ty + 9 : ty - 16, col);
    }
  }
  if (s.edgeEvent && !s.edgeEvent.claimed) {
    const [ex, ey] = at(s.edgeEvent.x, s.edgeEvent.y);
    const pulse = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
    f.rect(ex - 2 - pulse, ey - 2 - pulse, 5 + pulse * 2, 5 + pulse * 2, s.edgeEvent.accent);
    f.textC(s.edgeEvent.dirLabel, clamp(ex, cx - R + 10, cx + R - 10), ey - 9, s.edgeEvent.accent);
  }
  const bramKnown = !!(s.rimNomad && fog.known(s.rimNomad.fireX, s.rimNomad.fireY));
  if (s.rimNomad && bramKnown) {
    const nm = s.rimNomad;
    const [nx, ny] = at(nm.fireX, nm.fireY);
    f.circle(nx, ny, 3, nm.accent);
    f.px(nx, ny, "#ffe066", 2);
    f.textC("BRAM", clamp(nx, cx - R + 14, cx + R - 14), ny - 9, nm.accent);
  }

  // 7. Night enemies (red dots; pulsing crimson/gold square for bosses; amber pulse for camp raiders)
  const lightR = s.fire.lit ? s.fireLightRadius : 0;
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const campRaider = e.kind === "thief" && !!(e.brain as { campId?: string } | undefined)?.campId;
    const nearCamp = s.npcs.some(n => (n.discovered || fog.known(n.fireX, n.fireY)) && (e.x - n.fireX) ** 2 + (e.y - n.fireY) ** 2 <= 80 * 80);
    if (!e.isBoss && !campRaider && !nearCamp && (e.x - s.hero.x) ** 2 + (e.y - s.hero.y) ** 2 > FOG_SIGHT * FOG_SIGHT &&
      (e.x - s.fire.x) ** 2 + (e.y - s.fire.y) ** 2 > lightR * lightR) continue;
    const [ex, ey] = at(e.x, e.y);
    if (e.isBoss) {
      const bp = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
      f.rect(ex - 2 - bp, ey - 2 - bp, 4 + bp * 2, 4 + bp * 2, "#ff5a2a");
      f.px(ex, ey, "#fff2a0", 2);
    } else if (campRaider) {
      const rp = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
      f.rect(ex - 1 - rp, ey - 1 - rp, 3 + rp * 2, 3 + rp * 2, "#ff9a3d");
    } else {
      f.px(ex, ey, "#ff4d6d", 2);
    }
  }

  // 8. Friends, then the hero
  for (const p of s.players) {
    if (p === s.local) continue;
    const [px, py] = at(p.body.x, p.body.y);
    f.circle(px, py, 3, p.fallen ? "#ff4d6d" : "#ffffff");
    f.circle(px, py, 1.8, p.color);
  }
  const [hx, hy] = at(s.hero.x, s.hero.y);
  const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
  f.circle(hx, hy, 3 + pulse, "#ffffff");
  f.circle(hx, hy, 1.8, spec.accent);

  const chosen = s.chosenPlace;
  if (chosen.at) {
    const [x, y] = at(chosen.at.x, chosen.at.y), r = 6 + pulse;
    f.strokeRect(x - r, y - r, r * 2 + 1, r * 2 + 1, "#fff2a0");
  }

  const fit = (text: string, width: number) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  for (const { place, ...row } of rows) {
    const active = place.id === chosen.id;
    f.bevelPanel(row, { bg: active ? "#26324a" : "#182136", border: active ? "#fff2a0" : "#2a3346", shadow: false });
    const ty = Math.round(row.y + (row.h - 5) / 2);
    f.circle(row.x + 6, ty + 2, 2, place.accent);
    const right = row.x + row.w - 4, statusW = textWidth(place.status);
    const nameX = row.x + 12, nameW = right - statusW - 4 - nameX;
    f.text(fit(place.name, nameW), nameX, ty, active ? "#fff2a0" : "#ecf2ff");
    f.text(place.status, right - statusW, ty, place.statusColor);
    // Which way it lies, in a column of its own where there is one.
    if (columns > 1 || !place.at) continue;
    const word = dirWord(place.dir), dirX = nameX + ADVANCE * 11;
    const room = right - statusW - 6 - dirX;
    const way = textWidth(word) <= room ? word : place.dir;
    if (way && textWidth(way) <= room) f.text(way, dirX, ty, "#8b98bc");
  }
  const inner = detail.w - 4;
  const way = columns > 1 && chosen.at ? ` · ${dirWord(chosen.dir)}` : "";
  f.text(fit(`${chosen.lines[0]}${way}`, inner), detail.x + 2, detail.y + 5, chosen.accent);
  f.text(fit(chosen.lines[1], inner), detail.x + 2, detail.y + 14, "#c7d4e6");
}
