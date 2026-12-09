/**
 * Rough token counts for model input, used where no tokenizer is at hand: compaction thresholds,
 * the skill-list budget, the context ring's breakdown and the per-tool-call estimate. About four
 * characters per token for English text and code; images count as a fixed amount.
 */

export const CHARS_PER_TOKEN = 4;
export const IMAGE_TOKENS = 1200;

/** Estimated tokens in a string, or in a character count. */
export function estimateTextTokens(text: string | number): number {
  const chars = typeof text === "string" ? text.length : text;
  return chars > 0 ? Math.ceil(chars / CHARS_PER_TOKEN) : 0;
}

/** Estimated tokens a tool call adds to the context: its name and arguments, then its result. */
export function estimateToolCallTokens(name: string, args: unknown, output: unknown): { call: number; result: number } {
  const argText = args === undefined ? "" : typeof args === "string" ? args : JSON.stringify(args) ?? "";
  const outText = output === undefined || output === null ? "" : typeof output === "string" ? output : JSON.stringify(output) ?? "";
  return { call: estimateTextTokens(name.length + argText.length), result: estimateTextTokens(outText) };
}
