/**
 * 2D marks pinned to the world: health bars, names and dialogue, bridge labels,
 * the NPC trade and unlock cards, the screen after a cavern, and the debug
 * collision overlay.
 */
import { ADVANCE, textWidth, wrap } from "../../../pixel/font";
import type { HudRow } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import type { Cam3D } from "../../../pixel/raster3d";
import { decorRadius } from "../../decor";
import { FOES } from "../../foes";
import { OATH_BY_ID, type OathId } from "../../oaths";
import { bridgeBounds, type StoryCard, type NpcUnlock, type RimNomad, type WandererCamp } from "../../sim";
import type { FrameCtx } from "../frame";
import { drawKnockdownStars } from "../hero";

export type OverlaysFrame = Pick<FrameCtx,
  | "H" | "W" | "aoAt" | "bevelButton" | "bevelPanel" | "cam" | "circle" | "fb" | "heightAt" | "heroMove" | "lastWalk"
  | "line" | "pill" | "px" | "rect" | "rigs" | "sim" | "speechBubble" | "sunExposure" | "text" | "textC"
  | "toScreen2D">;

export function drawEnemyHealthBars(f: OverlaysFrame, cam: Cam3D): void {
  const s = f.sim;
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const bar = FOES[e.kind].look.bar;
    const sp = f.toScreen2D(cam, e.x, e.y, e.z + (bar?.z ?? 24));
    if (!sp) continue;
    const w = bar?.w ?? 16;
    f.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
    f.rect(sp.x - w / 2, sp.y, Math.round((w * e.hp) / e.maxHp), 2, e.isBoss ? "#ff7242" : "#ff4d6d");
    if (e.isBoss) {
      f.textC(e.caveBoss?.name.toUpperCase() ?? e.title ?? "CINDER TITAN", sp.x, sp.y - 8, "#ffb347");
    } else if (e.taskTitle && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 140) {
      f.textC(PixelPainter.clip(e.taskTitle, 14), sp.x, sp.y - 8, e.accent);
    }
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
  const hint = wrap(f.sim.inputMode === "touch" ? "TAP TO CONTINUE" : "CLICK OR ENTER TO CONTINUE", chars);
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
export function drawStoryCard(f: OverlaysFrame, outcome: StoryCard, bottom: HudRow, ready: boolean): void {
  const w = Math.min(236, bottom.rx - bottom.lx);
  const x = Math.round(bottom.cx - w / 2);
  const chars = Math.max(1, Math.floor((w - 20) / ADVANCE));
  const title = wrap(outcome.title, chars);
  const lines = outcome.lines.flatMap(line => wrap(line, chars));
  const costs = outcome.costs.flatMap(line => wrap(line, chars));
  const skill = outcome.skill ? [...wrap(`NEW SKILL · ${outcome.skill.name}`, chars), ...wrap(outcome.skill.line, chars)] : [];
  const hint = wrap(f.sim.inputMode === "touch" ? "TAP TO CONTINUE" : "CLICK OR ENTER TO CONTINUE", chars);
  const lineH = 9;
  const h = 28 + (title.length + lines.length + costs.length + skill.length + hint.length) * lineH + (skill.length ? 6 : 0);
  const y = bottom.y - h - 3;
  // The world dims behind a fall; climbing out by choice keeps it bright.
  if (outcome.kind === "fell") f.rect(0, 0, f.W, f.H, INK, 0.45);
  f.bevelPanel({ x, y, w, h }, { bg: "#171614", border: "#9c7954", accentBar: outcome.accent, cut: 3 });
  let ty = y + 9;
  for (const line of title) { f.text(line, x + 10, ty, outcome.accent); ty += lineH; }
  ty += 3;
  for (const line of lines) { f.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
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

export function drawNpcTrade(f: OverlaysFrame, npc: WandererCamp): void {
  const s = f.sim;
  const layout = s.npcTradeLayout();
  const { x, y, w } = layout.panel;
  const options = s.npcTradeOptions(npc);
  const keyHints = s.inputMode === "pointer";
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
    bg: "#4d3828", accent: "#efbd78", disabled: !upgrade.enabled, keyBadge: keyHints && upgrade.enabled ? "1" : null,
  });
  f.bevelButton(layout.topup, npc.level > 0 && !topup.available ? "STACK FULL" : `TOP UP ${topup.cost}W`, {
    bg: "#334a38", accent: "#9ecc8a", disabled: !topup.enabled, keyBadge: keyHints && topup.enabled ? "2" : null,
  });
  f.pill(layout.close, keyHints ? "CLOSE · ESC" : "CLOSE", { border: "#65584c", fg: "#d5c1a4" });
}

/** Bram's panel: his one bargain of the day. */
export function drawNomadTrade(f: OverlaysFrame, nomad: RimNomad): void {
  const s = f.sim;
  const layout = s.nomadTradeLayout();
  const { x, y, w } = layout.panel;
  const keyHints = s.inputMode === "pointer";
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
    bg: "#4d3828", accent: "#efbd78", disabled: !ready, keyBadge: keyHints && ready ? "1" : null,
  });
  f.bevelButton(layout.news, "NEWS", { bg: "#334a38", accent: "#9ecc8a", keyBadge: keyHints ? "2" : null });
  f.pill(layout.close, keyHints ? "CLOSE · ESC" : "CLOSE", { border: "#65584c", fg: "#d5c1a4" });
}

