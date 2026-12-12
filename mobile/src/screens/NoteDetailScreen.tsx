import { useLocalSearchParams, useRouter, useFocusEffect, usePreventRemove } from "expo-router";
import { ScreenChrome, useInColumn } from "@/components/screen-chrome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScrollView,
  Text,
  StyleSheet,
  View,
  Alert,
  Share,
  AppState,
  type ScrollViewInstance,
} from "react-native";
import { Pin, List } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getNote, updateNote, tagsForNote, noteTagIds, setNoteTags, pinNote, softDeleteNote, workspaceIdForNote, exportNote } from "@/db/queries";
import { MarkdownView } from "@/components/MarkdownView";
import { TagChips } from "@/components/TagChips";
import { newSheetResultKey, registerSheetResult } from "@/lib/sheet-result";
import { NoteEditorBody } from "@/components/NoteEditorBody";
import { PressableScale } from "@/components/PressableScale";
import { ResultRow } from "@/components/ResultRow";
import { NotFound } from "@/components/NotFound";
import { BottomSheet, BottomSheetHeader } from "@/components/BottomSheet";
import { GlassBar, glassActive } from "@/components/GlassBar";
import { ICON_CHECK, ICON_CLOSE, ICON_EDIT, ICON_MORE, ICON_PIN, ICON_UNPIN, ICON_TAG, ICON_PEOPLE, ICON_DELETE, ICON_EXPORT, ICON_PDF, ICON_TASK } from "@/components/toolbar-icons";
import { useNoteFormattingToolbar } from "@/notes/useNoteFormattingToolbar";
import { AttendeeStrip } from "@/components/people/AttendeeStrip";
import { toast } from "@/components/Toast";
import { NoteTasksSheet } from "@/components/tasks/NoteTasksSheet";
import { getActiveSource } from "@/db";
import { loadNoteDraft, saveNoteDraft, clearNoteDraft, draftDiffers } from "@/notes/note-draft";
import { reindexNote, relatedNotes, type RelatedNote } from "@/notes/embeddings";
import { exportNoteToPdf } from "@/notes/note-pdf";
import { haptics, toolbarPress } from "@/haptics";
import { extractHeadings, headingSlug } from "@cairn/shared/notes/toc";
import { splitLeadingTitleHeading } from "@cairn/shared/notes/markdown";
import { resolveFontPreset } from "@cairn/shared/ui/fonts";
import { isAppleEmbeddingsSupported } from "@modules/apple-embeddings";
import { useRefreshOnFocus } from "@/sync/useSyncStatus";
import { useTheme, useIsDark, useFont, type as typeScale, type Theme } from "@/theme";

/**
 * Note viewer / editor. A leaf screen (navigates only back). Its one route is
 * shared by every tab stack (`app/(tabs)/(…)/note/[id]`), so the tab bar stays
 * visible and back returns to the screen it was opened from.
 */
