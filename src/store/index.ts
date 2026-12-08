/**
 * Cairn — Root Zustand store.
 * Combines workspace, project, notes, board, chat, and UI slices.
 * Persisted to localStorage via the storage abstraction.
 *
 * Barrel policy: this module exports the store hook (`useCairnStore`),
 * shared types, and the two AI-config defaults — nothing else. Slice
 * internals (creators, helpers, keys) live in `./slices/*` and are imported
 * directly from there. Do not add value re-exports here.
 */

import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import type {
  Workspace,
  Project,
  Note,
  BoardColumn,
  TaskCard,
  Tag,
  ChatThread,
  ChatMessage,
} from "@/types";
import { storage } from "@/lib/storage";
import { historyManager } from "@/lib/history";
import { isOwnNoteWrite, isAiNoteWrite, isElectron } from "./ipc";
import { appClient } from "@/lib/ipc/app";
import { changesClient } from "@/lib/ipc/workspace";
import { hasElectron } from "@/lib/ipc/client";
import { initChangeFeedCursor, getChangeFeedCursor, setChangeFeedCursor, applyChangesetToArrays, emitChangeFeed, GRAPH_TABLES, type ChangeSet } from "./change-feed";
import { DEFAULT_AI_CONFIG, DEFAULT_AGENT_CONFIG, AI_CONFIG_KEY, AGENT_CONFIG_KEY, ACTIVE_PROJECT_KEY, ACTIVE_CHAT_THREAD_KEY, CHAT_PANEL_WIDTH_KEY, NOTES_SIDEBAR_WIDTH_KEY, NOTES_COLLAPSED_FOLDERS_KEY, OVERVIEW_COLLAPSED_KEY, BOARD_VIEWS_KEY, DOCK_SIDEBAR_WORKSPACE_COLLAPSED_KEY, DOCK_SIDEBAR_CONVERSATIONS_COLLAPSED_KEY, CALENDAR_SCOPE_KEY, ARCADE_UNLOCKED_KEY } from "@/lib/constants";
import { ipcResult } from "./ipc";
import { MIN_NOTES_SIDEBAR_WIDTH, MAX_NOTES_SIDEBAR_WIDTH } from "./slices/ui";

// ── Slice imports ─────────────────────────────────────────────────────────────
import { createUISlice } from "./slices/ui";
import type { UISlice, AIConfig, AgentConfig, Theme, ToggleableView } from "./slices/ui";
import { applyTheme, THEME_KEY, applyFontScale, FONT_SCALE_KEY, DEFAULT_FONT_SCALE, HIDDEN_VIEWS_KEY, FIRST_RUN_HIDDEN_APPLIED_KEY, applyFirstRunHiddenViews, PEOPLE_SHOWN_KEY, showPeopleOnce, SEEN_FEATURES_KEY, FAVORITE_MODELS_KEY, MIN_CHAT_PANEL_WIDTH, MAX_CHAT_PANEL_WIDTH, migrateLlmKeysToKeychain, applyAccent, ACCENT_KEY, applyFontFamily, FONT_FAMILY_KEY, applyChatTheme, CHAT_THEME_KEY } from "./slices/ui";
import type { FontScale, FontFamilyId } from "./slices/ui";
import { aiSettingsPayload } from "./slices/ui-ai-config";
import { DEFAULT_ACCENT_ID } from "../../shared/ui/accents";
import { DEFAULT_FONT_ID } from "../../shared/ui/fonts";
import { DEFAULT_CHAT_THEME_ID } from "../../shared/ui/chat-themes";
import { createWorkspaceSlice } from "./slices/workspace";
import type { WorkspaceSlice } from "./slices/workspace";
import { createNotesSlice } from "./slices/notes";
import type { NotesSlice } from "./slices/notes";
import { createBoardSlice } from "./slices/board";
import type { BoardSlice } from "./slices/board";
import { createTagsSlice } from "./slices/tags";
import type { TagsSlice } from "./slices/tags";
import { createCommandsSlice } from "./slices/commands";
import type { CommandsSlice } from "./slices/commands";
import { createAutomationsSlice } from "./slices/automations";
import type { AutomationsSlice } from "./slices/automations";
import { createNotificationsSlice } from "./slices/notifications";
import type { NotificationsSlice } from "./slices/notifications";
import { createChatSlice } from "./slices/chat";
import type { ChatSlice } from "./slices/chat";
import { createSelectorsSlice } from "./slices/selectors";
import type { SelectorsSlice } from "./slices/selectors";
import { createGraphSlice } from "./slices/graph";
import type { GraphSlice } from "./slices/graph";
import { createCodingAgentsSlice } from "./slices/coding-agents";
import type { CodingAgentsSlice } from "./slices/coding-agents";
import { createToolsSlice } from "./slices/tools";
import type { ToolsSlice } from "./slices/tools";
import { createUserStyleSlice } from "./slices/user-style";
import type { UserStyleSlice } from "./slices/user-style";
import { createTerminalSessionsSlice } from "./slices/terminal-sessions";
import type { TerminalSessionsSlice } from "./slices/terminal-sessions";
import { createPeopleSlice } from "./slices/people";
import type { PeopleSlice } from "./slices/people";
import { EMPTY_BOARD_FILTER, type BoardFilter, type BoardView, type DueFilter } from "@/lib/board-filters";

