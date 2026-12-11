import { describe, it, expect, vi } from "vitest";
import { allowAiHost, ensureAiConsent, revokeAiHost, setAskBeforeSending, type AiConsentDeps, type AiConsentState } from "./ai-consent";
import { AiConsentDeclinedError } from "../../shared/agent/ai-privacy";

function memoryDeps(answer: boolean | (() => Promise<boolean>), initial: Partial<AiConsentState> = {}, present = true) {
  let state: AiConsentState = { askBeforeSending: true, allowedHosts: [], ...initial };
  const ask = vi.fn(typeof answer === "function" ? answer : () => Promise.resolve(answer));
  const deps: AiConsentDeps = {
    read: () => ({ ...state, allowedHosts: [...state.allowedHosts] }),
    write: (s) => { state = { ...s, allowedHosts: [...s.allowedHosts] }; },
    ask,
    present: () => present,
  };
  return { deps, ask, state: () => state };
}

const OPENAI = "https://api.openai.com/v1";

describe("ensureAiConsent", () => {
  it("asks once for a new cloud host and remembers Allow", async () => {
    const m = memoryDeps(true);
    await ensureAiConsent(OPENAI, {}, m.deps);
    await ensureAiConsent(`${OPENAI}/chat`, {}, m.deps);
    expect(m.ask).toHaveBeenCalledTimes(1);
    expect(m.state().allowedHosts).toEqual(["api.openai.com"]);
  });

  it("throws on Don't allow and asks again next time", async () => {
    const m = memoryDeps(false);
    await expect(ensureAiConsent(OPENAI, {}, m.deps)).rejects.toBeInstanceOf(AiConsentDeclinedError);
    await expect(ensureAiConsent(OPENAI, {}, m.deps)).rejects.toThrow(/chose not to/);
    expect(m.ask).toHaveBeenCalledTimes(2);
    expect(m.state().allowedHosts).toEqual([]);
  });

  it("never asks for a local server", async () => {
    const m = memoryDeps(false);
    await ensureAiConsent("http://127.0.0.1:11434/v1", {}, m.deps);
    await ensureAiConsent("http://studio.local:1234/v1", {}, m.deps);
    expect(m.ask).not.toHaveBeenCalled();
  });

  it("doesn't ask when the setting is off", async () => {
    const m = memoryDeps(false, { askBeforeSending: false });
    await ensureAiConsent(OPENAI, {}, m.deps);
    expect(m.ask).not.toHaveBeenCalled();
  });

  it("an unattended run asks only while someone is at the app", async () => {
    const away = memoryDeps(true, {}, false);
    await expect(ensureAiConsent(OPENAI, { unattended: true }, away.deps)).rejects.toThrow(/Settings → AI → Privacy/);
    expect(away.ask).not.toHaveBeenCalled();

    const here = memoryDeps(true, {}, true);
    await ensureAiConsent(OPENAI, { unattended: true }, here.deps);
    expect(here.ask).toHaveBeenCalledTimes(1);

    const allowed = memoryDeps(false, { allowedHosts: ["api.openai.com"] }, false);
    await ensureAiConsent(OPENAI, { unattended: true }, allowed.deps);
  });

  it("turns that start together share one question", async () => {
    let release!: (v: boolean) => void;
    const m = memoryDeps(() => new Promise<boolean>((r) => { release = r; }));
    const a = ensureAiConsent(OPENAI, {}, m.deps);
    const b = ensureAiConsent(OPENAI, {}, m.deps);
    release(true);
    await Promise.all([a, b]);
    expect(m.ask).toHaveBeenCalledTimes(1);
  });
});

describe("Settings → AI → Privacy", () => {
  it("allows a host ahead of time, from a URL or a bare host, and forgets it", () => {
    const m = memoryDeps(true);
    expect(allowAiHost(OPENAI, m.deps).allowedHosts).toEqual(["api.openai.com"]);
    expect(allowAiHost("api.openai.com", m.deps).allowedHosts).toEqual(["api.openai.com"]);
    expect(revokeAiHost("API.openai.com", m.deps).allowedHosts).toEqual([]);
    expect(setAskBeforeSending(false, m.deps).askBeforeSending).toBe(false);
  });
});
