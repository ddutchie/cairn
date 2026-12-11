import { Button, Circle, HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { background, buttonStyle, controlSize, font, foregroundStyle, frame, lineLimit, opacity, padding, shapes, tint } from "@expo/ui/swift-ui/modifiers";
import { createLiveActivity, type LiveActivityEnvironment } from "expo-widgets";

import type { VoiceActivityProps } from "@/voice/activity-content";

/** Button targets the app listens for (`addUserInteractionListener`). */
export const VOICE_ACTIVITY_MUTE = "voice-mute";
export const VOICE_ACTIVITY_END = "voice-end";
export const VOICE_ACTIVITY_NAME = "CairnVoice";

export type VoiceActivityWidgetProps = VoiceActivityProps & {
  /** A still frame of the voice pill (see `waveFrame`). */
  wave: string;
  light: { accent: string; danger: string; pill: string; dot: string };
  dark: { accent: string; danger: string; pill: string; dot: string };
  sizes: { status: number; detail: number; compact: number };
};

/**
 * The voice session on the lock screen and in the Dynamic Island: what Cairn is
 * doing, the current step of the task, and Mute and End. Self-contained (the
 * widget runtime is isolated), so the strings arrive ready-made as props.
 */
function VoiceActivity(props: VoiceActivityWidgetProps, env: LiveActivityEnvironment) {
  "widget";
  const colors = env.colorScheme === "dark" ? props.dark : props.light;
  const accent = colors.accent;
  const icon = props.ended ? "pause.circle" : props.muted ? "mic.slash.fill" : "waveform";
  const dotColor = props.mood === "you" ? accent : colors.dot;
  // The Dynamic Island is always black, whatever the phone's appearance.
  const islandDotColor = props.mood === "you" ? props.dark.accent : props.dark.dot;
  // The dot-matrix pill: `size` is a dot, `gap` the space around it.
  const wave = (color: string, behind: string, size: number, gap: number) => {
    const columns: number[] = [];
    for (let c = 0; c < props.wave.length / 7; c++) columns.push(c);
    return (
      <HStack spacing={gap} modifiers={[padding({ horizontal: 12, vertical: 6 }), background(behind, shapes.capsule())]}>
        {columns.map((c) => (
          <VStack key={c} spacing={gap}>
            {[0, 1, 2, 3, 4, 5, 6].map((r) => (
              <Circle key={r} modifiers={[frame({ width: size, height: size }), foregroundStyle(color), opacity(Number(props.wave[c * 7 + r]) / 9)]} />
            ))}
          </VStack>
        ))}
      </HStack>
    );
  };
  const controls = props.ended ? null : (
    <HStack spacing={8}>
      <Button
        target="voice-mute"
        label={props.muted ? "Unmute" : "Mute"}
        systemImage={props.muted ? "mic.fill" : "mic.slash"}
        modifiers={[buttonStyle("bordered"), controlSize("small"), tint(accent)]}
      />
      <Button target="voice-end" label="End" systemImage="xmark" modifiers={[buttonStyle("bordered"), controlSize("small"), tint(colors.danger)]} />
    </HStack>
  );
  const status = (
    <Text modifiers={[font({ size: props.sizes.status, weight: "semibold" }), lineLimit(1)]}>
      {props.status}
    </Text>
  );
  const detail = (
    <Text modifiers={[font({ size: props.sizes.detail }), opacity(0.75), lineLimit(2)]}>
      {props.detail}
    </Text>
  );
  return {
    banner: (
      <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 14 })]}>
        <HStack spacing={10}>
          <Image systemName={icon} size={20} color={accent} />
          <VStack alignment="leading" spacing={2}>
            {status}
            {detail}
          </VStack>
          <Spacer />
        </HStack>
        {props.ended ? null : wave(dotColor, colors.pill, 4, 4)}
        {controls}
      </VStack>
    ),
    compactLeading: <Image systemName={icon} size={14} color={accent} />,
    compactTrailing: (
      <Text modifiers={[font({ size: props.sizes.compact, weight: "medium" }), foregroundStyle(accent), lineLimit(1)]}>
        {props.status}
      </Text>
    ),
    minimal: <Image systemName={icon} size={12} color={accent} />,
    expandedLeading: <Image systemName={icon} size={22} color={accent} />,
    expandedCenter: status,
    expandedBottom: (
      <VStack alignment="leading" spacing={8}>
        {detail}
        {props.ended ? null : wave(islandDotColor, props.dark.pill, 3.5, 3.5)}
        {controls}
      </VStack>
    ),
  };
}

export const voiceActivity = createLiveActivity<VoiceActivityWidgetProps>(VOICE_ACTIVITY_NAME, VoiceActivity);
