"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { ModalShell } from "@/components/ui/modal-shell";

interface DeleteNoteDialogProps {
  open: boolean;
  /** True when a template (not a note) is being deleted. */
  isTemplate: boolean;
  /** Title of the note/template, shown in the body. */
  targetTitle: string;
  onClose: () => void;
  onConfirm: () => void;
}

/** Confirmation for deleting a note or template. */
export function DeleteNoteDialog({ open, isTemplate, targetTitle, onClose, onConfirm }: DeleteNoteDialogProps) {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="sm"
      title={isTemplate ? "Delete template?" : "Delete note?"}
      footer={<>
        <DialogClose asChild>
          <Button variant="ghost" size="sm">Cancel</Button>
        </DialogClose>
        <Button variant="danger" size="sm" onClick={onConfirm}>
          <Trash2 size={13} /> Delete
        </Button>
      </>}
    >
      <div className="px-5 py-4 space-y-4">
        <p className="text-sm text-[var(--text-secondary)]">
          <strong className="text-[var(--text-primary)]">{targetTitle}</strong>{" "}
          will be permanently deleted. This cannot be undone.
        </p>
      </div>
    </ModalShell>
  );
}
