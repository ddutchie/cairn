import { describe, expect, it } from "vitest";

import { pcmFromBytes } from "./pcm-bytes";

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
