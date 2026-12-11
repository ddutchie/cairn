import { describe, it, expect } from "vitest";
import {
  NOTE_WRITE_AFTER_CHARS, NOTE_WRITE_BEFORE_CHARS, buildNoteWritePrompt, cleanNoteWriteReply,
  cleanStreamingNoteWrite, joinContinuation, noteWriteKind, styleSection, trimNoteContext, wrapLikeSelection,
  type NoteWriteRequest,
} from "./ai-write";

const base: NoteWriteRequest = { requestId: "r1", noteTitle: "Launch plan", before: "We ship on Friday", selection: "", after: "" };

describe("noteWriteKind", () => {
  it("continues with no selection and no instruction", () => {
    expect(noteWriteKind({ selection: "", instruction: "" })).toBe("continue");
  });
  it("inserts with an instruction at the cursor", () => {
    expect(noteWriteKind({ selection: "", instruction: "list risks" })).toBe("insert");
  });
  it("rewrites a selection", () => {
    expect(noteWriteKind({ selection: "some text", action: "rephrase" })).toBe("rewrite");
  });
});

describe("buildNoteWritePrompt", () => {
  it("asks to continue from the cursor with the note's title and surrounding text", () => {
    const p = buildNoteWritePrompt({ ...base, after: "## Risks" });
    expect(p).toContain("Note title: Launch plan");
    expect(p).toContain("<before_cursor>\nWe ship on Friday\n</before_cursor>");
    expect(p).toContain("<after_cursor>\n## Risks\n</after_cursor>");
    expect(p).toContain("continue writing from the cursor");
  });

  it("passes the user's instruction for an insert", () => {
    const p = buildNoteWritePrompt({ ...base, instruction: "List three risks" });
    expect(p).toContain("Task: List three risks");
    expect(p).not.toContain("continue writing");
  });

  it("rewrites a selection with a preset", () => {
    const p = buildNoteWritePrompt({ ...base, selection: "teh plan", action: "fix_grammar" });
    expect(p).toContain("<selection>\nteh plan\n</selection>");
    expect(p).toContain("Fix any grammar");
    expect(p).toContain("replaces <selection>");
  });

  it("uses the custom instruction for a custom rewrite", () => {
    const p = buildNoteWritePrompt({ ...base, selection: "a b c", action: "custom", instruction: "Make it a table" });
    expect(p).toContain("Task: Make it a table");
  });

  it("includes the previous draft when refining", () => {
    const p = buildNoteWritePrompt({ ...base, instruction: "shorter", previous: "A long draft" });
    expect(p).toContain("<previous_draft>\nA long draft\n</previous_draft>");
  });

  it("falls back to Untitled", () => {
    expect(buildNoteWritePrompt({ ...base, noteTitle: "  " })).toContain("Note title: Untitled");
  });
});

describe("trimNoteContext", () => {
  it("keeps the end of the text before and the start of the text after", () => {
    const before = "x".repeat(NOTE_WRITE_BEFORE_CHARS + 500) + "END";
    const after = "START" + "y".repeat(NOTE_WRITE_AFTER_CHARS + 500);
    const t = trimNoteContext(before, after);
    expect(t.before.length).toBeLessThanOrEqual(NOTE_WRITE_BEFORE_CHARS);
    expect(t.before.endsWith("END")).toBe(true);
    expect(t.after.length).toBeLessThanOrEqual(NOTE_WRITE_AFTER_CHARS);
    expect(t.after.startsWith("START")).toBe(true);
  });

  it("cuts on a nearby line break", () => {
    const before = "partial line\n" + "a".repeat(NOTE_WRITE_BEFORE_CHARS - 5);
    expect(trimNoteContext(before, "").before.startsWith("a")).toBe(true);
  });

  it("leaves short text alone", () => {
    expect(trimNoteContext("ab", "cd")).toEqual({ before: "ab", after: "cd" });
  });
});

describe("cleanNoteWriteReply", () => {
  it("unwraps a fence around the whole reply", () => {
    expect(cleanNoteWriteReply("```markdown\n- one\n- two\n```")).toBe("- one\n- two");
  });
  it("keeps a fence when the selection was a code block", () => {
    const reply = "```ts\nconst a = 1;\n```";
    expect(cleanNoteWriteReply(reply, "```ts\nconst a=1\n```")).toBe(reply);
  });
  it("drops a leading 'Here is' line", () => {
    expect(cleanNoteWriteReply("Here is the rewritten text:\nBetter words.")).toBe("Better words.");
  });
  it("strips quotes around a one-line reply", () => {
    expect(cleanNoteWriteReply("\"Better words.\"")).toBe("Better words.");
  });
  it("keeps quotes the selection had", () => {
    expect(cleanNoteWriteReply("\"Quoted.\"", "\"quoted\"")).toBe("\"Quoted.\"");
  });
  it("drops a think block", () => {
    expect(cleanNoteWriteReply("<think>hmm</think>\nAnswer")).toBe("Answer");
  });
  it("keeps inner fences and trailing structure", () => {
    const reply = "Intro\n\n```js\nx()\n```\n\nOutro";
    expect(cleanNoteWriteReply(reply)).toBe(reply);
  });
});

