import { describe, it, expect, afterEach, beforeEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import type { OplogEntry } from "./engine";
import { FolderStore } from "./folder-store";
import { MemoryStore } from "./memory-store";
import { bytesText, textBytes } from "./store";
import {
  clearRemovalMarker,
  getBlob,
  hasRemovalMarker,
  listBlobNames,
  listStoreWorkspaces,
  publishOplog,
  putBlob,
  readPeerOplogs,
  removeWorkspaceFromStore,
  resetStoreCaches,
} from "./store-transport";
import { readPeerOplogs as readFolderPeers, writeOplogFile } from "./transport";

const dirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-store-"));
  dirs.push(d);
  return d;
}
beforeEach(() => resetStoreCaches());
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function put(id: string, extra: Record<string, unknown> = {}): OplogEntry {
  return {
    hlc: "0000000003e8:0000:dev_a",
    origin: "dev_a",
    entity: "notes",
    entity_id: id,
    op: "put",
    payload: { id, title: id, ...extra },
  };
}

describe("FolderStore keeps the folder layout", () => {
  it("writes oplogs the folder transport can read, and reads the ones it writes", async () => {
    const dir = tmpDir();
    const store = new FolderStore(dir);
    await publishOplog(store, "pc", [put("fromStore")], "ws1");
    writeOplogFile(dir, "mac", [put("fromFolder")], "ws1");

    expect(fs.readdirSync(dir).sort()).toEqual(["oplog-mac-ws1.ndjson", "oplog-pc-ws1.ndjson"]);
    expect(readFolderPeers(dir, "mac", "ws1").map((e) => e.entity_id)).toEqual(["fromStore"]);
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["fromFolder"]);
  });

  it("skips a byte-identical rewrite and rewrites changed bytes in place", async () => {
    const store = new FolderStore(tmpDir());
    expect(await publishOplog(store, "pc", [put("a")], "ws1")).toBe(true);
    expect(await publishOplog(store, "pc", [put("a")], "ws1")).toBe(false);
    expect(await publishOplog(store, "pc", [put("a"), put("b")], "ws1")).toBe(true);
    const text = bytesText((await store.get("oplog-pc-ws1.ndjson"))!);
    expect(text.trim().split("\n")).toHaveLength(2);
  });

  it("reads a folder afresh every time, even when a file changes behind its back", async () => {
    const dir = tmpDir();
    const store = new FolderStore(dir);
    writeOplogFile(dir, "mac", [put("one")], "ws1");
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["one"]);
    writeOplogFile(dir, "mac", [put("one"), put("two")], "ws1");
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["one", "two"]);
  });

  it("keeps blobs in a per-workspace subfolder and leaves no temp files behind", async () => {
    const dir = tmpDir();
    const store = new FolderStore(dir);
    const hash = "a".repeat(64);
    await putBlob(store, "ws1", `${hash}.png`, textBytes("png"));
    expect(fs.readdirSync(path.join(dir, "blobs-ws1"))).toEqual([`${hash}.png`]);
    expect([...(await listBlobNames(store, "ws1"))]).toEqual([`${hash}.png`]);
    expect(bytesText((await getBlob(store, "ws1", `${hash}.png`))!)).toBe("png");
    expect(await listBlobNames(store, "nope")).toEqual(new Set());
  });

  it("rejects names that would leave the folder", async () => {
    const store = new FolderStore(tmpDir());
    await expect(store.get("../escape")).rejects.toThrow(/Unsafe sync file name/);
    await expect(store.put("a/b/c", textBytes("x"))).rejects.toThrow(/Unsafe sync file name/);
    await expect(store.list("..")).rejects.toThrow(/Unsafe sync file name/);
  });

  it("removes a workspace: marker first, own oplog and blobs gone, peers' oplogs kept", async () => {
    const dir = tmpDir();
    const store = new FolderStore(dir);
    await publishOplog(store, "pc", [put("a")], "ws1");
    await publishOplog(store, "mac", [put("b")], "ws1");
    await putBlob(store, "ws1", `${"b".repeat(64)}.png`, textBytes("png"));

    expect(await removeWorkspaceFromStore(store, "pc", "ws1")).toBe(1);
    expect(fs.readdirSync(dir).sort()).toEqual(["oplog-mac-ws1.ndjson", "removed-ws1.json"]);
    expect(await hasRemovalMarker(store, "ws1")).toBe(true);
    expect(await clearRemovalMarker(store, "ws1")).toBe(true);
    expect(await clearRemovalMarker(store, "ws1")).toBe(false);
    expect(await hasRemovalMarker(store, "ws1")).toBe(false);
  });
});

