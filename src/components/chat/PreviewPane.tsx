"use client";

import React, { useRef, useEffect, useState } from "react";
import { X, ExternalLink, FileText, Kanban, Code2, GitBranch, User } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { agentClient } from "../../lib/ipc/agent";
import { gitClient } from "@/lib/ipc/git";
import { hasElectron } from "@/lib/ipc/client";
import { NoteEditor } from "@/components/notes/note-editor";
import { CardDetailPanel } from "@/components/kanban/card-detail-panel";
import { PersonPanel } from "@/components/people/PersonPanel";
import { revealNote, revealCard } from "@/lib/events";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineDiff } from "@/components/agent/git/InlineDiff";
import type { ContextPanel } from "@/types";
import { useResizableDivider } from "@/hooks/useResizableDivider";
import { IconButton } from "@/components/ui/icon-button";

const MIN_PREVIEW_WIDTH = 360;
const MAX_PREVIEW_WIDTH = 900;
const DEFAULT_PREVIEW_WIDTH = 550;

function FileContextContent({ path }: { path: string }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    agentClient.readFile(path).then((value) => {
      if (!cancelled) setContent(value as string);
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { cancelled = true; };
  }, [path]);
  if (error) return <div className="flex items-center justify-center flex-1 p-6 text-center text-xs text-[var(--danger)]">Unable to read file: {error}</div>;
  if (content === null) return <div className="flex items-center justify-center flex-1 text-xs text-[var(--text-tertiary)]">Loading file…</div>;
  return <pre className="flex-1 overflow-auto p-4 text-xs leading-5 font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-words">{content}</pre>;
}

function DiffContextContent({ path, root }: { path?: string; root?: string }) {
  const project = useCairnStore((state) => state.getActiveProject());
  // An Agent session's preview reads its own worktree; a Chat preview reads the project's checkout.
  const dir = root ?? project?.codeDirectory;
  const [result, setResult] = useState<{ stat: { added: number; deleted: number }; diff: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!dir || !hasElectron("git")) return;
    const request = path
      ? gitClient.diffFile(dir, path)
      : gitClient.diff(dir).then((diff) => ({ stat: { added: 0, deleted: 0 }, diff }));
    request.then((value) => { if (!cancelled) setResult(value); }).catch(() => { if (!cancelled) setResult({ stat: { added: 0, deleted: 0 }, diff: "Unable to load diff." }); });
    return () => { cancelled = true; };
  }, [path, dir]);
  if (!dir) return <div className="flex items-center justify-center flex-1 p-6 text-center text-xs text-[var(--text-tertiary)]">No code directory connected.</div>;
  if (!result) return <div className="flex items-center justify-center flex-1 text-xs text-[var(--text-tertiary)]">Loading diff…</div>;
  if (!result.diff.startsWith("diff ")) return <pre className="flex-1 overflow-auto p-4 text-xs leading-5 font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-words">{result.diff || "No changes."}</pre>;
  return <div className="flex-1 overflow-auto"><InlineDiff rawDiff={result.diff} loading={false} /></div>;
}

