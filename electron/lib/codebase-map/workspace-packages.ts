import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface WorkspacePackage {
  dir: string;
  exports?: unknown;
  entry: string[];
}

export function readWorkspacePackages(root: string, dirs: Iterable<string>): Map<string, WorkspacePackage | null> {
  const packages = new Map<string, WorkspacePackage | null>();
  const visited = new Set<string>();
  for (const start of dirs) {
    for (let dir = start; !visited.has(dir); dir = path.posix.dirname(dir) === "." ? "" : path.posix.dirname(dir)) {
      visited.add(dir);
      const file = path.join(root, dir, "package.json");
      try {
        if (!existsSync(file)) {
          if (!dir) break;
          continue;
        }
        const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        if (typeof manifest?.name === "string") {
          const entry = [manifest.source, manifest.module, manifest.main, manifest.types]
            .filter((value): value is string => typeof value === "string");
          packages.set(manifest.name, packages.has(manifest.name) ? null : { dir, exports: manifest.exports, entry });
        }
      } catch { /* No valid package manifest in this directory. */ }
      if (!dir) break;
    }
  }
  return packages;
}

function exportPaths(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("./") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(exportPaths);
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(exportPaths);
}

export function workspaceTargets(pkg: WorkspacePackage, subpath: string): string[] {
  const exports = pkg.exports;
  if (exports === undefined) return subpath
    ? [subpath]
    : [...pkg.entry, "./index", "./src/index"];
  const key = subpath ? `./${subpath}` : ".";
  if (exports && typeof exports === "object" && !Array.isArray(exports)) {
    const entries = Object.entries(exports);
    if (entries.some(([name]) => name.startsWith("."))) {
      const exact = entries.find(([name]) => name === key);
      if (exact) return exportPaths(exact[1]);
      const pattern = entries.filter(([name]) => name.includes("*"))
        .map(([name, value]) => ({ parts: name.split("*"), value }))
        .filter(({ parts: [pre, post] }) => key.startsWith(pre) && key.endsWith(post) && key.length >= pre.length + post.length)
        .sort((a, b) => b.parts[0].length - a.parts[0].length || b.parts[1].length - a.parts[1].length)[0];
      if (!pattern) return [];
      const [pre, post] = pattern.parts;
      return exportPaths(pattern.value).map((value) => value.replace(/\*/g, key.slice(pre.length, key.length - post.length)));
    }
  }
  return subpath ? [] : exportPaths(exports);
}
