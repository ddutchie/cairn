import { describe, expect, it } from "vitest";
import { mergeFoundSources, mergeSwitcherSources } from "./switcher-sources";

const a = { workspaceId: "ws-a", name: "Alpha" };
const b = { workspaceId: "ws-b", name: "Beta" };

describe("mergeSwitcherSources", () => {
  it("lists the active workspace even when the folder scan found nothing", () => {
    // Regression: an empty list left the native switcher menu unopenable.
    expect(mergeSwitcherSources([], b)).toEqual([b]);
  });

  it("merges scanned, active and extra sources, sorted by name", () => {
    const demo = { workspaceId: "dev-demo-workspace", name: "Demo" };
    expect(mergeSwitcherSources([b], a, [demo])).toEqual([a, b, demo]);
  });

  it("prefers the scanned entry over the injected active stub", () => {
    expect(mergeSwitcherSources([a], { workspaceId: "ws-a", name: null })).toEqual([a]);
  });

  it("falls back to the id for unnamed sources and returns [] with nothing active", () => {
    expect(mergeSwitcherSources([], null)).toEqual([]);
    const unnamed = { workspaceId: "aaa", name: null };
    expect(mergeSwitcherSources([b], unnamed)).toEqual([unnamed, b]);
  });
});

describe("mergeFoundSources", () => {
  it("keeps a workspace in both places on iCloud and marks bucket-only ones", () => {
    expect(
      mergeFoundSources(
        [{ workspaceId: "a", name: "Home" }],
        [
          {
            via: "s3",
            sources: [
              { workspaceId: "a", name: "Home (bucket)" },
              { workspaceId: "b", name: "Work" },
            ],
          },
        ],
      ),
    ).toEqual([
      { workspaceId: "a", name: "Home", via: "icloud" },
      { workspaceId: "b", name: "Work", via: "s3" },
    ]);
  });

  it("marks Dropbox-only workspaces, and keeps the store a workspace already syncs through", () => {
    const stores = [
      { via: "s3" as const, sources: [{ workspaceId: "both", name: "Both" }] },
      {
        via: "dropbox" as const,
        sources: [
          { workspaceId: "both", name: "Both" },
          { workspaceId: "d", name: "Dropbox only" },
        ],
      },
    ];
    expect(mergeFoundSources([], stores)).toEqual([
      { workspaceId: "both", name: "Both", via: "s3" },
      { workspaceId: "d", name: "Dropbox only", via: "dropbox" },
    ]);
    expect(mergeFoundSources([], stores, (ws) => (ws === "both" ? "dropbox" : "icloud"))[0]).toEqual({
      workspaceId: "both",
      name: "Both",
      via: "dropbox",
    });
  });
});
