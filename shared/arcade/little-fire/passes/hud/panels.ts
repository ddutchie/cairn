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

export function drawMap(f: PanelsFrame): void {
  const s = f.sim;
  const frameRect = hudFrame(s.hud, f.W, f.H);
  const cx = frameRect.content.cx;
  f.rect(0, 0, f.W, f.H, INK, 0.9);

  const top = frameRect.top.y + 28;
  const R = Math.floor(Math.max(48, Math.min((frameRect.content.rx - frameRect.content.lx) / 2 - 10, (frameRect.bottom.y - top - 44) / 2)));
  const cy = top + 12 + R;
  const scale = R / WORLD_R;
  const at = (wx: number, wy: number): [number, number] => [
    Math.round(cx + wx * scale),
    Math.round(cy - wy * scale),
  ];

  f.textC("THE FOREST MAP", cx, top, "#fff2a0");
  f.rect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#111b14");
  f.strokeRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#3a4e3d");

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
    f.rect(bx - 3, by - 4, 6, 8, "#a67140");
  }
  for (const tc of s.torches) {
    const [tx, ty] = at(tc.x, tc.y);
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
  for (const n of s.npcs) {
    if (!n.discovered && !fog.known(n.fireX, n.fireY)) continue;
    const [nx, ny] = at(n.fireX, n.fireY);
    f.circle(nx, ny, 2.5, n.accent);
    const tag = n.level > 0 ? `${n.name} L${n.level}` : n.name;
    f.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);
  }

  // 6b. Daytime edge event beacon & Bram the Rim Peddler
  for (const entrance of s.caveEntrances) {
    if (!fog.known(entrance.x, entrance.y)) continue;
    const [x, y] = at(entrance.x, entrance.y);
    const open = entrance === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
    f.rect(x - 2, y - 2, 5, 5, open ? "#a8d7ff" : "#666981");
    if (open) {
      f.strokeRect(x - 4, y - 4, 9, 9, "#a8eaff");
      f.textC("OPEN CAVE", clamp(x, cx - R + 20, cx + R - 20), y - 12, "#a8eaff");
    }
  }
  if (s.edgeEvent && !s.edgeEvent.claimed) {
    const [ex, ey] = at(s.edgeEvent.x, s.edgeEvent.y);
    const pulse = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
    f.rect(ex - 2 - pulse, ey - 2 - pulse, 5 + pulse * 2, 5 + pulse * 2, s.edgeEvent.accent);
    f.textC(s.edgeEvent.dirLabel, clamp(ex, cx - R + 10, cx + R - 10), ey - 9, s.edgeEvent.accent);
  }
  if (s.rimNomad && fog.known(s.rimNomad.fireX, s.rimNomad.fireY)) {
    const nm = s.rimNomad;
    const [nx, ny] = at(nm.fireX, nm.fireY);
    f.circle(nx, ny, 3, nm.accent);
    f.px(nx, ny, "#ffe066", 2);
    f.textC("BRAM", clamp(nx, cx - R + 14, cx + R - 14), ny - 9, nm.accent);
  }

  // 7. Night enemies (red dots; pulsing crimson/gold square for bosses)
  // Bosses always; the rest only within sight or the fire's light, as on the overlay.
  const lightR = s.fire.lit ? s.fireLightRadius : 0;
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    if (!e.isBoss && (e.x - s.hero.x) ** 2 + (e.y - s.hero.y) ** 2 > FOG_SIGHT * FOG_SIGHT &&
      (e.x - s.fire.x) ** 2 + (e.y - s.fire.y) ** 2 > lightR * lightR) continue;
    const [ex, ey] = at(e.x, e.y);
    if (e.isBoss) {
      const bp = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
      f.rect(ex - 2 - bp, ey - 2 - bp, 4 + bp * 2, 4 + bp * 2, "#ff5a2a");
      f.px(ex, ey, "#fff2a0", 2);
    } else {
      f.px(ex, ey, "#ff4d6d", 2);
    }
  }

  // 8. Hero marker
  const [hx, hy] = at(s.hero.x, s.hero.y);
  const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
  f.circle(hx, hy, 3 + pulse, "#ffffff");
  f.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);

  f.textC(`TREES: ${standing} STANDING · ${regrowing} REGROWING (3D)`, cx, cy + R + 8, "#a8e05f");
  const statusLine = s.edgeEvent
    ? `RIM EVENT (${s.edgeEvent.dirLabel}): ${s.edgeEvent.title}`
    : `UPGRADES: ATK L${s.upgrades.power} · BOOTS L${s.upgrades.boots} · RESIN L${s.upgrades.hearth} · WISP L${s.upgrades.wisp}`;
  f.textC(PixelPainter.clip(statusLine, 54), cx, cy + R + 18, s.edgeEvent ? s.edgeEvent.accent : "#c7e4ff");
  if ((s.t >> 5) & 1) {
    f.textC(s.inputMode === "pointer" ? "PRESS M OR CLICK TO CLOSE" : "TAP TO CLOSE MAP", cx, cy + R + 30, "#ffffff");
  }
}

