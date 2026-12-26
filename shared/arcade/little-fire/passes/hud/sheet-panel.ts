/**
 * Character sheet modal (`C` or `HERO` button): Hero stats & class skills,
 * Gear fitting room & relics, and Camp status switcher.
 */
import { drawSettingsRow } from "./settings-panel";
import { ADVANCE, textWidth, wrap } from "../../../pixel/font";
import { arcadeFx } from "../../../pixel/fx-settings";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import type { Rect } from "../../../pixel/ui";
import { actForDay, ACTS } from "../../acts";
import { gearBase, isWeapon, legendaryPerk, RARITY_COLOR } from "../../equipment";
import { HERO_SPECS } from "../../models";
import { OATH_BY_ID } from "../../oaths";
import { MAX_RELICS, RELIC_BY_ID, relicColor } from "../../relics";
import type { LittleFireSim } from "../../sim";
import { CLASS_SKILLS, skillTier } from "../../skills";
import { drawCaveMap } from "../cave/traps-map";
import { drawEquipmentIcon, drawRelicIcon } from "./gear-icons";
import { drawMap } from "./map-panel";
import { drawCharacterFrame, drawStatChip, type PanelsFrame } from "./panels";

/** Unified pause menu / character sheet (`C`, `Y`, or Siri Remote Play/Pause): Hero, Gear, Camp, Map, and Graphics. */
export function drawCharacterSheet(f: PanelsFrame): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const accent = s.cave ? "#a8d7ff" : spec.accent;
  const layout = s.sheetLayout();
  const hasViewport = s.sheetTab === "hero" || s.sheetTab === "equipment" || s.sheetTab === "camp";

  drawCharacterFrame(f, layout, accent, hasViewport);
  const tabs = [
    ["hero", layout.hero, "HERO"], ["equipment", layout.equipment, "GEAR"],
    ["camp", layout.camp, "CAMP"], ["map", layout.map, "MAP"], ["graphics", layout.graphics, "GFX"],
  ] as const;
  for (const [id, rect, label] of tabs) {
    if (!rect) continue;
    const active = s.sheetTab === id;
    const focused = active && s.sheetTabFocus;
    f.pill(rect, label, { active, border: focused ? "#fff2a0" : accent });
    if (focused) f.strokeRect(rect.x - 1, rect.y - 1, rect.w + 2, rect.h + 2, "#fff2a0");
  }
  // Bumper hints in the tab row (the layout makes room with a gamepad): LB to the previous tab, RB to the next.
  for (const [rect, label] of [[layout.lb, "LB"], [layout.rb, "RB"]] as const) {
    if (rect) f.textC(label, rect.x + Math.round(rect.w / 2), rect.y + Math.round((rect.h - 6) / 2), "#8b98bc");
  }
  f.pill(layout.close, s.controllerMode === "remote" ? "<" : s.controllerConnected ? "B" : "X", { border: "#657495" });

  if (s.sheetTab === "equipment") drawEquipment(f, layout);
  else if (s.sheetTab === "camp") drawCampSheet(f);
  else if (s.sheetTab === "map") {
    if (s.cave) drawCaveMap(f, s.cave, true);
    else drawMap(f, true);
  } else if (s.sheetTab === "graphics") {
    drawGraphicsTab(f, layout);
  } else {
    drawHeroSheet(f, layout);
  }
}

