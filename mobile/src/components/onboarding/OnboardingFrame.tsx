import { useMemo, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeft } from "lucide-react-native";

import { PressableScale } from "@/components/PressableScale";
import { OnboardingStack } from "@/components/onboarding/OnboardingStack";
import { haptics } from "@/haptics";
import type { OnboardingStep } from "@/lib/first-run-setup";
import { useCreaseClearance } from "@/lib/use-fold";
import { useMotion } from "@/lib/use-motion";
import { useTheme, type as typeScale, type Theme } from "@/theme";

/** Widest the content column gets, so it reads as a phone screen on an iPad or an unfolded Duo. */
const MAX_CONTENT_WIDTH = 520;
const SIDE_PAD = 24;

export interface FrameAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  accessibilityHint?: string;
}

/**
 * One screen of the iPhone first-run flow, full screen: Back and Skip along the
 * top, the progress stack, a title and a line under it, the step's own content,
 * and the main button pinned at the bottom with an optional quieter one under it.
 *
 * The stack stays mounted while the rest of the screen changes, so moving on
 * drops a slab onto it. `screenKey` changes with the screen, so its content
 * fades in fresh (instantly under reduce motion). Content keeps to one side of
 * the crease on an unfolded iPhone Duo in book pose.
 */
export function OnboardingFrame({
  steps,
  step,
  screenKey,
  title,
  subtitle,
  children,
  primary,
  secondary,
  onBack,
  onSkip,
  skipLabel = "Skip",
}: {
  steps: readonly OnboardingStep[];
  step: OnboardingStep;
  /** Changes whenever the screen's content does (a step, or a view inside one). */
  screenKey: string;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  primary?: FrameAction;
  secondary?: FrameAction;
  onBack?: () => void;
  onSkip?: () => void;
  skipLabel?: string;
}) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const insets = useSafeAreaInsets();
  const motion = useMotion();
  const crease = useCreaseClearance();
  const sidePad = { paddingLeft: SIDE_PAD + crease.shift.left, paddingRight: SIDE_PAD + crease.shift.right };

  return (
    <View style={[s.root, { backgroundColor: t.background, paddingTop: insets.top }]} onLayout={crease.onLayout}>
      <View style={[s.topBar, sidePad]}>
        {onBack ? (
          <Pressable
            onPress={() => {
              haptics.selection();
              onBack();
            }}
            hitSlop={12}
            style={s.topButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ChevronLeft size={20} color={t.accent} />
            <Text style={[s.topText, { color: t.accent }]}>Back</Text>
          </Pressable>
        ) : (
          <View />
        )}
        {onSkip ? (
          <Pressable
            onPress={() => {
              haptics.selection();
              onSkip();
            }}
            hitSlop={12}
            style={s.topButton}
            accessibilityRole="button"
          >
            <Text style={[s.topText, { color: t.textSecondary }]}>{skipLabel}</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        style={s.flex}
        contentContainerStyle={[s.scroll, sidePad]}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.column}>
          <OnboardingStack steps={steps} step={step} />
          <Animated.View key={screenKey} entering={motion.reduced ? undefined : FadeIn.duration(220)} style={s.content}>
            <Text style={[s.title, { color: t.textPrimary }]} accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? <Text style={[s.subtitle, { color: t.textSecondary }]}>{subtitle}</Text> : null}
            {children ? <View style={s.body}>{children}</View> : null}
          </Animated.View>
        </View>
      </ScrollView>

      {primary || secondary ? (
        <View style={[s.footer, sidePad, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={s.column}>
            {primary ? (
              <PressableScale
                onPress={primary.onPress}
                disabled={primary.disabled || primary.busy}
                style={[s.primary, { backgroundColor: t.accent, opacity: primary.disabled ? 0.5 : 1 }]}
                accessibilityRole="button"
                accessibilityLabel={primary.label}
                accessibilityHint={primary.accessibilityHint}
                accessibilityState={{ disabled: !!primary.disabled, busy: !!primary.busy }}
              >
                {primary.busy ? <ActivityIndicator color={t.accentFg} /> : <Text style={[s.primaryText, { color: t.accentFg }]}>{primary.label}</Text>}
              </PressableScale>
            ) : null}
            {secondary ? (
              <Pressable
                onPress={() => {
                  haptics.selection();
                  secondary.onPress();
                }}
                disabled={secondary.disabled || secondary.busy}
                style={s.secondary}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityHint={secondary.accessibilityHint}
              >
                <Text style={[s.secondaryText, { color: secondary.disabled ? t.textTertiary : t.accent }]}>{secondary.label}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    root: { flex: 1 },
    flex: { flex: 1 },
    topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
    topButton: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 8 },
    topText: { ...typeScale.control },
    scroll: { flexGrow: 1, paddingBottom: 24 },
    column: { width: "100%", maxWidth: MAX_CONTENT_WIDTH, alignSelf: "center" },
    content: { marginTop: 18 },
    title: { ...typeScale.display, textAlign: "center" },
    subtitle: { ...typeScale.body, textAlign: "center", marginTop: 8 },
    body: { marginTop: 24, gap: 12 },
    footer: {
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.borderSubtle,
      backgroundColor: t.background,
    },
    primary: { height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center" },
    primaryText: { ...typeScale.subtitle },
    secondary: { alignSelf: "center", paddingVertical: 12, paddingHorizontal: 16 },
    secondaryText: { ...typeScale.control },
  });
}
