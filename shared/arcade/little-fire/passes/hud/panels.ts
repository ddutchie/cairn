/**
 * Full panels over the world: map, character sheet, title and game over.
 */
import { ADVANCE, textWidth, wrap } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import { actForDay, ACTS } from "../../acts";
import { ARMOR, type ArmorId, WEAPONS, type WeaponId } from "../../equipment";
import { HERO_SPECS, type HeroClass } from "../../models";
import { MAX_RELICS, RELIC_BY_ID, relicColor } from "../../relics";
import { OATH_BY_ID } from "../../oaths";
import { type LittleFireSim, WORLD_R } from "../../sim";
import { CLASS_SKILLS, skillTier } from "../../skills";
import { FOG_CELL, FOG_SIGHT } from "../../fog";
import type { FrameCtx } from "../frame";
import { drawEquipmentIcon, drawRelicIcon } from "./gear-icons";

export type PanelsFrame = Pick<FrameCtx,
  | "H" | "W" | "band" | "bevelButton" | "bevelPanel" | "circle" | "line" | "pill" | "px" | "rect" | "sim"
  | "strokeRect" | "text" | "textC" | "tickerText">;

/** Compact bevelled readout chip shared by the Hero and Map panels. */
function drawStatChip(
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

export function drawMap(f: PanelsFrame): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const accent = s.cave ? "#a8d7ff" : spec.accent;
  const layout = s.sheetLayout();
  const { panel, window: win, equip } = layout;
  const wide = equip.x > panel.x + 8;
  const bottomY = panel.y + panel.h - 8;

  drawCharacterFrame(f, layout, accent, false);

  // Square inset map viewport: on wide, let the map claim as much of the left side as fits while keeping a crisp right info column.
  const minInfoW = 142;
  const mapWin = wide
    ? (() => {
        const maxW = Math.max(win.w, panel.w - 24 - minInfoW);
        const topY = panel.y + 28;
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

  // Title sits above the map in both orientations; CLOSE stays anchored top-right.
  if (wide) {
    f.textC("THE FOREST MAP", mapWin.x + mapWin.w / 2, layout.close.y + 8, "#fff2a0");
  } else {
    f.text(fit("THE FOREST MAP", layout.close.x - colX - 6), colX + 2, layout.close.y + 8, "#fff2a0");
  }
  f.pill(layout.close, "CLOSE", { border: "#657495" });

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
  let standing = 0, regrowing = 0;
  for (const tr of s.trees) {
    if (Math.abs(tr.x) > WORLD_R || Math.abs(tr.y) > WORLD_R) continue;
    const [tx, ty] = at(tr.x, tr.y);
    if (tr.respawnTimer > 0) {
      regrowing++;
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
    const open = entrance === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
    if (open) openCaveKnown = true;
    f.rect(x - 2, y - 2, 5, 5, open ? "#a8d7ff" : "#666981");
    if (open) {
      f.strokeRect(x - 4, y - 4, 9, 9, "#a8eaff");
      f.textC("CAVE", clamp(x, cx - R + 14, cx + R - 14), y - 10, "#a8eaff");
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

  // 8. Hero marker
  const [hx, hy] = at(s.hero.x, s.hero.y);
  const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
  f.circle(hx, hy, 3 + pulse, "#ffffff");
  f.circle(hx, hy, 1.8, spec.accent);

  // Right / bottom insight column matching Hero / Gear / Camp.
  let y = wide ? panel.y + 36 : mapWin.y + mapWin.h + 6;
  const beaconH = wide ? 24 : 22;
  const beaconBorder = s.edgeEvent && !s.edgeEvent.claimed
    ? s.edgeEvent.accent
    : openCaveKnown ? "#a8eaff"
    : bramKnown && s.rimNomad && !s.rimNomad.tradedToday ? s.rimNomad.accent
    : "#36445e";
  f.bevelPanel({ x: colX, y, w: colW, h: beaconH }, { bg: "#182136", border: beaconBorder, shadow: false });
  if (s.edgeEvent && !s.edgeEvent.claimed) {
    f.text(fit(`RIM EVENT · ${s.edgeEvent.dirLabel}`, colW - 10), colX + 5, y + 4, s.edgeEvent.accent);
    f.text(fit(s.edgeEvent.title.toUpperCase(), colW - 10), colX + 5, y + 13, "#ecf2ff", 1, null);
  } else if (openCaveKnown) {
    f.text("OPEN CAVERN", colX + 5, y + 4, "#a8eaff");
    f.text(fit("DAYLIGHT ENTRY OPEN", colW - 10), colX + 5, y + 13, "#c7d4e6", 1, null);
  } else if (bramKnown && s.rimNomad && !s.rimNomad.tradedToday) {
    f.text(fit(`BRAM · ${s.rimNomad.dirLabel}`, colW - 10), colX + 5, y + 4, s.rimNomad.accent);
    f.text(fit(`${s.rimNomad.offerLabel} · ${s.rimNomad.offerCost}W`, colW - 10), colX + 5, y + 13, "#c7d4e6", 1, null);
  } else {
    f.text(`DAY ${s.day} · ${s.phase === "day" ? "DAYLIGHT" : "NIGHT"}`, colX + 5, y + 4, "#8b98bc");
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

/** Character sheet modal (`C` or `HERO` button): live hero stats, gear fitting room, and camp status. */
export function drawCharacterSheet(f: PanelsFrame): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const accent = s.cave ? "#a8d7ff" : spec.accent;
  const layout = s.sheetLayout();

  drawCharacterFrame(f, layout, accent);
  f.pill(layout.hero, "HERO", { active: s.sheetTab === "hero", border: accent });
  f.pill(layout.equipment, "GEAR", { active: s.sheetTab === "equipment", border: accent });
  f.pill(layout.camp, "CAMP", { active: s.sheetTab === "camp", border: accent });
  f.pill(layout.close, "CLOSE", { border: "#657495" });
  if (s.sheetTab === "equipment") drawEquipment(f, layout);
  else if (s.sheetTab === "camp") drawCampSheet(f);
  else drawHeroSheet(f, layout);
}

/** The HERO tab: live 3D portrait in the window, scannable stats, class skills, gear summary, and oaths. */
function drawHeroSheet(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { panel, window: win, equip, slots } = layout;
  const wide = equip.x > panel.x + 8;
  const colX = equip.x, colW = equip.w;
  const bottomY = panel.y + panel.h - 8;
  const fit = (text: string, width = colW - 8) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  const act = actForDay(s.day);
  const actLabel = act ? `ACT ${act.numeral} · ${act.name} · DAY ${s.day}` : `VALHALLA · DAY ${s.day}`;
  const actColor = act ? act.accent : "#ff7a95";

  if (win.h >= 38) {
    f.rect(win.x, win.y, win.w, 14, INK, 0.65);
    f.textC(fit(`${spec.name} · LEVEL ${s.heroLevel}`, win.w - 8), win.x + win.w / 2, win.y + 5, "#fff2a0");
    f.rect(win.x, win.y + win.h - 14, win.w, 14, INK, 0.72);
    f.textC(fit(actLabel, win.w - 8), win.x + win.w / 2, win.y + win.h - 9, actColor);
  }

  let y = wide ? panel.y + 36 : slots[0].y;
  if (win.h < 38) {
    f.textC(fit(`${spec.name} L${s.heroLevel} · DAY ${s.day}`), colX + colW / 2, y, spec.accent);
    y += 10;
  }

  // Health bar across the controls column.
  const hpFrac = clamp(s.hero.hp / Math.max(1, s.hero.maxHp), 0, 1);
  const hpText = `${Math.ceil(s.hero.hp)}/${s.hero.maxHp}`;
  const barX = colX + 14;
  const barW = Math.max(20, colW - 18 - textWidth(hpText));
  f.text("HP", colX, y, "#c7e4ff");
  f.rect(barX, y, barW, 6, INK);
  f.rect(barX + 1, y + 1, Math.round((barW - 2) * hpFrac), 4, hpFrac > 0.5 ? "#8dff9a" : hpFrac > 0.25 ? "#ffb347" : "#ff4d6d");
  f.text(hpText, colX + colW - textWidth(hpText), y, "#c7e4ff");
  y += 10;

  // 2x2 stat chips: scannable combat and pack numbers.
  const gap = 3;
  const chipW = Math.floor((colW - gap) / 2);
  const rightW = colW - chipW - gap;
  const chipH = wide ? 17 : 15;
  drawStatChip(f, colX, y, chipW, chipH, "ATK", `${s.heroAttackDamage}`, "#fff2a0");
  drawStatChip(f, colX + chipW + gap, y, rightW, chipH, "CHOP", `${s.heroChopDamage}`, "#a8e05f");
  y += chipH + gap;
  drawStatChip(f, colX, y, chipW, chipH, "SPD", `${Math.round(s.heroSpeedMult * 100)}%`, "#c7e4ff");
  drawStatChip(f, colX + chipW + gap, y, rightW, chipH, "PACK", `${s.hero.wood}/${s.hero.maxWood}`, "#ffb347");
  y += chipH + 6;

  // Class skills: one slot per act, I to III.
  f.text("CLASS SKILLS", colX, y, "#8b98bc");
  y += 9;
  const have = skillTier(s.day);
  const skillH = wide ? 24 : 21;
  CLASS_SKILLS[s.heroClass].forEach((skill, i) => {
    if (y + skillH > bottomY) return;
    const owned = i < have;
    const fresh = s.sheetFresh === i + 1;
    const slot = { x: colX, y, w: colW, h: skillH };
    f.bevelPanel(slot, { bg: owned ? "#182136" : "#0f1524", border: fresh ? "#fff2a0" : owned ? spec.accent : "#2a3346", shadow: false });
    f.rect(slot.x + 3, slot.y + 3, 12, skillH - 6, owned ? spec.accent : "#2a3346", owned ? 0.9 : 1);
    f.textC(ACTS[i].numeral, slot.x + 9, slot.y + Math.round((skillH - 5) / 2), owned ? INK : "#5d6886", 1, null);
    const nameY = slot.y + (skillH >= 23 ? 4 : 3);
    const lineY = slot.y + (skillH >= 23 ? 13 : 11);
    const freshW = fresh ? textWidth("NEW") + 9 : 0;
    f.text(fit(skill.name, slot.w - 22 - freshW), slot.x + 19, nameY, owned ? "#ecf2ff" : "#5d6886");
    const line = owned ? skill.line : `COMES WITH ACT ${ACTS[i].numeral}`;
    f.text(fit(line, slot.w - 22), slot.x + 19, lineY, owned ? "#c7d4e6" : "#4a5470", 1, null);
    if (fresh && ((s.t >> 4) & 1) === 0) {
      const tw = textWidth("NEW") + 6;
      f.rect(slot.x + slot.w - tw - 3, slot.y + 3, tw, 9, "#fff2a0");
      f.text("NEW", slot.x + slot.w - tw, slot.y + 5, INK, 1, null);
    }
    y += skillH + 3;
  });

  // Compact equipped gear & relic strip when vertical space allows.
  const gearStripH = 19;
  const reserveOaths = s.oaths.length ? 22 : 0;
  if (y + gearStripH + reserveOaths <= bottomY) {
    y += 2;
    f.bevelPanel({ x: colX, y, w: colW, h: gearStripH }, { bg: "#151d30", border: "#2a3346", shadow: false });
    const cy = Math.round(y + gearStripH / 2);
    drawEquipmentIcon(f, s.heroClass, s.weapon, colX + 10, cy);
    drawEquipmentIcon(f, s.heroClass, s.armor, colX + 25, cy);
    const guardPct = Math.round(ARMOR[s.armor].guard * 100);
    f.text(`GUARD ${guardPct}%`, colX + 36, cy - 2, guardPct > 0 ? "#8dff9a" : "#8b98bc");
    for (let i = 0; i < MAX_RELICS; i++) {
      const rx = colX + colW - 10 - (MAX_RELICS - 1 - i) * 14;
      const relic = s.relics[i];
      if (relic) drawRelicIcon(f, relic.id, rx, cy);
      else f.circle(rx, cy, 3.5, "#2a3346", 1, true);
    }
    y += gearStripH + 4;
  }

  // Valhalla's sworn oaths, and what they add to the score.
  if (s.oaths.length && y + 18 <= bottomY) {
    f.line(colX, y + 1, colX + colW, y + 1, "#4a2430");
    f.text("OATHS", colX, y + 5, "#ff7a95");
    const mult = `X${s.scoreMult.toFixed(2)}`;
    f.text(mult, colX + colW - textWidth(mult), y + 5, "#8dff9a");
    const perLine = Math.max(1, Math.floor(colW / ADVANCE));
    const rows: string[] = [];
    for (const name of s.oaths.map(id => OATH_BY_ID[id].name)) {
      const last = rows.length ? rows[rows.length - 1] : "";
      if (last && last.length + 3 + name.length <= perLine) rows[rows.length - 1] = `${last} · ${name}`;
      else rows.push(name);
    }
    let ly = y + 14;
    for (const row of rows) {
      if (ly + 6 > bottomY) break;
      f.text(row, colX, ly, "#ffb0c0");
      ly += 9;
    }
    y = ly;
  }
  if (s.hearthWard > 0 && y + 8 <= bottomY) {
    f.textC(fit(`HEARTH WARD · ${Math.round(s.hearthWard * 100)}% LESS FIRE DMG`), colX + colW / 2, bottomY - 6, "#ffd58c");
  }
}

/** The hearth and discovered camps, with at-a-glance status tiles and a live view of the selected site. */
function drawCampSheet(f: PanelsFrame): void {
  const s = f.sim;
  const { cards, x, w, detailY, window: win } = s.campLayout();
  const site = s.selectedCamp;
  const cx = x + w / 2;
  const fit = (text: string, width = w - 6) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  const hasEvent = !!(s.edgeEvent && !s.edgeEvent.claimed);
  const showEventBanner = !s.cave && hasEvent && win.h >= 44;

  if (!s.cave && win.h >= 30) {
    f.rect(win.x, win.y, win.w, 14, INK, 0.72);
    const heading = site.wanderer ? `${site.name} · ${site.wanderer.zoneLabel}` : site.nomad ? "BRAM · RIM PEDDLER" : "THE LITTLE FIRE";
    f.textC(fit(heading, win.w - 8), win.x + win.w / 2, win.y + 5, site.accent);
    if (!site.known) f.textC("CAMP NOT YET FOUND", win.x + win.w / 2, win.y + win.h / 2, "#8b98bc");
    if (showEventBanner && s.edgeEvent) {
      f.rect(win.x, win.y + win.h - 14, win.w, 14, INK, 0.8);
      f.textC(
        fit(`EVENT · ${s.edgeEvent.title} (${s.edgeEvent.dirLabel})`, win.w - 8),
        win.x + win.w / 2,
        win.y + win.h - 9,
        s.edgeEvent.accent,
      );
    }
  }

  cards.forEach(card => {
    const cs = card.site;
    const active = cs.id === site.id;
    const known = cs.known;
    const wNpc = cs.wanderer;
    const nomad = cs.nomad;
    const stackFrac = wNpc && wNpc.level > 0 ? clamp(wNpc.stackFuel / Math.max(1, wNpc.stackMax), 0, 1) : 0;
    const fireFrac = cs.id === "hearth" ? clamp(s.fire.fuel / Math.max(1, s.fire.maxFuel), 0, 1) : 0;
    const raided = !!wNpc && known && s.enemies.some(
      e => e.hp > 0 && e.kind === "thief" && (e.brain as { campId?: string } | undefined)?.campId === wNpc.id,
    );
    const lowWarn = raided || (cs.id === "hearth" && fireFrac <= 0.25) || (!!wNpc && known && wNpc.level > 0 && stackFrac <= 0.25);
    const warnPulse = lowWarn && !active && (s.calm || ((s.t >> 4) & 1) === 0);
    const border = active ? "#fff2a0" : warnPulse ? "#ff4d6d" : known ? cs.accent : "#2a3346";
    const bg = active ? "#26324a" : known ? "#161f33" : "#0f1524";
    f.bevelPanel(card, { bg, border, shadow: false });

    const ty = card.y + (card.h >= 22 ? 5 : 4);
    const barY = card.y + card.h - 5;
    const barW = card.w - 8;

    let badge = "";
    let badgeColor = "#8b98bc";
    let barFrac = -1;
    let barColor = "#8dff9a";

    if (!known) {
      badge = "???";
      badgeColor = "#4a5470";
    } else if (wNpc) {
      badge = raided ? "RAID!" : wNpc.level > 0 ? `L${wNpc.level}` : "IDLE";
      badgeColor = raided ? "#ff4d6d" : wNpc.level > 0 ? "#ecf2ff" : "#5d6886";
      if (wNpc.level > 0) {
        barFrac = stackFrac;
        barColor = stackFrac > 0.5 ? "#8dff9a" : stackFrac > 0.25 ? "#ffb347" : "#ff4d6d";
      }
    } else if (nomad) {
      badge = nomad.tradedToday ? "DONE" : `${nomad.offerCost}W`;
      badgeColor = nomad.tradedToday ? "#5d6886" : "#fff2a0";
    } else {
      badge = `${Math.round(fireFrac * 100)}%`;
      badgeColor = fireFrac > 0.25 ? "#ffb347" : "#ff4d6d";
      barFrac = fireFrac;
      barColor = fireFrac > 0.25 ? "#ffb347" : "#ff4d6d";
    }

    const badgeW = badge ? textWidth(badge) : 0;
    const nameColor = !known ? "#5d6886" : active ? "#fff2a0" : cs.accent;
    f.text(fit(cs.name, card.w - 10 - badgeW), card.x + 4, ty, nameColor);
    if (badge) f.text(badge, card.x + card.w - 4 - badgeW, ty, badgeColor);

    if (barFrac >= 0) {
      f.rect(card.x + 4, barY, barW, 2, INK);
      f.rect(card.x + 4, barY, Math.round(barW * barFrac), 2, barColor);
    } else if (known && nomad && card.h >= 22) {
      const sub = nomad.tradedToday ? "TRADED TODAY" : nomad.dirLabel;
      f.text(fit(sub, barW), card.x + 4, barY - 4, "#8b98bc", 1, null);
    }
  });

  const line = (text: string, offset: number, color: string) => f.textC(fit(text), cx, detailY + offset, color);
  if (!site.known) {
    if (s.cave || win.h < 30) line("CAMP NOT YET FOUND", 4, "#8b98bc");
    return;
  }
  if (site.wanderer) {
    const n = site.wanderer;
    line(`${n.title} · LEVEL ${n.level}/${n.maxLevel}`, 0, n.accent);
    line(n.upgradeLabel.split(" (")[0].toUpperCase(), 10, "#c7d4e6");
    const pct = Math.round(n.stackFuel / Math.max(1, n.stackMax) * 100);
    line(n.level ? `WOOD STACK ${pct}% · TOP UP 1W` : "WOOD STACK IDLE", 20, pct > 50 ? "#8dff9a" : pct > 25 ? "#ffb347" : "#ff4d6d");
    return;
  }
  if (site.nomad) {
    const n = site.nomad;
    line(`RIM PEDDLER · ${n.dirLabel}`, 0, site.accent);
    line(n.tradedToday ? "TRADED TODAY" : `${n.offerLabel} · ${n.offerCost}W`, 11, "#c7d4e6");
    return;
  }
  line(`FIRE ${Math.ceil(s.fire.fuel)}/${s.fire.maxFuel} · TORCHES ${s.torches.length}`, 0, "#ffb347");
  line(`METEOR ${s.boons.meteor} · WAY ${s.boons.waystone} · HEART ${s.boons.heartwood} · WISP ${s.boons.lantern}`, 11, "#a8f4e8");
  line(
    hasEvent && !showEventBanner && s.edgeEvent ? `${s.edgeEvent.title} · ${s.edgeEvent.dirLabel}` : `RIM EVENTS CLAIMED ${s.edgeEventsClaimed}`,
    22,
    "#c7d4e6",
  );
}

/** A small golden laurel wreath framing a mastered class's emblem on the title screen. */
function drawMasteryWreath(f: PanelsFrame, ix: number, iy: number): void {
  // Left & right curved golden laurel branches hugging the emblem disc (radius ~11).
  const leaves: ReadonlyArray<readonly [number, number, string]> = [
    [-10, -4, "#ffe066"], [-11, -1, "#d99e26"], [-10, 2, "#ffe066"], [-9, 5, "#d99e26"], [-6, 8, "#ffe066"], [-3, 9, "#d99e26"],
    [-8, -6, "#fff2a0"], [-12, 1, "#fff2a0"], [-8, 7, "#fff2a0"],
    [10, -4, "#ffe066"], [11, -1, "#d99e26"], [10, 2, "#ffe066"], [9, 5, "#d99e26"], [6, 8, "#ffe066"], [3, 9, "#d99e26"],
    [8, -6, "#fff2a0"], [12, 1, "#fff2a0"], [8, 7, "#fff2a0"],
  ];
  for (const [dx, dy, color] of leaves) {
    f.px(ix + dx, iy + dy, color, 2);
  }
  // Small tied gold knot at the base of the wreath.
  f.rect(ix - 2, iy + 9, 4, 2, "#fff2a0");
}

/** A class's emblem in a disc of its cloak colour: the bow, the staff, the axe, or the keeper's sun. */
function drawClassEmblem(f: PanelsFrame, cls: HeroClass, ix: number, iy: number): void {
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

/** The shared frame stays in place with a live window for hero, gear, or a known surface camp. */
function drawCharacterFrame(
  f: PanelsFrame,
  layout: ReturnType<LittleFireSim["sheetLayout"]>,
  accent: string,
  showPortrait?: boolean,
): void {
  const { x, y, w, h } = layout.panel;
  const s = f.sim;
  const win = s.showSheet && s.sheetTab === "camp" ? s.campLayout().window : layout.window;
  const bg = s.cave ? "#131a29" : "#11192c";
  const portrait = showPortrait ?? (
    win.h >= 12 && (
      s.sheetTab === "hero" || s.sheetTab === "equipment" ||
      (s.sheetTab === "camp" && !s.cave && s.selectedCamp.known)
    )
  );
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

/** The live fitting room: inspect a choice before committing it, or read carried relics. */
function drawEquipment(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const { window: win, slots, items, relicRows, equip, detailY } = layout;
  const spec = HERO_SPECS[s.heroClass];
  const selected = s.gearChoice;
  const preview = s.gearPreview;
  const relicSlot = s.gearSlot.startsWith("relic");
  const center = equip.x + equip.w / 2;
  const fit = (text: string, width = equip.w - 8) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  const detail = (line: string, y: number, color: string) => {
    wrap(line, Math.max(1, Math.floor((equip.w - 8) / ADVANCE))).slice(0, 2)
      .forEach((row, i) => f.textC(row, center, y + i * 8, color));
  };

  if (win.h >= 38) {
    f.rect(win.x, win.y, win.w, 14, INK, 0.65);
    f.textC(fit(`${spec.name} · LEVEL ${s.heroLevel}`, win.w - 8), win.x + win.w / 2, win.y + 5, "#fff2a0");
    if (preview) {
      const item = preview === "standard" || preview === "forge" ? WEAPONS[s.heroClass][preview] : ARMOR[preview];
      f.rect(win.x, win.y + win.h - 15, win.w, 15, INK, 0.78);
      f.textC(fit(`TRYING ON · ${item.name.toUpperCase()}`, win.w - 8), win.x + win.w / 2, win.y + win.h - 10, "#fff2a0");
    }
  }

  slots.forEach(slot => {
    const active = slot.id === "relic0" ? relicSlot : s.gearSlot === slot.id;
    const label = slot.id === "relic0" ? "RELICS" : slot.id.toUpperCase();
    f.pill(slot, label, { active, border: active ? spec.accent : "#657495" });
  });

  if (relicSlot) {
    relicRows.forEach((row, i) => {
      const relic = s.relics[i];
      const active = row.id === s.gearSlot;
      const border = relic ? relicColor(relic.id) : "#36445e";
      f.bevelPanel(row, { bg: active ? "#2b354c" : "#182136", border: active ? "#fff2a0" : border, shadow: false });
      const cy = row.y + row.h / 2, name = relic ? RELIC_BY_ID[relic.id].name : "EMPTY SLOT";
      if (relic) drawRelicIcon(f, relic.id, row.x + 11, cy);
      else f.circle(row.x + 11, cy, 4, "#36445e", 1, true);
      const rank = relic ? (relic.level === 2 ? "II" : "I") : "";
      const rankWidth = rank ? textWidth(rank) + 6 : 0;
      f.text(fit(name, row.w - 25 - rankWidth), row.x + 22, Math.round(cy) - 2, relic ? border : "#8b98bc");
      if (rank) f.text(rank, row.x + row.w - rankWidth, Math.round(cy) - 2, "#fff2a0");
    });
    const relic = s.relics[Number(s.gearSlot.slice(5))];
    const line = relic ? RELIC_BY_ID[relic.id].lines[relic.level - 1] : "FIND RELICS IN CAVERN CHESTS";
    detail(line, detailY + 5, "#c7d4e6");
    f.textC(`${s.relics.length}/${MAX_RELICS} RELICS CARRIED`, center, equip.y + 7, "#8b98bc");
    return;
  }

  const weaponSlot = s.gearSlot === "weapon";
  const worn = weaponSlot ? s.weapon : s.armor;
  const item = selected === "standard" || selected === "forge" ? WEAPONS[s.heroClass][selected] : ARMOR[selected];
  items.forEach(row => {
    const active = row.id === selected;
    const color = active ? "#fff2a0" : "#ecf2ff";
    const cy = Math.round(row.y + row.h / 2);
    const info = row.id === "standard" || row.id === "forge" ? WEAPONS[s.heroClass][row.id] : ARMOR[row.id];
    const label = row.id === worn ? "EQUIPPED" : active ? "PREVIEW" : "";
    const labelWidth = label ? textWidth(label) + 6 : 0;
    const name = info.name.toUpperCase();
    const stack = row.h >= 19 && textWidth(name) + labelWidth > row.w - 27;
    const nameWidth = row.w - 27 - (stack ? 0 : labelWidth);
    f.bevelPanel(row, { bg: active ? "#2b354c" : "#182136", border: active ? "#fff2a0" : "#4a5a7a", shadow: false });
    drawEquipmentIcon(f, s.heroClass, row.id, row.x + 11, cy);
    f.text(fit(name, nameWidth), row.x + 22, cy - (stack ? 7 : 2), color);
    if (label) f.text(label, stack ? row.x + 22 : row.x + row.w - labelWidth, cy + (stack ? 2 : -2), row.id === worn ? "#8dff9a" : "#fff2a0");
  });

  detail(item.effect.toUpperCase(), detailY, "#c7d4e6");
  if (preview && weaponSlot) {
    f.textC(`ATK ${s.heroAttackDamage} > ${s.attackDamageFor(preview as WeaponId)}`, center, detailY + 21, "#fff2a0");
  } else if (preview) {
    const oldSpeed = Math.round(s.heroSpeedMult * 100), newSpeed = Math.round(s.speedFor(preview as ArmorId) * 100);
    const oldGuard = Math.round(ARMOR[s.armor].guard * 100), newGuard = Math.round(ARMOR[preview as ArmorId].guard * 100);
    f.text(`SPD ${oldSpeed}% > ${newSpeed}%`, equip.x + 3, detailY + 19, newSpeed >= oldSpeed ? "#8dff9a" : "#ff9b87");
    const guard = `GUARD ${oldGuard}% > ${newGuard}%`;
    f.text(guard, equip.x + equip.w - 3 - textWidth(guard), detailY + (equip.w < 160 ? 27 : 19), newGuard >= oldGuard ? "#8dff9a" : "#ff9b87");
  } else if (items.length === 1) {
    detail(weaponSlot ? "FORGE AT TORIN OR FELL A TITAN" : "ARMOR UNLOCKS AFTER NIGHT 1", detailY + 17, "#a7b6d8");
  }
  if (preview) f.pill(equip, fit(`EQUIP ${item.name.toUpperCase()}`), { active: true, border: spec.accent });
  else f.textC("CURRENTLY EQUIPPED", center, equip.y + 8, "#8b98bc");
}

export function drawTitle(f: PanelsFrame): void {
  const s = f.sim;
  const frameRect = hudFrame(s.hud, f.W, f.H);
  const cx = frameRect.content.cx;
  const top = Math.max(frameRect.top.y + 10, 14);

  f.band(top - 4, 42, 0.68);
  f.textC("A LITTLE FIRE", cx, top + 2, "#ffb347", 2);
  f.textC("CHOP BY DAY · DEFEND THE FLAME BY NIGHT", cx, top + 20, "#fff2a0");
  f.textC("KEEP CAMP STACKS LIT · SEEK RIM EVENTS BY DAY", cx, top + 29, "#a8e05f");

  const cards = s.classCardRects();
  // Dim only the bottom dock so the world action above stays visible.
  f.rect(0, cards[0].y - 8, f.W, f.H - (cards[0].y - 8), INK, 0.55);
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
    f.textC(spec.name, c.x + c.w / 2, c.y + 6, sel ? spec.accent : "#ffffff");

    const ix = c.x + c.w / 2, iy = c.y + 22;
    drawClassEmblem(f, c.id, ix, iy);
    if (mastered) drawMasteryWreath(f, ix, iy);

    const stat = c.id === "range" ? "LONG RANGE" : c.id === "magic" ? "AOE MAGIC" : c.id === "keeper" ? "SKY BOLTS" : "FAST CHOP";
    f.textC(stat, c.x + c.w / 2, c.y + 35, sel ? spec.accent : "#8b98bc");
  }

  const sb = s.startButtonRect();
  const pointer = s.inputMode === "pointer";
  const saved = s.savedRun;
  const startLabel = s.confirmNewRun ? "SURE?"
    : saved ? "NEW RUN" : pointer ? "SPARK THE FIRE" : "TAP TO SPARK THE FIRE";
  f.bevelButton(sb, startLabel, {
    shape: "chamfer",
    bg: s.confirmNewRun ? "#84263e" : saved ? "#3a2a22" : "#8c4418",
    accent: s.confirmNewRun ? "#ff5e8a" : "#ffb347",
    fg: "#fff2a0",
    keyBadge: pointer && !saved ? "SPC" : null,
    // With a saved run waiting, CONTINUE is the button that pulses.
    pulse: !saved && ((s.t >> 4) & 1) === 1,
    depth: 3,
  });

  const cb = s.continueButtonRect();
  if (saved && cb) {
    // The class too, when it fits beside the key badge.
    // Pressed once, the run stands behind the title: the button now plays it.
    const verb = s.previewingSave ? "PLAY" : "CONTINUE";
    const full = `${verb} · DAY ${saved.day} · ${HERO_SPECS[saved.heroClass].name}`;
    const label = textWidth(full) + (pointer ? 22 : 0) <= cb.w - 10 ? full : `${verb} · DAY ${saved.day}`;
    f.bevelButton(cb, label, {
      shape: "chamfer",
      bg: "#8c4418",
      accent: "#ffb347",
      fg: "#fff2a0",
      keyBadge: pointer ? "ENT" : null,
      pulse: ((s.t >> 4) & 1) === 1,
      depth: 3,
    });
  }

  // One line above the dock: the start-over warning, an old save's notice, or the best score.
  const noteY = cards[0].y - 16;
  if (saved && s.confirmNewRun) {
    f.textC(`YOUR DAY ${saved.day} RUN WILL BE LOST`, cx, noteY, "#ff5e8a");
  } else if (s.saveNotice) {
    f.textC(s.saveNotice, cx, noteY, "#ffab82");
  } else {
    const vt = s.valhallaToggleRect();
    if (vt) {
      // Valhalla reached once: the toggle sits right, the best score left.
      if (s.best > 0) f.text(`BEST ${s.best}`, cards[0].x, noteY, "#c7d4e6");
      // Red: Valhalla is the harder game.
      f.pill(vt, s.valhallaMode ? "VALHALLA · ON" : "VALHALLA · OFF", {
        active: s.valhallaMode, activeBg: "#a3243c", activeFg: "#ffe0e6", bg: "#3a1a22",
        border: s.valhallaMode ? "#ff5e8a" : "#7a3a48",
      });
    } else if (s.best > 0) {
      f.textC(`BEST ${s.best}`, cx, noteY, "#c7d4e6");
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
    s.inputMode === "pointer" ? "RETRY" : "TAP TO RETRY",
    { shape: "chamfer", bg: "#84263e", accent: "#ff5e8a", fg: "#ffffff", keyBadge: s.inputMode === "pointer" ? "SPC" : null, pulse: ((s.t >> 4) & 1) === 1, depth: 3 },
  );
}
