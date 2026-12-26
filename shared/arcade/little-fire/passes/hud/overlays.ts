/**
 * 2D marks pinned to the world: health bars, names and dialogue, bridge labels,
 * the NPC trade and unlock cards, the screen after a cavern, and the debug
 * collision overlay.
 */
import { championName } from "../../champions";
import { ADVANCE, textWidth, wrap } from "../../../pixel/font";
import type { Rect } from "../../../pixel/ui";
import type { HudRow } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import type { Cam3D } from "../../../pixel/raster3d";
import { decorRadius } from "../../decor";
import { FOES, titanBrain } from "../../foes";
import { GIANT_RIG_SCALE } from "../../character-rigs";
import { OATH_BY_ID, oathTier, type OathId, type OathTier } from "../../oaths";
import { bridgeBounds, type StoryCard, type NpcUnlock, type RimNomad, type WandererCamp } from "../../sim";
import type { FrameCtx } from "../frame";
import { drawFriendTags, drawKnockdownStars, eachFriend } from "../hero";
import { drawBubbles } from "./felag";
import { drawPointer, drawUsePointer } from "../usable";
import { type ValleyFrame, valleyUsables } from "../usables";

export type OverlaysFrame = Pick<FrameCtx,
  | "H" | "W" | "aoAt" | "bevelButton" | "bevelPanel" | "cam" | "circle" | "fb" | "heightAt" | "heroMove" | "lastWalk"
  | "strokeRect" | "clip" | "line" | "pill" | "px" | "rect" | "rigs" | "sim" | "speechBubble" | "sunExposure" | "text" | "textC"
  | "toScreen2D" | "viewW">;

export function drawEnemyHealthBars(f: OverlaysFrame, cam: Cam3D): void {
  const s = f.sim;
  // Paint danger last, including when a small attacker is behind a giant.
  const alerts: { x: number; y: number; label: string }[] = [];
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.dormant) continue;
    const bar = FOES[e.kind].look.bar;
    const sp = f.toScreen2D(cam, e.x, e.y, e.z + (bar?.z ?? 24) * (e.giant ? GIANT_RIG_SCALE : 1));
    if (!sp) continue;
    const w = bar?.w ?? 16;
    f.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
    f.rect(sp.x - w / 2, sp.y, Math.round((w * e.hp) / e.maxHp), 2, e.isBoss ? "#ff7242" : "#ff4d6d");
    const titan = titanBrain(e);
    const alert = titan?.slamWindup ? "SLAM!" : titan?.chargeTimer ? "CHARGE!" :
      e.caveAttack || e.windup || e.aim || FOES[e.kind].telling?.(e.brain as never) ? "!" : null;
    if (alert) {
      alerts.push({ x: sp.x, y: sp.y - 8, label: alert });
    } else if (e.isBoss) {
      f.textC(e.caveBoss?.name.toUpperCase() ?? e.title ?? "CINDER TITAN", sp.x, sp.y - 8, "#ffb347");
    } else if (e.champion && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 220) {
      f.textC(championName(e.kind, e.champion), sp.x, sp.y - 8, "#ffd27a");
    } else if (e.taskTitle && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 140) {
      f.textC(PixelPainter.clip(e.taskTitle, 14), sp.x, sp.y - 8, e.accent);
    }
  }
  // Backed glyphs stay visible in snow and over bright impact effects.
  for (const { x, y, label } of alerts) {
    const w = textWidth(label);
    f.rect(Math.round(x - w / 2) - 2, y - 1, w + 4, 8, "#501b24");
    f.textC(label, x, y, "#fff2a0");
  }
}

