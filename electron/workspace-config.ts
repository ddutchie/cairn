/**
 * Cairn — Workspace folder configuration
 *
 * Persists the user-chosen workspace folder path to a small JSON file
 * inside the Electron userData directory. This is separate from cairn.db
 * (which now lives inside the workspace folder itself).
 *
 * File: <userData>/workspace-config.json
 * Shape: {
 *   "workspacePath": "/Users/foo/Documents/My Cairn",
 *   "knownWorkspaces": [{ "path": "...", "name": "Personal", "lastOpenedAt": "2026-12-11T18:40:00.000Z" }]
 * }
 *
 * `workspacePath` is the workspace opened at launch. `knownWorkspaces` lists
 * every workspace folder opened on this computer, so Settings can switch back
 * to one without picking the folder again. Older files have no list; the
 * current workspace is always treated as known.
 */

import path from "path";
import fs from "fs";

const CONFIG_FILE = "workspace-config.json";

interface WorkspaceConfig {
  workspacePath: string;
  knownWorkspaces?: KnownWorkspaceEntry[];
}

/** A workspace folder opened on this computer. */
export interface KnownWorkspaceEntry {
  path: string;
  /** The workspace's name when it was last open, if known. */
  name?: string;
  lastOpenedAt?: string;
}

export function getWorkspaceConfigPath(userDataPath: string): string {
  return path.join(userDataPath, CONFIG_FILE);
}

export function readWorkspaceConfig(userDataPath: string): WorkspaceConfig | null {
  const configPath = getWorkspaceConfigPath(userDataPath);
  if (!fs.existsSync(configPath)) return null;
  try {
    const raw = fs.readFileSync(configPath, "utf-8");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parsed = JSON.parse(raw) as any;

    // Normal shape: { workspacePath: "/path/to/workspace" }
    if (typeof parsed.workspacePath === "string" && parsed.workspacePath.length > 0) {
      return { workspacePath: parsed.workspacePath };
    }

    // Corrupted shape written by older builds: { workspacePath: { data: "/path" } }
    // Heal it automatically by re-writing the correct format.
    if (parsed.workspacePath && typeof parsed.workspacePath === "object" && typeof parsed.workspacePath.data === "string" && parsed.workspacePath.data.length > 0) {
      const healed: WorkspaceConfig = { workspacePath: parsed.workspacePath.data };
      fs.writeFileSync(configPath, JSON.stringify(healed, null, 2), "utf-8");
      return healed;
    }

    return null;
  } catch {
    return null;
  }
}

function readKnownEntries(userDataPath: string): KnownWorkspaceEntry[] {
  const configPath = getWorkspaceConfigPath(userDataPath);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf-8")) as any;
    if (!Array.isArray(parsed?.knownWorkspaces)) return [];
    const out: KnownWorkspaceEntry[] = [];
    for (const e of parsed.knownWorkspaces) {
      if (!e || typeof e.path !== "string" || e.path.length === 0) continue;
      out.push({
        path: e.path,
        ...(typeof e.name === "string" ? { name: e.name } : {}),
        ...(typeof e.lastOpenedAt === "string" ? { lastOpenedAt: e.lastOpenedAt } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a) === path.resolve(b);
}

function writeConfigFile(userDataPath: string, config: WorkspaceConfig): void {
  fs.writeFileSync(getWorkspaceConfigPath(userDataPath), JSON.stringify(config, null, 2), "utf-8");
}

/**
 * Make `workspacePath` the workspace opened at launch and record it as known
 * (opened now). Other known workspaces are kept.
 */
export function writeWorkspaceConfig(userDataPath: string, workspacePath: string): void {
  const known = readKnownEntries(userDataPath);
  const previous = readWorkspaceConfig(userDataPath)?.workspacePath;
  // A config from before the list existed: keep the workspace it pointed at.
  if (previous && !known.some((e) => samePath(e.path, previous))) known.push({ path: previous });
  const existing = known.find((e) => samePath(e.path, workspacePath));
  const entry: KnownWorkspaceEntry = { ...existing, path: workspacePath, lastOpenedAt: new Date().toISOString() };
  const others = known.filter((e) => !samePath(e.path, workspacePath));
  writeConfigFile(userDataPath, { workspacePath, knownWorkspaces: [entry, ...others] });
}

/**
 * Every workspace folder opened on this computer, the current one first, then
 * the most recently opened. Includes the current workspace even when the config
 * predates the list.
 */
export function listKnownWorkspaces(userDataPath: string): KnownWorkspaceEntry[] {
  const current = readWorkspaceConfig(userDataPath)?.workspacePath ?? null;
  const known = readKnownEntries(userDataPath);
  if (current && !known.some((e) => samePath(e.path, current))) known.push({ path: current });
  const isCurrent = (e: KnownWorkspaceEntry) => current !== null && samePath(e.path, current);
  return known.sort((a, b) => {
    if (isCurrent(a) !== isCurrent(b)) return isCurrent(a) ? -1 : 1;
    return (b.lastOpenedAt ?? "").localeCompare(a.lastOpenedAt ?? "");
  });
}

/** Remember the name of the workspace in `workspacePath` (shown in the switcher). */
export function rememberWorkspaceName(userDataPath: string, workspacePath: string, name: string): void {
  const config = readWorkspaceConfig(userDataPath);
  if (!config) return;
  const known = listKnownWorkspaces(userDataPath);
  const entry = known.find((e) => samePath(e.path, workspacePath));
  if (!entry || entry.name === name) return;
  entry.name = name;
  writeConfigFile(userDataPath, { workspacePath: config.workspacePath, knownWorkspaces: known });
}

/**
 * Drop `workspacePath` from the known list. The folder and its data are left
 * alone. The open workspace can't be forgotten.
 */
export function forgetWorkspace(userDataPath: string, workspacePath: string): void {
  const config = readWorkspaceConfig(userDataPath);
  if (!config) return;
  if (samePath(config.workspacePath, workspacePath)) {
    throw new Error("The open workspace can't be removed from the list. Switch to another one first.");
  }
  const known = listKnownWorkspaces(userDataPath).filter((e) => !samePath(e.path, workspacePath));
  writeConfigFile(userDataPath, { workspacePath: config.workspacePath, knownWorkspaces: known });
}

/**
 * Returns the path to cairn.db inside the workspace folder.
 * The DB lives at: <workspacePath>/cairn.db
 */
export function getDbPathForWorkspace(workspacePath: string): string {
  return path.join(workspacePath, "cairn.db");
}
