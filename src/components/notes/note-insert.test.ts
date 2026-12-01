import { describe, expect, it } from "vitest";
import { buildInsert } from "./note-insert";

const apply = (doc: string, from: number, to: number, kind: Parameters<typeof buildInsert>[3]) => {
  const edit = buildInsert(doc, from, to, kind);
  const out = doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to);
  return { out, selected: out.slice(edit.selectFrom, edit.selectTo) };
};

describe("buildInsert", () => {
  it("selects the placeholder in an empty note", () => {
    expect(apply("", 0, 0, "math")).toEqual({ out: "$$\nE = mc^2\n$$", selected: "E = mc^2" });
  });

  it("separates a block from the text around it", () => {
    expect(apply("ab", 1, 1, "tasks").out).toBe("a\n\n- [ ] Task\n\nb");
  });

  it("keeps every selected line inside a callout", () => {
    expect(apply("one\ntwo", 0, 7, "callout").out).toBe("> [!note] Title\n> one\n> two");
  });

  it("wraps a selection in a highlight, inline", () => {
    expect(apply("a word here", 2, 6, "highlight").out).toBe("a ==word== here");
    expect(apply("a word here", 1, 7, "highlight").out).toBe("a ==word== here");
  });
});
