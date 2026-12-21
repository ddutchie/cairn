/**
 * Legacy embedding-model manifest view: the model directory and the
 * `default-model.json` pointer.
 *
 * Model installation/removal now belongs to the runtime adapter
 * (`runtime/adapters/embeddings.ts` + `runtime/model-manager.ts`), which owns
 * the same directory and `manifest.json`. This module only keeps the pieces the
 * main process still reads: where models live, and which one is the default.
 */
import { app } from "electron";
import * as path from "path";

import { EMBEDDING_MODELS_DIR_NAME } from "../lib/platform-paths";
import {
  readDefaultModelId as readDefaultModelIdAt,
  writeDefaultModelId as writeDefaultModelIdAt,
} from "../runtime/model-manager";

export const MODELS_DIR = path.join(app.getPath("userData"), EMBEDDING_MODELS_DIR_NAME);
const DEFAULT_MODEL_PATH = path.join(MODELS_DIR, "default-model.json");

export { SUPPORTED_EMBEDDING_MODELS } from "./models";
export type { SupportedEmbeddingModel } from "./models";

export function readDefaultModelId(): string | null {
  return readDefaultModelIdAt(DEFAULT_MODEL_PATH);
}

export function writeDefaultModelId(modelId: string): void {
  writeDefaultModelIdAt(DEFAULT_MODEL_PATH, modelId);
}