export function drawNpcUnlock(f: OverlaysFrame, { npc, reward }: NpcUnlock, bottom: HudRow): void {
  const w = Math.min(236, bottom.rx - bottom.lx);
  const x = Math.round(bottom.cx - w / 2);
  const chars = Math.max(1, Math.floor((w - 20) / ADVANCE));
  const title = wrap(`${npc.name} · ${npc.title}`, chars);
  const speech = wrap(npc.say, chars);
  const upgrade = wrap(`${npc.upgradeLabel.split(" (")[0]} · TIER ${npc.level}`, chars);
  const stats = wrap(reward, chars);
  const hint = wrap(f.sim.controllerMode === "remote" ? "PRESS OK TO CONTINUE" : f.sim.controllerConnected ? "PRESS A TO CONTINUE" : f.sim.inputMode === "touch" ? "TAP TO CONTINUE" : "CLICK OR ENTER TO CONTINUE", chars);
  const lineH = 9;
  const h = 25 + (title.length + speech.length + upgrade.length + stats.length + hint.length) * lineH;
  const y = bottom.y - h - 3;
  f.bevelPanel({ x, y, w, h }, { bg: "#171614", border: "#9c7954", accentBar: npc.accent, cut: 3 });
  let ty = y + 9;
  for (const line of title) { f.text(line, x + 10, ty, npc.accent); ty += lineH; }
  ty += 3;
  for (const line of speech) { f.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
  f.rect(x + 10, ty + 1, w - 20, 1, "#9c7954", 0.55);
  ty += 6;
  for (const line of upgrade) { f.text(line, x + 10, ty, "#ffd58c"); ty += lineH; }
  for (const line of stats) { f.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
  ty += 4;
  for (const line of hint) { f.textC(line, bottom.cx, ty, "#d5c1a4"); ty += lineH; }
}

/** The card after a cavern: waking by the fire after a fall, or climbing out by choice, and what it cost. */
let lastStoryCardRect: Rect | null = null;
export function getStoryCardRect(): Rect | null { return lastStoryCardRect; }

export function drawStoryCard(f: OverlaysFrame, outcome: StoryCard, bottom: HudRow, ready: boolean): void {
  const w = Math.min(236, bottom.rx - bottom.lx);
  const x = Math.round(bottom.cx - w / 2);
  const chars = Math.max(1, Math.floor((w - 20) / ADVANCE));
  const title = wrap(outcome.title, chars);
  // A blank row between the runestone's story lines; each card line otherwise runs on.
  let lines = outcome.kind === "lore"
    ? outcome.lines.flatMap((line, i) => (i > 0 ? ["", ...wrap(line, chars)] : wrap(line, chars)))
    : outcome.lines.flatMap(line => wrap(line, chars));
  const costs = outcome.costs.flatMap(line => wrap(line, chars));
  const skill = outcome.skill ? [...wrap(`NEW SKILL · ${outcome.skill.name}`, chars), ...wrap(outcome.skill.line, chars)] : [];
  const awaited = outcome.kind === "lore" ? "" : f.sim.awaited;
  const hint = wrap(awaited ? `WAITING FOR ${awaited}` : f.sim.controllerMode === "remote" ? "PRESS OK TO CONTINUE" : f.sim.controllerConnected ? "PRESS A TO CONTINUE" : f.sim.inputMode === "touch" ? "TAP TO CONTINUE" : "CLICK OR ENTER TO CONTINUE", chars);
  const lineH = 9;
  const room = Math.max(1, Math.floor((bottom.y - 3 - 34 - 28 - (skill.length ? 6 : 0)) / lineH) - title.length - costs.length - skill.length - hint.length);
  // The runestone's story scrolls when the screen cannot hold it all; other cards keep their newest lines.
  const scrolls = outcome.kind === "lore" && lines.length > room;
  if (!scrolls && lines.length > room) {
    lines = ["...", ...lines.slice(lines.length - room + 1)];
    if (lines[1] === "") lines.splice(1, 1);
  }
  const rows = scrolls ? room : lines.length;
  const h = 28 + (title.length + rows + costs.length + skill.length + hint.length) * lineH + (skill.length ? 6 : 0);
  const y = bottom.y - h - 3;
  lastStoryCardRect = { x, y, w, h };
  // The world dims behind a fall; climbing out by choice keeps it bright.
  if (outcome.kind === "fell" || outcome.kind === "lore") f.rect(0, 0, outcome.kind === "fell" ? f.viewW : f.W, f.H, INK, 0.45);
  f.bevelPanel({ x, y, w, h }, { bg: "#171614", border: "#9c7954", accentBar: outcome.accent, cut: 3 });
  let ty = y + 9;
  for (const line of title) { f.text(line, x + 10, ty, outcome.accent); ty += lineH; }
  ty += 3;
  if (scrolls) {
    ty = drawScrollingLines(f, lines, x, ty, w, rows, lineH);
  } else {
    f.sim.storyScrollHit = null;
    for (const line of lines) { f.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
  }
  f.rect(x + 10, ty + 1, w - 20, 1, "#9c7954", 0.55);
  ty += 6;
  for (const line of costs) { f.text(line, x + 10, ty, "#ffd58c"); ty += lineH; }
  if (skill.length) {
    f.rect(x + 10, ty + 1, w - 20, 1, "#9c7954", 0.55);
    ty += 6;
    skill.forEach((line, i) => { f.text(line, x + 10, ty, i === 0 ? "#8ff0d8" : "#fff0d3"); ty += lineH; });
  }
  ty += 4;
  if (ready) for (const line of hint) { f.textC(line, bottom.cx, ty, "#d5c1a4"); ty += lineH; }
}

/** The card's background, which the scrolling story fades into at its top and bottom edges. */
const CARD_BG = "#171614";

function tradeFocus(f: OverlaysFrame, primary: Rect, secondary: Rect, close: Rect): void {
  if (!f.sim.controllerConnected) return;
  const { x, y, w, h } = { primary, secondary, close }[f.sim.tradeFocus];
  f.strokeRect(x - 2, y - 2, w + 4, h + 4, "#fff2a0");
}

/**
 * The story in a window `rows` lines tall, `sim.storyScroll.offset` pixels down,
 * with a scroll bar and soft top and bottom edges. Publishes the window so a
 * drag on it scrolls (`sim.storyScrollHit`). Returns the y below the window.
 */
function drawScrollingLines(f: OverlaysFrame, lines: readonly string[], x: number, top: number, w: number, rows: number, lineH: number): number {
  const scroll = f.sim.storyScroll;
  const viewH = rows * lineH;
  scroll.setSize(lines.length * lineH, viewH);
  const win = { x: x + 4, y: top - 2, w: w - 8, h: viewH + 2 };
  f.sim.storyScrollHit = win;
  const off = Math.round(scroll.offset);
  const first = Math.max(0, Math.floor(off / lineH) - 1);
  f.clip(win.x, win.y, win.w, win.h, () => {
    for (let i = first; i < lines.length && i * lineH - off < viewH + lineH; i++) f.text(lines[i], x + 10, top + i * lineH - off, "#fff0d3");
    // Fade toward the card at an edge with more beyond it.
    for (let k = 0; k < 4; k++) {
      const a = 0.85 - k * 0.2;
      if (off > 0) f.rect(win.x, win.y + k * 2, win.w, 2, CARD_BG, a);
      if (off < scroll.max) f.rect(win.x, win.y + win.h - (k + 1) * 2, win.w, 2, CARD_BG, a);
    }
  });
  // Scroll bar: a thumb sized to the share in view, in a faint track at the right edge.
  const trackX = x + w - 6, trackH = viewH;
  const thumbH = Math.max(6, Math.round(trackH * viewH / (lines.length * lineH)));
  const thumbY = top + Math.round((trackH - thumbH) * (scroll.max ? scroll.offset / scroll.max : 0));
  f.rect(trackX, top, 2, trackH, "#9c7954", 0.25);
  f.rect(trackX, thumbY, 2, thumbH, "#a8f4e8", scroll.isDragging ? 0.95 : 0.6);
  return top + viewH;
}

export function drawNpcTrade(f: OverlaysFrame, npc: WandererCamp): void {
  const s = f.sim;
  const layout = s.npcTradeLayout();
  const { x, y, w } = layout.panel;
  const options = s.npcTradeOptions(npc);
  const keyHints = s.inputMode === "pointer";
  const pad = s.controllerConnected;
  const remote = s.controllerMode === "remote";
  const upgrade = options.upgrade;
  const topup = options.topup;
  const stack = Math.ceil(npc.stackFuel / npc.stackMax * 100);
  f.bevelPanel(layout.panel, { bg: "#171614", border: "#9c7954", accentBar: npc.accent, cut: 3 });
  f.text(npc.name, x + 9, y + 9, npc.accent);
  const wood = `PACK ${s.hero.wood}W`;
  f.text(wood, x + w - 9 - textWidth(wood), y + 9, "#fff0d3");
  const craft = `${npc.upgradeLabel.split(" (")[0]} · TIER ${npc.level}/${npc.maxLevel}`;
  f.text(PixelPainter.clip(craft, Math.floor((w - 18) / ADVANCE)), x + 9, y + 21, "#fff0d3");
  const refill = Math.round(topup.gain / npc.stackMax * 100);
  const stackLabel = npc.level === 0 ? "UNLOCK A TIER TO START THE STACK"
    : topup.available ? `STACK ${stack}% · TOP UP +${refill}%` : `STACK ${stack}%`;
  f.text(stackLabel, x + 9, y + 33, "#d5c1a4");

  f.bevelButton(layout.upgrade, upgrade.available ? `UPGRADE ${upgrade.cost}W` : "TIER MAXED", {
    bg: "#4d3828", accent: "#efbd78", disabled: !upgrade.enabled, keyBadge: upgrade.enabled && (!pad || s.tradeFocus === "primary") ? (remote ? "OK" : pad ? "A" : keyHints ? "1" : null) : null,
  });
  f.bevelButton(layout.topup, npc.level > 0 && !topup.available ? "STACK FULL" : `TOP UP ${topup.cost}W`, {
    bg: "#334a38", accent: "#9ecc8a", disabled: !topup.enabled, keyBadge: topup.enabled ? (pad && s.tradeFocus === "secondary" ? (remote ? "OK" : "A") : remote ? "PLAY" : pad ? "X" : keyHints ? "2" : null) : null,
  });
  tradeFocus(f, layout.upgrade, layout.topup, layout.close);
  f.pill(layout.close, pad && s.tradeFocus === "close" ? (remote ? "OK · CLOSE" : "A · CLOSE") : remote ? "CLOSE · BACK" : pad ? "CLOSE · B" : keyHints ? "CLOSE · ESC" : "CLOSE", { border: "#65584c", fg: "#d5c1a4" });
}

/** Bram's panel: his one bargain of the day. */
export function drawNomadTrade(f: OverlaysFrame, nomad: RimNomad): void {
  const s = f.sim;
  const layout = s.nomadTradeLayout();
  const { x, y, w } = layout.panel;
  const keyHints = s.inputMode === "pointer";
  const pad = s.controllerConnected;
  const remote = s.controllerMode === "remote";
  const ready = s.nomadTradeReady(nomad);
  f.bevelPanel(layout.panel, { bg: "#171614", border: "#9c7954", accentBar: nomad.accent, cut: 3 });
  f.text(nomad.name, x + 9, y + 9, nomad.accent);
  const wood = `PACK ${s.hero.wood}W`;
  f.text(wood, x + w - 9 - textWidth(wood), y + 9, "#fff0d3");
  f.text(PixelPainter.clip(nomad.offerLabel, Math.floor((w - 18) / ADVANCE)), x + 9, y + 21, "#fff0d3");
  const news = s.nomadNews;
  const note = news ?? (nomad.tradedToday ? "ONE BARGAIN A DAY · BACK AT DAWN" : "ONE CLEAN TRADE · NO UPKEEP");
  f.text(PixelPainter.clip(note, Math.floor((w - 18) / ADVANCE)), x + 9, y + 33, news ? "#ffe8b0" : "#d5c1a4");
  const label = nomad.tradedToday ? "TRADED TODAY" : `TRADE ${nomad.offerCost}W`;
  // The same buttons as the camps' panels.
  f.bevelButton(layout.trade, label, {
    bg: "#4d3828", accent: "#efbd78", disabled: !ready, keyBadge: ready && (!pad || s.tradeFocus === "primary") ? (remote ? "OK" : pad ? "A" : keyHints ? "1" : null) : null,
  });
  f.bevelButton(layout.news, "NEWS", { bg: "#334a38", accent: "#9ecc8a", keyBadge: pad && s.tradeFocus === "secondary" ? (remote ? "OK" : "A") : remote ? "PLAY" : pad ? "X" : keyHints ? "2" : null });
  tradeFocus(f, layout.trade, layout.news, layout.close);
  f.pill(layout.close, pad && s.tradeFocus === "close" ? (remote ? "OK · CLOSE" : "A · CLOSE") : remote ? "CLOSE · BACK" : pad ? "CLOSE · B" : keyHints ? "CLOSE · ESC" : "CLOSE", { border: "#65584c", fg: "#d5c1a4" });
}

export function drawWorldOverlays(f: OverlaysFrame & ValleyFrame): void {
  const { cam } = f;
  const s = f.sim;
  if (s.npcUnlock || s.npcTrade || s.nomadTrade || s.storyCard) return;
  if (s.cozyMode) {
    for (const p of s.pops) {
      const sp = f.toScreen2D(cam, p.x, p.y, p.z);
      if (sp) f.textC(p.text, sp.x, sp.y, p.color);
    }
    return;
  }

  drawUsePointer(f, cam, valleyUsables(f));
  // With one camera for two, the second copy of the game only points out what its own player can use.
  if (s.joined && s.couch!.side) return;
  const aim = s.firstSteps.goal?.spot, over = aim && f.toScreen2D(cam, aim.x, aim.y, aim.z);
  if (over) drawPointer(f, over, "#ffd45e");
  const entrance = s.caveEntrance;
  if (entrance && s.phase === "day" && !s.hasAttemptedCave &&
      s.distFromView(entrance.x, entrance.y) < 125) {
    const point = f.toScreen2D(cam, entrance.x, entrance.y, entrance.z + 34);
    if (point) {
      const label = "OPEN CAVERN";
      const width = textWidth(label) + 10;
      const x = clamp(point.x, width / 2, f.W - width / 2);
      f.rect(x - width / 2, point.y - 3, width, 11, "#13283e", 0.92);
      f.textC(label, x, point.y, "#c3f5ff");
    }
  }

  // Damaged tree health bars
  for (const tr of s.trees) {
    if (tr.respawnTimer > 0 || tr.hp >= tr.maxHp) continue;
    const sp = f.toScreen2D(cam, tr.x, tr.y, tr.z + 28);
    if (!sp) continue;
    const w = 18;
    f.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
    f.rect(sp.x - w / 2, sp.y, Math.round((w * tr.hp) / tr.maxHp), 2, "#a8e05f");
  }

  // Cottage names (workspace note titles) over the village, standing or in ruins
  for (const c of s.village?.cottages ?? []) {
    const d = s.distFromView(c.x, c.y);
    if (d > 90) continue;
    const sp = f.toScreen2D(cam, c.x, c.y, c.z + (s.villageStage === "standing" ? 30 : 16));
    if (sp) f.textC(c.name, sp.x, sp.y - 4, s.villageStage === "burning" ? "#ff9e44" : s.villageStage === "standing" ? "#ffe8b0" : "#9c8f80");
  }

  // Wanderer NPC name tags, upgrade tier/stack badges & dialogue speech bubbles
  for (const n of s.npcs) {
    if (s.distFromView(n.x, n.y) > 210) continue;
    const sp = f.toScreen2D(cam, n.x, n.y, n.z + 24);
    if (!sp) continue;
    const stackTag = n.level > 0 ? ` (${Math.ceil(n.stackFuel)}%)` : "";
    const tag = n.level > 0 ? `${n.name} · LV${n.level}${stackTag}` : `${n.name} · ${n.title}`;
    f.textC(tag, sp.x, sp.y - 4, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);

    if ((n.sayTimer > 0 && s.hears(n)) || s.distFromView(n.fireX, n.fireY) < 62) {
      f.speechBubble(sp.x, sp.y - 18, n.say, {
        border: n.accent,
        borderAlpha: 0.6,
        alpha: 0.88,
        elapsed: n.sayTimer > 0 ? Math.max(0, n.sayDuration - n.sayTimer) : s.t,
        loop: n.sayTimer === 0,
        calm: s.calm,
      });
    }
  }

  // Bram the Rim Peddler name tag & ticker bubble
  if (s.rimNomad && s.distFromView(s.rimNomad.x, s.rimNomad.y) <= 220) {
    const nm = s.rimNomad;
    const sp = f.toScreen2D(cam, nm.x, nm.y, nm.z + 24);
    if (sp) {
      const tag = `${nm.name} · ${nm.tradedToday ? "TRADED" : nm.offerLabel}`;
      f.textC(tag, sp.x, sp.y - 4, nm.accent);
      if ((nm.sayTimer > 0 && s.hears(nm)) || s.distFromView(nm.fireX, nm.fireY) < 68) {
        f.speechBubble(sp.x, sp.y - 18, nm.say, {
          border: nm.accent,
          borderAlpha: 0.65,
          alpha: 0.88,
          elapsed: nm.sayTimer > 0 ? Math.max(0, nm.sayDuration - nm.sayTimer) : s.t,
          loop: nm.sayTimer === 0,
          calm: s.calm,
        });
      }
    }
  }

  // Active daytime map-edge anomaly floating label
  if (s.edgeEvent && !s.edgeEvent.claimed && s.distFromView(s.edgeEvent.x, s.edgeEvent.y) < 220) {
    const ev = s.edgeEvent;
    const sp = f.toScreen2D(cam, ev.x, ev.y, ev.z + 26);
    if (sp) f.textC(`${ev.title} (${ev.rewardLabel})`, sp.x, sp.y - 4, ev.accent);
  }

  drawEnemyHealthBars(f, cam);

  drawKnockdownStars(f, cam);
  eachFriend(s, () => drawKnockdownStars(f, cam));
  drawFriendTags(f, cam);
  drawBubbles(f, cam);

  // Bridge project sign labels when near a crossing
  for (const b of s.bridges) {
    if (s.distFromView(b.x, b.y) > 130) continue;
    const sp = f.toScreen2D(cam, b.x, b.y, 22);
    if (sp) {
      f.textC(PixelPainter.clip(b.projectName, 16), sp.x, sp.y - 4, b.accent);
    }
  }

  // Floating pop texts
  for (const p of s.pops) {
    const sp = f.toScreen2D(cam, p.x, p.y, p.z);
    if (sp) f.textC(p.text, sp.x, sp.y, p.color);
  }

}

/**
 * Check whether a foreground prop/tree/rock/tent sits in front of the camera sightline:
 * - "hide": physically colliding with the near-camera lens in Cozy Mode (prevents giant near-plane ribbons).
 * - "stipple": standing between the camera and focus point (dither-faded cleanly on CPU & GPU).
 */
/**
 * Debug collision overlay (Backquote): bridge deck rects in blue with the
 * post-matched rail spans in pink, the river band, and blocker radii for the
 * tent, fires, NPCs, rocks, trees and set dressing — so rail seals and bridge
 * mouths can be verified against what is drawn.
 */
export function drawColliders(f: OverlaysFrame): void {
  const { cam } = f;
  const s = f.sim;
  if (!s.showColliders) return;
  const pt = (x: number, y: number, z: number) => f.toScreen2D(cam, x, y, z);
  const spot = (x: number, y: number, z: number, r: number, color: string) => {
    const p0 = pt(x, y, z);
    if (!p0) return;
    const p1 = pt(x + r, y, z);
    const pr = p1 ? Math.max(2, Math.hypot(p1.x - p0.x, p1.y - p0.y)) : 3;
    f.circle(p0.x, p0.y, pr, color, 0.85, true);
  };

  // River band edges.
  let pT: { x: number; y: number } | null = null;
  let pB: { x: number; y: number } | null = null;
  for (let wx = -260; wx <= 260; wx += 20) {
    const ry = s.riverCenterY(wx), hw = s.riverHalfWidth(wx);
    const z = f.heightAt(wx, ry) + 3;
    const a = pt(wx, ry - hw, z), b = pt(wx, ry + hw, z);
    if (a && pT) f.line(pT.x, pT.y, a.x, a.y, "#4a8a9e");
    if (b && pB) f.line(pB.x, pB.y, b.x, b.y, "#4a8a9e");
    pT = a;
    pB = b;
  }

  // Blue marks the open mouths, pink traces the swept rails along the arch.
  for (const b of s.bridges) {
    const c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
    const { halfW, halfLen, railLen } = bridgeBounds(b);
    const point = (lx: number, ly: number) => {
      const x = b.x + lx * c - ly * sn, y = b.y + lx * sn + ly * c;
      return pt(x, y, s.surfaceZ(x, y) + 0.5);
    };
    for (const side of [-1, 1]) {
      const mouthL = point(-halfW, side * halfLen), mouthR = point(halfW, side * halfLen);
      if (mouthL && mouthR) f.line(mouthL.x, mouthL.y, mouthR.x, mouthR.y, "#8fb8ff");
      const x = side * halfW;
      let prev = point(x, -railLen);
      for (let step = 1; step <= 8; step++) {
        const next = point(x, railLen * (step / 4 - 1));
        if (prev && next) f.line(prev.x, prev.y, next.x, next.y, "#ff5e8a");
        prev = next;
      }
    }
  }

  const gz = (x: number, y: number) => f.heightAt(x, y) + 3;
  // Camp blockers.
  spot(s.tent.x, s.tent.y, gz(s.tent.x, s.tent.y), 20, "#ff9e44");
  spot(s.fire.x, s.fire.y, gz(s.fire.x, s.fire.y), 13, "#ffb347");
  for (const n of s.npcs) {
    spot(n.fireX, n.fireY, gz(n.fireX, n.fireY), 11, "#ff8a5c");
    spot(n.x, n.y, gz(n.x, n.y), 9, "#ff8a5c");
  }
  if (s.rimNomad) {
    const nm = s.rimNomad;
    spot(nm.fireX, nm.fireY, gz(nm.fireX, nm.fireY), 11, "#c88aff");
    spot(nm.x, nm.y, gz(nm.x, nm.y), 9, "#c88aff");
  }
  // Rocks mirror the sim's solid radii.
  for (const r of s.rocks) {
    if (r.kind === "flower") continue;
    if (Math.abs(r.x) > 700 && Math.abs(r.y) > 700) continue;
    const rad =
      r.kind === "cavern-arch" ? 24 * r.scale
      : r.kind === "crag" ? 14 * r.scale
      : r.kind === "ruin" ? (r.variant === 1 ? 13 : (r.variant === 4 ? 12 : 8.5) * r.scale)
      : r.kind === "crystal" ? 7.5 * r.scale
      : 9.5 * r.scale;
    spot(r.x, r.y, gz(r.x, r.y), rad, "#ff4d6d");
  }
  for (const d of s.decorBlockers) spot(d.x, d.y, gz(d.x, d.y), decorRadius(d), "#c8a24a");
  for (const entrance of s.caveEntrances) {
    if (Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) > 300) continue;
    for (const side of [-1, 1]) {
      const px = entrance.x + side * 22;
      spot(px, entrance.y, gz(px, entrance.y), 13, "#7fc4ff");
    }
    const z = gz(entrance.x, entrance.y + 12);
    const corners = [
      pt(entrance.x - 24, entrance.y + 2.5, z),
      pt(entrance.x + 24, entrance.y + 2.5, z),
      pt(entrance.x + 24, entrance.y + 22, z),
      pt(entrance.x - 24, entrance.y + 22, z),
    ];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      if (a && b) f.line(a.x, a.y, b.x, b.y, "#7fc4ff");
    }
  }
  // Tree trunks (brown = regrowing stump, still walkable).
  for (const tr of s.trees) {
    const p = pt(tr.x, tr.y, gz(tr.x, tr.y));
    if (p) f.px(p.x, p.y, tr.respawnTimer > 0 ? "#7a5230" : "#7cc46a", 2);
  }
  // Hero marker.
  const hp = pt(s.hero.x, s.hero.y, s.hero.z + 6);
  if (hp) f.circle(hp.x, hp.y, 3, "#ffffff");
}

/** Valhalla's dawn: three oaths to swear for the rest of the run, or refuse them all. */
const OATH_TIER_STYLE: Record<OathTier, { label: string; frame: string; glow: string; bg: string }> = {
  light: { label: "LIGHT OATH", frame: "#8d97a8", glow: "#c9d6ea", bg: "#1d1f24" },
  heavy: { label: "HEAVY OATH", frame: "#d07a3c", glow: "#ffb36a", bg: "#241a14" },
  dire: { label: "DIRE OATH", frame: "#ff5e8a", glow: "#ffd0dc", bg: "#2a1219" },
};

/**
 * Valhalla's oath screen, after Hades' boon choice: three tall cards rise in,
 * each with its weight (frame and label), a medallion, the hardship and the
 * bonus. The first tap raises a card and shows its oath in full below; the
 * second swears it. The oaths already sworn sit in a row under the title.
 */
export function drawOathPanel(f: OverlaysFrame, choices: readonly OathId[]): void {
  const s = f.sim;
  const layout = s.oathLayout();
  const { x, y, w } = layout.panel;
  const keys = s.inputMode === "pointer";
  const pad = s.controllerConnected;
  const since = s.t - s.oathOfferAt;
  f.rect(0, 0, f.W, f.H, "#07050a", Math.min(0.55, since / 30));
  f.bevelPanel(layout.panel, { bg: "#141113", border: "#9c7954", accentBar: "#ff5e8a", cut: 3 });
  f.textC(`VALHALLA · DAWN ${s.day}`, x + w / 2, y + 8, "#ff7a95");
  f.textC(`SWEAR AN OATH · SCORE X${s.scoreMult.toFixed(2)}`, x + w / 2, y + 17, "#d5c1a4");
  // The oaths sworn so far: small medallions under the title.
  if (s.oaths.length) {
    const step = 11, rowW = s.oaths.length * step - 2;
    s.oaths.forEach((id, i) => {
      const cx = Math.round(x + w / 2 - rowW / 2 + i * step + 4), cy = y + 32;
      f.circle(cx, cy, 5, OATH_TIER_STYLE[oathTier(OATH_BY_ID[id])].frame, 0.9);
      f.circle(cx, cy, 4, "#120e10", 1);
      drawOathIcon(f, id, cx, cy, 0.5);
    });
  }
  layout.cards.forEach((rect, i) => {
    const oath = OATH_BY_ID[choices[i]];
    const tier = OATH_TIER_STYLE[oathTier(oath)];
    const focused = s.oathFocus === i;
    // Rise in one after another, then the raised card lifts a little more.
    const rise = Math.max(0, 22 - Math.max(0, since - i * 6) * 2.2);
    const r = { x: rect.x, y: rect.y + Math.round(rise) - (focused ? 4 : 0), w: rect.w, h: rect.h };
    const pulse = 0.55 + 0.45 * Math.sin(s.t * 0.12);
    if (focused) f.rect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, tier.glow, 0.25 + 0.25 * pulse);
    f.bevelPanel(r, { bg: focused ? shade(tier.bg, 1.35) : tier.bg, border: tier.frame, cut: 3, shadow: true });
    f.rect(r.x + 3, r.y + 3, r.w - 6, 1, tier.frame, 0.8);
    f.textC(tier.label, r.x + r.w / 2, r.y + 6, tier.glow);
    if (keys && !pad) f.text(`${i + 1}`, r.x + 4, r.y + 6, "#ffeac3");
    // The medallion.
    const mx = Math.round(r.x + r.w / 2), my = r.y + 26;
    f.circle(mx, my, 11, tier.frame, 1);
    f.circle(mx, my, 9, "#120e10", 1);
    if (focused) f.circle(mx, my, 13, tier.glow, 0.25 * pulse);
    drawOathIcon(f, oath.id, mx, my, 1);
    const chars = Math.max(6, Math.floor((r.w - 6) / 4));
    wrap(oath.name, chars).slice(0, 2).forEach((ln, k) => f.textC(ln, r.x + r.w / 2, r.y + 42 + k * 8, "#ffeac3"));
    wrap(oath.line, chars).slice(0, 4).forEach((ln, k) => f.textC(ln, r.x + r.w / 2, r.y + 60 + k * 7, "#c7b49a"));
    f.textC(`+${oath.bonus.toFixed(2)}X`, r.x + r.w / 2, r.y + r.h - 16, "#8dff9a", 2);
  });
  // The raised card's oath in full, and how to swear it.
  const d = layout.detail;
  if (s.awaited) f.textC(`WAITING FOR ${s.awaited}`, d.x + d.w / 2, d.y + 9, "#d5c1a4");
  else if (s.oathFocus >= 0 && choices[s.oathFocus]) {
    const oath = OATH_BY_ID[choices[s.oathFocus]];
    const tier = OATH_TIER_STYLE[oathTier(oath)];
    f.bevelPanel(d, { bg: "#211a14", border: tier.frame, cut: 2, shadow: false });
    f.textC(oath.quote, d.x + d.w / 2, d.y + 4, "#f3dcb8");
    f.textC(s.controllerMode === "remote" ? "PRESS OK TO SWEAR" : pad ? "PRESS A TO SWEAR" : keys ? "ENTER OR TAP AGAIN TO SWEAR" : "TAP AGAIN TO SWEAR", d.x + d.w / 2, d.y + 14, tier.glow);
  } else {
    f.textC(s.controllerMode === "remote" ? "SWIPE TO LOOK · OK TO SWEAR" : pad ? "L-STICK TO LOOK · A TO SWEAR" : keys ? "1-3 TO SWEAR · ARROWS TO LOOK" : "TAP AN OATH TO LOOK CLOSER", d.x + d.w / 2, d.y + 9, "#8e7f6c");
  }
  f.pill(layout.refuse, s.controllerMode === "remote" ? "BACK  REFUSE THEM ALL" : pad ? "B  REFUSE THEM ALL" : keys ? "0  REFUSE THEM ALL" : "REFUSE THEM ALL", { border: "#657495" });
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.min(255, Math.round(v * k)).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
}

