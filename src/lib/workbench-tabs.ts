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

export function workbenchKey(item: WorkbenchItem): string {
  return item.kind === "file" ? `file:${item.path}` : `${item.kind}:${item.id}`;
}

/**
 * Open an item. An open tab is selected (and kept, when opened for keeps). A new preview takes the
 * place of the current preview tab; a new kept tab goes at the end.
 */
export function openTab(state: WorkbenchTabsState, item: WorkbenchItem, opts: { preview?: boolean } = {}): WorkbenchTabsState {
  const key = workbenchKey(item);
  const existing = state.tabs.find((t) => t.key === key);
  if (existing) {
    const tabs = !opts.preview && existing.preview ? state.tabs.map((t) => (t.key === key ? { ...t, preview: false } : t)) : state.tabs;
    return { tabs, activeKey: key };
  }
  const tab: WorkbenchTab = { key, item, preview: !!opts.preview };
  const previewIndex = opts.preview ? state.tabs.findIndex((t) => t.preview) : -1;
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

/** Close a tab; the neighbour that took its place (or the one before it) becomes active. */
export function closeTab(state: WorkbenchTabsState, key: string): WorkbenchTabsState {
  const index = state.tabs.findIndex((t) => t.key === key);
  if (index === -1) return state;
  const tabs = state.tabs.filter((t) => t.key !== key);
  const activeKey = state.activeKey !== key ? state.activeKey : (tabs[Math.min(index, tabs.length - 1)]?.key ?? null);
  return { tabs, activeKey };
}

/** The active tab's file path, when the active tab is a file. */
export function activeFilePath(state: WorkbenchTabsState): string | null {
  const tab = state.tabs.find((t) => t.key === state.activeKey);
  return tab?.item.kind === "file" ? tab.item.path : null;
}
