import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from "react";
import { Platform, useWindowDimensions, View, Text } from "react-native";
import { Stack, useRouter } from "expo-router";
import { FileText, FolderOpen } from "lucide-react-native";
import { Host } from "@expo/ui";
import {
  ContentUnavailableView,
  NavigationDestination,
  NavigationSplitView,
  NavigationStack,
  type NavigationSplitViewColumn,
  type NavigationSplitViewVisibility,
} from "@expo/ui/swift-ui";
import {
  navigationSplitViewColumnWidth,
  navigationSplitViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { type ProjectSummary } from "@/db/queries";
import { ProjectScreen, type ProjectTab } from "@/screens/ProjectScreen";
import { NoteDetailScreen } from "@/screens/NoteDetailScreen";
import { CardDetailScreen } from "@/screens/CardDetailScreen";
import { NoteComposer } from "@/components/NoteComposer";
import { TaskComposer } from "@/components/TaskComposer";
import { ProjectsTreeSidebar } from "@/components/ProjectsTreeSidebar";
import { useProjectsList } from "@/components/projects-tree";
import { ProjectViewSwitcher } from "@/components/ProjectViewSwitcher";
import { CalendarDayPanel } from "@/components/CalendarDayPanel";
import { dayKey } from "@/components/calendar/grid";
import { OverviewPanel } from "@/components/overview/OverviewPanel";
import { OVERVIEW_DETAIL, OVERVIEW_STATUS } from "@/components/overview/OverviewTab";
import { ScreenChrome } from "@/components/screen-chrome";
import { ProjectCalendarScreen } from "@/screens/ProjectCalendarScreen";
import {
  bridgedItems,
  ChromeBridgeProvider,
  ChromeColumn,
  type ChromeItem,
  routeItems,
  type BridgedChrome,
  type ChromeSlot,
} from "@/components/screen-chrome";
import { useTheme, type as typeScale } from "@/theme";
import { PressableScale } from "@/components/PressableScale";
import { useHingeStatus } from "@/lib/hinge";
import { WIDE_MIN_WIDTH } from "@/lib/layout";
import { toolbarPress } from "@/haptics";
import { TOOL_SYMBOL, WORKSPACE_TOOLS, usePinnedToolForRail } from "@/lib/workspace-tools";
import { forceCompactBelow } from "@modules/swiftui-modifiers";

/**
 * Projects on wide windows (unfolded iPhone Duo, iPad): tree | view | item.
 *
 *   iPad — like Mail: the tree sidebar, the project view, the open item.
 *          Column buttons share the floating tab bar's row.
 *   Duo  — two panes: the left one is the project selector, which slides
 *          away to the chosen project's view (Back brings it back); the open
 *          item sits in the right one. Three columns don't fit this window, so
 *          SwiftUI hid the tree or laid it over the others.
 */

type SplitViewKind = ProjectTab | "calendar";

interface Selection {
  projectId: string | null;
  view: SplitViewKind;
  noteId: string | null;
  cardId: string | null;
  /**
   * Inline composer open in the detail column (wide layouts only): a new note,
   * or a new task (optionally pre-set to a board column).
   */
  composing: false | "note" | { task: true; column?: string };
}

// Module-level so the selection survives the split view unmounting when the
// Duo folds to the phone layout and remounting when it unfolds.
let selection: Selection = { projectId: null, view: "overview", noteId: null, cardId: null, composing: false };
const listeners = new Set<() => void>();
/** Stays in the left pane while it slides back to the selector. */
let lastProjectId: string | null = null;
function setSelection(next: Partial<Selection>) {
  if (next.projectId) lastProjectId = next.projectId;
  selection = { ...selection, ...next };
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function useSelection(): Selection {
  return useSyncExternalStore(subscribe, () => selection);
}

/** Reset the selection (e.g. after a workspace switch unmounts the data). */
export function resetProjectsSelection() {
  lastProjectId = null;
  setSelection({ projectId: null, view: "overview", noteId: null, cardId: null, composing: false });
}

/**
 * Point the split view at a project's section (clearing any open item). Used by
 * the side-preview pane, whose project peek has no switcher: its "View board" /
 * "Open notes" shortcuts hand the project over to the Projects tab here.
 */
export function showProjectInSplitView(projectId: string, view: SplitViewKind = "overview") {
  setSelection({ projectId, view, noteId: null, cardId: null, composing: false });
}

/** Open a note in the split view's notes section (used by the cairn stack's stones). */
export function showNoteInSplitView(projectId: string, noteId: string) {
  setSelection({ projectId, view: "notes", noteId, cardId: null, composing: false });
}

// SPIKE (2026-10-11, continuity): one adaptive container for the whole Projects
// hierarchy — a single NavigationSplitView always mounted, collapsing to one
// column when compact via preferredCompactColumn. No width-switched subtrees,
// no Host-key swaps: fold/unfold must morph, never remount.

// iPad's floating tab bar owns the top row, and SwiftUI column bars go below
// it — a whole band of wasted height. There the columns hide their bars and
// their buttons move into the native stack header, which shares the tab bar's
// row. (The Duo's tab bar is a side rail, so its columns keep their own bars.)
/** Windows narrower than this collapse to one column (SwiftUI decides natively). */
const BRIDGE_HEADER = Platform.OS === "ios" && Platform.isPad;
/** Duo: selector and project view share the left pane (see the file comment). */
const TWO_PANE = Platform.OS === "ios" && !Platform.isPad;
const PROJECT_PATH = ["project"];
const ROOT_PATH: string[] = [];

// Feature flag: the projects tree in the iPad's system tab sidebar
// (modules/tab-sidebar) — reserved for a future enhancement; the split-view
// sidebar column serves both devices today.
// Leaving focus mode (detailOnly) returns to list | item with the sidebar still
// hidden — "all" would pop the sidebar open over a note/task the user just closed.
const LEAVE_FOCUS: NavigationSplitViewVisibility = "doubleColumn";
const BOTH_SLOTS: readonly ChromeSlot[] = ["primary", "secondary"];
const LIST_SLOT: readonly ChromeSlot[] = ["primary"];
const NO_SLOTS: readonly ChromeSlot[] = [];

/** The project-view switcher's floating bar: 8 top + 36 control + 6 bottom = SEGMENT_BAR_H (50). */
const SWITCHER_BAR = { position: "absolute", top: 0, left: 0, right: 0, zIndex: 1, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 } as const;

export function ProjectsSplitView({
  projects,
  workspaceName,
  onWorkspaceSwitched,
}: {
  projects: ProjectSummary[];
  workspaceName: string;
  /** Called after the sidebar switches workspace, so the owner reloads. */
  onWorkspaceSwitched: () => void;
}) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const sel = useSelection();
  const project = projects.find((p) => p.id === (sel.projectId ?? lastProjectId)) ?? projects[0];
  const projectId = project?.id ?? null;
  // Nothing picked yet: the project views below are placeholders (they still need a
  // project to build with, so the first one stands in) and a wide window opens the sidebar.
  const hasSelection = sel.projectId != null;
  // The selected project vanished (deleted or synced away on another device):
  // move the selection to the fallback so the collapsed column and the detail
  // column don't keep pointing into the old project. Skipped while the list
  // is still empty (first load).
  const stale = projects.length > 0 && sel.projectId != null && !projects.some((p) => p.id === sel.projectId);
  useEffect(() => {
    if (stale) setSelection({ projectId: projects[0].id, noteId: null, cardId: null, composing: false });
  }, [stale, projects]);
  const hingeClosed = useHingeStatus() === "closed";
  const view = sel.view;
  // SPIKE: compact proxy for the collapsed split view. A visibility/selection
  // hint only — the component tree never swaps, so nothing remounts.
  // The hinge reports `closed` a beat before the window shrinks to the outer display;
  // SwiftUI collapses the split view with the window, so keying on width alone left the
  // wide-layout columns (the status panel in the project column) showing on the outer
  // display for a moment before JS caught up. Width still gates unfolding.
  const compact = width < WIDE_MIN_WIDTH || hingeClosed;
  // Capture and the pinned tool sit in the detail column's bar on the Duo, which is the one
  // that docks into the side rail; the sidebar keeps them only when it is the sole column.
  const router = useRouter();
  const pinnedTool = usePinnedToolForRail();
  const actionsInDetail = !BRIDGE_HEADER && !compact;
  const railActions: ChromeItem[] = actionsInDetail
    ? [
        { kind: "button", key: "capture", label: "Capture", icon: "square.and.pencil", onPress: toolbarPress(() => router.push("/capture")) },
        ...(pinnedTool
          ? [{ kind: "button" as const, key: "pinned-tool", label: WORKSPACE_TOOLS[pinnedTool].title, icon: TOOL_SYMBOL[pinnedTool], onPress: toolbarPress(() => router.push(WORKSPACE_TOOLS[pinnedTool].href, { withAnchor: true })) }]
          : []),
      ]
    : [];
  // Wide Overview: the blocks up to the health radar stay in this column; the recent
  // notes and activity move to the detail column (beside / instead of "Nothing open").
  const overviewSplit = !compact && view === "overview";
  // The Calendar's selected day is shared between the grid (project column) and the day
  // panel (detail column, wide layouts); a reschedule bumps the version so the panel refreshes.
  const [calSelected, setCalSelected] = useState(() => dayKey(new Date()));
  const [calVersion, setCalVersion] = useState(0);

  // Bumped when a task changes in the detail column, so the board and the
  // sidebar progress re-read (they otherwise refresh only on focus / sync).
  const [boardVersion, setBoardVersion] = useState(0);

  // ── Duo posture ────────────────────────────────────────────────────────────
  // Notes only: "detailOnly" is focus mode (the note gets the whole window).
  // Visibility starts at "doubleColumn" (sidebar hidden): on room-short
  // windows SwiftUI asks for it anyway, and starting at "all" opens the
  // sidebar as an overlay over fresh launches. The header (iPad) and native
  // toggles (Duo) open it on demand.
  const [visibility, setVisibility] = useState<NavigationSplitViewVisibility>("doubleColumn");
  // Focus needs an open note: never leave an empty detail as the only column.
  // Adjusted during render, so the list never flashes hidden.
  if (visibility === "detailOnly" && !sel.noteId) setVisibility(LEAVE_FOCUS);
  // SwiftUI caps the sidebar column a little short of half the window (~20pt on
  // the Duo). That's fine: the detail screens' own side padding (~38pt) already
  // keeps their content clear of the fold, so no extra inset is added.
  // The collapsed column follows the selection depth: tree → project view →
  // open item, mirroring the phone drill-down (projects → project → note).
  const compactColumn: NavigationSplitViewColumn =
    sel.noteId || sel.composing || sel.cardId ? "detail" : sel.projectId && !TWO_PANE ? "content" : "sidebar";
  const onCompactColumn = (col: NavigationSplitViewColumn) => {
    if (col === compactColumn) return;
    if (col === "content") setSelection({ noteId: null, cardId: null, composing: false });
    // Two panes: "sidebar" is the left pane, so this only closes the item.
    else if (col === "sidebar") setSelection({ ...(TWO_PANE ? {} : { projectId: null }), noteId: null, cardId: null, composing: false });
    // "detail" carries no pop information — the selection already says what's open.
  };
  // No width pins (bar the Duo's half-window left pane): SwiftUI owns the widths. Explicit pins —
  // fixed numbers and stale-prone ideals alike — visibly missed the crease
  // across poses, while the unpinned board always reflowed correctly. Same treatment everywhere.

  // Items reported by bridged columns (iPad), drawn in the stack header.
  const [bridged, setBridged] = useState<Partial<Record<ChromeSlot, BridgedChrome | null>>>({});
  const bridge = useCallback((slot: ChromeSlot, chrome: BridgedChrome | null) => {
    setBridged((prev) => (prev[slot] === chrome ? prev : { ...prev, [slot]: chrome }));
  }, []);

  // The sidebar is a flat list of projects: choosing one keeps the current view
  // (Overview / Notes / Board / Calendar) and closes any open item; the views
  // themselves are switched by the segmented control in the project column.
  // Reopening the project just left (two panes: Back) keeps its open item or draft.
  const onProjectSelect = useCallback((id: string) => {
    const same = id === (selection.projectId ?? lastProjectId);
    setSelection({
      projectId: id,
      ...(same ? {} : { noteId: null, cardId: null, composing: false }),
    });
  }, []);
  // Collapsed at the root (nothing chosen yet) no row is highlighted: the fallback
  // project only exists so the other columns have something to show when expanded,
  // and a lit row would read as already being inside it.
  const listProjectId = hasSelection ? projectId : null;
  const projectsList = useProjectsList({ projects, projectId: listProjectId, onSelect: onProjectSelect });
  // Switching panels (Overview → Notes, …) closes the open note/task: an item
  // from one panel must not stay selected inside another (a task open in Notes).
  const selectView = useCallback((next: SplitViewKind) => {
    setSelection({ view: next, ...(next !== selection.view ? { noteId: null, cardId: null } : {}), composing: false });
  }, []);
  const switcher = (
    <ProjectViewSwitcher
      view={view}
      noteCount={project?.noteCount ?? 0}
      cardCount={project?.cardCount ?? 0}
      onSelect={selectView}
    />
  );

  // SPIKE: opening an item never switches the view out from under the user —
  // the item renders in Detail whatever the Content column shows.
  const openNote = useCallback((id: string) => setSelection({ noteId: id, cardId: null, composing: false }), []);
  // SPIKE: cards open in the Detail column (wide) or fullscreen (compact) —
  // never in the in-board slide-over anymore, so the right page is never empty.
  const openCard = useCallback((id: string) => setSelection({ cardId: id, noteId: null, composing: false }), []);
  const overviewNav = useMemo(
    () => ({
      onOpenNote: openNote,
      onOpenCard: openCard,
      onViewNotes: () => selectView("notes"),
      onViewBoard: () => selectView("board"),
    }),
    [openNote, openCard, selectView],
  );
  // The list's + composes inline in the detail column (a native modal would
  // park on the wrong page on a Duo — there is no sheet-placement API).
  const openComposer = useCallback(() => setSelection({ view: "notes", composing: "note", noteId: null, cardId: null }), []);
  // New task: composed in the detail column too (the modal would park on the
  // left page of an unfolded Duo). Never switches the view (Board/Calendar).
  const composeTask = useCallback(
    (column?: string) => setSelection({ composing: { task: true, ...(column ? { column } : {}) }, noteId: null, cardId: null }),
    [],
  );

  if (!projectId) {
    return (
      <Host style={{ flex: 1 }}>
        <ContentUnavailableView title="No Projects" systemImage="folder" description="Sync a workspace to see its projects." />
      </Host>
    );
  }

  // Column widths are SwiftUI's job (see the hinge note in the docs) — no pins here.

  // Closing the note also leaves focus mode, so the list is never left hidden
  // behind an empty detail.
  const closeNote = () => {
    setSelection({ noteId: null, composing: false });
    setVisibility((v) => (v === "detailOnly" ? LEAVE_FOCUS : v));
  };

  // Where buttons go:
  //   iPad — the stack header: the list's / board's items left of the tab bar,
  //          the open item's or view's own items right of it.
  //   Duo  — the bar that docks into the side rail: every view's own column,
  //          and on Notes the note column, which also carries the list's
  //          items (the list keeps just its title).
  const slot = (s: ChromeSlot) => (BRIDGE_HEADER ? s : undefined);
  // Duo: the open note's bar also carries the list's items — while a note is
  // open, drop the list's own + (a full bar already). With no note open the +
  // stays (it's the only creation entry point there). iPad keeps it always:
  // its header shares the tab bar's row, so there's room.
  const listItems = BRIDGE_HEADER
    ? []
    : bridgedItems(bridged.primary).filter((i) => sel.noteId == null || i.key !== "add");

  // Detail always hosts the open item or the per-view action panel below, so
  // every column stays mounted across fold/unfold.

  // The open item (Notes), or the whole view (everything else).
  // SPIKE: the project view is always the Content column; the open note (or a
  // placeholder) is always the Detail column. Both stay mounted across
  // fold/unfold — only the split view's own collapse changes what is shown.
  // One persistent column for every project view, with the Overview | Notes | Board |
  // Calendar switcher drawn once above the body. Only the body swaps on a view change,
  // so the native segmented control is never torn down and recreated (it used to be
  // drawn inside each view's own keyed column, so every switch remounted it and the
  // control jumped). Bodies keep distinct keys so a view still starts fresh, and the
  // Notes/Board bodies also remount on `boardVersion` like before.
  const body =
    view === "board" ? (
      <ProjectScreen
        key={`${projectId}:board:${boardVersion}`}
        projectId={projectId}
        view="board"
        hasSwitcher
        selectedId={sel.cardId}
        onSelectView={selectView}
        onOpenNote={openNote}
        onOpenCard={openCard}
        onComposeTask={composeTask}
      />
    ) : view === "calendar" ? (
      <ProjectCalendarScreen
        key={`${projectId}:calendar`}
        projectId={projectId}
        hasSwitcher
        selectedKey={calSelected}
        onSelectKey={setCalSelected}
        externalDayList={!compact}
        onChanged={() => setCalVersion((n) => n + 1)}
        onOpenCard={openCard}
      />
    ) : view === "overview" ? (
      <ProjectScreen
        key={`${projectId}:overview`}
        projectId={projectId}
        view="overview"
        hasSwitcher
        overviewShow={overviewSplit ? OVERVIEW_STATUS : undefined}
        onSelectView={selectView}
        onOpenNote={openNote}
        onOpenCard={openCard}
      />
    ) : (
      <ProjectScreen
        key={`${projectId}:${view}:${boardVersion}`}
        projectId={projectId}
        view={view as ProjectTab}
        hasSwitcher
        selectedId={sel.noteId}
        onSelectView={selectView}
        onOpenNote={openNote}
        onOpenCard={openCard}
        onComposeNote={openComposer}
        onComposeTask={composeTask}
      />
    );
  const contentView = !hasSelection && !TWO_PANE ? (
    // Blank: the sidebar overlays this column while nothing is picked, so the message
    // goes in the detail column (right), where it can be read.
    <ChromeColumn key="no-project" slot={slot("primary")}>
      <View style={{ flex: 1, backgroundColor: t.background }} />
    </ChromeColumn>
  ) : (
    <ChromeColumn
      key="project-content"
      slot={slot("primary")}
      // The board hands its overflow to the Detail column once a task is open.
      hideItems={view === "board" && !BRIDGE_HEADER && !!sel.cardId}
    >
      <View style={{ flex: 1 }}>
        {body}
        {/* Floating bar over the body (content scrolls beneath it, like the search scope bar). */}
        <View style={SWITCHER_BAR}>{switcher}</View>
      </View>
    </ChromeColumn>
  );

  // Closing the card also leaves focus mode, so the list is never left hidden
  // behind an empty detail.
  const closeCard = () => {
    setSelection({ cardId: null });
    setVisibility((v) => (v === "detailOnly" ? LEAVE_FOCUS : v));
  };

  // The column's ✕ — only when expanded. Collapsed (folded Duo, compact
  // iPad) the split view's own Back pops to the same place, and Apple's side
  // rail wants one dismiss at the top, not two.
  const dismiss = (label: string, onPress: () => void) =>
    compact ? [] : [{ key: "close", label, icon: "xmark" as const, onPress }];

  // The open note or task. Both stay mounted across fold/unfold — the split
  // view's own collapse is the only thing that hides or shows them.
  const detailView =
      sel.cardId ? (
        <ChromeColumn
          key={sel.cardId}
          slot={slot("secondary")}
          leading={dismiss("Close task", closeCard)}
          extra={railActions}
        >
          <CardDetailScreen
            cardId={sel.cardId}
            onClose={closeCard}
            onChanged={() => setBoardVersion((n) => n + 1)}
          />
        </ChromeColumn>
      ) : sel.noteId ? (
        <ChromeColumn
          key={sel.noteId}
          slot={slot("secondary")}
          leading={dismiss("Close note", closeNote)}
          extra={[...listItems, ...railActions]}
        >
          <NoteDetailScreen noteId={sel.noteId} onClose={closeNote} />
        </ChromeColumn>
      ) : sel.composing && sel.composing !== "note" ? (
        // Inline task composer — same reasoning as the note composer below.
        <ChromeColumn
          key="compose-task"
          slot={slot("secondary")}
          leading={dismiss("Discard task", () => setSelection({ composing: false }))}
        >
          <TaskComposer
            projectId={projectId}
            column={sel.composing.column}
            onSaved={(id) => {
              setSelection({ cardId: id, composing: false });
              setBoardVersion((n) => n + 1);
            }}
          />
        </ChromeColumn>
      ) : sel.composing ? (
        // Inline composer: a native modal would park on the wrong page on a
        // Duo (no sheet-placement API), so composing happens here, in the
        // note column. No bridged extras — the bar is just ✕ + Save.
        <ChromeColumn
          key="compose"
          slot={slot("secondary")}
          leading={dismiss("Discard note", () => setSelection({ composing: false }))}
        >
          <NoteComposer
            projectId={projectId}
            onSaved={(id) => setSelection({ noteId: id, composing: false })}
          />
        </ChromeColumn>
      ) : null;

  // Detail with nothing open: a per-view action panel, so the right page
  // earns its space instead of sitting blank.
  const emptyDetail =
    !hasSelection ? (
      <ChromeColumn key="no-project-detail" slot={slot("secondary")} extra={railActions}>
        <DetailActionPanel icon={FolderOpen} title="No project selected" body="Choose a project from the list to see its notes, board and calendar." />
      </ChromeColumn>
    ) : view === "board" ? (
      // Wide: the board's status blocks until a task is opened (collapsed, this column
      // only appears with an open item).
      <ChromeColumn key={`${projectId}:board-status`} slot={slot("secondary")} extra={railActions}>
        <>
          <ScreenChrome title="Board status" />
          <OverviewPanel key={boardVersion} projectId={projectId} show={["kpi", "flow", "priority"]} nav={overviewNav} />
        </>
      </ChromeColumn>
    ) : view === "calendar" ? (
      <ChromeColumn key={`${projectId}:calendar-day`} slot={slot("secondary")} extra={railActions}>
        <>
          <ScreenChrome title="Selected day" />
          <CalendarDayPanel key={calVersion} projectId={projectId} selectedKey={calSelected} onOpenCard={openCard} />
        </>
      </ChromeColumn>
    ) : view === "overview" ? (
      // The rest of the Overview (recent notes, activity) in the big column while nothing
      // is open; opening a note/task replaces it. Not keyed on `compact`: collapsed, this
      // column is never visible without an open item, and on unfold SwiftUI expands a beat
      // before JS learns the width, so a compact-only placeholder here flashed.
      <ChromeColumn key={`${projectId}:overview-detail`} slot={slot("secondary")} extra={railActions}>
        <>
          <ScreenChrome title="Recent" />
          <OverviewPanel key={boardVersion} projectId={projectId} show={OVERVIEW_DETAIL} nav={overviewNav} />
        </>
      </ChromeColumn>
    ) : (
      <ChromeColumn key="empty" slot={slot("secondary")} extra={railActions}>
        <DetailActionPanel icon={FileText} title="No note selected" body="Pick a note from the list — or start a new one." actionLabel="New note" onAction={openComposer} />
      </ChromeColumn>
    );

  const sidebar = (
    <ProjectsTreeSidebar title={workspaceName} list={projectsList} onWorkspaceSwitched={onWorkspaceSwitched} onOpenNote={showNoteInSplitView} refreshKey={boardVersion} actionsInDetail={actionsInDetail} />
  );
  // Popping the project view (Back or swipe) is what deselects the project. The
  // right pane stays as it is: clearing it would throw away an unsaved draft.
  const onPanePath = (path: string[]) => {
    if (path.length === 0) setSelection({ projectId: null });
  };

  const toggleSidebar = () => setVisibility((v) => (v === "detailOnly" ? "all" : "detailOnly"));
  // iPad tab header: the sidebar toggle. Column bars are bridged (hidden) on
  // iPad, so SwiftUI's own sidebar toggle is invisible with them — this is
  // the only way to open the tree when the system hides it for room. (On Duo
  // the columns keep their bars, so the native toggle shows in the list bar.)
  const toggleTree = () => setVisibility((v) => (v === "all" ? "doubleColumn" : "all"));
  // Phone (Duo): the columns draw their own bars, so the stack header hides.
  // iPad: an untitled header in the tab bar's row carries every button — the
  // focus toggle and the list's items, then (right of the tab bar) the open
  // item's.
  const header = BRIDGE_HEADER ? (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: "",
          headerLargeTitle: false,
          headerStyle: { backgroundColor: t.background },
          contentStyle: { backgroundColor: t.background },
        }}
      />
      <Stack.Toolbar placement="left">
        {/* Tree toggle first: the only way to open the sidebar on iPad. */}
        <Stack.Toolbar.Button
          icon="sidebar.left"
          accessibilityLabel={visibility === "all" ? "Hide sidebar" : "Show sidebar"}
          onPress={toggleTree}
        >
          {visibility === "all" ? "Hide sidebar" : "Show sidebar"}
        </Stack.Toolbar.Button>
        {/* The focus toggle widens the open note to the whole window and back. */}
        {view !== "notes" || !sel.noteId ? null : (
          <Stack.Toolbar.Button
            icon={visibility === "detailOnly" ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right"}
            accessibilityLabel={visibility === "detailOnly" ? "Show list" : "Focus"}
            onPress={toggleSidebar}
          >
            {visibility === "detailOnly" ? "Show list" : "Focus"}
          </Stack.Toolbar.Button>
        )}
        {routeItems(bridgedItems(bridged.primary))}
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">{routeItems(bridgedItems(bridged.secondary))}</Stack.Toolbar>
    </>
  ) : (
    <Stack.Screen options={{ headerShown: false, contentStyle: { backgroundColor: t.background } }} />
  );
  const withHeader = (body: ReactElement) => (
    <>
      {header}
      {/* Duo: the notes list is bridged into the note column's bar only while
           both are on screen (unfolded, a note open). Folded, or with nothing
           open, the list keeps its own + — otherwise New note vanishes with
           the column it was moved to. */}
      <ChromeBridgeProvider
        value={bridge}
        keepBars={!BRIDGE_HEADER}
        slots={BRIDGE_HEADER ? BOTH_SLOTS : !compact && sel.noteId ? LIST_SLOT : NO_SLOTS}
      >
        {body}
      </ChromeBridgeProvider>
    </>
  );


  // ── Unified hierarchy: tree | view | item ─────────────────────────────────
  // One stable Host, one NavigationSplitView, always mounted. The same
  // container collapses (compact) ↔ expands (regular): the open note, its
  // draft, and the list never unmount across fold/unfold.
  //
  // NOTE (2026-10-11): a native split ArrangementView was spiked here as an
  // alternative to NavigationSplitView and killed: simulator frame logs showed
  // byte-identical columns ([0,456] / [496,867] half-folded), and the
  // arrangement needed per-side NavigationStacks for the column bars —
  // navigation *inside* the arrangement, contrary to Apple ("keep navigation
  // outside of arrangement views"). Here navigation stays outside and the
  // columns are navigation-free ChromeColumns, which is exactly Apple's
  // containment. See docs/plans/iphone-duo.md.
  return withHeader(
    <>
      {/* ignoreSafeArea="keyboard": SwiftUI would shrink the columns for the keyboard,
          and the editor's keyboard-sticky toolbar then lifts by the keyboard height
          a second time, ending up under the header. react-native-keyboard-controller
          owns the keyboard, as everywhere else in the app. */}
      <Host style={{ flex: 1 }} ignoreSafeArea="keyboard">
        <NavigationSplitView
          // True echo (except the spurious first-layout detailOnly with
          // nothing open, which is swallowed): controlled visibility only
          // settles when SwiftUI's reports are acknowledged.
          // Same value at every width: switching it on unfold (automatic -> doubleColumn)
          // made the sidebar open with the expansion and then slide away once JS learned
          // the width. Collapsed, the split view follows preferredCompactColumn instead.
          // No project picked: open the sidebar so there is something to choose.
          columnVisibility={!hasSelection ? "all" : visibility === "detailOnly" && sel.noteId ? "detailOnly" : visibility}
          onColumnVisibilityChange={(v) => {
            // Swallow the spurious first-layout detailOnly with nothing open;
            // echo everything else back (controlled visibility only settles
            // when SwiftUI's reports are acknowledged).
            if (v === "detailOnly" && !selection.noteId) return;
            // Our own "all" while nothing is picked isn't the user's choice: don't keep it
            // once a project is chosen (the sidebar then hides to give the views room).
            if (selection.projectId == null) return;
            setVisibility(v);
          }}
          // Collapsed (compact) the split view is a single column following
          // the selection depth; expanded it shows tree | view | item.
          // Controlled: the handler above feeds the user's Back back into
          // the selection, which recomputes this value.
          preferredCompactColumn={compactColumn}
          onPreferredCompactColumnChange={onCompactColumn}
          // Two panes are "balanced": side by side, never overlaid. Three
          // columns (iPad) stay "automatic" — "balanced" there pins
          // content+detail and hides the sidebar everywhere.
          // Narrow windows (the unfolded Duo in portrait, ~669pt) are regular width
          // but can't hold the columns: SwiftUI then keeps only the detail and hides
          // the project view behind the sidebar button. Forcing compact width makes
          // the split view collapse like the folded Duo — tree → view → item
          // drill-down — through the real size-class path.
          modifiers={[tint(t.accent), navigationSplitViewStyle(TWO_PANE ? "balanced" : "automatic"), forceCompactBelow(WIDE_MIN_WIDTH)]}
        >
          <NavigationSplitView.Sidebar>
            {TWO_PANE ? (
              <NavigationStack
                path={hasSelection ? PROJECT_PATH : ROOT_PATH}
                onPathChange={onPanePath}
                // The left half, so the pane ends on the fold.
                modifiers={[navigationSplitViewColumnWidth({ ideal: width / 2 })]}
              >
                {sidebar}
                <NavigationDestination value="project">{contentView}</NavigationDestination>
              </NavigationStack>
            ) : (
              sidebar
            )}
          </NavigationSplitView.Sidebar>
          {TWO_PANE ? null : <NavigationSplitView.Content>{contentView}</NavigationSplitView.Content>}
          {/* Detail stays mounted ALWAYS — SwiftUI reserves the slot even for
              a null child, so a conditional only trades the action panel for
              a blank page. Period. */}
          <NavigationSplitView.Detail>{detailView ?? emptyDetail}</NavigationSplitView.Detail>
        </NavigationSplitView>
      </Host>
    </>,
  );
}

/**
 * Detail column with nothing open: a per-view action panel so the right page
 * earns its space (SwiftUI reserves the slot even when empty — a conditional
 * only trades this panel for a blank page).
 */
function DetailActionPanel({
  icon: Icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: typeof FileText;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10, backgroundColor: t.background }}>
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: t.surface2,
          borderWidth: 1,
          borderColor: t.border,
        }}
      >
        <Icon size={26} color={t.textTertiary} />
      </View>
      <Text style={[typeScale.subtitle, { color: t.textPrimary, fontWeight: "700", textAlign: "center" }]}>{title}</Text>
      <Text style={[typeScale.caption, { color: t.textSecondary, textAlign: "center", lineHeight: 18 }]}>{body}</Text>
      {actionLabel && onAction ? (
      <PressableScale
        onPress={onAction}
        style={{ marginTop: 6, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, backgroundColor: t.accent }}
      >
        <Text style={[typeScale.control, { color: "#fff", fontWeight: "700" }]}>{actionLabel}</Text>
      </PressableScale>
      ) : null}
    </View>
  );
}
