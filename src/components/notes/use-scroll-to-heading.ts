"use client";

import { useEffect, useRef, type RefObject } from "react";
import { EditorView } from "@codemirror/view";
import { NOTE_HEADING_EVENT, clearNoteHeading, findHeadingLine, headingKey, peekNoteHeading } from "@/lib/note-heading";
import type { MarkdownEditorHandle } from "./markdown-editor";

/** How many frames to wait for the preview or editor to appear. */
const MAX_FRAMES = 60;

/** Briefly tint the heading a link jumped to, so the eye finds it. */
const FLASH_MS = 1600;
function flash(el: Element): void {
  el.setAttribute("data-heading-flash", "");
  window.setTimeout(() => el.removeAttribute("data-heading-flash"), FLASH_MS);
}

/** Scroll the open note to a heading asked for through `requestNoteHeading`. */
export function useScrollToHeading(
  noteId: string,
  mode: "edit" | "read",
  previewRef: RefObject<HTMLDivElement | null>,
  editorRef: RefObject<MarkdownEditorHandle | null>,
): void {
  const shown = useRef(noteId);
  useEffect(() => {
    let frame = 0;
    // A request not delivered before the note changed is dropped.
    if (shown.current !== noteId) clearNoteHeading(shown.current);
    shown.current = noteId;

    const scrollTo = (heading: string, tries: number) => {
      if (mode === "read") {
        const found = [...(previewRef.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])]
          .find((el) => headingKey(el.textContent ?? "") === headingKey(heading));
        if (found) {
          clearNoteHeading(noteId);
          found.scrollIntoView({ block: "start" });
          return flash(found);
        }
      } else {
        const view = editorRef.current?.getView();
        const line = view ? findHeadingLine(view.state.doc.toString(), heading) : null;
        if (view && line) {
          const { from } = view.state.doc.line(line);
          clearNoteHeading(noteId);
          return view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "start" }) });
        }
      }
      if (tries < MAX_FRAMES) frame = requestAnimationFrame(() => scrollTo(heading, tries + 1));
      else clearNoteHeading(noteId);
    };

    const open = () => {
      const heading = peekNoteHeading(noteId);
      if (!heading) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => scrollTo(heading, 0));
    };
    open(); // request parked before this editor mounted
    window.addEventListener(NOTE_HEADING_EVENT, open);
    return () => {
      window.removeEventListener(NOTE_HEADING_EVENT, open);
      cancelAnimationFrame(frame);
    };
  }, [noteId, mode, previewRef, editorRef]);
}
