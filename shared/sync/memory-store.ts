/**
 * MemoryStore — a SyncStore held in memory. Behaves like a remote store
 * (`cheapReads` false, an etag that changes on every write) and counts calls,
 * so tests can check what a sync tick costs against a metered backend.
 */

import type { StoreEntry, SyncStore } from "./store";

export class MemoryStore implements SyncStore {
  readonly kind = "s3" as const;
  readonly cheapReads = false;
  readonly files = new Map<string, { bytes: Uint8Array; etag: string }>();
  readonly calls = { list: 0, get: 0, put: 0, remove: 0 };
  private version = 0;

  constructor(readonly id: string = `memory-${Math.random().toString(36).slice(2)}`) {}

  async list(dir = ""): Promise<StoreEntry[]> {
    this.calls.list++;
    const prefix = dir ? `${dir}/` : "";
    const out: StoreEntry[] = [];
    for (const [name, f] of this.files) {
      if (!name.startsWith(prefix)) continue;
      if (name.slice(prefix.length).includes("/")) continue;
      out.push({ name, etag: f.etag, size: f.bytes.byteLength });
    }
    return out;
  }

  async get(name: string): Promise<Uint8Array | null> {
    this.calls.get++;
    return this.files.get(name)?.bytes ?? null;
  }

  async put(name: string, bytes: Uint8Array): Promise<void> {
    this.calls.put++;
    this.files.set(name, { bytes: new Uint8Array(bytes), etag: `v${++this.version}` });
  }

  async remove(name: string): Promise<boolean> {
    this.calls.remove++;
    return this.files.delete(name);
  }

  async removeDir(dir: string): Promise<void> {
    for (const name of [...this.files.keys()]) if (name.startsWith(`${dir}/`)) this.files.delete(name);
  }
}