/** Character sheet modal (`C` or `HERO` button): live hero stats, NPC craft stack bars, and rim boons. */
export function drawCharacterSheet(f: PanelsFrame): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const accent = s.cave ? "#a8d7ff" : spec.accent;
  const layout = s.sheetLayout();

  if (s.sheetTab === "equipment") drawGearFrame(f, layout, accent);
  else {
    f.rect(0, 0, f.W, f.H, INK, 0.72);
    f.bevelPanel(layout.panel, { bg: "#11192c", border: spec.accent, accentBar: spec.accent });
  }
  f.pill(layout.hero, "HERO", { active: s.sheetTab === "hero", border: accent });
  f.pill(layout.equipment, "GEAR", { active: s.sheetTab === "equipment", border: accent });
  f.pill(layout.camp, "CAMP", { active: s.sheetTab === "camp", border: accent });
  f.pill(layout.close, "CLOSE", { border: "#657495" });
  if (s.sheetTab === "equipment") drawEquipment(f, layout);
  else if (s.sheetTab === "camp") drawCampSheet(f, layout);
  else drawHeroSheet(f, layout);
}

/** The HERO tab: who the hero is, where the run stands, the class skills (and those to come), and Valhalla's oaths. */
function drawHeroSheet(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { x: mx, y: my, w: mw, h: mh } = layout.panel;
  const cx = mx + mw / 2;
  const fit = (text: string, pad = 12) => PixelPainter.clip(text, Math.floor((mw - pad) / ADVANCE));

  const y0 = my + 30;
  f.textC(`${spec.name} · LEVEL ${s.heroLevel}`, cx, y0, spec.accent);
  const act = actForDay(s.day);
  f.textC(fit(act ? `ACT ${act.numeral} · ${act.name} · DAY ${s.day}` : `VALHALLA · DAY ${s.day}`), cx, y0 + 9, act ? act.accent : "#ff7a95");

  // Health as a bar, the pack and the hits beneath.
  const hpY = y0 + 20;
  const hpFrac = clamp(s.hero.hp / Math.max(1, s.hero.maxHp), 0, 1);
  const hpText = `${Math.ceil(s.hero.hp)}/${s.hero.maxHp}`;
  const barX = mx + 22, barW = mw - 30 - textWidth(hpText) - 6;
  f.text("HP", mx + 8, hpY, "#c7e4ff");
  f.rect(barX, hpY, barW, 6, INK);
  f.rect(barX + 1, hpY + 1, Math.round((barW - 2) * hpFrac), 4, hpFrac > 0.5 ? "#8dff9a" : hpFrac > 0.25 ? "#ffb347" : "#ff4d6d");
  f.text(hpText, mx + mw - 8 - textWidth(hpText), hpY, "#c7e4ff");
  f.textC(fit(`ATK ${s.heroAttackDamage} · CHOP ${s.heroChopDamage} · SPD ${Math.round(s.heroSpeedMult * 100)}% · PACK ${s.hero.wood}/${s.hero.maxWood}`), cx, hpY + 10, "#fff2a0");
  f.line(mx + 6, hpY + 20, mx + mw - 6, hpY + 20, "#273356");

  // Class skills: one slot per act, I to III. Those still to come are dimmed, with the act that brings them.
  f.text("CLASS SKILLS", mx + 8, hpY + 24, "#8b98bc");
  const have = skillTier(s.day);
  let y = hpY + 34;
  CLASS_SKILLS[s.heroClass].forEach((skill, i) => {
    const owned = i < have;
    const fresh = s.sheetFresh === i + 1;
    const slot = { x: mx + 8, y, w: mw - 16, h: 24 };
    f.bevelPanel(slot, { bg: owned ? "#182136" : "#0f1524", border: fresh ? "#fff2a0" : owned ? spec.accent : "#2a3346", shadow: false });
    f.rect(slot.x + 3, slot.y + 3, 13, 18, owned ? spec.accent : "#2a3346", owned ? 0.9 : 1);
    f.textC(ACTS[i].numeral, slot.x + 9.5, slot.y + 9, owned ? INK : "#5d6886", 1, null);
    f.text(skill.name, slot.x + 21, slot.y + 4, owned ? "#ecf2ff" : "#5d6886");
    const line = owned ? skill.line : `COMES WITH ACT ${ACTS[i].numeral}`;
    f.text(PixelPainter.clip(line, Math.floor((slot.w - 25) / ADVANCE)), slot.x + 21, slot.y + 13, owned ? "#c7d4e6" : "#4a5470", 1, null);
    if (fresh && ((s.t >> 4) & 1) === 0) {
      const tw = textWidth("NEW") + 6;
      f.rect(slot.x + slot.w - tw - 3, slot.y + 3, tw, 9, "#fff2a0");
      f.text("NEW", slot.x + slot.w - tw, slot.y + 5, INK, 1, null);
    }
    y += 27;
  });

  // Valhalla's sworn oaths, and what they add to the score.
  if (s.oaths.length && y + 20 <= my + mh - 8) {
    f.line(mx + 6, y + 1, mx + mw - 6, y + 1, "#4a2430");
    f.text("OATHS SWORN", mx + 8, y + 5, "#ff7a95");
    const mult = `SCORE X${s.scoreMult.toFixed(2)}`;
    f.text(mult, mx + mw - 8 - textWidth(mult), y + 5, "#8dff9a");
    // Whole oath names to a row, never one split across two.
    const perLine = Math.floor((mw - 16) / ADVANCE);
    const rows: string[] = [];
    for (const name of s.oaths.map(id => OATH_BY_ID[id].name)) {
      const last = rows.length ? rows[rows.length - 1] : "";
      if (last && last.length + 3 + name.length <= perLine) rows[rows.length - 1] = `${last} · ${name}`;
      else rows.push(name);
    }
    let ly = y + 15;
    for (const row of rows) {
      if (ly > my + mh - 10) break;
      f.text(row, mx + 8, ly, "#ffb0c0");
      ly += 9;
    }
    y = ly;
  }
  if (s.hearthWard > 0 && y + 6 <= my + mh - 15) {
    f.textC(fit(`HEARTH WARD · ${Math.round(s.hearthWard * 100)}% LESS FIRE DAMAGE`), cx, my + mh - 15, "#ffd58c");
  }
}

