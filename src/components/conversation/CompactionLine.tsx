"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ConversationToolCall } from "@/lib/conversation/message";
import { formatCompactWithMillion } from "../../../shared/format/number";
import { MarkdownContent } from "./MarkdownContent";

/** Where the older part of a conversation was replaced by a summary for the model. Opens to the summary. */
export function CompactionLine({ entry }: { entry: ConversationToolCall }) {
  const [open, setOpen] = useState(false);
  if (entry.running) {
    return <div className="flex items-center gap-1.5 py-0.5 text-xs text-[var(--text-tertiary)]"><Spinner size={9} tone="accent" />Summarising earlier conversation…</div>;
  }
  // Stopped or failed: the turn carries on with the whole conversation.
  if (!entry.ok || !entry.output) {
    return <div className="py-0.5 text-xs text-[var(--text-tertiary)]">Couldn&apos;t summarise the earlier conversation</div>;
  }
  const tokens = Number(entry.args?.tokensBefore ?? 0);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={cn("flex items-center gap-1 rounded py-0.5 text-left text-xs text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)]", FOCUS_RING)}
      >
        <Chevron size={11} className="shrink-0" />
        Earlier conversation summarised{tokens > 0 && ` · was ${formatCompactWithMillion(tokens)} tokens`}
      </button>
      {open && (
        <div className="mt-1 max-h-[300px] overflow-y-auto overscroll-contain rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          <p className="mb-2 text-xs text-[var(--text-tertiary)]">This is what the model now has of the older messages. Yours are all still here.</p>
          <MarkdownContent content={entry.output} />
        </div>
      )}
    </div>
  );
}
