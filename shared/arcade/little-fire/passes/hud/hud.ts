/**
 * The in-play HUD: health, fuel, boss bar, action button and compass strip.
 */
import { textWidth } from "../../../pixel/font";
import { HUD_PAD, hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK } from "../../../pixel/painter";
import type { Cam3D } from "../../../pixel/raster3d";
import { titanBrain } from "../../foes";
import { HERO_SPECS } from "../../models";
import { CYCLE_FRAMES, DUSK_FRAC, NIGHT_FRAC } from "../../sim";
import { GUST_WARN, WINDBREAK_COST } from "../../tuning";
import { actForDay, bossBarName } from "../../acts";
import { middleOf } from "../../net/couch";
import type { FrameCtx } from "../frame";
import { inValhalla } from "../../oaths";
import type { Goal } from "../../systems/first-steps";
import { drawBearings, type Bearing, type Edges } from "./compass";
import { drawOathPanel, drawStoryCard, drawNomadTrade, drawNpcTrade, drawNpcUnlock, getStoryCardRect } from "./overlays";

export type HudFrame = Pick<FrameCtx,
  | "strokeRect"
  | "H" | "W" | "aoAt" | "band" | "bannerBar" | "bevelButton" | "bevelPanel" | "cam" | "circle" | "clip"
  | "fb" | "heightAt" | "heroMove" | "lastWalk" | "line" | "pill" | "px" | "rect" | "rigs" | "sim"
  | "speechBubble" | "sunExposure" | "text" | "textC" | "toScreen2D" | "viewW">;

/** The story ticker and the runestone: a pale rune green. */
const STORY_COLOR = "#a8f4e8";
/** How close a place on the compass is named without asking (25 m). */
const NAME_NEAR = 250;
/** How far down a side rail its clock and signal reach, with a picture's room, for each unit it is wide. */
const RAIL_CLOCK = 1.3;
/** What a new player is told to do next, here and on the compass. */
const GOAL_COLOR = "#ffd45e";

/**
 * Two players under one camera: the first copy's rows about the world cross the whole screen (`all`, up to `farX`,
 * with the news in the middle), and the second's draws only what is its own player's (`own`).
 */
export function screenRows(f: Pick<HudFrame, "sim" | "W" | "viewW">, { top, content }: ReturnType<typeof hudFrame>) {
  const { joined, couch } = f.sim, all = joined ? f.viewW : f.W;
  return {
    own: joined && couch!.side === 1, all, farX: joined ? all - top.lx : top.rx,
    news: joined ? { ...content, lx: content.lx, rx: all - content.lx, cx: Math.round(all / 2) } : content,
  };
}

/** A card of news or of a story, if one is up. What everyone reads is shown once, across both halves of a shared picture. */
export function drawCard(f: HudFrame): boolean {
  const s = f.sim, { storyCard: card } = s;
  // With friends a run can end while a card is up.
  if (!card || s.state === "over") return false;
  const shared = s.joined && card.kind !== "lore";
  if (shared && s.couch!.side) return true;
  const hud = shared ? { ...s.hud, right: s.hud.left, bottomRight: s.hud.bottomLeft } : s.hud;
  drawStoryCard(f, card, hudFrame(hud, shared ? f.viewW : f.W, f.H).bottom, s.storyCardReady);
  return true;
}

