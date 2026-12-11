/**
 * FolderStore — a SyncStore on a folder the operating system syncs (iCloud
 * Drive, a Dropbox or OneDrive folder, Syncthing). Node only (desktop).
 *
 * Writes keep the cloud-provider workarounds the folder transport has always
 * used (see ./transport.ts and electron/sync/attachments.ts):
 *   - a top-level file that already exists (an oplog) is overwritten IN PLACE,
 *     because iCloud on Windows mints numbered copies when a file is renamed
 *     over one it tracks;
 *   - a new top-level file is staged in the OS temp folder, outside the synced
 *     folder, then renamed in, so the provider never uploads the temp file;
 *   - a file in a subfolder (an attachment blob) is staged next to its target
 *     under a dot name, so the rename is atomic and a half-written blob is
 *     never uploaded (blobs are write-once, so a partial one would stay stuck).
 */

import fs from "fs";
import os from "os";
import path from "path";
import type { StoreEntry, SyncStore } from "./store";

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === "ENOENT";
}

/** Reject names that could leave the folder. Store names are at most `dir/file`. */
function assertSafeName(name: string): void {
  const parts = name.split("/");
  if (
    parts.length > 2 ||
    parts.some((p) => !p || p === "." || p === ".." || p.includes("\\") || p.includes("\0"))
  ) {
    throw new Error(`Unsafe sync file name: ${JSON.stringify(name)}`);
  }
}

export class FolderStore implements SyncStore {
  readonly kind = "folder" as const;
  readonly cheapReads = true;
  readonly id: string;

  constructor(readonly root: string) {
    this.id = path.resolve(root);
  }

  private resolve(name: string): string {
    assertSafeName(name);
    return path.join(this.root, ...name.split("/"));
  }

  async list(dir = ""): Promise<StoreEntry[]> {
    if (dir) assertSafeName(dir);
    const abs = dir ? this.resolve(dir) : this.root;
    let names: string[];
    try {
      names = await fs.promises.readdir(abs);
    } catch (err) {
      if (isMissing(err)) return [];
      throw err;
    }
    // Folder reads are cheap and never cached (cheapReads), so no stat per file.
    return names.map((n) => ({ name: dir ? `${dir}/${n}` : n, etag: "" }));
  }

  async get(name: string): Promise<Uint8Array | null> {
    try {
      return await fs.promises.readFile(this.resolve(name));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  async put(name: string, bytes: Uint8Array): Promise<void> {
    const target = this.resolve(name);
    const dir = path.dirname(target);
    await fs.promises.mkdir(dir, { recursive: true });

    if (name.includes("/")) {
      const tmp = path.join(dir, `.cairn-att-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
      await fs.promises.writeFile(tmp, bytes);
      try {
        await fs.promises.rename(tmp, target);
      } catch (err) {
        try { await fs.promises.unlink(tmp); } catch { /* best effort */ }
        throw err;
      }
      return;
    }

    let exists = true;
    try {
      await fs.promises.access(target);
    } catch {
      exists = false;
    }
    if (exists) {
      await fs.promises.writeFile(target, bytes);
      return;
    }
    const tmp = path.join(os.tmpdir(), `${name}.${process.pid}.${Date.now()}.tmp`);
    await fs.promises.writeFile(tmp, bytes);
    try {
      await fs.promises.rename(tmp, target);
    } catch {
      // Cross-volume rename or the provider refused it: write in place, then tidy up.
      await fs.promises.writeFile(target, bytes);
      try { await fs.promises.unlink(tmp); } catch { /* best effort */ }
    }
  }

  async remove(name: string): Promise<boolean> {
    try {
      await fs.promises.unlink(this.resolve(name));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }

  async removeDir(dir: string): Promise<void> {
    await fs.promises.rm(this.resolve(dir), { recursive: true, force: true });
  }
}
