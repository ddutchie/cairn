"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, FolderOpen, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Spinner } from "@/components/ui/spinner";
import { SettingsRow } from "./shared";
import { JoinWorkspaceDialog } from "./JoinWorkspaceDialog";
import { appClient } from "@/lib/ipc/app";
import { errorMessage } from "@/lib/ipc/client";
import type { KnownWorkspace } from "../../../shared/types/app";

/** The last part of a folder path, for a workspace that never recorded a name. */
function folderName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/**
 * Settings → General: the workspace folders opened on this computer, with
 * Switch for each, Open folder for another one, and Join for a workspace a
 * different computer syncs. Each workspace keeps its own folder and database;
 * switching reloads the window on the chosen one.
 */
export function WorkspaceSwitcher({
  selectAndInitWorkspace,
  currentName,
}: {
  selectAndInitWorkspace: () => Promise<string | null>;
  /** The open workspace's name; the list is read again when it changes. */
  currentName?: string;
}) {
  const [workspaces, setWorkspaces] = useState<KnownWorkspace[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const joinButtonRef = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(() => {
    appClient.listWorkspaces().then(setWorkspaces).catch((err) => setError(errorMessage(err)));
  }, []);
  // Read again after a rename, so the open workspace's new name is recorded.
  useEffect(() => {
    refresh();
  }, [refresh, currentName]);

  async function switchTo(ws: KnownWorkspace) {
    setPending(ws.path);
    setError(null);
    try {
      await appClient.switchWorkspace(ws.path);
      setOpened(true);
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      setError(errorMessage(err));
      setPending(null);
    }
  }

  async function forget(ws: KnownWorkspace) {
    setError(null);
    try {
      await appClient.forgetWorkspace(ws.path);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openFolder() {
    setPending("open-folder");
    setError(null);
    try {
      const folder = await selectAndInitWorkspace();
      if (!folder) {
        setPending(null);
        return;
      }
      setOpened(true);
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      setError(errorMessage(err));
      setPending(null);
    }
  }

  const busy = pending !== null || opened;

  return (
    <>
      <SettingsRow
        label="Workspaces on this computer"
        description="Each workspace has its own folder. Switching reloads Cairn on the one you pick."
        controlClassName="min-w-0 @sm:self-auto"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="default" size="sm" onClick={() => void openFolder()} disabled={busy}>
            {pending === "open-folder" ? <><Spinner size={12} /> Opening…</> : <><FolderOpen size={12} /> Open folder</>}
          </Button>
          <Button ref={joinButtonRef} variant="default" size="sm" onClick={() => setJoinOpen(true)} disabled={busy}>
            <Users size={12} /> Join from sync folder
          </Button>
        </div>
      </SettingsRow>

      <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg" aria-label="Workspaces on this computer">
        {workspaces.map((ws) => (
          <li key={ws.path} className="flex items-center gap-3 px-3 py-2">
            <div className="flex-1 min-w-0">
              <div className="text-sm text-[var(--text-primary)] truncate">
                {ws.name ?? folderName(ws.path)}
              </div>
              <div className="text-xs font-mono text-[var(--text-tertiary)] truncate" title={ws.path}>
                {ws.path}
              </div>
            </div>
            {ws.current ? (
              <span className="flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                <CheckCircle size={12} className="text-[var(--success)]" /> Open now
              </span>
            ) : ws.exists ? (
              <Button variant="default" size="sm" onClick={() => void switchTo(ws)} disabled={busy}>
                {pending === ws.path ? <><Spinner size={12} /> Switching…</> : "Switch"}
              </Button>
            ) : (
              <span className="text-xs text-[var(--text-tertiary)]">Folder not found</span>
            )}
            {!ws.current && (
              <IconButton label="Remove from list" size="sm" onClick={() => void forget(ws)} disabled={busy}>
                <X size={12} />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

      <JoinWorkspaceDialog
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        returnFocusRef={joinButtonRef}
      />
    </>
  );
}