// Re-export types used by consumers and constants.ts
export type { AIConfig, AgentConfig, Theme, FontScale, FontFamilyId };
export { DEFAULT_AI_CONFIG, DEFAULT_AGENT_CONFIG } from "@/lib/constants";

// ── SearchResult (defined in the selectors slice, re-exported here) ──────────

export type { SearchResult } from "./slices/selectors";

// ── Persisted shape ───────────────────────────────────────────────────────────

interface PersistedState {
  workspaces: Workspace[];
  projects: Project[];
  notes: Note[];
  columns: BoardColumn[];
  cards: TaskCard[];
  tags: Tag[];
  chatThreads: ChatThread[];
  chatMessages: ChatMessage[];
}

// ── Hydration + persistence actions (cross-slice, live in index) ──────────────

interface HydrationSlice {
  hydrate: () => void;
  hydrateFromElectron: (isRefresh?: boolean) => Promise<void>;
  /**
   * Handle a `db:changed` event: pull only the rows changed since this window's
   * change-feed cursor and merge them. Falls back to a full refresh hydrate when
   * the feed can't answer (no cursor, workspace swapped, gap after pruning, or a
   * changeset too large to be worth it). Serialised: events arriving mid-refresh
   * coalesce into one follow-up pass.
   */
  refreshFromChangeFeed: () => Promise<void>;
  persist: () => void;
  applyServerSnapshot: (
    snap: Pick<
      PersistedState,
      "workspaces" | "projects" | "notes" | "columns" | "cards" | "tags"
    >
  ) => void;
}

// ── Full store type ───────────────────────────────────────────────────────────
// CairnStore is declared here (and exported) so all slice StateCreator
// generics can reference it via `import type { CairnStore } from "../index"`.

export interface CairnStore
  extends UISlice,
    WorkspaceSlice,
    NotesSlice,
    BoardSlice,
    TagsSlice,
    ChatSlice,
    CommandsSlice,
    AutomationsSlice,
    NotificationsSlice,
    SelectorsSlice,
    GraphSlice,
    CodingAgentsSlice,
    ToolsSlice,
    UserStyleSlice,
    TerminalSessionsSlice,
    PeopleSlice,
    HydrationSlice {}

// ── Storage helpers ───────────────────────────────────────────────────────────

const STORAGE_KEY = "state";
// AI_CONFIG_KEY and ACTIVE_PROJECT_KEY imported from @/lib/constants





function loadPersisted(): PersistedState | null {
  return storage.get<PersistedState>(STORAGE_KEY);
}

let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function savePersisted(state: PersistedState): void {
  if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => {
    storage.set<PersistedState>(STORAGE_KEY, {
      workspaces: state.workspaces,
      projects: state.projects,
      notes: state.notes,
      columns: state.columns,
      cards: state.cards,
      tags: state.tags,
      chatThreads: state.chatThreads,
      chatMessages: state.chatMessages,
    });
  }, 200);
}

type PartialSetter = (partial: Partial<CairnStore>) => void;

/**
 * Reconcile a freshly-loaded snapshot array against the current in-memory
 * array, preserving object identity for entities that haven't changed.
 *
 * hydrateFromElectron() fires on every `db:changed` event and replaces
 * cards/columns/etc wholesale with brand-new objects deserialized from SQLite.
 * That churns every object's identity, which defeats React.memo across the
 * board (every card re-renders + re-parses markdown) and causes drag hitches
 * when a move write triggers a re-hydration. By reusing the previous reference
 * whenever an entity is deep-equal, unchanged rows keep their identity and the
 * memoized components skip re-rendering. Also returns the SAME array reference
 * when nothing changed at all, so top-level selectors bail out too.
 */
function reconcileById<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const prevById = new Map(prev.map((item) => [item.id, item]));
  let changed = next.length !== prev.length;
  const result = next.map((item, i) => {
    const existing = prevById.get(item.id);
    if (existing && shallowEqualEntity(existing, item)) {
      if (existing !== prev[i]) changed = true; // same data, different position
      return existing;
    }
    changed = true;
    return item;
  });
  return changed ? result : prev;
}

/** Shallow field-by-field equality for flat entity records (values may be
 *  arrays, which are compared element-wise one level deep). */
function shallowEqualEntity<T extends Record<string, unknown>>(a: T, b: T): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    const av = a[k];
    const bv = b[k];
    if (av === bv) continue;
    if (Array.isArray(av) && Array.isArray(bv)) {
      if (av.length !== bv.length) return false;
      for (let i = 0; i < av.length; i++) if (av[i] !== bv[i]) return false;
      continue;
    }
    return false;
  }
  return true;
}

