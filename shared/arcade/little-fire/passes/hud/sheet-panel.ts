/** The menu's pages: HERO (portrait, gear and skills), WORLD (`map-panel.ts`) and SETTINGS. */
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
import { heroSkillY, SKILL_H, STAT_H } from "../../systems/sheet";
import { drawCaveMap } from "../cave/traps-map";
import { drawEquipmentIcon, drawRelicIcon } from "./gear-icons";
import { drawWorld } from "./map-panel";
import { drawCharacterFrame, drawStatChip, type PanelsFrame } from "./panels";

type Layout = ReturnType<LittleFireSim["sheetLayout"]>;
const fitTo = (text: string, width: number) => PixelPainter.clip(text, Math.max(1, Math.floor(width / ADVANCE)));

/** The menu (`C`, `Y`, or Siri Remote Play/Pause). */
export function drawCharacterSheet(f: PanelsFrame): void {
  const s = f.sim;
  const accent = s.cave ? "#a8d7ff" : HERO_SPECS[s.heroClass].accent;
  const layout = s.sheetLayout();
  drawCharacterFrame(f, layout, accent);
  for (const [id, label] of [["hero", "HERO"], ["world", "WORLD"], ["settings", "SETTINGS"]] as const) {
    const rect = layout[id];
    if (!rect) continue;
    const active = s.sheetTab === id;
    const focused = active && s.sheetTabFocus;
    f.pill(rect, label, { active, border: focused ? "#fff2a0" : accent });
    if (focused) f.strokeRect(rect.x - 1, rect.y - 1, rect.w + 2, rect.h + 2, "#fff2a0");
  }
  for (const [rect, label] of [[layout.lb, "LB"], [layout.rb, "RB"]] as const) {
    if (rect) f.textC(label, rect.x + Math.round(rect.w / 2), rect.y + Math.round((rect.h - 6) / 2), "#8b98bc");
  }

  if (s.sheetTab === "world") {
    if (s.cave) drawCaveMap(f, s.cave);
    else drawWorld(f);
  } else if (s.sheetTab === "settings") drawSettings(f, layout);
  else drawHero(f, layout);

  if (layout.back) f.bevelButton(layout.back, "< STATS", { bg: "#263d66", accent: "#6ea6f0", depth: 3 });
  const key = s.controllerMode === "gamepad" ? "B: " : s.controllerMode === "remote" ? "BACK: " : s.inputMode === "pointer" ? "ESC: " : "";
  f.bevelButton(layout.close, `${key}BACK TO GAME`, { bg: "#6c3f1c", accent: "#ffb347", fg: "#fff2a0", depth: 3 });
}

function drawSettings(f: PanelsFrame, layout: Layout): void {
  const s = f.sim;
  const fx = arcadeFx();
  // On touch nothing is chosen until a finger changes it, so no row looks picked.
  const shows = !s.sheetTabFocus && (s.controllerConnected || s.inputMode === "pointer");
  for (const row of layout.settingRows) drawSettingsRow(f, row, shows && s.settingsFocus === row.index, fx);
  const r = layout.caveExit;
  if (!r) return;
  const focused = shows && s.settingsFocus === layout.settingRows.length;
  f.rect(r.x, r.y, r.w, r.h, focused ? "#6c2438" : "#3a2230", 0.94);
  f.strokeRect(r.x, r.y, r.w, r.h, focused ? "#ff5e8a" : "#b198c4");
  f.textC(fitTo("LEAVE THE CAVE (SHUT UNTIL DAWN)", r.w - 10), r.x + Math.round(r.w / 2), r.y + Math.floor((r.h - 6) / 2), focused ? "#ffffff" : "#f4d4d8");
}

/** The shade behind a line along the window's top or bottom, as wide as the opening it lies in and down to its end. */
function captionBand(f: PanelsFrame, win: Rect, opening: Rect, side: "top" | "bottom", h: number, alpha: number): void {
  const top = side === "top" ? win.y : win.y + win.h - h;
  const bottom = side === "top" ? win.y + h : opening.y + opening.h;
  f.rect(opening.x, top, opening.w, bottom - top, INK, alpha);
}

/** The HERO page: the live portrait with the gear round it, over the stats and skills or the open slot. */
function drawHero(f: PanelsFrame, layout: Layout): void {
  const s = f.sim;
  const { window: win, opening, wide } = layout;
  const preview = s.gearPreview;
  if (win.h) {
    const act = actForDay(s.day);
    const two = wide || win.h >= 130;
    captionBand(f, win, opening, "bottom", two ? 23 : 13, 0.72);
    const cx = win.x + win.w / 2, name = `${HERO_SPECS[s.heroClass].name} · LEVEL ${s.heroLevel}`;
    if (two) f.textC(fitTo(act ? `DAY ${s.day} · ${act.name}` : `DAY ${s.day} · VALHALLA`, win.w - 8), cx, win.y + win.h - 9, act?.accent ?? "#ff7a95");
    f.textC(fitTo(preview ? `TRYING ON · ${gearBase(s.heroClass, preview).name.toUpperCase()}` : two ? name : `${name} · DAY ${s.day}`, win.w - 8),
      cx, win.y + win.h - (two ? 18 : 9), "#fff2a0");
  }
  drawSlots(f, layout);
  if (s.gearOpen) drawOpenSlot(f, layout);
  else drawStats(f, layout);
}

