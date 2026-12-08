import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatEngineProfile } from "../agent/profiles";
import { ensureSessionState, forgetSessionState } from "./engine/session-state";
import { chatApprovalPolicyFor, setEngineChatApprovalPolicy } from "./engine/permissions";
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
  setEngineChatApprovalPolicy("safe"); // reset the live global (no sessions exist yet)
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
    setEngineChatApprovalPolicy("external");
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

  it("a failed save still counts as applied, so switching back is not skipped", async () => {
    const st = chatState("safe");
    saveCachedConfig.mockImplementationOnce(() => {}); // the write failed; the cache still says "safe"
    await saveAiSettings({ chatApprovalPolicy: "allow-all" });
    expect(st.chatApprovalPolicy).toBe("allow-all");
    expect(cached.aiConfig.chatApprovalPolicy).toBe("safe");
    await saveAiSettings({ chatApprovalPolicy: "safe" });
    expect(st.chatApprovalPolicy).toBe("safe");
    expect(st.rules).toEqual(chatEngineProfile("safe").rules);
  });

  it("a chat whose request pinned a policy is left alone", async () => {
    const st = ensureSessionState("chat-test");
    st.rules = chatEngineProfile("safe").rules; // pinned: no chatApprovalPolicy stored
    await saveAiSettings({ chatApprovalPolicy: "allow-all" });
    expect(st.chatApprovalPolicy).toBeUndefined();
    expect(st.rules).toEqual(chatEngineProfile("safe").rules);
  });

  it("a request without its own policy follows the last applied global, even when the save failed", async () => {
    saveCachedConfig.mockImplementationOnce(() => {});
    await saveAiSettings({ chatApprovalPolicy: "external" });
    expect(chatApprovalPolicyFor({ message: "hi", threadId: "t" } as never)).toBe("external");
    expect(chatApprovalPolicyFor({ message: "hi", threadId: "t", approvalPolicy: "safe" } as never)).toBe("safe");
  });
});
