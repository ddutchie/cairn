"use client";

/**
 * DiffViewer — working tree diff for the project's codeDirectory.
 *
 * Polls `git diff HEAD` every 5 s. Features:
 *   - Collapsible file sections (chevron toggle)
 *   - Three view modes: unified · split · changes
 *     unified  — standard unified diff, context + adds + deletes
 *     split    — side-by-side old/new columns
 *     changes  — unified but context lines hidden (adds/deletes only)
 */

import { useMemo, useState, useEffect, useCallback, useRef, useDeferredValue } from "react";
import parseDiff from "parse-diff";
import { Copy, Check, FolderGit2, ChevronRight, ChevronDown } from "lucide-react";
import { RefreshSpin } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { agentClient } from "@/lib/ipc/agent";
import { hasElectron } from "@/lib/ipc/client";
import { usePalette } from "@/lib/highlight/render-hast";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { FileDiff } from "./DiffFile";
import type { ViewMode } from "./DiffFile";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl } from "@/components/ui/segmented-control";

// ── Helpers ───────────────────────────────────────────────────────────────────

const POLL_INTERVAL = 5_000;

/** Stable key for a parsed diff file — skips `/dev/null` (new/deleted files). */
function diffFileKey(file: parseDiff.File, index: number): string {
  const to   = file.to   && file.to   !== "/dev/null" ? file.to   : null;
  const from = file.from && file.from !== "/dev/null" ? file.from : null;
  return to ?? from ?? String(index);
}

const MODE_LABELS: { mode: ViewMode; label: string }[] = [
  { mode: "unified", label: "Unified" },
  { mode: "split",   label: "Split" },
  { mode: "changes", label: "Changes" },
];

// ── DiffViewer ────────────────────────────────────────────────────────────────

interface DiffViewerProps {
  cwd: string;
  /** Scroll to (and expand) this file when it is in the diff. Absolute or relative to `cwd`. */
  focusPath?: { path: string; at: number } | null;
  /**
   * The files the shown agent session wrote. When given, the diff starts on just those
   * ("This session"), with "All changes" a click away: parallel sessions share one working tree.
   */
  sessionPaths?: readonly string[] | null;
}

type DiffScope = "session" | "all";

/**
 * Whether a diff file key (repo-relative) names `path` (absolute, or relative to the repo).
 * With `cwd` (the folder the diff was read in), an absolute path must lie in a repository that
 * holds `cwd`: `/repo/a.ts` names the key `a.ts` for a diff of `/repo`, `/repo/src/a.ts` doesn't.
 */