function drawGraphicsTab(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const fx = arcadeFx();
  const { panel, equip, graphicsRows, wide } = layout;
  if (wide) {
    f.textC("GRAPHICS & AUDIO", panel.x + Math.round((equip.x - panel.x) / 2), layout.hero.y + 8, "#fff2a0");
  }
  for (const row of graphicsRows) drawSettingsRow(f, row, !s.sheetTabFocus && s.settingsFocus === row.index, fx);
  if (layout.caveExit) {
    const r = layout.caveExit;
    const focused = !s.sheetTabFocus && s.settingsFocus === graphicsRows.length;
    f.rect(r.x, r.y, r.w, r.h, focused ? "#6c2438" : "#3a2230", 0.94);
    f.strokeRect(r.x, r.y, r.w, r.h, focused ? "#ff5e8a" : "#b198c4");
    const label = PixelPainter.clip("EXIT CAVERN (SEALS UNTIL DAWN)", Math.max(1, Math.floor((r.w - 10) / ADVANCE)));
    f.textC(label, r.x + Math.round(r.w / 2), r.y + Math.floor((r.h - 6) / 2), focused ? "#ffffff" : "#f4d4d8");
  }
  const hint = s.controllerMode === "remote"
    ? "SWIPE / RING · OK CHANGE · BACK CLOSE"
    : s.controllerConnected
      ? "L-STICK · A CHANGE · LB/RB TABS · B CLOSE"
      : "ARROWS / CLICK TO CHANGE · TAB TABS · ESC CLOSE";
  f.textC(hint, panel.x + Math.round(panel.w / 2), panel.y + panel.h - 11, "#8b98bc");
}

/** The shade behind a line along the window's top or bottom, as wide as the opening it lies in and down to its end. */
function captionBand(f: PanelsFrame, win: Rect, opening: Rect, side: "top" | "bottom", h: number, alpha: number): void {
  const top = side === "top" ? win.y : win.y + win.h - h;
  const bottom = side === "top" ? win.y + h : opening.y + opening.h;
  f.rect(opening.x, top, opening.w, bottom - top, INK, alpha);
}

