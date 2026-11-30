import { describe, expect, it } from "vitest";
import {
  agentPtyEnv,
  buildAgentArgv,
  buildAgentLaunch,
  buildWindowsCommandLine,
  quoteWindowsArg,
  resolveAgentBinary,
  splitAgentArgs,
} from "./external-agent";

/**
 * External coding CLIs (Settings → External coding CLIs) are configured with
 * either an absolute path or a bare command name, and must spawn the same way
 * on macOS, Linux and Windows. These tests pin the argv shape (no shell on
 * POSIX), the Windows batch-shim command line, and PATH resolution.
 */

const WIN_ENV = { PATH: "C:\\Tools;C:\\Program Files\\Agent", PATHEXT: ".CMD;.EXE" };

describe("buildAgentArgv", () => {
  it("returns no args for the interactive TUI", () => {
    expect(buildAgentArgv("", "do the thing")).toEqual([]);
    expect(buildAgentArgv("   ", "do the thing")).toEqual([]);
  });

  it("substitutes {prompt} in place", () => {
    expect(buildAgentArgv("{prompt}", "fix it")).toEqual(["fix it"]);
    expect(buildAgentArgv("-p {prompt} --verbose", "fix it")).toEqual(["-p", "fix it", "--verbose"]);
    expect(buildAgentArgv("--prompt={prompt}", "fix it")).toEqual(["--prompt=fix it"]);
  });

  it("appends the prompt when the args have no placeholder", () => {
    expect(buildAgentArgv("run --quiet", "fix it")).toEqual(["run", "--quiet", "fix it"]);
  });

  it("keeps shell metacharacters literal in the prompt", () => {
    const prompt = "use $& and `backticks` and 'quotes'";
    expect(buildAgentArgv("--message {prompt}", prompt)).toEqual(["--message", prompt]);
  });

  it("splits on any whitespace", () => {
    expect(splitAgentArgs("  a\tb\n c ")).toEqual(["a", "b", "c"]);
  });
});

describe("quoteWindowsArg", () => {
  it("leaves plain arguments alone", () => {
    expect(quoteWindowsArg("--prompt")).toBe("--prompt");
    expect(quoteWindowsArg("C:\\Tools\\pi.cmd")).toBe("C:\\Tools\\pi.cmd");
  });

  it("quotes spaces and cmd metacharacters", () => {
    expect(quoteWindowsArg("C:\\Program Files\\pi.cmd")).toBe('"C:\\Program Files\\pi.cmd"');
    expect(quoteWindowsArg("a&b")).toBe('"a&b"');
    expect(quoteWindowsArg("a|b")).toBe('"a|b"');
  });

  it("escapes embedded quotes and trailing backslashes", () => {
    expect(quoteWindowsArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteWindowsArg("C:\\dir with space\\")).toBe('"C:\\dir with space\\\\"');
  });

  it("quotes the empty argument", () => {
    expect(quoteWindowsArg("")).toBe('""');
  });
});

describe("buildWindowsCommandLine", () => {
  it("quotes each argument for CommandLineToArgvW", () => {
    expect(buildWindowsCommandLine("C:\\Program Files\\pi.cmd", ["--message", "fix it"])).toBe(
      '"C:\\Program Files\\pi.cmd" --message "fix it"',
    );
  });
});

