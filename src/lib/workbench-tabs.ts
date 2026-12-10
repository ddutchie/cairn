/**
 * The Agent view's workbench tab strip: files, notes, tasks and people side by side.
 *
 * Preview tabs follow VS Code's rule: a single click (the file tree, a link in the agent pane) opens
 * an italic preview tab, and the next preview replaces it. Editing it, double-clicking its tab or
 * "Keep open" makes it a normal tab.
 */

export type WorkbenchItem =
  | { kind: "file"; path: string }
  | { kind: "note" | "task" | "person"; id: string };

export interface WorkbenchTab {
  key: string;
  item: WorkbenchItem;
  /** A preview tab: replaced by the next preview, until it is kept. */
  preview: boolean;
}

export interface WorkbenchTabsState {
  tabs: WorkbenchTab[];
  activeKey: string | null;
}

/** Which tabs the strip shows right now (folder scoping); every tab when absent. */
export type TabFilter = (tab: WorkbenchTab) => boolean;

// ── Folders ────────────────────────────────────────────────────────────────
// The workbench works in one folder at a time: the project's checkout or one of its session
// worktrees. A file tab belongs to the folder that holds its file, and shows only while that
// folder is the workbench's; notes, tasks, people and files outside every known folder show always.

function within(path: string, folder: string): boolean {
  if (path === folder) return true;
  const trimmed = folder.replace(/[\\/]+$/, "");
  return path.startsWith(trimmed + "/") || path.startsWith(trimmed + "\\");
}

/** The known folder that holds `path` (the longest one, so a nested folder wins), or null. */
export function folderOfPath(path: string, folders: readonly string[]): string | null {
  let best: string | null = null;
  for (const folder of folders) {
    if (within(path, folder) && (!best || folder.length > best.length)) best = folder;
  }
  return best;
}

/** The folder a tab belongs to: its file's folder, or null for notes, tasks, people and outside files. */
export function tabFolder(tab: WorkbenchTab, folders: readonly string[]): string | null {
  return tab.item.kind === "file" ? folderOfPath(tab.item.path, folders) : null;
}

/** Whether a tab shows while the workbench is in `folder`. */
export function tabVisibleIn(tab: WorkbenchTab, folder: string | null, folders: readonly string[]): boolean {
  const own = tabFolder(tab, folders);
  return own === null || folder === null || own === folder;
}

/** The tabs shown while the workbench is in `folder`. */
export function visibleTabs(tabs: readonly WorkbenchTab[], folder: string | null, folders: readonly string[]): WorkbenchTab[] {
  return tabs.filter((t) => tabVisibleIn(t, folder, folders));
}

/**
 * Move the workbench to another folder: remember the selected tab for the folder it leaves, and
 * select the one remembered for the folder it enters (or the last tab it shows there).
 */
export function switchFolder(
  state: WorkbenchTabsState,
  from: string | null,
  to: string | null,
  folders: readonly string[],
  remembered: Record<string, string | null>,
): { activeKey: string | null; remembered: Record<string, string | null> } {
  const nextRemembered = from ? { ...remembered, [from]: state.activeKey } : remembered;
  const shown = visibleTabs(state.tabs, to, folders);
  // The workbench had no folder yet (the view just opened): keep what is selected if it shows.
  if (from === null && shown.some((t) => t.key === state.activeKey)) return { activeKey: state.activeKey, remembered: nextRemembered };
  const want = to ? remembered[to] : null;
  const keep = shown.find((t) => t.key === state.activeKey && tabFolder(t, folders) === null);
  const activeKey = (want && shown.some((t) => t.key === want) ? want : null)
    ?? shown.findLast((t) => tabFolder(t, folders) !== null)?.key
    ?? keep?.key
    ?? shown[shown.length - 1]?.key
    ?? null;
  return { activeKey, remembered: nextRemembered };
}

export function workbenchKey(item: WorkbenchItem): string {
  return item.kind === "file" ? `file:${item.path}` : `${item.kind}:${item.id}`;
}

/**
 * Open an item. An open tab is selected (and kept, when opened for keeps). A new preview takes the
 * place of the current preview tab; a new kept tab goes at the end.
 */
export function openTab(state: WorkbenchTabsState, item: WorkbenchItem, opts: { preview?: boolean; visible?: TabFilter } = {}): WorkbenchTabsState {
  const key = workbenchKey(item);
  const existing = state.tabs.find((t) => t.key === key);
  if (existing) {
    const tabs = !opts.preview && existing.preview ? state.tabs.map((t) => (t.key === key ? { ...t, preview: false } : t)) : state.tabs;
    return { tabs, activeKey: key };
  }
  const tab: WorkbenchTab = { key, item, preview: !!opts.preview };
  // Only a preview tab the strip shows is replaced: another folder's preview stays for that folder.
  const previewIndex = opts.preview ? state.tabs.findIndex((t) => t.preview && (!opts.visible || opts.visible(t))) : -1;
  if (previewIndex !== -1) {
    const tabs = [...state.tabs];
    tabs[previewIndex] = tab;
    return { tabs, activeKey: key };
  }
  return { tabs: [...state.tabs, tab], activeKey: key };
}

/** Make a preview tab a normal one. */
export function keepTab(state: WorkbenchTabsState, key: string): WorkbenchTabsState {
  if (!state.tabs.some((t) => t.key === key && t.preview)) return state;
  return { ...state, tabs: state.tabs.map((t) => (t.key === key ? { ...t, preview: false } : t)) };
}

/** Close a tab; the shown neighbour that took its place (or the one before it) becomes active. */
export function closeTab(state: WorkbenchTabsState, key: string, visible?: TabFilter): WorkbenchTabsState {
  if (!state.tabs.some((t) => t.key === key)) return state;
  const tabs = state.tabs.filter((t) => t.key !== key);
  if (state.activeKey !== key) return { tabs, activeKey: state.activeKey };
  const shownBefore = visible ? state.tabs.filter(visible) : state.tabs;
  const index = shownBefore.findIndex((t) => t.key === key);
  const shown = shownBefore.filter((t) => t.key !== key);
  return { tabs, activeKey: shown[Math.min(Math.max(index, 0), shown.length - 1)]?.key ?? null };
}

/** The active tab's file path, when the active tab is a file. */
export function activeFilePath(state: WorkbenchTabsState): string | null {
  const tab = state.tabs.find((t) => t.key === state.activeKey);
  return tab?.item.kind === "file" ? tab.item.path : null;
}