/** The CAMP tab: the fire, the camps' crafts and stacks, rim boons and the day's rim news. */
function drawCampSheet(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const { x: mx, y: my, w: mw, h: mh } = layout.panel;
  const cx = mx + mw / 2;
  const fit = (text: string) => PixelPainter.clip(text, Math.floor((mw - 12) / ADVANCE));

  f.textC(`FIRE ${Math.ceil(s.fire.fuel)}/${s.fire.maxFuel} · TORCHES ${s.torches.length}`, cx, my + 30, "#ffb347");
  f.text("CAMP CRAFTS (STACK DECAY / TOP UP 1W)", mx + 8, my + 41, "#8b98bc");
  let y = my + 52;
  const barW = Math.min(62, Math.max(34, mw - 126));
  const barX = mx + mw - barW - 32;
  for (const n of s.npcs) {
    const pct = n.level > 0 ? Math.round((n.stackFuel / Math.max(1, n.stackMax)) * 100) : 0;
    const barCol = pct > 50 ? "#8dff9a" : pct > 25 ? "#ffb347" : "#ff4d6d";
    f.text(`${n.name} L${n.level}/${n.maxLevel}`, mx + 8, y, n.accent);
    f.rect(barX - 1, y, barW + 2, 5, INK);
    if (n.level > 0) {
      f.rect(barX, y + 1, Math.round((barW * clamp(n.stackFuel, 0, n.stackMax)) / Math.max(1, n.stackMax)), 3, barCol);
      f.text(`${pct}%`, barX + barW + 5, y, barCol);
    } else {
      f.text("IDLE", barX + barW + 5, y, "#646e84");
    }
    f.text(n.upgradeLabel.split(" (")[0], mx + 8, y + 8, "#8b98bc", 1, null);
    y += 17;
  }

  f.line(mx + 6, y + 2, mx + mw - 6, y + 2, "#273356");
  f.text("RIM BOONS", mx + 8, y + 7, "#8b98bc");
  f.textC(fit(`METEOR ${s.boons.meteor} · WAY ${s.boons.waystone} · HEART ${s.boons.heartwood} · WISP ${s.boons.lantern}`), cx, y + 17, "#a8f4e8");
  const evLine = s.edgeEvent
    ? `ACTIVE EVENT: ${s.edgeEvent.title} (${s.edgeEvent.dirLabel})`
    : `DAYTIME RIM EVENTS CLAIMED: ${s.edgeEventsClaimed}`;
  f.textC(fit(evLine), cx, y + 28, s.edgeEvent ? s.edgeEvent.accent : "#c7d4e6");
  if (s.rimNomad && my + mh - (y + 39) >= 16) {
    const pedLine = `PEDDLER (${s.rimNomad.dirLabel}): ${s.rimNomad.tradedToday ? "TRADED TODAY" : `${s.rimNomad.offerLabel} ${s.rimNomad.offerCost}W`}`;
    f.textC(fit(pedLine), cx, y + 37, s.rimNomad.accent);
  }
}

