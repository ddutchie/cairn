import { env } from "@huggingface/transformers";

import type { EmbedTask } from "./types";
import { EMBED_MODEL_ID } from "./types";
import {
  createEmbeddingSession,
  embedWithPipeline,
  loadTokenizer,
  type EmbedProgress,
  type LoadedEmbeddingPipeline,
  type ProgressCallback,
} from "./inference";

export type { EmbedProgress, ProgressCallback };

let _pipeline: LoadedEmbeddingPipeline | null = null;
let _pipelinePromise: Promise<LoadedEmbeddingPipeline> | null = null;
let _pipelinePromiseModelId: string | null = null;

export function setCacheDir(dir: string): void {
  env.cacheDir = dir;
}

export function isLoaded(): boolean {
  return _pipeline !== null;
}

export function loadedModelId(): string | null {
  return _pipeline?.modelId ?? null;
}

export async function loadPipeline(
  modelId: string = EMBED_MODEL_ID,
  onProgress?: ProgressCallback,
): Promise<LoadedEmbeddingPipeline> {
  if (_pipeline && _pipeline.modelId === modelId) return _pipeline;
  if (_pipelinePromise && _pipelinePromiseModelId === modelId) return _pipelinePromise;

  _pipelinePromiseModelId = modelId;

  _pipelinePromise = (async () => {
    onProgress?.({ status: "initiate" });

    const tokenizer = await loadTokenizer(modelId, onProgress);

    const modelPath = `${env.cacheDir || ""}/${modelId}/onnx/model_quantized.onnx`;
    const session = await createEmbeddingSession(modelPath);

    _pipeline = { tokenizer, session, modelId };
    onProgress?.({ status: "ready" });
    return _pipeline;
  })().catch((err) => {
    _pipelinePromise = null;
    _pipelinePromiseModelId = null;
    throw err;
  });

  return _pipelinePromise;
}

export async function embed(
  texts: string[],
  task: EmbedTask,
  modelId: string = EMBED_MODEL_ID,
): Promise<number[][]> {
  const pipe = await loadPipeline(modelId);
  return embedWithPipeline(pipe, texts, task);
}

export function resetPipeline(): void {
  _pipeline = null;
  _pipelinePromise = null;
  _pipelinePromiseModelId = null;
}
