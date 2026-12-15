import { describe, expect, it, vi } from "vitest";

// The models run in the voice worker; stand in for it.
let releaseDispose: (() => void) | null = null;
const dispose = vi.fn(() => new Promise<void>((r) => (releaseDispose = r)));
let resolveRun: ((v: { text: string }) => void) | null = null;
// Like the worker: transcribing loads the model, and unloading one that isn't loaded is instant.
let loaded = false;
vi.mock("./worker-client", () => ({
  workerRunning: () => true,
  callWorker: vi.fn((call: { op: string }) => {
    if (call.op === "transcribe") {
      loaded = true;
      return new Promise((r) => (resolveRun = r));
    }
    if (call.op === "unloadListening" && loaded) {
      loaded = false;
      return dispose();
    }
    return Promise.resolve({ ok: true });
  }),
}));
vi.mock("./assets", () => ({ isPackReady: () => true }));

import { transcribe, unloadRecognizer } from "./stt";

describe("speech to text unload", () => {
  it("lets running work finish, refuses new work while closing, then frees the model", async () => {
    const running = transcribe(new Float32Array(16_000));
    await vi.waitFor(() => expect(resolveRun).not.toBeNull());
    const closing = unloadRecognizer();
    await expect(transcribe(new Float32Array(16_000))).rejects.toThrow(/being removed/);
    resolveRun!({ text: "hello" });
    await expect(running).resolves.toBe("hello");
    await vi.waitFor(() => expect(releaseDispose).not.toBeNull());
    releaseDispose!();
    await closing;
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("runs overlapping removals one after another and refuses work until both finish", async () => {
    const order: string[] = [];
    releaseDispose = null;
    resolveRun = null;
    // Load the model so the first removal has something to free.
    const running = transcribe(new Float32Array(16_000));
    await vi.waitFor(() => expect(resolveRun).not.toBeNull());
    resolveRun!({ text: "hi" });
    await running;

    const first = unloadRecognizer(() => {
      order.push("delete 1");
    });
    const second = unloadRecognizer(() => {
      order.push("delete 2");
    });
    await vi.waitFor(() => expect(releaseDispose).not.toBeNull());
    // The first release is still running: nothing is deleted and no work starts.
    expect(order).toEqual([]);
    await expect(transcribe(new Float32Array(16_000))).rejects.toThrow(/being removed/);
    releaseDispose!();
    await first;
    // The second removal is still finishing, so work stays refused until it does.
    await second;
    expect(order).toEqual(["delete 1", "delete 2"]);
    resolveRun = null;
    const after = transcribe(new Float32Array(16_000));
    await vi.waitFor(() => expect(resolveRun).not.toBeNull());
    resolveRun!({ text: "back" });
    await expect(after).resolves.toBe("back");
  });
});
