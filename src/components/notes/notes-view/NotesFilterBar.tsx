"use client";

import type { RefObject } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowPill } from "@/components/ui/overflow-pill";
import type { Tag } from "@/types";

interface NotesFilterBarProps {
  filterInputRef: RefObject<HTMLInputElement | null>;
  filter: string;
  onFilterChange: (value: string) => void;
  personaNoteCount: number;
  showPersonaNotes: boolean;
  onShowPersonaNotesChange: (show: boolean) => void;
  projectTagCount: number;
  shownProjectTags: Tag[];
  hiddenProjectTags: Tag[];
  activeTagId: string | null;
  onTagClick: (tagId: string) => void;
  tagsExpanded: boolean;
  onTagsExpandedChange: (expanded: boolean) => void;
}

/** Search input, the "show people's notes" toggle and the capped tag chips. */
export function NotesFilterBar({
  filterInputRef,
  filter,
  onFilterChange,
  personaNoteCount,
  showPersonaNotes,
  onShowPersonaNotesChange,
  projectTagCount,
  shownProjectTags,
  hiddenProjectTags,
  activeTagId,
  onTagClick,
  tagsExpanded,
  onTagsExpandedChange,
}: NotesFilterBarProps) {
  return (
    <div className="px-2 py-2 border-b border-[var(--border-subtle)]">
      <div className="relative">
        <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
        <input ref={filterInputRef} type="text" value={filter} onChange={(e) => onFilterChange(e.target.value)}
          placeholder="Filter notes..."
          className="w-full pl-7 pr-7 py-1.5 text-xs rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]" />
        {filter && (
          <IconButton
            label="Clear filter"
            onClick={() => onFilterChange("")}
            className="size-auto absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
          >
            <X size={12} />
          </IconButton>
        )}
      </div>
      {personaNoteCount > 0 && (
        <button
          type="button"
          role="switch"
          aria-checked={showPersonaNotes}
          onClick={() => onShowPersonaNotesChange(!showPersonaNotes)}
          className="mt-1.5 flex w-full items-center justify-between gap-2 rounded px-0.5 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <span>Show people&apos;s notes</span>
          <span
            aria-hidden
            className={cn(
              "h-3.5 w-6 rounded-full p-0.5 transition-colors",
              showPersonaNotes ? "bg-[var(--accent)]" : "bg-[var(--surface-3)]",
            )}
          >
            <span className={cn("block size-2.5 rounded-full bg-[var(--background)] transition-transform", showPersonaNotes && "translate-x-2.5")} />
          </span>
        </button>
      )}
      {projectTagCount > 0 && (
        <div className="mt-1.5">
          <div className="flex items-center justify-between mb-1 px-0.5">
            <span className="text-xs text-[var(--text-tertiary)]">Tags</span>
            {hiddenProjectTags.length > 0 && (
              <button
                onClick={() => onTagsExpandedChange(!tagsExpanded)}
                className="text-2xs text-[var(--accent)] hover:underline transition-colors"
              >
                {tagsExpanded ? "Show less" : `Show all ${projectTagCount}`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {shownProjectTags.map((tag) => (
              <button key={tag.id} onClick={() => onTagClick(tag.id)}
                className={cn("flex items-center gap-1 px-1.5 py-0.5 rounded text-xs border transition-colors",
                  activeTagId === tag.id
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)]"
                    : "border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]")}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tag.color }} />
                {tag.name}
              </button>
            ))}
            {hiddenProjectTags.length > 0 && (
              <OverflowPill
                count={hiddenProjectTags.length}
                names={hiddenProjectTags.map((t) => t.name)}
                onClick={() => onTagsExpandedChange(true)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