export function drawWorldOverlays(f: OverlaysFrame): void {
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

  const entrance = s.caveEntrance;
  if (entrance && s.phase === "day" && !s.hasAttemptedCave &&
      Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) < 125) {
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
    const d = Math.hypot(c.x - s.hero.x, c.y - s.hero.y);
    if (d > 90) continue;
    const sp = f.toScreen2D(cam, c.x, c.y, c.z + (s.villageStage === "standing" ? 30 : 16));
    if (sp) f.textC(c.name, sp.x, sp.y - 4, s.villageStage === "burning" ? "#ff9e44" : s.villageStage === "standing" ? "#ffe8b0" : "#9c8f80");
  }

  // Wanderer NPC name tags, upgrade tier/stack badges & dialogue speech bubbles
  for (const n of s.npcs) {
    if (Math.hypot(n.x - s.hero.x, n.y - s.hero.y) > 210) continue;
    const sp = f.toScreen2D(cam, n.x, n.y, n.z + 24);
    if (!sp) continue;
    const stackTag = n.level > 0 ? ` (${Math.ceil(n.stackFuel)}%)` : "";
    const tag = n.level > 0 ? `${n.name} · LV${n.level}${stackTag}` : `${n.name} · ${n.title}`;
    f.textC(tag, sp.x, sp.y - 4, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);

    if (n.sayTimer > 0 || Math.hypot(n.fireX - s.hero.x, n.fireY - s.hero.y) < 62) {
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
  if (s.rimNomad && Math.hypot(s.rimNomad.x - s.hero.x, s.rimNomad.y - s.hero.y) <= 220) {
    const nm = s.rimNomad;
    const sp = f.toScreen2D(cam, nm.x, nm.y, nm.z + 24);
    if (sp) {
      const tag = `${nm.name} · ${nm.tradedToday ? "TRADED" : nm.offerLabel}`;
      f.textC(tag, sp.x, sp.y - 4, nm.accent);
      if (nm.sayTimer > 0 || Math.hypot(nm.fireX - s.hero.x, nm.fireY - s.hero.y) < 68) {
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
  if (s.edgeEvent && !s.edgeEvent.claimed && Math.hypot(s.edgeEvent.x - s.hero.x, s.edgeEvent.y - s.hero.y) < 220) {
    const ev = s.edgeEvent;
    const sp = f.toScreen2D(cam, ev.x, ev.y, ev.z + 26);
    if (sp) f.textC(`${ev.title} (${ev.rewardLabel})`, sp.x, sp.y - 4, ev.accent);
  }

  drawEnemyHealthBars(f, cam);

  drawKnockdownStars(f, cam);

  // Bridge project sign labels when near a crossing
  for (const b of s.bridges) {
    if (Math.hypot(b.x - s.hero.x, b.y - s.hero.y) > 130) continue;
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
export function drawOathPanel(f: OverlaysFrame, choices: readonly OathId[]): void {
  const s = f.sim;
  const layout = s.oathLayout();
  const { x, y } = layout.panel;
  const keys = s.inputMode === "pointer";
  f.bevelPanel(layout.panel, { bg: "#171614", border: "#9c7954", accentBar: "#ffe49e", cut: 3 });
  f.text(`VALHALLA · DAWN ${s.day}`, x + 10, y + 9, "#ffe49e");
  f.text(`SWEAR AN OATH · SCORE X${s.scoreMult.toFixed(2)} NOW`, x + 10, y + 19, "#d5c1a4");
  layout.cards.forEach((rect, i) => {
    const oath = OATH_BY_ID[choices[i]];
    f.bevelPanel(rect, { bg: "#2a221b", border: "#7a5d3e", shadow: false });
    const name = keys ? `${i + 1}  ${oath.name}` : oath.name;
    f.text(name, rect.x + 5, rect.y + 4, "#ffeac3");
    const bonus = `+${oath.bonus.toFixed(2)}X`;
    f.text(bonus, rect.x + rect.w - 5 - textWidth(bonus), rect.y + 4, "#8dff9a");
    f.text(oath.line, rect.x + 5, rect.y + 13, "#c7b49a");
  });
  f.pill(layout.refuse, keys ? "0  REFUSE THEM ALL" : "REFUSE THEM ALL", { border: "#657495" });
}
