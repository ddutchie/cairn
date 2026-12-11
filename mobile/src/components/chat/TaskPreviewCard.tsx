import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { createFromPreview, dismissTaskPreview, getPreviewRows, setPreviewRows, type PendingTaskPreview } from "@/chat/task-preview-store";
import { TaskPreviewList } from "@/components/tasks/TaskPreviewList";
import { useTheme, type as typeScale, type Theme } from "@/theme";

/**
 * Chat's `propose_tasks` card, at the end of the transcript. The turn waits on
 * it: Create hands the kept cards back to the tool, which makes them; Dismiss
 * makes none.
 */
export function TaskPreviewCard({ pending }: { pending: PendingTaskPreview }) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  // Seeded from the store: this card remounts when the app resumes, and edits must stay.
  const [rows, setRows] = useState(() => getPreviewRows(pending));
  const destination = pending.noteTitle ? `${pending.projectName}, linked to “${pending.noteTitle}”` : pending.projectName;
  return (
    <View style={s.card} accessibilityLabel="Proposed tasks to review">
      <Text style={s.heading}>{rows.length === 1 ? "Create this task?" : "Create these tasks?"}</Text>
      <TaskPreviewList
        rows={rows}
        onRowsChange={(next) => { setRows(next); setPreviewRows(pending.id, next); }}
        destination={destination}
        onCreate={(drafts) => { createFromPreview(drafts); }}
        onDismiss={() => { dismissTaskPreview(); }}
      />
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    card: { marginVertical: 8, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, gap: 10 },
    heading: { ...typeScale.subtitle, color: t.textPrimary },
  });
}
