import { describe, expect, it } from "vitest";
import { meanPoolNormalize } from "./pooling";

describe("meanPoolNormalize", () => {
  it("averages only non-padding tokens and L2-normalizes", () => {
    // batch 1, seq 3, hidden 2; mask keeps the first two tokens.
    const [v] = meanPoolNormalize(
      new Float32Array([1, 0, 3, 4, 0, 0]),
      [1, 3, 2],
      new BigInt64Array([1n, 1n, 0n]),
      3,
    );
    // mean = [2, 2] → normalized [1/√2, 1/√2]
    expect(v[0]).toBeCloseTo(Math.SQRT1_2);
    expect(v[1]).toBeCloseTo(Math.SQRT1_2);
  });

  it("returns a zero vector when every token is padding", () => {
    const [v] = meanPoolNormalize(
      new Float32Array([5, 6]),
      [1, 1, 2],
      new BigInt64Array([0n]),
      1,
    );
    expect(v).toEqual([0, 0]);
  });

  it("pools each batch row independently", () => {
    // batch 2, seq 2, hidden 2. Row 0 keeps both tokens; row 1 keeps only the second.
    const vs = meanPoolNormalize(
      new Float32Array([1, 0, 0, 1, 9, 9, 2, 0]),
      [2, 2, 2],
      new BigInt64Array([1n, 1n, 0n, 1n]),
      2,
    );
    expect(vs).toHaveLength(2);
    expect(vs[0][0]).toBeCloseTo(Math.SQRT1_2);
    expect(vs[0][1]).toBeCloseTo(Math.SQRT1_2);
    expect(vs[1]).toEqual([1, 0]);
  });
});
