/**
 * In-game Graphics Settings modal (`G` or controller Options/Menu on title).
 * Draws a crisp bevelled panel over the live 3D scene so every toggle updates
 * visibly in real time.
 */
import { textWidth } from "../../../pixel/font";
import { arcadeFx } from "../../../pixel/fx-settings";
import { INK } from "../../../pixel/painter";
import type { PanelsFrame } from "./panels";

export function drawSettingsPanel(f: PanelsFrame): void {
  const s = f.sim;
  const fx = arcadeFx();
  const layout = s.settingsLayout();
  const { panel, close, rows, footerY } = layout;

  f.rect(0, 0, f.W, f.H, INK, 0.38);
  f.bevelPanel(panel, { bg: "#141824", border: "#7d8fb3", accentBar: "#ffb347", cut: 3 });

  f.text("GRAPHICS", panel.x + 9, panel.y + 9, "#fff2a0");
  f.pill(close, s.controllerMode === "remote" ? "BACK" : s.controllerConnected ? "B CLOSE" : "ESC", { border: "#657495", fg: "#d5c1a4" });

  for (const row of rows) {
    const focused = s.settingsFocus === row.index;
    const val = row.def.value(fx);
    const valText = focused ? `< ${val} >` : val;
    const ty = row.y + Math.floor((row.h - 6) / 2);

    f.rect(row.x, row.y, row.w, row.h, focused ? "#2a3550" : "#1b2132", focused ? 0.96 : 0.78);
    if (focused) f.strokeRect(row.x, row.y, row.w, row.h, "#ffb347");
    f.text(row.def.label, row.x + 6, ty, focused ? "#fff2a0" : "#c7d4e6");
    f.text(valText, row.x + row.w - 6 - textWidth(valText), ty, focused ? "#8dff9a" : "#9ec4ff");
  }

  const hint = s.controllerMode === "remote"
    ? "SWIPE / RING · OK CHANGE · BACK CLOSE"
    : s.controllerConnected
      ? "L-STICK / D-PAD · A CHANGE · B CLOSE"
      : "ARROWS / CLICK TO CHANGE · ESC CLOSE";
  f.textC(hint, panel.x + Math.round(panel.w / 2), footerY, "#8b98bc");
}
