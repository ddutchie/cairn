"use client";

/**
 * SpawnAgentModal — prompt editor, agent selector, and spawn action.
 *
 * `card` is optional. When omitted (ad-hoc spawn from the Agent view),
 * the task label is hidden, the prompt starts empty, and the session is
 * labelled "Ad-hoc session".
 *
 * Session types:
 *   "coding" — Cairn coding agent (structured chat, no PTY)
 *   "pty" — External PTY agent (xterm.js terminal)
 */

import { useState, useEffect, useRef } from "react";
import { Terminal, MessageSquare, AlertTriangle, GitBranch } from "lucide-react";
import { DialogClose } from "@/components/ui/dialog";
import { ModalShell } from "@/components/ui/modal-shell";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { useCairnStore } from "@/store";
import { hasElectron } from "@/lib/ipc/client";
import { useShallow } from "zustand/react/shallow";
import { id } from "@/lib/utils";
import { agentClient } from "@/lib/ipc/agent";
import { sessionClient } from "@/lib/ipc/session";
import type { TaskCard } from "@/types";
import { openCodingSession } from "@/store/coding-sessions";
import { prepareSessionFolder, wantsWorktree, worktreeTitle } from "@/lib/session-worktree";
import { Toggle } from "@/components/ui/toggle";

interface SpawnAgentModalProps {
  card?: TaskCard;
  open: boolean;
  onClose: () => void;
  /** Called after a session starts, so a containing dialog (a Board card) can close too. */
  onSpawned?: () => void;
}

