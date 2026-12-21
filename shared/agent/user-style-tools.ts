/**
 * Shared shaping for the `get_user_writing_style` / `update_user_writing_style`
 * tools. The agent executor and the MCP server reach the data through different
 * layers (host store vs db handle), but the response the model sees, and the
 * validation of what it may append, must be identical.
 */
import type { UserStyleRow } from "../types/user-style";

export type WritingStyleMode = "cheatsheet" | "full";

/**
 * The tool's read result. `configured: false` tells the model to draft in the
 * user's natural voice instead of inventing a style guide.
 */
export function writingStyleInfo(style: UserStyleRow | null, mode: WritingStyleMode = "cheatsheet") {
  const configured = !!style && style.source !== "none" && !!(style.fullGuide || style.cheatsheet);
  if (!configured) {
    return {
      configured: false,
      message:
        "No writing style set up yet — the user hasn't configured one in Settings → Writing Style. Draft in the user's natural, clear voice; do not invent a style guide.",
      mode,
      markdown: null,
      persona: null,
      updatedAt: null,
    };
  }
  return {
    configured: true,
    mode,
    // Fall back to the alternate guide when the requested one is empty
    // (the wizard permits saving either guide alone).
    markdown: mode === "full" ? style.fullGuide || style.cheatsheet : style.cheatsheet || style.fullGuide,
    persona: style.persona,
    updatedAt: style.updatedAt,
  };
}

export type WritingStyleUpdate =
  | { ok: true; content: string; section?: string }
  | { ok: false; error: string };

/** Validate an append request. Only "append" is supported (mode is not advertised). */
export function validateWritingStyleUpdate(args: Record<string, unknown>): WritingStyleUpdate {
  const mode = args.mode as string | undefined;
  const content = typeof args.content === "string" ? args.content : "";
  const section = typeof args.section === "string" ? args.section : undefined;
  if (mode !== undefined && mode !== "append") {
    return { ok: false, error: `Unsupported mode "${mode}" — only "append" is supported.` };
  }
  if (!content.trim()) return { ok: false, error: "content is required and must be non-empty." };
  // Guard: content length (avoid bloating the guide with a huge blob)
  if (content.trim().length > 2000) return { ok: false, error: "content is too long (max 2000 characters)." };
  return { ok: true, content, section };
}

/** Human-readable confirmation for a successful append. */
export function appendedMessage(section: string | undefined): string {
  return section ? `Appended to "${section}".` : "Appended to the guide.";
}
