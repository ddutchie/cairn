import { describe, expect, it } from "vitest";
import { ScrollView } from "./scroll-view";

const make = () => {
  const s = new ScrollView({ autoSpeed: 0.5, startHold: 10, resumeAfter: 20 });
  s.setSize(200, 50);
  return s;
};

describe("ScrollView", () => {
  it("waits at the top, then auto-scrolls to the end and stops there", () => {
    const s = make();
    for (let i = 0; i < 10; i++) s.step();
    expect(s.offset).toBe(0);
    for (let i = 0; i < 1000; i++) s.step();
    expect(s.offset).toBe(150);
  });

  it("keeps auto-scroll off when asked (Reduce Motion)", () => {
    const s = make();
    for (let i = 0; i < 100; i++) s.step(false);
    expect(s.offset).toBe(0);
  });

  it("follows a drag, clamped at both ends", () => {
    const s = make();
    s.grab(100);
    s.drag(60);
    expect(s.offset).toBe(40);
    s.drag(-500);
    expect(s.offset).toBe(150);
    s.drag(900);
    expect(s.offset).toBe(0);
    expect(s.release()).toBeGreaterThan(500);
  });

  it("coasts after a flick, then auto-scroll takes over again after a pause", () => {
    const s = make();
    s.grab(100);
    s.drag(90);
    s.release();
    const afterDrag = s.offset;
    s.step();
    expect(s.offset).toBeGreaterThan(afterDrag);
    // Coast until it stops, then it rests for `resumeAfter` ticks before drifting on.
    let prev = -1;
    while (s.offset !== prev) { prev = s.offset; s.step(); }
    const settled = s.offset;
    for (let i = 0; i < 18; i++) s.step();
    expect(s.offset).toBe(settled);
    for (let i = 0; i < 5; i++) s.step();
    expect(s.offset).toBeGreaterThan(settled);
  });

  it("does not scroll content that fits, and tells a tap from a drag", () => {
    const s = new ScrollView({ autoSpeed: 1, startHold: 0, resumeAfter: 0 });
    s.setSize(40, 50);
    expect(s.scrollable).toBe(false);
    for (let i = 0; i < 50; i++) s.step();
    expect(s.offset).toBe(0);
    s.grab(10);
    s.drag(11);
    expect(s.release()).toBe(1);
  });
});
