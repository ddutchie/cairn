import { describe, expect, it } from "vitest";
import { volSteps } from "./vol";

describe("volSteps", () => {
  it("marches 6 steps in thin daytime air and 12 in thick mist", () => {
    expect(volSteps(0)).toBe(6);
    expect(volSteps(0.18)).toBe(6);
    expect(volSteps(0.36)).toBe(9);
    expect(volSteps(0.52)).toBe(12);
    expect(volSteps(0.95)).toBe(12);
  });
});
