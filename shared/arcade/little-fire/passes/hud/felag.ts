/**
 * Playing with friends, on screen: the way from the title to the first log, the
 * quick calls, and the bubbles over whoever said one. What each button does and
 * where it lies is in `net/felag.ts`.
 */
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import type { Cam3D } from "../../../pixel/raster3d";
import { GROUP_LOOKS } from "../../group";
import { HERO_SPECS, type HeroClass } from "../../models";
import type { Felag, FelagButton } from "../../net/felag";
import type { FrameCtx } from "../frame";
import { drawClassEmblem, type PanelsFrame } from "./panels";
import { drawTripAsk } from "./trip-ask";

const GOLD = "#ffd58c", PALE = "#fff0c8", DIM = "#8b98bc", RED = "#ff8a8a";

/** What lies over play for a group: the question at a door, and the calls or the button for them. */
export function drawGroupHud(f: FrameCtx): void {
  drawTripAsk(f);
  const { felag } = f.sim;
  if (!felag) return;
  if (felag.calling) drawCalls(f, felag);
  else if (felag.callable) {
    const { controllerMode, inputMode, controllerConnected } = f.sim;
    f.pill(felag.callButton, controllerMode === "remote" ? "BACK CALL" : controllerConnected ? "LT CALL" : inputMode === "pointer" ? "V CALL" : "CALL", { fg: PALE, border: f.sim.local.color });
  }
}

/** The key that presses a button, by what the player holds. */
const okKey = ({ sim: s }: PanelsFrame) => s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "A" : s.inputMode === "pointer" ? "SPC" : null;

function drawCalls(f: FrameCtx, felag: Felag): void {
  const s = f.sim, keys = s.controllerConnected || s.inputMode === "pointer";
  f.bevelPanel(felag.panel, { bg: "#1c1a2a", border: s.local.color, alpha: 0.9 });
  for (const button of felag.buttons) {
    if (button.id === "quit") {
      f.bevelButton(button, button.label, {
        shape: "chamfer", bg: felag.sure ? "#84263e" : "#3a2230", accent: felag.sure ? "#ff5e8a" : "#8a5a68", depth: 2,
        keyBadge: !keys ? null : s.controllerMode === "remote" ? "PLAY" : s.controllerConnected ? "X" : "E",
      });
    } else f.bevelButton(button, button.label, { shape: "chamfer", bg: "#2c3c5e", accent: GOLD, fg: PALE, depth: 2 });
  }
  if (!keys) return;
  // Which way to flick, in the corners the buttons leave free.
  const { x, y, w } = felag.panel;
  f.textC(s.controllerConnected ? "FLICK" : "ARROWS", x + w / 6, y + 8, DIM);
  f.textC(`${okKey(f)} THANKS`, x + w * 5 / 6, y + 8, DIM);
}

/** Over the title, from choosing how to find friends to choosing heroes. */
export function drawFelag(f: PanelsFrame, felag: Felag): void {
  const s = f.sim, { panel, screen, fellowship, buttons } = felag, cx = panel.x + panel.w / 2;
  f.rect(0, 0, f.W, f.H, "#05070d", 0.45);
  f.bevelPanel(panel, { bg: "#14182a", border: GOLD });
  f.textC("FELAG", cx, panel.y + 8, GOLD, 2);
  const line = (text: string, y: number, color = PALE) => f.textC(text, cx, panel.y + y, color);
  if (screen === "menu") {
    line("UP TO THREE HEROES ROUND ONE FIRE", 25);
    line(fellowship.note || "ONE RANGER, ONE MYSTIC, ONE WARDEN", 38, fellowship.note ? RED : DIM);
  } else if (screen === "wait") {
    line(felag.longWait ? "NO WORD YET" : `SENDING WORD ON THE WIND${".".repeat(1 + (s.calm ? 2 : (felag.t >> 5) % 3))}`, 25);
    if (felag.longWait) line("KEEP WAITING, OR LIGHT YOUR OWN FIRE", 34, DIM);
    drawStones(f, cx, panel.y + 78, 1);
  } else {
    const { countdown, friends } = fellowship;
    line(countdown === null ? "CHOOSE YOUR HERO" : `CHOOSE · THE FIRE IS LIT IN ${countdown}`, 25);
    if (friends.length < 3) line("A THIRD MAY STILL COME", 33, DIM);
  }
  buttons.forEach((button, i) => {
    if (button.id.startsWith("hero:")) drawHeroCard(f, felag, button);
    else drawButton(f, button, screen === "heroes" ? button.id === "ready" : i === Math.min(felag.focus, buttons.length - 1));
  });
}

