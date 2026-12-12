/**
 * Desktop sync (synced-folder oplog) payloads shared by the main-process sync
 * handlers (`electron/sync/`), the typed IPC contract and the renderer.
 * Engine row shapes (activity, restorable notes, peer protocols) live with
 * the engine in `shared/sync/engine.ts`.
 */

export type { PeerProtocol, RestorableRow, SyncActivityRow } from "../sync/engine";

export interface DesktopSyncResult {
  drained: number;
  /** Rows seeded by first-run backfill. */
  seeded: number;
  /** Ops that actually changed our DB (0 when converged). */
  peerOpsApplied: number;
  /** Ops read from the peer snapshot (steady-state size). */
  peerOpsRead: number;
  conflictCopies: number;
  connected: boolean;
  /** Image/attachment channel counters for this tick (absent when disconnected). */
  attachments?: {
    registered: number;
    published: number;
    fetched: number;
    /** Manifest rows whose bytes aren't available yet — retried next tick. */
    pending: number;
    collisions: number;
  };
}

/** Coarse sync lifecycle state, mirroring mobile's controller model. */
export type SyncState = "disabled" | "idle" | "syncing" | "offline";

/** A snapshot the renderer renders as a status glyph + popover. */
export interface SyncStatus {
  state: SyncState;
  /** Local writes staged but not yet published (sync_pending rows). */
  pending: number;
  /** Unresolved conflict copies awaiting the user's decision. */
  conflicts: number;
  /** ISO timestamp of the last successful full sync (null if never). */
  lastSyncAt: string | null;
  /** Whether a sync folder is connected. */
  connected: boolean;
}

/** What's staged in sync_pending (diagnostic for a stuck pending count). */
export interface SyncPendingBreakdown {
  total: number;
  groups: Array<{ entity: string; op: string; count: number }>;
  sampleIds: Record<string, string[]>;
}

/**
 * A conflict-copy note: the losing side of a 3-way body conflict, kept as a
 * cloned row (id `<originalId>_conflict_<deviceId>_<suffix>`) so nothing is
 * lost. Mirrors mobile's ConflictCopy shape so both platforms share the UI
 * model. `original` is the current live note this conflicts with (null if it
 * was since deleted).
 */
export interface ConflictCopy {
  id: string;
  /** Clean title with the " (conflicted copy — …)" suffix stripped. */
  title: string;
  content: string | null;
  projectId: string;
  folder: string;
  updatedAt: string;
  deviceId: string | null;
  originalId: string | null;
  original: { id: string; title: string; content: string | null; updatedAt: string } | null;
  /** The common-ancestor body (sync_row_base) for a true 3-way merge, if known. */
  baseBody: string | null;
}

export type ConflictResolution = "keepCopy" | "keepOriginal" | "keepMerged";

/** Sync services a workspace can use instead of a folder. */
export type SyncServiceName = "dropbox" | "s3";

/** `sync:dropboxStatus`: this computer's Dropbox sign-in and whether the open workspace uses it. */
export interface DropboxSyncStatus {
  /** This build has a Dropbox app key. False until the app is registered with Dropbox. */
  available: boolean;
  signedIn: boolean;
  email: string | null;
  displayName: string | null;
  /** The open workspace syncs through Dropbox. */
  connected: boolean;
}

/** `sync:dropboxSignIn`: how the browser sign-in ended. */
export type DropboxSignInResult =
  | { status: "signed-in"; email: string; displayName: string }
  | { status: "cancelled" }
  | { status: "error"; error: string };

/** S3-compatible services the settings form knows how to fill in. */
export type S3ProviderId = "r2" | "b2" | "supabase" | "aws" | "minio" | "other";

/** `sync:s3Status`: this computer's saved bucket (never the secret key) and whether the open workspace uses it. */
export interface S3SyncStatus {
  /** This computer can keep the keys in its system keychain. */
  available: boolean;
  saved: boolean;
  provider: S3ProviderId | null;
  endpoint: string | null;
  region: string | null;
  bucket: string | null;
  prefix: string | null;
  /** The access key ID's last four characters, to tell keys apart. */
  accessKeyHint: string | null;
  /** The open workspace syncs through this bucket. */
  connected: boolean;
}

/** `sync:s3Save`: a bucket and its keys. Tested before anything is kept. */
export interface S3SaveRequest {
  provider: S3ProviderId;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export type S3SaveResult = { status: "saved" } | { status: "error"; error: string };

/** A project the open workspace has, here or on the other devices it syncs with. */
export interface SyncScopeProject {
  id: string;
  name: string;
  /** True when this computer holds the project now. */
  onThisComputer: boolean;
}

/** Which projects this computer syncs, and the projects there are to choose from. */
export interface SyncProjectScopeInfo {
  /** Chosen project ids, or null for the whole workspace. */
  scope: string[] | null;
  projects: SyncScopeProject[];
}

/** The result of choosing which projects this computer syncs. */
export type SyncProjectScopeChange =
  | { ok: true; removedProjects: number }
  | { ok: false; message: string };

/** `sync:joinWorkspace`: where the workspace is published, and the empty local folder to put it in. */
export type JoinWorkspaceRequest = (
  | { syncFolder: string; service?: undefined }
  | { service: SyncServiceName; syncFolder?: undefined }
) & { workspaceId: string; workspacePath: string };

/** `sync:listFolderWorkspaces`: a workspace another device publishes in the sync folder. */
export interface SyncFolderWorkspace {
  workspaceId: string;
  /** From the workspace's oplog; null until a file that names it has synced. */
  name: string | null;
  /** The workspace open on this computer already syncs as this one. */
  current: boolean;
}
