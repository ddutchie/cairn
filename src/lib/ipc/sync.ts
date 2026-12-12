/**
 * Typed client for desktop sync (`sync:*`). Every failure rejects with the
 * main-process message; off-Electron calls reject with `IpcUnavailableError`.
 */
import type { ConflictResolution, S3SaveRequest, SyncServiceName, SyncStatus } from "../../../shared/types/sync";
import { domainCall, type ElectronApi } from "./client";

type SyncApi = NonNullable<ElectronApi["sync"]>;
const sync = <T>(fn: (api: SyncApi) => Promise<T>) => domainCall("sync", fn);

export const syncClient = {
  getFolder: () => sync((s) => s.getFolder()),
  selectFolder: () => sync((s) => s.selectFolder()),
  clearFolder: () => sync((s) => s.clearFolder()),
  /** Folder dialog that only returns the path; nothing is connected. */
  pickFolder: () => sync((s) => s.pickFolder()),
  /** Workspaces other devices publish in a sync folder. */
  listFolderWorkspaces: (folder: string) => sync((s) => s.listFolderWorkspaces(folder)),
  /** Join a workspace from the sync folder into a new empty local folder and switch to it. Reload afterwards. */
  joinWorkspace: (syncFolder: string, workspaceId: string, workspacePath: string) =>
    sync((s) => s.joinWorkspace(syncFolder, workspaceId, workspacePath)),
  /** Disconnect and remove this workspace's published files (oplog + blobs) from the shared folder. */
  removeFromFolder: () => sync((s) => s.removeFromFolder()),
  /** This computer's Dropbox sign-in, and whether the open workspace syncs through it. */
  dropboxStatus: () => sync((s) => s.dropboxStatus()),
  /** Opens the browser to sign in; resolves when the user finishes or cancels there. */
  dropboxSignIn: () => sync((s) => s.dropboxSignIn()),
  dropboxSignOut: () => sync((s) => s.dropboxSignOut()),
  /** This computer's saved S3-compatible bucket (no secret), and whether the open workspace syncs through it. */
  s3Status: () => sync((s) => s.s3Status()),
  /** Test a bucket and its keys, and keep them only if that works. */
  s3Save: (req: S3SaveRequest) => sync((s) => s.s3Save(req)),
  /** Forget this computer's bucket and keys (nothing in the bucket is touched). */
  s3Forget: () => sync((s) => s.s3Forget()),
  /** Which projects this computer syncs, and every project there is to choose from. */
  projectScope: () => sync((s) => s.projectScope()),
  /** Sync only these projects here (null: the whole workspace). Others are removed from this computer only. */
  setProjectScope: (projects: string[] | null) => sync((s) => s.setProjectScope(projects)),
  /** Sync the open workspace through a service (replaces a connected folder). */
  connectService: (service: SyncServiceName) => sync((s) => s.connectService(service)),
  /** Workspaces other devices publish through a service. */
  listServiceWorkspaces: (service: SyncServiceName) => sync((s) => s.listServiceWorkspaces(service)),
  /** Join a workspace from a service into a new empty local folder and switch to it. Reload afterwards. */
  joinFromService: (service: SyncServiceName, workspaceId: string, workspacePath: string) =>
    sync((s) => s.joinFromService(service, workspaceId, workspacePath)),
  now: () => sync((s) => s.now()),
  /** Current live status snapshot (state + pending/conflict counts + lastSyncAt). */
  status: () => sync((s) => s.status()),
  /** Diagnostic: what's staged in sync_pending. */
  pendingBreakdown: () => sync((s) => s.pendingBreakdown()),
  /** Subscribe to pushed status transitions. Returns the unsubscribe function. */
  onStatus: (cb: (status: SyncStatus) => void): (() => void) =>
    window.electron?.sync?.onStatus?.(cb) ?? (() => {}),
  /** Conflict copies awaiting manual resolution. */
  listConflicts: () => sync((s) => s.listConflicts()),
  resolveConflict: (copyId: string, action: ConflictResolution, mergedContent?: string) =>
    sync((s) => s.resolveConflict(copyId, action, mergedContent)),
  /** Recent reconcile decisions — why a row was applied, skipped or deleted. */
  activity: (limit?: number) => sync((s) => s.activity(limit)),
  /** Notes deleted by another device that can still be restored. */
  listRestorable: (limit?: number) => sync((s) => s.listRestorable(limit)),
  restoreNote: (id: string) => sync((s) => s.restoreNote(id)),
  /** Retry the .md write for a restore whose DB half already succeeded. */
  repairNoteFile: (id: string) => sync((s) => s.repairNoteFile(id)),
  /** Peer devices on a different sync protocol version. */
  peerProtocols: () => sync((s) => s.peerProtocols()),
};
