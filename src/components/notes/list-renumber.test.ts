import { describe, expect, it } from "vitest";
import { deleteMarkupBackward, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState, type Transaction } from "@codemirror/state";
import { renumberOnListDelete } from "./list-renumber";

const create = (doc: string) =>
  EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), renumberOnListDelete] });

function remove(doc: string, text: string, userEvent = "delete.selection"): string {
  const from = doc.indexOf(text);
  return create(doc).update({ changes: { from, to: from + text.length }, userEvent }).state.doc.toString();
}

describe("renumberOnListDelete", () => {
  it("renumbers after Backspace removes a marker", () => {
    const doc = "1. Point 1\n2. New line\n3. Point 2";
    let state = create(doc).update({ selection: { anchor: doc.indexOf("New") } }).state;
    deleteMarkupBackward({ state, dispatch: (tr: Transaction) => { state = tr.state; } });
    expect(state.doc.toString()).toBe("1. Point 1\n   New line\n2. Point 2");
  });

  it("renumbers after a whole item is deleted", () => {
    expect(remove("1. a\n2. b\n3. c\n4. d", "2. b\n")).toBe("1. a\n2. c\n3. d");
  });

  it("closes a gap of several items, including two-digit numbers", () => {
    expect(remove("8. a\n9. b\n10. c\n11. d", "9. b\n10. c\n")).toBe("8. a\n9. d");
  });

  it("only touches the list at the same level", () => {
    expect(remove("1. a\n2. b\n   1. x\n   2. y\n3. c", "   1. x\n")).toBe("1. a\n2. b\n   1. y\n3. c");
  });

  it("leaves lists that repeat the same number alone", () => {
    expect(remove("1. a\n1. b\n1. c", "1. b\n")).toBe("1. a\n1. c");
  });

  it("leaves code blocks and partial marker edits alone", () => {
    expect(remove("```\n1. a\n2. b\n3. c\n```", "2. b\n")).toBe("```\n1. a\n3. c\n```");
    expect(remove("1. a\n2. b\n3. c", "2")).toBe("1. a\n. b\n3. c");
  });

  it("renumbers after a deletion made by the browser, such as right-click Cut", () => {
    expect(remove("1. a\n2. b\n3. c", "2. b\n", "input.type")).toBe("1. a\n2. c");
  });

  it("ignores edits that are not deletions", () => {
    expect(remove("1. a\n2. b\n3. c", "2. b\n", "input")).toBe("1. a\n3. c");
  });
});

const removeRange = (doc: string, from: number, to: number) =>
  EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), renumberOnListDelete] })
    .update({ changes: { from, to }, userEvent: "delete" }).state.doc.toString();

describe("renumbering edge cases", () => {
  it("leaves a half-deleted marker alone", () => {
    const doc = "8. a\n9. b\n10. c";
    expect(removeRange(doc, 5, 12)).toBe("8. a\n. c");
  });

  it("replaces a zero-padded number whole", () => {
    const doc = "01. a\n02. b\n03. c";
    expect(removeRange(doc, 6, 12)).toBe("01. a\n2. c");
  });

  it("renumbers to the end of a long list", () => {
    const doc = Array.from({ length: 2000 }, (_, i) => `${i + 1}. item`).join("\n");
    // Parse it first with a generous limit: the code under test gives up after 50 ms,
    // which a slow machine can exceed on 2000 lines, and this test is about renumbering, not speed.
    const state = create(doc);
    expect(ensureSyntaxTree(state, doc.length, 10_000)).not.toBeNull();
    const out = state.update({ changes: { from: doc.indexOf("2. item"), to: doc.indexOf("3. item") }, userEvent: "delete" }).state.doc.toString();
    expect(out.endsWith("1999. item")).toBe(true);
  });
});
