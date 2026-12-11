import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Check, X } from "lucide-react-native";
import { keptDrafts, type TaskPreviewRow } from "@cairn/shared/capture/note-tasks";
import { PRIORITIES, type CaptureTaskDraft, type Priority } from "@cairn/shared/capture/types";
import { haptics } from "@/haptics";
import { useTheme, type as typeScale, type Theme } from "@/theme";

const nextPriority = (p?: Priority): Priority => PRIORITIES[(PRIORITIES.indexOf(p ?? "medium") + 1) % PRIORITIES.length];

/**
 * The proposed cards, before any exist: tick or untick each, edit its title,
 * tap the priority to change it, clear a due date. Create makes only the kept
 * ones. Shared by chat's `propose_tasks` card and a note's "Turn into tasks".
 */
export function TaskPreviewList({
  rows,
  onRowsChange,
  onCreate,
  onDismiss,
  destination,
  busy = false,
}: {
  rows: TaskPreviewRow[];
  onRowsChange: (rows: TaskPreviewRow[]) => void;
  /** Create the kept drafts. A thrown error is shown under the list. */
  onCreate: (drafts: CaptureTaskDraft[]) => void | Promise<void>;
  onDismiss: () => void;
  /** Where the cards go, e.g. "Launch · linked to “Plan”". */
  destination?: string;
  busy?: boolean;
}) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const [error, setError] = useState<string | null>(null);
  const kept = useMemo(() => keptDrafts(rows), [rows]);
  const update = (i: number, patch: Partial<TaskPreviewRow>) => {
    setError(null);
    onRowsChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const create = async () => {
    if (kept.length === 0 || busy) return;
    setError(null);
    try {
      await onCreate(kept);
      haptics.success();
    } catch (e) {
      haptics.warning();
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View style={s.wrap}>
      <Text style={s.count}>
        {`${kept.length} of ${rows.length} kept`}
        {destination ? <Text style={s.destination}>{`  ·  ${destination}`}</Text> : null}
      </Text>
      {rows.map((r, i) => (
        <View key={i} style={[s.row, !r.keep && s.rowOff]}>
          <Pressable
            onPress={() => { haptics.selection(); update(i, { keep: !r.keep }); }}
            hitSlop={8}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: r.keep }}
            accessibilityLabel={`Keep “${r.title || "untitled"}”`}
            style={[s.box, r.keep && s.boxOn]}
          >
            {r.keep ? <Check size={14} color={t.accentFg} strokeWidth={3} /> : null}
          </Pressable>
          <View style={s.main}>
            <TextInput
              style={s.title}
              value={r.title}
              onChangeText={(title) => update(i, { title })}
              placeholder="Task title"
              placeholderTextColor={t.textTertiary}
              accessibilityLabel="Task title"
              multiline
              blurOnSubmit
            />
            {r.description ? <Text style={s.description} numberOfLines={2}>{r.description}</Text> : null}
            <View style={s.meta}>
              <Pressable
                onPress={() => { haptics.selection(); update(i, { priority: nextPriority(r.priority) }); }}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Priority ${r.priority ?? "medium"}`}
                accessibilityHint="Changes the priority"
                style={s.chip}
              >
                <Text style={s.chipText}>{r.priority ?? "medium"}</Text>
              </Pressable>
              {r.dueDate ? (
                <Pressable
                  onPress={() => update(i, { dueDate: undefined })}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Due ${r.dueDate}`}
                  accessibilityHint="Clears the due date"
                  style={[s.chip, s.chipRow]}
                >
                  <Text style={s.chipText}>{`Due ${r.dueDate}`}</Text>
                  <X size={11} color={t.textTertiary} />
                </Pressable>
              ) : null}
              {r.duplicate ? <Text style={s.note}>Already on the board</Text> : null}
            </View>
          </View>
        </View>
      ))}
      {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : null}
      <View style={s.actions}>
        <Pressable onPress={() => { haptics.selection(); onDismiss(); }} hitSlop={8} accessibilityRole="button" style={s.dismiss}>
          <Text style={s.dismissText}>Dismiss</Text>
        </Pressable>
        <Pressable
          onPress={() => void create()}
          disabled={kept.length === 0 || busy}
          accessibilityRole="button"
          accessibilityState={{ disabled: kept.length === 0 || busy }}
          style={[s.create, { opacity: kept.length === 0 || busy ? 0.4 : 1 }]}
        >
          <Text style={s.createText}>{kept.length === 1 ? "Create 1 task" : `Create ${kept.length} tasks`}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    wrap: { gap: 10 },
    count: { ...typeScale.caption, color: t.textSecondary },
    destination: { ...typeScale.caption, color: t.textTertiary },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 4 },
    rowOff: { opacity: 0.55 },
    box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: t.border, alignItems: "center", justifyContent: "center", marginTop: 2 },
    boxOn: { backgroundColor: t.accent, borderColor: t.accent },
    main: { flex: 1, gap: 4 },
    title: { ...typeScale.body, color: t.textPrimary, padding: 0 },
    description: { ...typeScale.caption, color: t.textSecondary },
    meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
    chip: { borderRadius: 8, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface2, paddingHorizontal: 8, paddingVertical: 3 },
    chipRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    chipText: { ...typeScale.micro, color: t.textSecondary },
    note: { ...typeScale.micro, color: t.textTertiary },
    error: { ...typeScale.caption, color: t.danger },
    actions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 16, marginTop: 2 },
    dismiss: { paddingVertical: 8 },
    dismissText: { ...typeScale.label, color: t.textSecondary },
    create: { backgroundColor: t.accent, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 16 },
    createText: { ...typeScale.label, color: t.accentFg },
  });
}
