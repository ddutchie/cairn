/** The phone's sync round-trip through a bucket, on an in-memory store. */
import { beforeEach, describe, expect, it } from "vitest";
import type { OplogEntry } from "@cairn/shared/sync/engine";
import { MemoryStore } from "@cairn/shared/sync/memory-store";
import { publishOplog, resetStoreCaches } from "@cairn/shared/sync/store-transport";
import { removalMarkerName } from "@cairn/shared/sync/removal-marker";
import { textBytes } from "@cairn/shared/sync/store";
import { planBlobTransfers, readOwnStoreOplog, syncThroughStore, type StoreSyncEngine } from "./store-sync";

function op(device: string, id: string): OplogEntry {
  return { hlc: `0000000003e8:0000:${device}`, origin: device, entity: "notes", entity_id: id, op: "put", payload: { id } };
}

class FakeEngine implements StoreSyncEngine {
  oplog: OplogEntry[] = [];
  pending: OplogEntry[] = [];
  received: OplogEntry[][] = [];
  constructor(readonly deviceId: string) {}
  drainPending() {
    const n = this.pending.length;
    this.oplog.push(...this.pending);
    this.pending = [];
    return n;
  }
  exportOplog() {
    return [...this.oplog];
  }
  applyRemote(entries: OplogEntry[]) {
    this.received.push(entries);
    const known = new Set(this.oplog.map((e) => e.entity_id));
    const applied = entries.filter((e) => !known.has(e.entity_id));
    this.oplog.push(...applied);
    return { conflictCopies: [], applied };
  }
}

const hooks = (over: Partial<{ recoverOwnOplog: boolean; forgotten: boolean }> = {}) => {
  const state = { recoverOwnOplog: over.recoverOwnOplog ?? false, cleared: 0 };
  return {
    state,
    hooks: {
      get recoverOwnOplog() {
        return state.recoverOwnOplog;
      },
      clearRecover: () => {
        state.cleared++;
        state.recoverOwnOplog = false;
      },
      isForgotten: () => over.forgotten ?? false,
    },
  };
};

beforeEach(() => resetStoreCaches());

describe("syncThroughStore", () => {
  it("publishes this phone's changes and applies the desktop's", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "desk", [op("desk", "n1")], "ws1");
    const phone = new FakeEngine("phone");
    phone.pending.push(op("phone", "n2"));

    const out = await syncThroughStore(store, phone, "ws1", hooks().hooks);

    expect(out).toEqual({ removed: false, drained: 1, applied: 1, read: 1, conflictCopies: 0 });
    expect(phone.oplog.map((e) => e.entity_id).sort()).toEqual(["n1", "n2"]);
    expect((await readOwnStoreOplog(store, "phone", "ws1")).map((e) => e.entity_id).sort()).toEqual(["n1", "n2"]);
  });

  it("reads only its own workspace's files", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "desk", [op("desk", "other")], "ws2");
    const phone = new FakeEngine("phone");
    const out = await syncThroughStore(store, phone, "ws1", hooks().hooks);
    expect(out).toMatchObject({ removed: false, read: 0 });
    expect(phone.oplog).toEqual([]);
  });

  it("stops without publishing when the workspace was removed from the bucket", async () => {
    const store = new MemoryStore();
    await store.put(removalMarkerName("ws1"), textBytes("{}"));
    const phone = new FakeEngine("phone");
    phone.pending.push(op("phone", "n2"));
    expect(await syncThroughStore(store, phone, "ws1", hooks().hooks)).toEqual({ removed: true });
    expect([...store.files.keys()]).toEqual([removalMarkerName("ws1")]);
    expect(phone.pending).toHaveLength(1);
  });

  it("after a reset, reads its published oplog back in before replacing it", async () => {
    const store = new MemoryStore();
    await publishOplog(store, "phone", [op("phone", "kept")], "ws1");
    const fresh = new FakeEngine("phone");
    const h = hooks({ recoverOwnOplog: true });
    await syncThroughStore(store, fresh, "ws1", h.hooks);
    expect(h.state.cleared).toBe(1);
    expect((await readOwnStoreOplog(store, "phone", "ws1")).map((e) => e.entity_id)).toEqual(["kept"]);
  });

  it("never writes a workspace that was removed from this phone mid-sync", async () => {
    const store = new MemoryStore();
    await expect(syncThroughStore(store, new FakeEngine("phone"), "ws1", hooks({ forgotten: true }).hooks)).rejects.toThrow(
      /removed from this phone/,
    );
    expect(store.files.size).toBe(0);
  });
});

describe("planBlobTransfers", () => {
  it("downloads what notes use and the bucket has, and uploads what only the phone has", () => {
    const plan = planBlobTransfers(new Set(["a.png", "b.png", "gone.png"]), new Set(["b.png", "c.jpg", "old.jpg"]), new Set(["a.png", "b.png", "c.jpg"]), 10);
    expect(plan).toEqual({ download: ["a.png"], upload: ["c.jpg"] });
  });

  it("caps downloads per sync", () => {
    const names = new Set(["1.png", "2.png", "3.png"]);
    expect(planBlobTransfers(names, new Set(), names, 2).download).toEqual(["1.png", "2.png"]);
  });
});
