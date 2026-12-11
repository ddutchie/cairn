import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AudioLines, Mic, MicOff, PhoneOff } from "lucide-react-native";

import { haptics } from "@/haptics";
import { type as typeScale, useTheme, type Theme } from "@/theme";
import type { VoiceActivityProps } from "@/voice/activity-content";

/**
 * The voice conversation at the end of the transcript: what Cairn is doing, the
 * current step, and Mute and End (the same controls the lock screen shows).
 * Shown while the user is typing during voice; otherwise the voice pill stands
 * in for the composer (VoiceComposer).
 */
export function VoiceBar({
  display,
  error,
  onMute,
  onEnd,
  onShowPill,
}: {
  display: VoiceActivityProps;
  error: string | null;
  onMute: () => void;
  onEnd: () => void;
  /** Put the voice pill back in place of the composer. */
  onShowPill: () => void;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <View style={styles.text}>
        <Text style={styles.status}>{display.status}</Text>
        <Text style={styles.detail} numberOfLines={2}>
          {error ?? display.detail}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Show voice"
        hitSlop={8}
        onPress={() => {
          haptics.selection();
          onShowPill();
        }}
        style={styles.button}
      >
        <AudioLines size={18} color={t.textSecondary} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={display.muted ? "Unmute" : "Mute"}
        hitSlop={8}
        onPress={() => {
          haptics.selection();
          onMute();
        }}
        style={styles.button}
      >
        {display.muted ? <MicOff size={18} color={t.textSecondary} /> : <Mic size={18} color={t.accent} />}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="End voice"
        hitSlop={8}
        onPress={() => {
          haptics.selection();
          onEnd();
        }}
        style={[styles.button, styles.end]}
      >
        <PhoneOff size={18} color={t.danger} />
      </Pressable>
    </View>
  );
}

/** A voice task that stopped before it finished (End, or iOS closed Cairn): carry on or let it go. */
export function ResumeTaskCard({
  steps,
  ask,
  onContinue,
  onDismiss,
}: {
  steps: number;
  ask: string;
  onContinue: () => void;
  onDismiss: () => void;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const what = ask.trim() ? `“${ask.trim()}”` : "A voice task";
  return (
    <View style={styles.resume}>
      <Text style={styles.status}>{steps > 0 ? `Paused at step ${steps}` : "Paused"}</Text>
      <Text style={styles.detail} numberOfLines={3}>
        {what} stopped when voice ended. Continue picks up after the last finished step.
      </Text>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            onContinue();
          }}
          style={styles.primary}
        >
          <Text style={styles.primaryText}>Continue</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            onDismiss();
          }}
          hitSlop={8}
        >
          <Text style={styles.secondaryText}>Dismiss</Text>
        </Pressable>
      </View>
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: t.surface2,
      borderWidth: 1,
      borderColor: t.border,
    },
    text: { flex: 1, gap: 2 },
    status: { ...typeScale.label, color: t.textPrimary },
    detail: { ...typeScale.caption, color: t.textSecondary },
    button: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: t.surface },
    end: { borderWidth: 1, borderColor: t.border },
    resume: {
      gap: 6,
      marginBottom: 14,
      padding: 14,
      borderRadius: 14,
      backgroundColor: t.surface2,
      borderWidth: 1,
      borderColor: t.border,
    },
    actions: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 4 },
    primary: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: t.accent },
    primaryText: { ...typeScale.control, color: t.accentFg },
    secondaryText: { ...typeScale.control, color: t.textSecondary },
  });
}
