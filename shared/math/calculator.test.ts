import { describe, it, expect } from "vitest";
import { calculate, CalcError } from "./calculator";

const r = (expr: string, decimals?: number) => calculate(expr, decimals);

describe("calculate", () => {
  it("does decimal arithmetic exactly", () => {
    expect(r("0.1 + 0.2")).toEqual({ expression: "0.1 + 0.2", result: "0.3", exact: true });
    expect(r("1.1 * 1.1").result).toBe("1.21");
    expect(r("10 - 0.01").result).toBe("9.99");
  });

  it("handles salary math: raises on raises, monthly vs yearly, percentages", () => {
    // Three 3.5% raises compound on each other.
    expect(r("85000 * 1.035^3")).toMatchObject({ result: "94241.019375", exact: true });
    expect(r("85000 * (1 + 3.5%)^3").result).toBe("94241.019375");
    expect(r("round(85000 * 1.035^3, 2)").result).toBe("94241.02");
    expect(r("120000 / 12").result).toBe("10000");
    expect(r("7250 * 12").result).toBe("87000");
    expect(r("(92000 - 85000) / 85000 * 100")).toMatchObject({ exact: false, fraction: "140/17", result: "8.2352941176" });
    expect(r("15% * 2000").result).toBe("300");
  });

  it("keeps a non-terminating fraction exact and says so", () => {
    expect(r("1/3")).toEqual({ expression: "1/3", result: "0.3333333333", exact: false, fraction: "1/3" });
    expect(r("2/3", 4).result).toBe("0.6667");
    expect(r("-2/3", 2).result).toBe("-0.67");
  });

  it("follows precedence and associativity", () => {
    expect(r("2 + 3 * 4").result).toBe("14");
    expect(r("(2 + 3) * 4").result).toBe("20");
    expect(r("2 ^ 3 ^ 2").result).toBe("512");
    expect(r("-2 ^ 2").result).toBe("-4");
    expect(r("2 ** 10").result).toBe("1024");
    expect(r("2 ^ -2").result).toBe("0.25");
    expect(r("7 // 2").result).toBe("3");
    expect(r("-7 mod 3").result).toBe("2");
  });

  it("has functions", () => {
    expect(r("min(3, 1.5, 2)").result).toBe("1.5");
    expect(r("max(3, 1.5, 2)").result).toBe("3");
    expect(r("sum(1, 2, 3.5)").result).toBe("6.5");
    expect(r("avg(70000, 80000, 95000)").result).toBe("81666.6666666667");
    expect(r("sqrt(144)")).toMatchObject({ result: "12", exact: true });
    expect(r("sqrt(9/4)").result).toBe("1.5");
    expect(r("round(2.5)").result).toBe("3");
    expect(r("round(-2.5)").result).toBe("-3");
    expect(r("round(1234.5, -2)").result).toBe("1200");
    expect(r("floor(-1.5)").result).toBe("-2");
    expect(r("ceil(1.2)").result).toBe("2");
    expect(r("abs(-4)").result).toBe("4");
  });

  it("marks floating-point steps as approximate", () => {
    expect(r("sqrt(2)")).toMatchObject({ exact: false, approximate: true, result: "1.4142135624" });
    expect(r("2 ^ 0.5").approximate).toBe(true);
    expect(r("pi * 2", 4).result).toBe("6.2832");
  });

  it("handles very large and very small magnitudes", () => {
    expect(r("sqrt(1e400)")).toMatchObject({ result: "1" + "0".repeat(200), exact: true });
    expect(r("1e301 ^ 0.5").result).toMatch(/^3162277660168379\d+(\.\d+)?$/);
    expect(r("1e-301 ^ 0.5 * 1e160").result).toMatch(/^3162277660\.16/);
  });

  it("takes function arguments written without spaces", () => {
    expect(r("sum(100,200)").result).toBe("300");
    expect(r("min(1,2345)").result).toBe("1");
    expect(r("pow(2,100)").result).toBe("1267650600228229401496703205376");
    expect(() => calculate("85,000 * 2")).toThrow(/thousands/);
  });

  it("ignores currency signs and underscores", () => {
    expect(r("$85_000 * 2").result).toBe("170000");
    expect(r("1e3 + .5").result).toBe("1000.5");
  });

  it("refuses what it can't evaluate safely", () => {
    for (const bad of ["", "1 / 0", "2 +", "foo(1)", "process.exit()", "1; 2", "85,000 * 2", "sqrt(-1)", "10 ^ 100000", "(-8) ^ (1/3)"]) {
      expect(() => calculate(bad), bad).toThrow(CalcError);
    }
    expect(() => calculate("1+".repeat(600))).toThrow(/too long/);
  });
});
