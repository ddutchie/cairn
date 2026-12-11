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
  createScriptProcessor() {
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
