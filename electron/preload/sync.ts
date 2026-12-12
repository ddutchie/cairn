/** Desktop sync (synced-folder oplog). */

import { invokeContract, onIpcEvent } from "./ipc";
import type { ConflictResolution, SyncServiceName, S3SaveRequest, SyncStatus } from "../../shared/types/sync";

export const syncApi = {
  // ── Desktop sync (synced-folder oplog: connect folder + manual sync) ──
  sync: {
    getFolder: () => invokeContract("sync:getFolder"),
    selectFolder: () => invokeContract("sync:selectFolder"),
    clearFolder: () => invokeContract("sync:clearFolder"),
    // Joining a workspace another computer publishes (nothing is connected by picking).
    pickFolder: () => invokeContract("sync:pickFolder"),
    listFolderWorkspaces: (folder: string) => invokeContract("sync:listFolderWorkspaces", { folder }),
    joinWorkspace: (syncFolder: string, workspaceId: string, workspacePath: string) =>
      invokeContract("sync:joinWorkspace", { syncFolder, workspaceId, workspacePath }),
    removeFromFolder: () => invokeContract("sync:removeFromFolder"),
    // Dropbox: one sign-in per computer; each workspace chooses to sync through it.
    dropboxStatus: () => invokeContract("sync:dropboxStatus"),
    dropboxSignIn: () => invokeContract("sync:dropboxSignIn"),
    dropboxSignOut: () => invokeContract("sync:dropboxSignOut"),
    // S3-compatible bucket: one per computer, tested before its keys are kept.
    s3Status: () => invokeContract("sync:s3Status"),
    s3Save: (req: S3SaveRequest) => invokeContract("sync:s3Save", req),
    s3Forget: () => invokeContract("sync:s3Forget"),
    // Per-project sync: which projects this computer keeps.
    projectScope: () => invokeContract("sync:projectScope"),
    setProjectScope: (projects: string[] | null) => invokeContract("sync:setProjectScope", { projects }),
    // Any sync service (Dropbox, S3): use it for the open workspace, list and join its workspaces.
    connectService: (service: SyncServiceName) => invokeContract("sync:connectService", { service }),
    listServiceWorkspaces: (service: SyncServiceName) => invokeContract("sync:listServiceWorkspaces", { service }),
    joinFromService: (service: SyncServiceName, workspaceId: string, workspacePath: string) =>
      invokeContract("sync:joinWorkspace", { service, workspaceId, workspacePath }),
    now: () => invokeContract("sync:now"),
    // Current live status snapshot (state + pending/conflict counts + lastSyncAt).
    status: () => invokeContract("sync:status"),
    // Diagnostic: what's staged in sync_pending (entity/op/count + sample ids).
    pendingBreakdown: () => invokeContract("sync:pendingBreakdown"),
    // Subscribe to pushed status transitions. Returns an unsubscribe fn.
    onStatus: (cb: (status: SyncStatus) => void) => onIpcEvent("sync:status", cb),
    // Conflict copies awaiting manual resolution.
    listConflicts: () => invokeContract("sync:listConflicts"),
    resolveConflict: (copyId: string, action: ConflictResolution, mergedContent?: string) =>
      invokeContract("sync:resolveConflict", { copyId, action, mergedContent }),
    // Recent reconcile decisions — why a row was applied, skipped or deleted.
    activity: (limit?: number) => invokeContract("sync:activity", { limit }),
    // Notes deleted by another device that can still be restored. `total` may
    // exceed `rows.length` — never present the page size as the count.
    listRestorable: (limit?: number) => invokeContract("sync:listRestorable", { limit }),
    restoreNote: (id: string) => invokeContract("sync:restoreNote", { id }),
    // Retry the .md write for a restore whose DB half already succeeded.
    repairNoteFile: (id: string) => invokeContract("sync:repairNoteFile", { id }),
    // Peer devices on a different sync protocol version (behind = too old to honour deletes).
    peerProtocols: () => invokeContract("sync:peerProtocols"),
  },
} as const;
