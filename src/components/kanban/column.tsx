"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { SortableContext, verticalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Plus, MoreHorizontal, Pencil, Trash2, GripVertical, ArchiveRestore, ChevronDown, ChevronRight, Gauge, Archive } from "lucide-react";
import { DatePicker } from "@/components/ui/date-picker";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator,
  ContextMenuTrigger, CONTEXT_MENU_DANGER,
} from "@/components/ui/context-menu";
import {
  DialogClose,
} from "@/components/ui/dialog";
import { ModalShell } from "@/components/ui/modal-shell";
import { KanbanCard } from "./card";
import { AssigneeInput, personNamed } from "./assignee-input";
import { useCairnStore } from "@/store";
import type { BoardColumn, TaskCard } from "@/types";
import { COLUMN_COLORS } from "@/lib/constants";
import { parseWipLimit, isAtWipLimit } from "./column-utils";
import { IconButton } from "@/components/ui/icon-button";

interface NewCardData {
  title: string;
  dueDate?: string;
  assignee?: string;
  ownerPersonId?: string;
}

interface KanbanColumnProps {
  column: BoardColumn;
  cards: TaskCard[];
  archivedCards: TaskCard[];
  onCardClick: (cardId: string) => void;
  onAddCard: (data: NewCardData) => void;
  onRename: (name: string) => void;
  onSetLimit: (limit: number | null) => void;
  onDelete: () => void;
  onRestoreCard: (cardId: string) => void;
  onArchiveAllDone?: () => void;
  isDragOver: boolean;
  isColumnDragging?: boolean;
  isHighlighted?: boolean;
}