export function drawHud(f: HudFrame): void {
  const { cam } = f;
  const s = f.sim;
  const frameRect = hudFrame(s.hud, f.W, f.H);
  if (s.npcUnlock) {
    drawNpcUnlock(f, s.npcUnlock, frameRect.bottom);
    return;
  }

  if (s.nomadTrade) {
    drawNomadTrade(f, s.nomadTrade);
    return;
  }
  if (s.npcTrade) {
    drawNpcTrade(f, s.npcTrade);
    return;
  }

  // A cutaway: the rest of the HUD stays, with a way out along the bottom.
  if (s.cutaway && !s.storyCard) {
    const skipHint = s.controllerMode === "remote"
      ? "PRESS OK TO SKIP"
      : s.controllerConnected ? "PRESS A TO SKIP" : s.inputMode === "touch" ? "TAP TO SKIP" : "CLICK OR ENTER TO SKIP";
    f.textC(skipHint, frameRect.bottom.cx, frameRect.bottom.y - 36, "#c9bfa3");
  }

  if (drawCard(f)) return;

  if (s.oathChoices) {
    drawOathPanel(f, s.oathChoices);
    return;
  }

  // Ambient Cozy Mode: hide all combat HUD clutter and leave only a subtle return caption
  if (s.cozyMode) {
    const hint = s.controllerMode === "remote"
      ? "COZY BY THE FIRE · PRESS BACK TO RETURN"
      : s.controllerConnected
        ? "COZY BY THE FIRE · PRESS B TO RETURN"
        : s.inputMode === "pointer" ? "COZY BY THE FIRE · CLICK OR ESC TO RETURN" : "COZY BY THE FIRE · TAP TO RETURN";
    const tw = textWidth(hint);
    const pw = Math.min(frameRect.content.rx - frameRect.content.lx, tw + 14);
    const px = Math.round(frameRect.content.cx - pw / 2);
    const py = frameRect.bottom.y - 16;
    f.rect(px, py, pw, 12, INK, 0.55);
    f.textC(hint, frameRect.content.cx, py + 3, "#ffe8b0");
    return;
  }

  const lx = frameRect.top.lx, rx = frameRect.top.rx, ty = frameRect.top.y;
  const { own, all, farX, news } = screenRows(f, frameRect);
  const covered = s.joined && (s.showSheet || s.showMap || s.showSettings);

  // Act IV / blizzard winter chill: subtle frost rim on the screen edges and a seek-fire cue when cold.
  const showChill = s.chill > 0.2 && !s.cave;
  if (s.chill > 0.08 && !s.cave) {
    const a = clamp(s.chill * 0.28, 0, 0.28);
    const edge = 3;
    f.rect(0, 0, f.W, edge, "#a8eaff", a);
    f.rect(0, f.H - edge, f.W, edge, "#a8eaff", a);
    f.rect(0, edge, edge, f.H - edge * 2, "#a8eaff", a);
    f.rect(f.W - edge, edge, edge, f.H - edge * 2, "#a8eaff", a);
  }

  if (!own) f.rect(0, 0, all, ty + 21, INK, 0.65);

  const phaseCol = s.phase === "day" ? "#fff2a0" : s.phase === "dusk" ? "#ff9e44" : "#8fb8ff";
  const weatherTag = s.weather === "blizzard" ? " · BLIZZARD" : s.weather === "mist" ? " · MIST" : s.weather === "ash" ? " · ASH" : s.weather === "snow" ? " · SNOW" : s.weather === "storm" ? " · STORM" : s.weather === "squall" ? " · RAIN" : s.weather === "breeze" ? " · WIND" : "";
  const act = actForDay(s.day);
  const phaseLabel = `${act ? `ACT ${act.numeral} · ` : inValhalla(s.day) ? "VALHALLA · " : ""}${s.phase === "night" ? "NIGHT" : "DAY"} ${s.day}${s.phase === "dusk" ? " · DUSK" : ""}${weatherTag}`;
  if (!own) {
    f.circle(lx + 3, ty + 3, 3, phaseCol);
    f.text(phaseLabel, lx + 9, ty + 1, phaseCol);
  }
  if (s.frozen) {
    const hint = s.inputMode === "pointer" ? "FROZEN \u00b7 N = PHASE" : "FROZEN \u00b7 TAP BAR = PHASE";
    f.text(hint, lx + 9 + textWidth(phaseLabel) + 5, ty + 1, "#ff4d6d");
  }

  const sc = String(s.score).padStart(5, "0");
  if (!own) f.text(sc, farX - textWidth(sc), ty + 1, "#fff2a0");
  if (s.scoreMult > 1 && !own) {
    const mult = `X${s.scoreMult.toFixed(2)}`;
    f.text(mult, farX - textWidth(sc) - 4 - textWidth(mult), ty + 1, "#8dff9a");
  }

  // Second row: Fire Fuel Bar, Wood Count, Hero HP
  const fireBarW = 48;
  const fireCol = !s.fire.lit ? "#8b98bc" : s.fire.lowFuel ? "#ff4d6d" : "#ff9e44";
  if (own) f.text(s.local.name, lx, ty + 10, s.local.color);
  else {
    f.text("FIRE", lx, ty + 10, fireCol);
    f.rect(lx + 19, ty + 11, fireBarW, 4, "#151c2e");
  }
  const fuelW = s.fire.lit ? Math.round((fireBarW * clamp(s.fire.fuel, 0, s.fire.maxFuel)) / s.fire.maxFuel) : 0;
  if (!own) f.rect(lx + 19, ty + 11, fuelW, 4, fireCol);

  const woodFull = s.hero.wood >= s.hero.maxWood;
  const woodStr = `WOOD ${s.hero.wood}/${s.hero.maxWood}`;
  f.text(woodStr, lx + 72, ty + 10, woodFull ? "#ffb347" : "#d9b078");

  drawHudHealth(f, rx, ty + 10);

  // The day, dusk and night each in their own colour, bright as far as the hour has come.
  const frac = clamp(s.cycleTick / CYCLE_FRAMES, 0, 1);
  const barW = farX - lx, now = Math.round(barW * frac);
  if (!own) for (const [from, to, color] of [[0, DUSK_FRAC, "#fff2a0"], [DUSK_FRAC, NIGHT_FRAC, "#ff9e44"], [NIGHT_FRAC, 1, "#5f83e0"]] as const) {
    const x0 = Math.round(barW * from), x1 = Math.round(barW * to) - (to < 1 ? 1 : 0);
    f.rect(lx + x0, ty + 18, x1 - x0, 2, color, 0.3);
    if (now > x0) f.rect(lx + x0, ty + 18, Math.min(now, x1) - x0, 2, color);
  }
  if (!own) f.rect(lx + clamp(now, 1, barW - 1) - 1, ty + 17, 2, 4, "#ffffff");

  // Compass Strip + HERO character sheet button + MAP button (hidden on the
  // death panel so the retry dock owns the bottom and taps can't mis-hit).
  if (s.state !== "over") {
    const sb2 = s.sheetButtonRect();
    const mb = s.mapButtonRect();
    // A side rail (the unfolded iPhone Duo's: an inset on the right alone) is empty below its clock; a notch isn't.
    const rail = s.hud.left || s.couch ? 0 : s.hud.right;
    if (!own) drawCompass(f, cam, {
      l: news.lx + 2, r: rail ? all - HUD_PAD - 3 : news.rx - 3, t: ty + 27, b: Math.min(sb2.y, s.actionButtonRect().y) - 7,
      ...(rail && { corner: { x: news.rx - 3, y: Math.round(rail * RAIL_CLOCK) } }),
    });
    const rimEv = !s.cave && s.edgeEvent && !s.edgeEvent.claimed ? s.edgeEvent : null;
    const campRaid = !s.cave && s.enemies.some(
      e => e.hp > 0 && e.kind === "thief" && !!(e.brain as { campId?: string } | undefined)?.campId,
    );
    const mapPulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
    // Until the hero first goes in, the World Tree calls from the map each day it can be climbed.
    const treeCalls = !s.cave && s.realmSystem.rootNew;
    const mapAccent = campRaid ? "#ff4d6d" : treeCalls ? "#c8b4ff" : rimEv ? rimEv.accent : null;
    if (covered) { /* No buttons behind a menu. */ } else if (s.controllerMode === "remote") {
      // Single unified menu hint on Siri Remote (Play/Pause opens HERO · GEAR · CAMP · MAP · GFX).
      const menuRect = { x: mb.x, y: mb.y, w: 48, h: mb.h };
      f.pill(menuRect, "PLAY MENU", { active: s.showSheet, fg: "#fff2a0", border: "#ffb347" });
      const alertColor = campRaid ? "#ff4d6d" : (s.newSkill || s.newWeapon) ? "#ff8a3d" : treeCalls ? "#c8b4ff" : rimEv ? rimEv.accent : null;
      if (alertColor) {
        f.circle(menuRect.x + menuRect.w - 2, menuRect.y + 2, 3 + mapPulse, "#fff2a0");
        f.circle(menuRect.x + menuRect.w - 2, menuRect.y + 2, 2, alertColor);
      }
    } else {
      const heroLabel = s.controllerMode === "gamepad" ? "Y HERO" : s.inputMode === "pointer" ? "C HERO" : "HERO";
      const mapLabel = s.controllerMode === "gamepad" ? "VIEW MAP" : s.inputMode === "pointer" ? "M MAP" : "MAP";
      f.pill(sb2, heroLabel, { active: s.showSheet && !s.showMap, fg: "#fff2a0", border: "#ffb347" });
      // A new class skill or newly forged weapon: pulsing dot on HERO until the sheet shows it.
      if (s.newSkill || s.newWeapon) {
        const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
        f.circle(sb2.x + sb2.w - 2, sb2.y + 2, 3 + pulse, "#fff2a0");
        f.circle(sb2.x + sb2.w - 2, sb2.y + 2, 2, "#ff8a3d");
      }
      f.pill(mb, mapLabel, {
        active: s.showMap || s.mapOverlay,
        fg: mapAccent && mapPulse ? mapAccent : "#c7e4ff",
        border: mapAccent && mapPulse ? mapAccent : "#c7e4ff",
      });
      if (mapAccent) {
        f.circle(mb.x + mb.w - 2, mb.y + 2, 3 + mapPulse, "#fff2a0");
        f.circle(mb.x + mb.w - 2, mb.y + 2, 2, mapAccent);
      }
    }
  }

  // Reserve a dedicated row below the compass strip for the chill warning so it never collides with compass labels.
  if (showChill) {
    const pct = Math.round(s.chill * 100);
    const label = s.chill >= 0.75 ? `FREEZING ${pct}% · SEEK FIRE` : `CHILL ${pct}%`;
    const bw = textWidth(label) + 10;
    const bx = Math.round(frameRect.content.cx - bw / 2);
    const by = ty + 43;
    f.rect(bx, by, bw, 10, INK, 0.72);
    f.textC(label, frameRect.content.cx, by + 2, s.chill >= 0.75 ? "#a8eaff" : "#c7e4ff");
  }
  const chillOff = showChill ? 12 : 0;

  const boss = !own && drawBossBar(f, { ...frameRect, content: news }, ty + 44 + chillOff, bossBarName(s.day));

  // What to do next has a row of its own over the news, for as long as a new player needs it.
  const goal = s.state === "play" && !covered ? s.firstSteps.goal : null;
  const goalY = (boss ? ty + 60 : ty + 43) + chillOff;
  const bannerY = goalY + (goal ? drawGoal(f, goal, goalY, frameRect.content) : 0);
  if (s.bannerTimer > 0 && !own) {
    f.bannerBar(bannerY, s.bannerText, s.bannerColor, 0.6, 38, news.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer),
      calm: s.calm,
      lx: news.lx,
      rx: news.rx,
      across: all,
    });
  }
  // The story's line keeps its own row under the banner, so event news never cuts it off.
  const story = s.storyTimer > 0 && s.state === "play" && !s.storyCard && !own;
  if (story) {
    f.bannerBar(bannerY + 15, s.storyText, STORY_COLOR, 0.45, 38, news.cx, {
      elapsed: Math.max(0, s.storyDuration - s.storyTimer),
      calm: s.calm,
      lx: news.lx,
      rx: news.rx,
      across: all,
    });
  }

  // Death panel owns the bottom of the screen: no feed/prompt buttons or
  // action dome under the retry dock.
  if (s.state === "over") return;

  if (s.gustWarn > 0 && !own) drawGustWarning(f, frameRect, (boss ? ty + 77 : ty + 60) + chillOff + (story ? 15 : 0));

  if (covered) return;

  // Claim Edge Event, Trade Bram, Trade/Top-up NPC, Feed/Light Main Fire, OR Place Portable Torch button
  const ev = s.nearbyEdgeEvent;
  const nomad = s.nearbyRimNomad;
  const npc = s.nearbyNpc;
  const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
  if (s.canEnterCave) {
    const g = s.guardian;
    const hunting = g && !g.defeated && actForDay(s.day)?.number === 3;
    f.bevelButton(s.feedButtonRect(), hunting ? `ENTER CAVERN · GUARDIAN ${Math.ceil((g.hp / g.maxHp) * 100)}%` : "ENTER CAVERN", {
      bg: "#293e5b", accent: "#a8d7ff", fg: "#eff8ff", keyBadge: kbE, depth: 3,
    });
  } else if (s.nearRoot) {
    // The World Tree: going in is free; the ember is taken at the reflected hearth inside.
    const blocked = s.realmSystem.climbBlocked;
    f.bevelButton(s.feedButtonRect(), blocked === "used" ? "THE TREE IS CLOSED UNTIL DAWN" : "ENTER THE WORLD TREE", {
      bg: blocked ? "#2a2436" : "#3a2c5c", accent: blocked ? "#6b6380" : "#c8b4ff", fg: blocked ? "#9b93b0" : "#f4efff",
      keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (ev) {
    const fb = s.feedButtonRect();
    f.bevelButton(fb, `CLAIM ${ev.rewardLabel}`, {
      shape: "chamfer",
      bg: "#265a7a",
      accent: ev.accent,
      fg: "#fff2a0",
      keyBadge: kbE,
      pulse: !s.calm && ((s.t >> 4) & 1) === 1,
      depth: 3,
    });
  } else if (nomad) {
    const fb = s.feedButtonRect();
    const canBuy = !nomad.tradedToday && s.hero.wood >= nomad.offerCost;
    const label = nomad.tradedToday ? "BRAM: TRADED TODAY" : `${nomad.offerLabel} (${nomad.offerCost}W)`;
    f.bevelButton(fb, label, {
      shape: "chamfer",
      bg: canBuy ? "#3e2758" : "#222a3d",
      accent: canBuy ? nomad.accent : "#5b6b82",
      fg: canBuy ? "#fff2a0" : "#8b98bc",
      keyBadge: canBuy ? kbE : null,
      disabled: !nomad.tradedToday && !canBuy,
      depth: 3,
    });
  } else if (npc) {
    const fb = s.feedButtonRect();
    f.bevelButton(fb, `TRADE WITH ${npc.name}`, {
      shape: "chamfer", bg: "#255372", accent: npc.accent, fg: "#fff2a0", keyBadge: kbE, depth: 3,
    });
  } else if (s.promptWindbreak) {
    f.bevelButton(s.feedButtonRect(), `WINDBREAK · ${WINDBREAK_COST} WOOD`, {
      shape: "chamfer", bg: "#2b4560", accent: "#c9e6ff", fg: "#fff2a0", keyBadge: kbE, pulse: !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
    });
  } else if (s.canFeedFire) {
    const fb = s.feedButtonRect();
    const label = !s.fire.lit
      ? (s.inputMode === "pointer" || s.controllerConnected) ? "LIGHT FIRE · 1 WOOD" : "TAP: LIGHT FIRE"
      : (s.inputMode === "pointer" || s.controllerConnected) ? "FEED FIRE · 1 WOOD" : "TAP: FEED FIRE";
    f.bevelButton(fb, label, {
      shape: "chamfer", bg: "#7e401c", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3,
      pulse: s.firstSteps.goal?.kind === "fire" && (s.calm || ((s.t >> 4) & 1) === 1),
    });
  } else if (s.nearbyRunestone) {
    f.bevelButton(s.feedButtonRect(), "READ THE RUNESTONE", {
      shape: "chamfer", bg: "#1f4a4a", accent: STORY_COLOR, fg: "#fff2a0", keyBadge: kbE, depth: 3,
    });
  } else if (s.nearbyBeam) {
    f.bevelButton(s.feedButtonRect(), "PRY CHARRED BEAM", {
      shape: "chamfer", bg: "#5a3820", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3,
    });
  } else if (s.canPlaceTorch) {
    const fb = s.feedButtonRect();
    f.bevelButton(fb, "TORCH · 2 WOOD", { shape: "chamfer", bg: "#6c3f1c", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3 });
  } else if (s.nearbyCozyPenguin) {
    const fb = s.feedButtonRect();
    f.bevelButton(fb, "SIT WITH PENGUIN", { shape: "chamfer", bg: "#24465e", accent: "#c7e4ff", fg: "#fff2a0", keyBadge: kbE, depth: 3 });
  }

  // On Apple TV Siri Remote, auto-attack handles combat and Clickpad Center handles contextual actions.
  if (s.controllerMode !== "remote") drawActionButton(f);
}

/** The next thing to do, large, and how to steer with a finger. Returns the height it takes. */
function drawGoal(f: HudFrame, goal: Goal, y: number, content: ReturnType<typeof hudFrame>["content"]): number {
  const s = f.sim, w = textWidth(goal.text) + 14, h = 13, x = Math.round(content.cx - w / 2);
  f.rect(x, y, w, h, INK, 0.8);
  f.rect(x, y, 2, h, GOAL_COLOR);
  f.textC(goal.text, content.cx + 1, y + 4, GOAL_COLOR);
  if (goal.kind === "move" && s.controllerMode === "none" && s.inputMode === "touch") {
    // A thumb sliding out from where it was put down.
    const cx = Math.round(content.cx), cy = Math.round(f.H * 0.72), reach = s.calm ? 14 : Math.min(1, ((s.t % 90) / 50)) * 16;
    f.circle(cx, cy, 20, INK, 0.35);
    f.circle(cx, cy, 20, "#ffffff", 0.7, true);
    f.circle(cx + Math.round(reach), cy, 6, "#ffffff", 0.85);
  }
  return h + 5;
}

/**
 * A storm gust on its way: wind lines sweep across the screen, thickening as it
 * nears, under a flashing call to get back to the fire.
 */
function drawGustWarning(f: HudFrame, frameRect: ReturnType<typeof hudFrame>, y: number): void {
  const s = f.sim;
  const k = 1 - s.gustWarn / GUST_WARN;
  if (!s.calm) {
    const lines = 6 + Math.round(k * 10);
    for (let i = 0; i < lines; i++) {
      const ly = Math.round(y + 14 + ((i * 53) % Math.max(1, f.H - y - 60)));
      const len = 14 + ((i * 29) % 22) + Math.round(k * 18);
      const speed = 5 + (i % 3) * 2;
      const lx = f.W - ((s.t * speed + i * 71) % (f.W + len));
      f.rect(Math.round(lx), ly, len, 1, "#c9e6ff", 0.25 + 0.35 * k);
    }
  }
  const sheltered = !!s.windbreak;
  const text = sheltered ? "GUST COMING · THE WINDBREAK WILL HOLD" : "GUST COMING · STOKE THE FIRE";
  if (sheltered || ((s.t >> 3) & 1) === 0 || s.calm) {
    const w = textWidth(text) + 10;
    const x = Math.round(frameRect.content.cx - w / 2);
    f.rect(x, y, w, 11, INK, 0.55);
    f.textC(text, frameRect.content.cx, y + 2, sheltered ? "#c9e6ff" : "#8fb8ff");
  }
}

export function drawHudHealth(f: HudFrame, rx: number, y: number): void {
  const hp = f.sim.hero.hp;
  const label = `HP ${Math.ceil(hp)}`;
  f.text(label, rx - textWidth(label), y, hp < 35 ? "#ff4d6d" : "#8dff9a");
}

export function drawBossBar(f: HudFrame, hud: ReturnType<typeof hudFrame>, y: number, name: string): boolean {
  const s = f.sim;
  const bosses = s.enemies.filter(e => e.isBoss && e.hp > 0).slice(0, 2);
  if (!bosses.length) return false;
  // Share the existing row so simultaneous attacks never push the gust or story down.
  const total = Math.min(168, hud.content.rx - hud.content.lx - 8);
  const twin = bosses.length > 1;
  const width = twin ? Math.floor((total - 6) / 2) : total;
  for (const [i, boss] of bosses.entries()) {
    const x = Math.round(hud.content.cx - total / 2) + i * (width + 6);
    const state = titanBrain(boss)!;
    const windup = state.slamWindup > 0;
    const charging = state.chargeTimer > 0;
    const warning = windup ? "SLAM!" : charging ? "CHARGE!" : state.enraged ? "ENRAGED" : "";
    const hpColor = boss.caveBoss?.color ?? (windup && (s.calm || ((s.t >> 2) & 1)) ? "#ffb347" : state.enraged ? "#ff3b2f" : "#ff5a2a");
    const title = boss.caveBoss?.name.toUpperCase() ?? boss.title ?? (twin ? `TITAN ${i + 1}` : name);
    const hp = `${Math.ceil(boss.hp)}/${boss.maxHp}`;
    const full = warning ? `${title} · ${warning}` : title;
    const label = warning && textWidth(full) > width ? warning : full;
    f.rect(x - 1, y - 1, width + 2, 13, INK, 0.85);
    f.text(label, x, y, windup || charging ? "#fff2a0" : state.enraged ? "#ff6b4a" : "#ff8d5c");
    if (textWidth(label) + 4 + textWidth(hp) <= width) f.text(hp, x + width - textWidth(hp), y, "#fff2a0");
    f.rect(x, y + 8, Math.max(2, Math.round(width * clamp(boss.hp / boss.maxHp, 0, 1))), 3, hpColor);
    if (boss.caveAttack) f.textC(boss.caveAttack.shape.toUpperCase(), hud.content.cx, y + 15, hpColor);
  }
  return true;
}

function drawDomeCooldownRing(
  f: HudFrame,
  r: { x: number; y: number; w: number; h: number },
  frac: number,
  active: boolean,
  color: string,
  depth = 3,
): void {
  const cx = Math.round(r.x + r.w / 2);
  const cy = Math.round(r.y + r.h / 2);
  const rr = Math.max(4, Math.floor(Math.min(r.w, r.h) / 2) - 1);
  const lift = active ? 0 : Math.min(3, depth);
  const faceCy = cy + 1 - lift;
  const ringR = Math.max(2, rr - 1);
  const end = -Math.PI / 2 + clamp(frac, 0, 1) * Math.PI * 2;
  const seen = new Set<number>();
  for (let a = -Math.PI / 2; a <= end; a += 0.08) {
    const px = Math.round(cx + Math.cos(a) * ringR);
    const py = Math.round(faceCy + Math.sin(a) * ringR);
    const key = (px + 512) * 2048 + (py + 512);
    if (seen.has(key)) continue;
    seen.add(key);
    f.px(px, py, color, 1, 0.95);
  }
}

/** The way into the character sheet up the World Tree, where the valley's compass and map are not drawn. */
export function drawRealmSheetButton(f: HudFrame): void {
  const s = f.sim;
  const label = s.controllerMode === "remote" ? "PLAY MENU" : s.controllerMode === "gamepad" ? "Y HERO" : s.inputMode === "pointer" ? "C HERO" : "HERO";
  f.pill(s.realmSheetButtonRect(), label, { active: s.showSheet, fg: "#fff2a0", border: "#ffb347" });
}

export function drawActionButton(f: HudFrame): void {
  const s = f.sim;
  const ab = s.actionButtonRect();
  const spec = HERO_SPECS[s.heroClass];
  const target = s.findActionTarget();
  const down = s.hero.knockdownTimer > 0;
  const active = !down && s.hero.swingTimer > 0;
  const actLabel = down ? "DOWN" : s.canDrainCaveLake ? "DRAIN" : s.nearbyGateLever ? "UNBAR" : s.nearbyCaveDrop ? "DROP" : target?.kind === "enemy" ? "ATK" : target?.kind === "tree" ? "CHOP" : s.nearbyBeam ? "PRY" : s.nearbyCrackedWall ? "BREAK" : s.heroClass === "magic" ? "CAST" : s.heroClass === "range" ? "SHOT" : "AXE";
  const ringCol = target?.kind === "enemy" ? "#ff7a8a" : spec.accent;
  f.bevelButton(ab, actLabel, {
    shape: "dome",
    bg: down ? "#38202a" : target?.kind === "enemy" ? "#8c2c3c" : "#245874",
    accent: down ? "#ff7242" : s.hero.attackCd > 0 ? "#4e5974" : ringCol,
    fg: down ? "#ffb347" : "#ffffff",
    subLabel: down ? "---" : s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "A" : s.inputMode === "pointer" ? "SPC" : "TAP",
    subFg: down ? "#ff8d5c" : "#d8f2ff",
    disabled: down,
    active,
    // Lit while a new player is being told to press it.
    pulse: s.firstSteps.goal?.kind === "tree" && target?.kind === "tree" && (s.calm || ((s.t >> 4) & 1) === 1),
    depth: 3,
  });
  if (!down && s.hero.attackCd > 0) {
    const frac = clamp(1 - s.hero.attackCd / Math.max(1, spec.cooldown), 0, 1);
    drawDomeCooldownRing(f, ab, frac, active, "#fff2a0", 3);
  }
  if (s.controllerMode !== "remote") {
    const db = s.dashButtonRect();
    const ready = !down && s.hero.dashCd === 0;
    const dashActive = !down && s.hero.dashTimer > 0;
    f.bevelButton(db, "DASH", {
      shape: "dome",
      bg: ready ? "#1f4c66" : "#222a3d",
      accent: ready ? "#74e8ff" : "#4e5974",
      fg: ready ? "#ffffff" : "#828da8",
      subLabel: down ? "---" : s.controllerConnected ? "B" : s.inputMode === "pointer" ? "SHF" : "TAP",
      subFg: ready ? "#d8f2ff" : "#646e84",
      disabled: down,
      active: dashActive,
      depth: 2,
    });
    if (!down && s.hero.dashCd > 0) {
      const frac = clamp(1 - s.hero.dashCd / 90, 0, 1);
      drawDomeCooldownRing(f, db, frac, dashActive, "#74e8ff", 2);
    }
  }
}

/**
 * The compass round the play area: pins Home Camp, the 4 Wanderer NPC fires, and any active Edge Event
 * along the camera's ground-plane bearing.
 */
export function drawCompass(f: HudFrame, cam: Cam3D, edges: Edges): void {
  const s = f.sim;
  // One persistent label, with incoming damage taking precedence over fuel advice.
  const hit = s.fire.hitNotice > 0;
  const low = s.fire.lit && s.fire.lowFuel;
  const advice = !low ? null
    : s.phase === "night" && s.hasOath("cold-hearth") ? "LOW · LOCKED"
    : !s.hero.wood ? "LOW · GET WOOD"
    : !s.canFeedFire ? "LOW · RETURN"
    : s.canEnterCave || s.nearbyEdgeEvent || s.nearbyRimNomad || s.nearbyNpc || s.promptWindbreak ? "LOW FUEL"
    : "LOW · FEED FIRE";
  const goal = s.firstSteps.goal, toFire = goal?.kind === "fire";
  // Names only for what is near, tapped, or happening now: a picture each is enough for the rest.
  const place = (id: string, x: number, y: number, name: string, more: Pick<Bearing, "icon" | "col"> & Partial<Bearing>): Bearing => {
    const d = s.distFromView(x, y);
    return { id, x, y, label: `${name} ${Math.round(d / 10)}M`, asked: s.compassAsked === id, showLabel: d < NAME_NEAR, ...more };
  };
  const markers: Bearing[] = [
    place("fire", s.fire.x, s.fire.y, "FIRE", {
      icon: "fire",
      priority: hit || low,
      goal: toFire,
      ...(hit ? { label: "FIRE HIT!" } : advice ? { label: advice } : {}),
      col: hit ? "#fff2a0" : low ? "#ffb347" : toFire ? GOAL_COLOR : s.fire.fuel < 35 ? "#ff4d6d" : "#ffb347",
      hot: s.heroFireDist > 90 || s.phase !== "day" || s.fire.fuel < 40,
    }),
    ...s.npcs.map((n) => {
      const low = n.level > 0 && n.stackFuel < 32;
      return place(n.id, n.fireX, n.fireY, n.name, {
        icon: "person",
        col: low ? "#ff9e44" : n.accent,
        hot: low || (s.phase === "day" && s.hero.wood >= s.npcUpgradeCost(n) && n.level < n.maxLevel),
      });
    }),
  ];
  for (const p of s.players) {
    if (p === s.local || (s.joined && !p.mind)) continue;
    const down = p.fallen > 0;
    markers.push(place(`player:${p.id}`, p.body.x, p.body.y, `${p.name}${down ? " FALLEN" : ""}`, {
      icon: "person", friend: true, col: down ? "#ff4d6d" : p.color, hot: down, priority: down,
    }));
  }
  if (s.caveEntrance && !s.hasAttemptedCave && s.phase === "day") {
    // Not yet for a player still being shown how to keep the fire.
    markers.push(place("cave", s.caveEntrance.x, s.caveEntrance.y, "CAVE", { icon: "cave", col: "#a8eaff", hot: !goal }));
  }
  const root = s.realmSystem.root;
  if (root && s.realmSystem.rootCalls) {
    const isNew = s.realmSystem.rootNew;
    markers.push(place("tree", root.x, root.y, "WORLD TREE", { icon: "root", col: "#c8b4ff", hot: isNew, ...(isNew && { showLabel: true }) }));
  }
  const ev = s.edgeEvent;
  if (ev && !ev.claimed) {
    markers.push(place("event", ev.x, ev.y, ev.title.split(" ").at(-1)!, { icon: "event", col: ev.accent, hot: true, showLabel: true }));
  }
  if (s.rimNomad) {
    const nm = s.rimNomad;
    markers.push(place("bram", nm.fireX, nm.fireY, "BRAM", {
      icon: "person", col: nm.accent, hot: !nm.tradedToday && s.hero.wood >= nm.offerCost,
    }));
  }
  // The burning ruins, while beams are left to salvage.
  const v = s.village;
  if (v && s.villageStage === "burning" && s.phase === "day" && v.cottages.some(c => c.beams.some(b => b.hp > 0))) {
    markers.push(place("ruins", v.x, v.y, "RUINS", { icon: "ruins", col: "#ff9e44" }));
  }
  s.enemies.forEach((e, i) => {
    if (e.isBoss && e.hp > 0) markers.push(place(`boss:${i}`, e.x, e.y, "BOSS", { icon: "foe", col: "#ff5a2a", hot: true, showLabel: true }));
  });
  if (goal?.spot && !toFire) {
    const { x, y, label } = goal.spot;
    markers.push(place("goal", x, y, label, { icon: goal.kind === "wood" ? "wood" : "tree", col: GOAL_COLOR, goal: true }));
  }
  // A player still being shown the ropes sees only the fire, the thing to do, friends and danger.
  const shown = goal ? markers.filter(m => m.goal || m.priority || m.friend || m.icon === "fire" || m.icon === "foe") : markers;
  s.compassSpots = drawBearings(f, shown, s.joined ? middleOf(s) : s.hero, {
    edges, minDist: 22, pulse: !s.calm && ((s.t >> 4) & 1) === 1,
    project: (x, y) => f.toScreen2D(cam, x, y, s.hero.z),
  });
}

/**
 * Subtle bottom-left autosave badge (animated pixel campfire + "SAVED"), drawn
 * across all renderers whenever a run snapshot is written to disk.
 */
export function drawAutosaveBadge(f: HudFrame): void {
  const s = f.sim;
  const t = s.saveToastTimer;
  if (t <= 0) return;
  // Fade in over 10 frames (110..100), hold, then fade out over 28 frames (28..0).
  const fadeIn = clamp((110 - t) / 10, 0, 1);
  const fadeOut = clamp(t / 28, 0, 1);
  const a = Math.min(fadeIn, fadeOut);
  if (a <= 0.02) return;

  const frameRect = hudFrame(s.hud, f.W, f.H);
  const label = "SAVED";
  const padX = 4;
  const iconW = 8;
  const gap = 3;
  const w = padX + iconW + gap + textWidth(label) + padX;
  const h = 12;
  const card = s.storyCard ? getStoryCardRect() : null;
  const x = Math.round(card ? card.x + card.w - w : frameRect.bottom.rx - w);
  const y = Math.round(
    card
      ? (card.y - h - 3 >= frameRect.top.y ? card.y - h - 3 : card.y + 5)
      : (s.controllerMode === "remote" ? frameRect.bottom.y - h - 2 : s.actionButtonRect().y - h - 4),
  );

  // Dark translucent pill with a warm amber rim.
  f.rect(x, y, w, h, INK, 0.68 * a);
  f.rect(x, y, w, 1, "#ffb347", 0.42 * a);
  f.rect(x, y + h - 1, w, 1, "#ffb347", 0.25 * a);
  f.rect(x, y, 1, h, "#ffb347", 0.3 * a);
  f.rect(x + w - 1, y, 1, h, "#ffb347", 0.3 * a);

  // Tiny 7x8 pixel campfire (flickers gently unless Reduce Motion is on).
  const ix = x + padX;
  const iy = y + 2;
  const flick = s.calm ? 0 : (s.t >> 2) & 3;
  // Crossed firewood logs
  f.rect(ix + 1, iy + 6, 5, 1, "#8c5630", a);
  f.rect(ix, iy + 7, 7, 1, "#5c361d", a);
  // Outer flame
  const tipX = ix + 3 + (flick === 1 ? -1 : flick === 3 ? 1 : 0);
  f.rect(ix + 1, iy + 4, 5, 2, "#ff6b2b", a);
  f.rect(ix + 2, iy + 2, 3, 2, "#ff9e3d", a);
  f.rect(tipX, iy + 1, 1, 1, "#ffb347", a);
  // Bright inner core
  f.rect(ix + 2, iy + 4, 3, 2, "#fff2a0", a);
  f.rect(ix + 3, iy + 3, 1, 1, "#ffffff", 0.9 * a);
  // Tiny rising spark pixel
  if (!s.calm) {
    const sparkPhase = (s.t >> 3) % 4;
    if (sparkPhase < 3) {
      f.rect(ix + 3 + (sparkPhase === 1 ? 1 : 0), iy - sparkPhase, 1, 1, "#ffe89e", (1 - sparkPhase / 3) * 0.85 * a);
    }
  }

  f.text(label, ix + iconW + gap, y + 3, "#ffe8b0", 1, INK, a);
}
