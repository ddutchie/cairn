import { describe, it, expect, vi } from "vitest";
import { abortNoteWrite, runNoteWrite, sanitizeNoteWriteRequest, type NoteWriteDeps } from "./note-write";
import { NOTE_WRITE_MAX_SELECTION } from "../../shared/notes/ai-write";

const config = { baseUrl: "http://localhost:11434/v1", model: "m", apiKey: "" };

function deps(over: Partial<NoteWriteDeps> = {}): NoteWriteDeps {
  return {
    config: () => config,
    styleCheatsheet: () => null,
    run: async ({ onText }) => { onText("Hello "); onText("world"); return "Hello world"; },
    ...over,
  };
}

const req = { requestId: "r1", noteTitle: "T", before: "Some text", selection: "", after: "" };

describe("sanitizeNoteWriteRequest", () => {
  it("requires a request id", () => {
    expect(() => sanitizeNoteWriteRequest({ ...req, requestId: "" })).toThrow();
    expect(() => sanitizeNoteWriteRequest(null)).toThrow();
  });
  it("drops an unknown action and non-string fields", () => {
    const r = sanitizeNoteWriteRequest({ ...req, action: "delete_everything", instruction: 5 });
    expect(r.action).toBeUndefined();
    expect(r.instruction).toBe("");
  });
  it("refuses an oversized selection", () => {
    expect(() => sanitizeNoteWriteRequest({ ...req, selection: "x".repeat(NOTE_WRITE_MAX_SELECTION + 1) })).toThrow(/too long/);
  });
});

describe("runNoteWrite", () => {
  it("streams deltas and returns the cleaned reply", async () => {
    const deltas: string[] = [];
    const out = await runNoteWrite(req, deps({ run: async ({ onText }) => { onText("```\nHi"); onText("\n```"); return "```\nHi\n```"; } }), (d) => deltas.push(d));
    expect(deltas).toEqual(["```\nHi", "\n```"]);
    expect(out).toEqual({ text: "Hi" });
  });

  it("sends the writing style and the note context, with no tools", async () => {
    const run = vi.fn<NoteWriteDeps["run"]>(async () => "ok");
    await runNoteWrite({ ...req, workspaceId: "ws", projectId: "p" }, deps({ run, styleCheatsheet: () => "Short sentences." }), () => {});
    const opts = run.mock.calls[0][0];
    expect(opts.systemPrompt).toContain("Short sentences.");
    expect(opts.userPrompt).toContain("Some text");
    expect(opts.workspaceId).toBe("ws");
    expect(opts.projectId).toBe("p");
  });

  it("rejects when AI isn't set up", async () => {
    await expect(runNoteWrite(req, deps({ config: () => null }), () => {})).rejects.toThrow(/Set up AI/);
  });

  it("rejects an empty note with no instruction", async () => {
    await expect(runNoteWrite({ ...req, before: "  " }, deps(), () => {})).rejects.toThrow(/Write a few words/);
  });

  it("aborts a running request by id and stops forwarding deltas", async () => {
    const deltas: string[] = [];
    let release!: () => void;
    const p = runNoteWrite(req, deps({
      run: ({ signal, onText }) => new Promise((resolve) => {
        onText("first");
        release = () => { onText("late"); resolve(signal.aborted ? "first" : "full"); };
      }),
    }), (d) => deltas.push(d));
    abortNoteWrite("r1");
    release();
    await expect(p).resolves.toEqual({ text: "first" });
    expect(deltas).toEqual(["first"]);
  });

  it("rejects a reply cut off by the timeout instead of offering half a draft", async () => {
    vi.useFakeTimers();
    try {
      const p = runNoteWrite({ ...req, requestId: "r2" }, deps({
        run: ({ signal, onText }) => new Promise((resolve) => {
          onText("half a");
          signal.addEventListener("abort", () => resolve("half a"));
        }),
      }), () => {});
      const check = expect(p).rejects.toThrow(/took too long/);
      await vi.advanceTimersByTimeAsync(121_000);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a note tagged #no-ai before calling the model", async () => {
    const run = vi.fn(async () => "x");
    await expect(runNoteWrite({ ...req, noteId: "n1" }, deps({ run, isNoAiNote: (id) => id === "n1" }), () => {})).rejects.toThrow(/#no-ai/);
    expect(run).not.toHaveBeenCalled();
  });
});