describe("store transport on a remote-style store", () => {
  it("costs one list and no downloads or uploads on a quiet tick", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "mac", [put("peer")], "ws1");
    await publishOplog(store, "pc", [put("mine")], "ws1");
    await readPeerOplogs(store, "pc", "ws1");

    store.calls.list = store.calls.get = store.calls.put = 0;
    expect(await publishOplog(store, "pc", [put("mine")], "ws1")).toBe(false);
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["peer"]);
    expect(store.calls).toMatchObject({ list: 1, get: 0, put: 0 });
  });

  it("downloads a peer file again once its etag changes", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "mac", [put("one")], "ws1");
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["one"]);
    await publishOplog(store, "mac", [put("one"), put("two")], "ws1");
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["one", "two"]);
  });

  it("compares with what the store holds before the first upload after a restart", async () => {
    const store = new MemoryStore("same-bucket");
    await publishOplog(store, "pc", [put("a")], "ws1");
    resetStoreCaches();
    store.calls.put = 0;
    expect(await publishOplog(store, "pc", [put("a")], "ws1")).toBe(false);
    expect(store.calls.put).toBe(0);
  });

  it("asks a remote store to delete the removal marker only when the last listing showed one", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "pc", [put("a")], "ws1");
    await readPeerOplogs(store, "pc", "ws1");
    store.calls.remove = 0;
    expect(await clearRemovalMarker(store, "ws1")).toBe(false);
    expect(store.calls.remove).toBe(0);

    await removeWorkspaceFromStore(store, "phone", "ws1"); // a phone marks it removed
    await readPeerOplogs(store, "pc", "ws1");
    expect(await clearRemovalMarker(store, "ws1")).toBe(true);
    expect(await hasRemovalMarker(store, "ws1")).toBe(false);
  });

  it("clears a marker this device wrote on its very next publish", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "pc", [put("a")], "ws1");
    await readPeerOplogs(store, "pc", "ws1");
    await removeWorkspaceFromStore(store, "pc", "ws1");
    expect(await clearRemovalMarker(store, "ws1")).toBe(true);
  });

  it("uploads its own file again after it was deleted from the store", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "pc", [put("a")], "ws1");
    store.files.delete("oplog-pc-ws1.ndjson");
    await readPeerOplogs(store, "pc", "ws1");
    expect(await publishOplog(store, "pc", [put("a")], "ws1")).toBe(true);
    expect(store.files.has("oplog-pc-ws1.ndjson")).toBe(true);
  });

  it("reads only the asked workspace and skips its own file", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "pc", [put("pcRow")], "wsWork");
    await publishOplog(store, "phone", [put("phoneRow")], "wsWork");
    await publishOplog(store, "mac", [put("macRow")], "wsHome");
    expect((await readPeerOplogs(store, "pc", "wsWork")).map((e) => e.entity_id)).toEqual(["phoneRow"]);
  });

  it("skips corrupt lines instead of failing the read", async () => {
    const store = new MemoryStore();
    await store.put("oplog-mac-ws1.ndjson", textBytes(`${JSON.stringify(put("ok"))}\n{"half":`));
    expect((await readPeerOplogs(store, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["ok"]);
  });

  it("lists workspaces with their names, leaving out removed ones and its own", async () => {
    const store = new MemoryStore();
    const ws = (id: string, name: string): OplogEntry => ({
      ...put(id),
      entity: "workspaces",
      entity_id: id,
      payload: { id, name },
    });
    await publishOplog(store, "mac", [ws("wsA", "Alpha")], "wsA");
    await publishOplog(store, "mac", [ws("wsB", "Beta")], "wsB");
    await publishOplog(store, "pc", [ws("wsC", "Mine")], "wsC");
    await removeWorkspaceFromStore(store, "mac", "wsB");
    expect(await listStoreWorkspaces(store, "pc")).toEqual([{ workspaceId: "wsA", name: "Alpha" }]);
  });
});
