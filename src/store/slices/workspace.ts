/**
 * Workspace + Project slice.
 */

import type { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import type { Workspace, Project, BoardColumn, ID } from "@/types";
import { id, now } from "@/lib/utils";
import { ipc, ipcAwait, ipcResult, isElectron } from "../ipc";
import { projectClient } from "@/lib/ipc/workspace";
import { appClient } from "@/lib/ipc/app";
import { hasElectron, errorMessage } from "@/lib/ipc/client";
import { CairnEvents } from "@/lib/events";

// ── Slice interface ───────────────────────────────────────────────────────────

export interface WorkspaceSlice {
  workspaces: Workspace[];
  projects: Project[];

  createWorkspace: (
    name: string,
    icon?: string
  ) => Promise<Workspace>;
  updateWorkspace: (
    id: ID,
    patch: Partial<Pick<Workspace, "name" | "description" | "icon">>
  ) => void;

  createProject: (workspaceId: ID, name: string, icon?: string) => Promise<Project>;
  updateProject: (id: ID, patch: Partial<Project>) => void;
  archiveProject: (id: ID) => void;
  /** Undo an archive: the project is live again (status back to active). */
  restoreProject: (id: ID) => void;
  deleteProject: (id: ID) => void;
  /**
   * Delete in the database first and drop the project locally only once that
   * worked, so a view showing it (and its confirm dialog) stays until then.
   * Rejects with the error when the delete fails; nothing changes locally.
   */
  deleteProjectAndWait: (id: ID) => Promise<void>;
  /**
   * Merge every note, card, column, and idea-flow of `sourceId` into
   * `targetId`, then delete the (now empty) source project. Resolves with a
   * summary of what moved. Re-hydrates all slices from the DB afterwards.
   */
  mergeProject: (sourceId: ID, targetId: ID) => Promise<{ notes: number; cards: number } | null>;

  /**
   * Open the OS folder picker, persist the chosen path to workspace-config.json,
   * and reload the workspace. Returns the chosen path or null if cancelled.
   * No-op outside Electron.
   */
  selectAndInitWorkspace: () => Promise<string | null>;
  /**
   * Persist a workspace path (already known) to workspace-config.json.
   * Used by create-workspace.tsx when the folder was chosen in the same session.
   */
  initWorkspacePath: (workspacePath: string, excludedFolders?: string[]) => Promise<void>;
  /** Read the current workspace path from the Electron config. */
  getWorkspacePath: () => Promise<string | null>;
}

// ── Project delete helpers ────────────────────────────────────────────────────

type SliceArgs = Parameters<StateCreator<CairnStore, [], [], WorkspaceSlice>>;

function deleteProjectRow(e: NonNullable<Window["electron"]>, projId: ID): Promise<unknown> {
  return (e.project as { delete: (id: string) => Promise<unknown> }).delete(projId);
}

/** Remove a project and everything under it from the store, and move off it if it was open. */
function makeDropProjectLocally(set: SliceArgs[0], get: SliceArgs[1]) {
  return (projId: ID) => {
    const s = get();
    const remaining = s.projects.filter(
      (p) => p.id !== projId && p.workspaceId === s.activeWorkspaceId && !p.archivedAt
    );
    set((st) => ({
      projects: st.projects.filter((p) => p.id !== projId),
      notes: st.notes.filter((n) => n.projectId !== projId),
      columns: st.columns.filter((c) => c.projectId !== projId),
      cards: st.cards.filter((c) => c.projectId !== projId),
    }));
    if (s.activeProjectId === projId) get().setActiveProject(remaining[0]?.id ?? null);
    get().persist();
  };
}

// ── Slice creator ─────────────────────────────────────────────────────────────

export const createWorkspaceSlice: StateCreator<
  CairnStore,
  [],
  [],
  WorkspaceSlice
> = (set, get) => ({
  workspaces: [],
  projects: [],

  // ── Workspaces ─────────────────────────────────
  async createWorkspace(name, icon) {
    const ws: Workspace = {
      id: id(),
      name,
      icon,
      createdAt: now(),
      updatedAt: now(),
    };
    set((s) => ({ workspaces: [...s.workspaces, ws], activeWorkspaceId: ws.id }));
    get().persist();
    await ipcAwait((e) => e.workspace.create(ws));
    return ws;
  },

  updateWorkspace(wsId, patch) {
    set((s) => ({
      workspaces: s.workspaces.map((w) =>
        w.id === wsId ? { ...w, ...patch, updatedAt: now() } : w
      ),
    }));
    get().persist();
    ipc((e) => e.workspace.update(wsId, patch));
  },

  // ── Projects ───────────────────────────────────
  async createProject(workspaceId, name, icon) {
    const proj: Project = {
      id: id(),
      workspaceId,
      name,
      ...(icon ? { icon } : {}),
      status: "active",
      priority: "medium",
      tagIds: [],
      codeDirectory: null,
      projectSettings: {},
      createdAt: now(),
      updatedAt: now(),
    };
    // Optimistic placeholders — server will return authoritative columns
    const placeholderColumns: BoardColumn[] = [
      { id: id(), projectId: proj.id, workspaceId, name: "Backlog",     type: "backlog",     order: 0, createdAt: now(), updatedAt: now() },
      { id: id(), projectId: proj.id, workspaceId, name: "Todo",        type: "todo",        order: 1, createdAt: now(), updatedAt: now() },
      { id: id(), projectId: proj.id, workspaceId, name: "In Progress", type: "in_progress", order: 2, createdAt: now(), updatedAt: now() },
      { id: id(), projectId: proj.id, workspaceId, name: "Review",      type: "review",      order: 3, createdAt: now(), updatedAt: now() },
      { id: id(), projectId: proj.id, workspaceId, name: "Done",        type: "done",        order: 4, createdAt: now(), updatedAt: now() },
    ];
    set((s) => ({
      projects: [...s.projects, proj],
      columns: [...s.columns, ...placeholderColumns],
    }));
    get().persist();

    // Single atomic IPC call — server creates project + 5 default columns together.
    // On success, replace optimistic columns with authoritative server rows.
    if (typeof window !== "undefined" && hasElectron()) {
      try {
        const { columns } = await projectClient.create({
          ...proj, workspaceId, withDefaultColumns: true,
        });
        if (columns.length > 0) {
          set((s) => ({
            // Replace placeholder columns for this project with server columns
            columns: [
              ...s.columns.filter((c) => c.projectId !== proj.id),
              ...columns,
            ],
          }));
          get().persist();
        }
      } catch (e) {
        // Nothing was saved: drop the optimistic rows and let the caller report it.
        set((s) => ({
          projects: s.projects.filter((p) => p.id !== proj.id),
          columns: s.columns.filter((c) => c.projectId !== proj.id),
        }));
        get().persist();
        throw e;
      }
    }

    return proj;
  },

  updateProject(projId, patch) {
    const before = get().projects.find((p) => p.id === projId);
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projId ? { ...p, ...patch, updatedAt: now() } : p
      ),
    }));
    get().persist();
    if (patch.name === undefined || !before || !hasElectron("project")) {
      ipc((e) => e.project.update(projId, patch));
      return;
    }
    // A rename can be refused (another project uses that folder name). The change
    // feed won't send back a row that didn't change, so put the old name back here.
    const oldName = before.name;
    projectClient.update(projId, patch).catch((err: unknown) => {
      set((s) => ({
        projects: s.projects.map((p) =>
          p.id === projId && p.name === patch.name ? { ...p, name: oldName } : p
        ),
      }));
      get().persist();
      window.dispatchEvent(CairnEvents.ipcError(errorMessage(err)));
    });
  },

  archiveProject(projId) {
    const s = get();
    get().updateProject(projId, { archivedAt: now(), status: "archived" });
    // An archived project must not stay active: fall back to another live one.
    if (s.activeProjectId === projId) {
      const next = s.projects.find((p) => p.id !== projId && p.workspaceId === s.activeWorkspaceId && !p.archivedAt);
      // The normal selection path, so the shown view and the saved project follow.
      get().setActiveProject(next?.id ?? null);
    }
  },

  restoreProject(projId) {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === projId ? { ...p, archivedAt: undefined, status: "active", updatedAt: now() } : p
      ),
    }));
    get().persist();
    // null (not undefined) so the IPC payload carries the clear.
    ipc((e) => e.project.update(projId, { archivedAt: null, status: "active" }));
  },

  deleteProject(projId) {
    makeDropProjectLocally(set, get)(projId);
    ipc((e) => deleteProjectRow(e, projId));
  },

  async deleteProjectAndWait(projId) {
    if (isElectron() && hasElectron()) {
      const result = await ipcResult((e) => deleteProjectRow(e, projId));
      if ("error" in result) throw new Error(result.error);
    }
    makeDropProjectLocally(set, get)(projId);
  },

  async mergeProject(sourceId, targetId) {
    if (sourceId === targetId) return null;
    if (!isElectron() || !hasElectron()) return null;

    // The merge touches notes, cards, columns, idea-flow and more across three
    // slices; rather than surgically patching each, do the authoritative DB move
    // then re-hydrate every slice from the DB so local state matches exactly.
    const result = await ipcResult((e) => e.project.merge(sourceId, targetId));
    // If the source was the active project, move to the target once it's gone,
    // before re-hydrating, so the UI doesn't land on a deleted project. A failed
    // merge leaves you where you were.
    if ("data" in result && get().activeProjectId === sourceId) {
      set({ activeProjectId: targetId, activeView: "overview" });
    }
    await get().hydrateFromElectron(true);
    return "data" in result ? { notes: result.data.counts.notes, cards: result.data.counts.cards } : null;
  },

  async selectAndInitWorkspace() {
    if (!isElectron() || !hasElectron()) return null;
    const folder = await appClient.selectWorkspaceFolder();
    if (!folder) return null;
    // initWorkspace writes workspace-config.json, opens the new DB in-process,
    // restarts the file watcher, and fires db:changed — no relaunch needed.
    await ipcAwait((e) => e.initWorkspace(folder));
    return folder;
  },

  async initWorkspacePath(workspacePath, excludedFolders) {
    if (!isElectron() || !hasElectron()) return;
    // Route through the shared IPC helper so a database-affecting operation
    // respects the main-process access boundary and surfaces ipc errors.
    await ipcAwait((e) => e.initWorkspace(workspacePath, excludedFolders));
  },

  async getWorkspacePath() {
    if (!isElectron() || !hasElectron()) return null;
    return appClient.getWorkspacePath();
  },
});