/** The HERO tab: live 3D portrait in the window, scannable stats, class skills, gear summary, and oaths. */
function drawHeroSheet(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { panel, window: win, opening, equip, slots, wide } = layout;
  const colX = equip.x, colW = equip.w;
  const bottomY = panel.y + panel.h - 8;
  const fit = (text: string, width = colW - 8) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  const act = actForDay(s.day);
  const actLabel = act ? `ACT ${act.numeral} · ${act.name} · DAY ${s.day}` : `VALHALLA · DAY ${s.day}`;
  const actColor = act ? act.accent : "#ff7a95";

  if (win.h >= 38) {
    captionBand(f, win, opening, "top", 14, 0.65);
    f.textC(fit(`${spec.name} · LEVEL ${s.heroLevel}`, win.w - 8), win.x + win.w / 2, win.y + 5, "#fff2a0");
    captionBand(f, win, opening, "bottom", 14, 0.72);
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
    const guardPct = Math.round(s.guardFor(s.armor) * 100);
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
  const { cards, x, w, detailY, window: win, opening } = s.campLayout();
  const site = s.selectedCamp;
  const cx = x + w / 2;
  const fit = (text: string, width = w - 6) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));
  const hasEvent = !!(s.edgeEvent && !s.edgeEvent.claimed);
  const showEventBanner = !s.cave && hasEvent && win.h >= 44;

  if (!s.cave && win.h >= 30) {
    captionBand(f, win, opening, "top", 14, 0.72);
    const heading = site.wanderer ? `${site.name} · ${site.wanderer.zoneLabel}` : site.nomad ? "BRAM · RIM PEDDLER" : "THE LITTLE FIRE";
    f.textC(fit(heading, win.w - 8), win.x + win.w / 2, win.y + 5, site.accent);
    if (!site.known) f.textC("CAMP NOT YET FOUND", win.x + win.w / 2, win.y + win.h / 2, "#8b98bc");
    if (showEventBanner && s.edgeEvent) {
      captionBand(f, win, opening, "bottom", 14, 0.8);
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

/** The live fitting room: inspect a choice before committing it, or read carried relics. */
function drawEquipment(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const { window: win, opening, slots, items, relicRows, equip, detailY } = layout;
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
    captionBand(f, win, opening, "top", 14, 0.65);
    f.textC(fit(`${spec.name} · LEVEL ${s.heroLevel}`, win.w - 8), win.x + win.w / 2, win.y + 5, "#fff2a0");
    if (preview) {
      const item = gearBase(s.heroClass, preview);
      captionBand(f, win, opening, "bottom", 15, 0.78);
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
  const item = gearBase(s.heroClass, selected);
  items.forEach(row => {
    const active = row.id === selected;
    const color = RARITY_COLOR[s.gearRolls[row.id]?.rarity ?? "common"];
    const cy = Math.round(row.y + row.h / 2);
    const info = gearBase(s.heroClass, row.id);
    const grid = row.w < equip.w;
    const label = row.id === worn && !grid ? "EQUIPPED" : "";
    const labelWidth = label ? textWidth(label) + 6 : 0;
    const name = info.name.toUpperCase();
    const stack = !grid && row.h >= 19 && textWidth(name) + labelWidth > row.w - 27;
    const nameWidth = row.w - 27 - (grid && row.id === worn ? 8 : stack ? 0 : labelWidth);
    f.bevelPanel(row, { bg: active ? "#2b354c" : "#182136", border: active ? "#fff2a0" : color, shadow: false });
    drawEquipmentIcon(f, s.heroClass, row.id, row.x + 11, cy);
    if (grid && row.h >= 19) {
      const lines = wrap(name, Math.max(1, Math.floor(nameWidth / ADVANCE))).slice(0, 2);
      lines.forEach((line, i) => f.text(line, row.x + 22, cy - (lines.length > 1 ? 6 : 2) + i * 8, color));
    } else {
      f.text(fit(name, nameWidth), row.x + 22, cy - (stack ? 7 : 2), color);
      if (label) f.text(label, stack ? row.x + 22 : row.x + row.w - labelWidth, cy + (stack ? 2 : -2), "#8dff9a");
    }
    if (grid && row.id === worn) f.circle(row.x + row.w - 7, cy, 2, "#8dff9a");
  });

  detail(item.effect.toUpperCase(), detailY, "#c7d4e6");
  const roll = s.gearRolls[selected];
  if (roll) {
    const source = roll.rarity === "legendary" ? legendaryPerk(s.heroClass, selected) : "CAVE FIND";
    f.textC(fit(`${roll.rarity.toUpperCase()} · ${source}`), center, detailY + 16, RARITY_COLOR[roll.rarity]);
  } else {
    const source = selected === "forge" ? "TORIN OR SURFACE TITAN" : selected === "trailcoat" ? "DAY 3 REWARD"
      : selected === "hearthplate" ? "EARLIER RUN REWARD" : "STARTING GEAR";
    const hint = items.length === 1 ? (weaponSlot ? "TORIN · TITANS · CAVE CACHES" : "CAVE CACHES · TRAILCOAT DAY 3") : source;
    f.textC(fit(hint), center, detailY + 16, "#a7b6d8");
  }
  if (isWeapon(selected)) {
    const damage = s.attackDamageFor(selected);
    const comparison = preview ? `ATK ${s.heroAttackDamage} > ${damage}` : `ATK ${damage}`;
    const delay = (s.attackDelayFor(selected) / 60).toFixed(2);
    const reach = roll?.affix === "reach" ? " · +12 REACH" : "";
    f.textC(fit(`${comparison} · ${delay}S${reach}`), center, detailY + 26, "#fff2a0");
  } else {
    const speed = Math.round(s.speedFor(selected) * 100), guard = Math.round(s.guardFor(selected) * 100);
    const oldSpeed = Math.round(s.heroSpeedMult * 100), oldGuard = Math.round(s.guardFor(s.armor) * 100);
    const stats = preview ? `SPD ${oldSpeed}>${speed}% · GRD ${oldGuard}>${guard}%` : `SPD ${speed}% · GUARD ${guard}%`;
    f.textC(fit(stats), center, detailY + 26, "#fff2a0");
  }
  if (preview) f.pill(equip, fit(`EQUIP ${item.name.toUpperCase()}`), { active: true, border: spec.accent });
  else f.textC("CURRENTLY EQUIPPED", center, equip.y + 8, "#8b98bc");
}
