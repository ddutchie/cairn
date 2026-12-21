/**
 * Cairn — Quick Capture that files itself (`ai:capture:propose`) and "turn a
 * note into tasks" (`ai:tasks:proposeFromNote`). Wires the
 * real related-note search and the saved AI connection into
 * `lib/capture.ts`; the proposal logic and its fallbacks live there.
 */

import { registerContractHandle } from "./registry";
import { handle, type DbContext } from "./result-helpers";
import { proposeCapture, type CaptureDeps } from "../lib/capture";
import { proposeNoteTasks } from "../lib/note-tasks";
import { NOTE_TASKS_SYSTEM_PROMPT } from "../../shared/capture/note-tasks";
import { savedAiOneShotConfig } from "../lib/ai-oneshot-config";
import { getEmbeddingsSettingsCached } from "../lib/config-cache";
import * as embeddingsClient from "../embeddings/model-id";
import { runOneShot } from "../agent/index";

const CAPTURE_SYSTEM_PROMPT = "You file quick captures into a notes and task app. Reply with JSON only.";

function captureDeps(ctx: DbContext, workspaceId: string): CaptureDeps {
  return {
    async related(ws, query, k) {
      const settings = getEmbeddingsSettingsCached();
      if (settings.enabled === false) return [];
      const model = embeddingsClient.resolveEmbeddingModelId(settings.modelId, embeddingsClient.getDefaultModelId());
      const { searchAdjacent } = await import("../embeddings/service");
      const hits = await searchAdjacent(ctx.db, ws, query, k, [], model);
      return hits.map((h) => ({ noteId: h.noteId, title: h.title, score: h.score }));
    },
    async ask(prompt, signal) {
      const config = savedAiOneShotConfig();
      if (!config) return null;
      return runOneShot({
        systemPrompt: CAPTURE_SYSTEM_PROMPT,
        userPrompt: prompt,
        config,
        source: "quick-capture",
        workspaceId,
        maxTokens: 1200,
        temperature: 0.2,
        signal,
      });
    },
  };
}

export function registerCaptureHandlers(ctx: DbContext): void {
  registerContractHandle("ai:capture:propose", (_e, req) =>
    handle(() => proposeCapture(ctx.db, req, captureDeps(ctx, req.workspaceId))),
  );
  // "Turn a note into tasks": drafts only. The renderer previews them and creates what the user keeps.
  registerContractHandle("ai:tasks:proposeFromNote", (_e, req) =>
    handle(() => proposeNoteTasks(ctx.db, req, {
      async ask(prompt) {
        const config = savedAiOneShotConfig();
        if (!config) return null;
        return runOneShot({
          systemPrompt: NOTE_TASKS_SYSTEM_PROMPT,
          userPrompt: prompt,
          config,
          source: "chat",
          maxTokens: 3000,
          temperature: 0.2,
        });
      },
    })),
  );
}
