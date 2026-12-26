/**
 * Full-screen world map panel (`M` or `MAP` button): fogged forest viewport,
 * rim beacons, camp statuses, upgrades, and legend.
 */
import { ADVANCE } from "../../../pixel/font";
import { clamp } from "../../../pixel/kinds";
import { PixelPainter } from "../../../pixel/painter";
import { FOG_CELL, FOG_SIGHT } from "../../fog";
import { HERO_SPECS } from "../../models";
import { WORLD_R } from "../../sim";
import { compassDir } from "../../systems/rim";
import { drawCharacterFrame, drawStatChip, type PanelsFrame } from "./panels";

export function drawMap(f: PanelsFrame, embedded = false): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const accent = s.cave ? "#a8d7ff" : spec.accent;
  const layout = s.sheetLayout();
  const { panel, window: win, equip, wide } = layout;
  const bottomY = panel.y + panel.h - 8;

  if (!embedded) drawCharacterFrame(f, layout, accent, false);

  // Square inset map viewport: on wide, let the map claim as much of the left side as fits while keeping a crisp right info column.
  const minInfoW = 142;
  const mapWin = wide
    ? (() => {
        const maxW = Math.max(win.w, panel.w - 24 - minInfoW);
        // Full, the map is wide enough to reach under the tabs.
        const topY = panel.y + (layout.full ? 35 : 28);
        const side = Math.max(52, Math.min(maxW, panel.y + panel.h - 8 - topY));
        return {
          x: panel.x + 8,
          y: topY + Math.floor((panel.y + panel.h - 8 - topY - side) / 2),
          w: side,
          h: side,
        };
      })()
    : (() => {
        const availH = Math.max(win.h, panel.y + panel.h - 72 - win.y);
        const side = Math.max(52, Math.min(win.w, availH));
        return {
          x: win.x + Math.floor((win.w - side) / 2),
          y: win.y,
          w: side,
          h: side,
        };
      })();
  const colX = wide ? mapWin.x + mapWin.w + 8 : equip.x;
  const colW = wide ? panel.x + panel.w - 8 - colX : equip.w;
  const fit = (text: string, width = colW - 8) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));

  // Title sits above the map in both orientations; CLOSE stays anchored top-right (skipped when embedded in Sheet).
  if (!embedded) {
    if (wide) {
      f.textC("THE FOREST MAP", mapWin.x + mapWin.w / 2, layout.hero.y + 8, "#fff2a0");
    } else {
      f.text(fit("THE FOREST MAP", layout.close.x - colX - 6), colX + 2, layout.close.y + 8, "#fff2a0");
    }
    f.pill(layout.close, s.controllerMode === "remote" ? "BACK" : s.controllerConnected ? "B CLOSE" : "CLOSE", { border: "#657495" });
  } else if (wide) {
    f.textC("THE FOREST MAP", mapWin.x + mapWin.w / 2, layout.hero.y + 8, "#fff2a0");
  }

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
  let standing = 0;
  for (const tr of s.trees) {
    if (Math.abs(tr.x) > WORLD_R || Math.abs(tr.y) > WORLD_R) continue;
    const [tx, ty] = at(tr.x, tr.y);
    if (tr.respawnTimer > 0) {
      f.px(tx, ty, "#7a5230", 1);
    } else {
      standing++;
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

  // 6. Four Wanderer NPC Fires, their upgrade levels & wood stack status
  let discoveredCamps = 0;
  let lowStackCount = 0;
  for (const n of s.npcs) {
    const known = n.discovered || fog.known(n.fireX, n.fireY);
    if (!known) continue;
    discoveredCamps++;
    if (n.level > 0 && n.stackFuel / Math.max(1, n.stackMax) <= 0.25) lowStackCount++;
    const [nx, ny] = at(n.fireX, n.fireY);
    f.circle(nx, ny, Math.max(4, Math.round(72 * scale)), n.accent, 0.28, true);
    f.circle(nx, ny, 2.5, n.accent);
    const tag = n.level > 0 ? `${n.name} L${n.level}` : n.name;
    f.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);
  }

  // 6b. Cave entrances, daytime edge event beacon & Bram the Rim Peddler
  let openCaveKnown = false;
  for (const entrance of s.caveEntrances) {
    if (!fog.known(entrance.x, entrance.y)) continue;
    const [x, y] = at(entrance.x, entrance.y);
    const isTarget = !!s.caveEntrance && (entrance === s.caveEntrance || Math.hypot(entrance.x - s.caveEntrance.x, entrance.y - s.caveEntrance.y) < 1);
    const open = isTarget && s.phase === "day" && !s.hasAttemptedCave;
    if (open) openCaveKnown = true;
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

  // Right / bottom insight column matching Hero / Gear / Camp.
  let y = wide ? panel.y + 36 : mapWin.y + mapWin.h + 6;
  const beaconH = wide ? 24 : 22;
  const beaconBorder = rootNew ? "#c8b4ff" : s.edgeEvent && !s.edgeEvent.claimed
    ? s.edgeEvent.accent
    : openCaveKnown ? "#a8eaff"
    : bramKnown && s.rimNomad && !s.rimNomad.tradedToday ? s.rimNomad.accent
    : "#36445e";
  f.bevelPanel({ x: colX, y, w: colW, h: beaconH }, { bg: "#182136", border: beaconBorder, shadow: false });
  if (rootNew && root) {
    f.text(fit(`WORLD TREE · ${compassDir(root.x - s.fire.x, root.y - s.fire.y)}`, colW - 10), colX + 5, y + 4, "#c8b4ff");
    f.text(fit("ITS ROOT IS OPEN TODAY", colW - 10), colX + 5, y + 13, "#ecf2ff", 1, null);
  } else if (s.edgeEvent && !s.edgeEvent.claimed) {
    f.text(fit(`RIM EVENT · ${s.edgeEvent.dirLabel}`, colW - 10), colX + 5, y + 4, s.edgeEvent.accent);
    f.text(fit(s.edgeEvent.title.toUpperCase(), colW - 10), colX + 5, y + 13, "#ecf2ff", 1, null);
  } else if (openCaveKnown) {
    f.text("OPEN CAVERN", colX + 5, y + 4, "#a8eaff");
    f.text(fit("DAYLIGHT ENTRY OPEN", colW - 10), colX + 5, y + 13, "#c7d4e6", 1, null);
  } else if (bramKnown && s.rimNomad && !s.rimNomad.tradedToday) {
    f.text(fit(`BRAM · ${s.rimNomad.dirLabel}`, colW - 10), colX + 5, y + 4, s.rimNomad.accent);
    f.text(fit(`${s.rimNomad.offerLabel} · ${s.rimNomad.offerCost}W`, colW - 10), colX + 5, y + 13, "#c7d4e6", 1, null);
  } else {
    f.text(`DAY ${s.day} · ${s.phase === "day" ? "DAYLIGHT" : s.phase === "dusk" ? "DUSK" : "NIGHT"}`, colX + 5, y + 4, "#8b98bc");
    f.text(fit(`${discoveredCamps}/${s.npcs.length} CAMPS · ${s.edgeEventsClaimed} RIM CLAIMED`, colW - 10), colX + 5, y + 13, "#c7d4e6", 1, null);
  }
  y += beaconH + 4;

  // Forest chips: standing trees & discovered camps.
  const gap = 3;
  const chipW = Math.floor((colW - gap) / 2);
  const rightW = colW - chipW - gap;
  const chipH = wide ? 17 : 15;
  drawStatChip(f, colX, y, chipW, chipH, "TREES", `${standing}`, "#a8e05f");
  drawStatChip(
    f, colX + chipW + gap, y, rightW, chipH,
    lowStackCount ? "LOW" : "CAMPS",
    lowStackCount ? `${lowStackCount}!` : `${discoveredCamps}/${s.npcs.length}`,
    lowStackCount ? "#ff4d6d" : "#c7e4ff",
    lowStackCount ? "#ff4d6d" : "#2a3346",
  );
  y += chipH + 5;

  // Upgrades: 2x2 chips on wide, compact single-line summary on portrait so the map stays huge.
  if (y + 9 + chipH * 2 + gap <= bottomY) {
    f.text("UPGRADES", colX, y, "#8b98bc");
    y += 9;
    drawStatChip(f, colX, y, chipW, chipH, "ATK", `L${s.upgrades.power}`, "#fff2a0");
    drawStatChip(f, colX + chipW + gap, y, rightW, chipH, "BOOTS", `L${s.upgrades.boots}`, "#c7e4ff");
    y += chipH + gap;
    drawStatChip(f, colX, y, chipW, chipH, "RESIN", `L${s.upgrades.hearth}`, "#ffb347");
    drawStatChip(f, colX + chipW + gap, y, rightW, chipH, "WISP", `L${s.upgrades.wisp}`, "#a8f4e8");
    y += chipH + 7;
  } else if (y + 7 <= bottomY) {
    f.textC(
      fit(`ATK L${s.upgrades.power} · BOOTS L${s.upgrades.boots} · RESIN L${s.upgrades.hearth} · WISP L${s.upgrades.wisp}`, colW),
      colX + colW / 2,
      y + 1,
      "#c7e4ff",
    );
    y += 9;
  }

  // Compact legend when vertical room allows.
  if (y + 34 <= bottomY) {
    f.line(colX, y, colX + colW, y, "#273356");
    y += 5;
    f.text("LEGEND", colX, y, "#8b98bc");
    y += 10;
    const legend: ReadonlyArray<readonly [string, string]> = [
      [spec.accent, "YOU"],
      ["#ffb347", "HEARTH"],
      ["#a8e05f", "CAMPS"],
      ["#a8eaff", "CAVE"],
      ["#ffe066", "EVENT"],
      ["#ff4d6d", "FOES"],
    ];
    const col2 = colX + Math.floor(colW / 2);
    legend.forEach(([color, name], i) => {
      const lx = i % 2 === 0 ? colX : col2;
      const ly = y + Math.floor(i / 2) * 9;
      if (ly + 5 > bottomY) return;
      f.circle(lx + 3, ly + 2.5, 2, color);
      f.text(name, lx + 8, ly, "#c7d4e6");
    });
  }
}
