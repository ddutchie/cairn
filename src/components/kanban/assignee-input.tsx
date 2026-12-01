"use client";

/**
 * The assignee field of a card: free text, with People suggested as you type.
 * Picking a person also makes them the card's owner; typing other text (or
 * clearing the field) drops that link. Free text stays free: agents put their
 * own labels here and no person is made for them.
 */
import React, { useEffect, useId, useMemo, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/ui/icon-button";
import { X } from "lucide-react";
import { PersonAvatar } from "@/components/people/PersonAvatar";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import type { TaskCard } from "@/types";
import type { PersonSummary } from "../../../shared/types/people-view";

const MAX_SUGGESTIONS = 8;

/**
 * The person `text` names in full (any case), so typing a whole name links it
 * like picking does. `preferId` wins; otherwise a shared name links nobody.
 */
export function personNamed(people: readonly PersonSummary[], workspaceId: string, text: string, preferId?: string): PersonSummary | undefined {
  const q = text.trim().toLowerCase();
  const matches = people.filter((p) => p.workspaceId === workspaceId && p.name.toLowerCase() === q);
  return matches.find((p) => p.id === preferId) ?? (matches.length === 1 ? matches[0] : undefined);
}

/** People whose name or alias contains `query`, "me" first, then by name. */
export function suggestPeople(people: readonly PersonSummary[], query: string): PersonSummary[] {
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => !q || [p.name, ...p.aliases].some((n) => n.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS);
}

export function AssigneeInput({ id, value, workspaceId, placeholder, onType, onPick, onBlur, onEnter }: {
  id?: string;
  value: string;
  /** Only people of the card's workspace can own it. */
  workspaceId: string;
  placeholder?: string;
  onType: (text: string) => void;
  onPick: (person: PersonSummary) => void;
  onBlur?: () => void;
  /** Enter with no suggestion highlighted. */
  onEnter?: () => void;
}) {
  const people = useCairnStore((s) => s.people);
  const loadPeople = useCairnStore((s) => s.loadPeople);

  const [open, setOpen] = useState(false);
  // Opening the field lists everyone; only what is typed after that narrows it.
  const [typed, setTyped] = useState(false);
  /** Arrow-key highlight; -1 until used, so Enter keeps free text. */
  const [arrowed, setArrowed] = useState(-1);
  const listId = useId();

  const suggestions = useMemo(
    () => suggestPeople(people.filter((p) => p.workspaceId === workspaceId), typed ? value : ""),
    [people, workspaceId, typed, value],
  );
  const shown = open && suggestions.length > 0;
  // A name typed in full is highlighted, so Enter links that person; not one two people share.
  const named = typed ? personNamed(people, workspaceId, value) : undefined;
  const exact = named ? suggestions.findIndex((p) => p.id === named.id) : -1;
  const active = !shown ? -1 : arrowed >= 0 ? Math.min(arrowed, suggestions.length - 1) : exact;
  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = active >= 0 ? `${listId}-${active}` : undefined;
  // Reloaded each time the list opens, so it can't offer a name changed elsewhere.
  useEffect(() => { if (open) void loadPeople(); }, [open, loadPeople]);
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const close = () => { setOpen(false); setTyped(false); setArrowed(-1); };
  const pick = (p: PersonSummary) => { onPick(p); close(); };

  return (
    <Popover open={shown}>
      <PopoverAnchor asChild>
        <Input
          id={id}
          value={value}
          role="combobox"
          aria-label="Assignee"
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          placeholder={placeholder}
          className="px-2 text-xs"
          onChange={(e) => { onType(e.target.value); setOpen(true); setTyped(true); setArrowed(-1); }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => { close(); onBlur?.(); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!shown) { setOpen(true); return; }
              const n = suggestions.length;
              setArrowed(e.key === "ArrowDown" ? (active + 1) % n : (active <= 0 ? n : active) - 1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (active >= 0) pick(suggestions[active]);
              else { close(); onEnter?.(); }
            } else if (e.key === "Escape" && shown) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        matchTriggerWidth
        className="max-h-64 min-w-[11rem] overflow-y-auto p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => { if ((e.target as HTMLElement | null)?.closest?.("input[role=combobox]")) e.preventDefault(); }}
      >
        <ul id={listId} role="listbox" aria-label="People">
          {suggestions.map((p, i) => (
            <li
              key={p.id} id={optionId(i)} role="option" aria-selected={i === active}
              // Keep focus in the field: a mouse press here must not blur it before the pick lands.
              onMouseDown={(e) => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => setArrowed(i)}
              className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs", i === active ? "bg-[var(--accent-dim)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]")}
            >
              <PersonAvatar name={p.name} isMe={p.isMe} size="xs" />
              <span className="min-w-0 truncate">{p.name}</span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The card detail's assignee: saves on pick, Enter or leaving the field, and
 * only when the text changed, so opening a card never drops its owner.
 */
export function CardAssigneeField({ card, onUpdateCard }: {
  card: TaskCard;
  onUpdateCard: (cardId: string, patch: Partial<TaskCard>) => void;
}) {
  const saved = card.assignee ?? "";
  const [draft, setDraft] = useState(saved);
  // Follow changes from elsewhere (an agent claim, a rename).
  const [synced, setSynced] = useState(saved);
  if (synced !== saved) {
    setSynced(saved);
    setDraft(saved);
  }
  // The owner, when the text shows someone (or something) else.
  const ownerName = useCairnStore((s) => (card.ownerPersonId ? s.people.find((p) => p.id === card.ownerPersonId)?.name : undefined));
  const people = useCairnStore((s) => s.people);

  const commit = () => {
    const text = draft.trim();
    if (text === saved.trim()) return;
    const person = personNamed(people, card.workspaceId, text, card.ownerPersonId);
    const next = person?.name ?? text;
    setDraft(next);
    onUpdateCard(card.id, { assignee: next || undefined, ownerPersonId: person?.id });
  };

  return (
    <>
      <AssigneeInput
        id="card-detail-assignee"
        value={draft}
        workspaceId={card.workspaceId}
        placeholder="Unassigned"
        onType={setDraft}
        onPick={(p) => {
          setDraft(p.name);
          setSynced(p.name);
          onUpdateCard(card.id, { assignee: p.name, ownerPersonId: p.id });
        }}
        onBlur={commit}
        onEnter={commit}
      />
      {ownerName && ownerName !== saved && (
        <div className="mt-1 flex items-center gap-1 text-xs text-[var(--text-tertiary)]">
          <p className="min-w-0 flex-1 truncate" title={ownerName}>Owner: {ownerName}</p>
          <IconButton
            label="Remove owner"
            onClick={() => onUpdateCard(card.id, { ownerPersonId: undefined })}
            className="size-auto text-[var(--text-tertiary)] hover:text-[var(--danger)]"
          >
            <X size={9} />
          </IconButton>
        </div>
      )}
    </>
  );
}
