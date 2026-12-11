import { afterEach, describe, expect, it, vi } from "vitest";
import { MicCapture } from "./mic";

function fakeStream() {
  const listeners: Array<() => void> = [];
  const track = { stop: vi.fn(), addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
  return { stream: { getTracks: () => [track], getAudioTracks: () => [track] }, track, end: () => listeners.forEach((f) => f()) };
}

class FakeAudioContext {
  sampleRate = 48_000;
  destination = {};
  createMediaStreamSource() {
    return { connect: vi.fn() };
  }
  createScriptProcessor(): { connect: () => void; disconnect: () => void; onaudioprocess: ((e: unknown) => void) | null } {
    return { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null };
  }
  close() {
    return Promise.resolve();
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("MicCapture", () => {
  it("lets the microphone go when stopped while it was still opening", async () => {
    const { stream, track } = fakeStream();
    let resolve!: (s: unknown) => void;
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise((r) => (resolve = r)) } });
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const mic = new MicCapture(() => {});
    const starting = mic.start();
    mic.stop();
    resolve(stream);
    await starting;
    expect(track.stop).toHaveBeenCalled();
    expect(mic.active).toBe(false);
  });

  it("reports when the microphone goes away", async () => {
    const { stream, end } = fakeStream();
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } });
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const onEnded = vi.fn();
    const mic = new MicCapture(() => {}, onEnded);
    await mic.start();
    end();
    expect(onEnded).toHaveBeenCalledOnce();
    mic.stop();
  });
});

describe("MicCapture recording limit", () => {
  it("stops keeping audio at the longest utterance and says so once", async () => {
    const { stream } = fakeStream();
    let ctx: { proc: { onaudioprocess: ((e: unknown) => void) | null } } | null = null;
    class Ctx extends FakeAudioContext {
      sampleRate = 16_000;
      createScriptProcessor() {
        const proc = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null as ((e: unknown) => void) | null };
        ctx = { proc };
        return proc;
      }
    }
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } });
    vi.stubGlobal("AudioContext", Ctx);
    const onLimit = vi.fn();
    const mic = new MicCapture(() => {}, undefined, onLimit);
    await mic.start();
    mic.beginRecording();
    const chunk = new Float32Array(16_000); // one second
    for (let i = 0; i < 130; i += 1) ctx!.proc.onaudioprocess!({ inputBuffer: { getChannelData: () => chunk } });
    expect(onLimit).toHaveBeenCalledOnce();
    expect(mic.endRecording()!.length).toBeLessThanOrEqual(16_000 * 120);
    mic.stop();
  });
});
