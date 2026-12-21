"use client";

/**
 * Today view: primitives.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import type { StackLane } from "../today-stack";
import { MarkdownContent } from "@/components/conversation/MarkdownContent";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { Tooltip } from "@/components/ui/tooltip";
import { appClient } from "@/lib/ipc/app";
import { cn, formatRelative } from "@/lib/utils";
import { NotebookText } from "lucide-react";
import { useContext, useRef, useState } from "react";
import { ProjectNames } from "./marks";

export type Lane = StackLane;

export function openUrl(url?: string) {
  if (url && /^https?:\/\//i.test(url)) void appClient.openExternal(url);
}

/** The run's closing message (what it did, what failed), behind a button so the brief stays one page. */
export function RunNote({ note, at }: { note: string; at: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={button} variant="ghost" size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog"><NotebookText size={12} /> Run notes</Button>
      <ModalShell
        open={open}
        returnFocusRef={button}
        onClose={() => setOpen(false)}
        size="md"
        scrollable
        title={<span className="flex items-center gap-2"><NotebookText size={14} className="text-[var(--text-tertiary)]" /> Run notes</span>}
        subtitle={`What Cairn said when it finished, ${formatRelative(at)}`}
      >
        <div className="text-sm text-[var(--text-secondary)]"><MarkdownContent content={note} /></div>
      </ModalShell>
    </>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

export function LegendRow({ n, label, hint, accent, onClick }: { n: number; label: string; hint?: string; accent?: boolean; onClick: () => void }) {
  return (
    <Tooltip content={hint ?? `Jump to ${label}`} side="left">
    <button
      type="button"
      onClick={onClick}
      className="grid grid-cols-[24px_1fr] items-center text-left px-1.5 py-1 rounded-md text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] min-w-0"
    >
      <span className={cn("font-display text-base tabular-nums", accent ? "text-[var(--accent)]" : "text-[var(--text-primary)]")}>{n}</span>
      <span className={cn("whitespace-nowrap", accent && "text-[var(--text-primary)]")}>{label}</span>
    </button>
    </Tooltip>
  );
}

export function DayTag({ warn, children }: { warn?: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-block max-w-[240px] truncate align-middle text-2xs rounded px-1.5 py-px",
        warn ? "bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-[var(--text-primary)]" : "bg-[var(--surface-3)] text-[var(--text-secondary)]",
      )}
    >
      {children}
    </span>
  );
}

export function LaneBox({ id, title, count, tone, note, flash, children }: {
  id: Lane; title: string; count: number; tone: string; note?: string; flash?: boolean; children: React.ReactNode;
}) {
  // An open section, not a box: the cards inside already have edges, so a second frame around them only adds noise.
  return (
    <section
      id={`today-lane-${id}`}
      className={cn(
        "rounded-lg transition-[outline]",
        flash && "outline outline-2 outline-offset-8 outline-[color-mix(in_srgb,var(--accent)_60%,transparent)]",
      )}
    >
      <div className="flex items-center gap-2 pb-2 mb-3 border-b border-[var(--border-subtle)]">
        <span className="w-3 h-2 rounded-full" style={{ background: tone }} />
        <h3 className="font-display text-base">{title}</h3>
        <span className="text-2xs tabular-nums text-[var(--text-tertiary)] bg-[var(--surface-3)] rounded-full px-1.5">{count}</span>
        {note && <span className="ml-auto text-2xs text-[var(--text-tertiary)]">{note}</span>}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

export function ProjectChip({ projectId }: { projectId?: string }) {
  const name = useContext(ProjectNames).get(projectId ?? "");
  if (!name) return null;
  return <span className="shrink-0 max-w-[12ch] truncate px-1.5 rounded bg-[var(--surface-3)] text-[var(--text-secondary)]">{name}</span>;
}

/** "Since Mon" on an item still open from an earlier day. */

function CarriedChip({ since }: { since?: string }) {
  if (!since) return null;
  const [y, m, d] = since.split("-").map(Number);
  const first = new Date(y, m - 1, d);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - first.getTime()) / 86_400_000);
  if (days < 1) return null;
  const label = days < 7 ? first.toLocaleDateString(undefined, { weekday: "short" }) : first.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <Tooltip content={`Still open: first in your brief ${days === 1 ? "yesterday" : `${days} days ago`}. Cairn checks it again on each run.`}>
      <span tabIndex={0} className="shrink-0 px-1.5 rounded border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] text-[var(--text-secondary)]">
        since {label}
      </span>
    </Tooltip>
  );
}

export function ItemMeta({ kind, source, age, projectId, since, children }: {
  kind: string; source: string; age?: string; projectId?: string; since?: string; children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5 text-2xs text-[var(--text-tertiary)] mb-1 min-w-0">
      <span className="font-medium text-[var(--text-secondary)] shrink-0">{kind}</span>
      <ProjectChip projectId={projectId} />
      <CarriedChip since={since} />
      <span className="truncate">· {source}</span>
      {age && <span className="ml-auto font-mono shrink-0">{age}</span>}
      {children}
    </div>
  );
}

export function SourceChip({ name, ok, warn, hint }: { name: string; ok?: boolean; warn?: boolean; hint?: string }) {
  const chip = (
    <span
      tabIndex={hint ? 0 : undefined}
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-2xs bg-[var(--surface)]",
        ok || warn ? "border-[var(--border)] text-[var(--text-secondary)]" : "border-dashed border-[var(--border)] text-[var(--text-tertiary)]",
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: warn ? "var(--warning)" : ok ? "var(--success)" : "var(--muted)" }} />
      {name}
    </span>
  );
  return hint ? <Tooltip content={hint}>{chip}</Tooltip> : chip;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-[var(--text-tertiary)] px-1 py-2">{children}</p>;
}
