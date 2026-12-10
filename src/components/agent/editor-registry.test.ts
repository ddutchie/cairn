import { describe, expect, it } from "vitest";
import { EditorState, EditorSelection as CmSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { editorSelection, registerEditorView, selectionAsContext } from "./editor-registry";

function fakeView(doc: string, from: number, to: number): EditorView {
  const state = EditorState.create({ doc, selection: CmSelection.single(from, to) });
  return { state, focus: () => {} } as unknown as EditorView;
}

describe("editor registry", () => {
  it("reads the selection of an open file, with its lines", () => {
    const doc = "one\ntwo\nthree\n";
    const unregister = registerEditorView("/repo/src/a.ts", fakeView(doc, 4, 13));
    expect(editorSelection("/repo/src/a.ts")).toEqual({ path: "/repo/src/a.ts", text: "two\nthree", fromLine: 2, toLine: 3 });
    unregister();
    expect(editorSelection("/repo/src/a.ts")).toBeNull();
  });

  it("has nothing to send for an empty selection", () => {
    const unregister = registerEditorView("/b.ts", fakeView("x", 1, 1));
    expect(editorSelection("/b.ts")).toBeNull();
    unregister();
  });

  it("formats the selection as context", () => {
    expect(selectionAsContext({ path: "/repo/src/a.ts", text: "two", fromLine: 2, toLine: 2 }, "/repo/")).toBe("src/a.ts, line 2:\n```ts\ntwo\n```");
    expect(selectionAsContext({ path: "/x.md", text: "```js\n```", fromLine: 1, toLine: 2 }, "/repo")).toBe("/x.md, lines 1–2:\n````md\n```js\n```\n````");
  });
});