// Serialises refreshFromChangeFeed (module-level: single store instance per window).
let changeFeedInFlight = false;
let changeFeedQueued = false;

async function runChangeFeedRefresh(
  set: (partial: Partial<CairnStore>) => void,
  get: () => CairnStore,
): Promise<void> {
  const api = typeof window !== "undefined" && hasElectron("changes") ? changesClient : undefined;
  const { feedId, seq } = getChangeFeedCursor();
  const fullRefresh = async () => {
    await get().hydrateFromElectron(true);
    if (get().peopleLoaded) void get().loadPeople();
    void get().refreshGraphIfLoaded();
    emitChangeFeed({ reset: true, touched: [], externalTouched: [] });
  };
  if (!api || seq === null) return fullRefresh();

  let cs: ChangeSet | null = null;
  try {
    cs = await api.get({ since: seq, feedId });
  } catch {
    cs = null;
  }
  if (!cs || cs.reset) return fullRefresh();
  setChangeFeedCursor(cs.feedId, cs.head);
  // People tables aren't in the change feed, so this can't wait for a touched table.
  if (get().peopleLoaded) void get().loadPeople();
  if (cs.touched.length === 0) return;
  // Persona notes are hidden from Notes by id; keep the set current whichever view is open.
  void get().loadPersonaNoteIds();

  // A change this window didn't make (MCP, AI, sync, another window, file
  // watcher) invalidates the undo stack — same rule as the full refresh, but no
  // longer tripped by writes to tables the UI never shows.
  if (cs.externalTouched.length > 0) historyManager.clear();

  if (Object.keys(cs.upserts).length > 0 || Object.keys(cs.removed).length > 0) {
    const cur = get();
    const next = applyChangesetToArrays(
      { workspaces: cur.workspaces, projects: cur.projects, notes: cur.notes, columns: cur.columns, cards: cur.cards, tags: cur.tags },
      cs,
    );
    mergeEntitySnapshot(set, get, next, true);
  }

  if (cs.touched.some((t) => GRAPH_TABLES.has(t))) void get().refreshGraphIfLoaded();
  emitChangeFeed({ reset: false, touched: cs.touched, externalTouched: cs.externalTouched });
}

/**
 * Merge an entity snapshot (full, or synthesised from a change-feed changeset)
 * into the store. On a refresh this preserves notes the user is actively
 * editing (own-write window), records "what's new" change marks for externally
 * changed note bodies, keeps object identity for unchanged rows (reconcileById)
 * and skips the `set` entirely when nothing changed.
 */
