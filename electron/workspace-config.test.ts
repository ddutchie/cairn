import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  forgetWorkspace,
  getWorkspaceConfigPath,
  listKnownWorkspaces,
  readWorkspaceConfig,
  rememberWorkspaceName,
  writeWorkspaceConfig,
} from "./workspace-config";

describe("workspace config: known workspaces", () => {
  let userData: string;
  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-config-"));
  });
  afterEach(() => {
    fs.rmSync(userData, { recursive: true, force: true });
  });

  it("remembers every folder opened, the open one first", () => {
    writeWorkspaceConfig(userData, "/ws/personal");
    writeWorkspaceConfig(userData, "/ws/work");
    expect(readWorkspaceConfig(userData)).toEqual({ workspacePath: "/ws/work" });
    expect(listKnownWorkspaces(userData).map((w) => w.path)).toEqual(["/ws/work", "/ws/personal"]);
    writeWorkspaceConfig(userData, "/ws/personal");
    expect(listKnownWorkspaces(userData).map((w) => w.path)).toEqual(["/ws/personal", "/ws/work"]);
  });

  it("treats the workspace of an older config (no list) as known", () => {
    fs.writeFileSync(getWorkspaceConfigPath(userData), JSON.stringify({ workspacePath: "/ws/old" }));
    expect(listKnownWorkspaces(userData)).toEqual([{ path: "/ws/old" }]);
    writeWorkspaceConfig(userData, "/ws/new");
    expect(listKnownWorkspaces(userData).map((w) => w.path)).toEqual(["/ws/new", "/ws/old"]);
  });

  it("keeps a name across switches and ignores malformed entries", () => {
    writeWorkspaceConfig(userData, "/ws/personal");
    rememberWorkspaceName(userData, "/ws/personal", "Personal");
    writeWorkspaceConfig(userData, "/ws/work");
    const raw = JSON.parse(fs.readFileSync(getWorkspaceConfigPath(userData), "utf-8"));
    raw.knownWorkspaces.push({ nope: true }, null, { path: "" });
    fs.writeFileSync(getWorkspaceConfigPath(userData), JSON.stringify(raw));
    const personal = listKnownWorkspaces(userData).find((w) => w.path === "/ws/personal");
    expect(personal?.name).toBe("Personal");
    expect(listKnownWorkspaces(userData)).toHaveLength(2);
  });

  it("forgets a folder but never the open one", () => {
    writeWorkspaceConfig(userData, "/ws/a");
    writeWorkspaceConfig(userData, "/ws/b");
    forgetWorkspace(userData, "/ws/a");
    expect(listKnownWorkspaces(userData).map((w) => w.path)).toEqual(["/ws/b"]);
    expect(() => forgetWorkspace(userData, "/ws/b")).toThrow(/open workspace/);
    expect(readWorkspaceConfig(userData)?.workspacePath).toBe("/ws/b");
  });
});
