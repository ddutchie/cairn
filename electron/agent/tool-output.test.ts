import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyOutputs, limitOutput, readOutput, resultLimit, saveOutput } from "./tool-output";
import { outputTool } from "./tools/output";

const root = () => mkdtemp(path.join(os.tmpdir(), "tool-output-"));
const ctx = (over = {}) => ({ sessionId: "s1", callId: "c", workspaceRoot: "/ws", ...over });

describe("resultLimit", () => {
  it("shrinks for a small window and leaves card results whole", () => {
    expect(resultLimit(200_000)).toBe(50_000);
    expect(resultLimit(200_000, 30_000)).toBe(30_000);
    expect(resultLimit(32_000)).toBeLessThan(30_000);
    expect(resultLimit(4_000)).toBe(6_000);
    expect(resultLimit(8_000, Infinity)).toBe(Infinity);
  });
});

describe("limitOutput", () => {
  it("leaves a short result alone", async () => {
    const out = { content: "short" };
    expect(await limitOutput(out, 100, async () => { throw new Error("not saved"); })).toBe(out);
  });

  it("keeps both ends, the error flag and images, and says how to read the rest", async () => {
    const saved: string[] = [];
    const save = async (t: string) => { saved.push(t); return "abc"; };
    const text = `START${"x".repeat(500)}END`;
    const cut = await limitOutput({ content: text, isError: true }, 100, save);
    expect(cut.isError).toBe(true);
    expect(cut.content).toMatch(/^START.*id "abc" and offset 50.*END$/s);
    expect(saved).toEqual([text]);
    const image = { type: "image" as const, data: "AA", mimeType: "image/png" };
    expect((await limitOutput({ content: [{ type: "text", text }, image] }, 100, save)).content).toContainEqual(image);
  });

  it("asks for a narrower call when the text can't be saved", async () => {
    const text = "x".repeat(500);
    expect((await limitOutput({ content: text }, 100)).content).toContain("Narrow the call");
    expect((await limitOutput({ content: text }, 100, async () => { throw new Error("disk full"); })).content).toContain("Narrow the call");
  });
});

describe("get_full_output", () => {
  it("pages through a saved result without skipping or repeating a character", async () => {
    const dir = await root();
    const text = Array.from({ length: 6_000 }, (_, i) => `row${i}`).join(",");
    const id = await saveOutput(dir, "s1", text);
    const tool = outputTool({ root: dir });
    let read = "";
    for (let offset: number | undefined = 0; offset !== undefined;) {
      const out: string = String((await tool.execute({ id, offset }, ctx({ maxResultChars: 6_000 }))).content);
      expect(out.length).toBeLessThanOrEqual(6_000);
      read += out.slice(out.indexOf("\n") + 1);
      const next: string | undefined = /continue with offset (\d+)/.exec(out)?.[1];
      offset = next ? Number(next) : undefined;
    }
    expect(read).toBe(text);
    const found = String((await tool.execute({ id, search: "ROW4321" }, ctx())).content);
    expect(found).toContain(`offset ${text.indexOf("row4321")}:`);
    expect((await tool.execute({ id, search: "nope" }, ctx())).content).toContain("is not in this result");
  });

  it("only reads this session's results, and a fork gets a copy", async () => {
    const dir = await root();
    const id = await saveOutput(dir, "s1", "secret");
    const tool = outputTool({ root: dir });
    expect((await tool.execute({ id }, ctx({ sessionId: "s2" }))).isError).toBe(true);
    expect(await readOutput(dir, "s1", "../session.cairn.jsonl")).toBeUndefined();
    await copyOutputs(dir, "s1", "s2");
    expect(await readOutput(dir, "s2", id)).toBe("secret");
    await copyOutputs(dir, "none", "s3");
  });
});