function mergeEntitySnapshot(
  set: (partial: Partial<CairnStore>) => void,
  get: () => CairnStore,
  snap: Pick<PersistedState, "workspaces" | "projects" | "notes" | "columns" | "cards" | "tags">,
  isRefresh: boolean,
): void {
  const current = get();

  // Merge snapshot notes: preserve any note that was recently written by
  // the user (within the own-write window) so we don't overwrite optimistic
  // state with a stale snapshot triggered by the WAL poller.
  //
  // Exception: notes the AI just wrote (chat executor / MCP) always take the
  // snapshot content — the AI's edit isn't in our in-memory copy, so keeping
  // the local version would hide it from the open editor.
  const snapNotes: Note[] = snap.notes ?? [];
  const currentNotesById = new Map(current.notes.map((n) => [n.id, n]));
  // Lazily-loaded bodies (Electron): incoming notes carry no `content`. Keep a
  // body we already hold so open editors/panels don't flash, and refetch it
  // when the note changed (the refetch records the "what's new" mark).
  const bodiesToRefetch: string[] = [];
  const mergedNotes = snapNotes.map((sn) => {
    const cur = currentNotesById.get(sn.id);
    if (isRefresh && cur && isOwnNoteWrite(sn.id) && !isAiNoteWrite(sn.id)) return cur;
    if (sn.content === undefined && cur?.content !== undefined) {
      if (cur.version !== sn.version || cur.updatedAt !== sn.updatedAt) bodiesToRefetch.push(sn.id);
      return { ...sn, content: cur.content };
    }
    return sn;
  });

  // Record "what's new" marks: on an external refresh (AI / MCP / sync), when
  // a note we already had in memory arrives with DIFFERENT body content, stash
  // the pre-change content so the editor can highlight the new lines the next
  // time the user opens it (or immediately, if that note is already open). We
  // only mark notes whose content we're actually adopting from the snapshot
  // (i.e. not the own-write ones we just preserved above), so the user's own
  // live typing is never flagged as "new".
  let nextChangeMarks = current.noteChangeMarks;
  if (isRefresh) {
    for (const merged of mergedNotes) {
      const prevNote = currentNotesById.get(merged.id);
      if (!prevNote) continue; // brand-new note — nothing to diff against
      // Skip own-writes we preserved (merged === prevNote reference).
      if (merged === prevNote) continue;
      const prevContent = prevNote.content ?? "";
      const nextContent = merged.content ?? "";
      if (prevContent === nextContent) continue; // unchanged body
      if (nextChangeMarks === current.noteChangeMarks) {
        nextChangeMarks = { ...current.noteChangeMarks };
      }
      // Keep the EARLIEST previous content if a mark already exists, so a
      // burst of edits before the user looks shows the full delta.
      if (!nextChangeMarks[merged.id]) {
        nextChangeMarks[merged.id] = { previousContent: prevContent, changedAt: Date.now() };
      } else {
        nextChangeMarks[merged.id] = { ...nextChangeMarks[merged.id], changedAt: Date.now() };
      }
    }
  }

  // On a refresh, keep the currently-active workspace ONLY if it still
  // exists in the snapshot (another window may have deleted it); otherwise
  // fall back to the first snapshot workspace. On a cold hydrate, always
  // take the first snapshot workspace.
  const snapWorkspaces = snap.workspaces ?? [];
  const currentWsStillExists =
    current.activeWorkspaceId != null &&
    snapWorkspaces.some((w: { id: string }) => w.id === current.activeWorkspaceId);
  const nextWorkspaceId = isRefresh
    ? (currentWsStillExists ? current.activeWorkspaceId : (snapWorkspaces[0]?.id ?? null))
    : (snapWorkspaces[0]?.id ?? null);

  const nextProjectId = isRefresh
    ? (() => {
        const cur = current.activeProjectId;
        const stillExists =
          cur != null && snap.projects?.some((p: { id: string }) => p.id === cur);
        return stillExists ? cur : (snap.projects?.[0]?.id ?? null);
      })()
    : (() => {
        const saved = storage.get<string>(ACTIVE_PROJECT_KEY);
        const valid =
          saved &&
          snap.projects?.find(
            (p: { id: string }) => p.id === saved
          );
        return valid ? saved : (snap.projects?.[0]?.id ?? null);
      })();

  const nextWorkspaces = reconcileById(current.workspaces, snap.workspaces ?? []);
  const nextProjects = reconcileById(current.projects, snap.projects ?? []);
  const nextNotes = reconcileById(current.notes, mergedNotes);
  const nextColumns = reconcileById(current.columns, snap.columns ?? []);
  const nextCards = reconcileById(current.cards, snap.cards ?? []);
  const nextTags = reconcileById(current.tags, snap.tags ?? []);

  const anyDataChanged =
    !isRefresh ||
    nextWorkspaces !== current.workspaces ||
    nextProjects !== current.projects ||
    nextNotes !== current.notes ||
    nextChangeMarks !== current.noteChangeMarks ||
    nextColumns !== current.columns ||
    nextCards !== current.cards ||
    nextTags !== current.tags ||
    nextWorkspaceId !== current.activeWorkspaceId ||
    nextProjectId !== current.activeProjectId;

  if (anyDataChanged) {
    // People are per workspace: drop the cache so the pickers reload for the new one.
    const workspaceChanged = nextWorkspaceId !== current.activeWorkspaceId;
    set({
      ...(workspaceChanged ? { people: [], peopleSuggestions: [], teams: [], teamMemberships: [], peopleLoaded: false } : {}),
      workspaces: nextWorkspaces,
      projects: nextProjects,
      notes: nextNotes,
      noteChangeMarks: nextChangeMarks,
      columns: nextColumns,
      cards: nextCards,
      tags: nextTags,
      activeWorkspaceId: nextWorkspaceId,
      activeProjectId: nextProjectId,
    });
  }
  if (bodiesToRefetch.length > 0) void get().ensureNoteBodies(bodiesToRefetch, { force: true });
}

/**
 * Restore theme + font scale from localStorage and apply them to the DOM.
 * Shared by both hydration paths (`hydrate` / `hydrateFromElectron`).
 */
function restorePersistedTheme(set: PartialSetter): void {
  const savedTheme = storage.get<Theme>(THEME_KEY);
  if (savedTheme) {
    set({ theme: savedTheme });
    applyTheme(savedTheme);
  } else {
    applyTheme("dark");
  }

  // Accent must resolve AFTER the theme (its trio depends on the active
  // data-theme). applyTheme already re-applies the stored accent, but we also
  // sync it into the store state so the settings picker reflects the choice.
  const savedAccent = storage.get<string>(ACCENT_KEY) ?? DEFAULT_ACCENT_ID;
  set({ accentColor: savedAccent });
  applyAccent(savedAccent);

  const savedFontScale = storage.get<FontScale>(FONT_SCALE_KEY);
  if (savedFontScale) {
    set({ fontScale: savedFontScale });
    applyFontScale(savedFontScale);
  } else {
    applyFontScale(DEFAULT_FONT_SCALE);
  }

  // Note-text font family: apply the stored preset (falls back to sans).
  const savedFontFamily = storage.get<FontFamilyId>(FONT_FAMILY_KEY);
  set({ fontFamily: savedFontFamily ?? DEFAULT_FONT_ID });
  applyFontFamily(savedFontFamily ?? DEFAULT_FONT_ID);

  // Chat theme: apply the stored theme id (falls back to default). Runs after
  // theme + accent so applyChatTheme reads the correct data-theme mode.
  const savedChatTheme = storage.get<string>(CHAT_THEME_KEY);
  set({ chatTheme: savedChatTheme ?? DEFAULT_CHAT_THEME_ID });
  applyChatTheme(savedChatTheme ?? DEFAULT_CHAT_THEME_ID);
}

