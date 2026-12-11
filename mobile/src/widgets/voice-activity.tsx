import { Button, HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { buttonStyle, controlSize, font, foregroundStyle, lineLimit, opacity, padding, tint } from "@expo/ui/swift-ui/modifiers";
import { createLiveActivity, type LiveActivityEnvironment } from "expo-widgets";

import type { VoiceActivityProps } from "@/voice/activity-content";

/** Button targets the app listens for (`addUserInteractionListener`). */
export const VOICE_ACTIVITY_MUTE = "voice-mute";
export const VOICE_ACTIVITY_END = "voice-end";
export const VOICE_ACTIVITY_NAME = "CairnVoice";

/**
 * The voice session on the lock screen and in the Dynamic Island: what Cairn is
 * doing, the current step of the task, and Mute and End. Self-contained (the
 * widget runtime is isolated), so the strings arrive ready-made as props.
 */
function VoiceActivity(props: VoiceActivityProps, env: LiveActivityEnvironment) {
  "widget";
  const dark = env.colorScheme === "dark";
  const accent = dark ? "#8faf6f" : "#5c7a3f";
  const icon = props.ended ? "pause.circle" : props.muted ? "mic.slash.fill" : "waveform";
  const controls = props.ended ? null : (
    <HStack spacing={8}>
      <Button
        target="voice-mute"
        label={props.muted ? "Unmute" : "Mute"}
        systemImage={props.muted ? "mic.fill" : "mic.slash"}
        modifiers={[buttonStyle("bordered"), controlSize("small"), tint(accent)]}
      />
      <Button target="voice-end" label="End" systemImage="xmark" modifiers={[buttonStyle("bordered"), controlSize("small"), tint("#d0453a")]} />
    </HStack>
  );
  const status = (
    <Text modifiers={[font({ size: 15, weight: "semibold" }), lineLimit(1)]}>
      {props.status}
    </Text>
  );
  const detail = (
    <Text modifiers={[font({ size: 13 }), opacity(0.75), lineLimit(2)]}>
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
        {controls}
      </VStack>
    ),
    compactLeading: <Image systemName={icon} size={14} color={accent} />,
    compactTrailing: (
      <Text modifiers={[font({ size: 12, weight: "medium" }), foregroundStyle(accent), lineLimit(1)]}>
        {props.status}
      </Text>
    ),
    minimal: <Image systemName={icon} size={12} color={accent} />,
    expandedLeading: <Image systemName={icon} size={22} color={accent} />,
    expandedCenter: status,
    expandedBottom: (
      <VStack alignment="leading" spacing={8}>
        {detail}
        {controls}
      </VStack>
    ),
  };
}

export const voiceActivity = createLiveActivity<VoiceActivityProps>(VOICE_ACTIVITY_NAME, VoiceActivity);
