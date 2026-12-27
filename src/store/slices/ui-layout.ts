/**
 * UI layout slice — navigation/selections, panel widths, collapse states,
 * view visibility, tutorial, and other layout chrome.
 * Split out of `slices/ui.ts` (Phase 3); `slices/ui.ts` re-combines the
 * appearance + ai-config + layout slices with an identical store shape.
 */

import type { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import type { ContextPanel, ID, AppUIState, SessionPresentation, SettingsSection } from "@/types";
import { isChatOpen } from "@/lib/views";
import { storage } from "@/lib/storage";
import { id as newId } from "@/lib/utils";
import type { BoardFilter, BoardView } from "@/lib/board-filters";
import { FIRST_RUN_HIDDEN } from "@/components/layout/sidebar-utils";
import { CHAT_PANEL_WIDTH_KEY, NOTES_SIDEBAR_WIDTH_KEY, NOTES_COLLAPSED_FOLDERS_KEY, OVERVIEW_COLLAPSED_KEY, BOARD_VIEWS_KEY, DOCK_SIDEBAR_WORKSPACE_COLLAPSED_KEY, ARCADE_UNLOCKED_KEY, DOCK_SIDEBAR_CONVERSATIONS_COLLAPSED_KEY, ACTIVE_PROJECT_KEY, CALENDAR_SCOPE_KEY } from "@/lib/constants";

// ── View visibility ───────────────────────────────────────────────────────────

/** Views that can be hidden. Overview and Notes are always visible. */
export type ToggleableView = "board" | "flow" | "calendar" | "calendar-all" | "agent" | "graph" | "insights" | "usage" | "people" | "chat";

export type CalendarScope = "project" | "workspace";

export const HIDDEN_VIEWS_KEY = "hiddenViews";

/**
 * Views that start hidden on every install, so adding one changes nobody's
 * sidebar or ⌘3–⌘9 numbering. Each is hidden once, the first time this
 * install sees it (recorded under FIRST_RUN_HIDDEN_APPLIED_KEY); after that it
 * is an ordinary view the user can show or hide. Append, never remove.
 */
export const FIRST_RUN_HIDDEN_VIEWS: readonly ToggleableView[] = FIRST_RUN_HIDDEN;
export const FIRST_RUN_HIDDEN_APPLIED_KEY = "firstRunHiddenViewsApplied";

/**
 * People was a hidden preview view until 3.3.0 and was hidden by the first-run
 * rule on every install. Show it once; after that the user's own switch rules.
 */
export const PEOPLE_SHOWN_KEY = "peopleViewShown";

/** Pure: the hidden list without "people" the first time (`shown` false), and whether to save. */
export function showPeopleOnce(saved: readonly ToggleableView[] | null | undefined, shown: boolean | null | undefined): { hidden: ToggleableView[]; changed: boolean } {
  const hidden = [...(saved ?? [])];
  if (shown) return { hidden, changed: false };
  return { hidden: hidden.filter((v) => v !== "people"), changed: true };
}

/**
 * Hide every first-run view this install hasn't applied yet. Pure: returns the
 * new hidden list and applied list, and whether either needs saving.
 */
export function applyFirstRunHiddenViews(
  saved: readonly ToggleableView[] | null | undefined,
  applied: readonly string[] | null | undefined,
): { hidden: ToggleableView[]; applied: string[]; changed: boolean } {
  const hidden = [...(saved ?? [])];
  const done = [...(applied ?? [])];
  let changed = false;
  for (const view of FIRST_RUN_HIDDEN_VIEWS) {
    if (done.includes(view)) continue;
    if (!hidden.includes(view)) hidden.push(view);
    done.push(view);
    changed = true;
  }
  return { hidden, applied: done, changed };
}
export const SEEN_FEATURES_KEY = "seenFeatures";
export const FAVORITE_MODELS_KEY = "favoriteModels";

// ── Chat panel width ──────────────────────────────────────────────────────────

const RAIL_SIDE_KEY = "cairn.conversations.kind";
function readRailSide(): AppUIState["railSide"] {
  try { return sessionStorage.getItem(RAIL_SIDE_KEY) === "agent" ? "agent" : "chat"; } catch { return "chat"; }
}

export const DEFAULT_CHAT_PANEL_WIDTH = 440;
export const MIN_CHAT_PANEL_WIDTH     = 320; // px
export const MAX_CHAT_PANEL_WIDTH     = 1000; // px
export const MIN_MAIN_CONTENT_WIDTH   = 480;  // px — the drawer never takes the main column below this; if even MIN_CHAT_PANEL_WIDTH won't fit, chat opens expanded instead (keep in step with --chat-panel-eff in globals.css)

// ── Notes sidebar width ───────────────────────────────────────────────────────

export const DEFAULT_NOTES_SIDEBAR_WIDTH = 224; // px  (≈ w-56)
export const MIN_NOTES_SIDEBAR_WIDTH     = 160; // px
export const MAX_NOTES_SIDEBAR_WIDTH     = 400; // px

// ── Slice interface ───────────────────────────────────────────────────────────

export interface LayoutSlice extends AppUIState {
  // View visibility
  hiddenViews: Set<ToggleableView>;
  toggleViewVisibility: (view: ToggleableView) => void;
  setHiddenViews: (views: ToggleableView[]) => void;

  // Favorited model ids (global, cross-provider). Favorited models sort to the
  // top of every model picker. Persisted to localStorage.
  favoriteModels: Set<string>;
  toggleFavoriteModel: (model: string) => void;

  // Chat panel width
  chatPanelWidth: number;
  setChatPanelWidth: (width: number) => void;

  // Notes sidebar width
  notesSidebarWidth: number;
  setNotesSidebarWidth: (width: number) => void;

  // Notes folder tree collapse state. Keyed by `${projectId}:${lowercasedPath}`
  // so each project remembers its own tree and the key survives the
  // case-insensitive folder dedupe in buildFolderTree. Presence = collapsed;
  // absence = expanded (folders default open). Persisted to localStorage.
  notesCollapsedFolders: Record<string, boolean>;
  toggleNotesFolder: (projectId: ID, folderPath: string) => void;
  setNotesFolderCollapsed: (projectId: ID, folderPath: string, collapsed: boolean) => void;

  // Project Overview section collapse state. Keyed by `${projectId}:${sectionId}`.
  // Presence = collapsed; absence = expanded (sections default open). Persisted
  // to localStorage.
  overviewCollapsedSections: Record<string, boolean>;
  toggleOverviewSection: (projectId: ID, sectionId: string) => void;

  // Saved board filter views, per project. Persisted to localStorage (a view
  // is a personal lens, so it stays on this device rather than syncing).
  boardViews: Record<ID, BoardView[]>;
  saveBoardView: (projectId: ID, name: string, filter: BoardFilter) => BoardView;
  deleteBoardView: (projectId: ID, viewId: string) => void;

  // Distraction-free note editing: hides the notes-list sidebar (and app rail)
  // so the editor fills the window. Session-scoped (not persisted).
  notesFullscreen: boolean;
  toggleNotesFullscreen: () => void;
  setNotesFullscreen: (on: boolean) => void;

  // Pop-out chat
  chatPoppedOut: boolean;
  /** The session the pop-out was opened with (`chat-<thread>` or a coding id), so
   *  only that surface shows the "in a pop-out window" placeholder. */
  poppedOutSessionId: string | null;
  setChatPoppedOut: (popped: boolean, sessionId?: string | null) => void;

  // Active preview item for chat-centric layout
  activePreviewItem: { type: "note" | "task" | "person"; id: ID } | null;
  setActivePreviewItem: (item: { type: "note" | "task" | "person"; id: ID } | null) => void;
  activeContextPanel: ContextPanel | null;
  setActiveContextPanel: (panel: ContextPanel | null) => void;

  // Chat panel resizing state
  chatPanelResizing: boolean;
  setChatPanelResizing: (resizing: boolean) => void;

  // Last content view before entering chat or search mode
  lastContentView: AppUIState["lastContentView"];
  /** The content view a file link came from, for the Back link in the rail. */
  agentReturnView: AppUIState["lastContentView"] | null;
  /** Reveal Codebase while remembering the previous content view. */
  jumpToAgentView: (from?: AppUIState["lastContentView"]) => void;

  /** Transient placement of the selected conversation; intentionally not persisted. */
  sessionPresentation: SessionPresentation;
  setSessionPresentation: (presentation: SessionPresentation) => void;

  /** True for ~320ms after a drawer↔center switch. Committed atomically with
   *  the geometry change (unlike component-state flags, which land a frame
   *  late and make the slide snap instead of run). The panel includes
   *  left/width in its transition only while this is true, so sidebar
   *  collapse/expand tracking stays per-frame with no chasing lag. */
  chatSliding: boolean;
  setChatSliding: (sliding: boolean) => void;

  /** True while The Workspace office is on screen, so chat can dress to match. Never persisted. */
  officeOpen: boolean;
  setOfficeOpen: (open: boolean) => void;

  /** Both sides cover the content area when a usable split won't fit. */
  windowNarrow: boolean;
  setWindowNarrow: (narrow: boolean) => void;
  showRail: (side: AppUIState["railSide"]) => void;
  toggleRail: () => void;
  /** Pick which kind of conversation is listed. Never opens the panel; an open drawer follows. */
  browseRail: (side: AppUIState["railSide"]) => void;

  /** Optional target section for the Settings view (consumed once on open). */
  settingsSection: SettingsSection | null;
  setSettingsSection: (section: SettingsSection | null) => void;

  /** Project scope for the workspace-wide Calendar view ([] = all projects).
   *  Dedicated to the calendar so it doesn't affect the graph/insights scope. */
  calendarProjectIds: string[];
  setCalendarProjectIds: (ids: string[]) => void;
  /** The Calendar's last scope, recorded by setView on every route into the
   *  calendar. The sidebar has one Calendar entry, and it (and its shortcut)
   *  reopens whichever scope was used last. Persisted. */
  calendarScope: CalendarScope;
  setCalendarScope: (scope: CalendarScope) => void;
  /** Open the Calendar in its last scope. */
  openCalendar: () => void;

  // Seen features for What's New modal
  seenFeatures: string[];
  markFeatureAsSeen: (id: string) => void;

  // App tutorial state
  tutorialActive: boolean;
  tutorialStepIndex: number;
  setTutorialActive: (active: boolean) => void;
  setTutorialStepIndex: (index: number) => void;

  // Navigation / selections
  setActiveWorkspace: (id: ID) => void;
  setActiveProject: (id: ID | null) => void;
  setView: (view: AppUIState["activeView"]) => void;
  toggleSidebar: () => void;
  toggleChat: () => void;
  toggleSearch: () => void;

  /** Notification center modal (openable from the title bar + sidebar bells). */
  notificationOpen: boolean;
  setNotificationOpen: (open: boolean) => void;

  /** Dock sidebar workspace tools collapsed (Automations → Notifications). Global, persisted, default expanded. */
  workspaceToolsCollapsed: boolean;
  toggleWorkspaceToolsCollapsed: () => void;
  setWorkspaceToolsCollapsed: (collapsed: boolean) => void;

  /** The hidden Arcade sidebar item is unlocked. Persisted; off until found. */
  arcadeUnlocked: boolean;
  setArcadeUnlocked: (unlocked: boolean) => void;

  /** Dock sidebar conversations collapsed. Global, persisted, default expanded. */
  conversationsCollapsed: boolean;
  toggleConversationsCollapsed: () => void;
  setConversationsCollapsed: (collapsed: boolean) => void;
}

// ── Slice creator ─────────────────────────────────────────────────────────────

export const createLayoutSlice: StateCreator<CairnStore, [], [], LayoutSlice> = (
  set,
  get
) => ({
  // ── Initial state ──────────────────────────────
  activeWorkspaceId: null,
  activeProjectId: null,
  activeView: "overview",
  sidebarCollapsed: false,
  railOpen: false,
  railSide: readRailSide(),
  searchOpen: false,
  activePreviewItem: null,
  activeContextPanel: null,
  chatPanelResizing: false,
  lastContentView: "overview",
  agentReturnView: null,
  sessionPresentation: "drawer",
  chatSliding: false,
  officeOpen: false,
  windowNarrow: false,
  settingsSection: null,
  notificationOpen: false,
  calendarProjectIds: [],
  calendarScope: "project",
  seenFeatures: [],  tutorialActive: false,
  tutorialStepIndex: 0,
  workspaceToolsCollapsed: false,
  arcadeUnlocked: false,
  conversationsCollapsed: false,

  hiddenViews: new Set<ToggleableView>(FIRST_RUN_HIDDEN_VIEWS),
  favoriteModels: new Set<string>(),
  chatPanelWidth: DEFAULT_CHAT_PANEL_WIDTH,
  notesSidebarWidth: DEFAULT_NOTES_SIDEBAR_WIDTH,
  notesCollapsedFolders: {},
  overviewCollapsedSections: {},
  boardViews: {},
  chatPoppedOut: false,
  poppedOutSessionId: null,
  notesFullscreen: false,

  // ── View visibility ─────────────────────────────
  toggleViewVisibility(view) {
    set((s) => {
      const hidden = new Set(s.hiddenViews);
      if (hidden.has(view)) {
        hidden.delete(view);
      } else {
        hidden.add(view);
      }
      storage.set(HIDDEN_VIEWS_KEY, [...hidden]);
      // Close the chat panel if the chat view is being hidden while it's open
      if (view === "chat" && !s.hiddenViews.has("chat") && isChatOpen(s)) {
        return { hiddenViews: hidden, railOpen: false, sessionPresentation: "drawer", activeView: s.lastContentView };
      }
      return { hiddenViews: hidden };
    });
  },

  setHiddenViews(views) {
    const hidden = new Set<ToggleableView>(views);
    storage.set(HIDDEN_VIEWS_KEY, [...hidden]);
    set({ hiddenViews: hidden });
  },

  // ── Favorite models ────────────────────────────
  toggleFavoriteModel(model) {
    set((s) => {
      const next = new Set(s.favoriteModels);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      storage.set(FAVORITE_MODELS_KEY, [...next]);
      return { favoriteModels: next };
    });
  },

  // ── Chat panel width ───────────────────────────
  setChatPanelWidth(width) {
    const clamped = Math.min(MAX_CHAT_PANEL_WIDTH, Math.max(MIN_CHAT_PANEL_WIDTH, width));
    set({ chatPanelWidth: clamped });
    storage.set(CHAT_PANEL_WIDTH_KEY, clamped);
  },

  // ── Notes sidebar width ────────────────────────
  setNotesSidebarWidth(width) {
    const clamped = Math.min(MAX_NOTES_SIDEBAR_WIDTH, Math.max(MIN_NOTES_SIDEBAR_WIDTH, width));
    set({ notesSidebarWidth: clamped });
    storage.set(NOTES_SIDEBAR_WIDTH_KEY, clamped);
  },

  // ── Notes folder collapse state ────────────────
  toggleNotesFolder(projectId, folderPath) {
    const key = `${projectId}:${folderPath.toLowerCase()}`;
    set((s) => {
      const next = { ...s.notesCollapsedFolders };
      if (next[key]) delete next[key]; // collapsed → expanded (drop entry)
      else next[key] = true;           // expanded → collapsed
      storage.set(NOTES_COLLAPSED_FOLDERS_KEY, next);
      return { notesCollapsedFolders: next };
    });
  },
  setNotesFolderCollapsed(projectId, folderPath, collapsed) {
    const key = `${projectId}:${folderPath.toLowerCase()}`;
    set((s) => {
      const next = { ...s.notesCollapsedFolders };
      if (collapsed) next[key] = true;
      else delete next[key];
      storage.set(NOTES_COLLAPSED_FOLDERS_KEY, next);
      return { notesCollapsedFolders: next };
    });
  },

  // ── Project Overview section collapse state ─────
  toggleOverviewSection(projectId, sectionId) {
    const key = `${projectId}:${sectionId}`;
    set((s) => {
      const next = { ...s.overviewCollapsedSections };
      if (next[key]) delete next[key]; // collapsed → expanded (drop entry)
      else next[key] = true;           // expanded → collapsed
      storage.set(OVERVIEW_COLLAPSED_KEY, next);
      return { overviewCollapsedSections: next };
    });
  },

  // ── Saved board views ───────────────────────────
  saveBoardView(projectId, name, filter) {
    const view: BoardView = { id: newId(), name: name.trim() || "Untitled view", filter };
    set((s) => {
      const next = { ...s.boardViews, [projectId]: [...(s.boardViews[projectId] ?? []), view] };
      storage.set(BOARD_VIEWS_KEY, next);
      return { boardViews: next };
    });
    return view;
  },
  deleteBoardView(projectId, viewId) {
    set((s) => {
      const remaining = (s.boardViews[projectId] ?? []).filter((v) => v.id !== viewId);
      const next = { ...s.boardViews };
      if (remaining.length > 0) next[projectId] = remaining;
      else delete next[projectId];
      storage.set(BOARD_VIEWS_KEY, next);
      return { boardViews: next };
    });
  },

  // ── Distraction-free note editing ──────────────
  toggleNotesFullscreen() {
    set((s) => ({ notesFullscreen: !s.notesFullscreen }));
  },
  setNotesFullscreen(on) {
    set({ notesFullscreen: on });
  },

  // ── Pop-out chat ───────────────────────────────
  setChatPoppedOut(popped, sessionId = null) {
    set({ chatPoppedOut: popped, poppedOutSessionId: popped ? sessionId : null });
  },

  // ── Selections ─────────────────────────────────
  setActiveWorkspace(wsId) {
    const projects = get().projects.filter((p) => p.workspaceId === wsId);
    set({
      activeWorkspaceId: wsId,
      activeProjectId: projects[0]?.id ?? null,
      activeView: "overview",
      activePreviewItem: null,
      activeContextPanel: null,
      lastContentView: "overview",
      sessionPresentation: "drawer",
      agentReturnView: null,
      // People data is per workspace: clear it so the old one can't show.
      people: [], peopleSuggestions: [], teams: [], teamMemberships: [], peopleLoaded: false, selectedPersonId: null, personPage: null, personaNoteIds: [],
    });
    void get().loadPersonaNoteIds();
    // Pull this workspace's chat threads/messages from SQLite (the durable
    // store) so switching workspaces surfaces their conversations.
    get().loadChatFromDb?.(wsId);
  },

  setActiveProject(projId) {
    set({ activeProjectId: projId, activeView: "overview", sessionPresentation: "drawer", activePreviewItem: null, activeContextPanel: null, lastContentView: "overview", agentReturnView: null });
    // No project: forget the saved one too, so a restart can't reopen it.
    if (projId) storage.set(ACTIVE_PROJECT_KEY, projId);
    else storage.delete(ACTIVE_PROJECT_KEY);
  },

  jumpToAgentView(from = get().lastContentView) {
    if (get().activeView === "agent" && get().lastContentView === "agent") {
      get().setView("agent");
      return;
    }
    get().setView("agent");
    set({ agentReturnView: from === "agent" ? null : from });
  },

  setView(view) {
    // Every route into the calendar (sidebar, shortcut, the scope switch)
    // records its scope, so openCalendar reopens whichever was used last.
    if (view === "calendar" || view === "calendar-all") {
      const scope = view === "calendar-all" ? "workspace" : "project";
      if (get().calendarScope !== scope) get().setCalendarScope(scope);
    }
    if (view !== "chat" && view !== "search") {
      const leavingCenter = get().sessionPresentation !== "drawer";
      if (get().agentFocusMode) get().toggleAgentFocusMode();
      set({
        activeView: view,
        lastContentView: view as AppUIState["lastContentView"],
        activeContextPanel: null,
        activePreviewItem: null,
        ...(view !== "agent" ? { agentReturnView: null } : {}),
        // The center presentation is a fullscreen overlay that only makes sense
        // for the chat view. Navigating anywhere else (sidebar, shortcuts,
        // topbar Chat toggle, ⌘/) must drop back to the drawer, otherwise the
        // overlay keeps covering the content it just navigated to.
        sessionPresentation: "drawer" as const,
        // Flag the geometry switch in the SAME commit so the panel's
        // left/width transition is armed before the values change.
        ...(leavingCenter ? { chatSliding: true } : {}),
        // Navigation must reveal the destination when the rail covers it.
        ...(get().windowNarrow ? { railOpen: false } : {}),
      });
    } else {
      const enteringCenter = view === "chat" && get().sessionPresentation !== "center";
      if (view === "chat") { try { sessionStorage.setItem(RAIL_SIDE_KEY, "chat"); } catch { /* per-window preference */ } }
      set({
        activeView: view,
        ...(view === "chat" ? { sessionPresentation: "center" as const, railSide: "chat" as const, railOpen: true } : {}),
        ...(enteringCenter ? { chatSliding: true } : {}),
      });
    }
  },

  setSessionPresentation(presentation) {
    if (get().sessionPresentation === presentation) return;
    set({ sessionPresentation: presentation, chatSliding: true });
  },

  setChatSliding(sliding) {
    set({ chatSliding: sliding });
  },

  setOfficeOpen(open) {
    set({ officeOpen: open });
  },

  setWindowNarrow(narrow) {
    if (get().windowNarrow === narrow) return;
    set({ windowNarrow: narrow });
  },

  showRail(side) {
    const s = get();
    // A prefill or a click on Chats should keep an already centered chat in place.
    if (side === "chat" && s.sessionPresentation === "center" && s.activeView === "chat") return;
    if (side === "chat" && s.agentFocusMode) s.toggleAgentFocusMode();
    try { sessionStorage.setItem(RAIL_SIDE_KEY, side); } catch { /* per-window preference */ }
    set({
      railOpen: true,
      railSide: side,
      ...(s.railSide !== side ? { activeContextPanel: null, activePreviewItem: null } : {}),
      ...(s.activeView === "chat" ? { activeView: s.lastContentView } : {}),
      ...(s.sessionPresentation === "center" ? { sessionPresentation: "drawer" as const, chatSliding: true } : {}),
    });
  },

  browseRail(side) {
    const s = get();
    if (s.railOpen && s.sessionPresentation !== "center") {
      s.showRail(side);
      return;
    }
    try { sessionStorage.setItem(RAIL_SIDE_KEY, side); } catch { /* per-window preference */ }
    set({
      railSide: side,
      ...(s.railSide !== side ? { activeContextPanel: null, activePreviewItem: null } : {}),
    });
  },

  toggleRail() {
    const s = get();
    if (!s.railOpen && s.sessionPresentation !== "center") {
      s.showRail(s.hiddenViews.has("chat") ? "agent" : s.railSide);
      return;
    }
    if (s.agentFocusMode) s.toggleAgentFocusMode();
    set({
      railOpen: false,
      activeContextPanel: null,
      activePreviewItem: null,
      sessionPresentation: "drawer",
      ...(s.activeView === "chat" ? { activeView: s.lastContentView } : {}),
    });
  },

  setSettingsSection(section) {
    set({ settingsSection: section });
  },

  setCalendarProjectIds(ids) {
    set({ calendarProjectIds: ids });
  },

  setCalendarScope(scope) {
    set({ calendarScope: scope });
    storage.set(CALENDAR_SCOPE_KEY, scope);
  },

  openCalendar() {
    const s = get();
    s.setView(s.calendarScope === "workspace" ? "calendar-all" : "calendar");
  },

  setActivePreviewItem(item) {
    set({ activePreviewItem: item, activeContextPanel: item });
  },

  setActiveContextPanel(panel) {
    set({ activeContextPanel: panel });
  },

  setChatPanelResizing(resizing) {
    set({ chatPanelResizing: resizing });
  },

  toggleSidebar() {
    set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
  },

  toggleChat() {
    const s = get();
    if (isChatOpen(s)) s.toggleRail();
    else s.showRail("chat");
  },

  toggleSearch() {
    set((s) => ({ searchOpen: !s.searchOpen }));
  },

  setNotificationOpen(open) {
    set({ notificationOpen: open });
  },

  toggleWorkspaceToolsCollapsed() {
    set((s) => {
      const next = !s.workspaceToolsCollapsed;
      storage.set(DOCK_SIDEBAR_WORKSPACE_COLLAPSED_KEY, next);
      return { workspaceToolsCollapsed: next };
    });
  },
  setWorkspaceToolsCollapsed(collapsed) {
    set({ workspaceToolsCollapsed: collapsed });
    storage.set(DOCK_SIDEBAR_WORKSPACE_COLLAPSED_KEY, collapsed);
  },

  setArcadeUnlocked(unlocked) {
    set({ arcadeUnlocked: unlocked });
    storage.set(ARCADE_UNLOCKED_KEY, unlocked);
  },

  toggleConversationsCollapsed() {
    set((s) => {
      const next = !s.conversationsCollapsed;
      storage.set(DOCK_SIDEBAR_CONVERSATIONS_COLLAPSED_KEY, next);
      return { conversationsCollapsed: next };
    });
  },
  setConversationsCollapsed(collapsed) {
    set({ conversationsCollapsed: collapsed });
    storage.set(DOCK_SIDEBAR_CONVERSATIONS_COLLAPSED_KEY, collapsed);
  },

  markFeatureAsSeen(id) {
    set((s) => {
      const next = s.seenFeatures.includes(id) ? s.seenFeatures : [...s.seenFeatures, id];
      storage.set(SEEN_FEATURES_KEY, next);
      return { seenFeatures: next };
    });
  },

  setTutorialActive(active) {
    set({ tutorialActive: active, tutorialStepIndex: 0 });
  },

  setTutorialStepIndex(index) {
    set({ tutorialStepIndex: index });
  },
});