export function diffKeyMatchesPath(key: string, path: string, cwd?: string): boolean {
  const clean = path.replace(/\\/g, "/");
  if (clean === key) return true;
  if (!clean.endsWith(`/${key}`)) return false;
  // A relative path can't say which repository it is in.
  if (!cwd || !(clean.startsWith("/") || /^[A-Za-z]:\//.test(clean))) return true;
  const root = clean.slice(0, -(key.length + 1));
  const dir = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return dir === root || dir.startsWith(`${root}/`);
}

export function DiffViewer({ cwd, focusPath, sessionPaths }: DiffViewerProps) {
  const palette = usePalette();

  const [diffText, setDiffText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const { copied, copy } = useCopyToClipboard();
  const [mode, setMode] = useState<ViewMode>("unified");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const isMounted = useRef(true);

  // Defers the diff text so that parseDiff + re-render runs at lower priority,
  // keeping the UI responsive while typing, scrolling, or interacting.
  const deferredDiffText = useDeferredValue(diffText);

  const fetchDiff = useCallback(async () => {
    if (!hasElectron()) return;
    setLoading(true);
    setError(null);
    try {
      const diff = await agentClient.gitDiff(cwd);
      if (!isMounted.current) return;
      setDiffText(diff ?? "");
      setLastRefresh(new Date());
    } catch (e) {
      if (isMounted.current) setError(String(e));
    } finally {
      if (isMounted.current) setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    isMounted.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDiff();
    const id = setInterval(fetchDiff, POLL_INTERVAL);
    return () => { isMounted.current = false; clearInterval(id); };
  }, [fetchDiff]);

  const allFiles = useMemo(() => {
    if (!deferredDiffText) return [];
    try { return parseDiff(deferredDiffText); } catch { return []; }
  }, [deferredDiffText]);

  const [scope, setScope] = useState<DiffScope>("session");
  const scoped = !!sessionPaths && scope === "session";
  const files = useMemo(() => {
    if (!scoped) return allFiles;
    return allFiles.filter((f, i) => sessionPaths!.some((p) => diffKeyMatchesPath(diffFileKey(f, i), p, cwd)));
  }, [allFiles, scoped, sessionPaths, cwd]);

  const toggleCollapse = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); } else { next.add(key); }
      return next;
    });
  }, []);

  const collapseAll = useCallback(() => {
    setCollapsed(new Set(files.map((f, i) => diffFileKey(f, i))));
  }, [files]);

  const expandAll = useCallback(() => setCollapsed(new Set()), []);

  // "View diff" on a tool call: bring that file into view, expanded.
  const listRef = useRef<HTMLDivElement>(null);
  const focusAt = focusPath?.at;
  const focusTarget = focusPath?.path;
  useEffect(() => {
    if (!focusTarget) return;
    // A file outside the session's own changes shows under "All changes".
    if (scoped && !files.some((f, i) => diffKeyMatchesPath(diffFileKey(f, i), focusTarget))
      && allFiles.some((f, i) => diffKeyMatchesPath(diffFileKey(f, i), focusTarget))) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setScope("all");
      return;
    }
    const index = files.findIndex((f, i) => diffKeyMatchesPath(diffFileKey(f, i), focusTarget));
    if (index === -1) return;
    const key = diffFileKey(files[index], index);
    setCollapsed((prev) => { if (!prev.has(key)) return prev; const next = new Set(prev); next.delete(key); return next; });
    const el = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-diff-file]") ?? []).find((node) => node.dataset.diffFile === key);
    el?.scrollIntoView({ block: "start" });
  }, [focusAt, focusTarget, files, allFiles, scoped]);

  const handleCopy = useCallback(() => {
    copy(diffText);
  }, [diffText, copy]);

  // ── Toolbar ────────────────────────────────────────────────────────────────
  const toolbar = (
    <div className="flex items-center gap-2 px-3 h-9 border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0">
      <FolderGit2 size={13} className="text-[var(--text-tertiary)] flex-shrink-0" />
      <span className="text-xs text-[var(--text-tertiary)] flex-1 truncate" title={cwd}>
        {files.length > 0
          ? `${files.length} file${files.length !== 1 ? "s" : ""} changed${scoped && allFiles.length > files.length ? ` (${allFiles.length} in all)` : ""}`
          : "Working tree diff"}
      </span>

      {sessionPaths && (
        <SegmentedControl<DiffScope>
          ariaLabel="Diff scope"
          size="sm"
          value={scope}
          onChange={setScope}
          options={[{ value: "session", label: "This session" }, { value: "all", label: "All changes" }]}
        />
      )}

      {/* View mode toggle */}
      {files.length > 0 && (
        <div className="flex items-center gap-0 border border-[var(--border)] rounded overflow-hidden flex-shrink-0">
          {MODE_LABELS.map(({ mode: m, label }) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={cn(
                "px-2 py-0.5 text-xs transition-colors border-r last:border-r-0 border-[var(--border)]",
                mode === m
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Collapse/expand all — single toggle, icon mirrors per-file state */}
      {files.length > 1 && (() => {
        const allCollapsed = files.every((f, i) => collapsed.has(diffFileKey(f, i)));
        return (
          <IconButton
            label={allCollapsed ? "Expand all" : "Collapse all"}
            onClick={allCollapsed ? expandAll : collapseAll}
            className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            {allCollapsed
              ? <ChevronRight size={13} />
              : <ChevronDown size={13} />}
          </IconButton>
        );
      })()}

      {/* Timestamp */}
      {lastRefresh && (
        <span className="text-xs text-[var(--text-tertiary)] flex-shrink-0">
          {lastRefresh.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </span>
      )}

      {/* Copy */}
      {diffText && (
        <IconButton
          label={copied ? "Copied" : "Copy patch"} tooltip={copied ? "Copied!" : "Copy patch"}
          onClick={handleCopy}
          className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </IconButton>
      )}

      {/* Refresh */}
      <IconButton
        label="Refresh"
        onClick={fetchDiff}
        disabled={loading}
        className={cn("size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)]", loading && "opacity-50 cursor-default")}
      >
        <RefreshSpin size={11} spinning={loading} />
      </IconButton>
    </div>
  );

  if (error) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        {toolbar}
        <div className="flex items-center justify-center flex-1 p-8">
          <p className="text-xs text-[var(--danger)] text-center">{error}</p>
        </div>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        {toolbar}
        <div className="flex items-center justify-center flex-1 p-8">
          <p className="text-xs text-[var(--text-tertiary)] text-center">
            {loading ? "Loading…" : scoped && allFiles.length > 0 ? "This session has no uncommitted changes" : "No uncommitted changes"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {toolbar}
      <div ref={listRef} className="flex-1 overflow-y-auto">
        {files.map((file, fi) => {
          const fileKey = diffFileKey(file, fi);
          return (
            <div key={fileKey} data-diff-file={fileKey}>
              <FileDiff
                file={file}
                fileKey={fileKey}
                collapsed={collapsed.has(fileKey)}
                onToggle={toggleCollapse}
                mode={mode}
                palette={palette}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
