/** Picking a spelling suggestion from the right-click menu corrects the field. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

const spell = vi.hoisted(() => ({ emit: (_: { word: string; suggestions: string[] }) => {} }));
vi.mock("@/lib/ipc/app", () => ({
  appClient: {
    onSpellcheckContext: (cb: typeof spell.emit) => { spell.emit = cb; return () => {}; },
    spellcheckAddWord: vi.fn(),
  },
}));

import { AppContextMenu } from "./app-context-menu";

let view: EditorView | null = null;
afterEach(() => { cleanup(); view?.destroy(); view = null; document.body.innerHTML = ""; });

async function pick(target: Element) {
  fireEvent.contextMenu(target);
  act(() => spell.emit({ word: "teh", suggestions: ["the"] }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "the" }));
}

describe("AppContextMenu spelling", () => {
  it("corrects the right-clicked word in the note editor", async () => {
    render(<AppContextMenu />);
    view = new EditorView({
      state: EditorState.create({ doc: "teh one and teh two" }),
      parent: document.body,
    });
    view.contentDOM.setAttribute("contenteditable", "true");
    view.posAtCoords = (() => 13) as typeof view.posAtCoords;
    await pick(view.contentDOM);
    await waitFor(() => expect(view!.state.doc.toString()).toBe("teh one and the two"));
  });

  it("corrects the word under the caret in a text field", async () => {
    render(<AppContextMenu />);
    const field = document.body.appendChild(document.createElement("textarea"));
    field.value = "fix teh typo";
    field.setSelectionRange(5, 5);
    await pick(field);
    await waitFor(() => expect(field.value).toBe("fix the typo"));
  });
});
