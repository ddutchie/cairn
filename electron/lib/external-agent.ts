/**
 * External coding-agent spawn planning (Settings → External coding CLIs).
 *
 * Cairn runs these CLIs in a PTY, not through a shell: the prompt is one argv
 * element, so quotes, newlines, `$` and backticks are data rather than syntax.
 * Windows is the one exception — a `.cmd`/`.bat` shim (how npm installs `pi`,
 * `claude`, `opencode`, …) can only be run by `cmd.exe`, so node-pty is handed
 * a raw command line with `CommandLineToArgvW`-style quoting.
 *
 * A binary path may be absolute or a bare command name (`pi`), which is
 * resolved on PATH — the same form the Settings hints show.
 */

import fs from "node:fs";
import path from "node:path";
import { stdioPath } from "./stdio-path";

export interface AgentLaunch {
  /** Executable handed to node-pty. */
  file: string;
  /** Argv, or a raw command line when the target is a Windows batch shim. */
  args: string[] | string;
}

export interface ResolveOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Test seam: does this candidate exist (and is it executable)? */
  exists?: (candidate: string) => boolean;
}

const PLACEHOLDER = "{prompt}";
const WIN_ABSOLUTE_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const WIN_BATCH_RE = /\.(?:cmd|bat)$/i;
/** Characters that make an unquoted argument unsafe on a `cmd.exe` line. */
const CMD_SPECIAL_RE = /[ \t\n\v"&|<>^()%!]/;

/** The args field is whitespace-separated; `{prompt}` is substituted in place. */
export function splitAgentArgs(args: string): string[] {
  return args.trim().split(/\s+/).filter(Boolean);
}

/**
 * Tokens for the CLI. With no placeholder the prompt is appended last (or
 * dropped entirely when the args field is empty — that is the interactive TUI
 * mode). `split/join` rather than `replace` so `$&` in a prompt stays literal.
 */
export function buildAgentArgv(args: string, prompt: string): string[] {
  const tokens = splitAgentArgs(args);
  if (tokens.length === 0) return [];
  if (tokens.some((t) => t.includes(PLACEHOLDER))) {
    return tokens.map((t) => (t.includes(PLACEHOLDER) ? t.split(PLACEHOLDER).join(prompt) : t));
  }
  return [...tokens, prompt];
}

/**
 * Quote one argument the way `CommandLineToArgvW` parses it: backslashes are
 * literal unless they precede a quote. Arguments with cmd metacharacters are
 * always quoted so `&`, `|`, `<`, `>` and `^` reach the program instead of
 * being interpreted by the shell. (`%NAME%` is still expanded by cmd.exe — the
 * one thing a command line cannot escape; prompts rarely contain it.)
 */
export function quoteWindowsArg(arg: string): string {
  if (arg === "") return '""';
  if (!CMD_SPECIAL_RE.test(arg)) return arg;

  let out = '"';
  let slashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      slashes += 1;
      continue;
    }
    if (ch === '"') {
      out += "\\".repeat(slashes * 2 + 1) + '"';
      slashes = 0;
      continue;
    }
    out += "\\".repeat(slashes) + ch;
    slashes = 0;
  }
  return out + "\\".repeat(slashes * 2) + '"';
}

export function buildWindowsCommandLine(file: string, args: string[]): string {
  return [file, ...args].map(quoteWindowsArg).join(" ");
}

function isWindowsAbsolute(p: string): boolean {
  return WIN_ABSOLUTE_RE.test(p);
}

function defaultExists(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    // A PATH hit that is not executable would fail at spawn with EACCES; treat
    // it as absent so a later PATH entry (or an explicit path) can win.
    return platform === "win32" || (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function windowsExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD";
  const exts = raw.split(";").map((e) => e.trim()).filter(Boolean);
  return exts.length > 0 ? exts : [".COM", ".EXE", ".BAT", ".CMD"];
}

/**
 * Absolute path, or a bare/relative command resolved on PATH (honouring
 * PATHEXT on Windows). Returns null when nothing matches.
 */
export function resolveAgentBinary(binaryPath: string, opts: ResolveOptions = {}): string | null {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const raw = binaryPath.trim();
  if (!raw) return null;

  const exists = opts.exists ?? ((candidate: string) => defaultExists(candidate, platform));
  const win = platform === "win32" ? path.win32 : path.posix;
  const exts = platform === "win32" ? windowsExtensions(env) : [""];

  const candidates = (base: string): string[] => {
    if (platform !== "win32" || win.extname(base) !== "") return [base];
    return [base, ...exts.map((ext) => base + ext)];
  };
  const firstHit = (base: string): string | null => candidates(base).find(exists) ?? null;

  // Absolute on either convention (a Windows drive/UNC path is absolute even
  // when the settings were written on another platform).
  if (isWindowsAbsolute(raw)) return firstHit(raw);
  if (platform !== "win32" && raw.startsWith("/")) return firstHit(raw);

  // A relative path with a separator resolves against the process cwd first.
  if (raw.includes("/") || raw.includes("\\")) {
    const hit = firstHit(raw);
    if (hit) return hit;
  }

  const delimiter = platform === "win32" ? ";" : ":";
  const pathValue =
    platform === "win32" ? (env.PATH ?? env.Path ?? "") : (env.PATH ?? "");
  for (const dir of pathValue.split(delimiter)) {
    const entry = dir.trim();
    if (!entry) continue;
    const hit = firstHit(win.join(entry, raw));
    if (hit) return hit;
  }
  return null;
}

export interface AgentLaunchRequest {
  binaryPath: string;
  args?: string;
  prompt?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (candidate: string) => boolean;
}

/**
 * What to hand node-pty. POSIX spawns the binary directly with argv; a Windows
 * batch shim goes through `cmd.exe` as a raw command line. Newlines are
 * flattened for batch targets because cmd.exe ends the command at a newline.
 */
export function buildAgentLaunch(req: AgentLaunchRequest): AgentLaunch {
  const platform = req.platform ?? process.platform;
  const env = req.env ?? process.env;
  const resolved = resolveAgentBinary(req.binaryPath, {
    platform,
    env,
    exists: req.exists,
  });
  if (!resolved) {
    throw new Error(
      `Agent binary not found: ${req.binaryPath.trim()} — use a full path or a command on PATH`,
    );
  }

  const argv = buildAgentArgv(req.args ?? "", req.prompt ?? "");

  if (platform === "win32" && WIN_BATCH_RE.test(resolved)) {
    const comspec = env.ComSpec ?? env.COMSPEC ?? "cmd.exe";
    const flat = argv.map((arg) => arg.replace(/[\r\n]+/g, " "));
    return { file: comspec, args: `/d /s /c "${buildWindowsCommandLine(resolved, flat)}"` };
  }

  return { file: resolved, args: argv };
}

/**
 * Environment for an agent PTY. A Dock / Start-menu launch inherits a minimal
 * PATH, so npm-installed CLIs (`pi`, `claude`, …) would start but fail to find
 * `node`; append the version-manager dirs (inherited entries still win).
 * `Path` is folded into `PATH` so Windows children never see two PATH keys.
 */
export function agentPtyEnv(): Record<string, string> {
  const out = { ...process.env } as Record<string, string>;
  for (const key of Object.keys(out)) {
    if (key !== "PATH" && key.toLowerCase() === "path") delete out[key];
  }
  out.PATH = stdioPath();
  return out;
}
