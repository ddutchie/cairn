import { describe, expect, it } from "vitest";
import { concatFloat32, dbfs, resample, trimSilence } from "./pcm";
import { EnergyVad } from "./vad";

function tone(ms: number, rate: number, amp: number): Float32Array {
  const n = Math.round((ms / 1000) * rate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = amp * Math.sin((2 * Math.PI * 220 * i) / rate);
  return out;
}

describe("pcm helpers", () => {
  it("measures level and resamples length", () => {
    expect(dbfs(new Float32Array(100))).toBe(-100);
    expect(dbfs(tone(100, 16000, 0.5))).toBeGreaterThan(-10);
    expect(resample(new Float32Array(48000), 48000, 16000).length).toBe(16000);
    expect(concatFloat32([new Float32Array(2), new Float32Array(3)]).length).toBe(5);
  });

  it("trims silence around speech", () => {
    const audio = concatFloat32([new Float32Array(16000), tone(500, 16000, 0.3), new Float32Array(16000)]);
    const trimmed = trimSilence(audio, 16000);
    expect(trimmed.length).toBeLessThan(audio.length / 2);
    expect(trimmed.length).toBeGreaterThanOrEqual(8000);
  });
});

describe("energy VAD", () => {
  const rate = 16000;
  const frame = (amp: number) => tone(20, rate, amp);

  function run(vad: EnergyVad, amp: number, frames: number): string[] {
    const events: string[] = [];
    for (let i = 0; i < frames; i += 1) {
      const e = vad.process(frame(amp));
      if (e) events.push(e);
    }
    return events;
  }

  it("finds speech and its end after quiet", () => {
    const vad = new EnergyVad({ sampleRate: rate });
    expect(run(vad, 0.001, 25)).toEqual([]);
    expect(run(vad, 0.3, 25)).toEqual(["speech-start"]);
    expect(run(vad, 0.001, 40)).toEqual(["speech-end"]);
  });

  it("ignores short clicks", () => {
    const vad = new EnergyVad({ sampleRate: rate });
    run(vad, 0.001, 25);
    expect(run(vad, 0.3, 3)).toEqual([]);
    expect(vad.isSpeaking).toBe(false);
  });
});

describe("Kokoro file sizes", () => {
  it("accepts only full-size voices and a plausibly sized model", async () => {
    const { isKokoroFileSize, KOKORO_MODEL_FILE, KOKORO_VOICE_BYTES, kokoroVoiceFile } = await import("./kokoro");
    expect(KOKORO_VOICE_BYTES).toBe(522_240);
    expect(isKokoroFileSize(kokoroVoiceFile("af_heart"), KOKORO_VOICE_BYTES)).toBe(true);
    expect(isKokoroFileSize(kokoroVoiceFile("af_heart"), KOKORO_VOICE_BYTES - 4)).toBe(false);
    expect(isKokoroFileSize(kokoroVoiceFile("af_heart"), -1)).toBe(false);
    // A 404 page or a cut-off download is far smaller than the 325 MB model.
    expect(isKokoroFileSize(KOKORO_MODEL_FILE, 4_096)).toBe(false);
    expect(isKokoroFileSize(KOKORO_MODEL_FILE, 92_361_116)).toBe(false);
    expect(isKokoroFileSize(KOKORO_MODEL_FILE, 325_532_232)).toBe(true);
  });
});

describe("energy VAD with steady background sound", () => {
  const rate = 16000;
  const frame = (amp: number) => tone(20, rate, amp);

  it("learns a steady sound as background instead of hearing it forever", () => {
    const vad = new EnergyVad({ sampleRate: rate });
    const events: string[] = [];
    // 10 s of a steady hum loud enough to pass the starting threshold.
    for (let i = 0; i < 500; i += 1) {
      const e = vad.process(frame(0.02));
      if (e) events.push(e);
    }
    expect(events).toEqual(["speech-start", "speech-end"]);
    expect(vad.isSpeaking).toBe(false);
    // Speech well above the hum still counts afterwards.
    const after: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const e = vad.process(frame(0.3));
      if (e) after.push(e);
    }
    expect(after).toEqual(["speech-start"]);
  });

  it("keeps listening through ordinary speech with gaps between words", () => {
    const vad = new EnergyVad({ sampleRate: rate });
    for (let i = 0; i < 25; i += 1) vad.process(frame(0.001));
    const events: string[] = [];
    // 8 s of words (300 ms loud) with short gaps (80 ms quiet).
    for (let i = 0; i < 400; i += 1) {
      const e = vad.process(frame(i % 19 < 15 ? 0.3 : 0.001));
      if (e) events.push(e);
    }
    expect(events).toEqual(["speech-start"]);
  });

  for (const strict of [false, true]) {
    it(`keeps listening to speech over a loud hum${strict ? " while Cairn is speaking" : ""}, then ends`, () => {
      const vad = new EnergyVad({ sampleRate: rate });
      vad.strict = strict;
      for (let i = 0; i < 25; i += 1) vad.process(frame(0.001));
      const hum = 0.03;
      // Words over the hum: the gaps between them stay at the hum's level, never quiet.
      const events: string[] = [];
      for (let i = 0; i < 400; i += 1) {
        const e = vad.process(frame(i % 19 < 15 ? 0.4 : hum));
        if (e) events.push(e);
      }
      expect(events).toEqual(["speech-start"]);
      // Once only the hum is left, the utterance ends.
      for (let i = 0; i < 400 && vad.isSpeaking; i += 1) {
        const e = vad.process(frame(hum));
        if (e) events.push(e);
      }
      expect(events).toEqual(["speech-start", "speech-end"]);
    });
  }

  it("ends a very long utterance at the cap", () => {
    const vad = new EnergyVad({ sampleRate: rate, maxSpeechMs: 2000 });
    for (let i = 0; i < 25; i += 1) vad.process(frame(0.001));
    const events: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      const e = vad.process(frame(i % 19 < 15 ? 0.3 : 0.001));
      if (e) events.push(e);
    }
    expect(events.slice(0, 2)).toEqual(["speech-start", "speech-end"]);
  });
});
