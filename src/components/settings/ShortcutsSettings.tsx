"use client";

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { modKey } from "@/components/layout/sidebar-utils";
import { SettingsGroup } from "./shared";

export function ShortcutsSettings() {
  const { hiddenViews } = useCairnStore(useShallow((s) => ({ hiddenViews: s.hiddenViews })));

  // Platform modifier prefix from the shared helper: "⌘" on macOS, "Ctrl+"
  // elsewhere. Concatenated directly (no extra separator) so hints read "⌘K" /
  // "Ctrl+K" — matching the sidebar/topbar tooltip style.
  const [mod] = useState(() => modKey());

  // Dynamic navigation shortcuts — mirrors page.tsx ORDERED_VIEWS logic
  const navViews = (["board", "flow", "agent", "graph", "insights"] as const).filter(
    (v) => !hiddenViews.has(v)
  );
  const navShortcuts = [
    { key: `${mod}1`, action: "Overview" },
    { key: `${mod}2`, action: "Notes" },
    ...navViews.map((v, i) => ({
      key: `${mod}${i + 3}`,
      action: v === "graph" ? "Knowledge Graph" : v === "flow" ? "Idea Flow" : v.charAt(0).toUpperCase() + v.slice(1),
    })),
  ];
    const groups: { heading: string; shortcuts: { key: string; action: string }[] }[] = [
    {
      heading: "Navigation",
      shortcuts: navShortcuts,
    },
    {
      heading: "Actions",
      shortcuts: [
        { key: `${mod}K`, action: "Search" },
        { key: `${mod}N`, action: "New note" },
        ...(hiddenViews.has("chat") ? [] : [{ key: `${mod}/`, action: "Toggle AI chat" }]),
        { key: `${mod}\\`, action: "Toggle sidebar" },
        { key: `${mod}⇧Space`, action: "Quick capture (works from any app)" },
      ],
    },
    {
      heading: "Editing",
      shortcuts: [
        { key: `${mod}Z`, action: "Undo" },
        { key: `${mod}⇧Z`, action: "Redo" },
        { key: `${mod}S`, action: "Save file (Agent editor)" },
      ],
    },
    {
      heading: "Agent view",
      shortcuts: [
        { key: `${mod}L`, action: "Ask the agent (adds the editor selection)" },
        { key: `${mod}J`, action: "Show or hide the shell" },
        { key: `${mod}⇧B`, action: "Show or hide the sidebar (agent or chat)" },
        { key: `${mod}⇧[ / ${mod}⇧]`, action: "Previous or next session tab" },
        { key: "Esc", action: "Back to the editor (empty composer)" },
      ],
    },
    {
      heading: "Search",
      shortcuts: [
        { key: "Esc", action: "Close / cancel" },
        { key: "↑↓", action: "Navigate results" },
        { key: "↵", action: "Open result" },
      ],
    },
  ];

  return (
    <SettingsGroup title="Keyboard shortcuts">
      <div className="space-y-4">
        {groups.map(({ heading, shortcuts }) => (
          <div key={heading}>
            <p className="text-xs font-medium text-[var(--text-tertiary)] mb-1.5 px-1">
              {heading}
            </p>
            <div className="border border-[var(--border)] rounded-lg overflow-hidden">
              {shortcuts.map(({ key, action }, i) => (
                <div
                  key={key}
                  className={cn(
                    "flex items-center justify-between px-4 py-2.5",
                    i > 0 && "border-t border-[var(--border-subtle)]"
                  )}
                >
                  <span className="text-xs text-[var(--text-secondary)]">{action}</span>
                  <kbd className="text-sm font-mono bg-[var(--surface-2)] border border-[var(--border)] rounded px-2 py-0.5 text-[var(--text-tertiary)]">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SettingsGroup>
  );
}
