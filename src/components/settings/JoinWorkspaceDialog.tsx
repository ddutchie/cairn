"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, Cloud, FolderOpen } from "lucide-react";
import { ModalShell } from "@/components/ui/modal-shell";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { syncClient } from "@/lib/ipc/sync";
import { appClient } from "@/lib/ipc/app";
import { errorMessage } from "@/lib/ipc/client";
import type { SyncFolderWorkspace, SyncServiceName } from "../../../shared/types/sync";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The button that opened the dialog, to take focus back on close. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

/** Where to look: a sync folder on this computer, or a service set up on it (Dropbox, an S3 bucket). */
type Source = { kind: "folder"; folder: string } | { kind: "service"; service: SyncServiceName };

const SERVICE_NAMES: Record<SyncServiceName, string> = { dropbox: "Dropbox", s3: "your S3 bucket" };

const EMPTY_HINT: Record<SyncServiceName, string> = {
  dropbox:
    "No workspaces in Dropbox yet. On the other computer, sign in to Dropbox in Settings → Device sync, choose Use for this workspace and wait for it to finish syncing.",
  s3: "No workspaces in this bucket yet. On the other computer, add the same bucket and folder in Settings → Device sync, choose Use for this workspace and wait for it to finish syncing.",
};

/**
 * Join a workspace another computer (or the phone) publishes in the sync
 * folder, in Dropbox or in an S3 bucket. The joined workspace gets its own empty local folder and database,
 * next to this computer's other workspaces, and nothing is merged. Cairn
 * switches to it and reloads once its data has arrived.
 */
export function JoinWorkspaceDialog({ open, onClose, returnFocusRef }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  const [ready, setReady] = useState<SyncServiceName[]>([]);
  const [workspaces, setWorkspaces] = useState<SyncFolderWorkspace[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bumped for every folder lookup and each close, so only the newest lookup
  // in the open dialog may change what it shows.
  const scanRef = useRef(0);

  const look = useCallback(async (from: Source) => {
    const scan = ++scanRef.current;
    setSource(from);
    // Drop the last folder's list, so a lookup that's cut short (the dialog
    // closed) never leaves it showing beside this folder.
    setWorkspaces(null);
    setLoading(true);
    setError(null);
    try {
      const found =
        from.kind === "service" ? await syncClient.listServiceWorkspaces(from.service) : await syncClient.listFolderWorkspaces(from.folder);
      if (scanRef.current === scan) setWorkspaces(found);
    } catch (err) {
      if (scanRef.current === scan) {
        setWorkspaces(null);
        setError(errorMessage(err));
      }
    } finally {
      if (scanRef.current === scan) setLoading(false);
    }
  }, []);

  // Start where this workspace already syncs (a service or a folder), if anywhere.
  useEffect(() => {
    if (!open) return;
    const scan = scanRef.current;
    let cancelled = false;
    void Promise.all([
      syncClient.dropboxStatus().catch(() => null),
      syncClient.s3Status().catch(() => null),
      syncClient.getFolder().catch(() => null), // not connected: the user picks a folder
    ]).then(([dropbox, s3, f]) => {
      if (cancelled) return;
      const usable: SyncServiceName[] = [];
      if (dropbox?.signedIn) usable.push("dropbox");
      if (s3?.saved) usable.push("s3");
      setReady(usable);
      // Skip it if the user has started a lookup meanwhile.
      if (scanRef.current !== scan) return;
      if (dropbox?.connected && dropbox.signedIn) void look({ kind: "service", service: "dropbox" });
      else if (s3?.connected && s3.saved) void look({ kind: "service", service: "s3" });
      else if (f) void look({ kind: "folder", folder: f });
    });
    return () => { cancelled = true; };
  }, [open, look]);

  function close() {
    scanRef.current++;
    setLoading(false);
    setError(null);
    onClose();
  }

  async function pickFolder() {
    // A lookup still running carries on if the picker is cancelled; picking a
    // folder starts a new lookup, which supersedes it.
    try {
      const chosen = await syncClient.pickFolder();
      if (chosen) await look({ kind: "folder", folder: chosen });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function join(ws: SyncFolderWorkspace) {
    if (!source) return;
    setError(null);
    // Busy from the start, so the dialog can't be closed behind the folder picker.
    setJoiningId(ws.workspaceId);
    try {
      const target = await appClient.selectWorkspaceFolder();
      if (!target) return;
      const result =
        source.kind === "service"
          ? await syncClient.joinFromService(source.service, ws.workspaceId, target)
          : await syncClient.joinWorkspace(source.folder, ws.workspaceId, target);
      setJoined(result.name ?? ws.name ?? "the workspace");
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setJoiningId(null);
    }
  }

  const busy = joiningId !== null || joined !== null;
  const folder = source?.kind === "folder" ? source.folder : null;
  const service = source?.kind === "service" ? source.service : null;
  const sourceLabel = service ? SERVICE_NAMES[service] : (folder ?? "No sync folder chosen");

  return (
    <ModalShell
      open={open}
      onClose={close}
      dismissGuard={() => !busy}
      returnFocusRef={returnFocusRef}
      size="md"
      title="Join a workspace from another device"
      description="Pick a workspace another device syncs, then an empty folder on this computer to keep it in."
    >
      <div className="px-5 py-4 space-y-4">
        <p className="text-sm text-[var(--text-secondary)]">
          The workspace gets its own folder on this computer, next to your other workspaces. Nothing is merged, and
          you can switch between them in Settings.
        </p>

        <div className="flex items-center gap-2">
          <span className="flex-1 min-w-0 text-xs font-mono text-[var(--text-tertiary)] truncate" title={folder ?? undefined}>
            {sourceLabel}
          </span>
          {ready
            .filter((s) => s !== service)
            .map((s) => (
              <Button key={s} variant="default" size="sm" onClick={() => void look({ kind: "service", service: s })} disabled={busy}>
                <Cloud size={12} /> Look in {SERVICE_NAMES[s]}
              </Button>
            ))}
          <Button variant="default" size="sm" onClick={() => void pickFolder()} disabled={busy}>
            <FolderOpen size={12} /> {folder ? "Change" : "Choose sync folder"}
          </Button>
        </div>

        {loading && (
          <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
            <Spinner size={12} /> Looking for workspaces…
          </div>
        )}

        {!loading && workspaces && workspaces.length === 0 && (
          <p className="text-xs text-[var(--text-tertiary)]">
            {service
              ? EMPTY_HINT[service]
              : "No workspaces in this folder yet. On the other computer, connect the same folder in Settings → Device sync and wait for it to finish syncing."}
          </p>
        )}

        {!loading && workspaces && workspaces.length > 0 && (
          <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg">
            {workspaces.map((ws) => (
              <li key={ws.workspaceId} className="flex items-center gap-3 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-[var(--text-primary)] truncate">{ws.name ?? "Unnamed workspace"}</div>
                  {ws.current && <div className="text-xs text-[var(--text-tertiary)]">Open on this computer now</div>}
                </div>
                <Button
                  variant="accent"
                  size="sm"
                  disabled={busy || ws.current}
                  onClick={() => void join(ws)}
                >
                  {joiningId === ws.workspaceId ? <><Spinner size={12} /> Joining…</> : "Join"}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {joined && (
          <p className="flex items-center gap-1.5 text-xs text-[var(--success)]">
            <CheckCircle size={12} /> Joined {joined}. Opening it…
          </p>
        )}
        {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
      </div>
    </ModalShell>
  );
}