export function NoteDetailScreen({
  noteId,
  onClose,
}: {
  /** Split-view column: the note to show (instead of the route param). */
  noteId?: string;
  /** Split-view column: called instead of popping the route (e.g. after delete). */
  onClose?: () => void;
}) {
  const params = useLocalSearchParams<{ id: string; heading?: string }>();
  const id = noteId ?? params.id;
  const router = useRouter();
  const close = useCallback(() => (onClose ? onClose() : router.back()), [onClose, router]);
  // While editing, Cancel (drop the edits, stay on the note) is the one
  // dismiss everywhere: in a split-view column it replaces the column's ✕
  // (which would close the whole note), see ChromeColumn.
  const t = useTheme();
  const isDark = useIsDark();
  const fontId = useFont();
  const insets = useSafeAreaInsets();
  // Hosted in a SwiftUI column / preview pane (insets already applied there).
  const inColumn = useInColumn();
  // Bottom padding so the note body scrolls clear of the bottom safe area.
  // `insets.bottom` already includes the native tab bar on a tab screen (see
  // TAB_BAR_BASE doc), so we no longer add it separately; the +40 is scroll
  // slack so the last line isn't flush against the bar / home indicator.
  const viewBottomPad = 40 + insets.bottom;
  // Side rail (Duo) means no bottom tab bar: floating controls only need half
  // the bottom inset, otherwise they hover too high (same as the chat composer).
  const railLift = insets.left > 0 || insets.right > 0 ? insets.bottom * 0.5 : insets.bottom;
  const [note, setNote] = useState(() => (id ? getNote(id) : null));

  // An unsaved draft from an earlier visit (back-swipe, app killed in the
  // background) reopens the editor with it, so typing is never silently lost.
  // Drafts are keyed by the source workspace, so resetting it clears them.
  const [draftWs] = useState(() => getActiveSource() ?? "");
  const [restoredDraft] = useState(() => {
    if (!note) return null;
    const d = loadNoteDraft(draftWs, note.id);
    return d && draftDiffers(d, note) ? d : null;
  });
  const [editing, setEditing] = useState(restoredDraft != null);
  // "Turn into tasks": the AI proposes cards from the note, created only on Create.
  const [tasksOpen, setTasksOpen] = useState(false);
  const [title, setTitle] = useState(restoredDraft?.title ?? note?.title ?? "");
  const [body, setBody] = useState(restoredDraft?.body ?? note?.content ?? "");
  // Set by "Discard" so the leave guard turns off before navigation repeats.
  const [discarding, setDiscarding] = useState(false);
  const dirty = editing && note != null && (title !== (note.title ?? "") || body !== (note.content ?? ""));

  useEffect(() => {
    if (restoredDraft) toast.info("Restored your unsaved edits");
  }, [restoredDraft]);

  // Keep the draft current while editing: debounced on typing, and flushed
  // straight away when the app leaves the foreground (iOS may kill it there)
  // or the editor unmounts (a split-view preview closing skips the route guard).
  const latest = useRef({ dirty, discarding, title, body, noteId: note?.id });
  useEffect(() => {
    latest.current = { dirty, discarding, title, body, noteId: note?.id };
  }, [dirty, discarding, title, body, note?.id]);
  useEffect(() => {
    if (!note) return;
    if (!dirty) {
      clearNoteDraft(draftWs, note.id);
      return;
    }
    const timer = setTimeout(() => saveNoteDraft(draftWs, note.id, { title, body }), 500);
    return () => clearTimeout(timer);
  }, [draftWs, dirty, title, body, note]);
  useEffect(() => {
    const flush = () => {
      const cur = latest.current;
      if (cur.dirty && !cur.discarding && cur.noteId) saveNoteDraft(draftWs, cur.noteId, { title: cur.title, body: cur.body });
    };
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") flush();
    });
    return () => {
      sub.remove();
      flush();
    };
  }, [draftWs]);

  // Leaving the route (back button or swipe) with unsaved edits asks first. In a
  // split-view column the note isn't its own route, so only the draft covers it.
  usePreventRemove(dirty && !discarding && noteId == null, ({ repeat }) => {
    Alert.alert("Discard changes?", "Your edits to this note haven't been saved.", [
      { text: "Keep editing", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          if (note) clearNoteDraft(draftWs, note.id);
          setDiscarding(true);
          repeat();
        },
      },
    ]);
  });

  // Editing toolbar state.
  const fmt = useNoteFormattingToolbar(body, setBody);

  // Table-of-contents: headings parsed from the current body, the read-mode
  // scroll view, and per-heading y-offsets reported by MarkdownView (relative to
  // its own container) plus that container's offset within the scroll content.
  const [tocOpen, setTocOpen] = useState(false);
  // People layer: bumped by "Add attendees" in the note menu to open the strip's picker.
  const [addAttendees, setAddAttendees] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const headingY = useRef<Map<string, number>>(new Map());
  const mdOffsetY = useRef(0);
  // The title is already shown as the page heading, so an H1 in the body that
  // repeats it is hidden in read mode (the stored content is untouched).
  const titleSplit = useMemo(
    () => splitLeadingTitleHeading(note?.content, note?.title),
    [note?.content, note?.title],
  );
  const headings = useMemo(() => extractHeadings(titleSplit.body), [titleSplit.body]);

  const scrollToHeading = useCallback((slugId: string) => {
    setTocOpen(false);
    const local = headingY.current.get(slugId);
    if (local == null) return;
    const y = Math.max(0, mdOffsetY.current + local - 12);
    scrollRef.current?.scrollTo({ y, animated: true });
  }, []);

  // A chat citation opens the note at the cited heading, once that heading is laid out.
  const pendingHeading = useRef(noteId == null && params.heading ? headingSlug(params.heading) : null);
  const onHeadingLayout = useCallback((headingId: string, y: number) => {
    headingY.current.set(headingId, y);
    if (headingId !== pendingHeading.current) return;
    pendingHeading.current = null;
    // Wait a frame so the body's own offset in the scroll content is known too.
    requestAnimationFrame(() => scrollToHeading(headingId));
  }, [scrollToHeading]);

  const styles = useMemo(() => makeStyles(t), [t]);

  // Re-read the note when the screen refocuses or inbound sync lands changes,
  // so the view reflects edits made on another device. Skip while editing so we
  // never clobber the user's in-progress changes.
  const reload = useCallback(() => {
    if (editing || !id) return;
    const fresh = getNote(id);
    if (!fresh) return;
    setNote(fresh);
    setTitle(fresh.title ?? "");
    setBody(fresh.content ?? "");
  }, [editing, id]);
  useRefreshOnFocus(reload);

  const isPinned = !!note?.is_pinned;

  const onPin = useCallback(() => {
    if (!note) return;
    pinNote(note.id, !isPinned);
    setNote(getNote(note.id));
  }, [note, isPinned]);

  // Open the native tags sheet. Selection returns through the sheet-result bus;
  // persist it in one write and refresh the note.
  const openTagPicker = useCallback(() => {
    if (!note) return;
    const key = newSheetResultKey();
    registerSheetResult<string[]>(key, (tagIds) => {
      setNoteTags(note.id, tagIds);
      setNote(getNote(note.id));
    });
    router.push({
      pathname: "/picker/tags",
      params: { resultKey: key, initial: JSON.stringify(noteTagIds(note)) },
    });
  }, [note, router]);

  // Toggling a task-list checkbox in the rendered preview rewrites the source
  // and persists immediately (mirrors the desktop live-preview toggle).
  const onToggleCheckbox = useCallback(
    (next: string) => {
      if (!note) return;
      // `next` is the rendered body; put back the hidden title heading before saving.
      const full = titleSplit.prefix + next;
      updateNote(note.id, note.title ?? "Untitled", full);
      const fresh = getNote(note.id);
      setNote(fresh);
      setBody(fresh?.content ?? full);
    },
    [note, titleSplit.prefix],
  );

  const onDelete = useCallback(() => {
    if (!note) return;
    Alert.alert("Delete note?", "This removes the note on all your devices. This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          haptics.warning();
          softDeleteNote(note.id);
          close();
        },
      },
    ]);
  }, [note, close]);

  const onExport = useCallback(async () => {
    if (!note) return;
    const res = exportNote(note.id);
    if ("error" in res) {
      Alert.alert("Export failed", res.error);
      return;
    }
    try {
      // A resolved result (incl. dismissedAction) is a normal outcome; only a
      // thrown/rejected call is a real failure worth surfacing.
      await Share.share({ message: res.markdown, title: res.title });
    } catch (err) {
      Alert.alert("Export failed", err instanceof Error ? err.message : "Could not share the note.");
    }
  }, [note]);

  const onExportPdf = useCallback(async () => {
    if (!note) return;
    const md = exportNote(note.id);
    if ("error" in md) {
      Alert.alert("Export failed", md.error);
      return;
    }
    const res = await exportNoteToPdf(md.title, md.markdown, isDark ? "dark" : "light", resolveFontPreset(fontId).cssFamily);
    if (!res.ok) {
      Alert.alert("PDF export failed", res.error);
    }
  }, [note, isDark, fontId]);

  if (!note) {
    return <NotFound label="Note" />;
  }

  const onSave = () => {
    updateNote(note.id, title.trim() || "Untitled", body);
    clearNoteDraft(draftWs, note.id);
    setNote(getNote(note.id));
    setEditing(false);
    haptics.success(); // note saved
    // Refresh the on-device semantic index for just this note (incremental,
    // hash-gated, no-op when embeddings are unavailable). Fire-and-forget.
    reindexNote(note.id).catch(() => {});
  };
  const onCancel = () => {
    clearNoteDraft(draftWs, note.id);
    setTitle(note.title ?? "");
    setBody(note.content ?? "");
    setEditing(false);
  };

  return (
    <View style={styles.container}>
      <ScreenChrome
        // Read mode leaves the bar title empty: the page already shows the note's
        // title as its heading, so repeating it in the bar showed it twice.
        title={editing ? "Edit note" : ""}
        left={
          editing
            ? [{ kind: "button", key: "cancel", label: "Cancel", icon: ICON_CLOSE, onPress: toolbarPress(onCancel) }]
            : []
        }
        right={
          editing
            ? [{ kind: "button", key: "save", label: "Save", icon: ICON_CHECK, variant: "done", onPress: toolbarPress(onSave) }]
            : [
                {
                  kind: "menu",
                  key: "actions",
                  label: "Note actions",
                  overflow: true,
                  icon: ICON_MORE,
                  actions: [
                    { label: isPinned ? "Unpin" : "Pin", icon: isPinned ? ICON_UNPIN : ICON_PIN, isOn: isPinned, onPress: toolbarPress(onPin) },
                    { label: "Edit tags", icon: ICON_TAG, onPress: toolbarPress(openTagPicker) },
                    { label: "Add attendees", icon: ICON_PEOPLE, onPress: toolbarPress(() => setAddAttendees((n) => n + 1)) },
                    { label: "Turn into tasks", icon: ICON_TASK, onPress: toolbarPress(() => setTasksOpen(true)) },
                    { label: "Export as Markdown", icon: ICON_EXPORT, onPress: toolbarPress(onExport) },
                    { label: "Export as PDF", icon: ICON_PDF, onPress: toolbarPress(onExportPdf) },
                    { label: "Delete", icon: ICON_DELETE, destructive: true, onPress: toolbarPress(onDelete) },
                  ],
                },
                { kind: "button", key: "edit", label: "Edit", icon: ICON_EDIT, onPress: toolbarPress(() => setEditing(true)) },
              ]
        }
      />

      {editing ? (
        <NoteEditorBody
          title={title}
          body={body}
          onTitle={setTitle}
          onBody={setBody}
          fmt={fmt}
          // Nested in the Projects tab the container already stops above the tab bar /
          // bottom safe area, so the toolbar adds no home-indicator padding of its own
          // (it doubled the inset, leaving an empty band under the formatting row).
          bottomInset={0}
        />
      ) : (
        <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={[styles.content, { paddingBottom: viewBottomPad }]}>
          <View style={styles.titleRow}>
            {isPinned && <Pin size={16} color={t.accent} fill={t.accent} />}
            <Text style={styles.title}>{note.title || "Untitled"}</Text>
          </View>
          {note.folder ? <Text style={styles.folder}>{note.folder}</Text> : null}
          <TagChipsRow note={note} />
          <AttendeeStrip noteId={note.id} addRequest={addAttendees} />
          <View
            style={styles.md}
            onLayout={(e) => { mdOffsetY.current = e.nativeEvent.layout.y; }}
          >
            <MarkdownView
              content={titleSplit.body}
              onChangeContent={onToggleCheckbox}
              onHeadingLayout={onHeadingLayout}
            />
          </View>
          <RelatedNotes
            noteId={note.id}
            onOpen={(nid) => router.push({ pathname: "/note/[id]", params: { id: nid } })}
          />
        </ScrollView>
      )}

      {/* Floating Table-of-Contents button — read mode only, and only when the
          note has enough structure to be worth jumping around (≥2 headings).
          A glass pill bottom-right. `insets.bottom` already reserves the native
          tab bar's area (the bar extends into the home-indicator inset), so we
          add only a small fixed gap — NOT TAB_BAR_BASE, which would double-count
          on a tab screen and float the button too high.
          With a side rail there is no bottom bar, so railLift halves the inset.
          In a split-view column / preview pane the SwiftUI host already keeps
          its content clear of the bottom edge, so the inset would apply twice. */}
      {!editing && headings.length >= 2 ? (
        <View
          style={[styles.tocFab, { bottom: 12 + (inColumn ? 0 : railLift) }]}
          pointerEvents="box-none"
        >
          <PressableScale onPress={() => setTocOpen(true)} haptic={false} accessibilityLabel="Table of contents">
            <GlassBar style={[styles.tocFabInner, !glassActive && styles.tocFabFallback]}>
              <List size={22} color={t.textPrimary} />
            </GlassBar>
          </PressableScale>
        </View>
      ) : null}

      {note && tasksOpen ? <NoteTasksSheet noteId={note.id} noteTitle={note.title ?? ""} onClose={() => setTasksOpen(false)} /> : null}
      <BottomSheet visible={tocOpen} onClose={() => setTocOpen(false)} maxHeight="70%">
        <BottomSheetHeader title="On this page" onCancel={() => setTocOpen(false)} />
        <ScrollView style={styles.tocList} contentContainerStyle={styles.tocListContent}>
          {headings.map((h, i) => (
            <PressableScale
              key={`${h.id}-${i}`}
              style={styles.tocRow}
              onPress={() => scrollToHeading(h.id)}
            >
              <Text
                style={[
                  styles.tocItem,
                  h.level === 2 && styles.tocItemL2,
                  h.level === 3 && styles.tocItemL3,
                ]}
                numberOfLines={1}
              >
                {h.text}
              </Text>
            </PressableScale>
          ))}
        </ScrollView>
      </BottomSheet>

      {/* The tag picker now lives in the native formSheet route
          (app/picker/tags.tsx), opened via openTagPicker. */}
    </View>
  );
}

