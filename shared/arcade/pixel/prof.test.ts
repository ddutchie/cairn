import { describe, expect, it } from "vitest";
import { Profiler } from "./prof";

describe("profiler", () => {
  it("averages counts per frame across samples", () => {
    const p = new Profiler();
    p.enabled = true;
    p.add("tri", 100);
    p.frame();
    p.add("tri", 100);
    p.frame();
    const s = p.sample();
    expect(s.frames).toBe(2);
    expect(s.counts.tri).toBe(100);
    // Second sample only sees new work.
    p.add("tri", 60);
    p.frame();
    expect(p.sample().counts.tri).toBe(60);
  });

  it("attributes span time and ignores unpaired ends", () => {
    const p = new Profiler();
    p.enabled = true;
    p.end("nope"); // no begin: ignored, not NaN
    p.begin("terrain");
    p.end("terrain");
    p.frame();
    const s = p.sample();
    expect(s.spans.terrain).toBeGreaterThanOrEqual(0);
    expect(p.text()).toContain("tri 0");
  });

  it("summarises tri/lit counts plus the hottest span", () => {
    const p = new Profiler();
    p.enabled = true;
    p.add("tri", 8000);
    p.add("lit", 4000);
    p.begin("actors");
    p.end("actors");
    p.frame();
    p.sample();
    const t = p.text();
    expect(t).toContain("tri 8000");
    expect(t).toContain("lit 4000");
    expect(t).toContain("actors");
  });
});
