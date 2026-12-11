"use client";

import React, { useEffect, useState } from "react";
import { FolderSync, FolderOpen, AlertCircle, CheckCircle2, Cloud } from "lucide-react";
import { RefreshSpin } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { SettingsGroup, SettingsRow } from "./shared";
import { openConflictModal } from "@/lib/sync-client";
import { SyncActivityPanel } from "./SyncActivityPanel";
import { S3BucketForm } from "./S3BucketForm";
import { SyncProjectScope } from "./SyncProjectScope";

interface SyncNowResult {
  drained: number;
  seeded: number;
  peerOpsApplied: number;
  conflictCopies: number;
  connected: boolean;
}

import { syncClient } from "@/lib/ipc/sync";
import { hasElectron } from "@/lib/ipc/client";
import type { DropboxSyncStatus, S3SyncStatus, SyncServiceName } from "../../../shared/types/sync";

export function SyncSettings() {
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<SyncNowResult | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [dropbox, setDropbox] = useState<DropboxSyncStatus | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [dropboxError, setDropboxError] = useState<string | null>(null);
  const [s3, setS3] = useState<S3SyncStatus | null>(null);
  const [addingBucket, setAddingBucket] = useState(false);
  const [s3Error, setS3Error] = useState<string | null>(null);

  const refresh = () => {
    if (!hasElectron("sync")) return;
    syncClient.getFolder().then(setFolder).catch(() => {});
    syncClient.dropboxStatus().then(setDropbox).catch(() => {});
    syncClient.s3Status().then(setS3).catch(() => {});
  };
  useEffect(refresh, []);

  const onDropboxSignIn = async () => {
    if (!hasElectron("sync")) return;
    setSigningIn(true);
    setDropboxError(null);
    try {
      const result = await syncClient.dropboxSignIn();
      if (result.status === "error") setDropboxError(result.error);
    } catch (err) {
      setDropboxError(err instanceof Error ? err.message : String(err));
    } finally {
      setSigningIn(false);
      refresh();
    }
  };

  const onDropboxSignOut = async () => {
    if (!hasElectron("sync")) return;
    setBusy(true);
    try {
      await syncClient.dropboxSignOut();
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const onUseService = async (service: SyncServiceName) => {
    if (!hasElectron("sync")) return;
    const setError = service === "dropbox" ? setDropboxError : setS3Error;
    setBusy(true);
    setError(null);
    try {
      await syncClient.connectService(service);
      setLast(null);
      // Start right away instead of waiting for the next background round.
      setLast(await syncClient.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const onForgetBucket = async () => {
    if (!hasElectron("sync")) return;
    setBusy(true);
    try {
      await syncClient.s3Forget();
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const onConnect = async () => {
    if (!hasElectron("sync")) return;
    setBusy(true);
    try {
      const chosen = await syncClient.selectFolder();
      if (chosen) setFolder(chosen);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const onDisconnect = async () => {
    if (!hasElectron("sync")) return;
    await syncClient.clearFolder();
    setFolder(null);
    setLast(null);
    refresh();
  };

  // Disconnect AND delete this workspace's oplog + blobs from the shared folder.
  // Phones are told via a marker; reconnecting the same folder re-syncs it.
  const onRemove = async () => {
    if (!hasElectron("sync")) return;
    setBusy(true);
    setRemoveError(null);
    try {
      await syncClient.removeFromFolder();
      setFolder(null);
      setLast(null);
      refresh();
    } catch (err) {
      // Some files may already be gone; the folder stays connected so this can be retried.
      setRemoveError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onSyncNow = async () => {
    if (!hasElectron("sync")) return;
    setBusy(true);
    try {
      setLast(await syncClient.now());
    } finally {
      setBusy(false);
    }
  };

  const viaDropbox = !!dropbox?.connected;
  const viaS3 = !!s3?.connected;
  const viaService = viaDropbox || viaS3;
  const connected = !!folder || viaService;
  const serviceWaiting = (viaDropbox && !dropbox?.signedIn) || (viaS3 && !s3?.saved);
  const where = viaDropbox ? "Dropbox" : viaS3 ? "the bucket" : "the folder";
  const bucketLabel = s3?.saved ? `${s3.bucket}${s3.prefix ? `/${s3.prefix}` : ""}` : "";

  return (
    <SettingsGroup
      title="Mobile app sync"
      description="Syncs this workspace with your other computers and the Cairn mobile app, through Dropbox, your own S3-compatible bucket or a shared cloud folder (iCloud Drive, Syncthing). Only change logs pass through, never the database."
    >
      <SettingsRow
        label="Dropbox"
        description={
          !dropbox?.available
            ? "Not available in this version yet."
            : dropbox.signedIn
              ? `Signed in as ${dropbox.email || dropbox.displayName || "your Dropbox account"}. Cairn only uses its own folder in your Dropbox.`
              : "Sign in once on each computer. Cairn only gets its own folder in your Dropbox."
        }
      >
        {dropbox?.signedIn ? (
          <div className="flex gap-2">
            {!viaDropbox && (
              <Button variant="default" size="sm" onClick={() => onUseService("dropbox")} disabled={busy}>
                Use for this workspace
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onDropboxSignOut} disabled={busy}>
              Sign out
            </Button>
          </div>
        ) : (
          <Button variant="default" size="sm" onClick={onDropboxSignIn} disabled={!dropbox?.available || busy}>
            <Cloud size={13} className="mr-1.5" />
            {signingIn ? "Finish in your browser…" : "Sign in with Dropbox"}
          </Button>
        )}
      </SettingsRow>
      {dropboxError && (
        <p role="alert" className="text-xs text-[var(--danger)] mt-1">
          {dropboxError}
        </p>
      )}

      <SettingsRow
        label="S3-compatible storage"
        description={
          s3?.saved
            ? `Bucket ${bucketLabel} (key ending ${s3.accessKeyHint}). Your keys stay in this computer's keychain.`
            : "Your own bucket on Cloudflare R2, Backblaze B2, Supabase, Amazon S3 or MinIO. Add it once on each computer."
        }
      >
        {s3?.saved ? (
          <div className="flex gap-2">
            {!viaS3 && (
              <Button variant="default" size="sm" onClick={() => onUseService("s3")} disabled={busy}>
                Use for this workspace
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onForgetBucket} disabled={busy}>
              Forget
            </Button>
          </div>
        ) : (
          <Button variant="default" size="sm" onClick={() => setAddingBucket(true)} disabled={!s3?.available || busy || addingBucket}>
            <Cloud size={13} className="mr-1.5" />
            Add a bucket
          </Button>
        )}
      </SettingsRow>
      {addingBucket && !s3?.saved && (
        <S3BucketForm
          onSaved={() => {
            setAddingBucket(false);
            refresh();
          }}
          onCancel={() => setAddingBucket(false)}
        />
      )}
      {s3Error && (
        <p role="alert" className="text-xs text-[var(--danger)] mt-1">
          {s3Error}
        </p>
      )}

      <SettingsRow label="Shared sync folder" description="Or pick a cloud folder your phone also syncs with.">
        {folder ? (
          <Button variant="ghost" size="sm" onClick={onDisconnect} disabled={busy}>
            Disconnect
          </Button>
        ) : (
          <Button variant="default" size="sm" onClick={onConnect} disabled={busy}>
            <FolderOpen size={13} className="mr-1.5" />
            Choose folder…
          </Button>
        )}
      </SettingsRow>

      {connected && (
        <div className="mt-4 p-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] space-y-4 animate-fade-in">
          {viaService ? (
            <div className="flex items-center gap-2">
              {serviceWaiting ? (
                <AlertCircle size={14} className="text-[var(--warning)] shrink-0" />
              ) : (
                <CheckCircle2 size={14} className="text-[var(--success)] shrink-0" />
              )}
              <span className="text-sm text-[var(--text-primary)]">
                {viaDropbox
                  ? serviceWaiting
                    ? "This workspace syncs through Dropbox, which is signed out. Sign in to resume."
                    : "This workspace syncs through Dropbox."
                  : serviceWaiting
                    ? "This workspace syncs through an S3 bucket that isn't set up on this computer. Add it to resume."
                    : `This workspace syncs through ${bucketLabel}.`}
              </span>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={onDisconnect} disabled={busy}>
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <CheckCircle2 size={14} className="text-[var(--success)] shrink-0" />
              <span className="text-sm font-mono text-[var(--text-primary)] break-all select-all">{folder}</span>
            </div>
          )}

          <hr className="border-[var(--border)] opacity-30" />

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <FolderSync size={13} className="text-[var(--accent)]" />
                Sync now
              </div>
              <p className="text-xs text-[var(--text-tertiary)] mt-0.5 max-w-sm">
                Publishes this device&apos;s changes and pulls the phone&apos;s. Runs automatically in
                the background too.
              </p>
            </div>
            <Button variant="default" size="sm" onClick={onSyncNow} disabled={busy}>
              <RefreshSpin size={12} spinning={busy} className="mr-1.5" />
              Sync now
            </Button>
          </div>

          {last && last.connected && (
            <div className="grid grid-cols-3 gap-2 text-center">
              <Stat label="Sent" value={last.seeded + last.drained} />
              <Stat label="Received" value={last.peerOpsApplied} />
              <Stat label="Conflicts" value={last.conflictCopies} onClick={last.conflictCopies > 0 ? openConflictModal : undefined} />
            </div>
          )}

          {last && last.connected && last.conflictCopies > 0 && (
            <button
              type="button"
              onClick={openConflictModal}
              className="w-full text-xs font-medium text-[var(--warning)] hover:underline"
            >
              Review {last.conflictCopies} {last.conflictCopies === 1 ? "conflict" : "conflicts"}…
            </button>
          )}

          <hr className="border-[var(--border)] opacity-30" />

          <SyncProjectScope disabled={busy || serviceWaiting} />

          <hr className="border-[var(--border)] opacity-30" />

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">Disconnect and remove from {where}</div>
              <p className="text-xs text-[var(--text-tertiary)] mt-0.5 max-w-sm">
                Deletes this workspace&apos;s sync files (change log and images) from {where} and tells your other devices
                it was removed. Your workspace here is untouched. Connect {where} again to re-sync it.
              </p>
            </div>
            <ConfirmButton variant="ghost" size="sm" onConfirm={onRemove} disabled={busy} confirmLabel="Remove files?" showCancel>
              Remove…
            </ConfirmButton>
          </div>
          {removeError && (
            <p role="alert" className="text-xs text-[var(--danger)]">
              Couldn&apos;t remove the sync files: {removeError}. Sync is still connected, so you can try again.
            </p>
          )}

          <hr className="border-[var(--border)] opacity-30" />

          <SyncActivityPanel />
        </div>
      )}

      {!connected && (
        <div className="flex gap-2.5 p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] opacity-80 mt-4">
          <AlertCircle size={14} className="text-[var(--text-tertiary)] mt-0.5 shrink-0" />
          <p className="text-xs text-[var(--text-tertiary)] leading-normal">
            <strong className="text-[var(--text-secondary)]">You need the Cairn mobile app installed</strong>{" "}
            for this to do anything — Device Sync exchanges changes with your phone, not another desktop. The mobile
            app is currently a build-it-yourself companion (see the docs). Once connected, choose a cloud-synced
            folder shared with your phone: on first sync your entire existing workspace is seeded to the folder;
            after that only changes are exchanged. Conflicting edits are kept as a &quot;conflicted copy&quot;
            note — never silently lost.
          </p>
        </div>
      )}
    </SettingsGroup>
  );
}

function Stat({ label, value, onClick }: { label: string; value: number; onClick?: () => void }) {
  const inner = (
    <>
      <div className="text-lg font-bold text-[var(--text-primary)]">{value}</div>
      <div className="text-xs text-[var(--text-tertiary)]">{label}</div>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="p-2 rounded-lg border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[var(--surface-3)] hover:bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] transition-colors"
      >
        {inner}
      </button>
    );
  }
  return <div className="p-2 rounded-lg border border-[var(--border)] bg-[var(--surface-3)]">{inner}</div>;
}
