/**
 * IPC contract: runtime sync.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { AdjacentNote, EmbeddingModelManifestEntry, EmbeddingsStatus, NoteProjectionRow, ProjectionResult, ReindexResult, RuntimeEmbeddingModel, RuntimeStatus } from "../../types/embeddings";
import type { ConflictCopy, ConflictResolution, DesktopSyncResult, DropboxSignInResult, DropboxSyncStatus, JoinWorkspaceRequest, PeerProtocol, RestorableRow, S3SaveRequest, S3SaveResult, S3SyncStatus, SyncActivityRow, SyncFolderWorkspace, SyncPendingBreakdown, SyncProjectScopeChange, SyncProjectScopeInfo, SyncServiceName, SyncStatus } from "../../types/sync";

export interface RuntimeSyncContract {
  // ── Desktop sync (synced-folder oplog) ───────────────────────────────────
  "sync:getFolder": { args: []; result: string | null };
  /** null when the dialog is cancelled. */
  "sync:selectFolder": { args: []; result: string | null };
  "sync:clearFolder": { args: []; result: { ok: true } };
  /** Folder dialog that only returns the path (null when cancelled); nothing is connected. */
  "sync:pickFolder": { args: []; result: string | null };
  /** Workspaces other devices publish in `folder`. */
  "sync:listFolderWorkspaces": { args: [req: { folder: string }]; result: SyncFolderWorkspace[] };
  /**
   * Joins a workspace from the sync folder (or Dropbox) into a new, empty local folder, beside
   * this computer's other workspaces, and switches to it. Goes back to the open workspace on failure.
   */
  "sync:joinWorkspace": {
    args: [req: JoinWorkspaceRequest];
    result: { name: string | null };
  };
  /** This computer's Dropbox sign-in, and whether the open workspace syncs through it. */
  "sync:dropboxStatus": { args: []; result: DropboxSyncStatus };
  /** Opens the browser to sign in to Dropbox; resolves when the user finishes or cancels there. */
  "sync:dropboxSignIn": { args: []; result: DropboxSignInResult };
  /** Signs this computer out of Dropbox. Workspaces set to Dropbox wait offline until the next sign-in. */
  "sync:dropboxSignOut": { args: []; result: { ok: true } };
  /** This computer's saved S3-compatible bucket (no secret), and whether the open workspace syncs through it. */
  "sync:s3Status": { args: []; result: S3SyncStatus };
  /** Tests a bucket and its keys (list, write, delete a check file) and keeps them in the keychain only if that works. */
  "sync:s3Save": { args: [req: S3SaveRequest]; result: S3SaveResult };
  /** Forgets this computer's bucket and keys. Workspaces set to S3 wait offline until a bucket is saved again. */
  "sync:s3Forget": { args: []; result: { ok: true } };
  /** Which projects this computer syncs, with every project there is to choose from. */
  "sync:projectScope": { args: []; result: SyncProjectScopeInfo };
  /** Sync only these projects on this computer (null: the whole workspace). Refused while another device lacks one of the rest. */
  "sync:setProjectScope": { args: [req: { projects: string[] | null }]; result: SyncProjectScopeChange };
  /** Syncs the open workspace through a signed-in service (replaces a connected folder). */
  "sync:connectService": { args: [req: { service: SyncServiceName }]; result: { ok: true } };
  /** Workspaces other devices publish through a signed-in service. */
  "sync:listServiceWorkspaces": { args: [req: { service: SyncServiceName }]; result: SyncFolderWorkspace[] };
  /** Disconnect and delete this desktop's oplog/blobs for the workspace from the folder; phones are told via a marker. */
  "sync:removeFromFolder": { args: []; result: { removed: boolean } };
  "sync:now": { args: []; result: DesktopSyncResult };
  /** Initial status; transitions are pushed on the `sync:status` event. */
  "sync:status": { args: []; result: SyncStatus };
  "sync:pendingBreakdown": { args: []; result: SyncPendingBreakdown };
  "sync:listConflicts": { args: []; result: ConflictCopy[] };
  /** `keepMerged` requires `mergedContent`. */
  "sync:resolveConflict": {
    args: [req: { copyId: string; action: ConflictResolution; mergedContent?: string }];
    result: { resolvedOriginalId: string | null };
  };
  /** Recent reconcile decisions; `limit` defaults to 100. */
  "sync:activity": { args: [req: { limit?: number }]; result: SyncActivityRow[] };
  /** Peers on a different sync protocol version. */
  "sync:peerProtocols": { args: []; result: PeerProtocol[] };
  /** Notes a peer deleted that can be restored; `total` may exceed `rows.length`. */
  "sync:listRestorable": { args: [req: { limit?: number }]; result: { rows: RestorableRow[]; total: number } };
  "sync:restoreNote": { args: [req: { id: string }]; result: { restored: boolean; reason?: string; fileError?: string } };
  /** Retries the .md write for a restore whose DB half already landed. */
  "sync:repairNoteFile": { args: [req: { id: string }]; result: { repaired: boolean; reason?: string; fileError?: string } };

  // ── Embeddings (semantic search + note map) ──────────────────────────────
  "embeddings:status": { args: []; result: EmbeddingsStatus };
  "embeddings:stop": { args: []; result: void };
  /** `needed` when stored vectors came from a different model than the configured one. */
  "embeddings:needsReindex": { args: []; result: { needed: boolean; reason: "model_changed" | null } };
  "embeddings:projections": {
    args: [req: { workspaceId: string }];
    result: { rows: NoteProjectionRow[]; anyStale: boolean; model: string };
  };
  /** Re-embeds the given notes (or the whole workspace, plus task cards). */
  "db:embeddings:reindex": { writes: true; args: [req: { workspaceId: string; noteIds?: string[]; model?: string }]; result: ReindexResult };
  /** `k` defaults to 5; `queryNoteId` is excluded from the results. */
  "db:embeddings:search": {
    args: [req: { workspaceId: string; queryText: string; queryNoteId?: string; k?: number; excludeIds?: string[]; model?: string }];
    result: AdjacentNote[];
  };
  "db:embeddings:recomputeProjections": { writes: true; args: [req: { workspaceId: string; model?: string }]; result: ProjectionResult };
  "embeddings:models:list": { args: []; result: EmbeddingModelManifestEntry[] };
  /** Downloads + warms the model; progress arrives on `embeddings:download-progress`. */
  "embeddings:models:install": { args: [req: { modelId: string }]; result: { ok: true } };
  "embeddings:models:remove": { args: [req: { modelId: string }]; result: { ok: true } };
  "embeddings:models:setDefault": { args: [req: { modelId: string }]; result: { ok: true } };

  // ── Unified runtime ──────────────────────────────────────────────────────
  "runtime:status": { args: []; result: RuntimeStatus };
  "runtime:stop": { args: []; result: { ok: true } };
  "runtime:embeddings:status": { args: []; result: EmbeddingsStatus };
  "runtime:embeddings:ensureStarted": { args: []; result: { ok: true } };
  "runtime:embeddings:models": { args: []; result: { models: RuntimeEmbeddingModel[] } };
  /** Progress arrives on `runtime:download-progress`. */
  "runtime:embeddings:install": { args: [req: { modelId: string }]; result: { ok: true } };
  "runtime:embeddings:remove": { args: [req: { modelId: string }]; result: { ok: true } };
  "runtime:embeddings:setDefault": { args: [req: { modelId: string }]; result: { ok: true } };

}
