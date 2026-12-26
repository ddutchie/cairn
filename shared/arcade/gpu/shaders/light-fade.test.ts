import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("point-light fade", () => {
  it("never takes the square root of a fade that rounding has pushed below zero", () => {
    const fades = readdirSync(__dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .flatMap((f) => [...readFileSync(join(__dirname, f), "utf8").matchAll(/float u = (.*);\n\s*float atten = .*sqrt\(u\)/g)].map((m) => m[1]));
    expect(fades.length).toBeGreaterThanOrEqual(4);
    for (const fade of fades) expect(fade).toBe("max(1.0 - d * uPtPrm[i].y, 0.0)");
  });
});
