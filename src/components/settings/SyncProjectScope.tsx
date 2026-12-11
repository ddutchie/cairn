"use client";

import React, { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { syncClient } from "@/lib/ipc/sync";
import { errorMessage } from "@/lib/ipc/client";
import type { SyncProjectScopeInfo } from "../../../shared/types/sync";

/**
 * Per-project sync: choose which projects this computer syncs. Projects left
 * out are removed from this computer only; the other devices keep them.
 */
export function SyncProjectScope({ disabled, onChanged }: { disabled?: boolean; onChanged?: () => void }) {
  const [info, setInfo] = useState<SyncProjectScopeInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = () =>
    syncClient
      .projectScope()
      .then((next) => {
        setInfo(next);
        return next;
      })
      .catch((err) => {
        setError(errorMessage(err));
        return null;
      });

  const refresh = () => {
    void load();
  };
  useEffect(refresh, []);

  const total = info?.projects.length ?? 0;
  const summary = !info
    ? "Loading projects…"
    : info.scope === null
      ? "All projects sync to this computer."
      : `${info.scope.length} of ${total} ${total === 1 ? "project syncs" : "projects sync"} to this computer.`;

  const startEditing = () => {
    if (!info) return;
    setChosen(new Set(info.scope ?? info.projects.map((p) => p.id)));
    setError(null);
    setNotice(null);
    setEditing(true);
  };

  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allChosen = !!info && info.projects.every((p) => chosen.has(p.id));
  const leaving = info ? info.projects.filter((p) => p.onThisComputer && !chosen.has(p.id)) : [];
  const narrowing = !allChosen && (info?.scope === null || leaving.length > 0);

  const save = async () => {
    if (!info) return;
    if (chosen.size === 0) {
      setError("Choose at least one project.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await syncClient.setProjectScope(allChosen ? null : info.projects.filter((p) => chosen.has(p.id)).map((p) => p.id));
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEditing(false);
      setNotice(
        result.removedProjects > 0
          ? `Removed ${result.removedProjects} ${result.removedProjects === 1 ? "project" : "projects"} from this computer. Your other devices still have ${result.removedProjects === 1 ? "it" : "them"}.`
          : "Saved. Projects you added arrive with the next sync.",
      );
      await load();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Layers size={13} className="text-[var(--accent)]" />
            Projects on this computer
          </div>
          <p className="text-xs text-[var(--text-tertiary)] mt-0.5 max-w-sm">{summary}</p>
        </div>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={startEditing} disabled={disabled || !info || total === 0}>
            Choose…
          </Button>
        )}
      </div>

      {editing && info && (
        <div className="space-y-3">
          <ul className="space-y-1.5 max-h-56 overflow-y-auto" aria-label="Projects to sync">
            {info.projects.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    aria-label={p.name}
                    checked={chosen.has(p.id)}
                    onChange={() => toggle(p.id)}
                    disabled={saving}
                  />
                  <span className="truncate">{p.name}</span>
                  {!p.onThisComputer && <span className="text-xs text-[var(--text-tertiary)]">on your other devices</span>}
                </label>
              </li>
            ))}
          </ul>
          {narrowing && (
            <p className="text-xs text-[var(--text-secondary)] max-w-md">
              {leaving.length > 0
                ? `${leaving.map((p) => p.name).join(", ")} will be removed from this computer, and their folders moved to the trash. `
                : ""}
              People, teams, meetings and your writing style stay only on devices that sync every project. Your other devices
              keep everything.
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="default" size="sm" onClick={save} disabled={saving || chosen.size === 0}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-[var(--danger)]">
          {error}
        </p>
      )}
      {notice && <p className="text-xs text-[var(--text-secondary)]">{notice}</p>}
    </div>
  );
}