describe("joinContinuation", () => {
  it("adds a space after a word", () => {
    expect(joinContinuation("We ship", "on Friday.")).toBe(" on Friday.");
  });
  it("adds nothing after whitespace or a line break", () => {
    expect(joinContinuation("We ship ", "on Friday.")).toBe("on Friday.");
    expect(joinContinuation("Done.\n", "Next")).toBe("Next");
  });
  it("adds nothing before punctuation or at the start of a note", () => {
    expect(joinContinuation("We ship", ", then rest.")).toBe(", then rest.");
    expect(joinContinuation("", "Hello")).toBe("Hello");
  });
});

describe("styleSection", () => {
  it("is empty without a style", () => {
    expect(styleSection(null)).toBe("");
    expect(styleSection("  ")).toBe("");
  });
  it("includes the cheat sheet", () => {
    expect(styleSection("Short sentences.")).toContain("Short sentences.");
  });
});

describe("review fixes", () => {
  it("sends a typed follow-up on a preset rewrite as the change to make", () => {
    const prompt = buildNoteWritePrompt({
      requestId: "r", noteTitle: "T", before: "", selection: "teh plan", after: "",
      action: "rephrase", instruction: "make it a bulleted list", previous: "The plan",
    });
    expect(prompt).toContain("<change_request>\nmake it a bulleted list\n</change_request>");
    expect(prompt).toContain("<previous_draft>\nThe plan\n</previous_draft>");
  });

  it("adds typed words to a preset when there is no draft yet", () => {
    const prompt = buildNoteWritePrompt({
      requestId: "r", noteTitle: "T", before: "", selection: "teh plan", after: "",
      action: "fix_grammar", instruction: "British spelling",
    });
    expect(prompt).toContain("Also: British spelling");
  });

  it("keeps a reply's leading line break and starts a list on its own line", () => {
    expect(cleanNoteWriteReply("\n\n- [ ] Book room\n- [ ] Send invite\n")).toBe("\n\n- [ ] Book room\n- [ ] Send invite");
    expect(joinContinuation("We ship Friday.", "\n\n- [ ] Book room")).toBe("\n\n- [ ] Book room");
    expect(joinContinuation("We ship Friday.\n", "\n\n- [ ] Book room")).toBe("\n- [ ] Book room");
    expect(joinContinuation("We ship Friday.", "- [ ] Book room")).toBe("\n- [ ] Book room");
    expect(joinContinuation("", "\n\nHello")).toBe("Hello");
  });

  it("keeps a selection's own line breaks around a rewrite", () => {
    expect(wrapLikeSelection("teh plan\n", "The plan")).toBe("The plan\n");
    expect(wrapLikeSelection("  teh plan\n\n", "\nThe plan  ")).toBe("  The plan\n\n");
    expect(wrapLikeSelection("teh plan", "The plan")).toBe("The plan");
  });

  it("only unwraps a fence that wraps the whole reply", () => {
    const reply = "```js\na()\n```\nThen:\n```js\nb()\n```";
    expect(cleanNoteWriteReply(reply)).toBe(reply);
  });

  it("only strips quotes that pair up", () => {
    expect(cleanNoteWriteReply(`"Done," she said, 'finally'`)).toBe(`"Done," she said, 'finally'`);
    expect(cleanNoteWriteReply("“Better words.”")).toBe("Better words.");
  });

  it("hides a think block, a wrapping fence and a preamble while streaming", () => {
    expect(cleanStreamingNoteWrite("<think>The user wants")).toBe("");
    expect(cleanStreamingNoteWrite("<think>x</think>\nAnswer so")).toBe("Answer so");
    expect(cleanStreamingNoteWrite("```markdown\n- one")).toBe("- one");
    expect(cleanStreamingNoteWrite("Here is the text")).toBe("");
    expect(cleanStreamingNoteWrite("Here is the text:\nBetter")).toBe("Better");
    expect(cleanStreamingNoteWrite("```ts\nconst a", "```ts\nold\n```")).toBe("```ts\nconst a");
  });

  it("drops reasoning that never finished (Stop mid-think)", () => {
    expect(cleanNoteWriteReply("<think>The user wants a list")).toBe("");
  });

  it("starts a block on its own line after a trailing space", () => {
    expect(joinContinuation("We ship Friday. ", "- [ ] Book room")).toBe("\n- [ ] Book room");
    expect(joinContinuation("- ", "Book room")).toBe("Book room");
  });

  it("leaves a space before text that follows the cursor", () => {
    expect(joinContinuation("Hello ", "brave", "world")).toBe("brave ");
    expect(joinContinuation("Hello ", "brave", ". Bye")).toBe("brave");
    expect(joinContinuation("Hello ", "brave", "\nNext")).toBe("brave");
    expect(joinContinuation("Intro", "\n\n- a\n- b", "Outro")).toBe("\n\n- a\n- b\n");
  });
});
