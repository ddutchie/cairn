import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatEngineProfile } from "../agent/profiles";
import { ensureSessionState, forgetSessionState } from "./engine/session-state";
import { registerSettingsHandlers } from "./settings-handlers";

const { handles, cached, saveCachedConfig } = vi.hoisted(() => {
  const cached = { aiConfig: {} as Record<string, unknown> };
  return {
    handles: new Map<string, (...args: unknown[]) => unknown>(),
    cached,
    saveCachedConfig: vi.fn((_type: string, config: Record<string, unknown>) => {
      cached.aiConfig = { ...cached.aiConfig, ...config };
    }),
  };
});
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" }, BrowserWindow: {} }));
vi.mock("./registry", () => ({
  registerContractHandle: (channel: string, fn: (...args: unknown[]) => unknown) => handles.set(channel, fn),
  broadcastEvent: vi.fn(),
}));
vi.mock("../lib/config-cache", () => ({ getCachedConfig: () => cached, saveCachedConfig }));

registerSettingsHandlers();
const saveAiSettings = (config: Record<string, unknown>) => handles.get("app:saveAiSettings")!({}, { config });

beforeEach(() => {
  forgetSessionState("chat-test");
  cached.aiConfig = { chatApprovalPolicy: "safe" };
  saveCachedConfig.mockClear();
});
afterEach(() => forgetSessionState("chat-test"));

function chatState(policy: "safe" | "external" | "allow-all") {
  const st = ensureSessionState("chat-test");
  st.chatApprovalPolicy = policy;
  st.rules = chatEngineProfile(policy).rules;
  return st;
}

describe("chat picker settings IPC", () => {
  it("propagates a changed chat policy through the existing settings channel", async () => {
    const st = chatState("safe");
    expect(await saveAiSettings({ chatApprovalPolicy: "allow-all" })).toEqual({ data: { ok: true } });
    expect(saveCachedConfig).toHaveBeenCalledWith("ai", { chatApprovalPolicy: "allow-all" });
    expect(st.chatApprovalPolicy).toBe("allow-all");
  });

  it("tightening the policy also removes the active delete allow rule", async () => {
    cached.aiConfig.chatApprovalPolicy = "external";
    const st = chatState("external");
    const rules = st.rules;
    await saveAiSettings({ chatApprovalPolicy: "safe" });
    expect(st.chatApprovalPolicy).toBe("safe");
    expect(st.rules).toBe(rules);
    expect(st.rules).toEqual([]);
  });

  it("unrelated partial settings writes do not reset a session's approval policy", async () => {
    const st = chatState("allow-all");
    await saveAiSettings({ model: "new-model" });
    expect(st.chatApprovalPolicy).toBe("allow-all");
  });

  it("saving an unchanged global policy does not overwrite an explicit per-request policy", async () => {
    const st = chatState("allow-all");
    await saveAiSettings({ model: "new-model", chatApprovalPolicy: "safe" });
    expect(st.chatApprovalPolicy).toBe("allow-all");
  });
});
