"use client";

/**
 * AgentBottomTerminal — a plain interactive shell docked to the bottom of AgentView.
 *
 * - Spawns the user's login shell in the project's codeDirectory via agent:spawnShell.
 * - Reuses the existing agent:input / agent:resize / agent:data / agent:exit IPC
 *   channels so no new Electron-side plumbing is required beyond agent:spawnShell.
 * - Manages its own xterm Terminal instance (not registered in TerminalManager so
 *   AgentView's fitAll() doesn't interfere).
 * - Height is controlled by the parent via a draggable divider in AgentView.
 * - Shells belong to the workbench folder they started in (the checkout or a session worktree):
 *   the strip shows the current folder's shells, and a folder gets its first shell when the
 *   workbench first goes there. Switching back brings back that folder's shells, still running.
 */

import { registerTerminal, terminalTheme } from "@/lib/terminal-registry";
import { useEffect, useRef, useState } from "react";
import { Terminal as TerminalIcon, X, Plus, Bot } from "lucide-react";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import { agentClient } from "@/lib/ipc/agent";
import { hasElectron } from "@/lib/ipc/client";
import { folderOfPath } from "@/lib/workbench-tabs";

interface AgentBottomTerminalProps {
  cwd: string;
  /** The workbench folder `cwd` is in: the checkout or a session worktree. */
  folder?: string;
  /** Every folder the workbench knows, to place an agent's shell by its cwd. */
  folders?: readonly string[];
  /** Controlled height in px — set by the parent drag divider */
  height: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

let _shellCounter = 0;
function nextLabel() { return `Shell ${++_shellCounter}`; }

interface ShellTab {
  id: string;          // sessionId returned by spawnShell
  label: string;
  exited: boolean;
  /** Agent-owned PTY: read-only view, closing the tab never kills the process. */
  observed?: boolean;
  /** The workbench folder it runs in; null when it is in none (shown in every folder). */
  folder: string | null;
}

/** Whether a shell tab shows while the workbench is in `folder`. A folder that went away frees its shells. */
export function shellVisibleIn(tab: Pick<ShellTab, "folder">, folder: string | null, folders: readonly string[]): boolean {
  return !tab.folder || !folder || tab.folder === folder || !folders.includes(tab.folder);
}

/** Fixed width of model PTYs (see spawnShellPty) — observer tabs match it. */
const MODEL_PTY_COLS = 120;

type TermMount = { terminal: import("@xterm/xterm").Terminal; fitAddon: import("@xterm/addon-fit").FitAddon };

/** Observed tabs keep the PTY's fixed column count and only fit rows;
 *  a normal shell fits both (and reports the size to its PTY). */
function fitTerm(m: TermMount, observed: boolean) {
  if (observed) {
    const d = m.fitAddon.proposeDimensions();
    if (d && d.rows > 0) m.terminal.resize(MODEL_PTY_COLS, d.rows);
  } else {
    m.fitAddon.fit();
  }
}

// ── Component ─────────────────────────────────────────────────────────────────

const NO_FOLDERS: readonly string[] = [];

export function AgentBottomTerminal({ cwd, folder: folderProp, folders = NO_FOLDERS, height }: AgentBottomTerminalProps) {
  const fontScale = useCairnStore((s) => s.fontScale);
  const folder = folderProp ?? null;

  const [tabs, setTabs]           = useState<ShellTab[]>([]);
  const [activeId, setActiveId]   = useState<string | null>(null);
  const shownTabs = tabs.filter((t) => shellVisibleIn(t, folder, folders));

  // The agent observer is set up once: it reads the folders through a ref.
  const foldersRef = useRef(folders);
  useEffect(() => { foldersRef.current = folders; }, [folders]);
  // The shell last selected in each folder, and the folders that got their first shell.
  const activeByFolder = useRef<Map<string | null, string | null>>(new Map());
  const spawnedFolders = useRef<Set<string | null>>(new Set());
  const lastFolder = useRef(folder);

  // StrictMode guard — prevents the double-invoke of the mount effect from
  // spawning two shells. Mirrors the initStarted pattern in SessionMount.
  const spawnStarted = useRef(false);

  // Session ids of observed (agent-owned) tabs — never killed / resized / typed into.
  const observedIds = useRef<Set<string>>(new Set());

  // Agent tabs the user closed — ignore their further output.
  const dismissedIds = useRef<Set<string>>(new Set());

  // Raw output for observed (agent) tabs that arrived before their xterm mounted.
  const observedBuffers = useRef<Map<string, string>>(new Map());

  // containerRefs keyed by sessionId — the xterm Terminal mounts here
  const containerRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());

