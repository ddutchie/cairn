/**
 * The question a group answers before it goes anywhere: who asks, what it takes,
 * who has said yes, and the two buttons. It lies over play without stopping it.
 */
import { hudFrame, type PixelHud } from "../../../pixel/hud";
import { textWidth } from "../../../pixel/font";
import { ASK_TICKS, GATHER_TICKS } from "../../group";
import type { LittleFireSim } from "../../sim";
import type { FrameCtx } from "../frame";

interface Rect { x: number; y: number; w: number; h: number }

/** Where the question and its buttons lie; the sim tests presses against the same boxes. */
export function tripAskLayout(hud: PixelHud, W: number, H: number): { panel: Rect; yes: Rect; no: Rect } {
  const { top, content } = hudFrame(hud, W, H);
  const w = Math.min(188, content.rx - content.lx), x = Math.round(content.cx - w / 2), y = top.y + 50;
  const half = Math.floor((w - 12) / 2);
  return {
    panel: { x, y, w, h: 58 },
    yes: { x: x + 4, y: y + 36, w: half, h: 18 },
    no: { x: x + w - 4 - half, y: y + 36, w: half, h: 18 },
  };
}

/** Which buttons answer, by what the player holds. */
const answerKeys = (s: LittleFireSim): [string, string] =>
  s.controllerMode === "remote" ? ["PLAY", "BACK"] : s.controllerConnected ? ["RB", "LB"] : s.inputMode === "pointer" ? ["Y", "N"] : ["", ""];

export function drawTripAsk(f: FrameCtx): void {
  const s = f.sim, { ask } = s.trips;
  if (!ask || s.state !== "play") return;
  const { panel, yes, no } = tripAskLayout(s.hud, f.W, f.H);
  const mine = ask.by === s.local, agreed = ask.yes.has(s.local), going = ask.going !== null;
  const cx = panel.x + panel.w / 2;
  f.bevelPanel(panel, { bg: "#1c1a2a", border: ask.by.color });
  const title = `${mine ? "YOU ASK" : `${ask.by.name} ASKS`} TO ${ask.what}`;
  // Two lines where a long name and a long way don't fit on one.
  const fits = textWidth(title) <= panel.w - 8;
  if (fits) f.textC(title, cx, panel.y + 5, "#fff0c8");
  else {
    f.textC(mine ? "YOU ASK TO" : `${ask.by.name} ASKS TO`, cx, panel.y + 4, ask.by.color);
    f.textC(ask.what, cx, panel.y + 12, "#fff0c8");
  }
  if (fits) f.textC(ask.cost, cx, panel.y + 14, "#c9b28a");
  // Everyone by name: lit once they have agreed.
  const names = s.players.map(p => p.name), gap = 8;
  let x = Math.round(cx - (names.reduce((n, name) => n + textWidth(name), 0) + gap * (names.length - 1)) / 2);
  s.players.forEach((p, i) => {
    f.text(names[i], x, panel.y + 23, ask.yes.has(p) ? p.color : "#6d6880");
    x += textWidth(names[i]) + gap;
  });
  const left = going ? ask.going! / GATHER_TICKS : 1 - ask.t / ASK_TICKS;
  f.rect(panel.x + 4, panel.y + 32, panel.w - 8, 2, "#0a0f1e");
  f.rect(panel.x + 4, panel.y + 32, Math.round((panel.w - 8) * left), 2, going ? "#8dff9a" : "#ffd58c");
  const [yesKey, noKey] = answerKeys(s);
  f.bevelButton(yes, going ? `GOING IN ${Math.ceil(ask.going! / 60)}` : agreed ? "WAITING" : "YES", {
    shape: "chamfer", bg: "#1f5a34", accent: "#8dff9a", disabled: agreed, keyBadge: agreed ? null : yesKey || null, depth: 2,
  });
  f.bevelButton(no, mine ? "CALL OFF" : agreed ? "STAY AFTER ALL" : "NO", { shape: "chamfer", bg: "#5a2430", accent: "#ff8a8a", keyBadge: noKey || null, depth: 2 });
}
