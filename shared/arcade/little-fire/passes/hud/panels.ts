/**
 * Full panels over the world: map, character sheet, title and game over.
 */
import { ADVANCE, textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import { ARMOR, WEAPONS } from "../../equipment";
import { HERO_SPECS } from "../../models";
import { type LittleFireSim, WORLD_R } from "../../sim";
import type { FrameCtx } from "../frame";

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

  // 5. Campfire & light radius ring
  const [fx, fy] = at(s.fire.x, s.fire.y);
  if (s.fire.lit) {
    f.circle(fx, fy, Math.max(4, Math.round(s.fireLightRadius * scale)), "#ffb347", 0.5, true);
  }
  f.circle(fx, fy, 3, s.fire.lit ? "#ffb347" : "#8b98bc");

  // 6. Four Wanderer NPC Fires, their upgrade levels & wood stack status
  for (const n of s.npcs) {
    const [nx, ny] = at(n.fireX, n.fireY);
    f.circle(nx, ny, 2.5, n.accent);
    const tag = n.level > 0 ? `${n.name} L${n.level}` : n.name;
    f.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);
  }

  // 6b. Daytime edge event beacon & Bram the Rim Peddler
  for (const entrance of s.caveEntrances) {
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
  if (s.rimNomad) {
    const nm = s.rimNomad;
    const [nx, ny] = at(nm.fireX, nm.fireY);
    f.circle(nx, ny, 3, nm.accent);
    f.px(nx, ny, "#ffe066", 2);
    f.textC("BRAM", clamp(nx, cx - R + 14, cx + R - 14), ny - 9, nm.accent);
  }

  // 7. Night enemies (red dots; pulsing crimson/gold square for bosses)
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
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
  const frameRect = hudFrame(s.hud, f.W, f.H);
  const spec = HERO_SPECS[s.heroClass];
  const layout = s.sheetLayout();
  const { x: mx, y: my, w: mw, h: mh } = layout.panel;

  f.rect(0, 0, f.W, f.H, INK, 0.72);
  f.bevelPanel(layout.panel, { bg: "#11192c", border: spec.accent, accentBar: spec.accent });
  f.pill(layout.hero, "HERO", { active: s.sheetTab === "hero", border: spec.accent });
  f.pill(layout.equipment, "EQUIPMENT", { active: s.sheetTab === "equipment", border: spec.accent });
  f.pill(layout.close, "CLOSE", { border: "#657495" });
  if (s.sheetTab === "equipment") {
    drawEquipment(f, layout);
    return;
  }

  f.textC(`${spec.name} · LEVEL ${s.heroLevel}`, frameRect.content.cx, my + 33, spec.accent);
  f.textC(`DAY ${s.day} · HP ${Math.ceil(s.hero.hp)}/${s.hero.maxHp} · PACK ${s.hero.wood}/${s.hero.maxWood}`, frameRect.content.cx, my + 43, "#c7e4ff");

  const atkDmg = s.heroAttackDamage;
  const chopDmg = s.heroChopDamage;
  const spdPct = Math.round(s.heroSpeedMult * 100);
  f.textC(`ATK ${atkDmg} · CHOP ${chopDmg} · SPD ${spdPct}% · MAXFIRE ${s.fire.maxFuel}`, frameRect.content.cx, my + 53, "#fff2a0");
  // The class skills the acts have brought so far (`skills.ts`).
  const skills = s.skills.map(k => k.name).join(" · ");
  f.textC(PixelPainter.clip(skills, Math.floor((mw - 12) / ADVANCE)), frameRect.content.cx, my + 63, "#8ff0d8");
  f.line(mx + 6, my + 72, mx + mw - 6, my + 72, "#273356");

  f.text("CAMP CRAFTS (STACK DECAY / TOP UP 1W)", mx + 8, my + 77, "#8b98bc");
  let y = my + 88;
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
  f.textC(`METEOR ${s.boons.meteor} · WAY ${s.boons.waystone} · HEART ${s.boons.heartwood} · WISP ${s.boons.lantern}`, frameRect.content.cx, y + 17, "#a8f4e8");
  const evLine = s.edgeEvent
    ? `ACTIVE EVENT: ${s.edgeEvent.title} (${s.edgeEvent.dirLabel})`
    : `DAYTIME RIM EVENTS CLAIMED: ${s.edgeEventsClaimed}`;
  f.textC(PixelPainter.clip(evLine, Math.floor((mw - 12) / 4)), frameRect.content.cx, y + 28, s.edgeEvent ? s.edgeEvent.accent : "#c7d4e6");
  if (s.hearthWard > 0) {
    f.textC(`HEARTH WARD · ${Math.round(s.hearthWard * 100)}% LESS FIRE DAMAGE`, frameRect.content.cx, my + mh - 15, "#ffd58c");
  }
  if (s.rimNomad && my + mh - (y + 39) >= 16) {
    const pedLine = `PEDDLER (${s.rimNomad.dirLabel}): ${s.rimNomad.tradedToday ? "TRADED TODAY" : `${s.rimNomad.offerLabel} ${s.rimNomad.offerCost}W`}`;
    f.textC(PixelPainter.clip(pedLine, Math.floor((mw - 12) / 4)), frameRect.content.cx, y + 37, s.rimNomad.accent);
  }
}

