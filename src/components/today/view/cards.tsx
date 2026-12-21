"use client";

/**
 * Today view: cards.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import type { TodayFyi, TodayNeedItem, TodayPrepared } from "../../../../shared/today/brief";
import type { TodayActTarget } from "../today-act-panel";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Check, Copy, ExternalLink, MessageSquare, Pencil, X } from "lucide-react";
import { useState } from "react";
import { ItemMeta, ProjectChip, openUrl } from "./primitives";

export function NeedCard({ item, focus, done, draftFor, onToggle, onAct, edited, onEdit, original }: {
  item: TodayNeedItem; focus: boolean; done: boolean; draftFor: (id?: string) => TodayPrepared | undefined;
  onToggle: () => void; onAct: (t: TodayActTarget) => void;
  edited: (draftId: string) => boolean; onEdit: (draftId: string, text: string | null) => void; original: (draftId: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const choiceDrafts = item.choices.flatMap((c) => {
    const d = draftFor(c.draftId);
    return d ? [{ choice: c, draft: d }] : [];
  });
  const decision = item.kind === "decision" && item.choices.length > 0;
  const itemDraft = draftFor(item.draftId);
  const base = {
    key: item.id, title: item.title, source: item.source, url: item.url, projectId: item.projectId,
    context: [item.body, item.why].filter(Boolean).join(" "),
    crumb: `Need you · ${decision ? "Decision" : "To do"}`,
  };
  const ask = () => onAct({ ...base, draft: itemDraft });
  return (
    <div
      className={cn(
        "rounded-lg border p-2.5 shadow-elev-1",
        focus && !done ? "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,var(--surface-2))]" : "border-[var(--border-subtle)] bg-[var(--surface-2)]",
        done && "opacity-45",
      )}
    >
      <ItemMeta kind={decision ? "Decision" : "To do"} source={item.source} age={item.age} projectId={item.projectId} since={item.since}>
        <IconButton label={done ? "Mark not done" : "Mark done"} size="sm" pressed={done} onClick={onToggle} className="-my-1 shrink-0">
          <Check size={12} />
        </IconButton>
      </ItemMeta>
      <div
        className={cn("leading-snug", focus && decision ? "font-display text-xl tracking-tight" : decision ? "text-base font-medium" : "text-sm font-medium", done && "line-through")}
      >
        {item.title}
      </div>
      {!done && (
        <>
          {item.body && <p className={cn("text-xs text-[var(--text-secondary)] leading-relaxed mt-1", !open && "line-clamp-2")}>{item.body}</p>}
          {open && item.why && (
            <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed mt-1.5">
              ↳ <b className="font-medium text-[var(--text-secondary)]">{focus ? "Why first:" : "Why:"}</b> {item.why}
            </p>
          )}
          {(item.why || (item.body && item.body.length > 140)) && (
            <button type="button" className="text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline mt-1" onClick={() => setOpen((v) => !v)}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
          {item.facts.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {item.facts.map((f) => {
                const warn = f.startsWith("⚠");
                return (
                  <span
                    key={f}
                    className={cn(
                      "text-2xs rounded-full border px-2 py-px",
                      warn ? "border-[color-mix(in_srgb,var(--warning)_50%,transparent)] text-[var(--text-primary)]" : "border-[var(--border)] text-[var(--text-secondary)]",
                    )}
                  >
                    {f}
                  </span>
                );
              })}
            </div>
          )}
          {decision && (
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {item.choices.map((c, i) => {
                const draft = draftFor(c.draftId);
                const btn = (
                  <Button
                    key={c.label}
                    size="xs"
                    variant={i === 0 ? "accent" : draft ? "outline" : "ghost"}
                    onClick={() => onAct({ ...base, key: `${item.id}:${c.label}`, answer: c.label, draft })}
                  >
                    {c.label}
                    {draft && (
                      <span className={cn("text-2xs rounded px-1 font-normal", i === 0 ? "bg-[color-mix(in_srgb,var(--background)_22%,transparent)]" : "bg-[var(--surface-3)] text-[var(--text-secondary)]")}>
                        draft
                      </span>
                    )}
                  </Button>
                );
                return draft
                  ? <Tooltip key={c.label} content={<span className="block max-w-[300px] whitespace-pre-wrap">{draft.draft.length > 280 ? `${draft.draft.slice(0, 280)}…` : draft.draft}</span>}>{btn}</Tooltip>
                  : btn;
              })}
            </div>
          )}
          <div className={cn("flex flex-wrap items-center gap-2.5", decision ? "mt-1.5" : "mt-2")}>
            {!decision && item.url && <Button size="xs" variant="outline" onClick={() => openUrl(item.url)}><ExternalLink size={11} /> Open</Button>}
            {!decision && itemDraft && (
              <Button size="xs" variant="accent" onClick={() => onAct({ ...base, draft: itemDraft })}>
                Use the draft
              </Button>
            )}
            {decision && item.url && (
              <button type="button" className="inline-flex items-center gap-1 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline" onClick={() => openUrl(item.url)}>
                <ExternalLink size={10} /> Open
              </button>
            )}
            {choiceDrafts.length > 0 && (
              <button type="button" className="inline-flex items-center gap-1 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline" onClick={() => setShowDrafts((v) => !v)}>
                <Pencil size={10} /> {showDrafts ? "Hide drafts" : choiceDrafts.length === 1 ? "Edit draft" : `Edit drafts (${choiceDrafts.length})`}
              </button>
            )}
            <button type="button" className="inline-flex items-center gap-1 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline" onClick={ask}>
              <MessageSquare size={10} /> Ask Cairn
            </button>
          </div>
          {showDrafts && (
            <div className="mt-2 space-y-2">
              {choiceDrafts.map(({ choice, draft }) => (
                <div key={draft.id}>
                  <div className="text-2xs text-[var(--text-tertiary)] mb-1">
                    For &ldquo;{choice.label}&rdquo;{draft.target ? ` · ${draft.target}` : ""}{edited(draft.id) ? " · edited" : ""}
                  </div>
                  <DraftText
                    text={draft.draft}
                    edited={edited(draft.id)}
                    onSave={(text) => onEdit(draft.id, text === original(draft.id) ? null : text)}
                    onReset={() => onEdit(draft.id, null)}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A draft's text with an Edit mode. Edits are local (per day) and replace
 * Cairn's text in Copy, Send with Cairn and the choice buttons.
 */

