"use client";

/**
 * FileEditorInner — mounts a single CM6 editor instance for one file path.
 * CSS-hidden (not unmounted) when inactive to preserve scroll/undo history.
 */

import { useEffect, useRef, useState } from "react";
import { EditorView, keymap } from "@codemirror/view";
import { registerEditorView } from "./editor-registry";
import { EditorState } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { buildTheme, buildHighlightStyle, buildSearchTheme, lineNumbers } from "@/lib/editor-theme";
import { agentClient } from "../../lib/ipc/agent";
import { hasElectron } from "../../lib/ipc/client";

export interface FileEditorInnerProps {
  filePath: string;
  isActive: boolean;
  isDark: boolean;
  onDirtyChange: (path: string, dirty: boolean) => void;
  onSave: (path: string, content: string) => void;
}

export function FileEditorInner({ filePath, isActive, isDark, onDirtyChange, onSave }: FileEditorInnerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const pathRef = useRef(filePath);
  const onSaveRef = useRef(onSave);
  // Keep refs current without mutating during render
  useEffect(() => { pathRef.current = filePath; });
  useEffect(() => { onSaveRef.current = onSave; });

  useEffect(() => {
    if (!hasElectron()) return;
    let unmounted = false;
    let unregister: (() => void) | undefined;
    const fontScale = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--font-scale").trim() || "1"
    ) || 1;

    agentClient.readFile(filePath)
      .then(async (content: string) => {
        const lang = await LanguageDescription.matchFilename(languages, filePath)
          ?.load().catch(() => null);

        // Guard: component may have unmounted while awaiting async operations
        if (unmounted || !containerRef.current) return;

        const state = EditorState.create({
          doc: content,
          extensions: [
            buildTheme(fontScale),
            buildSearchTheme(),
            buildHighlightStyle(isDark),
            lineNumbers(),
            history(),
            keymap.of([
              ...defaultKeymap,
              ...historyKeymap,
              ...searchKeymap,
              {
                key: "Mod-s",
                run: (view) => {
                  onSaveRef.current(pathRef.current, view.state.doc.toString());
                  return true;
                },
              },
            ]),
            search({ top: false }),
            EditorView.lineWrapping,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) onDirtyChange(pathRef.current, true);
            }),
            ...(lang ? [lang] : []),
          ],
        });

        viewRef.current?.destroy();
        unregister?.();
        viewRef.current = new EditorView({ state, parent: containerRef.current });
        unregister = registerEditorView(filePath, viewRef.current);
      })
      .catch((e: unknown) => { if (!unmounted) setLoadError(String(e)); });

    return () => {
      unmounted = true;
      unregister?.();
      viewRef.current?.destroy();
      viewRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, isDark]);

  // Focus when active
  useEffect(() => {
    if (isActive) viewRef.current?.focus();
  }, [isActive]);

  // Save button via custom event
  useEffect(() => {
    function handler(e: Event) {
      const path = (e as CustomEvent<string>).detail;
      if (path !== filePath) return;
      const content = viewRef.current?.state.doc.toString() ?? "";
      onSaveRef.current(filePath, content);
    }
    document.addEventListener("agent-editor-save", handler);
    return () => document.removeEventListener("agent-editor-save", handler);
  }, [filePath]);

  // Scroll to a line (from the Architecture sidebar/tab). Reveals the 1-based
  // line centred and places the cursor there. The editor may still be loading
  // its document, so retry briefly until the view exists and the line is in range.
  useEffect(() => {
    function handler(e: Event) {
      const detail = (e as CustomEvent<{ filePath: string; line: number }>).detail;
      if (!detail || detail.filePath !== filePath) return;
      const targetLine = Math.max(1, detail.line);
      let tries = 0;
      const attempt = () => {
        const view = viewRef.current;
        if (view && targetLine <= view.state.doc.lines) {
          const pos = view.state.doc.line(targetLine).from;
          view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos, { y: "center" }),
          });
          view.focus();
          return;
        }
        if (tries++ < 20) setTimeout(attempt, 60);
      };
      attempt();
    }
    window.addEventListener("cairn:open-file-at-line", handler);
    return () => window.removeEventListener("cairn:open-file-at-line", handler);
  }, [filePath]);

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      {loadError && (
        <div className="px-4 py-2 text-xs text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] flex-shrink-0">
          {loadError}
        </div>
      )}
      <div ref={containerRef} className="flex-1 min-h-0 overflow-hidden" />
    </div>
  );
}