export function drawEquipment(f: PanelsFrame, layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
  const s = f.sim;
  const spec = HERO_SPECS[s.heroClass];
  const { x, y, w, h } = layout.panel;
  for (const entry of layout.items) {
    const id = entry.id;
    const weapon = id === "standard" || id === "forge";
    const item = weapon ? WEAPONS[s.heroClass][id] : ARMOR[id];
    const equipped = id === s.weapon || id === s.armor;
    const selected = id === s.selectedItem;
    f.bevelPanel(entry, { bg: selected ? "#2b354c" : "#182136", border: selected ? spec.accent : "#36445e", shadow: false });
    f.text(item.name.toUpperCase(), x + 14, entry.y + 4, equipped ? "#fff2a0" : "#ecf2ff");
    const tag = equipped ? "EQUIPPED" : weapon ? "WEAPON" : "ARMOR";
    f.text(tag, x + w - 14 - textWidth(tag), entry.y + 4, equipped ? "#fff2a0" : "#a7b6d8");
    f.text(PixelPainter.clip(item.effect.toUpperCase(), Math.max(1, Math.floor((w - 28) / ADVANCE))), x + 14, entry.y + 12, "#c7d4e6");
  }

  const id = s.selectedItem;
  const isCurrent = id === s.weapon || id === s.armor;
  const comparison = id === "standard" || id === "forge"
    ? `ATK ${s.heroAttackDamage} > ${s.attackDamageFor(id)}`
    : `SPD ${Math.round(s.heroSpeedMult * 100)}% > ${Math.round(s.speedFor(id) * 100)}% · GUARD ${Math.round(ARMOR[s.armor].guard * 100)}% > ${Math.round(ARMOR[id].guard * 100)}%`;
  f.textC(comparison, x + w / 2, y + h - 44, "#fff0d3");
  if (isCurrent) f.pill(layout.equip, "EQUIPPED", { border: "#657495" });
  else f.bevelButton(layout.equip, "EQUIP", { bg: "#384660", accent: spec.accent, fg: "#fff2a0", depth: 2 });

  if (s.inputMode === "pointer") {
    f.textC("TAB TO SWITCH · ARROWS TO SELECT", x + w / 2, y + h - 8, "#a7b6d8");
  }
  if (s.caveReward) {
    f.textC(s.caveReward.name.toUpperCase(), x + w / 2, y + 153, "#ffd58c");
    f.textC(s.caveReward.effect.toUpperCase(), x + w / 2, y + 162, "#c7d4e6");
  } else if (s.nightsSurvived === 0) {
    f.textC("ARMOR UNLOCKS AFTER NIGHT 1", x + w / 2, y + 158, "#a7b6d8");
  } else if (!s.hasForgedWeapon) {
    f.textC("FORGE AT TORIN OR FELL A TITAN", x + w / 2, y + 158, "#a7b6d8");
  }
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
    f.circle(ix, iy, 9, spec.cloak, 0.7);
    if (c.id === "range") {
      f.line(ix - 3, iy - 6, ix + 3, iy, spec.accent);
      f.line(ix + 3, iy, ix - 3, iy + 6, spec.accent);
      f.line(ix - 5, iy, ix + 5, iy, "#fff2a0");
    } else if (c.id === "magic") {
      f.line(ix - 4, iy + 5, ix + 3, iy - 4, "#d9b078");
      f.rect(ix + 1, iy - 6, 4, 4, "#2ee6c8");
      f.px(ix - 4, iy - 3, "#2ee6c8", 2);
      f.px(ix + 5, iy + 2, "#a8fff0", 2);
    } else {
      f.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
      f.rect(ix, iy - 5, 5, 4, spec.accent);
    }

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
