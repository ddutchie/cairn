import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ClearedTask } from "@cairn/shared/arcade/pixel/results";

/** The card shown when a run ends: the tasks you cleared, each opening its task. */
export function RunResultsCard({ tasks, bottom, onOpen }: { tasks: ClearedTask[]; bottom: number; onOpen: (id: string) => void }) {
  return (
    <View style={[styles.card, { bottom }]}>
      <Text style={styles.title}>
        You cleared {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
      </Text>
      <ScrollView>
        {tasks.map((t) =>
          t.id ? (
            <Pressable key={t.title} style={styles.row} onPress={() => onOpen(t.id!)} accessibilityRole="button" accessibilityLabel={`Open task ${t.title}`}>
              <Text style={styles.link} numberOfLines={1}>
                {t.title}
              </Text>
            </Pressable>
          ) : (
            <View key={t.title} style={styles.row}>
              <Text style={styles.plain} numberOfLines={1}>
                {t.title}
              </Text>
            </View>
          ),
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Over the game's own palette, not the app theme.
  card: { position: "absolute", left: 16, right: 16, maxHeight: "38%", padding: 12, borderRadius: 12, backgroundColor: "rgba(11,13,20,0.92)" },
  title: { color: "#fff2a0", fontSize: 15, fontWeight: "700", marginBottom: 4 },
  row: { minHeight: 36, justifyContent: "center" },
  link: { color: "#ffffff", fontSize: 15, textDecorationLine: "underline" },
  plain: { color: "#a8b0c8", fontSize: 15 },
});