/**
 * Restore persisted UI preferences (hidden views, seen features, panel widths)
 * from localStorage. Shared by both hydration paths.
 */
function restorePersistedUiPrefs(set: PartialSetter): void {
  const firstRun = applyFirstRunHiddenViews(
    storage.get<ToggleableView[]>(HIDDEN_VIEWS_KEY),
    storage.get<string[]>(FIRST_RUN_HIDDEN_APPLIED_KEY),
  );
  if (firstRun.changed) {
    storage.set(HIDDEN_VIEWS_KEY, firstRun.hidden);
    storage.set(FIRST_RUN_HIDDEN_APPLIED_KEY, firstRun.applied);
  }
  const people = showPeopleOnce(firstRun.hidden, storage.get<boolean>(PEOPLE_SHOWN_KEY));
  if (people.changed) {
    storage.set(HIDDEN_VIEWS_KEY, people.hidden);
    storage.set(PEOPLE_SHOWN_KEY, true);
  }
  set({ hiddenViews: new Set(people.hidden) });

  const savedSeenFeatures = storage.get<string[]>(SEEN_FEATURES_KEY);
  if (savedSeenFeatures) {
    set({ seenFeatures: savedSeenFeatures });
  }

  const savedFavoriteModels = storage.get<string[]>(FAVORITE_MODELS_KEY);
  if (savedFavoriteModels) {
    set({ favoriteModels: new Set(savedFavoriteModels) });
  }

  const savedChatWidth = storage.get<number>(CHAT_PANEL_WIDTH_KEY);
  if (savedChatWidth) {
    set({ chatPanelWidth: Math.min(MAX_CHAT_PANEL_WIDTH, Math.max(MIN_CHAT_PANEL_WIDTH, savedChatWidth)) });
  }

  const savedNotesWidth = storage.get<number>(NOTES_SIDEBAR_WIDTH_KEY);
  if (savedNotesWidth != null) {
    set({ notesSidebarWidth: Math.min(MAX_NOTES_SIDEBAR_WIDTH, Math.max(MIN_NOTES_SIDEBAR_WIDTH, savedNotesWidth)) });
  }

  const savedCollapsedFolders = storage.get<Record<string, boolean>>(NOTES_COLLAPSED_FOLDERS_KEY);
  if (savedCollapsedFolders && typeof savedCollapsedFolders === "object") {
    set({ notesCollapsedFolders: savedCollapsedFolders });
  }

  const savedOverviewSections = storage.get<Record<string, boolean>>(OVERVIEW_COLLAPSED_KEY);
  if (savedOverviewSections && typeof savedOverviewSections === "object") {
    set({ overviewCollapsedSections: savedOverviewSections });
  }

  const savedBoardViews = storage.get<Record<string, BoardView[]>>(BOARD_VIEWS_KEY);
  if (savedBoardViews && typeof savedBoardViews === "object") {
    // Fill in criteria added after a view was saved so older views stay valid.
    const upgraded: Record<string, BoardView[]> = {};
    for (const [pid, views] of Object.entries(savedBoardViews)) {
      if (!Array.isArray(views)) continue;
      upgraded[pid] = views
        .filter((v): v is BoardView => !!v && typeof v === "object" && typeof v.id === "string" && typeof v.name === "string")
        .map((v) => {
          const saved = (v.filter && typeof v.filter === "object" ? v.filter : {}) as Partial<BoardFilter>;
          const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
          return {
            ...v,
            filter: {
              ...EMPTY_BOARD_FILTER,
              ...saved,
              text: typeof saved.text === "string" ? saved.text : "",
              assignee: typeof saved.assignee === "string" ? saved.assignee : null,
              priorities: strings(saved.priorities) as BoardFilter["priorities"],
              tagIds: strings(saved.tagIds),
              due: (["any", "overdue", "week", "none"] as const).includes(saved.due as DueFilter) ? saved.due! : "any",
              blockedOnly: saved.blockedOnly === true,
            },
          };
        });
    }
    set({ boardViews: upgraded });
  }

  const savedCalendarScope = storage.get<string>(CALENDAR_SCOPE_KEY);
  if (savedCalendarScope === "project" || savedCalendarScope === "workspace") {
    set({ calendarScope: savedCalendarScope });
  }

  const savedWorkspaceCollapsed = storage.get<boolean>(DOCK_SIDEBAR_WORKSPACE_COLLAPSED_KEY);
  if (typeof savedWorkspaceCollapsed === "boolean") {
    set({ workspaceToolsCollapsed: savedWorkspaceCollapsed });
  }

  if (storage.get<boolean>(ARCADE_UNLOCKED_KEY) === true) set({ arcadeUnlocked: true });

  const savedConversationsCollapsed = storage.get<boolean>(DOCK_SIDEBAR_CONVERSATIONS_COLLAPSED_KEY);
  if (typeof savedConversationsCollapsed === "boolean") {
    set({ conversationsCollapsed: savedConversationsCollapsed });
  }
}

