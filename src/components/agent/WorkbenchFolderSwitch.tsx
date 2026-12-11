"use client";

/**
 * WorkbenchFolderSwitch — which folder the Agent view's workbench works in: the project's checkout
 * or one of its sessions' worktrees. The file tree, editor tabs, Diff, Git and the shell follow it.
 *
 * By default it follows the session shown in the agent pane; choosing a folder pins it, so you can
 * read one branch while another session's agent works. Shown only when the project has a worktree.
 */

import { ChevronDown, FolderGit2, GitBranch, Pin } from "lucide-react";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { WorkbenchFolder } from "@/lib/session-worktree";

interface Props {
  folders: WorkbenchFolder[];
  /** The folder the workbench is in. */
  current: string | null;
  /** Set when the user chose a folder instead of following the session. */
  pinned: string | null;
  /** A folder key to pin, or null to follow the shown session. */
  onChange: (folder: string | null) => void;
  /** Folders with unsaved editor changes. */
  dirty?: ReadonlySet<string>;
}

export function folderLabel(folder: WorkbenchFolder | undefined): string {
  return folder?.branch ?? "Main checkout";
}

/** The trigger's short form: Cairn's own `cairn/` branch prefix says nothing in a narrow bar. */
function shortLabel(folder: WorkbenchFolder): string {
  return folder.branch ? folder.branch.replace(/^cairn\//, "") : "Main checkout";
}

export function WorkbenchFolderSwitch({ folders, current, pinned, onChange, dirty }: Props) {
  if (folders.length < 2) return null;
  const shown = folders.find((f) => f.key === current) ?? folders[0];
  return (
    <DropdownMenu>
      <Tooltip content={pinned ? "Workbench folder (pinned)" : "Workbench folder (follows the session)"} side="bottom">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Workbench folder: ${folderLabel(shown)}${pinned ? ", pinned" : ""}`}
            className="flex items-center gap-1 min-w-[6.5rem] max-w-[14rem] flex-shrink px-2 py-1 rounded text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)] transition-colors"
          >
            {shown.branch ? <GitBranch size={12} className="flex-shrink-0" aria-hidden /> : <FolderGit2 size={12} className="flex-shrink-0" aria-hidden />}
            <span className={cn("truncate", shown.branch && "font-mono")}>{shortLabel(shown)}</span>
            {pinned && <Pin size={10} className="flex-shrink-0 text-[var(--accent)]" aria-hidden />}
            <ChevronDown size={11} className="flex-shrink-0 text-[var(--text-tertiary)]" aria-hidden />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>The tree, editor, Diff, Git and shell work in</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!pinned} onSelect={() => onChange(null)} className="items-start py-2">
          <span>
            <span className="block text-[var(--text-primary)]">Follow the session</span>
            <span className="block text-2xs text-[var(--text-tertiary)]">The folder of the session shown in the agent pane.</span>
          </span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {folders.map((f) => (
          <DropdownMenuCheckboxItem
            key={f.key}
            checked={f.key === shown.key && !!pinned}
            onSelect={() => onChange(f.key)}
            className="items-start py-2"
          >
            <span className="min-w-0">
              <span className={cn("flex items-center gap-1.5 text-[var(--text-primary)]", f.branch && "font-mono")}>
                <span className="truncate">{folderLabel(f)}</span>
                {f.key === shown.key && !pinned && <span className="font-sans text-2xs text-[var(--text-tertiary)]">current</span>}
                {dirty?.has(f.key) && <span className="font-sans text-2xs text-[var(--accent)]">unsaved</span>}
              </span>
              <span className="block truncate text-2xs text-[var(--text-tertiary)]">
                {f.branch ? f.sessions.join(", ") : "Your own working copy"}
              </span>
            </span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
