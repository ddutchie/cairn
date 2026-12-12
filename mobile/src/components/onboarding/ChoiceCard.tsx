import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Check, ChevronRight } from "lucide-react-native";

import { PressableScale } from "@/components/PressableScale";
import { useTheme, type as typeScale, withAlpha } from "@/theme";

/**
 * A tappable card in the first-run flow: an icon, a title, a line or two under
 * it, and on the right a tick when chosen or a chevron when it opens something.
 * `role="radio"` for one-of choices, `"button"` for rows that open a screen.
 */
export function ChoiceCard({
  icon,
  title,
  detail,
  badge,
  selected = false,
  role = "button",
  onPress,
  accessibilityHint,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  /** A short tag beside the title, like "Recommended". */
  badge?: string;
  selected?: boolean;
  role?: "button" | "radio";
  onPress: () => void;
  accessibilityHint?: string;
}) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      style={[
        styles.card,
        {
          backgroundColor: selected ? t.accentDim : t.surface,
          borderColor: selected ? withAlpha(t.accent, 0.6) : t.border,
        },
      ]}
      accessibilityRole={role}
      accessibilityState={role === "radio" ? { checked: selected } : undefined}
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      accessibilityHint={accessibilityHint}
    >
      {icon ? <View style={[styles.icon, { backgroundColor: selected ? withAlpha(t.accent, 0.16) : t.surface2 }]}>{icon}</View> : null}
      <View style={styles.main}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: t.textPrimary }]}>{title}</Text>
          {badge ? (
            <View style={[styles.badge, { backgroundColor: withAlpha(t.accent, 0.14) }]}>
              <Text style={[styles.badgeText, { color: t.accent }]}>{badge}</Text>
            </View>
          ) : null}
        </View>
        {detail ? <Text style={[styles.detail, { color: t.textSecondary }]}>{detail}</Text> : null}
      </View>
      {role === "radio" ? (
        selected ? (
          <Check size={20} color={t.accent} strokeWidth={2.5} />
        ) : (
          <View style={[styles.radio, { borderColor: t.border }]} />
        )
      ) : (
        <ChevronRight size={20} color={t.textTertiary} />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  main: { flex: 1, gap: 3 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  title: { ...typeScale.subtitle },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  badgeText: { ...typeScale.micro },
  detail: { ...typeScale.caption },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5 },
});
