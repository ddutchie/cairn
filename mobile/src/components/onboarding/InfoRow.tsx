import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme, type as typeScale } from "@/theme";

/**
 * A line of information in the first-run flow that isn't a button: an icon in a
 * soft square, a title and a line under it. Used for what Cairn does on the
 * welcome screen, voice tips, and the summary at the end.
 */
export function InfoRow({ icon, title, detail }: { icon: ReactNode; title: string; detail?: string }) {
  const t = useTheme();
  return (
    <View style={styles.row} accessible accessibilityLabel={detail ? `${title}. ${detail}` : title}>
      <View style={[styles.iconBox, { backgroundColor: t.surface2 }]}>{icon}</View>
      <View style={styles.main}>
        <Text style={[styles.title, { color: t.textPrimary }]}>{title}</Text>
        {detail ? <Text style={[styles.detail, { color: t.textSecondary }]}>{detail}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 4 },
  iconBox: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  main: { flex: 1 },
  title: { ...typeScale.control },
  detail: { ...typeScale.caption, marginTop: 2 },
});