// ── Store creation ────────────────────────────────────────────────────────────
export const useCairnStore = create<CairnStore>()(
  subscribeWithSelector((...a) => ({
    // ── Compose all domain slices ──────────────────
    ...createUISlice(...a),
    ...createWorkspaceSlice(...a),
    ...createNotesSlice(...a),
    ...createBoardSlice(...a),
    ...createTagsSlice(...a),
    ...createChatSlice(...a),
    ...createCommandsSlice(...a),
    ...createAutomationsSlice(...a),
    ...createNotificationsSlice(...a),
    ...createSelectorsSlice(...a),
    ...createGraphSlice(...a),
    ...createCodingAgentsSlice(...a),
    ...createToolsSlice(...a),
    ...createUserStyleSlice(...a),
    ...createTerminalSessionsSlice(...a),
    ...createPeopleSlice(...a),

    // ── Hydration (cross-slice; stays in index.ts) ──
    hydrate() {
      const [, get] = a;

      restorePersistedTheme(a[0]);

      const savedConfig = storage.get<AIConfig>(AI_CONFIG_KEY);
      let migratedSlug = false;
      if (savedConfig) {
        if (savedConfig.provider === ("apple-fm" as unknown as "openai") || (savedConfig.provider as unknown as string) === "localllm") {
          // Retired provider slugs → plain OpenAI-compatible. The built-in
          // on-device engine is gone; point a saved provider at Ollama,
          // LM Studio, or any OpenAI-compatible endpoint instead (local or
          // cloud). Connection fields are preserved so cloud setups keep
          // working untouched.
          savedConfig.provider = "openai";
          storage.set(AI_CONFIG_KEY, savedConfig);
          migratedSlug = true;
        }
        a[0]({ aiConfig: { ...DEFAULT_AI_CONFIG, ...savedConfig } });
      }

      const savedAgentConfig = storage.get<AgentConfig>(AGENT_CONFIG_KEY);
      if (savedAgentConfig) {
        a[0]({ agentConfig: { ...DEFAULT_AGENT_CONFIG, ...savedAgentConfig } });
      } else if (savedConfig) {
        const migrated = {
          baseUrl: savedConfig.baseUrl || DEFAULT_AGENT_CONFIG.baseUrl,
          model: savedConfig.model || DEFAULT_AGENT_CONFIG.model,
          apiKey: savedConfig.apiKey || DEFAULT_AGENT_CONFIG.apiKey,
          maxSteps: savedConfig.maxSteps || DEFAULT_AGENT_CONFIG.maxSteps,
          temperature: savedConfig.temperature ?? DEFAULT_AGENT_CONFIG.temperature,
          contextLimit: savedConfig.contextLimit || DEFAULT_AGENT_CONFIG.contextLimit,
          autoApprove: DEFAULT_AGENT_CONFIG.autoApprove,
        };
        a[0]({ agentConfig: migrated });
        storage.set(AGENT_CONFIG_KEY, migrated);
      }

      // After a retired-slug migration, file the connection as a shared
      // saved-provider row selected for both surfaces — otherwise the picker
      // shows "Not configured" despite a working connection.
      if (migratedSlug && savedConfig?.baseUrl) {
        try {
          get().ensureSavedProviderForConnection(
            {
              baseUrl: savedConfig.baseUrl,
              model: savedConfig.model ?? "",
              apiKey: savedConfig.apiKey ?? "",
            },
            "both",
          );
        } catch (e) {
          console.warn("Failed to migrate connection into saved providers:", e);
        }
      }

      restorePersistedUiPrefs(a[0]);

      const saved = loadPersisted();
      if (saved && saved.workspaces.length > 0) {
        a[0]({
          ...saved,
          activeWorkspaceId: saved.workspaces[0]?.id ?? null,
          activeProjectId: saved.projects[0]?.id ?? null,
        });
      }

      void get; // suppress unused warning
    },

    async refreshFromChangeFeed() {
      const [set, get] = a;
      if (changeFeedInFlight) {
        changeFeedQueued = true;
        return;
      }
      changeFeedInFlight = true;
      try {
        do {
          changeFeedQueued = false;
          await runChangeFeedRefresh(set, get);
        } while (changeFeedQueued);
      } finally {
        changeFeedInFlight = false;
      }
    },

    async hydrateFromElectron(isRefresh = false) {
      const [set, get] = a;

      if (!isRefresh) {
        // Drop the web-build entity cache if an older Electron build wrote one:
        // Chromium loads an origin's whole localStorage into memory, and this
        // copy is never read in Electron (see persist()).
        storage.delete(STORAGE_KEY);

        // Fetch configurations from backend cache first if the bridge is available
        let backendAiConfig = null;
        let backendAgentConfig = null;

        if (hasElectron()) {
          try {
            backendAiConfig = await appClient.getAiSettings();
            backendAgentConfig = await appClient.getAgentSettings();
          } catch (e) {
            console.warn("Failed to fetch backend cached settings:", e);
          }
        }

        restorePersistedTheme(set);

        // Merge, don't shadow: an older backend cache may be missing behavioural
        // fields (maxSteps/temperature/contextLimit/aiEnabled). Layering
        // localStorage UNDER the backend config preserves those fields instead of
        // letting a field-poor backend object reset them to DEFAULT_AI_CONFIG on
        // every hydrate (the "maxSteps reverts to 30" bug).
        const localAiConfig = storage.get<AIConfig>(AI_CONFIG_KEY);
        const savedConfig = backendAiConfig
          ? { ...localAiConfig, ...backendAiConfig,
              // User-choice fields are written to localStorage synchronously but
              // to the backend cache via a fire-and-forget IPC — a quick reload
              // can lose the backend flush, leaving a STALE backend value that
              // (backend-wins) would clobber the user's fresh pick (e.g. reasoning
              // effort High reverting to Off). For these, local is the device-
              // authoritative choice, so prefer it when present.
              ...(localAiConfig?.reasoningEffort !== undefined ? { reasoningEffort: localAiConfig.reasoningEffort } : {}),
            }
          : localAiConfig;
        let migratedSlug = false;
        if (savedConfig) {
          if (savedConfig.provider === ("apple-fm" as unknown as "openai") || (savedConfig.provider as unknown as string) === "localllm") {
            // Retired provider slugs → plain OpenAI-compatible (see hydrate()).
            savedConfig.provider = "openai";
            migratedSlug = true;
          }
          const mergedAiConfig = { ...DEFAULT_AI_CONFIG, ...savedConfig };
          set({ aiConfig: mergedAiConfig });
          storage.set(AI_CONFIG_KEY, mergedAiConfig);
          if (hasElectron()) {
            // The policy was read before the awaits above, so it may be stale: send it only to
            // seed main when its cache has none yet (see aiSettingsPayload).
            const seedPolicy = (backendAiConfig as { chatApprovalPolicy?: unknown } | null)?.chatApprovalPolicy === undefined;
            void appClient.saveAiSettings(aiSettingsPayload(mergedAiConfig, seedPolicy)).catch(() => {});
          }
        } else {
          set({ aiConfig: DEFAULT_AI_CONFIG });
        }

        // Layer localStorage UNDER the backend config (mirroring the AI path) so
        // UI-only fields the backend cache doesn't track (e.g. contextAuto) survive
        // a hydrate instead of being dropped when a backend config exists.
        const localAgentConfig = storage.get<AgentConfig>(AGENT_CONFIG_KEY);
        const savedAgentConfig = backendAgentConfig
          ? { ...localAgentConfig, ...backendAgentConfig }
          : localAgentConfig;
        if (savedAgentConfig) {
          set({ agentConfig: { ...DEFAULT_AGENT_CONFIG, ...savedAgentConfig } });
          storage.set(AGENT_CONFIG_KEY, savedAgentConfig);
          if (!backendAgentConfig && hasElectron()) {
            void appClient.saveAgentSettings(savedAgentConfig as unknown as Record<string, unknown>).catch(() => {});
          }
        } else if (savedConfig) {
          const configRecord = savedConfig as unknown as Record<string, string | number | undefined>;
          const migrated: AgentConfig = {
            baseUrl: (configRecord.baseUrl as string) || DEFAULT_AGENT_CONFIG.baseUrl,
            model: (configRecord.model as string) || DEFAULT_AGENT_CONFIG.model,
            apiKey: (configRecord.apiKey as string) || DEFAULT_AGENT_CONFIG.apiKey,
            maxSteps: (configRecord.maxSteps as number) || DEFAULT_AGENT_CONFIG.maxSteps,
            temperature: (configRecord.temperature as number) ?? DEFAULT_AGENT_CONFIG.temperature,
            contextLimit: (configRecord.contextLimit as number) || DEFAULT_AGENT_CONFIG.contextLimit,
            autoApprove: DEFAULT_AGENT_CONFIG.autoApprove,
          };
          set({ agentConfig: migrated });
          storage.set(AGENT_CONFIG_KEY, migrated);
        } else {
          set({ agentConfig: DEFAULT_AGENT_CONFIG });
        }

        // After a retired-slug migration, file the connection as a shared
        // saved-provider row selected for both surfaces — otherwise the
        // picker shows "Not configured" despite a working connection.
        // Idempotent (dedupes by baseUrl), so refresh hydrates are safe.
        if (migratedSlug && savedConfig?.baseUrl) {
          try {
            get().ensureSavedProviderForConnection(
              {
                baseUrl: savedConfig.baseUrl,
                model: savedConfig.model ?? "",
                apiKey: savedConfig.apiKey ?? "",
              },
              "both",
            );
          } catch (e) {
            console.warn("Failed to migrate connection into saved providers:", e);
          }
        }

        // One-time: relocate any raw LLM API keys (legacy top-level or per-provider)
        // into the OS keychain, replacing them with reference tokens.
        try {
          const cur = get();
          const migrated = await migrateLlmKeysToKeychain(cur.aiConfig, cur.agentConfig);
          if (migrated.changed) {
            set({ aiConfig: migrated.ai, agentConfig: migrated.agent });
            storage.set(AI_CONFIG_KEY, migrated.ai);
            storage.set(AGENT_CONFIG_KEY, migrated.agent);
            if (hasElectron()) {
              void appClient.saveAiSettings(aiSettingsPayload(migrated.ai)).catch(() => {});
            }
            if (hasElectron()) {
              void appClient.saveAgentSettings(migrated.agent as unknown as Record<string, unknown>).catch(() => {});
            }
          }
        } catch (e) {
          console.warn("LLM key keychain migration failed:", e);
        }

        restorePersistedUiPrefs(set);
      }

      // Establish the change-feed cursor BEFORE reading the snapshot: anything
      // written in between is re-delivered by the next changeset (idempotent).
      await initChangeFeedCursor();
      // Notes arrive without bodies (loaded on demand — store/note-bodies.ts).
      const snap = (await changesClient.snapshot({ noteBodies: false })) as PersistedState;

      // External (MCP/AI) write refreshes invalidate the undo stack.
      if (isRefresh) historyManager.clear();

      mergeEntitySnapshot(set, get, snap, isRefresh);
      const snapWorkspaces: Workspace[] = snap.workspaces ?? [];

      // Chat threads/messages live in their own session persistence (engine session logs)
      // separate from the Cairn SQLite snapshot. Chat does NOT participate in db:changed
      // refresh hydrations. On the initial cold hydrate only, read them back so
      // conversations survive restarts + app updates.
      if (!isRefresh) {
        let wsId: string | null = get().activeWorkspaceId as string | null;
        const savedThreadId = storage.get<string>(ACTIVE_CHAT_THREAD_KEY);
        if (savedThreadId) {
          try {
            const threadsIn = async (workspaceId: string): Promise<ChatThread[]> => {
              const r = await ipcResult((e) => e.chat.threads(workspaceId));
              return "data" in r ? r.data : [];
            };
            // Current workspace first, then the others.
            let thread: ChatThread | null = (await threadsIn(wsId ?? "")).find((t) => t.id === savedThreadId) ?? null;
            if (!thread) {
              for (const w of snapWorkspaces) {
                if (w.id === wsId) continue;
                thread = (await threadsIn(w.id)).find((t) => t.id === savedThreadId) ?? null;
                if (thread) break;
              }
            }
            if (thread && thread.workspaceId) {
              const wsExists = snapWorkspaces.some((w) => w.id === thread!.workspaceId);
              const projExists = !thread.projectId || snap.projects?.some((p) => p.id === thread.projectId);
              if (wsExists && projExists) {
                wsId = thread.workspaceId;
                // Preserve project context: if the thread is workspace-scoped (no projectId)
                // keep the current activeProjectId instead of nulling it.
                const curProj = get().activeProjectId;
                const nextProj = thread.projectId ?? (curProj && snap.projects?.some((p) => p.id === curProj) ? curProj : null);
                set({ activeWorkspaceId: thread.workspaceId, activeProjectId: nextProj });
                if (thread.projectId) storage.set(ACTIVE_CHAT_THREAD_KEY, thread.id);
              }
            }
          } catch (e) { console.warn("[hydrate] savedThread lookup failed", e); }
        }
        if (wsId) {
          await get().loadChatFromDb(wsId);
        }
      }


      // Workspace-global slash commands live in SQLite (command:* IPC) and aren't
      // in the snapshot. Refetch on every hydrate (cheap) so commands created in
      // another window / after a workspace switch stay in sync.
      {
        const wsId = get().activeWorkspaceId;
        if (wsId) {
          void get().fetchCommands(wsId);
        }
      }

      void get().loadPersonaNoteIds();
    },

    persist() {
      // Web build only. In Electron SQLite is the source of truth and this copy
      // is never read back (hydrateFromElectron uses the IPC snapshot), yet
      // serialising every note body + chat message on each edit froze the
      // renderer ~110ms per autosave at 5k notes (~68MB string) and then blew
      // the localStorage quota anyway.
      if (isElectron()) return;
      const [, get] = a;
      savePersisted(get());
    },

    applyServerSnapshot(snap) {
      const [set, get] = a;
      set({
        workspaces: snap.workspaces ?? [],
        projects: snap.projects ?? [],
        notes: snap.notes ?? [],
        columns: snap.columns ?? [],
        cards: snap.cards ?? [],
        tags: snap.tags ?? [],
      });
      get().persist();
    },
  }))
);
