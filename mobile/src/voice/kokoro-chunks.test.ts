import { describe, expect, it } from "vitest";

import { EnglishG2P } from "@cairn/shared/voice/g2p-en";
import { KOKORO_STYLE_DIM, KOKORO_VOCAB, kokoroTokenIds } from "@cairn/shared/voice/kokoro";

import { kokoroChunks, pcmFromBytes } from "./kokoro-chunks";

const voice = Float32Array.from({ length: 510 * KOKORO_STYLE_DIM }, (_, i) => i);

describe("kokoroChunks", () => {
  it("turns text into padded ids and the style for that length", () => {
    const g2p = new EnglishG2P({ hello: "həlˈO" });
    const [chunk, ...rest] = kokoroChunks("hello", g2p, voice);
    expect(rest).toEqual([]);
    const ids = Array.from(chunk!.ids);
    expect(ids[0]).toBe(0);
    expect(ids[ids.length - 1]).toBe(0);
    expect(ids).toEqual(kokoroTokenIds(g2p.phonemize("hello")));
    expect(chunk!.style.length).toBe(KOKORO_STYLE_DIM);
    // The style row is picked by phoneme count (ids minus the two pads).
    expect(chunk!.style[0]).toBe((ids.length - 2) * KOKORO_STYLE_DIM);
  });

  it("skips text with nothing to say", () => {
    const g2p = { phonemize: () => "   " };
    expect(kokoroChunks("…", g2p, voice)).toEqual([]);
  });

  it("splits long phoneme strings across model calls", () => {
    const sound = Object.keys(KOKORO_VOCAB).find((k) => /[a-z]/.test(k))!;
    const long = Array.from({ length: 300 }, () => `${sound}${sound}.`).join(" ");
    const chunks = kokoroChunks("x", { phonemize: () => long }, voice);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.ids.length).toBeLessThanOrEqual(512);
  });
});

describe("pcmFromBytes", () => {
  it("reads float32 samples, aligned or not", () => {
    const samples = Float32Array.of(0.5, -0.25);
    const bytes = new Uint8Array(samples.buffer);
    expect(Array.from(pcmFromBytes(bytes))).toEqual([0.5, -0.25]);
    const shifted = new Uint8Array(9);
    shifted.set(bytes, 1);
    expect(Array.from(pcmFromBytes(shifted.subarray(1)))).toEqual([0.5, -0.25]);
  });
});
