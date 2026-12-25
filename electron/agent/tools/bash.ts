/**
 * Shell execution. Runs through the user's shell with a timeout, abort support
 * and bounded output. Commands run inside the OS sandbox (see ../sandbox.ts)
 * unless the model asks for `unsandboxed`, which always goes to the human.
 */
import path from "node:path";
import { Type } from "typebox";
import { defineTool, type AgentTool } from "../tool-types";
import type { JobRegistry } from "../jobs";
import { platformShell, runProcess } from "../../lib/proc";
import { sandboxDenialHint, sandboxStatus, sandboxUnavailable, wrapSandboxed, type SandboxOptions } from "../sandbox";
import { fail, ok } from "./schema";
import { isNoAiNoteFile } from "./fs";
import { EMPTY_NO_AI_INDEX, type NoAiIndex } from "../../../shared/agent/ai-privacy";

export interface BashDeps {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** When set, `run_in_background` is offered and jobs are owned by `jobs.owner`. */
  jobs?: { registry: JobRegistry; owner: string };
  /** Confinement for commands; omitted means unconfined (tests, automation-dev). */
  sandbox?: SandboxOptions | (() => SandboxOptions);
  /** The notes the person marked no-ai; a command that names one of their files is refused. */
  noAi?: () => NoAiIndex;
}

/** Why a command that names a no-ai note's file doesn't run. */
export const NO_AI_COMMAND_REFUSAL = "This command opens a note tagged #no-ai, so Cairn doesn't run it. Notes tagged #no-ai are never sent to AI.";

/**
 * True when a command names a markdown file that is a no-ai note (`cat notes/plan.md`,
 * `grep x "My note.md"`). Best effort: a shell can reach a file in ways no check of
 * the command line sees (a glob, a variable, a script), so this catches the plain case.
 */
export async function commandOpensNoAiNote(command: string, cwd: string, index: NoAiIndex = EMPTY_NO_AI_INDEX): Promise<boolean> {
  const quoted = [...command.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]);
  const bare = command.split(/[\s"'`<>|;&()]+/);
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const candidates = [...new Set([...quoted, ...bare])]
    .map((t) => t.trim().replace(/^~(?=[\\/])/, home))
    .filter((t) => /\.(md|markdown)$/i.test(t));
  for (const t of candidates) {
    if (await isNoAiNoteFile(path.resolve(cwd, t), index)) return true;
  }
  return false;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const MAX_OUTPUT_CHARS = 30_000;
/** Captured output: past what the model is shown, the loop saves it (see `tool-output.ts`). */
const KEEP_BYTES = 2_000_000;

export function bashTool(deps: BashDeps): AgentTool {
  // Read per call so toggling the setting applies to the next command, not the next session.
  const sandboxOf = (): SandboxOptions | undefined => (typeof deps.sandbox === "function" ? deps.sandbox() : deps.sandbox);
  return defineTool({
    name: "bash",
    maxResultChars: MAX_OUTPUT_CHARS,
    description: process.platform === "win32"
      ? "Run a PowerShell command in the session working directory. Output is combined stdout/stderr."
      : "Run a bash command in the session working directory. Output is combined stdout/stderr.",
    parameters: Type.Object({
      command: Type.String({ description: "The command to execute." }),
      description: Type.String({ description: "Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI)." }),
      timeoutMs: Type.Optional(Type.Number({ description: `Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). The command is killed on expiry.` })),
      run_in_background: Type.Optional(Type.Boolean({ description: "Start the command as a background job and return its id immediately; check on it with job_output." })),
      workdir: Type.Optional(Type.String({ description: "Working directory; relative paths resolve against the session working directory." })),
      unsandboxed: Type.Optional(Type.Boolean({ description: "Run outside the sandbox (which limits writes to the working directory and temp dirs). Only after a sandboxed attempt failed because of it; the user is asked every time." })),
      reason: Type.Optional(Type.String({ description: "With unsandboxed: why this command must run outside the sandbox. Shown to the user when they are asked." })),
    }),
    risk: (a) => {
      const sb = sandboxOf();
      // Leaving the sandbox, or running with a sandbox that is on but cannot start, is the human's call.
      const broken = sb && sandboxUnavailable(sb.mode);
      const leaving = sb && a.unsandboxed && sandboxStatus(sb.mode).active;
      const escalation = Boolean(leaving || broken);
      return {
        class: "EXEC", command: a.command, paths: a.workdir ? [path.resolve(deps.cwd, a.workdir)] : undefined,
        // Plan mode may run it: the sandbox is up and this call stays inside it.
        ...(sb && !a.unsandboxed && sandboxStatus(sb.mode).active ? { confinable: true } : {}),
        ...(escalation ? { escalation: true, escalationReason: `${a.unsandboxed ? (a.reason?.trim() || "(no reason given)") : `the sandbox is unavailable (${broken})`} — ${a.command}` } : {}),
      };
    },
    preview: (a) => a.command,
    async execute(a, ctx) {
      // Plan mode: the policy let this through only because it can be confined read-only; never run it any other way.
      if (ctx.readOnly && (a.unsandboxed || !sandboxOf() || !sandboxStatus(sandboxOf()!.mode).active)) return fail("Plan mode only allows shell commands inside the read-only sandbox, which is not available.");
      const cwd = a.workdir ? path.resolve(deps.cwd, a.workdir) : deps.cwd;
      let index = EMPTY_NO_AI_INDEX;
      try { index = deps.noAi?.() ?? EMPTY_NO_AI_INDEX; } catch { /* no database: tag names in the files still count */ }
      if (await commandOpensNoAiNote(a.command, cwd, index)) return fail(NO_AI_COMMAND_REFUSAL);
      const timeout = Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.floor(a.timeoutMs ?? DEFAULT_TIMEOUT_MS)));
      const raw = platformShell(a.command);
      const { file, args } = sandboxOf() && !a.unsandboxed ? wrapSandboxed(raw, cwd, { ...sandboxOf()!, ...(ctx.readOnly ? { mode: "read-only" as const } : {}), root: deps.cwd }) : raw;
      if (a.run_in_background && deps.jobs) {
        const job = deps.jobs.registry.start({ owner: deps.jobs.owner, label: a.description || a.command, file, args, cwd, env: deps.env });
        return ok(`Started background job ${job.id}. Use job_output to read it and job_kill to stop it.`);
      }
      return runProcess({
        file, args, cwd, env: deps.env ?? process.env,
        timeoutMs: timeout, signal: ctx.signal,
        maxChars: KEEP_BYTES, keep: "tail", combine: true,
      }).then((r) => {
        if (r.error) return fail(`Failed to start shell: ${r.error}`);
        const body = r.stdout.trimEnd();
        const hint = r.code !== 0 && sandboxOf() && !a.unsandboxed ? sandboxDenialHint(r.stdout, ctx.readOnly) : undefined;
        if (r.aborted) return fail(`${body}\n[aborted]`.trim());
        if (r.timedOut) return fail(`${body}\n[timed out after ${timeout}ms and was killed]`.trim());
        if (r.code === 0) return ok(body || "(no output)");
        return fail(`${body}\n[exit ${r.code ?? r.signal}]${hint ? `\n${hint}` : ""}`.trim());
      });
    },
  });
}