function TagChipsRow({ note }: { note: { tag_ids: string } }) {
  const tags = tagsForNote(note);
  if (!tags.length) return null;
  return (
    <View style={{ marginTop: 10 }}>
      <TagChips tags={tags} size="sm" />
    </View>
  );
}

/**
 * "Related notes" — on-device semantic neighbours of the current note, surfaced
 * below the body. Reuses relatedNotes() (corpus-centred cosine). Renders nothing
 * when embeddings are unavailable, the note isn't indexed yet, or there are no
 * matches above the similarity floor — so it never shows an empty shell.
 */
function RelatedNotes({ noteId, onOpen }: { noteId: string; onOpen: (id: string) => void }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [items, setItems] = useState<RelatedNote[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!isAppleEmbeddingsSupported()) {
        setItems([]);
        return;
      }
      let alive = true;
      relatedNotes(workspaceIdForNote(noteId), noteId, 5)
        .then((r) => { if (alive) setItems(r); })
        .catch(() => { if (alive) setItems([]); });
      return () => { alive = false; };
    }, [noteId]),
  );

  if (!items || items.length === 0) return null;

  return (
    <View style={styles.related}>
      <Text style={styles.relatedHeading}>Related notes</Text>
      {items.map((r) => (
        <ResultRow key={r.noteId} title={r.title} score={r.score} onPress={() => onOpen(r.noteId)} />
      ))}
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: t.background },
    scroll: { flex: 1 },
    content: { padding: 18, paddingBottom: 64 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: { ...typeScale.display, color: t.textPrimary, flexShrink: 1 },
    folder: { ...typeScale.caption, color: t.accent, marginTop: 4, marginBottom: 4 },
    md: { marginTop: 12 },
    // Related notes (semantic neighbours)
    related: {
      marginTop: 28,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border,
      paddingTop: 16,
    },
    relatedHeading: {
      ...typeScale.overline,
      color: t.textTertiary,
      marginBottom: 8,
    },
    // Floating TOC button
    tocFab: { position: "absolute", right: 18 },
    tocFabInner: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    tocFabFallback: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
    // TOC sheet list
    tocList: { maxHeight: 460 },
    tocListContent: { paddingHorizontal: 12, paddingVertical: 8 },
    tocRow: { paddingVertical: 11, paddingHorizontal: 8, borderRadius: 8 },
    // One uniform text size for every TOC item (control) so it scales with the
    // font-scale setting; heading hierarchy is conveyed by indent + colour +
    // weight only, never a per-level font size.
    tocItem: { ...typeScale.control, color: t.textPrimary, fontWeight: "600" },
    tocItemL2: { paddingLeft: 16, color: t.textSecondary, fontWeight: "500" },
    tocItemL3: { paddingLeft: 32, color: t.textTertiary, fontWeight: "400" },
  });
}
