import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { bottomPanelFrame, type CornerSafeInsets } from "@cairn/shared/arcade/pixel/screen-corners";

// The games' own palette, so the results read as part of the arcade rather than
// as a sheet from the rest of the app.
const PANEL = "#121829";
const FRAME = "#ffb347";
const TITLE = "#fff2a0";
const LINK = "#8dff9a";
const PLAIN = "#94a6cc";

/**
 * The card shown when a run ends: the tasks you cleared, each opening its task.
 * It is a pixel-style panel with an X, because the game itself has no way to
 * close its own end screen while an overlay is on top of it.
 */
export function RunResultsCard({
  tasks,
  insets,
  onOpen,
  onDismiss,
}: {
  tasks: ClearedTask[];
  /** Corner-safe insets: `bottomLeft`/`bottomRight` also clear the Duo side rail. */
  insets: CornerSafeInsets;
  onOpen: (id: string) => void;
  onDismiss: () => void;
}) {
  return (
    <View style={StyleSheet.absoluteFill}>
      {/* Tapping away closes the panel, so the game's retry button stays reachable. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} accessible={false} />
      <View style={[styles.card, bottomPanelFrame(insets)]}>
        <View style={styles.accentBar} />
        <View style={styles.header}>
          <Text style={styles.title}>
            You cleared {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
          </Text>
          <Pressable onPress={onDismiss} style={styles.close} hitSlop={9} accessibilityRole="button" accessibilityLabel="Dismiss results">
            <Text style={styles.closeText}>X</Text>
          </Pressable>
        </View>
        <ScrollView>
          {tasks.map((t) =>
            t.id ? (
              <Pressable
                key={t.title}
                style={styles.row}
                onPress={() => onOpen(t.id!)}
                accessibilityRole="button"
                accessibilityLabel={`Open task ${t.title}`}
              >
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
        {tasks.some((t) => t.id) ? <Text style={styles.note}>The game changed nothing: open one to finish it for real.</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    maxHeight: "38%",
    padding: 12,
    borderRadius: 2,
    borderWidth: 2,
    borderColor: FRAME,
    backgroundColor: PANEL,
  },
  accentBar: { height: 2, backgroundColor: FRAME, marginHorizontal: -12, marginTop: -12, marginBottom: 8 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 2 },
  title: { flexShrink: 1, color: TITLE, fontSize: 14, fontWeight: "700", fontFamily: "Menlo", letterSpacing: 0.5 },
  close: { width: 26, height: 26, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: FRAME, borderRadius: 2, backgroundColor: "#2a1d2b" },
  closeText: { color: TITLE, fontSize: 13, fontWeight: "700", fontFamily: "Menlo" },
  row: { minHeight: 32, justifyContent: "center", paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: "#26375e" },
  link: { color: LINK, fontSize: 13, fontFamily: "Menlo", textDecorationLine: "underline" },
  plain: { color: PLAIN, fontSize: 13, fontFamily: "Menlo" },
  note: { color: PLAIN, fontSize: 10, fontFamily: "Menlo", marginTop: 6 },
});
