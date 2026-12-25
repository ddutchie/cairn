import { Type } from "typebox";
import type { ToolOutput } from "../tool-types";

/** Wrap a plain JSON Schema (from zod or an MCP server) as a tool parameter schema. */
export const fromJsonSchema = (json: Record<string, unknown>) => Type.Unsafe<Record<string, unknown>>(json);

/**
 * A string that must be one of `values`, as a plain JSON Schema `enum`. A typebox union of literals
 * becomes an `anyOf` of `const`s, which costs more tokens and which Apple's `fm serve` rejects.
 */
export const stringEnum = <const T extends string>(values: readonly T[], options: { description?: string } = {}) =>
  Type.Unsafe<T>({ type: "string", enum: [...values], ...options });

/** Normalize any tool return value to model-readable text. */
export function renderValue(value: unknown): string {
  if (typeof value === "string") return value;
  const text = JSON.stringify(value);
  return text === undefined ? "null" : text;
}

export const ok = (content: string): ToolOutput => ({ content });
export const fail = (message: string): ToolOutput => ({ content: message, isError: true });

/** Cap long output keeping head and tail, which is where commands put their errors. */
export function clampMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n… [${text.length - max} chars omitted] …\n${text.slice(text.length - half)}`;
}
