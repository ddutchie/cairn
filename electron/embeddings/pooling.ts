/**
 * Mean-pool + L2-normalize for embedding outputs. Kept as a pure leaf (no ONNX
 * imports) so it can be unit-tested: stored vectors are compared across runs,
 * so a change here silently invalidates every persisted embedding.
 */

/**
 * Mean-pool the last hidden state over non-padding tokens, then L2-normalize
 * each vector.
 *
 * `dims` is `[batch, seq, hidden]`; `attention` is the flattened padding mask
 * in `[batch, seq]` order (0n = padding). A batch row with no visible tokens
 * becomes a zero vector (the norm floor keeps it finite).
 */
export function meanPoolNormalize(
  lastHidden: Float32Array,
  dims: readonly number[],
  attention: BigInt64Array,
  seqLen: number,
): number[][] {
  const hidden = dims[2];
  const vectors: number[][] = [];
  for (let b = 0; b < dims[0]; b++) {
    const sumVec = new Float32Array(hidden);
    let count = 0;
    for (let s = 0; s < dims[1]; s++) {
      if (attention[b * seqLen + s] === 0n) continue;
      const offset = (b * dims[1] + s) * hidden;
      for (let h = 0; h < hidden; h++) sumVec[h] += lastHidden[offset + h];
      count++;
    }
    if (count > 0) for (let h = 0; h < hidden; h++) sumVec[h] /= count;
    let norm = 0;
    for (let h = 0; h < hidden; h++) norm += sumVec[h] * sumVec[h];
    norm = Math.sqrt(norm);
    if (norm < 1e-9) norm = 1e-9;
    for (let h = 0; h < hidden; h++) sumVec[h] /= norm;
    vectors.push(Array.from(sumVec));
  }
  return vectors;
}