/** What the hero wears and carries, each in its box; a dot marks a slot with something better in the pack. */
function drawSlots(f: PanelsFrame, { slots, beside }: Layout): void {
  const s = f.sim;
  const picks = s.gearOpen || (!s.sheetTabFocus && (s.controllerConnected || s.inputMode === "pointer"));
  for (const { id, box, named } of slots) {
    const chosen = picks && s.gearSlot === id;
    const relic = id.startsWith("relic") ? s.relics[Number(id.slice(5))] : undefined;
    const cx = box.x + Math.floor(box.w / 2), cy = box.y + Math.floor(box.h / 2);
    const worn = id === "weapon" ? s.weapon : id === "armor" ? s.armor : null;
    const color = worn ? RARITY_COLOR[s.gearRolls[worn]?.rarity ?? "common"] : relic ? relicColor(relic.id) : "#657495";
    f.rect(box.x, box.y, box.w, box.h, chosen ? "#2b354c" : "#0b0f1a", beside ? 0.82 : 1);
    f.strokeRect(box.x, box.y, box.w, box.h, chosen ? "#fff2a0" : color);
    if (worn) drawEquipmentIcon(f, s.heroClass, worn, cx, cy);
    else if (relic) drawRelicIcon(f, relic.id, cx, cy);
    else f.circle(cx, cy, 3, "#36445e", 1, true);
    if ((id === "weapon" || id === "armor") && s.betterGear(id)) {
      f.circle(box.x + box.w - 1, box.y + 1, 3, INK);
      f.circle(box.x + box.w - 1, box.y + 1, 2, "#8dff9a");
    }
    if (!named) continue;
    const label = id === "weapon" ? "WEAPON" : id === "armor" ? "ARMOR" : relic ? "RELIC" : "EMPTY";
    const lw = textWidth(label), lx = clamp(Math.round(cx - lw / 2), box.x - 6, box.x + box.w + 6 - lw);
    f.rect(lx - 1, box.y + box.h + 1, lw + 1, 7, INK, 0.7);
    f.text(label, lx, box.y + box.h + 2, chosen ? "#fff2a0" : "#d6e0f2", 1, null);
  }
}

/** What to do next, health, stats, the class's skills, and Valhalla's oaths. */
function drawStats(f: PanelsFrame, layout: Layout): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { body, next } = layout;
  const colX = body.x, colW = body.w, bottomY = body.y + body.h;
  const fit = (text: string, width = colW - 8) => fitTo(text, width);
  if (next) {
    const step = s.nextStep!;
    f.bevelPanel(next, { bg: "#26202c", border: step.color, shadow: false });
    f.text("DO THIS NEXT", next.x + 6, next.y + 4, "#b8a99a");
    f.text(fit(step.text, next.w - 18), next.x + 6, next.y + 13, step.color);
    f.text(">", next.x + next.w - 8, next.y + 9, step.color);
  }
  let y = heroSkillY(body, !!next, 0) - 22 - (STAT_H + 3) * 2;

  const hpFrac = clamp(s.hero.hp / Math.max(1, s.hero.maxHp), 0, 1);
  const hpText = `${Math.ceil(s.hero.hp)}/${s.hero.maxHp}`;
  const barX = colX + textWidth("HEALTH") + 5;
  const barW = Math.max(20, colX + colW - textWidth(hpText) - 5 - barX);
  f.text("HEALTH", colX, y, "#c7e4ff");
  f.rect(barX, y, barW, 6, INK);
  f.rect(barX + 1, y + 1, Math.round((barW - 2) * hpFrac), 4, hpFrac > 0.5 ? "#8dff9a" : hpFrac > 0.25 ? "#ffb347" : "#ff4d6d");
  f.text(hpText, colX + colW - textWidth(hpText), y, "#c7e4ff");
  y += 11;

  const chipW = Math.floor((colW - 3) / 2);
  const speed = Math.round((s.heroSpeedMult - 1) * 100), guard = Math.round(s.guardFor(s.armor) * 100);
  ([
    ["DAMAGE", `${s.heroAttackDamage}`, "#fff2a0"], ["CHOPPING", `${s.heroChopDamage}`, "#a8e05f"],
    ["SPEED", speed ? `${speed > 0 ? "+" : ""}${speed}%` : "NORMAL", "#c7e4ff"], ["ARMOR", guard ? `-${guard}% HARM` : "NONE", "#8dff9a"],
  ] as const).forEach(([label, value, color], i) => {
    const left = i % 2 === 0;
    drawStatChip(f, left ? colX : colX + chipW + 3, y + (i >> 1) * (STAT_H + 3), left ? chipW : colW - chipW - 3, STAT_H, label, value, color);
  });
  y = heroSkillY(body, !!next, 0);
  if (y + SKILL_H <= bottomY) f.text("SKILLS", colX, y - 9, "#8b98bc");

  // Class skills: one slot per act, I to III.
  const have = skillTier(s.day);
  const skillH = SKILL_H;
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
    f.text(fit(skill.name, slot.w - 22 - freshW), slot.x + 19, nameY, owned ? "#ecf2ff" : "#7683a5");
    const line = owned ? skill.line : `COMES ON DAY ${ACTS[i].firstDay}`;
    f.text(fit(line, slot.w - 22), slot.x + 19, lineY, owned ? "#c7d4e6" : "#7683a5", 1, null);
    if (fresh && ((s.t >> 4) & 1) === 0) {
      const tw = textWidth("NEW") + 6;
      f.rect(slot.x + slot.w - tw - 3, slot.y + 3, tw, 9, "#fff2a0");
      f.text("NEW", slot.x + slot.w - tw, slot.y + 5, INK, 1, null);
    }
    y += skillH + 3;
  });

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
    f.textC(fit(`THE FIRE TAKES ${Math.round(s.hearthWard * 100)}% LESS HARM`), colX + colW / 2, bottomY - 6, "#ffd58c");
  }
}

