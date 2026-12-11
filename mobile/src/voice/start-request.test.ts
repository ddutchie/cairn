/** The Talk to Cairn shortcut's request: taken once native-side, then once by Chat. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  native: null as null | { takeStartRequest?: () => boolean },
}));

vi.mock("react", () => ({ useEffect: () => {}, useSyncExternalStore: () => false }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove: () => {} }) } }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: () => {} }) }));
vi.mock("@modules/voice-session", () => ({
  get VoiceSession() {
    return h.native;
  },
}));

beforeEach(() => {
  vi.resetModules();
  h.native = null;
});

describe("takeNativeStartRequest", () => {
  it("is false without the voice-session module", async () => {
    const { takeNativeStartRequest } = await import("./start-request");
    expect(takeNativeStartRequest()).toBe(false);
  });

  it("is false on a build whose module predates the shortcut", async () => {
    h.native = {};
    const { takeNativeStartRequest } = await import("./start-request");
    expect(takeNativeStartRequest()).toBe(false);
  });

  it("passes on the native answer", async () => {
    let left = true;
    h.native = {
      takeStartRequest() {
        const was = left;
        left = false;
        return was;
      },
    };
    const { takeNativeStartRequest } = await import("./start-request");
    expect(takeNativeStartRequest()).toBe(true);
    expect(takeNativeStartRequest()).toBe(false);
  });

  it("is false when the native call throws", async () => {
    h.native = {
      takeStartRequest() {
        throw new Error("gone");
      },
    };
    const { takeNativeStartRequest } = await import("./start-request");
    expect(takeNativeStartRequest()).toBe(false);
  });
});

describe("requestVoiceStart / takeVoiceStart", () => {
  it("hands each request to one taker", async () => {
    const { requestVoiceStart, takeVoiceStart } = await import("./start-request");
    expect(takeVoiceStart()).toBe(false);
    requestVoiceStart();
    requestVoiceStart();
    expect(takeVoiceStart()).toBe(true);
    expect(takeVoiceStart()).toBe(false);
  });
});