function drawButton(f: PanelsFrame, button: FelagButton, focused: boolean): void {
  const s = f.sim, shown = focused && (s.controllerConnected || s.inputMode === "pointer");
  const back = button.id === "leave" || button.id === "back";
  if (shown) f.strokeRect(button.x - 2, button.y - 2, button.w + 4, button.h + 4, "#fff2a0");
  f.bevelButton(button, button.label, {
    shape: "chamfer", bg: back ? "#3a2230" : "#8c4418", accent: shown ? "#fff2a0" : back ? "#8a5a68" : "#ffb347", fg: "#fff2a0",
    keyBadge: shown ? okKey(f) : null, depth: 3,
  });
}

/** Three stones round an unlit fire: one glows for each hero who is here. */
function drawStones(f: PanelsFrame, cx: number, cy: number, here: number): void {
  f.line(cx - 9, cy + 4, cx + 9, cy - 3, "#5b3d2a");
  f.line(cx - 9, cy + 5, cx + 9, cy - 2, "#3d281c");
  f.line(cx - 9, cy - 3, cx + 9, cy + 4, "#6b4932");
  f.line(cx - 9, cy - 2, cx + 9, cy + 5, "#3d281c");
  GROUP_LOOKS.forEach(({ color }, i) => {
    const angle = Math.PI * (0.5 + i * 2 / 3), x = Math.round(cx + Math.cos(angle) * 30), y = Math.round(cy - Math.sin(angle) * 19);
    const lit = i < here;
    if (lit) f.circle(x, y, 9, color, f.sim.calm ? 0.2 : 0.18 + 0.08 * Math.sin(f.sim.t / 18));
    f.circle(x, y + 1, 5, "#070a12");
    f.circle(x, y, 4, lit ? color : "#4a5166");
    f.rect(x - 2, y - 2, 2, 1, "#ffffff", lit ? 0.7 : 0.25);
  });
}

function drawHeroCard(f: PanelsFrame, { fellowship }: Felag, card: FelagButton): void {
  const hero = card.id.slice(5) as HeroClass, spec = HERO_SPECS[hero], cx = card.x + card.w / 2;
  const seat = fellowship.friends.findIndex(friend => friend.hero === hero), who = fellowship.friends[seat];
  const color = who ? GROUP_LOOKS[seat].color : "#3a465e";
  f.bevelPanel(card, { bg: who?.me ? "#23304a" : "#111829", border: color, accentBar: who?.me ? color : undefined });
  f.textC(spec.name, cx, card.y + 6, who && !who.me ? DIM : who ? spec.accent : "#ffffff");
  drawClassEmblem(f, hero, cx, card.y + 22);
  f.textC(who ? who.me ? "YOU" : GROUP_LOOKS[seat].name : "FREE", cx, card.y + 36, who ? color : DIM);
  f.textC(who?.ready ? "READY" : who ? "CHOOSING" : "", cx, card.y + 47, who?.ready ? "#8dff9a" : DIM);
}

type BubbleFrame = Pick<FrameCtx, "sim" | "speechBubble" | "toScreen2D" | "W" | "H">;

/** What each hero last said: over them, or at the edge of the view on their side. */
export function drawBubbles(f: BubbleFrame, cam: Cam3D): void {
  const s = f.sim, { felag } = s;
  if (!felag?.bubbles.size) return;
  const { content, top, bottom } = hudFrame(s.hud, f.W, f.H), own = s.local.body;
  for (const { id, body, name, color } of s.players) {
    const said = felag.bubbles.get(id);
    if (!said) continue;
    const over = f.toScreen2D(cam, body.x, body.y, body.z + 26);
    const inView = over && over.x > content.lx && over.x < content.rx && over.y > top.y + 24 && over.y < bottom.y - 40;
    let x = over?.x ?? content.cx, y = (over?.y ?? 0) - 22;
    if (!inView) {
      // Which way they are, from a short step towards them: that far is always before the camera.
      const d = Math.hypot(body.x - own.x, body.y - own.y) || 1;
      const from = f.toScreen2D(cam, own.x, own.y, own.z), to = f.toScreen2D(cam, own.x + (body.x - own.x) / d * 12, own.y + (body.y - own.y) / d * 12, own.z);
      if (!from || !to) continue;
      const dx = to.x - from.x, dy = to.y - from.y;
      const half = textWidth(`${name}: ${said.text}`) / 2 + 8, lx = content.lx + half, rx = content.rx - half, ty = top.y + 44, by = bottom.y - 60;
      const reach = Math.min(
        dx > 0 ? (rx - from.x) / dx : dx < 0 ? (lx - from.x) / dx : Infinity,
        dy > 0 ? (by - from.y) / dy : dy < 0 ? (ty - from.y) / dy : Infinity,
      );
      if (!Number.isFinite(reach)) continue;
      x = from.x + dx * Math.max(0, reach);
      y = from.y + dy * Math.max(0, reach);
    }
    f.speechBubble(x, Math.round(y), inView ? said.text : `${name}: ${said.text}`, { fg: "#ffffff", border: color, elapsed: felag.t - said.at, calm: s.calm });
  }
}
