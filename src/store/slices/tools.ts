/**
 * External Tools slice.
 *
 * Workspace-scoped MCP servers + custom HTTP services the AI chat/agent can
 * use, plus per-project attachment flags. Persisted via `toolsClient` (tools:*
 * IPC channels, (SQLite tables mcp_servers / custom_services / tool_attachments).
 *
 * This slice owns CRUD + local cache only. Tool execution happens in the
 * Electron main process during the chat/agent loop.
 */

import type { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import type {
  McpServerConfig,
  CustomServiceConfig,
  ToolAttachment,
  ToolType,
  McpToolInfo,
  RegistryMcpEntry,
  RegistryServiceEntry,
} from "@/types";
import { id } from "@/lib/utils";
import { hasElectron, reportIpcError } from "@/lib/ipc/client";
import { secretsClient, toolsClient } from "@/lib/ipc/tools";

export type { McpToolInfo };

/** Per-server tool-listing state for the Settings checklist. */
export interface McpToolsState {
  loading: boolean;
  tools: McpToolInfo[];
  /** The server's instructions (its `initialize` reply), which the agent gets in its system prompt. */
  instructions?: string;
  instructionsTokens?: number;
  error?: string;
}

export interface ToolsSlice {
  mcpServers: McpServerConfig[];
  customServices: CustomServiceConfig[];
  /** Attachments for the currently-loaded project (keyed by project on fetch). */
  toolAttachments: ToolAttachment[];
  /** Live tool listings per MCP server id, fetched lazily for the checklist. */
  mcpTools: Record<string, McpToolsState>;

  fetchTools: (workspaceId: string) => Promise<void>;
  saveMcpServer: (server: Partial<McpServerConfig>) => Promise<void>;
  deleteMcpServer: (id: string) => Promise<void>;
  saveCustomService: (service: Partial<CustomServiceConfig>) => Promise<void>;
  deleteCustomService: (id: string) => Promise<void>;

  /** Fetch (and cache) the individual tools of an MCP server for the checklist. */
  fetchMcpTools: (serverId: string) => Promise<void>;
  /** Enable/disable a single tool of an MCP server (workspace-wide). */
  setMcpToolEnabled: (serverId: string, toolName: string, enabled: boolean) => Promise<void>;
  /** Turn several of a server's tools on or off with one save (a group in Settings). */
  setMcpToolsEnabled: (serverId: string, toolNames: readonly string[], enabled: boolean) => Promise<void>;

  fetchToolAttachments: (projectId: string) => Promise<void>;
  setToolAttachment: (projectId: string, toolType: ToolType, toolId: string, enabled: boolean) => Promise<void>;
  clearToolAttachment: (projectId: string, toolType: ToolType, toolId: string) => Promise<void>;

  /**
   * Install (or re-install / update) a community-registry MCP entry into the
   * active workspace. `secrets` maps a placeholder header NAME → the real value
   * the user supplied; each is stored in the OS keychain and the header is
   * rewritten to a secret:// ref before save. Returns the installed id.
   */
  installCommunityMcp: (entry: RegistryMcpEntry, secrets?: Record<string, string>) => Promise<string>;
  /** Install (or update) a community-registry HTTP service entry. */
  installCommunityService: (entry: RegistryServiceEntry, secrets?: Record<string, string>) => Promise<string>;
}

/** Placeholder tokens in a header value that must be filled at install. */
const PLACEHOLDER_RE = /<API_KEY>|YOUR_API_KEY|<ACCESS_TOKEN>|<TOKEN>/;
export function headerNeedsSecret(value: string): boolean {
  return PLACEHOLDER_RE.test(value);
}

export const createToolsSlice: StateCreator<CairnStore, [], [], ToolsSlice> = (set, get) => ({
  mcpServers: [],
  customServices: [],
  toolAttachments: [],
  mcpTools: {},

  async fetchTools(workspaceId) {
    if (!hasElectron("tools")) return;
    try {
      const [mcpServers, customServices] = await Promise.all([
        toolsClient.listMcpServers(workspaceId),
        toolsClient.listServices(workspaceId),
      ]);
      // Guard against a late response overwriting a newer active workspace.
      if (get().activeWorkspaceId && get().activeWorkspaceId !== workspaceId) return;
      set({ mcpServers, customServices });
    } catch (err) {
      console.error("[tools] fetchTools error", err);
    }
  },

  async saveMcpServer(server) {
    if (!hasElectron("tools")) return;
    const saved = await toolsClient.saveMcpServer(server);
    set((s) => ({
      mcpServers: s.mcpServers.some((m) => m.id === saved.id)
        ? s.mcpServers.map((m) => (m.id === saved.id ? saved : m))
        : [...s.mcpServers, saved],
    }));
  },

  async deleteMcpServer(id) {
    if (!hasElectron("tools")) return;
    const prev = get().mcpServers;
    set({ mcpServers: prev.filter((m) => m.id !== id) });
    try {
      await toolsClient.deleteMcpServer(id);
    } catch (err) {
      reportIpcError(err, "Couldn't delete the MCP server");
      set({ mcpServers: prev }); // rollback so the UI stays consistent + retryable
    }
  },

  async fetchMcpTools(serverId) {
    if (!hasElectron("tools")) return;
    set((s) => ({
      mcpTools: { ...s.mcpTools, [serverId]: { ...s.mcpTools[serverId], loading: true, tools: s.mcpTools[serverId]?.tools ?? [] } },
    }));
    try {
      const res = await toolsClient.listMcpTools(serverId);
      set((s) => ({
        mcpTools: {
          ...s.mcpTools,
          [serverId]: res.ok
            ? { loading: false, tools: res.tools, instructions: res.instructions, instructionsTokens: res.instructionsTokens }
            : { loading: false, tools: [], error: res.error ?? "Failed to list tools" },
        },
      }));
    } catch (err) {
      set((s) => ({
        mcpTools: { ...s.mcpTools, [serverId]: { loading: false, tools: [], error: String(err) } },
      }));
    }
  },

  setMcpToolEnabled(serverId, toolName, enabled) {
    return get().setMcpToolsEnabled(serverId, [toolName], enabled);
  },

  async setMcpToolsEnabled(serverId, toolNames, enabled) {
    if (!hasElectron("tools")) return;
    const server = get().mcpServers.find((m) => m.id === serverId);
    if (!server) return;
    // Derive from the latest in-memory disabledTools and update state
    // synchronously, so rapid successive toggles each see the freshest array
    // (rather than a snapshot captured before an in-flight save resolves).
    const current = new Set(server.disabledTools ?? []);
    for (const toolName of toolNames) {
      if (enabled) current.delete(toolName);
      else current.add(toolName);
    }
    const next: McpServerConfig = { ...server, disabledTools: [...current] };
    set((s) => ({ mcpServers: s.mcpServers.map((m) => (m.id === serverId ? next : m)) }));
    // Persist directly (not via saveMcpServer, whose resolve replaces the whole
    // record) so a slow/out-of-order response can't clobber a newer toggle.
    try {
      await toolsClient.saveMcpServer(next);
    } catch (err) {
      reportIpcError(err, "Couldn't update the server's tools");
      if (get().activeWorkspaceId) get().fetchTools(get().activeWorkspaceId!);
    }
  },

  async saveCustomService(service) {
    if (!hasElectron("tools")) return;
    const saved = await toolsClient.saveService(service);
    set((s) => ({
      customServices: s.customServices.some((c) => c.id === saved.id)
        ? s.customServices.map((c) => (c.id === saved.id ? saved : c))
        : [...s.customServices, saved],
    }));
  },

  async deleteCustomService(id) {
    if (!hasElectron("tools")) return;
    const prev = get().customServices;
    set({ customServices: prev.filter((c) => c.id !== id) });
    try {
      await toolsClient.deleteService(id);
    } catch (err) {
      reportIpcError(err, "Couldn't delete the service");
      set({ customServices: prev }); // rollback
    }
  },

  async fetchToolAttachments(projectId) {
    if (!hasElectron("tools")) return;
    try {
      const toolAttachments = await toolsClient.listAttachments(projectId);
      // Guard against a late response overwriting a newer active project.
      if (get().activeProjectId && get().activeProjectId !== projectId) return;
      set({ toolAttachments });
    } catch (err) {
      console.error("[tools] fetchToolAttachments error", err);
    }
  },

  async setToolAttachment(projectId, toolType, toolId, enabled) {
    if (!hasElectron("tools")) return;
    const next: ToolAttachment = { projectId, toolType, toolId, enabled };
    set((s) => ({
      toolAttachments: s.toolAttachments.some((a) => a.toolType === toolType && a.toolId === toolId && a.projectId === projectId)
        ? s.toolAttachments.map((a) => (a.toolType === toolType && a.toolId === toolId && a.projectId === projectId ? next : a))
        : [...s.toolAttachments, next],
    }));
    try {
      await toolsClient.setAttachment(next);
    } catch (err) {
      reportIpcError(err, "Couldn't attach the tool");
      get().fetchToolAttachments(projectId);
    }
  },

  async clearToolAttachment(projectId, toolType, toolId) {
    if (!hasElectron("tools")) return;
    set((s) => ({
      toolAttachments: s.toolAttachments.filter(
        (a) => !(a.toolType === toolType && a.toolId === toolId && a.projectId === projectId),
      ),
    }));
    try {
      await toolsClient.clearAttachment({ projectId, toolType, toolId });
    } catch (err) {
      reportIpcError(err, "Couldn't detach the tool");
      get().fetchToolAttachments(projectId);
    }
  },

  async installCommunityMcp(entry, secrets = {}) {
    if (!hasElectron("tools")) throw new Error("Unavailable");
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) throw new Error("No active workspace");
    // Re-install onto the SAME row when this community item is already present,
    // so an update preserves the id (and its keychain-stored secrets keyed by id)
    // instead of creating a duplicate.
    const existing = get().mcpServers.find((m) => m.communityId === entry.definition.name);
    const toolId = existing?.id ?? id();

    if (entry.definition.transport === "stdio") {
      const env = await resolveInstallHeaders("mcp", toolId, entry.definition.env, secrets);
      await get().saveMcpServer({
        id: toolId,
        workspaceId,
        name: entry.definition.name,
        description: entry.definition.description,
        transport: "stdio",
        command: entry.definition.command ?? "",
        args: entry.definition.args ?? [],
        env,
        cwd: entry.definition.cwd,
        disabledTools: entry.definition.disabledTools,
        // A reinstall keeps the call timeout the user set.
        callTimeoutSec: existing?.callTimeoutSec,
        // Install DISABLED so the user reviews before it goes live.
        enabled: false,
        source: "community",
        communityId: entry.definition.name,
        version: entry.version,
      });
      return toolId;
    }
    const headers = await resolveInstallHeaders("mcp", toolId, entry.definition.headers, secrets);
    await get().saveMcpServer({
      id: toolId,
      workspaceId,
      name: entry.definition.name,
      description: entry.definition.description,
      transport: entry.definition.transport,
      baseUrl: entry.definition.baseUrl ?? "",
      headers,
      authMode: entry.definition.authMode ?? "none",
      oauthScope: entry.definition.oauthScope,
      // Reinstalling onto an existing row must not wipe OAuth fields the user
      // entered (client id / redirect URI) when the manifest omits them — prefer
      // a supplied manifest value, else keep the existing server's.
      oauthClientId: entry.definition.oauthClientId ?? (existing?.transport !== "stdio" ? existing?.oauthClientId : undefined),
      oauthRedirectUri:
        entry.definition.oauthRedirectUri ?? (existing?.transport !== "stdio" ? existing?.oauthRedirectUri : undefined),
      oauthClientIdRequired:
        entry.definition.requiresClientId ?? (existing?.transport !== "stdio" ? existing?.oauthClientIdRequired : undefined),
      disabledTools: entry.definition.disabledTools,
      callTimeoutSec: existing?.callTimeoutSec,
      // Install DISABLED so the user reviews (and, for OAuth, connects) before it goes live.
      enabled: false,
      source: "community",
      communityId: entry.definition.name,
      version: entry.version,
    });
    return toolId;
  },

  async installCommunityService(entry, secrets = {}) {
    if (!hasElectron("tools")) throw new Error("Unavailable");
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) throw new Error("No active workspace");
    const existing = get().customServices.find((c) => c.communityId === entry.definition.name);
    const toolId = existing?.id ?? id();

    const headers = await resolveInstallHeaders("service", toolId, entry.definition.headers, secrets);
    await get().saveCustomService({
      id: toolId,
      workspaceId,
      name: entry.definition.name,
      description: entry.definition.description,
      apiUrl: entry.definition.apiUrl,
      method: entry.definition.method,
      headers,
      toolDefinition: entry.definition.toolDefinition,
      baseUrl: entry.definition.baseUrl,
      operations: entry.definition.operations,
      responseKeys: entry.definition.responseKeys,
      callTimeoutSec: existing?.callTimeoutSec,
      apiKeyUrl: entry.definition.apiKeyUrl,
      authMode: entry.definition.authMode,
      oauth: entry.definition.oauth,
      enabled: false,
      source: "community",
      communityId: entry.definition.name,
      version: entry.version,
    });
    return toolId;
  },
});

/**
 * Turn a registry definition's headers into save-ready headers: for each header
 * whose value is a placeholder, store the user-supplied secret in the keychain
 * and substitute a secret:// ref. Non-placeholder headers pass through as-is.
 * A placeholder with no supplied secret is dropped (the tool installs without
 * it; the user can add it later in Settings).
 */
async function resolveInstallHeaders(
  toolType: "mcp" | "service",
  toolId: string,
  headers: Record<string, string> | undefined,
  secrets: Record<string, string>,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (headerNeedsSecret(value)) {
      const supplied = secrets[name];
      if (supplied) {
        const ref = await secretsClient.set(toolType, toolId, name, supplied);
        if (!ref) throw new Error(`Could not securely store the secret for "${name}".`);
        out[name] = ref;
      }
      // else: drop the unfilled placeholder — never persist a raw placeholder.
    } else {
      out[name] = value;
    }
  }
  return out;
}
