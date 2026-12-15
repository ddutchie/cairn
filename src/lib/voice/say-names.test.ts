import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  state: { people: [] as { name: string; sayAs?: string }[], peopleLoaded: false, loadPeople: async () => {} },
}));
vi.mock("@/store", () => ({ useCairnStore: { getState: () => store.state } }));

import { sayNames, sayNamesReady } from "./say-names";

describe("sayNamesReady", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for a People load that takes longer than a second", async () => {
    let finish = () => {};
    store.state.peopleLoaded = false;
    store.state.loadPeople = () =>
      new Promise<void>((resolve) => {
        finish = () => {
          store.state.people = [{ name: "Siobhan", sayAs: "shi-vawn" }];
          store.state.peopleLoaded = true;
          resolve();
        };
      });
    let ready = false;
    void sayNamesReady().then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(5000);
    expect(ready).toBe(false);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
    expect(sayNames("Ask Siobhan.")).toBe("Ask shi vawn.");
  });

  it("is ready at once when People are already loaded", async () => {
    store.state.peopleLoaded = true;
    await expect(sayNamesReady()).resolves.toBeUndefined();
  });
});
