import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ resolvers: [] as Array<(rows: unknown[]) => void> }));
vi.mock("@/lib/ipc/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/ipc/client")>()),
  hasElectron: () => true,
}));
vi.mock("@/lib/ipc/people", async (orig) => {
  const real = await orig<typeof import("@/lib/ipc/people")>();
  return {
    peopleClient: {
      ...real.peopleClient,
      summaries: (f: { statuses?: string[] }) =>
        f.statuses ? Promise.resolve([]) : new Promise((resolve) => calls.resolvers.push(resolve)),
      teams: () => Promise.resolve([]),
      memberships: () => Promise.resolve([]),
    },
  };
});

import { useCairnStore } from "@/store";

describe("loadPeople", () => {
  afterEach(() => {
    calls.resolvers = [];
  });

  it("settles a load replaced by a newer one only once the newer one has filled the store", async () => {
    useCairnStore.setState({ activeWorkspaceId: "ws", people: [], peopleLoaded: false });
    const { loadPeople } = useCairnStore.getState();
    let firstDone = false;
    void loadPeople().then(() => (firstDone = true));
    const second = loadPeople();
    // The first answer arrives first; it is stale, so it must not end the wait.
    calls.resolvers[0]!([{ id: "old" }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(firstDone).toBe(false);
    expect(useCairnStore.getState().peopleLoaded).toBe(false);
    calls.resolvers[1]!([{ id: "p1", name: "Siobhan", sayAs: "shi-vawn" }]);
    await second;
    await new Promise((r) => setTimeout(r, 0));
    expect(firstDone).toBe(true);
    expect(useCairnStore.getState().peopleLoaded).toBe(true);
    expect(useCairnStore.getState().people.map((p) => p.id)).toEqual(["p1"]);
  });
});
