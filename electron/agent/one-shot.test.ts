import { beforeEach, describe, expect, it, vi } from "vitest";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";

const { recordMock, streamOptionsMock, state } = vi.hoisted(() => ({ recordMock: vi.fn(), streamOptionsMock: vi.fn(), state: { faux: undefined as unknown } }));

vi.mock("../lib/usage-recorder", () => ({ recordLlmUsage: recordMock }));
vi.mock("./provider", async (orig) => {
  const real = await orig<typeof import("./provider")>();
  return {
    ...real,
    createRouteStream: () => {
      const faux = state.faux as ReturnType<typeof fauxProvider>;
      const models = createModels();
      models.setProvider(faux.provider);
      return { model: faux.getModel(), streamFn: (m: never, c: never, o: never) => { streamOptionsMock(o); return models.streamSimple(m, c, o); } };
    },
  };
});

import { runOneShot } from "./one-shot";

const opts = { systemPrompt: "sys", userPrompt: "user", config: { baseUrl: "http://127.0.0.1:9", model: "m", apiKey: "" }, source: "prd" };
const faux = () => state.faux as ReturnType<typeof fauxProvider>;

describe("runOneShot", () => {
  beforeEach(() => { recordMock.mockReset(); streamOptionsMock.mockReset(); state.faux = fauxProvider(); });

  it("returns the text and records usage under the caller's source", async () => {
    faux().setResponses([fauxAssistantMessage("Hello world")]);
    await expect(runOneShot({ ...opts, projectId: "p1" })).resolves.toBe("Hello world");
    expect(recordMock).toHaveBeenCalledWith(expect.objectContaining({ source: "prd", projectId: "p1", sessionId: "one-shot", model: "m" }));
  });

  it.each([undefined, 0, 0.7])("omits None and preserves explicit temperature (%s)", async (temperature) => {
    faux().setResponses([fauxAssistantMessage("Title")]);
    await runOneShot({ ...opts, temperature });
    const options = streamOptionsMock.mock.calls[0][0];
    if (temperature === undefined) expect(options).not.toHaveProperty("temperature");
    else expect(options).toHaveProperty("temperature", temperature);
  });

  it("rejects on an empty completion", async () => {
    faux().setResponses([fauxAssistantMessage("")]);
    await expect(runOneShot(opts)).rejects.toThrow(/empty/i);
  });
});
