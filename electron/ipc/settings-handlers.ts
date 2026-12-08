/**
 * Cairn — IPC handlers for the cached settings channels.
 *
 * `app:{get,save}{AiSettings,AgentSettings,Theme,FontScale}` — these mirror the
 * localStorage-persisted values on the renderer side; the cached copy here lives
 * in `userData/config-cache.json` (handled by `electron/lib/config-cache.ts`)
 * so a fresh launch can read AI/theme settings before any IPC round-trip.
 *
 * Extracted from the god-file `ipc/handlers.ts` (P2 of the cleanup plan).
 */

import { registerContractHandle } from "./registry";
import { handle } from "./result-helpers";
import { saveCachedConfig, getCachedConfig } from "../lib/config-cache";
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { errMsg } from "../host-shared/errors";
import { resolveChatApprovalPolicy } from "../../shared/agent/chat-approval";
import { globalChatApprovalPolicy, setEngineChatApprovalPolicy } from "./engine/permissions";

export function registerSettingsHandlers(): void {
  registerContractHandle("app:getAiSettings", () => handle(() => getCachedConfig().aiConfig || null));
  registerContractHandle("app:saveAiSettings", (_e, { config }) => handle(() => {
    // Compare with the policy last applied, not the saved one: a failed write must not hide the next change.
    const previous = globalChatApprovalPolicy();
    saveCachedConfig("ai", config);
    const policy = resolveChatApprovalPolicy(config.chatApprovalPolicy);
    if ("chatApprovalPolicy" in config && policy !== previous) setEngineChatApprovalPolicy(policy);
    return { ok: true };
  }));
  registerContractHandle("app:getAgentSettings", () => handle(() => getCachedConfig().agentConfig || null));
  registerContractHandle("app:saveAgentSettings", (_e, { config }) => handle(() => {
    saveCachedConfig("agent", config);
    return { ok: true };
  }));
  registerContractHandle("app:getTheme", () => handle(() => getCachedConfig().theme || null));
  registerContractHandle("app:saveTheme", (_e, { theme }) => handle(() => {
    saveCachedConfig("theme", theme);
    return { ok: true };
  }));
  registerContractHandle("app:getFontScale", () => handle(() => getCachedConfig().fontScale ?? null));
  registerContractHandle("app:saveFontScale", (_e, { fontScale }) => handle(() => {
    saveCachedConfig("fontScale", fontScale);
    return { ok: true };
  }));
  registerContractHandle("app:getEmbeddingsSettings", () => handle(() => getCachedConfig().embeddingsConfig ?? null));
  registerContractHandle("app:saveEmbeddingsSettings", (_e, { config }) => handle(() => {
    saveCachedConfig("embeddings", config);
    return { ok: true };
  }));

  // ── Retired on-device engine leftovers ──────────────────────────────
  // Cairn no longer ships LLM inference, so GGUFs/binaries downloaded by
  // older builds sit orphaned under userData. Size probe + opt-in delete
  // (Settings → Data). Embeddings live elsewhere and are never touched.
  const llmLeftoverDirs = () => {
    const userData = app.getPath("userData");
    return [path.join(userData, "llama-models"), path.join(userData, "llama-bin")];
  };
  const walkSize = (dir: string, out: Array<{ name: string; bytes: number }>): number => {
    let total = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      try {
        if (e.isDirectory()) {
          total += walkSize(full, out);
        } else {
          const bytes = fs.statSync(full).size;
          total += bytes;
          out.push({ name: path.relative(path.join(app.getPath("userData")), full), bytes });
        }
      } catch { /* ignore unreadable entries */ }
    }
    return total;
  };
  registerContractHandle("app:llmLeftovers", () => handle(() => {
    const files: Array<{ name: string; bytes: number }> = [];
    let bytes = 0;
    for (const dir of llmLeftoverDirs()) bytes += walkSize(dir, files);
    files.sort((a, b) => b.bytes - a.bytes);
    return { bytes, files };
  }));
  registerContractHandle("app:clearLlmLeftovers", () => handle(() => {
    const files: Array<{ name: string; bytes: number }> = [];
    let bytes = 0;
    for (const dir of llmLeftoverDirs()) bytes += walkSize(dir, files);
    // rmSync(force) already ignores missing paths, so any throw here is a
    // real failure (permissions, locked files) — surface it instead of
    // reporting a full reclaim. The row stays visible for retry.
    const failures: string[] = [];
    for (const dir of llmLeftoverDirs()) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (e) {
        failures.push(`${dir}: ${errMsg(e)}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(`Could not remove some model files: ${failures.join("; ")}`);
    }
    return { reclaimedBytes: bytes };
  }));
}