export function SpawnAgentModal({ card, open, onClose, onSpawned }: SpawnAgentModalProps) {
  const {
    agents, fetchAgents, activeProjectId, projects,
    addTerminalSession, setActiveAgentTab, setView, updateProject, agentConfig,
    fetchCodingSessionHistoryForProjects,
  } = useCairnStore(useShallow((s) => ({
    agents:                  s.agents,
    fetchAgents:             s.fetchAgents,
    activeProjectId:         s.activeProjectId,
    projects:                s.projects,
    addTerminalSession:      s.addTerminalSession,
    setActiveAgentTab:       s.setActiveAgentTab,
    setView:                 s.setView,
    updateProject:           s.updateProject,
    agentConfig:             s.agentConfig,
    fetchCodingSessionHistoryForProjects: s.fetchCodingSessionHistoryForProjects,
  })));

  const project      = projects.find((p) => p.id === activeProjectId) ?? null;
  const codeDirectory = project?.codeDirectory ?? null;

  const [sessionType, setSessionType]   = useState<"coding" | "pty">("coding");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [prompt, setPrompt]             = useState("");
  const [spawning, setSpawning]         = useState(false);
  const [spawnError, setSpawnError]     = useState<string | null>(null);
  // This session in its own worktree; starts from the project's setting each time the dialog opens.
  const [newWorktree, setNewWorktree]   = useState(false);
  // The tab default is chosen once per open: a user with a default external
  // CLI (pi.dev, Claude Code, …) means that CLI, not the built-in agent.
  const tabInitialised = useRef(false);

  // Fetch agents on open
  useEffect(() => {
    if (open) fetchAgents();
  }, [open, fetchAgents]);

  // Default agent + initial prompt
  useEffect(() => {
    if (!open) return;
    const defaultAgent = agents.find((a) => a.isDefault) ?? agents[0];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (defaultAgent) setSelectedAgentId(defaultAgent.id);
    if (card) {
      const desc = card.description ? `\n\n${card.description}` : "";
      setPrompt(`Task: ${card.title}${desc}`);
    } else {
      setPrompt("");
    }
    setSpawnError(null);
  }, [open, agents, card]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset per open
    if (open) setNewWorktree(wantsWorktree(project));
    // Only on open: a project change while open keeps the user's choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const canSpawnPty = agents.length > 0 && !!codeDirectory && !!selectedAgentId && hasElectron();
  const canSpawnCoding = !!codeDirectory && hasElectron();
  const canSpawn        = sessionType === "coding" ? canSpawnCoding : canSpawnPty;

  // A default external CLI selects the External Agent tab when the modal
  // opens; switching tabs afterwards is left alone (including when the agent
  // list refreshes).
  useEffect(() => {
    if (!open) {
      tabInitialised.current = false;
      return;
    }
    if (tabInitialised.current) return;
    tabInitialised.current = true;
    setSessionType(agents.some((a) => a.isDefault) ? "pty" : "coding");
  }, [open, agents]);

  const selectedAgent = agents.find((a) => a.id === selectedAgentId);

  async function handleSpawn() {
    if (!canSpawn || !codeDirectory || !project) return;
    setSpawning(true);
    setSpawnError(null);

    const sessionId  = id();
    const taskId     = card?.id ?? id();
    const taskTitle  = card?.title ?? "Ad-hoc session";

    try {
      if (sessionType === "coding") {
        // A worktree when the project asks for one; an error here stops the spawn and is shown.
        const folder = await prepareSessionFolder(project, sessionId, worktreeTitle(taskTitle, prompt), { worktree: newWorktree });
        const now = new Date().toISOString();
        // Persist the session row to SQLite immediately
        try {
          await sessionClient.createSession({
            id: sessionId,
            projectId: project.id,
            taskTitle,
            taskId: card?.id ?? null,
            cwd: folder.cwd,
            mode: "execute",
            spawnedAt: now,
          });
        } catch (e) {
          console.error("[SpawnAgentModal] createSession IPC failed", e);
        }

        addTerminalSession({
          sessionId,
          taskId,
          taskTitle,
          agentId:       "cairn-agent",
          agentName:     "Cairn Agent",
          projectId:     project.id,
          cwd:           folder.cwd,
          status:        "running",
          exitCode:      null,
          spawnedAt:     now,
          sessionType:   "coding",
          messages:      [],
          mode:          "execute",
          initialPrompt: prompt.trim() || undefined,
        });

        // Loaded already, so this selects it synchronously before the view change.
        void openCodingSession(sessionId, { projectId: project.id });
        // Refresh the workspace's history so the new session appears in the
        // browser (a one-project fetch would replace the all-projects list).
        void fetchCodingSessionHistoryForProjects(useCairnStore.getState().projects.filter((p) => p.workspaceId === project.workspaceId).map((p) => p.id));
        onClose();
        onSpawned?.();

      } else {
        // External PTY agent
        if (!selectedAgent) return;
        const { sessionId: ptySessionId } = await agentClient.spawn({
          agentId:   selectedAgent.id,
          projectId: project.id,
          cwd:       codeDirectory,
          prompt,
          taskId,
          taskTitle,
        });
        addTerminalSession({
          sessionId:   ptySessionId,
          taskId,
          taskTitle,
          agentId:     selectedAgent.id,
          agentName:   selectedAgent.name,
          projectId:   project.id,
          cwd:         codeDirectory,
          status:      "running",
          exitCode:    null,
          spawnedAt:   new Date().toISOString(),
          sessionType: "pty",
        });
        setActiveAgentTab(ptySessionId);
        useCairnStore.getState().showRail("agent");
        onClose();
        onSpawned?.();
      }
    } catch (e) {
      setSpawnError(e instanceof Error ? e.message : String(e));
    } finally {
      setSpawning(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="md"
      title={<>
        {sessionType === "coding"
          ? <MessageSquare size={15} />
          : <Terminal size={15} />}
        {card ? "Spawn agent" : "New session"}
      </>}
      footer={<>
        <DialogClose asChild>
          <Button variant="ghost" size="sm">Cancel</Button>
        </DialogClose>
        <Button
          size="sm"
          onClick={handleSpawn}
          disabled={!canSpawn || spawning}
        >
          {sessionType === "coding" ? <MessageSquare size={13} /> : <Terminal size={13} />}
          {spawning ? "Starting…" : card ? "Spawn" : "Start"}
        </Button>
      </>}
    >
        <div className="px-5 py-4 space-y-4">

          {/* Session type toggle */}
          <div>
            <p className="text-xs font-medium text-[var(--text-tertiary)] mb-1.5">
              Agent type
            </p>
            <SegmentedControl
              ariaLabel="Agent type"
              options={[
                { value: "coding", label: "Cairn Agent", icon: <MessageSquare size={12} /> },
                { value: "pty", label: "External Agent", icon: <Terminal size={12} /> },
              ]}
              value={sessionType}
              onChange={setSessionType}
            />
            {sessionType === "coding" && (
              <p className="text-xs text-[var(--text-tertiary)] mt-1">
                Uses {agentConfig.model || "gpt-5.6-luna"} · reads/writes code + Cairn board
              </p>
            )}
          </div>

          {/* Task label — only shown when launched from a card */}
          {card && (
            <div>
              <p className="text-xs font-medium text-[var(--text-tertiary)] mb-1">Task</p>
              <p className="text-sm font-medium text-[var(--text-primary)]">{card.title}</p>
            </div>
          )}

          {/* No code directory warning */}
          {!codeDirectory && (
            <div className="flex items-start gap-2 rounded-lg p-3 bg-[color-mix(in_srgb,var(--warning,#f59e0b)_10%,transparent)] text-[var(--warning,#f59e0b)]" role="alert">
              <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
              <div className="text-xs">
                No code directory set for this project.{" "}
                <button
                  className="underline"
                  onClick={async () => {
                    if (!project) return;
                    const picked = await agentClient.pickDirectory().catch(() => null);
                    if (picked) updateProject(project.id, { codeDirectory: picked });
                  }}
                >
                  Choose folder
                </button>
              </div>
            </div>
          )}

          {/* Cairn Agent: this session on its own branch, in its own folder */}
          {sessionType === "coding" && codeDirectory && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <GitBranch size={12} className="text-[var(--text-tertiary)]" aria-hidden />
                  New worktree
                </p>
                <p className="text-xs text-[var(--text-tertiary)] mt-0.5">
                  Work on a new branch in a separate copy of the repository, so other sessions&apos; edits don&apos;t mix with this one. Merge it back from the session when it&apos;s done.
                </p>
              </div>
              <Toggle checked={newWorktree} onCheckedChange={setNewWorktree} label="New worktree" className="flex-shrink-0 mt-0.5" />
            </div>
          )}

          {/* PTY-specific: agent selector */}
          {sessionType === "pty" && (
            <>
              {agents.length === 0 ? (
                <div className="flex items-start gap-2 rounded-lg p-3 bg-[color-mix(in_srgb,var(--warning,#f59e0b)_10%,transparent)] text-[var(--warning,#f59e0b)]" role="alert">
                  <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                  <div className="text-xs">
                    No coding agents configured.{" "}
                    <button onClick={() => { onClose(); setView("settings"); }} className="underline">
                      Configure in Settings
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="text-xs font-medium text-[var(--text-tertiary)] block mb-1">
                    Agent binary
                  </label>
                  <Select
                    value={selectedAgentId}
                    onChange={setSelectedAgentId}
                    size="md"
                    className="w-full"
                    options={agents.map((a) => ({ value: a.id, label: a.isDefault ? `${a.name} (default)` : a.name }))}
                  />
                </div>
              )}
            </>
          )}

          {/* Prompt textarea */}
          <div>
            <label className="text-xs font-medium text-[var(--text-tertiary)] block mb-1">
              {sessionType === "coding" ? "Initial prompt (optional)" : "Prompt"}
            </label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && e.metaKey) handleSpawn(); }}
              rows={5}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] text-sm px-3 py-2 font-mono resize-y focus:outline-none"
              placeholder={
                sessionType === "coding"
                  ? "Describe what you want the agent to do…"
                  : "Describe the task for the agent…"
              }
            />
          </div>

          {/* Spawn error */}
          {spawnError && (
            <div className="text-xs text-[var(--danger)] rounded-lg p-2 bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]" role="alert">
              {spawnError}
            </div>
          )}
        </div>
    </ModalShell>
  );
}