export function PreviewPane() {
  const { activePreviewItem, activeContextPanel, setActivePreviewItem, setActiveContextPanel, setView, openEditorFile, setAgentWorkbenchTab, showInAgentWorkbench, setWorkbenchPinnedFolder, selectPerson, notes, cards } = useCairnStore(useShallow((s) => ({
    activePreviewItem: s.activePreviewItem,
    activeContextPanel: s.activeContextPanel,
    setActivePreviewItem: s.setActivePreviewItem,
    setActiveContextPanel: s.setActiveContextPanel,
    setView: s.setView,
    openEditorFile: s.openEditorFile,
    setAgentWorkbenchTab: s.setAgentWorkbenchTab,
    showInAgentWorkbench: s.showInAgentWorkbench,
    setWorkbenchPinnedFolder: s.setWorkbenchPinnedFolder,
    selectPerson: s.selectPerson,
    notes: s.notes,
    cards: s.cards,
  })));

  const [panelWidth, setPanelWidth] = useState(DEFAULT_PREVIEW_WIDTH);
  const panelRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);

  useResizableDivider(dividerRef, {
    axis: "x",
    startSize: () => panelRef.current?.offsetWidth ?? panelWidth,
    // Panel is on the right; dragging left makes it wider.
    onMove: (delta, start) =>
      setPanelWidth(Math.min(MAX_PREVIEW_WIDTH, Math.max(MIN_PREVIEW_WIDTH, start - delta))),
  }, [activePreviewItem, activeContextPanel]);

  const panel = (activeContextPanel ?? activePreviewItem) as ContextPanel | null;
  if (!panel) return null;

  const { type } = panel;
  const id = "id" in panel ? panel.id : undefined;
  const note = type === "note" ? notes.find((n) => n.id === id) : null;
  const card = type === "task" ? cards.find((c) => c.id === id) : null;

  function handleGoToSection() {
    if (type === "note" && note) {
      revealNote(setView, note.id);
    } else if (type === "task" && card) {
      revealCard(setView, card.id);
    } else if (type === "person" && id) {
      setView("people");
      selectPerson(id);
    }
    setActivePreviewItem(null);
    setActiveContextPanel(null);
  }

  function handleOpenCodebase() {
    // Codebase opens in the checkout or worktree the preview came from.
    if ((panel?.type === "file" || panel?.type === "diff") && panel.origin) setWorkbenchPinnedFolder(panel.origin.root);
    if (panel?.type === "file") {
      openEditorFile(panel.path);
      setAgentWorkbenchTab("editor");
    } else if (panel?.type === "diff") {
      if (panel.path) {
        showInAgentWorkbench({ type: "diff", path: panel.path });
        return;
      }
      setAgentWorkbenchTab("diff");
    }
    setView("agent");
  }

  return (
    <aside
      ref={panelRef}
      style={{ width: `${panelWidth}px`, maxWidth: "min(100%, max(320px, 55%))" }}
      className="relative flex flex-col border-l border-[var(--border)] bg-[var(--surface)] flex-shrink-0 min-h-0 overflow-hidden animate-slide-in-right z-30"
    >
      {/* Drag-to-resize handle */}
      <div
        ref={dividerRef}
        className="absolute left-0 top-0 h-full w-1 cursor-col-resize z-40 select-none hover:bg-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors"
        style={{ marginLeft: -2 }}
        aria-hidden
      />

      {/* Pane header */}
      <div className="flex items-center justify-between px-4 h-pane-header border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
        <div className="flex items-center gap-2">
          {type === "note" ? (
            <FileText size={13} className="text-[var(--accent)]" />
          ) : type === "task" ? (
            <Kanban size={13} className="text-[var(--success)]" />
          ) : type === "person" ? (
            <User size={13} className="text-[var(--accent)]" />
          ) : type === "file" ? (
            <Code2 size={13} className="text-[var(--info)]" />
          ) : (
            <GitBranch size={13} className="text-[var(--warning)]" />
          )}
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {type === "note" ? "Note preview" : type === "task" ? "Task preview" : type === "person" ? "Person" : type === "file" ? "File preview" : "Diff preview"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {(note || card || type === "person") && (
            <>
              <Button
                variant="ghost"
                size="xs"
                onClick={handleGoToSection}
                className="flex items-center gap-1 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink size={11} />
                Go to {type === "note" ? "Notes" : type === "person" ? "People" : "Board"}
              </Button>
              <div className="w-px h-3 bg-[var(--border)] my-1" />
            </>
          )}
          {(type === "file" || type === "diff") && (
            <>
              <Button
                variant="ghost"
                size="xs"
                onClick={handleOpenCodebase}
                className="flex items-center gap-1 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink size={11} />
                Open in Codebase
              </Button>
              <div className="w-px h-3 bg-[var(--border)] my-1" />
            </>
          )}

          <IconButton
            label="Close preview"
            onClick={() => setActivePreviewItem(null)}
            className="size-auto p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
          >
            <X size={13} />
          </IconButton>
        </div>
      </div>

      {/* Pane content */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col bg-[var(--background)]">
        {type === "note" && (
          note ? (
            <div className="flex-1 min-h-0 overflow-auto">
              <NoteEditor note={note} />
            </div>
          ) : (
            <EmptyState title="Note not found or deleted" />
          )
        )}
        {type === "task" && (
          card ? (
            <CardDetailPanel key={card.id} cardId={card.id} onClose={() => setActivePreviewItem(null)} />
          ) : (
            <EmptyState title="Task card not found or deleted" />
          )
        )}
        {type === "person" && id && (
          <div className="flex-1 min-h-0 overflow-auto"><PersonPanel personId={id} /></div>
        )}
        {type === "file" && <FileContextContent key={`file:${panel.path}`} path={panel.path} />}
        {type === "diff" && <DiffContextContent key={`diff:${panel.origin?.root ?? ""}:${panel.path ?? "all"}`} path={panel.path} root={panel.origin?.root} />}
      </div>
    </aside>
  );
}
