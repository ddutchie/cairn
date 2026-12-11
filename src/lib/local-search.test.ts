/**
 * Turning local search on in one step: save, download only when missing, then
 * index the workspace, reporting each phase.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: string[] = [];
let installed = false;
let progressCb: ((ev: { modelId: string; progress?: number }) => void) | null = null;

vi.mock("@/lib/ipc/runtime", () => ({
  embeddingsClient: {
    getSettings: vi.fn(async () => ({ enabled: false, modelId: "m" })),
    saveSettings: vi.fn(async (c: { enabled?: boolean }) => { calls.push(`save:${c.enabled}`); }),
    reindex: vi.fn(async (ws: string) => { calls.push(`reindex:${ws}`); return { indexed: 3, skipped: 0, total: 3 }; }),
  },
  runtimeClient: {
    embeddings: {
      ensureStarted: vi.fn(async () => { calls.push("start"); }),
      models: vi.fn(async () => ({ models: [{ id: "m", sizeBytes: 34_000_000, status: installed ? "installed" : "not_downloaded" }] })),
      install: vi.fn(async () => { calls.push("install"); progressCb?.({ modelId: "m", progress: 50 }); }),
      onProgress: vi.fn((cb) => { progressCb = cb; return () => { progressCb = null; }; }),
    },
  },
}));

import { turnOnLocalSearch, turnOffLocalSearch } from "./local-search";

beforeEach(() => {
  calls.length = 0;
  installed = false;
});

describe("turnOnLocalSearch", () => {
  it("saves, downloads the missing model, then indexes the workspace", async () => {
    const phases: string[] = [];
    await turnOnLocalSearch("ws", "m", (p) => phases.push(p.kind === "downloading" ? `downloading ${p.percent}` : p.kind));
    expect(calls).toEqual(["save:true", "start", "install", "reindex:ws"]);
    expect(phases).toEqual(["downloading 0", "downloading 50", "indexing", "ready"]);
  });

  it("skips the download when the model is already installed", async () => {
    installed = true;
    await turnOnLocalSearch("ws", "m", () => {});
    expect(calls).toEqual(["save:true", "start", "reindex:ws"]);
  });

  it("reports a failure instead of throwing", async () => {
    const { runtimeClient } = await import("@/lib/ipc/runtime");
    vi.mocked(runtimeClient.embeddings.install).mockRejectedValueOnce(new Error("offline"));
    const phases: unknown[] = [];
    await turnOnLocalSearch("ws", "m", (p) => phases.push(p));
    expect(phases.at(-1)).toEqual({ kind: "error", message: "offline" });
    expect(calls).not.toContain("reindex:ws");
  });
});

describe("turnOffLocalSearch", () => {
  it("only saves the switch", async () => {
    await turnOffLocalSearch("m");
    expect(calls).toEqual(["save:false"]);
  });
});
