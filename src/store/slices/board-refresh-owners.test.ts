/* eslint-disable @typescript-eslint/no-explicit-any */
/** refreshCardOwners must not overwrite a card edited while its list call is pending. */
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ release: null as null | ((rows: unknown[]) => void) }));
vi.mock("../ipc", () => ({ ipc: () => {}, ipcResult: () => {}, isElectron: () => true }));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true, reportIpcError: () => {} }));
vi.mock("@/lib/ipc/board", () => ({ cardsClient: { list: () => new Promise((r) => { h.release = r; }) } }));

const { createBoardSlice } = await import("./board");

const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, version: 1, ...extra });
const row = (id: string, assignee: string, version = 2) => ({ id, assignee, ownerPersonId: null, version });

function setup(cards: any[]) {
  let state: any = { persist: () => {}, cards };
  const set = (u: any) => { state = { ...state, ...(typeof u === "function" ? u(state) : u) }; };
  const slice = createBoardSlice(set, () => state, {} as any);
  state = { ...state, ...slice, cards };
  return { get: () => state, edit: (fn: (c: any[]) => any[]) => set((s: any) => ({ cards: fn(s.cards) })) };
}

describe("refreshCardOwners", () => {
  it("applies a renamed assignee", async () => {
    const s = setup([card("c1", { assignee: "Ana" })]);
    const p = s.get().refreshCardOwners();
    h.release!([row("c1", "Ana Ruiz")]);
    await p;
    expect(s.get().cards[0]).toMatchObject({ assignee: "Ana Ruiz", version: 2 });
  });

  it("keeps an edit made meanwhile, even one that is undone back to the old value", async () => {
    const s = setup([card("c1", { assignee: "Alice" }), card("c2", { assignee: "Ana" })]);
    const p = s.get().refreshCardOwners();
    s.edit((cs) => cs.map((c) => (c.id === "c1" ? { ...c, assignee: "Bob" } : c)));
    s.edit((cs) => cs.map((c) => (c.id === "c1" ? { ...c, assignee: "Alice" } : c)));
    h.release!([row("c1", "Alice Renamed"), row("c2", "Ana Ruiz")]);
    await p;
    expect(s.get().cards.map((c: any) => c.assignee)).toEqual(["Alice", "Ana Ruiz"]);
  });
});
