import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { previewRows, type TaskPreviewRow } from "@cairn/shared/capture/note-tasks";
import { runTextAction } from "@/chat/agent";
import { BottomSheet, BottomSheetHeader } from "@/components/BottomSheet";
import { toast } from "@/components/Toast";
import { TaskPreviewList } from "@/components/tasks/TaskPreviewList";
import { createKeptTasks, projectTaskTitles, proposeTasksFromNote } from "@/tasks/task-preview";
import { useTheme, type as typeScale, type Theme } from "@/theme";

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "review"; projectId: string; projectName: string; rows: TaskPreviewRow[] };

const friendly = (e: unknown): string => {
  const msg = e instanceof Error ? e.message : String(e);
  if (/network|fetch|connect|\(5\d\d\)/i.test(msg)) return "This needs a connection. Reconnect and try again.";
  return msg || "Something went wrong. Try again.";
};

/**
 * A note's "Turn into tasks": the AI reads the note once and proposes cards,
 * which wait here until the user keeps, edits and creates them. Nothing is
 * written before Create; each card made links back to the note. Render it
 * only while open.
 */
export function NoteTasksSheet({ noteId, noteTitle, onClose }: { noteId: string; noteTitle: string; onClose: () => void }) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  // Sets state only once the AI answers, so the opening effect can start it.
  const propose = useCallback(async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await proposeTasksFromNote(noteId, (prompt) => runTextAction(prompt, undefined, ctrl.signal));
      if (ctrl.signal.aborted) return;
      setPhase(
        res.drafts.length === 0
          ? { kind: "empty" }
          : { kind: "review", projectId: res.projectId, projectName: res.projectName, rows: previewRows(res.drafts, projectTaskTitles(res.projectId)) },
      );
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setPhase({ kind: "error", message: friendly(e) });
    }
  }, [noteId]);

  // Mounted only while open, so each opening starts fresh in "loading".
  useEffect(() => {
    // The state is set after the AI answers, not during the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void propose();
    return () => abort.current?.abort();
  }, [propose]);

  const retry = () => {
    setPhase({ kind: "loading" });
    void propose();
  };

  const close = () => {
    abort.current?.abort();
    onClose();
  };

  return (
    <BottomSheet visible onClose={close} maxHeight="85%" avoidKeyboard>
      <BottomSheetHeader title="Turn into tasks" onCancel={close} />
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {phase.kind === "loading" ? (
          <View style={s.center} accessibilityLiveRegion="polite">
            <ActivityIndicator color={t.textSecondary} />
            <Text style={s.muted}>Reading the note…</Text>
          </View>
        ) : phase.kind === "error" ? (
          <View style={s.center}>
            <Text style={s.error} accessibilityRole="alert">{phase.message}</Text>
            <Pressable onPress={retry} accessibilityRole="button" style={s.retry}>
              <Text style={s.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : phase.kind === "empty" ? (
          <View style={s.center}>
            <Text style={s.muted}>No tasks found in this note.</Text>
          </View>
        ) : (
          <TaskPreviewList
            rows={phase.rows}
            onRowsChange={(rows) => setPhase({ ...phase, rows })}
            destination={`${phase.projectName}, linked to “${noteTitle || "Untitled"}”`}
            busy={busy}
            onDismiss={close}
            onCreate={(drafts) => {
              setBusy(true);
              try {
                const ids = createKeptTasks({ projectId: phase.projectId, linkNoteId: noteId }, drafts);
                toast.success(ids.length === 1 ? "Created 1 task" : `Created ${ids.length} tasks`);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    body: { padding: 16, paddingBottom: 32 },
    center: { alignItems: "center", gap: 12, paddingVertical: 24 },
    muted: { ...typeScale.body, color: t.textSecondary, textAlign: "center" },
    error: { ...typeScale.body, color: t.danger, textAlign: "center" },
    retry: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: t.surface2 },
    retryText: { ...typeScale.body, color: t.textPrimary, fontWeight: "600" },
  });
}