/** Each oath's glyph, about 14 pixels across, centred on (cx, cy); `a` dims it (the sworn row). */
function drawOathIcon(f: OverlaysFrame, id: OathId, cx: number, cy: number, k: number): void {
  const p = (dx: number, dy: number, w: number, h: number, c: string) =>
    f.rect(cx + Math.round(dx * k), cy + Math.round(dy * k), Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), c);
  switch (id) {
    case "no-torches": // A torch gone out: a stick and a curl of smoke.
      p(-1, -2, 2, 8, "#8a5a34"); p(-2, -4, 4, 2, "#3a3a3a"); p(0, -6, 1, 1, "#8d8d8d"); p(1, -8, 1, 1, "#6d6d6d"); break;
    case "swift-foes": // Speed lines and a chevron.
      p(-6, -3, 5, 1, "#ff9a7a"); p(-7, 0, 6, 1, "#ff9a7a"); p(-6, 3, 5, 1, "#ff9a7a");
      for (let i = 0; i < 4; i++) { p(1 + i, -3 + i, 2, 1, "#ffd0b0"); p(1 + i, 3 - i, 2, 1, "#ffd0b0"); }
      break;
    case "hungry-fire": // A tall flame.
      p(-4, -1, 8, 6, "#ff6a2a"); p(-3, -4, 6, 3, "#ff8a3a"); p(-1, -7, 3, 3, "#ffb04a"); p(-2, 1, 4, 3, "#ffe08a"); break;
    case "dark-nights": // A crescent moon.
      f.circle(cx, cy, 6 * k, "#cfd8ff", 1); f.circle(cx + 3 * k, cy - 2 * k, 5 * k, "#120e10", 1); break;
    case "lone-road": // A road running off to a point.
      for (let i = 0; i < 7; i++) { p(-6 + i, 6 - i * 2, 1, 2, "#c9a46a"); p(5 - i, 6 - i * 2, 1, 2, "#c9a46a"); }
      p(0, -6, 1, 1, "#ffeac3"); break;
    case "glass-hero": // A heart with a crack down it.
      p(-5, -3, 4, 4, "#ff5e7a"); p(1, -3, 4, 4, "#ff5e7a"); p(-4, 1, 8, 2, "#ff5e7a"); p(-2, 3, 4, 2, "#ff5e7a");
      p(0, -3, 1, 2, "#ffffff"); p(-1, -1, 1, 2, "#ffffff"); p(0, 1, 1, 3, "#ffffff"); break;
    case "cold-hearth": // A flame gone blue.
      p(-4, -1, 8, 6, "#3a7aff"); p(-3, -4, 6, 3, "#5a9aff"); p(-1, -7, 3, 3, "#9ad0ff"); p(-2, 1, 4, 3, "#dff2ff"); break;
    case "no-bridges": // An arched bridge with a bar across.
      p(-7, 0, 14, 2, "#a8784a"); p(-6, -2, 2, 2, "#a8784a"); p(4, -2, 2, 2, "#a8784a"); p(-4, -3, 8, 1, "#a8784a");
      p(-6, 3, 1, 3, "#a8784a"); p(5, 3, 1, 3, "#a8784a");
      for (let i = -6; i <= 6; i++) p(i, -i * 0.6 - 1, 1, 1, "#ff4a4a");
      break;
    case "open-ground": // Gusts.
      p(-7, -4, 9, 1, "#c9e6ff"); p(2, -5, 2, 1, "#c9e6ff"); p(-5, 0, 11, 1, "#c9e6ff"); p(6, -1, 1, 1, "#c9e6ff"); p(-7, 4, 8, 1, "#c9e6ff"); p(1, 5, 2, 1, "#c9e6ff"); break;
    case "lantern-bearer": // A lantern.
      p(-1, -7, 2, 2, "#8a6a3a"); p(-4, -5, 8, 1, "#8a6a3a"); p(-4, -4, 1, 8, "#8a6a3a"); p(3, -4, 1, 8, "#8a6a3a"); p(-4, 4, 8, 1, "#8a6a3a");
      p(-3, -4, 6, 8, "#ffcc5a"); p(-1, -2, 2, 4, "#fff2c0"); break;
  }
}
