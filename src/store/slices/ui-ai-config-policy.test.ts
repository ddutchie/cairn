/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { saveAiSettings } = vi.hoisted(() => ({ saveAiSettings: vi.fn((_config: Record<string, unknown>) => Promise.resolve({ ok: true })) }));
vi.mock("@/lib/storage", () => ({ storage: { get: vi.fn(() => null), set: vi.fn(), delete: vi.fn(), clear: vi.fn() } }));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true }));
vi.mock("@/lib/ipc/app", () => ({ appClient: { saveAiSettings, saveAgentSettings: vi.fn(() => Promise.resolve({ ok: true })) } }));

import { createUISlice } from "./ui";

describe("chat approval policy persistence", () => {
  let state: any;
  beforeEach(() => {
    vi.stubGlobal("window", {});
    saveAiSettings.mockClear();
    state = {};
    const set = (u: any) => { state = { ...state, ...(typeof u === "function" ? u(state) : u) }; };
    state = { ...createUISlice(set, () => state, {} as any) };
    // A popout still holding the policy from before the main window changed it.
    state.aiConfig = { baseUrl: "", apiKey: "", model: "", savedProviders: [], chatApprovalPolicy: "allow-all" };
    state.agentConfig = { baseUrl: "", apiKey: "", model: "" };
  });
  afterEach(() => vi.unstubAllGlobals());

  it("an unrelated save leaves the policy out, so a stale window cannot change it", () => {
    state.addSavedProvider({ name: "Local", baseUrl: "http://127.0.0.1:8000/v1", apiKey: "", model: "m" }, "ai");
    expect(saveAiSettings).toHaveBeenCalledTimes(1);
    expect(saveAiSettings.mock.calls[0][0]).not.toHaveProperty("chatApprovalPolicy");
  });

  it("the picker's own edit sends the policy", () => {
    state.setChatApprovalPolicy("safe");
    expect(saveAiSettings).toHaveBeenCalledWith(expect.objectContaining({ chatApprovalPolicy: "safe" }));
  });
});

describe("aiSettingsPayload", () => {
  it("leaves the policy out unless asked to send it", async () => {
    const { aiSettingsPayload } = await import("./ui-ai-config");
    const config = { model: "m", chatApprovalPolicy: "allow-all" } as any;
    expect(aiSettingsPayload(config)).toEqual({ model: "m" });
    expect(aiSettingsPayload(config, true)).toEqual({ model: "m", chatApprovalPolicy: "allow-all" });
  });
});