describe("resolveAgentBinary", () => {
  const files = new Set([
    "/usr/local/bin/pi",
    "/opt/agents/pi",
    "C:\\Tools\\pi.CMD",
    "C:\\Tools\\claude.exe",
    "\\\\server\\share\\pi.cmd",
  ]);
  // Windows paths are case-insensitive; the test set is a stand-in for NTFS.
  const exists = (p: string) => {
    const key = p.toLowerCase();
    return [...files].some((f) => f.toLowerCase() === key);
  };

  it("accepts an absolute POSIX path", () => {
    expect(resolveAgentBinary("/opt/agents/pi", { exists, platform: "darwin" })).toBe("/opt/agents/pi");
  });

  it("resolves a bare command on PATH", () => {
    expect(
      resolveAgentBinary("pi", { exists, platform: "linux", env: { PATH: "/bin:/usr/local/bin" } }),
    ).toBe("/usr/local/bin/pi");
  });

  it("returns null when nothing matches", () => {
    expect(resolveAgentBinary("nope", { exists, platform: "linux", env: { PATH: "/bin" } })).toBeNull();
    expect(resolveAgentBinary("", { exists, platform: "linux" })).toBeNull();
  });

  it("resolves a relative path with a separator", () => {
    expect(resolveAgentBinary("./pi", { exists: (p) => p === "./pi", platform: "linux" })).toBe("./pi");
  });

  it("honours PATHEXT for a Windows shim", () => {
    expect(resolveAgentBinary("pi", { exists, platform: "win32", env: WIN_ENV })).toBe("C:\\Tools\\pi.CMD");
    expect(resolveAgentBinary("claude", { exists, platform: "win32", env: WIN_ENV })).toBe(
      "C:\\Tools\\claude.EXE",
    );
  });

  it("accepts a Windows drive path and a UNC path", () => {
    expect(resolveAgentBinary("C:\\Tools\\claude.exe", { exists, platform: "win32", env: WIN_ENV })).toBe(
      "C:\\Tools\\claude.exe",
    );
    expect(resolveAgentBinary("\\\\server\\share\\pi.cmd", { exists, platform: "win32", env: WIN_ENV })).toBe(
      "\\\\server\\share\\pi.cmd",
    );
  });

  it("does not fall back to PATH for a missing absolute path", () => {
    expect(resolveAgentBinary("/opt/agents/missing", { exists, platform: "linux" })).toBeNull();
  });
});

describe("buildAgentLaunch", () => {
  const exists = (p: string) => p === "/usr/local/bin/pi" || p === "C:\\Tools\\pi.cmd";

  it("spawns the binary directly on POSIX (no shell)", () => {
    expect(
      buildAgentLaunch({
        binaryPath: "/usr/local/bin/pi",
        args: "--message {prompt}",
        prompt: "fix 'the' bug",
        platform: "darwin",
        exists,
      }),
    ).toEqual({ file: "/usr/local/bin/pi", args: ["--message", "fix 'the' bug"] });
  });

  it("runs a Windows .cmd shim through cmd.exe with a raw command line", () => {
    const launch = buildAgentLaunch({
      binaryPath: "C:\\Tools\\pi.cmd",
      args: "--message {prompt}",
      prompt: "fix the bug",
      platform: "win32",
      env: { ...WIN_ENV, ComSpec: "C:\\Windows\\cmd.exe" },
      exists,
    });

    expect(launch.file).toBe("C:\\Windows\\cmd.exe");
    expect(launch.args).toBe('/d /s /c "C:\\Tools\\pi.cmd --message "fix the bug""');
  });

  it("flattens newlines for a batch shim", () => {
    const launch = buildAgentLaunch({
      binaryPath: "C:\\Tools\\pi.cmd",
      args: "{prompt}",
      prompt: "line one\nline two",
      platform: "win32",
      env: WIN_ENV,
      exists,
    });

    expect(launch.args).toContain('"line one line two"');
    expect(launch.args).not.toContain("\n");
  });

  it("spawns a Windows .exe directly", () => {
    const launch = buildAgentLaunch({
      binaryPath: "C:\\Tools\\claude.exe",
      args: "",
      prompt: "ignored",
      platform: "win32",
      env: WIN_ENV,
      exists: (p) => p === "C:\\Tools\\claude.exe",
    });
    expect(launch).toEqual({ file: "C:\\Tools\\claude.exe", args: [] });
  });

  it("reports a missing binary with an actionable message", () => {
    expect(() =>
      buildAgentLaunch({ binaryPath: "pi", platform: "linux", env: { PATH: "/bin" }, exists }),
    ).toThrow(/Agent binary not found: pi/);
  });
});

describe("agentPtyEnv", () => {
  it("exposes one PATH key with the inherited entries first", () => {
    const env = agentPtyEnv();
    const pathKeys = Object.keys(env).filter((k) => k.toLowerCase() === "path");
    expect(pathKeys).toEqual(["PATH"]);
    const inheritedFirst = (process.env.PATH ?? "").split(":")[0];
    if (inheritedFirst) expect(env.PATH.startsWith(inheritedFirst)).toBe(true);
  });
});
