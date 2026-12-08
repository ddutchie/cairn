import { describe, expect, it } from "vitest";
import { createKeyedQueue } from "./keyed-queue";

describe("createKeyedQueue", () => {
  it("runs tasks for one key in order, keeps going after a failure, and lets other keys run alongside", async () => {
    const queue = createKeyedQueue();
    const log: string[] = [];
    const task = (name: string, ms: number, fail = false) => () =>
      new Promise<string>((resolve, reject) => setTimeout(() => { log.push(name); if (fail) reject(new Error(name)); else resolve(name); }, ms));
    const a1 = queue("a", task("a1", 30));
    const a2 = queue("a", task("a2", 1, true));
    const a3 = queue("a", task("a3", 1));
    const b1 = queue("b", task("b1", 5));
    await expect(a2).rejects.toThrow("a2");
    expect(await Promise.all([a1, a3, b1])).toEqual(["a1", "a3", "b1"]);
    expect(log.indexOf("b1")).toBeLessThan(log.indexOf("a1"));
    expect(log.filter((x) => x.startsWith("a"))).toEqual(["a1", "a2", "a3"]);
  });
});
