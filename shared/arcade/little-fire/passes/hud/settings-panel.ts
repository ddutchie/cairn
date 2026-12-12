/**
 * In-game Graphics Settings modal (`G` or controller Options/Menu on title).
 * Draws a crisp bevelled panel over the live 3D scene so every toggle updates
 * visibly in real time.
 */
import { textWidth } from "../../../pixel/font";
import { arcadeFx, type ArcadeFx } from "../../../pixel/fx-settings";
import type { Rect } from "../../../pixel/ui";
import { settingsPage, type SettingsRowDef } from "../../systems/settings";
import { INK } from "../../../pixel/painter";
import type { PanelsFrame } from "./panels";

export function drawSettingsPanel(f: PanelsFrame): void {
  const s = f.sim;
  const fx = arcadeFx();
  const layout = s.settingsLayout();
  const { panel, close, rows, footerY } = layout;

  f.rect(0, 0, f.W, f.H, INK, 0.38);
  f.bevelPanel(panel, { bg: "#141824", border: "#7d8fb3", accentBar: "#ffb347", cut: 3 });

  f.text("SETTINGS", panel.x + 9, panel.y + 9, "#fff2a0");
  f.pill(close, s.controllerMode === "remote" ? "BACK" : s.controllerConnected ? "B CLOSE" : "ESC", { border: "#657495", fg: "#d5c1a4" });

  for (const row of rows) drawSettingsRow(f, row, s.settingsFocus === row.index, fx);

  const hint = s.controllerMode === "remote"
    ? "SWIPE / RING · OK CHANGE · BACK CLOSE"
    : s.controllerConnected
      ? "L-STICK / D-PAD · A CHANGE · B CLOSE"
      : "ARROWS / CLICK TO CHANGE · ESC CLOSE";
  f.textC(hint, panel.x + Math.round(panel.w / 2), footerY, "#8b98bc");
}

/** One settings row; the subtab bar (`page`) draws as two tabs, the open one lit. */
export function drawSettingsRow(f: PanelsFrame, row: Rect & { def: SettingsRowDef }, focused: boolean, fx: ArcadeFx): void {
  const ty = row.y + Math.floor((row.h - 6) / 2);
  if (row.def.id === "page") {
    const half = Math.floor((row.w - 2) / 2);
    const passes = settingsPage() === "passes";
    for (const [i, label, open] of [[0, "GRAPHICS", !passes], [1, "GPU PASSES", passes]] as const) {
      const x = row.x + i * (half + 2);
      f.rect(x, row.y, half, row.h, open ? "#2a3550" : "#1b2132", open ? 0.96 : 0.78);
      if (open) f.strokeRect(x, row.y, half, row.h, focused ? "#ffb347" : "#657495");
      f.textC(label, x + Math.round(half / 2), ty, open ? (focused ? "#fff2a0" : "#c7d4e6") : "#8b98bc");
    }
    return;
  }
  const val = row.def.value(fx);
  const valText = focused ? `< ${val} >` : val;
  f.rect(row.x, row.y, row.w, row.h, focused ? "#2a3550" : "#1b2132", focused ? 0.96 : 0.78);
  if (focused) f.strokeRect(row.x, row.y, row.w, row.h, "#ffb347");
  const large = f.sim.controllerConnected && row.h >= 14 && textWidth(row.def.label + " " + valText, 2) <= row.w - 12;
  const scale = large ? 2 : 1;
  const y = large ? row.y + Math.floor((row.h - 10) / 2) : ty;
  f.text(row.def.label, row.x + 6, y, focused ? "#fff2a0" : "#c7d4e6", scale);
  f.text(valText, row.x + row.w - 6 - textWidth(valText, scale), y, focused ? "#8dff9a" : "#9ec4ff", scale);
}
