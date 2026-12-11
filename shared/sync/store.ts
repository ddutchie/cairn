/**
 * SyncStore — the five things the sync protocol needs from storage.
 *
 * The sync protocol never needs locks, appends or conditional writes: every
 * oplog file has exactly one writer (the device named in it), removal markers
 * are whole-file writes, and attachment blobs are content-addressed and
 * write-once. So any storage that can list, read, write and delete named files
 * can carry Cairn sync: a plain synced folder (FolderStore), a Dropbox app
 * folder, an S3-compatible bucket.
 *
 * Names are relative paths with "/" separators, at most one level deep:
 *   oplog-<deviceId>-<workspaceId>.ndjson
 *   removed-<workspaceId>.json
 *   blobs-<workspaceId>/<sha256>.<ext>
 *
 * This module is platform-free (no Node or React Native imports), so desktop
 * and phone can share it and every store built on plain `fetch`.
 */

/** One file a store holds. `name` is the full relative path, as passed to `get`. */
export interface StoreEntry {
  name: string;
  /**
   * A version tag that changes whenever the file's bytes change (Dropbox rev,
   * S3 ETag, mtime+size for a folder). Lets readers skip unchanged files.
   */
  etag: string;
  size?: number;
}

export interface SyncStore {
  readonly kind: "folder" | "dropbox" | "s3";
  /**
   * A stable label for this store's location (the folder path, the Dropbox
   * account, the bucket). Two stores with the same id hold the same files,
   * which is what the transport's caches key on.
   */
  readonly id: string;
  /**
   * Reads are cheap and local (a folder on disk). The transport then reads
   * files afresh on every tick instead of trusting its caches, which keeps a
   * cloud-synced folder exactly as it behaved before stores existed.
   */
  readonly cheapReads: boolean;
  /**
   * Files directly inside `dir` ("" for the top level), named by full relative
   * path. A missing directory lists nothing. Directories themselves may be
   * listed too (as names with no etag); readers match names by pattern, so
   * they are ignored.
   */
  list(dir?: string): Promise<StoreEntry[]>;
  /** A file's bytes, or null when it doesn't exist. Other failures throw. */
  get(name: string): Promise<Uint8Array | null>;
  /** Create or replace a file. Readers must never see a half-written file. */
  put(name: string, bytes: Uint8Array): Promise<void>;
  /** Delete a file. True if it existed; a missing file is not an error. */
  remove(name: string): Promise<boolean>;
  /** Delete a directory and everything in it. A missing directory is not an error. */
  removeDir(dir: string): Promise<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function textBytes(text: string): Uint8Array {
  return encoder.encode(text);
}

export function bytesText(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** Join a directory and a file name the way stores name files. */
export function storePath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** The last segment of a store name (`blobs-x/abc.png` → `abc.png`). */
export function storeBaseName(name: string): string {
  const slash = name.lastIndexOf("/");
  return slash < 0 ? name : name.slice(slash + 1);
}
