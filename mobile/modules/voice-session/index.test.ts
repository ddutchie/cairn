/** speakText / playPcm: one promise per spoken piece, settled by its own done event. */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (e: { id: string; finished: boolean }) => void;

const h = vi.hoisted(() => ({
  native: null as null | {
    listeners: Set<Listener>;
    speak: ReturnType<typeof vi.fn>;
    playPcm: ReturnType<typeof vi.fn>;
    addListener: (name: string, fn: Listener) => { remove: () => void };
  },
}));

vi.mock("expo", () => ({
  NativeModule: class {},
  requireOptionalNativeModule: () => h.native,
}));

function fakeNative() {
  const listeners = new Set<Listener>();
  return {
    listeners,
    speak: vi.fn(),
    playPcm: vi.fn(),
    addListener: (_name: string, fn: Listener) => {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
  };
}

function done(id: string, finished: boolean) {
  for (const fn of [...h.native!.listeners]) fn({ id, finished });
}

beforeEach(() => {
  vi.resetModules();
  h.native = fakeNative();
});

describe("speakText", () => {
  it("resolves with its own piece's result and stops listening", async () => {
    const { speakText } = await import("./index");
    const first = speakText("One.");
    const second = speakText("Two.", 1.2);
    const [firstId] = h.native!.speak.mock.calls[0];
    const [secondId, text, rate] = h.native!.speak.mock.calls[1];
    expect([text, rate]).toEqual(["Two.", 1.2]);
    done(secondId, false);
    done(firstId, true);
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(h.native!.listeners.size).toBe(0);
  });

  it("resolves false when the native call throws", async () => {
    const { speakText } = await import("./index");
    h.native!.speak.mockImplementation(() => {
      throw new Error("no session");
    });
    expect(await speakText("Hi.")).toBe(false);
    expect(h.native!.listeners.size).toBe(0);
  });

  it("resolves false without the native module", async () => {
    h.native = null;
    const { speakText, playPcm } = await import("./index");
    expect(await speakText("Hi.")).toBe(false);
    expect(await playPcm(new Float32Array(4), 24000)).toBe(false);
  });
});

describe("playPcm", () => {
  it("passes the samples and rate through", async () => {
    const { playPcm } = await import("./index");
    const pcm = new Float32Array([0.1, -0.1]);
    const played = playPcm(pcm, 24000);
    const [id, samples, rate] = h.native!.playPcm.mock.calls[0];
    expect(samples).toBe(pcm);
    expect(rate).toBe(24000);
    done(id, true);
    expect(await played).toBe(true);
  });
});
