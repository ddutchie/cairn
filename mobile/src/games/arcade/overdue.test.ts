import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "@cairn/shared/arcade/pixel/arcade-data";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { BreakoutSim } from "@cairn/shared/arcade/breakout/sim";
import { InboxZeroSim } from "@cairn/shared/arcade/inbox-zero/sim";
import { StackerSim, OVERDUE_BONUS } from "@cairn/shared/arcade/stacker/sim";
import { buildTaskForceLevels } from "@cairn/shared/arcade/task-force/models";

const spec = { width: 233, height: 320 };

describe("overdue tasks matter", () => {
  it("keeps every overdue task in the labels", () => {
    const late = DEMO_DATA.projects.flatMap((p) => p.tasks.filter((t) => t.overdue).map((t) => t.title));
    expect(late.length).toBeGreaterThan(0);
    for (const title of late) expect(DEMO_DATA.labels.find((l) => l.label === title)?.overdue).toBe(true);
  });

  it("gives Breakout's overdue bricks two hits", () => {
    const sim = new BreakoutSim({ ...spec, labels: DEMO_DATA.labels });
    expect(sim.bricks.filter((b) => b.overdue).every((b) => b.hp === 2)).toBe(true);
    expect(sim.bricks.some((b) => b.overdue)).toBe(true);
  });

  it("pays a bonus for a perfect drop of an overdue slab", () => {
    const sim = new StackerSim({ ...spec, labels: [{ label: "LATE", kind: "card", overdue: true }] });
    sim.tap();
    sim.mover!.x = sim.top.x;
    sim.tap();
    expect(sim.score).toBe(1 + OVERDUE_BONUS);
  });

  it("carries the flag into Task Force levels and Inbox Zero waves", () => {
    expect(buildTaskForceLevels(DEMO_DATA.projects).some((l) => l.tasks.some((t) => t.overdue))).toBe(true);
    const inbox = new InboxZeroSim({ ...spec, projects: DEMO_DATA.projects });
    expect((inbox as unknown as { waves: { tasks: { overdue?: boolean }[] }[] }).waves.some((w) => w.tasks.some((t) => t.overdue))).toBe(true);
  });
});

describe("canPause", () => {
  it("is true only mid-run", () => {
    for (const s of ["play", "boss", "wave", "ride", "sail", "explore", "fight"]) expect(canPause(s)).toBe(true);
    for (const s of ["title", "over", "win", "tank", "floor", "desk", undefined]) expect(canPause(s)).toBe(false);
  });
});
