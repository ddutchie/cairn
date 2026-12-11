/**
 * Cairn — write in a note with AI (`ai:noteWrite`, `ai:noteWriteAbort`). Wires
 * the saved AI connection, the writing style and the one-shot model call into
 * `lib/note-write.ts`, and streams reply text back to the asking window on
 * `ai:noteWrite:delta`.
 */

import { registerContractHandle, sendIpcEvent } from "./registry";
import { handle, type DbContext } from "./result-helpers";
import { abortNoteWrite, runNoteWrite, NOTE_WRITE_MAX_TOKENS, type NoteWriteDeps } from "../lib/note-write";
import { savedAiOneShotConfig } from "../lib/ai-oneshot-config";
import { getCachedConfig } from "../lib/config-cache";
import { resolveTemperatureForModel } from "../lib/model-pricing";
import { getUserStyle } from "../db/user-style-queries";
import { agentHiddenNoteIds } from "../db/people-queries";
import { runOneShot } from "../agent/index";

function noteWriteDeps(ctx: DbContext): NoteWriteDeps {
  return {
    config() {
      if (getCachedConfig().aiConfig?.aiEnabled === false) return null;
      return savedAiOneShotConfig();
    },
    isNoAiNote(noteId) {
      return agentHiddenNoteIds(ctx.db).has(noteId);
    },
    styleCheatsheet() {
      try { return getUserStyle(ctx.db)?.cheatsheet ?? null; } catch { return null; }
    },
    run({ systemPrompt, userPrompt, config, signal, onText, workspaceId, projectId }) {
      return runOneShot({
        systemPrompt,
        userPrompt,
        config,
        source: "note-ai",
        workspaceId,
        projectId,
        maxTokens: NOTE_WRITE_MAX_TOKENS,
        temperature: resolveTemperatureForModel(config.model, 0.6),
        signal,
        onText,
      });
    },
  };
}

export function registerNoteWriteHandlers(ctx: DbContext): void {
  registerContractHandle("ai:noteWrite", (e, req) =>
    handle(() => runNoteWrite(req, noteWriteDeps(ctx), (text) => {
      if (e.sender.isDestroyed()) return;
      sendIpcEvent(e.sender, "ai:noteWrite:delta", { requestId: req.requestId, text });
    })),
  );
  registerContractHandle("ai:noteWriteAbort", (_e, req) =>
    handle(() => {
      abortNoteWrite(req?.requestId);
      return { ok: true as const };
    }),
  );
}
