import { describe, expect, it, vi } from "vitest";

const dispose = vi.fn(async () => {});
let resolveRun: ((v: { text: string }) => void) | null = null;
vi.mock("@huggingface/transformers", () => ({
  pipeline: vi.fn(async () => {
    const asr = vi.fn(() => new Promise((r) => (resolveRun = r)));
    return Object.assign(asr, { dispose });
  }),
}));
vi.mock("./assets", () => ({ isPackReady: () => true, MOONSHINE_MODEL: "m", sttCacheDir: () => "/tmp/stt" }));

import { transcribe, unloadRecognizer } from "./stt";

describe("speech to text unload", () => {
  it("lets running work finish, refuses new work while closing, then frees the model", async () => {
    const running = transcribe(new Float32Array(16_000));
    await vi.waitFor(() => expect(resolveRun).not.toBeNull());
    const closing = unloadRecognizer();
    await expect(transcribe(new Float32Array(16_000))).rejects.toThrow(/being removed/);
    resolveRun!({ text: " hello " });
    await expect(running).resolves.toBe("hello");
    await closing;
    expect(dispose).toHaveBeenCalledOnce();
  });
});