function KanbanColumnImpl({
  column, cards, archivedCards, onCardClick, onAddCard, onRename, onSetLimit, onDelete, onRestoreCard, onArchiveAllDone, isDragOver, isColumnDragging, isHighlighted,
}: KanbanColumnProps) {
  const [isAddingCard, setIsAddingCard] = useState(false);
  const [newCardTitle, setNewCardTitle] = useState("");
  const [newCardDueDate, setNewCardDueDate] = useState("");
  const [newCardAssignee, setNewCardAssignee] = useState("");
  const [newCardOwnerId, setNewCardOwnerId] = useState<string | undefined>(undefined);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(column.name);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [limitDialogOpen, setLimitDialogOpen] = useState(false);
  const [limitValue, setLimitValue] = useState(String(column.cardLimit ?? ""));
  const [showArchived, setShowArchived] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  // The column is both draggable (reorder) and droppable (card target).
  // useSortable already registers a droppable under `column.id` on the sortable
  // node, so we must NOT add a second useDroppable with the same id — two
  // droppables sharing one id collide in dnd-kit's id-keyed registry
  // (last-write-wins), which breaks card drops onto columns. The whole column
  // wrapper is therefore the drop target.
  const {
    setNodeRef: setSortableRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: column.id, data: { column } });

  const accent = COLUMN_COLORS[column.type] ?? COLUMN_COLORS.custom;
  const atLimit = isAtWipLimit(column.cardLimit, cards.length);

  // Stable ids array for SortableContext — a fresh inline .map() each render
  // makes dnd-kit reconcile the sortable list unnecessarily.
  const cardIds = useMemo(() => cards.map((c) => c.id), [cards]);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  useEffect(() => {
    if (renaming) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRenameValue(column.name);
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renaming, column.name]);

  function commitRename() {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== column.name) onRename(trimmed);
    setRenaming(false);
  }

  function handleAddCard() {
    if (newCardTitle.trim()) {
      const typed = newCardAssignee.trim();
      const person = personNamed(useCairnStore.getState().people, column.workspaceId, typed, newCardOwnerId);
      onAddCard({
        title: newCardTitle.trim(),
        dueDate: newCardDueDate || undefined,
        assignee: person?.name ?? (typed || undefined),
        ownerPersonId: newCardOwnerId ?? person?.id,
      });
      resetNewCard();
    }
  }

  function resetNewCard() {
    setIsAddingCard(false);
    setNewCardTitle("");
    setNewCardDueDate("");
    setNewCardAssignee("");
    setNewCardOwnerId(undefined);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") handleAddCard();
    if (e.key === "Escape") resetNewCard();
  }

  return (
    <>
      <ModalShell
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        size="sm"
        title="Delete column?"
        footer={<>
          <DialogClose asChild>
            <Button variant="ghost" size="sm">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger" size="sm"
            onClick={() => { setDeleteDialogOpen(false); onDelete(); }}
          >
            <Trash2 size={13} />
            Delete column
          </Button>
        </>}
      >
          <div className="px-5 py-4 space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">
              {(() => {
                const total = cards.length + archivedCards.length;
                if (total === 0) {
                  return <><strong className="text-[var(--text-primary)]">{column.name}</strong> is empty and will be permanently deleted.</>;
                }
                return <>
                  <strong className="text-[var(--text-primary)]">{column.name}</strong> and{" "}
                  <strong className="text-[var(--text-primary)]">{total} card{total !== 1 ? "s" : ""}</strong>
                  {archivedCards.length > 0 ? ` (${archivedCards.length} archived)` : ""}{" "}
                  will be permanently deleted.
                </>;
              })()}
            </p>
          </div>
      </ModalShell>

      <ModalShell
        open={limitDialogOpen}
        onClose={() => setLimitDialogOpen(false)}
        size="sm"
        title={`WIP limit — ${column.name}`}
      >
          <div className="px-5 py-4 space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">
              Set a maximum number of cards for this column. Leave blank to remove the limit.
            </p>
            <input
              type="number"
              min={1}
              value={limitValue}
              onChange={(e) => setLimitValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onSetLimit(parseWipLimit(limitValue));
                  setLimitDialogOpen(false);
                }
                if (e.key === "Escape") setLimitDialogOpen(false);
              }}
              placeholder="Leave blank to clear"
              autoFocus
              className="w-full px-3 py-2 text-sm rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="flex justify-between gap-2">
              {column.cardLimit != null && (
                <Button
                  variant="ghost" size="sm"
                  onClick={() => { onSetLimit(null); setLimitDialogOpen(false); }}
                >
                  Clear limit
                </Button>
              )}
              <div className="flex gap-2 ml-auto">
                <DialogClose asChild>
                  <Button variant="ghost" size="sm">Cancel</Button>
                </DialogClose>
                <Button
                  variant="accent" size="sm"
                  onClick={() => {
                    onSetLimit(parseWipLimit(limitValue));
                    setLimitDialogOpen(false);
                  }}
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
      </ModalShell>

      <ContextMenu>
      <ContextMenuTrigger asChild>
      <div
        ref={setSortableRef}
        style={style}
        className={cn(
          "flex flex-col w-56 rounded-xl border flex-shrink-0 h-full transition-colors duration-150",
          isDragOver
            ? "border-[var(--accent)]/50 bg-[var(--accent-dim)]"
            : isHighlighted
            ? "border-[var(--accent)] bg-[var(--accent-dim)]"
            : "border-[var(--border)] bg-[var(--surface)]",
          isColumnDragging && "shadow-elev-3"
        )}
      >
        {/* Column header */}
        <div className="group flex items-center gap-2 px-3 py-2.5 border-b border-[var(--border)]">
          {/* Drag handle */}
          {/* eslint-disable-next-line cairn/icon-button-label -- dnd-kit drag handle: spreads its own listeners and ARIA */}
          <button
            {...attributes}
            {...listeners}
            style={{ touchAction: "none" }}
            className="opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-opacity flex-shrink-0 -ml-1 touch-none"
            tabIndex={-1}
          >
            <GripVertical size={12} />
          </button>
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: accent }} />
          {renaming ? (
            <input
              ref={renameInputRef}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setRenaming(false);
              }}
              className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-[var(--text-secondary)] outline-none border-b border-[var(--accent)]"
            />
          ) : (
            <span
              className="text-xs font-semibold text-[var(--text-secondary)] flex-1 truncate cursor-text"
              onDoubleClick={() => setRenaming(true)}
              title="Double-click to rename"
            >
              {column.name}
            </span>
          )}
          <Tooltip content="Set WIP limit">
            <button
              onClick={() => { setLimitValue(String(column.cardLimit ?? "")); setLimitDialogOpen(true); }}
              className={cn(
                "text-sm flex-shrink-0 font-mono hover:text-[var(--accent)] transition-colors cursor-pointer",
                atLimit ? "text-[var(--warning)]" : "text-[var(--text-tertiary)]"
              )}
            >
              {column.cardLimit ? `${cards.length}/${column.cardLimit}` : cards.length}
            </button>
          </Tooltip>
          <Tooltip content={atLimit ? "WIP limit reached" : "Add card"}>
            <Button
              variant="ghost" size="icon"
              className="opacity-0 group-hover:opacity-100 w-5 h-5"
              onClick={() => { if (!atLimit) setIsAddingCard(true); }}
              disabled={atLimit}
            >
              <Plus size={11} />
            </Button>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Column actions" className="size-auto opacity-0 group-hover:opacity-100 p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)] transition-all">
                <MoreHorizontal size={12} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem
                onClick={() => setRenaming(true)}
                className="flex items-center gap-2 text-xs"
              >
                <Pencil size={11} />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => { setLimitValue(String(column.cardLimit ?? "")); setLimitDialogOpen(true); }}
                className="flex items-center gap-2 text-xs"
              >
                <Gauge size={11} />
                {column.cardLimit ? `WIP limit (${column.cardLimit})` : "Set WIP limit"}
              </DropdownMenuItem>
              {column.cardLimit != null && (
                <DropdownMenuItem
                  onClick={() => onSetLimit(null)}
                  className="flex items-center gap-2 text-xs"
                >
                  <Gauge size={11} className="opacity-40" />
                  Clear WIP limit
                </DropdownMenuItem>
              )}
              {column.type === "done" && onArchiveAllDone && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={onArchiveAllDone}
                    className="flex items-center gap-2 text-xs"
                  >
                    <Archive size={11} />
                    Archive all done
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setDeleteDialogOpen(true)}
                className="flex items-center gap-2 text-xs text-[var(--danger)] focus:text-[var(--danger)]"
              >
                <Trash2 size={11} />
                Delete column
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Cards */}
        <SortableContext items={cardIds} strategy={verticalListSortingStrategy}>
          <div className="flex-1 overflow-y-auto p-2 space-y-2 min-h-[48px]">
            {cards.map((card) => (
              <KanbanCard key={card.id} card={card} onOpenCard={onCardClick} />
            ))}
            {cards.length === 0 && !isAddingCard && (
              <div
                className="flex items-center justify-center h-12 rounded-lg border border-dashed border-[var(--border)] text-sm text-[var(--text-tertiary)] cursor-pointer hover:border-[var(--accent)]/40 hover:text-[var(--accent)]/60 transition-colors"
                onClick={() => setIsAddingCard(true)}
              >
                Drop here or add card
              </div>
            )}

            {/* Archived cards section */}
            {archivedCards.length > 0 && (
              <div className="pt-1">
                <button
                  onClick={() => setShowArchived((v) => !v)}
                  className="flex items-center gap-1.5 w-full px-1 py-1 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors"
                >
                  {showArchived ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                  {archivedCards.length} archived
                </button>
                {showArchived && (
                  <div className="space-y-1.5 mt-1">
                    {archivedCards.map((card) => (
                      <ContextMenu key={card.id}>
                      <ContextMenuTrigger asChild>
                      <div
                        className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] opacity-60"
                      >
                        <span className="flex-1 text-sm text-[var(--text-secondary)] truncate" title={card.title}>{card.title}</span>
                        <IconButton
                          label="Restore card" tooltipSide="top"
                          onClick={() => onRestoreCard(card.id)}
                          className="size-auto p-0.5 text-[var(--text-tertiary)] hover:text-[var(--accent)] hover:bg-[var(--accent-dim)]"
                        >
                          <ArchiveRestore size={11} />
                        </IconButton>
                      </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        <ContextMenuItem onSelect={() => onRestoreCard(card.id)}>
                          <ArchiveRestore size={13} /> Restore card
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => onCardClick(card.id)}>
                          <Pencil size={13} /> Open card
                        </ContextMenuItem>
                      </ContextMenuContent>
                      </ContextMenu>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </SortableContext>

        {/* Add card */}
        {isAddingCard ? (
          <div className="p-2 border-t border-[var(--border)] space-y-1.5">
            <textarea
              autoFocus
              value={newCardTitle}
              onChange={(e) => setNewCardTitle(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Card title…"
              rows={2}
              className="w-full px-2.5 py-2 text-xs rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            <AssigneeInput
              value={newCardAssignee}
              workspaceId={column.workspaceId}
              placeholder="Assignee"
              onType={(text) => { setNewCardAssignee(text); setNewCardOwnerId(undefined); }}
              onPick={(person) => { setNewCardAssignee(person.name); setNewCardOwnerId(person.id); }}
              onEnter={handleAddCard}
            />
            <DatePicker
              value={newCardDueDate || undefined}
              onChange={(v) => setNewCardDueDate(v ?? "")}
              placeholder="Due date"
            />
            <div className="flex gap-1.5">
              <Button variant="accent" size="xs" onClick={handleAddCard}>Add</Button>
              <Button variant="ghost" size="xs" onClick={resetNewCard}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="p-2 border-t border-[var(--border)]">
            {atLimit ? (
              <p className="w-full text-center text-xs text-[var(--warning)] py-1">
                WIP limit reached ({column.cardLimit})
              </p>
            ) : (
              <Button
                variant="ghost" size="sm"
                className="w-full justify-start text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                onClick={() => setIsAddingCard(true)}
              >
                <Plus size={12} />
                <span className="text-xs">Add card</span>
              </Button>
            )}
          </div>
        )}
      </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem disabled={atLimit} onSelect={() => setIsAddingCard(true)}>
          <Plus size={13} /> Add card
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => setRenaming(true)}>
          <Pencil size={13} /> Rename column
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => { setLimitValue(String(column.cardLimit ?? "")); setLimitDialogOpen(true); }}>
          <Gauge size={13} /> {column.cardLimit ? `WIP limit (${column.cardLimit})` : "Set WIP limit"}
        </ContextMenuItem>
        {column.cardLimit != null && (
          <ContextMenuItem onSelect={() => onSetLimit(null)}>
            <Gauge size={13} className="opacity-40" /> Clear WIP limit
          </ContextMenuItem>
        )}
        {column.type === "done" && onArchiveAllDone && (
          <ContextMenuItem onSelect={onArchiveAllDone}>
            <Archive size={13} /> Archive all done
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => setDeleteDialogOpen(true)} className={CONTEXT_MENU_DANGER}>
          <Trash2 size={13} /> Delete column
        </ContextMenuItem>
      </ContextMenuContent>
      </ContextMenu>
    </>
  );
}

/**
 * Memoized so a board re-render (e.g. drag hover changing `overId`) only
 * re-renders columns whose props actually changed — otherwise every column
 * (and its cards) re-renders on every pointer move during a drag, causing
 * visible hitches. Relies on the board passing stable callback references
 * (see BoardColumnItem) and stable `cards` array references.
 */
export const KanbanColumn = React.memo(KanbanColumnImpl);
