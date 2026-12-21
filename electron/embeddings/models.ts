/**
 * The embedding models Cairn supports. One registry: the legacy manifest view
 * (`manifest.ts`) and the runtime adapter (`runtime/adapters/embeddings.ts`)
 * both read it, so "installable" and "loadable" can never disagree.
 *
 * `repo`/`filename`/`sha256` describe where the ONNX file comes from and how it
 * is verified; `dim`/`maxTokens` are what the loader needs.
 */
import { EMBED_DIM, EMBED_MODEL_ID } from "./types";

export interface SupportedEmbeddingModel {
  id: string;
  name: string;
  repo: string;
  dim: number;
  maxTokens: number;
  /** Rough download size, for progress UI before the server reports bytes. */
  sizeBytes: number;
  /** Path of the ONNX file inside the repo and the model directory. */
  filename: string;
  sha256: string;
}

export const SUPPORTED_EMBEDDING_MODELS: Record<string, SupportedEmbeddingModel> = {
  [EMBED_MODEL_ID]: {
    id: EMBED_MODEL_ID,
    name: "BGE Small English v1.5 (int8 quantised)",
    repo: "Xenova/bge-small-en-v1.5",
    dim: EMBED_DIM,
    maxTokens: 512,
    sizeBytes: 34_014_426,
    filename: "onnx/model_quantized.onnx",
    sha256: "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4",
  },
};

export function isSupportedEmbeddingModel(modelId: string): boolean {
  return modelId in SUPPORTED_EMBEDDING_MODELS;
}