/** A class's emblem in a disc of its cloak colour: the bow, the staff or the axe. */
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
  } else {
    f.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
    f.rect(ix, iy - 5, 5, 4, spec.accent);
  }
}

/** Each armor's colours on the hero figure and its slot: body and trim. */
/**
 * The GEAR tab's frame: the sheet with a window cut in it, where the camera
 * stands close on the hero in the world. Everything but the window is dimmed.
 */
function drawGearFrame(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>, accent: string): void {
  const { x, y, w, h } = layout.panel;
  const win = layout.window;
  const bg = f.sim.cave ? "#131a29" : "#11192c";
  // The dim, round the window.
  f.rect(0, 0, f.W, win.y, INK, 0.72);
  f.rect(0, win.y + win.h, f.W, f.H - win.y - win.h, INK, 0.72);
  f.rect(0, win.y, win.x, win.h, INK, 0.72);
  f.rect(win.x + win.w, win.y, f.W - win.x - win.w, win.h, INK, 0.72);
  // The sheet, in four pieces round the window, and its border.
  // The drop shadow, along the right and bottom only, so it never falls on the window.
  f.rect(x + w, y + 3, 2, h, INK, 0.45);
  f.rect(x + 2, y + h, w - 2, 3, INK, 0.45);
  f.rect(x, y, w, win.y - y, bg, 0.96);
  f.rect(x, win.y + win.h, w, y + h - win.y - win.h, bg, 0.96);
  f.rect(x, win.y, win.x - x, win.h, bg, 0.96);
  f.rect(win.x + win.w, win.y, x + w - win.x - win.w, win.h, bg, 0.96);
  f.strokeRect(x, y, w, h, accent);
  f.rect(x + 1, y + 1, w - 2, 2, accent);
  // The window's edge: a dark rim with a soft shade falling inward, so the world reads as set into the sheet.
  for (let i = 0; i < 6; i++) {
    const a = 0.5 * (1 - i / 6);
    f.rect(win.x + i, win.y + i, win.w - i * 2, 1, INK, a);
    f.rect(win.x + i, win.y + win.h - 1 - i, win.w - i * 2, 1, INK, a);
    f.rect(win.x + i, win.y + i + 1, 1, win.h - i * 2 - 2, INK, a);
    f.rect(win.x + win.w - 1 - i, win.y + i + 1, 1, win.h - i * 2 - 2, INK, a);
  }
  f.strokeRect(win.x - 1, win.y - 1, win.w + 2, win.h + 2, "#36445e");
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
    f.bevelPanel(c, {
      bg: sel ? "#1b2838" : "#111829",
      border: sel ? spec.accent : "#3a465e",
      accentBar: sel ? spec.accent : undefined,
    });

    // The class's name, its emblem and what it is good at: the card says each once.
    f.textC(spec.name, c.x + c.w / 2, c.y + 6, sel ? spec.accent : "#ffffff");

    const ix = c.x + c.w / 2, iy = c.y + 22;
    drawClassEmblem(f, c.id, ix, iy);

    const stat = c.id === "range" ? "LONG RANGE" : c.id === "magic" ? "AOE MAGIC" : "FAST CHOP";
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
