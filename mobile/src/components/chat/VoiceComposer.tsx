import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Canvas, Points, vec } from "@shopify/react-native-skia";
import { Keyboard, Mic, MicOff, PhoneOff } from "lucide-react-native";
import { useReducedMotion } from "react-native-reanimated";

import { easeLevel, PILL_OFF, PILL_ROWS, pillDots, pillGrid, pillMood, type PillMood } from "@cairn/shared/voice/pill";
import type { VoicePhase } from "@cairn/shared/voice/session-machine";
import { haptics } from "@/haptics";
import { KEYBOARD_OPEN_GAP, type as typeScale, useIsDark, useTheme, withAlpha, type Theme } from "@/theme";
import type { VoiceActivityProps } from "@/voice/activity-content";

import { GUTTER } from "./attachment-panel/constants";
import { Glass } from "./attachment-panel/glass";
import { RestingStickyView } from "./RestingStickyView";

/** The pill is a little black display in the dark theme and a pale stone one in the light theme (as on desktop). */
const PILL_LOOK = {
  dark: { background: "#050505", dot: "#fff6e3" },
  light: { background: "#e9e6df", dot: "#3b3934" },
};
const FRAME_MS = 33;

/**
 * Stands in for the composer during a voice conversation: a dot-matrix pill that
 * moves with whoever is talking, with buttons to type instead, mute and end.
 * Tapping the pill cuts Cairn off.
 */
export function VoiceComposer({
  phase,
  display,
  paused,
  error,
  level,
  onInterrupt,
  onMute,
  onEnd,
  onType,
  leftInset,
  closedLift,
  onLayoutHeight,
}: {
  phase: VoicePhase;
  display: VoiceActivityProps;
  paused: boolean;
  error: string | null;
  level: () => number;
  onInterrupt: () => void;
  onMute: () => void;
  onEnd: () => void;
  onType: () => void;
  leftInset: number;
  closedLift: number;
  onLayoutHeight: (h: number) => void;
}) {
  const t = useTheme();
  const look = PILL_LOOK[useIsDark() ? "dark" : "light"];
  const styles = useMemo(() => makeStyles(t), [t]);
  const overlayStyle = useMemo(() => ({ position: "absolute" as const, left: leftInset, right: 0, bottom: 0 }), [leftInset]);
  const speaking = phase === "speaking" && !display.muted && !paused;
  const caption =
    error ??
    (paused
      ? `${display.status}. ${display.detail}`
      : display.muted
        ? "Muted"
        : speaking
          ? "Speaking. Tap to interrupt"
          : phase === "thinking"
            ? display.detail
            : display.status);

  return (
    <RestingStickyView offset={{ closed: -closedLift, opened: -KEYBOARD_OPEN_GAP }} style={overlayStyle}>
      <View onLayout={(e) => onLayoutHeight(e.nativeEvent.layout.height)}>
        <View style={styles.wrap}>
          <Glass radius={28} interactive={false} fallbackTint={withAlpha(t.surface2, 0.92)} style={styles.glass}>
            <View style={styles.row}>
              <RoundButton label="Type instead" onPress={onType} styles={styles}>
                <Keyboard size={18} color={t.textSecondary} />
              </RoundButton>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={speaking ? "Stop speaking" : display.muted ? "Unmute" : caption}
                onPress={() => {
                  if (!speaking && !display.muted) return;
                  haptics.selection();
                  if (speaking) onInterrupt();
                  else onMute();
                }}
                style={[styles.pill, { backgroundColor: look.background }]}
              >
                <Dots mood={pillMood(phase, display.muted || paused)} level={level} dot={look.dot} accent={t.accent} />
              </Pressable>
              <RoundButton label={display.muted ? "Unmute" : "Mute"} onPress={onMute} styles={styles}>
                {display.muted ? <MicOff size={18} color={t.textSecondary} /> : <Mic size={18} color={t.accent} />}
              </RoundButton>
              <RoundButton label="End voice" onPress={onEnd} styles={styles}>
                <PhoneOff size={18} color={t.danger} />
              </RoundButton>
            </View>
            <Text style={styles.caption} numberOfLines={2} accessibilityLiveRegion="polite">
              {caption}
            </Text>
          </Glass>
        </View>
      </View>
    </RestingStickyView>
  );
}

function RoundButton({ label, onPress, styles, children }: { label: string; onPress: () => void; styles: ReturnType<typeof makeStyles>; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={styles.button}
    >
      {children}
    </Pressable>
  );
}

/** The dots themselves. The animation is shared with the desktop app (shared/voice/pill.ts). */
function Dots({ mood, level, dot, accent }: { mood: PillMood; level: () => number; dot: string; accent: string }) {
  const still = useReducedMotion() || mood === "quiet";
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState({ time: 0, level: 0 });

  useEffect(() => {
    if (still) return;
    const start = Date.now();
    const id = setInterval(() => {
      const time = (Date.now() - start) / 1000;
      const heard = level();
      setFrame((f) => ({ time, level: easeLevel(f.level, heard) }));
    }, FRAME_MS);
    return () => clearInterval(id);
  }, [still, level]);

  const { step, cols, left } = pillGrid(size.width, size.height);
  // Dots of a similar brightness are drawn together.
  const groups = new Map<number, ReturnType<typeof vec>[]>();
  if (step > 0) {
    const dots = pillDots(mood, still ? 1.3 : frame.time, still ? 0.5 : frame.level, cols);
    dots.forEach((bright, i) => {
      const key = Math.round(bright * 8);
      const point = vec(left + Math.floor(i / PILL_ROWS) * step, step / 2 + (i % PILL_ROWS) * step);
      const group = groups.get(key);
      if (group) group.push(point);
      else groups.set(key, [point]);
    });
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={(e) => setSize(e.nativeEvent.layout)}>
      <Canvas style={StyleSheet.absoluteFill}>
        {Array.from(groups, ([key, points]) => (
          <Points
            key={key}
            points={points}
            mode="points"
            style="stroke"
            strokeWidth={step * 0.56}
            strokeCap="round"
            // The user's own voice shows in the accent colour.
            color={mood === "you" && key / 8 > PILL_OFF + 0.05 ? accent : dot}
            opacity={key / 8}
          />
        ))}
      </Canvas>
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    wrap: { paddingHorizontal: GUTTER, paddingTop: 8 },
    glass: { overflow: "hidden", borderCurve: "continuous", padding: 8, gap: 4 },
    row: { flexDirection: "row", alignItems: "center", gap: 6 },
    pill: { flex: 1, height: 44, borderRadius: 22, overflow: "hidden" },
    button: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: t.surface },
    caption: { ...typeScale.caption, color: t.textSecondary, textAlign: "center" },
  });
}
