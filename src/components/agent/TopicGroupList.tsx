"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SessionSummary } from "@/lib/session-registry";
import { SessionRow } from "./SessionRow";
import { engineSessionId, type TopicGroupsState } from "./useTopicGroups";

const COLLAPSED_KEY = "cairn.topicGroups.collapsed";

function readCollapsed(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
function writeCollapsed(ids: Set<string>): void {
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ids])); } catch { /* per-viewer convenience only */ }
}

interface TopicGroupListProps {
  state: TopicGroupsState;
  sessions: SessionSummary[];
  activeId?: string | null;
  isRunning: (session: SessionSummary) => boolean;
  onSelect: (session: SessionSummary) => void;
  onRemove?: (event: SyntheticEvent, session: SessionSummary) => void;
  onRename: (groupId: string, name: string) => Promise<void>;
  listboxId: string;
  listRef: RefObject<HTMLDivElement | null>;
  onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
}

interface Section { id: string; name: string; userNamed: boolean; sessions: SessionSummary[]; other?: boolean }

/** The project's conversations under collapsible topic headings, with the ungrouped ones last under "Other". */
export function TopicGroupList({ state, sessions, activeId, isRunning, onSelect, onRemove, onRename, listboxId, listRef, onKeyDown }: TopicGroupListProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsed());
  const [editing, setEditing] = useState<string | null>(null);

  const byEngineId = new Map<string, SessionSummary>();
  for (const s of sessions) { const id = engineSessionId(s); if (id) byEngineId.set(id, s); }
  const result = state.status === "ready" ? state.result : undefined;
  const groups = result?.enabled ? result.groups : [];
  const placed = new Set<string>();
  const sections: Section[] = [];
  for (const g of groups) {
    const members = g.sessionIds.flatMap((id) => { const s = byEngineId.get(id); return s ? [s] : []; });
    if (members.length === 0) continue;
    members.forEach((s) => placed.add(s.id));
    sections.push({ id: g.id, name: g.name, userNamed: g.userNamed, sessions: members });
  }
  const rest = sessions.filter((s) => !placed.has(s.id));
  if (rest.length) sections.push({ id: "_other", name: sections.length ? "Other" : "All conversations", userNamed: false, sessions: rest, other: true });

  const note = state.status === "error" ? `Couldn't group: ${state.message}`
    : state.status !== "ready" ? "Grouping conversations…"
      : state.notice ? state.notice
        : !state.result.enabled ? "Turn on embeddings in Settings to group conversations by topic."
          : state.result.indexingError ? `Indexing paused: ${state.result.indexingError}`
            : state.indexing ? `Indexing conversations (${state.result.remaining} exchanges left)…`
              : state.result.tooFew ? "Topics appear once a project has 8 indexed conversations."
                : null;

  // Tab enters on the selected row, else the first visible one.
  const visible = sections.flatMap((s) => (collapsed.has(s.id) ? [] : s.sessions));
  const entryId = visible.some((s) => s.id === activeId) ? activeId : visible[0]?.id;

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      writeCollapsed(next);
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-1">
      {note && <p className="px-2 text-2xs text-[var(--text-tertiary)]" aria-live="polite">{note}</p>}
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label="Conversations by topic"
        aria-orientation="vertical"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex-1 min-h-0 overflow-y-auto pb-1"
      >
        {sections.length === 0 && <p className="px-2 py-2 text-center text-xs text-[var(--text-tertiary)]">No conversations yet</p>}
        {sections.map((section) => {
          const isCollapsed = collapsed.has(section.id);
          return (
            <div key={section.id} role="group" aria-label={section.name} className="[&+&]:mt-1">
              <div className="group/topic flex items-center gap-1 pr-1">
                {editing === section.id ? (
                  <RenameField
                    initial={section.name}
                    onDone={(name) => {
                      setEditing(null);
                      if (name !== null && name !== section.name) void onRename(section.id, name);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggle(section.id)}
                    className={cn("flex min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)]", FOCUS_RING)}
                  >
                    {isCollapsed ? <ChevronRight size={11} className="shrink-0 text-[var(--text-tertiary)]" /> : <ChevronDown size={11} className="shrink-0 text-[var(--text-tertiary)]" />}
                    <span className="min-w-0 flex-1 truncate font-medium" title={section.name}>{section.name}</span>
                    <span className="shrink-0 font-mono text-2xs text-[var(--text-tertiary)]">{section.sessions.length}</span>
                  </button>
                )}
                {!section.other && editing !== section.id && (
                  <IconButton
                    label="Rename topic"
                    onClick={() => setEditing(section.id)}
                    className="size-auto p-0.5 text-[var(--text-tertiary)] opacity-0 group-hover/topic:opacity-100 focus-visible:opacity-100"
                  >
                    <Pencil size={10} />
                  </IconButton>
                )}
              </div>
              {!isCollapsed && (
                <div className="space-y-0.5 pl-2">
                  {section.sessions.map((session) => (
                    <SessionRow
                      key={session.id}
                      session={session}
                      selected={activeId === session.id}
                      running={isRunning(session)}
                      tabIndex={session.id === entryId ? 0 : -1}
                      onSelect={() => void onSelect(session)}
                      onRemove={onRemove ? (event) => onRemove(event, session) : undefined}
                      compact
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Inline name editor: Enter saves, Escape cancels; an empty name hands the group back to automatic naming. */
function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (name: string | null) => { if (done.current) return; done.current = true; onDone(name); };
  return (
    <input
      ref={ref}
      value={value}
      maxLength={80}
      aria-label="Topic name (leave empty to name it automatically)"
      placeholder="Name automatically"
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        // Keep the list's arrow/Home/End navigation out of the text field.
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); finish(value.trim()); }
        else if (e.key === "Escape") { e.preventDefault(); finish(null); }
      }}
      onBlur={() => finish(value.trim())}
      className="min-w-0 flex-1 rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] outline-none"
    />
  );
}