/** The open slot: try a choice on before putting it on, or read the relics. */
function drawOpenSlot(f: PanelsFrame, layout: Layout): void {
  const s = f.sim;
  const { items, relicRows, equip, detailY } = layout;
  const spec = HERO_SPECS[s.heroClass];
  const selected = s.gearChoice;
  const preview = s.gearPreview;
  const relicSlot = s.gearSlot.startsWith("relic");
  const center = equip.x + equip.w / 2;
  const fit = (text: string, width = equip.w - 8) => fitTo(text, width);
  const detail = (line: string, y: number, color: string) => {
    wrap(line, Math.max(1, Math.floor((equip.w - 8) / ADVANCE))).slice(0, 2)
      .forEach((row, i) => f.textC(row, center, y + i * 8, color));
  };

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
    const line = relic ? RELIC_BY_ID[relic.id].lines[relic.level - 1] : "FIND RELICS IN CAVE CHESTS";
    detail(line, detailY + 5, "#c7d4e6");
    f.textC(`${s.relics.length} OF ${MAX_RELICS} RELICS CARRIED`, center, equip.y + 7, "#8b98bc");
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
    const label = row.id === worn && !grid ? "WORN" : "";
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
    const source = selected === "forge" ? "FROM TORIN OR A TITAN" : selected === "trailcoat" ? "FROM DAY 3"
      : selected === "hearthplate" ? "FROM AN EARLIER RUN" : "YOU STARTED WITH THIS";
    const hint = items.length === 1 ? (weaponSlot ? "FIND MORE FROM TORIN, TITANS AND CAVES" : "FIND MORE IN CAVES, AND ON DAY 3") : source;
    f.textC(fit(hint), center, detailY + 16, "#a7b6d8");
  }
  // What changes, for the better in green and the worse in red.
  const stats: [string, number, number, string][] = isWeapon(selected)
    ? [["DAMAGE", s.heroAttackDamage, s.attackDamageFor(selected), ""],
      ["HITS A MINUTE", Math.round(3600 / s.attackDelayFor(s.weapon)), Math.round(3600 / s.attackDelayFor(selected)), ""]]
    : [["SPEED", Math.round(s.heroSpeedMult * 100), Math.round(s.speedFor(selected) * 100), "%"],
      ["LESS HARM", Math.round(s.guardFor(s.armor) * 100), Math.round(s.guardFor(selected) * 100), "%"]];
  const parts = stats.map(([label, now, then, unit]) => ({
    text: `${label} ${preview && then !== now ? `${now} > ${then}` : then}${unit}`,
    color: !preview || then === now ? "#c7d4e6" : then > now ? "#8dff9a" : "#ff6b84",
  }));
  let x = Math.round(center - (parts.reduce((w, part) => w + textWidth(part.text), 0) + 10) / 2);
  for (const part of parts) {
    f.text(part.text, x, detailY + 26, part.color);
    x += textWidth(part.text) + 10;
  }
  if (preview) f.pill(equip, fit(`PUT ON ${item.name.toUpperCase()}`), { active: true, border: spec.accent });
  else f.textC(s.gearSlot === "weapon" ? "IN YOUR HANDS NOW" : "YOU ARE WEARING THIS", center, equip.y + 8, "#8b98bc");
}
