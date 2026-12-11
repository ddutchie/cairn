"use client";

import React, { createContext, useContext } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { openRef } from "@/store/open-ref";
import type { ConversationSurface } from "./conversation-surface";
import { passageFor, type Citation, type TurnSource } from "../../../shared/notes/citations";

/**
 * Citation chips in a chat reply. A `cite` link from note search
 * (`[Title › Heading](cairn://note/<id>#Heading "source")`) shows as a small
 * numbered chip: hovering it shows the passage the reply took, clicking it
 * opens the note at that heading. A Sources list ends the reply.
 *
 * A chip is marked when the reply never searched or opened that note
 * ("not read in this reply"), and disabled when the note doesn't exist.
 */

export type CitationStatus = "read" | "unread" | "missing";

export interface CitationContextValue {
  citations: readonly Citation[];
  /** Notes the reply searched or opened, or null while it streams (nothing is flagged yet). */
  sources: ReadonlyMap<string, TurnSource> | null;
  /** Ids of notes that exist now. */
  liveNoteIds: ReadonlySet<string>;
}

export const CitationContext = createContext<CitationContextValue>({ citations: [], sources: null, liveNoteIds: new Set() });

export function useCitations(): CitationContextValue {
  return useContext(CitationContext);
}

export function citationStatus(ctx: CitationContextValue, c: Citation): CitationStatus {
  if (!ctx.liveNoteIds.has(c.noteId)) return "missing";
  if (ctx.sources && !ctx.sources.has(c.noteId)) return "unread";
  return "read";
}

const STATUS_NOTE: Record<CitationStatus, string | null> = {
  read: null,
  unread: "Not read in this reply",
  missing: "This note doesn't exist",
};

function CitationTooltip({ cite, passage, status }: { cite: Citation; passage?: string; status: CitationStatus }) {
  const note = STATUS_NOTE[status];
  return (
    <div className="flex flex-col gap-1 max-w-xs py-0.5">
      <span className="font-semibold text-[var(--text-primary)]">{cite.label}</span>
      {passage && <span className="font-normal text-[var(--text-secondary)] whitespace-pre-line line-clamp-6">{passage}</span>}
      {note && <span className="font-normal text-[var(--warning)]">{note}</span>}
    </div>
  );
}

export function CitationChip({ cite, surface }: { cite: Citation; surface: ConversationSurface }) {
  const ctx = useCitations();
  const status = citationStatus(ctx, cite);
  const passage = ctx.sources ? passageFor(ctx.sources, cite) : undefined;
  const note = STATUS_NOTE[status];
  return (
    <Tooltip content={<CitationTooltip cite={cite} passage={passage} status={status} />}>
      <button
        type="button"
        data-citation={cite.n}
        aria-label={`Source ${cite.n}: ${cite.label}${note ? `. ${note}` : ""}`}
        disabled={status === "missing"}
        onClick={() => openRef({ type: "note", id: cite.noteId, heading: cite.heading }, surface)}
        className={cn(
          "inline-flex items-center justify-center align-super mx-0.5 min-w-[1.35em] h-[1.35em] px-1 rounded-full",
          "text-[10px] leading-none font-semibold tabular-nums cursor-pointer",
          "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_26%,transparent)]",
          status === "unread" && "border border-dashed border-[var(--warning)] text-[var(--warning)] bg-transparent",
          status === "missing" && "bg-[var(--surface-3)] text-[var(--text-tertiary)] cursor-not-allowed line-through",
        )}
      >
        {cite.n}
      </button>
    </Tooltip>
  );
}

/** The numbered list of sources at the end of a reply that cites notes. */
export function CitationSources({ surface }: { surface: ConversationSurface }) {
  const ctx = useCitations();
  if (ctx.citations.length === 0) return null;
  return (
    <div className="mt-2 pt-1.5 border-t border-[var(--border)]">
      <p className="text-2xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mb-1">Sources</p>
      <ol className="flex flex-col gap-0.5">
        {ctx.citations.map((c) => {
          const status = citationStatus(ctx, c);
          const note = STATUS_NOTE[status];
          return (
            <li key={c.n} className="flex items-baseline gap-1.5 text-xs">
              <span className="tabular-nums text-[var(--text-tertiary)]">{c.n}.</span>
              <button
                type="button"
                disabled={status === "missing"}
                onClick={() => openRef({ type: "note", id: c.noteId, heading: c.heading }, surface)}
                className={cn(
                  "text-left font-medium",
                  status === "missing" ? "text-[var(--text-tertiary)] line-through cursor-not-allowed" : "text-[var(--accent)] hover:underline cursor-pointer",
                )}
              >
                {c.label}
              </button>
              {note && <span className="text-2xs text-[var(--warning)]">{note}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
