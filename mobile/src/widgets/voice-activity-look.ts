/** The theme colours and text sizes the voice Live Activity draws with (the widget can't read them itself). */
import { Appearance, PixelRatio } from "react-native";

import { applyAccentToTheme, darkTheme, getAccentId, lightTheme, type as typeScale } from "@/theme";
import { waveFrame, type VoiceActivityProps } from "@/voice/activity-content";

import type { VoiceActivityWidgetProps } from "./voice-activity";

export function withActivityLook(props: VoiceActivityProps): VoiceActivityWidgetProps {
  const accent = getAccentId();
  const light = applyAccentToTheme(lightTheme, accent, true);
  const dark = applyAccentToTheme(darkTheme, accent, false);
  // Follow the OS text size, capped as the home-screen widgets are so it still fits.
  const scale = Math.min(1.3, Math.max(1, PixelRatio.getFontScale()));
  return {
    ...props,
    wave: waveFrame(props.mood),
    // iOS tells a Lock Screen activity it's dark even on a light phone, so the app says which it is.
    appearance: Appearance.getColorScheme() === "light" ? "light" : "dark",
    // Your voice is drawn in the accent colour, everything else in the pill's own dot colour.
    light: { accent: light.accent, danger: light.danger, card: light.surface, text: light.textPrimary, pill: light.voicePill, dot: light.voicePillDot },
    dark: { accent: dark.accent, danger: dark.danger, card: dark.surface, text: dark.textPrimary, pill: dark.voicePill, dot: dark.voicePillDot },
    sizes: {
      status: typeScale.label.fontSize * scale,
      detail: typeScale.caption.fontSize * scale,
      compact: typeScale.micro.fontSize * scale,
    },
  };
}