  // xterm + fitAddon instances keyed by sessionId
  const termRefs = useRef<Map<string, {
    terminal: import("@xterm/xterm").Terminal;
    fitAddon: import("@xterm/addon-fit").FitAddon;
  }>>(new Map());

  // Unmount cleanup — kill all PTY sessions, dispose terminals and observers.
  // Capture ref.current into local variables so the closure sees stable values
  // (react-hooks/exhaustive-deps warns that ref.current can change by cleanup time).
  useEffect(() => {
    const terms = termRefs.current;
    const containers = containerRefs.current;
    const observed = observedIds.current;
    return () => {
      for (const [sid] of terms) {
        const container = containers.get(sid);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (container as any)?._cleanup?.();
        if (!observed.has(sid)) agentClient.kill(sid).catch(() => {});
      }
    };
  }, []);

  // Spawn the first shell on mount — guard against StrictMode double-invoke
  useEffect(() => {
    if (!hasElectron()) return;
    if (spawnStarted.current) return;
    spawnStarted.current = true;
    spawnedFolders.current.add(folder);
    spawnShell();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The workbench moved to another folder: show its shells (its first one, the first time).
  useEffect(() => {
    const from = lastFolder.current;
    if (from === folder) return;
    lastFolder.current = folder;
    activeByFolder.current.set(from, activeId);
    const shown = tabs.filter((t) => shellVisibleIn(t, folder, folders));
    const want = activeByFolder.current.get(folder);
    const next = shown.find((t) => t.id === want) ?? shown.findLast((t) => t.folder === folder) ?? shown[shown.length - 1] ?? null;
    queueMicrotask(() => setActiveId(next?.id ?? null));
    if (hasElectron() && !spawnedFolders.current.has(folder) && !shown.some((t) => !t.observed && t.folder === folder)) {
      spawnedFolders.current.add(folder);
      void spawnShell();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a folder change only; reads the tabs as they are then
  }, [folder]);

  // Observe agent-owned terminals: list the live ones (with scrollback) on
  // mount, then follow spawn/exit. Output is buffered here until the tab's
  // xterm exists; initTerminal replays the buffer, then goes live.
  useEffect(() => {
    let cancelled = false;
    const addTab = (sessionId: string, cwd: string, scrollback = "") => {
      if (dismissedIds.current.has(sessionId)) return;
      if (scrollback) observedBuffers.current.set(sessionId, scrollback);
      const base = cwd.split(/[\\/]/).filter(Boolean).pop() ?? "shell";
      const own = folderOfPath(cwd, foldersRef.current);
      setTabs((prev) => prev.some((t) => t.id === sessionId)
        ? prev
        : [...prev, { id: sessionId, label: `Agent · ${base}`, exited: false, observed: true, folder: own }]);
    };
    const off = agentClient.onModelTerminal((e) => {
      if (e.type === "spawn") addTab(e.sessionId, e.cwd);
      else if (e.type === "data") {
        if (dismissedIds.current.has(e.sessionId)) return;
        const live = termRefs.current.get(e.sessionId);
        if (live) live.terminal.write(e.data);
        else observedBuffers.current.set(e.sessionId, (observedBuffers.current.get(e.sessionId) ?? "") + e.data);
      } else if (e.type === "exit") {
        termRefs.current.get(e.sessionId)?.terminal.writeln(`\r\n\x1b[33m[Process exited with code ${e.exitCode}]\x1b[0m`);
        setTabs((prev) => prev.map((t) => t.id === e.sessionId ? { ...t, exited: true } : t));
      }
    });
    void agentClient.modelTerminals().then((res) => {
      if (cancelled) return;
      const list = (res as { data?: Array<{ sessionId: string; cwd: string; scrollback: string }> } | undefined)?.data
        ?? (Array.isArray(res) ? res : []);
      for (const m of list) addTab(m.sessionId, m.cwd, m.scrollback);
    }).catch(() => {});
    return () => { cancelled = true; off(); };
  }, []);

  async function spawnShell() {
    try {
      const result = await agentClient.spawnShell(cwd);
      if (!result?.sessionId) return;
      const tab: ShellTab = { id: result.sessionId, label: nextLabel(), exited: false, folder };
      setTabs((prev) => [...prev, tab]);
      setActiveId(result.sessionId);
    } catch (e) {
      console.error("[AgentBottomTerminal] Failed to spawn terminal shell:", e);
    }
  }

  // Mount a new xterm terminal whenever a new tab is added
  useEffect(() => {
    for (const tab of tabs) {
      if (termRefs.current.has(tab.id)) continue; // already initialised
      const container = containerRefs.current.get(tab.id);
      if (!container) continue;
      initTerminal(tab.id, container, !!tab.observed);
    }
  }, [tabs]);

  // Refit active terminal when height, visibility, or active terminal changes
  useEffect(() => {
    if (!activeId) return;
    const fit = () => {
      const m = termRefs.current.get(activeId);
      if (m) {
        try { fitTerm(m, observedIds.current.has(activeId)); } catch { /* not yet measured */ }
      }
    };
    fit();
    // Also fit after a short delay to ensure DOM has settled
    const timer = setTimeout(fit, 100);
    return () => clearTimeout(timer);
  }, [height, activeId]);

  // Update font size when the user changes the font scale setting
  useEffect(() => {
    for (const [id, m] of termRefs.current) {
      m.terminal.options.fontSize = Math.round(11 * fontScale);
      requestAnimationFrame(() => { try { fitTerm(m, observedIds.current.has(id)); } catch { /* ok */ } });
    }
  }, [fontScale]);

  async function initTerminal(sessionId: string, container: HTMLDivElement, observed = false) {
    const { Terminal }      = await import("@xterm/xterm");
    const { FitAddon }      = await import("@xterm/addon-fit");
    const { Unicode11Addon } = await import("@xterm/addon-unicode11");

    if (termRefs.current.has(sessionId)) return; // StrictMode double-invoke guard

    const cs = getComputedStyle(document.documentElement);
    const resolvedFont = cs.getPropertyValue("--font-mono").trim()
      || "ui-monospace, 'Cascadia Code', 'Fira Code', monospace";
    const scale    = parseFloat(cs.getPropertyValue("--font-scale").trim() || "1") || 1;
    const fontSize = Math.round(11 * scale);

    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: !observed,
      disableStdin: observed,
      fontSize,
      fontFamily: resolvedFont,
      cols: observed ? MODEL_PTY_COLS : Math.max(40, Math.floor(container.offsetWidth / 8)),
      rows: Math.max(4,  Math.floor(container.offsetHeight / 17)),
      theme: terminalTheme(),
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    const unicode11 = new Unicode11Addon();
    terminal.loadAddon(unicode11);
    terminal.unicode.activeVersion = "11";

    container.innerHTML = "";
    terminal.open(container);
    registerTerminal(terminal);
    termRefs.current.set(sessionId, { terminal, fitAddon });

    if (observed) {
      observedIds.current.add(sessionId);
      // Agent PTY: replay what it printed before this tab existed, then go
      // live (later chunks are written directly by the observer effect).
      const backlog = observedBuffers.current.get(sessionId);
      if (backlog) terminal.write(backlog);
      observedBuffers.current.delete(sessionId);
    }

    // Initial fit via ResizeObserver (same pattern as SessionMount)
    const ro = new ResizeObserver(() => {
      const dims = fitAddon.proposeDimensions();
      if (dims && dims.cols > 0 && dims.rows > 0) {
        fitTerm({ terminal, fitAddon }, observed);
        ro.disconnect();
      }
    });
    ro.observe(container);
    setTimeout(() => ro.disconnect(), 2000);

    // Ongoing resize (height drag)
    const roOngoing = new ResizeObserver(() => {
      try { fitTerm({ terminal, fitAddon }, observed); } catch { /* ok */ }
    });
    roOngoing.observe(container);

    // Keystrokes → PTY
    if (!observed) terminal.onData((data: string) => {
      void agentClient.input(sessionId, data).catch(() => {});
    });

    // Resize → PTY
    if (!observed) terminal.onResize(({ cols, rows }: { cols: number; rows: number }) =>
      void agentClient.resize(sessionId, cols, rows).catch(() => {}));

    // PTY output → terminal
    const offData = agentClient.onData(
      ({ sessionId: sid, data }: { sessionId: string; data: string }) => {
        if (sid !== sessionId) return;
        terminal.write(data);
      }
    );

    // PTY exit
    const offExit = agentClient.onExit(
      ({ sessionId: sid, exitCode }: { sessionId: string; exitCode: number }) => {
        if (observed || sid !== sessionId) return;
        terminal.writeln(`\r\n\x1b[33m[Process exited with code ${exitCode}]\x1b[0m`);
        setTabs((prev) => prev.map((t) => t.id === sessionId ? { ...t, exited: true } : t));
      }
    );

    // Cleanup stored so tab close can tear down
    (container as HTMLDivElement & { _cleanup?: () => void })._cleanup = () => {
      ro.disconnect();
      roOngoing.disconnect();
      offData?.();
      offExit?.();
      terminal.dispose();
      termRefs.current.delete(sessionId);
    };
  }

  function closeTab(sessionId: string) {
    // Closing an observed tab only detaches the view; the agent still owns the shell.
    if (!observedIds.current.has(sessionId)) agentClient.kill(sessionId).catch(() => {});
    if (observedIds.current.delete(sessionId)) dismissedIds.current.add(sessionId);
    observedBuffers.current.delete(sessionId);
    const container = containerRefs.current.get(sessionId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (container as any)?._cleanup?.();
    containerRefs.current.delete(sessionId);
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== sessionId);
      // The folder's other shell (the last one) takes its place.
      const shown = next.filter((t) => shellVisibleIn(t, folder, folders));
      if (activeId === sessionId) setActiveId(shown[shown.length - 1]?.id ?? null);
      return next;
    });
  }

  return (
    <div
      className="flex flex-col bg-[var(--background)] overflow-hidden w-full"
      style={{ height }}
    >
      {/* Tab bar */}
      <div className="flex items-center gap-0 border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0 h-8 overflow-x-auto">
        <div className="flex items-center pl-2 pr-1 gap-0.5 flex-shrink-0">
          <TerminalIcon size={11} className="text-[var(--text-tertiary)]" />
        </div>

        {shownTabs.map((tab) => (
          <div
            key={tab.id}
            className={cn(
              "group flex items-center gap-1.5 px-2.5 h-full border-r border-[var(--border)] cursor-pointer flex-shrink-0 select-none",
              tab.id === activeId
                ? "bg-[var(--background)] text-[var(--text-primary)]"
                : "text-[var(--text-tertiary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-secondary)]",
            )}
            onClick={() => setActiveId(tab.id)}
          >
            {tab.observed && <Bot size={10} className="text-[var(--accent)]" />}
            <span className={cn("text-xs", tab.exited && "opacity-50")}>
              {tab.label}
            </span>
            <IconButton
              label="Close terminal"
              onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
              className="size-auto opacity-0 group-hover:opacity-100 p-0.5 hover:bg-[var(--surface-3)] transition-all text-current"
            >
              <X size={9} />
            </IconButton>
          </div>
        ))}

        {/* New tab button */}
        <IconButton
          label="New terminal"
          onClick={spawnShell}
          className="w-8 h-full text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
        >
          <Plus size={11} />
        </IconButton>
      </div>

      {/* Terminal containers — all mounted, inactive ones hidden via CSS */}
      <div className="flex-1 min-h-0 relative">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            ref={(el) => {
              containerRefs.current.set(tab.id, el);
            }}
            className={cn(
              "absolute inset-0 overflow-hidden",
              (tab.id !== activeId || !shellVisibleIn(tab, folder, folders)) && "hidden",
            )}
            style={{ background: "var(--background)" }}
          />
        ))}
        {shownTabs.length === 0 && (
          <div className="flex items-center justify-center h-full text-xs text-[var(--text-tertiary)]">
            No terminal running
          </div>
        )}
      </div>
    </div>
  );
}
