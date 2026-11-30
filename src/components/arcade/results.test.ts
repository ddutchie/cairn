import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "./data";
import { clearedTasks } from "@cairn/shared/arcade/pixel/results";

describe("clearedTasks", () => {
  const data = {
    ...DEMO_DATA,
    demo: false,
    projects: [{ ...DEMO_DATA.projects[0], tasks: [{ ...DEMO_DATA.projects[0].tasks[0], id: "c1", title: "FIX IT" }] }],
  };

  it("lists each cleared task once, with its card id when it is yours", () => {
    expect(clearedTasks(["FIX IT", "", "ELSE", "FIX IT"], data)).toEqual([{ title: "FIX IT", id: "c1" }, { title: "ELSE" }]);
  });

  it("leaves a title unlinked when multiple cards share it", () => {
    const project = data.projects[0];
    const tasks = [...project.tasks, { ...project.tasks[0], id: "c2" }];
    expect(clearedTasks(["FIX IT"], { ...data, projects: [{ ...project, tasks }] })).toEqual([{ title: "FIX IT" }]);
  });

  it("opens nothing from a demo workspace", () => {
    expect(clearedTasks(["FIX IT"], { ...data, demo: true })).toEqual([{ title: "FIX IT" }]);
  });
});