function DraftText({ text, edited, onSave, onReset, clamp }: {
  text: string; edited: boolean; onSave: (text: string) => void; onReset: () => void; clamp?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(text);
  const [open, setOpen] = useState(false);
  const long = clamp && (text.length > 260 || text.split("\n").length > 4);
  if (editing) {
    return (
      <div>
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
          rows={Math.min(14, Math.max(4, value.split("\n").length + 1))}
          aria-label="Edit draft"
          className={cn(
            "w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)] resize-y",
            FOCUS_RING,
          )}
          onKeyDown={(e) => {
            if (e.key === "Escape") { setValue(text); setEditing(false); }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { onSave(value); setEditing(false); }
          }}
        />
        <div className="flex gap-1.5 mt-1">
          <Button size="xs" variant="accent" onClick={() => { onSave(value); setEditing(false); }}>Save</Button>
          <Button size="xs" variant="ghost" onClick={() => { setValue(text); setEditing(false); }}>Cancel</Button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div
        className={cn(
          "border-l-2 border-[var(--accent)] bg-[var(--surface)] rounded-r-md px-2.5 py-1.5 text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap overflow-hidden",
          !open && long && "max-h-[4.7em]",
        )}
      >
        {text}
      </div>
      <div className="flex items-center gap-2.5 mt-1">
        {long && (
          <button type="button" className="text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline" onClick={() => setOpen((v) => !v)}>
            {open ? "Show less" : "Show all"}
          </button>
        )}
        <button
          type="button"
          className="inline-flex items-center gap-1 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline"
          onClick={() => { setValue(text); setEditing(true); }}
        >
          <Pencil size={10} /> Edit
        </button>
        {edited && (
          <button type="button" className="text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline" onClick={onReset}>
            Use Cairn&apos;s draft
          </button>
        )}
      </div>
    </div>
  );
}

const SEND_HINT = "Opens a panel to edit it and see where it goes. Nothing is sent until you approve the exact call there.";

export function DraftCard({ item, done, onDismiss, onAct, slot, edited, onEdit }: {
  item: TodayPrepared; done: boolean; onDismiss: () => void; onAct: (t: TodayActTarget) => void; slot?: string | null;
  edited: boolean; onEdit: (text: string | null) => void;
}) {
  const [copied, setCopied] = useState(false);
  if (done) {
    return (
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2.5 py-2 text-xs text-[var(--text-tertiary)] flex items-center gap-2">
        <span className="truncate flex-1">{item.title}</span>
        <Button size="xs" variant="ghost" onClick={onDismiss}>Restore</Button>
      </div>
    );
  }
  const kindLabel = { reply: "Reply draft", review: "Review notes", cards: "Card breakdown", note: "Note draft", other: "Draft" }[item.kind];
  const target: TodayActTarget = {
    key: item.id, title: item.title, source: item.source, url: item.url, draft: item, projectId: item.projectId,
    crumb: `Prepared for you · ${kindLabel}`,
  };
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-2)] p-2.5 shadow-elev-1">
      <ItemMeta kind={edited ? `${kindLabel} · edited` : kindLabel} source={item.target ?? item.source} projectId={item.projectId} since={item.since}>
        <IconButton label="Discard draft" size="sm" onClick={onDismiss} className="-my-1 ml-auto shrink-0"><X size={12} /></IconButton>
      </ItemMeta>
      <div className="text-sm font-medium leading-snug">{item.title}</div>
      <div className="mt-2">
        <DraftText text={item.draft} edited={edited} onSave={(t) => onEdit(t)} onReset={() => onEdit(null)} clamp />
      </div>
      <div className="flex flex-wrap gap-1.5 mt-2">
        <Tooltip content={<span className="block max-w-[260px]">{SEND_HINT}</span>}>
          <Button size="xs" variant="accent" onClick={() => onAct(target)}>
            <MessageSquare size={11} /> {item.kind === "cards" ? "Add with Cairn" : "Send with Cairn"}
          </Button>
        </Tooltip>
        <Button
          size="xs"
          variant="outline"
          onClick={() => { void navigator.clipboard.writeText(item.draft); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}
        >
          <Copy size={11} /> {copied ? "Copied" : "Copy"}
        </Button>
        {slot && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onAct({ ...target, key: `${item.id}:plan`, initialPrompt: `Plan this into my free slot today (${slot}): suggest the steps for that time as a short checklist. Don't add anything to my calendar or board.` })}
          >
            Plan in {slot.split("–")[0]} slot
          </Button>
        )}
        {item.url && <Button size="xs" variant="ghost" onClick={() => openUrl(item.url)}><ExternalLink size={11} /> Open</Button>}
      </div>
    </div>
  );
}

export function FyiRow({ item }: { item: TodayFyi }) {
  const dot = item.tone === "good" ? "var(--success)" : item.tone === "warn" ? "var(--warning)" : "var(--muted)";
  const body = (
    <>
      <span className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0" style={{ background: dot }} />
      <span className="min-w-0">
        <span className="block text-xs text-[var(--text-primary)]">{item.title}</span>
        <span className="flex gap-1.5 text-2xs text-[var(--text-tertiary)] mt-0.5 min-w-0">
          <ProjectChip projectId={item.projectId} />
          <span className="min-w-0">{[item.detail, item.source].filter(Boolean).join(" · ")}</span>
        </span>
      </span>
    </>
  );
  const cls = "flex gap-2.5 px-1 py-2 border-b border-[var(--border-subtle)] last:border-b-0 text-left w-full";
  return item.url
    ? <button type="button" className={cn(cls, "hover:bg-[var(--surface-2)] rounded-md")} onClick={() => openUrl(item.url)}>{body}</button>
    : <div className={cls}>{body}</div>;
}
