/** get_full_output: the rest of a tool result that was too long to show (see `tool-output.ts`). */
import { Type } from "typebox";
import { FULL_OUTPUT_TOOL, readOutput } from "../tool-output";
import { defineTool, type AgentTool } from "../tool-types";
import { fail, ok } from "./schema";

export interface OutputToolDeps {
  /** Directory holding one folder per session. */
  root: string;
}

const PAGE_CHARS = 10_000;
/** Room for the line that says which part this is. */
const HEADER_CHARS = 200;
const MAX_MATCHES = 20;
const AROUND = 120;

export function outputTool(deps: OutputToolDeps): AgentTool {
  return defineTool({
    name: FULL_OUTPUT_TOOL,
    description: "Read more of a tool result that was cut, by the id in its note. Give an offset to read on from there, or search to find text in it.",
    parameters: Type.Object({
      id: Type.String(),
      offset: Type.Optional(Type.Number({ description: "Character to start from. Default 0." })),
      search: Type.Optional(Type.String({ description: "Text to find; returns each match with its offset." })),
    }),
    risk: () => ({ class: "READ" }),
    concurrency: "parallel",
    async execute(a, ctx) {
      const text = await readOutput(deps.root, ctx.sessionId, a.id);
      if (text === undefined) return fail(`No saved result "${a.id}" in this conversation. Run the tool again.`);
      const page = Math.min(PAGE_CHARS, (ctx.maxResultChars ?? Infinity) - HEADER_CHARS);
      if (a.search) return ok(matches(text, a.search, page));
      const start = Math.min(text.length, Math.max(0, Math.floor(a.offset ?? 0)));
      const end = Math.min(text.length, start + page);
      return ok(`[characters ${start} to ${end} of ${text.length}${end < text.length ? `; continue with offset ${end}` : ""}]\n${text.slice(start, end)}`);
    },
  });
}

function matches(text: string, search: string, max: number): string {
  const hay = text.toLowerCase();
  const needle = search.toLowerCase();
  const lines: string[] = [];
  let size = 0;
  let at = hay.indexOf(needle);
  while (at >= 0 && lines.length < MAX_MATCHES) {
    const end = at + needle.length + AROUND;
    const line = `offset ${at}: …${text.slice(Math.max(0, at - AROUND), end).replace(/\s+/g, " ")}…`;
    if (size + line.length > max) break;
    lines.push(line);
    size += line.length + 1;
    // Matches already shown inside this snippet are not listed again.
    at = hay.indexOf(needle, end);
  }
  if (!lines.length) return at < 0 ? `"${search}" is not in this result.` : "The search text is too long.";
  return `${lines.join("\n")}${at >= 0 ? "\n… more matches; use a longer search text" : ""}`;
}
