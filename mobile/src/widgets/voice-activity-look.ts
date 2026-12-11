/** The theme colours and text sizes the voice Live Activity draws with (the widget can't read them itself). */
import { PixelRatio } from "react-native";

import { applyAccentToTheme, darkTheme, getAccentId, lightTheme, type as typeScale } from "@/theme";
import type { VoiceActivityProps } from "@/voice/activity-content";

import type { VoiceActivityWidgetProps } from "./voice-activity";

export function withActivityLook(props: VoiceActivityProps): VoiceActivityWidgetProps {
  const accent = getAccentId();
  const light = applyAccentToTheme(lightTheme, accent, true);
  const dark = applyAccentToTheme(darkTheme, accent, false);
  // Follow the OS text size, capped as the home-screen widgets are so it still fits.
  const scale = Math.min(1.3, Math.max(1, PixelRatio.getFontScale()));
  return {
    ...props,
    light: { accent: light.accent, danger: light.danger },
    dark: { accent: dark.accent, danger: dark.danger },
    sizes: {
      status: typeScale.label.fontSize * scale,
      detail: typeScale.caption.fontSize * scale,
      compact: typeScale.micro.fontSize * scale,
    },
  };
}
