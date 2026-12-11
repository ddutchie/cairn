"use client";

import { useRef, useState } from "react";
import { ArrowLeft, FolderOpen, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { JoinWorkspaceDialog } from "@/components/settings/JoinWorkspaceDialog";
import { Shell } from "./shared";

interface Props {
  chosenFolder: string | null;
  submitting: boolean;
  onChoose: () => void;
  onBack?: () => void;
}

export function StepChooseFolder({ chosenFolder, submitting, onChoose, onBack }: Props) {
  const [joinOpen, setJoinOpen] = useState(false);
  const joinButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <Shell step="choose-folder">
      <div className="w-full max-w-sm bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--text-primary)] mb-1">
            Choose a workspace folder
          </h2>
          <p className="text-xs text-[var(--text-tertiary)] leading-relaxed">
            This is where Cairn will save your notes as Markdown files and store project data.
            Pick a folder on this computer that you can find easily, like Documents. To use Cairn on
            other devices too, turn on sync in Settings → Device sync once you&apos;re set up.
          </p>
        </div>

        {chosenFolder && (
          <div className="flex items-center gap-2 bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2">
            <FolderOpen size={14} className="text-[var(--accent)] shrink-0" />
            <span className="text-xs text-[var(--text-secondary)] font-mono truncate">
              {chosenFolder}
            </span>
          </div>
        )}

        <Button
          type="button"
          variant="accent"
          size="md"
          className="w-full"
          disabled={submitting}
          onClick={onChoose}
        >
          <FolderOpen size={14} />
          {submitting ? "Opening…" : "Choose folder"}
        </Button>

        <Button
          ref={joinButtonRef}
          type="button"
          variant="ghost"
          size="sm"
          className="w-full"
          disabled={submitting}
          onClick={() => setJoinOpen(true)}
        >
          <Users size={12} />
          Join a workspace from another computer
        </Button>

        {onBack && (
          <button
            type="button"
            onClick={onBack}
            // Going back while a folder opens would be undone when it finishes.
            disabled={submitting}
            className="self-center flex items-center gap-1.5 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors disabled:opacity-50 disabled:pointer-events-none"
          >
            <ArrowLeft size={12} />
            Back
          </button>
        )}
      </div>
      <JoinWorkspaceDialog open={joinOpen} onClose={() => setJoinOpen(false)} returnFocusRef={joinButtonRef} />
    </Shell>
  );
}
