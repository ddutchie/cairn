/**
 * ONNX embedding inference for the runtime `EmbeddingsAdapter`.
 *
 * Embeddings are persisted and compared across runs, so the tokenizer
 * progress bridge, session options and the mean-pool / L2-normalize math must
 * stay stable: changing them invalidates every stored vector.
 */
import { AutoTokenizer, env, type PreTrainedTokenizer } from "@huggingface/transformers";
import * as ort from "onnxruntime-node";

import type { EmbedTask } from "./types";
import { EMBED_DIM } from "./types";
import { withTaskPrefix } from "./prefix";
import { meanPoolNormalize } from "./pooling";

env.allowLocalModels = false;
env.useBrowserCache = false;

export interface EmbedProgress {
  status: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

export type ProgressCallback = (p: EmbedProgress) => void;

export interface LoadedEmbeddingPipeline {
  tokenizer: PreTrainedTokenizer;
  session: ort.InferenceSession;
  modelId: string;
}

/** Load the tokenizer, forwarding huggingface's progress events when asked. */
export async function loadTokenizer(
  modelId: string,
  onProgress?: ProgressCallback,
): Promise<PreTrainedTokenizer> {
  return AutoTokenizer.from_pretrained(modelId, {
    progress_callback: onProgress
      ? (data: unknown) => {
          if (data && typeof data === "object") {
            const d = data as Record<string, unknown>;
            onProgress({
              status: typeof d.status === "string" ? d.status : "unknown",
              file: typeof d.file === "string" ? d.file : undefined,
              progress: typeof d.progress === "number" ? d.progress : undefined,
              loaded: typeof d.loaded === "number" ? d.loaded : undefined,
              total: typeof d.total === "number" ? d.total : undefined,
            });
          }
        }
      : undefined,
  });
}

/** CPU session with the options the embedding quality/speed was tuned on. */
export async function createEmbeddingSession(onnxPath: string): Promise<ort.InferenceSession> {
  return ort.InferenceSession.create(onnxPath, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
}

/**
 * Prefix for the task, run the model, mean-pool over non-padding tokens and
 * L2-normalize. One vector per input text.
 */
export async function embedWithPipeline(
  pipe: LoadedEmbeddingPipeline,
  texts: string[],
  task: EmbedTask,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const prefixed = texts.map((t) => withTaskPrefix(task, t));

  const encoded = await pipe.tokenizer(prefixed, { padding: true, truncation: true });
  const batchSize = encoded.input_ids.dims[0];
  const seqLen = encoded.input_ids.dims[1];
  const total = batchSize * seqLen;

  const inputIdsData = new BigInt64Array(total);
  const attentionData = new BigInt64Array(total);
  const tokenTypeData = new BigInt64Array(total);
  for (let i = 0; i < total; i++) {
    inputIdsData[i] = encoded.input_ids.data[i];
    attentionData[i] = encoded.attention_mask.data[i];
    if (encoded.token_type_ids) tokenTypeData[i] = encoded.token_type_ids.data[i];
  }

  const feeds: Record<string, ort.Tensor> = {
    input_ids: new ort.Tensor("int64", inputIdsData, [batchSize, seqLen]),
    attention_mask: new ort.Tensor("int64", attentionData, [batchSize, seqLen]),
    token_type_ids: new ort.Tensor("int64", tokenTypeData, [batchSize, seqLen]),
  };

  const output = await pipe.session.run(feeds);
  const lastHidden = output.last_hidden_state;
  const vectors = meanPoolNormalize(
    lastHidden.data as Float32Array,
    lastHidden.dims,
    attentionData,
    seqLen,
  );

  for (const v of vectors) {
    if (v.length !== EMBED_DIM) {
      throw new Error(`embed: expected dim ${EMBED_DIM}, got ${v.length}`);
    }
  }
  return vectors;
}
